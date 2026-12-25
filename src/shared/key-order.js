// Objects whose keys keep the order in which they were written. A plain object lists keys such as 200 and 2024 before
// all others, in ascending order. No page access.

const isIndex = key => { const code = key.charCodeAt(0); return code > 47 && code < 58 && /^(?:0|[1-9]\d{0,9})$/.test(key) && Number(key) < 2 ** 32 - 1; };
// True when a plain object lists these keys in the same order.
function staysInOrder(keys) {
  let last = -1, named = false;
  for (const key of keys) {
    if (!isIndex(key)) { named = true; continue; }
    if (named || Number(key) < last) return false;
    last = Number(key);
  }
  return true;
}
const ordered = new WeakSet();
class KeptOrder {
  constructor(names) { this.names = names; }
  defineProperty(target, key, description) { this.names.add(key); return Reflect.defineProperty(target, key, description); }
  deleteProperty(target, key) { this.names.delete(key); return Reflect.deleteProperty(target, key); }
  ownKeys() { return [...this.names]; }
}
function keepOrder(target, names) {
  const object = new Proxy(target, new KeptOrder(new Set(names)));
  ordered.add(object);
  return object;
}
/**
 * An empty object that lists its keys in the order in which they are added. `keys` are the keys that it will get, as
 * texts: when a plain object has the same order for them, it is one. All others work like plain objects too, but
 * postMessage() and structuredClone() refuse them. See packOrder().
 */
export function emptyObject(keys, prototype = null) {
  const target = Object.create(prototype);
  return keys && staysInOrder(keys) ? target : keepOrder(target);
}
/** Object.fromEntries() with the keys in the order of the entries. */
export function objectFrom(entries, prototype = null) {
  const object = Object.create(prototype), names = entries.map(([key]) => String(key));
  // An assignment to __proto__ would set the prototype.
  entries.forEach(([, value], i) => { if (names[i] === '__proto__') Object.defineProperty(object, '__proto__', { value, writable: true, enumerable: true, configurable: true }); else object[names[i]] = value; });
  return staysInOrder(names) ? object : keepOrder(object, names);
}

const isObject = value => value !== null && typeof value === 'object';
function copyObjects(value, keysOf, start, seen = new Map()) {
  if (!isObject(value)) return value;
  if (seen.has(value)) return seen.get(value);
  const list = Array.isArray(value), prototype = Object.getPrototypeOf(value);
  if (!list && prototype !== null && prototype !== Object.prototype) return value;
  const keys = keysOf(value), copy = list ? [] : start(keys, value);
  seen.set(value, copy);
  for (const key of keys) copy[key] = copyObjects(value[key], keysOf, start, seen);
  return copy;
}
/** Data as { data, orders } for a worker, which gets the same data with unpackOrder(). */
export function packOrder(value) {
  const orders = new Map();
  const data = copyObjects(value, Object.keys, (keys, from) => {
    const copy = Object.create(null);
    if (ordered.has(from)) orders.set(copy, keys);
    return copy;
  });
  return { data: orders.size ? data : value, orders };
}
export const unpackOrder = ({ data, orders }) => orders?.size ? copyObjects(data, value => orders.get(value) ?? Object.keys(value), keys => emptyObject(keys)) : data;
