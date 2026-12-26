// Collects every regular expression of the program: the ones written as /…/, and the ones made with new RegExp. The text of the
// latter is worked out from the constants it consists of. Parts that are only known while the program runs count as the letter x.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, normalize } from 'node:path';
import { parseSync } from 'rolldown/experimental';

const root = join(import.meta.dirname, '../..');
const PLACEHOLDER = 'x', scripts = /\.m?js$/;
export const programFiles = () => [
  ...readdirSync(join(root, 'src'), { recursive: true }).filter(name => scripts.test(name)).map(name => join('src', name)),
  ...readdirSync(join(root, 'public')).filter(name => /\.(?:m?js|html)$/.test(name)).map(name => join('public', name)),
  'index.html', 'server.mjs', 'scripts/service-worker.js',
].sort();

const isFunction = node => /Function/.test(node.type), isNode = value => value && typeof value === 'object';
const inside = node => Object.entries(node).filter(([key, value]) => isNode(value) && key !== 'regex' && key !== 'parent').flatMap(([, value]) => value).filter(value => isNode(value) && value.type);
// The names that a declaration brings: const a = 1, { b, c: [d] } = value.
const namesIn = pattern => !pattern ? [] : pattern.type === 'Identifier' ? [pattern.name]
  : pattern.type === 'ObjectPattern' ? pattern.properties.flatMap(part => namesIn(part.value ?? part.argument))
  : pattern.type === 'ArrayPattern' ? pattern.elements.flatMap(namesIn) : namesIn(pattern.left ?? pattern.argument);

const modules = new Map();
function readModule(file) {
  if (modules.has(file)) return modules.get(file);
  let text = readFileSync(join(root, file), 'utf8');
  // In a page only the scripts are read, and everything else becomes blank so that the rows keep their numbers.
  if (file.endsWith('.html')) { const parts = [...text.matchAll(/<script[^>]*>([^]*?)<\/script>/g)]; let made = '', at = 0; for (const part of parts) { const from = part.index + part[0].indexOf('>') + 1; made += text.slice(at, from).replace(/[^\n]/g, ' ') + part[1] + ';'; at = from + part[1].length + 1; } text = made; }
  const { program, errors } = parseSync(file, text);
  if (errors.length) throw new Error(`${file}: ${errors[0].message}`);
  const names = new Map(), module = { file, text, program, names, values: new Map() };
  for (const row of program.body) {
    const declared = row.declaration ?? row;
    if (row.type === 'ImportDeclaration') for (const part of row.specifiers) names.set(part.local.name, { from: row.source.value, name: part.imported?.name ?? 'default' });
    else if (declared.type === 'VariableDeclaration') for (const part of declared.declarations) for (const name of namesIn(part.id)) names.set(name, { part });
    else if (declared.id) names.set(declared.id.name, { node: declared });
  }
  modules.set(file, module);
  return module;
}

const usedNames = node => {
  const found = new Set(), walk = (node, parent) => {
    if (node.type === 'Identifier' && !(parent?.type === 'MemberExpression' && parent.property === node && !parent.computed) && !(parent?.type === 'Property' && parent.key === node && !parent.computed && !parent.shorthand)) found.add(node.name);
    for (const child of inside(node)) walk(child, node);
  };
  walk(node);
  return found;
};
// The value of an expression. `local` finds the names of the functions around it.
function valueOf(module, node, local = () => undefined) {
  const names = [...usedNames(node)].filter(name => local(name) || module.names.has(name));
  const values = names.map(name => local(name)?.value ?? valueOfName(module, name));
  return new Function(...names, `return (${module.text.slice(node.start, node.end)})`)(...values);
}
function valueOfName(module, name) {
  if (module.values.has(name)) return module.values.get(name);
  module.values.set(name, PLACEHOLDER);
  const known = module.names.get(name);
  let value = PLACEHOLDER;
  try {
    if (known.from) value = known.from.startsWith('.') && scripts.test(known.from) ? valueOfName(readModule(normalize(join(dirname(module.file), known.from))), known.name) : PLACEHOLDER;
    else if (known.node) value = valueOf(module, known.node);
    else if (known.part.init) {
      value = valueOf(module, known.part.init);
      if (known.part.id.type !== 'Identifier') value = new Function('value', `const ${module.text.slice(known.part.id.start, known.part.id.end)} = value; return ${name}`)(value);
    }
  } catch { value = PLACEHOLDER; }
  module.values.set(name, value);
  return value;
}

const expressionsIn = (value, found = new Set(), seen = new Set()) => {
  if (value instanceof RegExp) found.add(value);
  else if (isNode(value) && !seen.has(value) && !ArrayBuffer.isView(value)) { seen.add(value); for (const part of value instanceof Map || value instanceof Set ? [...value].flat() : Object.values(value)) expressionsIn(part, found, seen); }
  return found;
};

// [{ source, flags, file, line, use, made }]: `use` is what is called with it, such as "replace". `made` tells that it comes from
// new RegExp, and `unread` lists the calls whose text could not be worked out.
export function collectPatterns(files = programFiles()) {
  const found = [], unread = [];
  for (const file of files) {
    const module = readModule(file), { text, program } = module, rows = [0];
    for (let at = text.indexOf('\n'); at >= 0; at = text.indexOf('\n', at + 1)) rows.push(at + 1);
    const lineOf = at => { let low = 0, high = rows.length; while (high - low > 1) { const middle = low + high >> 1; if (rows[middle] <= at) low = middle; else high = middle; } return low + 1; };
    const walk = (node, above) => {
      const parent = above.at(-1);
      if (node.regex) {
        const call = above.at(-2), use = parent?.type === 'MemberExpression' && parent.object === node ? parent.property.name : parent?.type === 'CallExpression' ? parent.callee.property?.name ?? parent.callee.name : '';
        found.push({ source: node.regex.pattern, flags: node.regex.flags, file, line: lineOf(node.start), use: use || '', at: node.start, call: call?.end });
      } else if (/^(?:New|Call)Expression$/.test(node.type) && node.callee.name === 'RegExp') {
        const functions = above.filter(isFunction), place = { file, line: lineOf(node.start), use: parent?.type === 'MemberExpression' ? parent.property.name ?? '' : '', made: true, at: node.start };
        const known = new Map(), local = name => {
          if (known.has(name)) return known.get(name);
          for (const around of functions.toReversed()) {
            if (around.params.flatMap(namesIn).includes(name)) { known.set(name, { value: PLACEHOLDER }); return known.get(name); }
            const parts = [], look = node => { if (node.type === 'VariableDeclarator' && namesIn(node.id).includes(name)) parts.push(node); inside(node).forEach(look); };
            look(around.body);
            if (!parts.length) continue;
            known.set(name, { value: PLACEHOLDER });
            const part = parts.findLast(part => part.start < node.start) ?? parts[0];
            if (part.init && part.id.type === 'Identifier') try { known.set(name, { value: valueOf(module, part.init, local) }); } catch { /* It stays the letter x. */ }
            return known.get(name);
          }
          return undefined;
        };
        // A list of patterns made by map() at the top of a module is read from the finished value.
        const top = above.findLast(node => node.type === 'VariableDeclarator'), name = functions.length && top && namesIn(top.id)[0], ready = name && module.names.get(name)?.part === top ? expressionsIn(valueOfName(module, name)) : new Set();
        let made = [...ready];
        if (!made.length) try { made = [valueOf(module, node, local)]; } catch { made = []; }
        if (!made.length) unread.push({ ...place, text: text.slice(node.start, node.end) });
        for (const { source, flags } of made) if (!found.some(one => one.file === file && one.source === source && one.flags === flags)) found.push({ ...place, source, flags });
      }
      for (const child of inside(node)) walk(child, [...above, node]);
    };
    walk(program, []);
  }
  return { found, unread };
}
