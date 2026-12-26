// Every page loads the start file with the names and fields of all tools. What only a run needs loads with the run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { parseAst } from 'vite';
import { cannotLoad, isMissingPart } from '../../src/shared/loading.js';

const root = new URL('../../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');

const EXPECTED = 1340; // KB
test('001 the start file has not grown', { skip: !existsSync(new URL('dist/index.html', root)) && 'there is no build' }, () => {
  const page = read('dist/index.html'), name = /<script[^>]*type="module"[^>]*src="\/(assets\/index-[^"]+\.js)"/.exec(page)[1];
  // A part of it lies in files that the start file imports, because src/tool-worker.js uses them too.
  const names = [name, ...Array.from(page.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="\/(assets\/[^"]+\.js)"/g), match => match[1])];
  const size = Math.round(names.reduce((sum, name) => sum + statSync(new URL('dist/' + name, root)).size, 0) / 1024);
  assert.ok(size < EXPECTED * 1.1, `The start file dist/${name} and the files that it imports have ${size} KB, and ${EXPECTED} KB are expected. Every page loads them, on phones too. `
    + 'Look for a new import line at the top of a file in src/tools, of src/main.js or of a shared module that these import. Load what only a run needs inside '
    + 'the run, the way src/tools/homelab.js does with needQuote(). Raise EXPECTED in this test if all of it is needed before a tool runs.');
});

// A tool that goes through several files ends at such an error, because it has nothing to do with the file.
test('001 an error of a missing part is told apart from the fault of a file', () => {
  const texts = ['Failed to fetch dynamically imported module: http://box.lan/assets/pictures-x.js', 'Importing a module script failed.', cannotLoad(), cannotLoad('FFmpeg'), cannotLoad('TeX', ['TeX'])];
  for (const text of texts) assert.ok(isMissingPart(new Error(text)), text);
  for (const error of [new Error('photo.png could not be loaded.'), new Error('This PNG file could not be read. It may be damaged.'), new Error(), null]) assert.equal(isMissingPart(error), false);
});

// Large modules that only a run needs, by their file name in src/shared.
const LATER = ['pdf-pages', 'pdf-text', 'pdf-erase', 'pdf-open', 'psd', 'extract', 'social-text', 'svg', 'subtitles', 'subtitle-files', 'docker', 'dockerfile', 'render',
  'binary-records', 'rtf', 'odt', 'docx', 'quote', 'media', 'sound', 'sheets', 'pictures', 'config-text', 'code-format', 'nginx', 'ssh', 'ics', 'invoice', 'word-lists', 'certificates', 'tex', 'console-text', 'gif', 'likeness', 'personal-data', 'possible-numbers', 'secrets', 'document-metadata', 'password-guesses'];
test('001 no module that the start page loads imports a part that only a run needs', () => {
  const seen = new Map(), tools = readdirSync(new URL('src/tools', root)).filter(name => name.endsWith('.js') && !name.endsWith('-worker.js'));
  const follow = (path, from) => {
    if (seen.has(path)) return;
    seen.set(path, from);
    for (const [, name] of read(path).matchAll(/^(?:import|export)\s[^;]*?\sfrom '(\.[^']+\.js)';/gm)) follow(new URL(name, new URL(path, root)).pathname.slice(root.pathname.length), path);
  };
  follow('src/main.js');
  for (const name of tools) follow('src/tools/' + name, 'src/main.js');
  assert.deepEqual(LATER.filter(name => seen.has(`src/shared/${name}.js`)).map(name => `${name}.js is imported by ${seen.get(`src/shared/${name}.js`)}`), []);
});

// ---- Every function in src/tools that uses a name of such a part loads the part first.
// The names are declared as "let a, b; const needX = async () => { ({ a, b } = await import('…')); };".
const isFunction = node => /^(?:FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node?.type);
const declared = pattern => {
  if (!pattern) return [];
  if (pattern.type === 'Identifier') return [pattern.name];
  return [pattern.properties, pattern.elements, pattern.value, pattern.left, pattern.argument].flat().filter(Boolean).flatMap(declared);
};
const parts = node => Object.entries(node).flatMap(([key, value]) => key === 'property' && !node.computed || key === 'key' && !node.computed ? [] : value).filter(value => value?.type);
// Calls visit(name, function) for each free name in `node`, with the outermost function around it.
function names(node, visit, hidden = new Set(), outer = null) {
  if (node.type === 'Identifier') { if (!hidden.has(node.name)) visit(node.name, outer); return; }
  let own = [];
  if (isFunction(node)) {
    own = node.params.flatMap(declared);
    if (!isFunction(node.body)) outer ||= node; // of "a => b => …" only the inner one runs with the tool
  } else if (node.type === 'BlockStatement') own = node.body.flatMap(entry => entry.type === 'VariableDeclaration' ? entry.declarations.flatMap(({ id }) => declared(id)) : declared(entry.id));
  else if (node.type === 'ForOfStatement' || node.type === 'ForInStatement' || node.type === 'ForStatement') own = (node.left || node.init)?.declarations?.flatMap(({ id }) => declared(id)) || [];
  if (own.length) hidden = new Set([...hidden, ...own]);
  for (const part of parts(node)) names(part, visit, hidden, outer);
}
function missingLoads(source) {
  const units = parseAst(source).body.filter(node => node.type !== 'ImportDeclaration').flatMap(node => {
    const entry = node.declaration || node, exported = entry !== node;
    if (entry.type === 'VariableDeclaration') return entry.declarations.map(node => ({ node, exported, names: declared(node.id) }));
    return { node: entry, exported, names: isFunction(entry) ? [entry.id.name] : [] };
  });
  const loaderOf = new Map();
  for (const { node, names: [name] } of units) {
    const [statement] = [node.init?.body?.body].flat(), load = statement?.expression;
    if (load?.type === 'AssignmentExpression' && load.right.argument?.type === 'ImportExpression') for (const late of declared(load.left)) loaderOf.set(late, name);
  }
  const loaders = new Set(loaderOf.values()), byName = new Map(units.flatMap(unit => unit.names.map(name => [name, unit])));
  for (const unit of units) {
    unit.uses = new Map(); // function, or null while the file loads -> names
    names(unit.node.init || unit.node, (name, run) => { if (loaderOf.has(name) || byName.has(name)) unit.uses.set(run, (unit.uses.get(run) || new Set()).add(name)); });
  }
  // What a function still needs from whoever calls it.
  const open = (unit, run, seen) => {
    const used = [...unit.uses.get(run) || []];
    // A table of functions that a statement goes through is used by the run() in that statement.
    const has = new Set([...run ? used : [...unit.uses.values()].flatMap(set => [...set])].filter(name => loaders.has(name)));
    const needs = used.flatMap(name => loaderOf.has(name) ? [loaderOf.get(name)] : loaders.has(name) || seen.has(byName.get(name)) ? [] : all(byName.get(name), new Set([...seen, byName.get(name)])));
    return needs.filter(name => !has.has(name));
  };
  const all = (unit, seen = new Set([unit])) => [...new Set([...unit.uses.keys()].flatMap(run => open(unit, run, seen)))];
  // Helpers may leave it to their callers. Nothing calls an exported function or a statement such as tools['…'] = tool(…).
  return units.filter(unit => (unit.exported || !unit.names.length) && !loaders.has(unit.names[0])).flatMap(unit => all(unit).map(name => `line ${source.slice(0, unit.node.start).split('\n').length}: ${name}() is missing`));
}
for (const name of readdirSync(new URL('src/tools', root)).filter(name => name.endsWith('.js') && !/-worker|schema/.test(name))) {
  test(`001 the tools in ${name} load what they use`, () => assert.deepEqual(missingLoads(read('src/tools/' + name)), []));
}
test('001 a run that does not load what it uses is found', () => {
  const source = body => `let a; const needA = async () => { ({ a } = await import('../shared/a.js')); };\nconst helper = v => a(v);\n${body}`;
  assert.deepEqual(missingLoads(source("tools.x = tool('', [], async v => { await needA(); return helper(v); });")), []);
  assert.deepEqual(missingLoads(source("tools.x = tool('', [], async a => a(1));")), []);
  assert.deepEqual(missingLoads(source("tools.x = tool('', [], v => helper(v));")), ['line 3: needA() is missing']);
  assert.deepEqual(missingLoads(source("tools.x = tool('', [], a);")), ['line 3: needA() is missing']);
  assert.deepEqual(missingLoads(source('export const other = v => helper(v);')), ['line 3: needA() is missing']);
});
