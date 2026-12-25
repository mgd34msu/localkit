// Finds every catch in src/ around code that can load a part of LocalKit, also through other functions and files, and that
// does not look at the error. Such a catch would call a file damaged or a password wrong when the server is out of reach.
// It has to ask loadProblem() or isMissingPart() of src/shared/loading.js, or pass the error on.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsers } from 'prettier/plugins/acorn';

const source = fileURLToPath(new URL('../../src/', import.meta.url));
const parts = new WeakMap(); // node -> the nodes in it
function children(node) {
  if (!parts.has(node)) {
    const found = [];
    for (const key in node) {
      const value = node[key];
      if (Array.isArray(value)) { for (const part of value) if (typeof part?.type === 'string') found.push(part); }
      else if (value && typeof value === 'object' && typeof value.type === 'string') found.push(value);
    }
    parts.set(node, found);
  }
  return parts.get(node);
}
const isFunction = (node) => /Function/.test(node?.type);

// Adds the names that a parameter or the left side of a declaration makes.
function addNames(pattern, names) {
  if (pattern?.type === 'Identifier') names.add(pattern.name);
  else for (const part of pattern?.properties || pattern?.elements || [pattern?.left || pattern?.argument]) if (part) addNames(part.value || part, names);
}

// The code of a file, its functions by name, and where its other names come from: name -> [file, name there], '*' for the
// whole file. Different functions may load different things under the same name.
export function readModule(path, text = readFileSync(path, 'utf8')) {
  const tree = parsers.acorn.parse(text, {});
  const module = { path, text, tree: tree.type === 'File' ? tree.program : tree, imports: new Map(), functions: new Map() };
  const target = (address) => join(dirname(path), address.split('?')[0]);
  const addTo = (map, name, value) => map.set(name, [...(map.get(name) || []), value]);
  const add = (name, node) => addTo(module.functions, name, node);
  // const { a: b } = await import('./x.js'), ({ a } = await import('./x.js')), and lists of these with Promise.all()
  const bind = (pattern, value) => {
    if (value?.type === 'AwaitExpression') return bind(pattern, value.argument);
    if (value?.type === 'ConditionalExpression') return [value.consequent, value.alternate].forEach((part) => bind(pattern, part));
    if (value?.type === 'CallExpression' && value.callee.object?.name === 'Promise' && pattern.type === 'ArrayPattern')
      return pattern.elements.forEach((part, i) => part && bind(part, value.arguments[0]?.elements?.[i]));
    const address = value?.type === 'ImportExpression' && value.source.value;
    if (!address?.startsWith?.('.')) return;
    if (pattern.type === 'Identifier') addTo(module.imports, pattern.name, [target(address), '*']);
    for (const { key, value: local } of pattern.properties || []) if (key) addTo(module.imports, (local.left || local).name, [target(address), key.name]);
  };
  (function walk(node) {
    if (node.type === 'ImportDeclaration' && node.source.value.startsWith('.')) for (const { local, imported } of node.specifiers) addTo(module.imports, local.name, [target(node.source.value), imported?.name || '*']);
    if (node.type === 'FunctionDeclaration') add(node.id.name, node);
    if (node.type === 'VariableDeclarator') isFunction(node.init) ? add(node.id.name, node.init) : bind(node.id, node.init);
    if (node.type === 'AssignmentExpression') bind(node.left, node.right);
    if (node.type === 'Property' && isFunction(node.value)) add(node.key.name, node.value);
    children(node).forEach(walk);
  })(module.tree);
  return module;
}

// What a piece of code loads itself, as text or '', and the names of functions that it uses
function uses(node) {
  const own = new Set(), names = new Set();
  let direct = '';
  (function collect(part) {
    if (isFunction(part)) part.params.forEach((param) => addNames(param, own));
    if (part.type === 'VariableDeclarator' && !isFunction(part.init)) addNames(part.id, own);
    if (part.type === 'CatchClause') addNames(part.param, own);
    if (part.type === 'ImportExpression') direct ||= `import ${part.source.value || ''}`;
    if (part.type === 'NewExpression' && part.callee.name === 'Worker') direct ||= 'new Worker';
    children(part).forEach(collect);
  })(node);
  (function walk(part) {
    if (part.type === 'Identifier') names.add(part.name);
    else if (part.type === 'MemberExpression') {
      [part.object, part.computed && part.property].filter(Boolean).forEach(walk);
      if (part.object.type === 'Identifier' && !part.computed) names.add(`${part.object.name}.${part.property.name}`);
    }
    else if (part.type === 'VariableDeclarator') part.init && walk(part.init);
    else if (isFunction(part)) walk(part.body);
    else if (part.type === 'Property') walk(part.value);
    else children(part).forEach(walk);
  })(node);
  return { direct, names: [...names].filter((name) => !own.has(name.split('.')[0])) };
}

const sourceModules = () => readdirSync(source, { recursive: true }).filter((name) => name.endsWith('.js')).map((name) => readModule(join(source, name)));

export function carelessCatches(list = sourceModules()) {
  const modules = new Map(list.map((module) => [module.path, module])), ways = new Map(); // 'path name' -> how it loads something
  const wayOf = (module, name) => {
    if (module.functions.has(name)) return ways.get(`${module.path} ${name}`) || '';
    const [first, part] = name.split('.');
    return (module.imports.get(first) || []).map(([path, original]) => ways.get(`${path} ${original === '*' ? part : original}`)).find(Boolean) || '';
  };
  // From the functions that load something themselves to those that use them, until no more are found
  let open = [...modules.values()].flatMap((module) => [...module.functions].map(([name, nodes]) => ({ module, name, parts: nodes.map(uses) })));
  for (let size = -1; size !== ways.size; ) {
    size = ways.size;
    open = open.filter(({ module, name, parts }) => {
      const way = parts.map((part) => part.direct || part.names.map((used) => [used, wayOf(module, used)]).find(([, found]) => found)?.join(' < ')).find(Boolean);
      if (way) ways.set(`${module.path} ${name}`, way);
      return !way;
    });
  }
  const loads = (module, node) => {
    const { direct, names } = uses(node);
    return direct || names.map((name) => [name, wayOf(module, name)]).find(([, found]) => found)?.join(' < ') || '';
  };
  const found = [];
  for (const module of modules.values()) {
    const look = (body, handler, param) => {
      const text = module.text.slice(...handler.range), name = param?.name, isUsed = name && text.split(new RegExp(`\\b${name}\\b`)).length > 2;
      if (/loadProblem|isMissingPart|explain|showLoadProblem/.test(text) || isUsed && !/damaged|wrong|not be read/i.test(text)) return;
      const way = loads(module, body);
      if (!way) return;
      found.push({ file: relative(source, module.path), line: module.text.slice(0, handler.range[0]).split('\n').length, way, text: text.replace(/\s+/g, ' ') });
    };
    (function walk(node) {
      if (node.type === 'TryStatement' && node.handler) look(node.block, node.handler, node.handler.param);
      const handler = node.type === 'CallExpression' && node.callee.property?.name === 'catch' && node.arguments[0];
      if (isFunction(handler)) look(node.callee.object, handler, handler.params[0]);
      children(node).forEach(walk);
    })(module.tree);
  }
  return found;
}
