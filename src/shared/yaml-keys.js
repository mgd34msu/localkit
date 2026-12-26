// Repeated keys, the order of keys and aliases in YAML.
// The yaml package compares each key of a mapping with every other key, which takes seconds for some thousand keys. Here
// each key is looked up in a Set after reading with { uniqueKeys: false }, and the errors are the same: "Map keys must
// be unique at line 3, column 1", with that line below.
import { emptyObject } from './key-order.js';

// 1 is a BigInt while reading and 1.0 is not, but both give the key "1". A list, a mapping, an alias and "not a number"
// equal nothing else.
const keyValue = value => typeof value === 'number' && Number.isInteger(value) ? BigInt(value) : value;
export function addRepeatedKeys({ visit, isScalar, YAMLParseError }, documents) {
  for (const document of documents) {
    const found = [];
    visit(document, {
      Map(_, { items }) {
        const seen = new Set();
        for (const { key } of items) {
          if (!isScalar(key) || Number.isNaN(key.value)) continue;
          const value = keyValue(key.value);
          if (seen.has(value)) found.push(new YAMLParseError([key.range[0], key.range[0] + 1], 'DUPLICATE_KEY', 'Map keys must be unique'));
          seen.add(value);
        }
      },
    });
    if (!found.length) continue;
    // Both lists stay in their order.
    const others = document.errors, errors = [];
    let at = 0;
    for (const error of found.sort((a, b) => a.pos[0] - b.pos[0])) {
      while (at < others.length && others[at].pos[0] <= error.pos[0]) errors.push(others[at++]);
      errors.push(error);
    }
    for (; at < others.length; at++) errors.push(others[at]);
    document.errors = errors;
  }
}
// Makes toJS() keep the order of keys such as 200, which would otherwise come before all others.
export function keepKeyOrder({ visit, isScalar, YAMLMap }, document) {
  const { toJSON } = YAMLMap.prototype, isPlain = key => isScalar(key) && typeof key.value === 'string' && key.value !== '<<' && !/^\d+$/.test(key.value);
  class Ordered { constructor() { return emptyObject(undefined, Object.prototype); } }
  visit(document, {
    Map(_, node) {
      // An alias or a merged mapping can bring in such a key too.
      if (node.toJSON !== toJSON || node.items.every(({ key }) => isPlain(key))) return;
      node.toJSON = function (_, context, type) { return toJSON.call(this, _, context, type ?? (context?.mapAsMap ? undefined : Ordered)); };
    },
  });
}
// The package refuses a file after 100 uses of an anchor, and counts those inside of a mapping again each time that <<
// takes over its names. So some twenty services with common settings are too many. This counts instead how long the
// result is as JSON with two spaces per level. Only when aliases make it very long, as when each of 30 lists holds the
// one before it twice, the file is refused before anything is worked out.
const LONGEST = 2e7, TIMES = 100;
export const MERGE_LOOP = 'The key << takes over the names of a mapping that contains it.';
export function readAliases({ visit, isAlias, isPair, isSeq, isCollection }, document) {
  // The place of an alias decides which anchor it means: the last one of that name in front of it.
  const anchors = new Map(), targets = new Map();
  visit(document, { Node(_, node) { if (isAlias(node)) targets.set(node, anchors.get(node.source)); else if (node.anchor) anchors.set(node.anchor, node); } });
  if (!targets.size) return;
  for (const [alias, target] of targets) {
    const { resolve } = alias, nodes = target ? [target] : [];
    // The package goes through all anchors of the file for each alias, unless it gets a list.
    alias.resolve = function (from, context) { if (!context) return target; context.aliasResolveCache = nodes; return resolve.call(this, from, context); };
  }
  const meant = node => isAlias(node) ? targets.get(node) : node;
  function measure(followed) {
    const sizes = new Map(), open = new Set();
    const size = node => {
      if (isAlias(node)) { const target = followed && meant(node); return target && !open.has(target) ? size(target) : { lines: 1, length: 1 }; }
      if (!isCollection(node)) return { lines: 1, length: String(node?.source ?? node?.value ?? '').length + 2 };
      if (sizes.has(node)) return sizes.get(node);
      open.add(node);
      let lines = 0, length = 0;
      const add = part => { const found = size(part); lines += found.lines; length += found.length; };
      const merge = part => { if (open.has(meant(part))) throw new Error(MERGE_LOOP); add(part); };
      for (const item of node.items) {
        if (!isPair(item)) add(item);
        else if (item.key?.addToJSMap) {
          // One mapping, or a list of them.
          const source = meant(item.value);
          if (isSeq(source) && !open.has(source)) source.items.forEach(merge); else merge(item.value);
        } else { length += size(item.key).length; add(item.value); }
      }
      open.delete(node);
      const total = { lines: lines + 2, length: length + 2 * lines + 2 };
      sizes.set(node, total);
      return total;
    };
    return size(document.contents).length;
  }
  const { toJS } = document;
  document.toJS = function (options) {
    const length = measure(true);
    if (length > LONGEST && length > TIMES * measure(false)) throw new Error(`The aliases in this YAML repeat other parts so often that the result would have more than ${LONGEST / 1e6} million characters.`);
    return toJS.call(this, { ...options, maxAliasCount: -1 });
  };
}
// Adds the place to a message as the yaml package does. A long line is cut to 80 characters around the place. The package does so
// for every error and warning, and reads the whole line each time: a line with 50,000 brackets too many took more than a second.
// Only the first error is ever shown, so readYAML() in numbers.js asks for the first few.
export function pointOut(error, source, lineCounter) {
  // Instead of "Maximum call stack size exceeded"
  if (error.code === 'RESOURCE_EXHAUSTION') error.message = 'Lists and mappings are nested too deeply here,';
  if (error.pos[0] < 0) return;
  error.linePos = error.pos.map(position => lineCounter.linePos(position));
  const [{ line, col }, end] = error.linePos, start = lineCounter.lineStarts;
  error.message += ` at line ${line}, column ${col}`;
  let text = source.slice(start[line - 1], start[line]).replace(/(?<![\n\r])[\n\r]+$/, ''), before = col - 1;
  if (before >= 60 && text.length > 80) {
    const cut = Math.min(before - 39, text.length - 79);
    text = '…' + text.slice(cut);
    before -= cut - 1;
  }
  if (text.length > 80) text = text.slice(0, 79) + '…';
  if (line > 1 && /^ *$/.test(text.slice(0, before))) {
    const previous = source.slice(start[line - 2], start[line - 1]);
    text = (previous.length > 80 ? previous.slice(0, 79) + '…\n' : previous) + text;
  }
  const count = end?.line === line && end.col > col ? Math.max(1, Math.min(end.col - col, 80 - before)) : 1;
  if (/[^ ]/.test(text)) error.message += `:\n\n${text}\n${' '.repeat(before)}${'^'.repeat(count)}\n`;
}
