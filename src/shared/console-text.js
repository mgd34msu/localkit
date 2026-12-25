// The console of the playgrounds: values as text, console methods, timers for an engine without them, and a
// list of printed lines that says what it leaves out. createConsole() and createTimers() also run as source text
// inside the script engine and the preview frame, so they use nothing from outside their own body.

/**
 * Returns { console, inspect }. `print` receives each line as text. inspect() writes values the way they appear in
 * code: {"a":undefined}, [1,NaN], Map(1) {1 => 2}, /ab+/g. A text longer than `limit` is cut, which its end says.
 */
export function createConsole(print, limit = 10000) {
  const cut = text => text.length > limit ? text.slice(0, limit) + `… (only the first ${limit} characters are shown)` : text;
  const typeOf = value => Object.prototype.toString.call(value).slice(8, -1);
  const className = value => {
    try {
      for (let proto = Object.getPrototypeOf(value); proto; proto = Object.getPrototypeOf(proto)) {
        const maker = Object.getOwnPropertyDescriptor(proto, 'constructor');
        if (maker && typeof maker.value === 'function') return maker.value.name;
      }
    } catch { /* a Proxy that refuses */ }
    return '';
  };
  const lists = ['Arguments', 'NodeList', 'HTMLCollection', 'DOMTokenList', 'NamedNodeMap', 'FileList'];
  function inspect(value, plain = false) {
    const parents = [];
    let size = 0;
    const write = text => { size += text.length; return text; };
    const all = (entries, show) => {
      const parts = [];
      for (const entry of entries) {
        if (size > limit) { parts.push('…'); break; }
        parts.push(show(entry));
        size++;
      }
      return parts.join(',');
    };
    const nested = (item, name, write) => {
      if (parents.includes(item)) return '[Circular]';
      if (parents.length > 20) return '…';
      parents.push(item);
      try { return (name ? name + ' ' : '') + write(); } finally { parents.pop(); }
    };
    const property = (item, key) => {
      const { get, value } = Object.getOwnPropertyDescriptor(item, key) || {};
      return get ? '[Getter]' : show(value);
    };
    const keyText = key => typeof key === 'symbol' ? `[${String(key)}]` : JSON.stringify(key);
    const fields = (item, keys) => all(keys, key => write(keyText(key)) + ':' + property(item, key));
    const ownKeys = item => Reflect.ownKeys(item).filter(key => Object.getOwnPropertyDescriptor(item, key)?.enumerable);
    function show(item) {
      if (typeof item === 'string') return write(JSON.stringify(item.length > limit ? item.slice(0, limit + 1) : item));
      if (typeof item === 'bigint') return write(item + 'n');
      if (Object.is(item, -0)) return '-0';
      if (item === null || typeof item !== 'object' && typeof item !== 'function') return write(String(item));
      if (item === globalThis) return '[global object]';
      const name = className(item), type = typeOf(item);
      if (typeof item === 'function') return write(/^class\b/.test(Function.prototype.toString.call(item)) ? `[class ${item.name || '(no name)'}]` : `[function ${item.name || '(no name)'}]`);
      if (item instanceof Error || type === 'Error' || type === 'DOMException') return write(errorText(item));
      if (type === 'Date') return write(Number.isNaN(Date.prototype.getTime.call(item)) ? 'Invalid Date' : Date.prototype.toISOString.call(item));
      if (type === 'RegExp') return write(String(item));
      if (type === 'Promise' || type === 'WeakMap' || type === 'WeakSet') return `[${type}]`;
      if (type === 'ArrayBuffer') return `ArrayBuffer(${item.byteLength})`;
      if (['Number', 'String', 'Boolean', 'Symbol', 'BigInt'].includes(type) && typeof item.valueOf() !== 'object') return `[${type} ${show(item.valueOf())}]`;
      if (typeof Node === 'function' && item instanceof Node) return write(item.nodeType === 1 ? item.cloneNode(false).outerHTML.replace(/<\/(?<!<\/[^>]*?<\/)[^>]*>$/, '') : item.nodeType === 3 ? `#text ${JSON.stringify(item.data)}` : item.nodeName);
      if (typeof Event === 'function' && item instanceof Event) return write(`[${name} ${item.type}]`);
      if (type === 'Map') return nested(item, `Map(${item.size})`, () => `{${all(Map.prototype.entries.call(item), ([key, entry]) => show(key) + ' => ' + show(entry))}}`);
      if (type === 'Set') return nested(item, `Set(${item.size})`, () => `{${all(Set.prototype.values.call(item), show)}}`);
      if (Array.isArray(item)) return nested(item, name === 'Array' || !name ? '' : `${name}(${item.length})`, () => {
        // Missing entries of a list are not the same as undefined ones.
        const entries = all({ *[Symbol.iterator]() { for (let i = 0; i < item.length; i++) yield i; } }, i => i in item ? property(item, String(i)) : 'empty');
        const others = item.length > limit ? [] : ownKeys(item).filter(key => typeof key === 'symbol' || !/^\d+$/.test(key));
        return `[${entries}${others.length ? (item.length ? ',' : '') + fields(item, others) : ''}]`;
      });
      if (ArrayBuffer.isView(item) && type !== 'DataView' || lists.includes(type)) return nested(item, `${name || type}(${item.length})`, () => `[${all(Array.prototype.values.call(item), show)}]`);
      return nested(item, name && name !== 'Object' ? name : type !== 'Object' ? type : '', () => `{${fields(item, ownKeys(item))}}`);
    }
    let text;
    try { text = plain && typeof value === 'string' ? value : show(value); }
    catch (error) { text = `[cannot be shown: ${error && error.message}]`; }
    return cut(text);
  }
  function errorText(error) {
    const name = String(error.name || className(error) || 'Error'), message = String(error.message ?? '');
    const errors = Array.isArray(error.errors) && error.errors.length ? ` [${error.errors.map(item => inspect(item)).join(', ')}]` : '';
    return (message ? `${name}: ${message}` : name) + errors + (error.cause !== undefined ? ` (cause: ${inspect(error.cause)})` : '');
  }
  // %s, %d and the like in the first text, as in browsers.
  function format(args) {
    const rest = [...args];
    if (typeof rest[0] !== 'string' || rest.length < 2) return rest.map(value => inspect(value, true)).join(' ');
    const text = rest.shift().replace(/%[sdifoOjc%]/g, mark => {
      if (mark === '%%') return '%';
      if (!rest.length) return mark;
      const value = rest.shift();
      if (mark === '%c') return '';
      if (mark === '%s') return inspect(value, true);
      if (mark === '%d' || mark === '%i') return typeof value === 'bigint' ? value + 'n' : String(mark === '%i' ? Math.trunc(Number(value)) : Number(value));
      return mark === '%f' ? String(Number(value)) : inspect(value);
    });
    return [text, ...rest.map(value => inspect(value, true))].join(' ');
  }
  let indent = '';
  const line = text => print(cut(indent ? text.replace(/^/gm, indent) : text));
  function table(data, wanted) {
    if (data === null || typeof data !== 'object') return line(inspect(data, true));
    const entries = data instanceof Map ? [...data] : data instanceof Set ? [...data].map((value, i) => [i, value]) : Object.entries(data);
    const columns = [], rows = [];
    for (const [key, row] of entries.slice(0, 1000)) {
      const cells = new Map([['(index)', String(key)]]);
      if (row === null || typeof row !== 'object') cells.set('Value', inspect(row, true));
      else for (const name of Object.keys(row)) if (!wanted || wanted.includes(name)) { if (!columns.includes(name)) columns.push(name); cells.set(name, inspect(row[name], true)); }
      rows.push(cells);
    }
    const names = ['(index)', ...columns, ...rows.some(cells => cells.has('Value')) && !columns.includes('Value') ? ['Value'] : []];
    const widths = names.map(name => rows.reduce((most, cells) => Math.max(most, (cells.get(name) || '').length), name.length));
    const write = cells => cells.map((cell, i) => cell.padEnd(widths[i])).join(' | ').trimEnd();
    line([write(names), widths.map(width => '-'.repeat(width)).join('-|-'), ...rows.map(cells => write(names.map(name => cells.get(name) || '')))].join('\n') + (entries.length > 1000 ? `\n… ${entries.length - 1000} more rows` : ''));
  }
  const counts = new Map(), started = new Map();
  const elapsed = label => started.has(label) ? `${label}: ${Date.now() - started.get(label)} ms` : `No timer is called "${label}".`;
  const methods = {
    log: (...args) => line(format(args)),
    dir: value => line(inspect(value)),
    table,
    assert: (good, ...args) => { if (!good) line('error: Assertion failed' + (args.length ? ': ' + format(args) : '')); },
    count: (label = 'default') => { counts.set(label, (counts.get(label) || 0) + 1); line(`${label}: ${counts.get(label)}`); },
    countReset: (label = 'default') => { counts.delete(label); },
    time: (label = 'default') => { started.set(label, Date.now()); },
    timeLog: (label = 'default', ...args) => line(elapsed(label) + (args.length ? ' ' + format(args) : '')),
    timeEnd: (label = 'default') => { line(elapsed(label)); started.delete(label); },
    group: (...args) => { if (args.length) line(format(args)); indent += '  '; },
    groupEnd: () => { indent = indent.slice(2); },
    trace: (...args) => line('Trace' + (args.length ? ': ' + format(args) : '')),
    clear: () => {},
  };
  for (const level of ['info', 'warn', 'error', 'debug']) methods[level] = (...args) => line(level + ': ' + format(args));
  methods.groupCollapsed = methods.group;
  methods.dirxml = methods.log;
  return { console: methods, inspect };
}

/**
 * setTimeout() and the functions around it for an engine that has none. The caller waits until due() milliseconds
 * have passed and calls fire(). due() is -1 when nothing is left to run.
 */
export function createTimers() {
  const waiting = new Map();
  let last = 0;
  const add = (run, delay, args, repeat) => {
    if (typeof run !== 'function') throw new TypeError('The first argument of a timer has to be a function.');
    const wait = Math.max(repeat ? 1 : 0, Math.trunc(Number(delay)) || 0);
    waiting.set(++last, { run, args, at: Date.now() + wait, every: repeat ? wait : 0 });
    return last;
  };
  const next = () => {
    let found = null;
    for (const [id, timer] of waiting) if (!found || timer.at < found[1].at) found = [id, timer];
    return found;
  };
  const clear = id => { waiting.delete(id); };
  return {
    functions: {
      setTimeout: (run, delay, ...args) => add(run, delay, args, false),
      setInterval: (run, delay, ...args) => add(run, delay, args, true),
      setImmediate: (run, ...args) => add(run, 0, args, false),
      clearTimeout: clear, clearInterval: clear, clearImmediate: clear,
    },
    due() { const found = next(); return found ? Math.max(0, found[1].at - Date.now()) : -1; },
    fire() {
      const [id, timer] = next();
      if (timer.every) { waiting.delete(id); timer.at = Date.now() + timer.every; waiting.set(id, timer); } else waiting.delete(id);
      timer.run(...timer.args);
    },
  };
}

// Printed lines. The first and the last ones are kept, because a total often comes at the end.
export function createLines(limit = 1000) {
  const first = [], last = [];
  let dropped = 0;
  return {
    add(text) {
      if (first.length < limit / 2) { first.push(text); return; }
      last.push(text);
      // Shortened in steps, because taking one entry off a list each time is slow.
      if (last.length > limit) { dropped += limit / 2; last.splice(0, limit / 2); }
    },
    list() {
      const extra = Math.max(0, last.length - limit / 2), missing = dropped + extra;
      return [...first, ...missing ? [`… ${missing} more console ${missing === 1 ? 'line' : 'lines'} not shown …`] : [], ...last.slice(extra)];
    },
  };
}
