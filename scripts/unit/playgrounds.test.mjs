// The parts of the playgrounds that work without a browser.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { Worker } from 'node:worker_threads';
import { createConsole, createLines } from '../../src/shared/console-text.js';
import { arrowColumns, cellText, duckProblem, loadFiles, stayLocal } from '../../src/shared/duck-tables.js';
import { curlCommands, openApiEndpoints, postmanUrl } from '../../src/shared/openapi.js';
import { editScript, typedCode } from '../../src/shared/script-guard.js';
import { processorTime } from './processor-time.mjs';
import { samples } from '../verification/data-format-samples.mjs';

// Runs a script in the worker of JavaScript Playground and returns its answer.
const answers = [];
// What a worker sends as { part } comes before its answer.
const parts = [];
globalThis.self = { postMessage: (answer) => { if (answer.part) parts.push(answer.part); else answers.shift()(answer); } };
await import('../../src/tools/script-worker.js');
const ask = (worker) => (data) => new Promise((done) => { answers.push(done); worker({ data }); });
const runScript = ask(self.onmessage), run = (code) => runScript({ code });
await import('../../src/tools/sql-worker.js');
const runSql = ask(self.onmessage);
const wasmUrl = fileURLToPath(new URL('../../node_modules/sql.js/dist/sql-wasm.wasm', import.meta.url));
// Runs a query on files given as { name: contents } or [[name, contents]].
const sql = async (files, query) => {
  const list = (Array.isArray(files) ? files : Object.entries(files)).map(([name, contents]) => new File([contents], name));
  const { error, results, ...rest } = await runSql({ files: list, query, wasmUrl });
  return { error, ...rest, headers: results?.[0]?.columns, rows: results?.[0]?.rows, results };
};
const shown = async (code) => {
  const { logs, value, error } = await run(code);
  return [...logs, ...(value === undefined ? [] : ['→ ' + value]), ...(error ? [error] : [])].join('\n');
};

test('LK-225 promises, await and timers run to their end', async () => {
  for (const [code, expected] of [
    ['async function f(){return 7}; f()', '→ 7'],
    ['Promise.resolve(5).then(v => console.log(v)); 1', '5\n→ 1'],
    ['async function main(){console.log("a"); await null; console.log("b"); return {ok:true}} main()', 'a\nb\n→ {"ok":true}'],
    ['const x = await Promise.resolve(20); x + 1', '→ 21'],
    ['const wait = ms => new Promise(done => setTimeout(done, ms)); (async () => { for (const i of [1,2]) { await wait(20); console.log(i) } })()', '1\n2'],
    ['setTimeout(() => console.log("late"), 30); setTimeout(console.log, 5, "early"); let n = 0; const t = setInterval(() => { console.log("tick"); if (++n === 2) clearInterval(t) }, 40); undefined', 'early\nlate\ntick\ntick'],
    ['queueMicrotask(() => console.log("then")); console.log("first")', 'first\nthen'],
    ['Promise.reject(new TypeError("no"))', 'Uncaught TypeError: no (line 1)'],
    ['async function main() {\n  await null;\n  null.x;\n}\nmain();\nconsole.log("after")', "after\nUncaught TypeError: cannot read property 'x' of null (line 3)"],
    ['async function main() { throw new Error("handled") }\nmain().catch(error => console.log(error.message)); 1', 'handled\n→ 1'],
    ['JSON.parse("{"); // await', 'Uncaught SyntaxError'],
  ]) {
    const text = await shown(code);
    if (expected.endsWith('SyntaxError')) assert.ok(text.startsWith(expected), text); else assert.equal(text, expected, code);
  }
  assert.match((await run('new Promise(() => {})')).note, /still waiting/);
});

test('LK-225 failures of async functions that nothing handles are reported, others are not', async () => {
  for (const [code, logs, error] of [
    ['["a","b"].forEach(async x => { console.log(x); await null; missing(x) })', ['a', 'b', "Uncaught ReferenceError: 'missing' is not defined (line 1)"], "Uncaught ReferenceError: 'missing' is not defined (line 1)"],
    ['async function main() { console.log("a"); throw new Error("boom") }\nconst p = main(); console.log("end")', ['a', 'end'], 'Uncaught Error: boom (line 1)'],
    ['setTimeout(async () => { console.log("t");\nthrow new Error("boom") }, 10)', ['t'], 'Uncaught Error: boom (line 2)'],
    ['let q; function go() { q = Promise.reject(new Error("zz")); return q } go(); q.catch(() => console.log("caught"))', ['caught']],
    ['const p = Promise.reject(new Error("late")); setTimeout(() => p.catch(e => console.log(e.message)), 20)', ['late']],
    ['async function a() { throw new Error("a") }\nasync function b() { return a() } b()', [], 'Uncaught Error: a (line 1)'],
    ['async function a() { throw new Error("a") }\nasync function b() { try { await a() } catch (e) { console.log(e.message) } } b()', ['a']],
    ['const no = async () => { throw 1 }; Promise.all([no(), no()]).catch(e => console.log(e)); Promise.allSettled([no()]).then(r => console.log(r.length))', ['1', '1']],
    ['new Promise(() => { throw new Error("made") }); 5', [], 'Uncaught Error: made (line 1)'],
    ['Promise.resolve(3).then(v => { throw new Error("then") })', [], 'Uncaught Error: then (line 1)'],
    ['await (async () => { throw new Error("top") })()', [], 'Uncaught Error: top (line 1)'],
    ['const x = (async () => { throw 7 })(); await null; console.log("on")', ['on'], 'Uncaught 7'],
    ['(async () => { for await (const x of [Promise.resolve(1), Promise.reject(2)]) console.log(x) })().catch(e => console.log("got", e))', ['1', 'got 2']],
    ['async function* g() { try { yield Promise.reject(3) } catch (e) { console.log(e); yield 4 } } (async () => { for await (const x of g()) console.log(x) })()', ['3', '4']],
    ['for (let i = 0; i < 3; i++) Promise.reject(i)', ['Uncaught 0', 'Uncaught 1'], 'Uncaught 2'],
    ["const o = { async ['go']() { throw new Error('x') } }; const p = o.go(); 1", [], 'Uncaught Error: x (line 1)'],
    ["async function* g() { throw new Error('g') }\nconst it = g(); it.next(); 1", [], 'Uncaught Error: g (line 1)'],
    ["async function* g() { throw 'g' }\nasync function* h() { yield* g() }\n(async () => { try { for await (const x of h()); } catch (e) { console.log(e) } })()", ['g']],
    ["class P extends Promise { constructor(run) { super(run); console.log('made') } }\nnew P((a, b) => b(new Error('p'))); 1", ['made'], 'Uncaught Error: p (line 2)'],
    ["class P extends Promise {}\nP.reject('a').catch(e => console.log(e instanceof P, e)); (async () => { try { await new P((a, b) => b('b')) } catch (e) { console.log(e) } })()", ['false a', 'b']],
    ["class A extends Object { constructor() { super(); return (async () => { throw 'made' })() } }\nnew A(); 1", [], 'Uncaught "made"'],
    ['async function f({ x }, y = 1) {}\nf().catch(e => console.log(e.name)); [null].forEach(async ({ x }) => x); 1', ['TypeError'], "Uncaught TypeError: cannot convert to object (line 2)"],
    ["const t = { then(a, b) { b('t') } }; (async () => t)(); (async () => t)().catch(e => console.log(e))", ['t'], 'Uncaught "t"'],
    ['async function f(n) { return await f(n + 1) }\nf(0).catch(e => console.log(e.message))', ['stack overflow']],
    ["const no = async () => { throw 1 }; Promise.resolve(no()).catch(e => console.log(e)); no()", ['1'], 'Uncaught 1'],
  ]) { const answer = await run(code); assert.deepEqual([answer.logs, answer.error], [logs, error], code); }
  assert.match((await run('async function f(n) { await f(n + 1) }\nf(0)')).error, /^Uncaught InternalError: stack overflow/);
  assert.match((await run('function f() { return Promise.resolve().then(f) }\nf()')).error, /still running after 5 seconds and was stopped/);
});

test('LK-225 async functions keep this, arguments, names, defaults and lines', async () => {
  for (const [code, expected] of [
    ['class A { v = 9; static async s(a, { b } = { b: 2 }) { return [this === A, a, b, arguments.length] } async m(x) { return [this.v, x, arguments[1]] } f = async (...r) => [this.v, r] }\nconsole.log(await A.s(1), await new A().m(3, 4), await new A().f(5), A.s.name, new A().m.length)', '[true,1,2,1] [9,3,4] [9,[5]] s 1'],
    ['class B { async hi() { return "hi" } } class C extends B { async hi() { return await super.hi() + "!" } }\nconsole.log(await new C().hi())', 'hi!'],
    ['const o = { async m() { return this === o }, async "q r"() { return 3 }, async async() { return 4 }, async ["c"]() { return 5 } }; console.log(await o.m(), await o["q r"](), await o.async(), await o.c())', 'true 3 4 5'],
    ['async function f(x) { var a = x; function a() {} function b() {} function b() { return 2 } return [a, b()] }\nasync function g() { throw 3 }\ng(); console.log(await f(1))', '[1,2]\nUncaught 3'],
    ['async function s() { "use strict"; return this === undefined } async function l() { return this === globalThis } console.log(await s(), await l())', 'true true'],
    ['async function d({ a }) { return a }\nd().catch(e => console.log("rejected", e.name))', 'rejected TypeError'],
    ['async function d(a = (async () => 3)(), /* ) */ b) /* ( */\n{ return [await a, b] }\nd(undefined, 1)', '→ [3,1]'],
    ['async function f() { return await (7) }; f()', '→ 7'],
    ['const { location } = { location: "Rome" }; console.log(location, await 1)', 'Rome 1'],
  ]) assert.equal(await shown(code), expected, code);
});

test('LK-225 words directly in front of a bracket, a quote or a sign', async () => {
  for (const [code, expected] of [
    ['const x = await(async () => 5)();\nx', '→ 5'],
    ["(async()=>{\n  await(async()=>{ console.log('hi') })();\n  console.log('end');\n})()", 'hi\nend'],
    ['async function f(){ for await(const x of[1,Promise.resolve(2)]) console.log(x) }\nf()', '1\n2'],
    ['async function* g(){ yield[1]; yield"a"; yield*[2]; return[3] }\nfor await (const x of g()) console.log(x)', '[1]\na\n2'],
    ['[await[1,2], await"x", await-1, await!0, await`t`, await{a:1}, await/a/.test("a")]', '→ [[1,2],"x",-1,true,"t",{"a":1},true]'],
    ['const f=async()=>{return(await(async()=>[5])())},g=async()=>{return-1},h=async x=>/x/;[await f(),await g(),4/await 2,await h()]', '→ [[5],-1,2,/x/]'],
  ]) assert.equal(await shown(code), expected, code);
});

test('LK-225 async functions are async functions to the script and show the code that was typed', async () => {
  for (const [code, expected] of [
    ['async function f(){}\nconsole.log(f.constructor.name, Object.prototype.toString.call(f), f instanceof (async () => {}).constructor, "prototype" in f)', 'AsyncFunction [object AsyncFunction] true false'],
    ['async function f(){}\ntry { new f() } catch (e) { console.log(e.name) }', 'TypeError'],
    ...['async function load({ id }, all = [1]){ return await(id) }\nload', 'const load = async ({ id }) => /* => */ ({ id })\nload', 'const load = async id => await id\nload', 'class load { async "a b"(x) { "use strict"; for await (const y of x); return new Promise(done => done(x)) } }\nload', 'async function* load() { yield* [await 1]; return 2 }\nload']
      .map((code) => [code + '.toString()', '→ ' + code.replace(/^const load = |\nload$/g, '')]),
    ['Promise.resolve; await 1; console.log(String(console.log), Promise.resolve.toString(), Function.prototype.toString.toString())', ['log', 'resolve', 'toString'].map((name) => `function ${name}() {\n    [native code]\n}`).join(' ')],
  ]) assert.equal(await shown(code), expected, code);
});

test('LK-225 async functions that declare a parameter again keep its value', async () => {
  for (const code of [
    'async function f(opts) { var opts = opts || { x: 1 }; return opts.x }\nreturn [f({ x: 42 }), f()]',
    'async function add(a, b) { var a = Number(a); var b = Number(b); return a + b }\nreturn [add("2", "3")]',
    'async function f(a, b, c, d) { var a; if (true) { var b; } for (var c of []); for (var d = d; false;); return [a, b, c, d] }\nreturn [f(1, 2, 3, 4)]',
    'async function f(a, b) { var { a, x: [b = b] } = { a: a, x: [] }; return [a, b] }\nreturn [f(7, 8)]',
    'class A { static async m(a) { var a = a; return a } async n(a) { var a = a + 1; return [a, arguments.length, this instanceof A] } }\nreturn [A.m(4), new A().n(4, 5)]',
    'const o = { async m(cb) { var cb = cb || (() => "d"); return cb() }, async "a b"(x) { { function x() {} } return x } };\nreturn [o.m(() => "given"), o.m(), o["a b"](3)]',
    'async function f(x) { function x() { return 1 } return x() }\nreturn [f(3)]',
    'async function f(a, a) { var a; return a }\nreturn [f(1, 2)]',
    'async function f() { var arguments; return arguments[1] }\nreturn [f(1, 2)]',
    'async function f(a) { arguments[0] = 9; const g = a => { var a = a; return a }; return [a, g(1)] }\nreturn [f(5)]',
    'const f = async (a) => { var a = a || 1; return a }, g = async function (a, b = 2) { var a = a || 1; return a + b };\nreturn [f(3), f(), g(5), g(0, 0)]',
    'async function f(a, { b }, c = 1, ...d) { return [a, b, c, d, arguments.length] }\nconst g = async ({ a }, b) => b, h = async function (a, b) { var a }, o = { async m(...a) { return a } };\nreturn [f(1, {}), f(1, {}, 2, 3, 4), o.m(), o.m(1), f.length, g.length, h.length, o.m.length]',
  ]) {
    const edited = await editScript(code, { watch: '__watch', handled: '__watch', each: '__watch', failed: '__watch', result: '__watch' });
    assert.ok(edited.includes('__watch'), code);
    assert.equal(typedCode(edited), code);
    assert.deepEqual(await Promise.all(new Function('__watch', edited)((value) => value)), await Promise.all(new Function(code)()), code);
  }
  assert.equal(await shown('async function f(opts) { var opts = opts || {x:1}; console.log(opts.x) }\nf({x:42}); 1'), '42\n→ 1');
});

test('LK-638 values keep what they are', async () => {
  for (const [code, expected] of [
    ['1/0', '→ Infinity'], ['0/0', '→ NaN'], ['null', '→ null'], ['-0', '→ -0'], ['10n ** 20n', '→ 100000000000000000000n'],
    ['console.log(Infinity, 0/0, new Map([[1,2]]), new Set([3]), /ab+/g)', 'Infinity NaN Map(1) {1 => 2} Set(1) {3} /ab+/g'],
    ['({a: undefined, b: NaN, c: [1, , "x"], d: null})', '→ {"a":undefined,"b":NaN,"c":[1,empty,"x"],"d":null}'],
    ['const o = {n: 1}; o.self = o; o', '→ {"n":1,"self":[Circular]}'],
    ['new (class Point { constructor() { this.x = 1 } })', '→ Point {"x":1}'],
    ['[new Date(0), new Error("e", {cause: 5}), Symbol("s"), function go() {}, class A {}, new Uint8Array(2)]', '→ [1970-01-01T00:00:00.000Z,Error: e (cause: 5),Symbol(s),[function go],[class A],Uint8Array(2) [0,0]]'],
    ['({get x() { throw new Error("must not run") }})', '→ {"x":[Getter]}'],
    ['console.log("%s has %d", "Ada", 3, [1]); console.log("100%", 1); console.log("%c styled", "color:red")', 'Ada has 3 [1]\n100% 1\n styled'],
    ['console.table([{a: 1, b: "x"}, {a: 22}])', '(index) | a  | b\n--------|----|--\n0       | 1  | x\n1       | 22 |'],
    ['console.table([1])', '(index) | Value\n--------|------\n0       | 1'],
    ['console.group("g"); console.warn("w"); console.groupEnd(); console.assert(1 > 2, "sum"); console.count(); console.count()', 'g\n  warn: w\nerror: Assertion failed: sum\ndefault: 1\ndefault: 2'],
    ['"text"', '→ text'],
    ['[2, 3, 5].map(x => x ** 2)', '→ [4,9,25]'],
    ['Object.create(null)', '→ {}'],
    ['new Proxy({}, { ownKeys() { throw new Error("closed") } })', '→ [cannot be shown: closed]'],
  ]) assert.equal(await shown(code), expected, code);
});

test('LK-639 what was printed stays when the script fails', async () => {
  assert.deepEqual(await run('console.log("before");\nthrow new Error("after logs")'), { logs: ['before'], error: 'Uncaught Error: after logs (line 2)' });
  assert.deepEqual(await run('console.log("step 1"); let a; a.bar'), { logs: ['step 1'], error: "Uncaught TypeError: cannot read property 'bar' of undefined (line 1)" });
  assert.deepEqual(await run('throw 5'), { logs: [], error: 'Uncaught 5' });
  const endless = await run('console.log("start");\nwhile (true) {}');
  assert.deepEqual(endless.logs, ['start']);
  assert.match(endless.error, /still running after 5 seconds and was stopped/);
});

test('LK-639 the page gets the lines and the time of the script while it runs', async () => {
  parts.length = 0;
  await run('console.log("a"); setTimeout(() => console.log("b"), 5); for (let i = 0; i < 3000; i++) console.log(i)');
  const lines = parts.flatMap((part) => part.lines || []), first = parts.findIndex((part) => part.lines);
  assert.deepEqual([lines[0], lines.slice(0, 1001).length, lines.length > 1001], ['a', 1001, true]);
  assert.ok(parts.filter((part) => part.lines).length < 2500);
  assert.ok(parts[first - 1].left > 4000 && /still running after 5 seconds/.test(parts[first - 1].late));
  assert.equal(parts.at(-1).left, null);
});

test('a script can catch its own endless calls where the browser gives a worker little stack, as Safari does', async (t) => {
  const code = `globalThis.self = { postMessage: answer => { if (!answer.part) require('node:worker_threads').parentPort.postMessage(answer); } };
    import(${JSON.stringify(new URL('../../src/tools/script-worker.js', import.meta.url).href)}).then(() => require('node:worker_threads').parentPort.on('message', data => self.onmessage({ data })));`;
  const inWorker = (stackSizeMb, script) => new Promise((done, fail) => {
    const worker = new Worker(code, { eval: true, resourceLimits: { stackSizeMb } });
    t.after(() => worker.terminate());
    worker.on('message', done).on('error', fail);
    worker.postMessage({ code: script });
  });
  const endless = 'let n = 0;\nfunction r() { n++; r(); }\ntry { r(); } catch (e) { console.log(e.name, e.message); }\nn';
  const little = await inWorker(.5, endless), enough = await inWorker(2, endless);
  assert.deepEqual([little.logs, enough.logs], [['InternalError stack overflow'], ['InternalError stack overflow']]);
  assert.ok(Number(little.value) > 100 && Number(little.value) < 1000 && Number(enough.value) > 1000, `${little.value} and ${enough.value} calls`);
  // The message names what is possible here.
  const [few, many] = (await Promise.all([.5, 2].map(size => inWorker(size, 'const r = async () => { await r(); }; r()')))).map(({ error }) => Number(/plain functions about ([\d,]+)\.$/.exec(error)[1].replace(',', '')));
  assert.ok(few < 1000 && few <= Number(little.value) && many === 1000, `${few} and ${many}`);
});

test('LK-924 left-out lines and characters are counted', async (t) => {
  // A script may run for five seconds. Here these are seconds of processor time.
  t.mock.method(Date, 'now', processorTime);
  assert.deepEqual((await run('for (let i = 1; i <= 250; i++) console.log(i); console.error("TOTAL")')).logs.slice(-2), ['250', 'error: TOTAL']);
  const { logs, value } = await run('for (let i = 1; i <= 5000; i++) console.log(i); console.log("TOTAL"); "a".repeat(12000)');
  assert.deepEqual([logs.length, logs[499], logs[500], logs[501], logs.at(-1)], [1001, '500', '… 4001 more console lines not shown …', '4502', 'TOTAL']);
  assert.equal(value, 'a'.repeat(10000) + '… (only the first 10000 characters are shown)');
  const lines = createLines(4);
  for (const text of 'abcde') lines.add(text);
  assert.deepEqual(lines.list(), ['a', 'b', '… 1 more console line not shown …', 'd', 'e']);
  // A very long list is cut without being written in full.
  const { inspect } = createConsole(() => {});
  assert.ok(inspect(Array(5e6).fill(1)).length < 10100);
});

test('LK-219 scripts are guarded without changing what they do or their lines', async () => {
  const code = `'use strict';
let out = [];
for (let i = 0; i < 3; i++) if (i === 1) continue; else out.push(i)
let n = 0
while (n < 3) while (n < 2) n++, out.push('w' + n)
  ; 
`.replace("while (n < 3) while (n < 2) n++, out.push('w' + n)\n  ; \n", "outer: while (true) do { if (++n > 3) break outer; } while (n % 2)\n") + `
const object = x => ({ x }), pair = x => (x, [x]);
function strict() { 'use strict'; return this === undefined; }
class A { constructor() { this.a = 1 } get b() { return 2 } static { for (const k in { q: 1 }) out.push(k) } }
class B extends A { constructor() { super(); this.c = 3 } }
for (const v of [1, 2]) out.push(v)
out.push(object(1).x, pair(2)[0], strict(), new B().a, new B().b)
out`;
  let calls = 0;
  const edited = await editScript(code, { guard: '__guard', place: '__place' });
  assert.equal(typedCode(edited), code);
  const plain = new Function(code + '\nreturn out')();
  assert.deepEqual(new Function('__guard', edited + '\nreturn out')(() => { calls++; }), plain);
  assert.ok(calls > 15, String(calls));
  assert.equal(edited.split('\n').length, code.split('\n').length);
  assert.equal(await editScript('let x = ;', { guard: 'g' }), null);
});

test('LK-219 scripts hand over what they throw, and do the same as before', async () => {
  // In Safari, which hides the mistakes of a page without an origin.
  const handed = [], hand = (...args) => { handed.push(args.length ? args[0] : 'caught'); return args[0]; };
  const names = { guard: '__guard', place: '__place', thrown: '__thrown' };
  const code = `'use strict';
var a = 1, b, { c, d = c } = { c: 2 }, [e] = [3];
let named = () => {}, other = function () {}, Kind = class {}, text = 'x', sum = a + c
const out = [named.name, other.name, Kind.name, text, sum, d, e]
class A { #p = 4; constructor() { this.q = 5 } get p() { return this.#p } set p(v) { this.#p = v } static s = 6; static { out.push(this.s) } }
class B extends (class extends A {}) { constructor(...all) { super(); this.all = all } }
const made = new B(7, 8); made.p = 9; out.push(made.p, made.q, made.all.length)
function first() { return second(); function second() { return typeof first } }
function* list(n) { try { while (n--) yield n } finally { out.push('end') } }
for (const v of list(2)) out.push(v)
label: for (;;) { for (;;) break label }
if (a) { out.push(first()) } else out.push('no')
const pick = ({ x }, y = x) => ({ x, y }), many = (...z) => z.length
out.push(pick({ x: 1 }).y, many(1, 2), pick.length, (() => { try { throw 'v' } catch (w) { return w } finally { out.push('f') } })())
switch (a) { case 1: out.push('one') }
do out.push(a++); while (a < 3)`;
  const edited = await editScript(code, names);
  assert.equal(typedCode(edited), code);
  assert.equal(edited.split('\n').length, code.split('\n').length);
  const plain = new Function(code + '\nreturn out')();
  assert.deepEqual(new Function('__guard', '__thrown', edited + '\nreturn out')(() => {}, hand), plain);
  assert.deepEqual(handed, ['v', 'caught']);
  // The function closest to the mistake hears of it first, and whatever is thrown stays the same.
  for (const [code, error] of [
    ['null.x', TypeError], ['const x = missing', ReferenceError], ['const { x } = null', TypeError], ['let [x] = undefined', TypeError], ['class A extends missing {}', ReferenceError], ['if (missing) {}', ReferenceError],
    ['function f() { null.x }\nconst g = () => f(), h = { get y() { return g() } };\nh.y', TypeError], ['const f = x => x.y.z;\n[{}].map(f)', TypeError], ['class A { x = null.y }\nnew A()', TypeError], ['throw new RangeError("a")', RangeError],
  ]) {
    handed.length = 0;
    const made = await editScript(code, names);
    let thrown;
    try { new Function('__guard', '__place', '__thrown', made)(() => {}, () => ({}), hand); } catch (caught) { thrown = caught; }
    assert.ok(thrown instanceof error, code);
    assert.ok(handed.length && handed.every((item) => item === thrown), code);
    assert.equal(typedCode(made), code);
  }
  // Inside of a block, a function with the name of a var is not allowed, so such a body stays outside of one.
  assert.match(await editScript('function f() { var g = 1; function g() {} return typeof g }', { thrown: 't' }), /^function f\(\) \{ var g = 1; /);
});
test('LK-219 only the address of the page is replaced, not other things called location', async () => {
  const edit = async (code) => (await editScript(code, { place: 'at' })).replace(/ \/\*lk\[\+\*\/|\/\*\]?lk\[?\*\//g, '');
  for (const [code, expected] of [
    ['location = "a"; location.href += "b"', 'at(window).location = "a"; at(window).location.href += "b"'],
    ['window.location = document.location["href"]; self["location"].reload()', 'at(window).location = at(document).location["href"]; at(self)["location"].reload()'],
    ['window.document.location; const o = { location }; top.location', 'at(window.document).location; const o = { location: at(window).location }; top.location'],
    ['function go(location) { return location } go(location)', 'function go(location) { return location } go(at(window).location)'],
    ['const l = location, { href } = location', 'const l = at(window).location, { href } = at(window).location'],
  ]) assert.equal(await edit(code), expected);
  for (const code of ['person.location = "Rome"; ({ location: 1 }).location; class A { location = 1 }', 'function go(location) { return location }', 'const { location } = person; location.city', 'try {} catch (location) { location }', '"location"']) assert.equal(await edit(code), code);
});

test('LK-220 JSON files load as a list, one record or one record per line', async () => {
  const query = 'select * from data', rows = [['1', 'x'], ['2', '']];
  for (const [name, text] of [
    ['a.json', '[\n  {"a": 1, "b": "x"},\n  {"a": 2}\n]'], ['a.json', '[{"a":1,"b":"x"},{"a":2,"b":null}]'],
    ['a.jsonl', '{"a":1,"b":"x"}\n\n{"a":2}\n'], ['a.json', '{"a":1,"b":"x"}\n{"a":2}'], ['a.jsonl', '[{"a":1,"b":"x"},\n{"a":2}]'],
  ]) assert.deepEqual([(await sql({ [name]: text }, query)).headers, (await sql({ [name]: text }, query)).rows], [['a', 'b'], rows], text);
  assert.deepEqual((await sql({ 'one.json': '{\n "a": 1\n}' }, query)).rows, [['1']]);
  assert.deepEqual((await sql({ 'n.json': '[{"tags":["x",1],"at":{"city":"Oslo","id":9007199254740993},"ok":true,"no":null}]' }, 'select *, typeof(no) from data')).rows,
    [['["x",1]', '{"city":"Oslo","id":9007199254740993}', '1', '', 'null']]);
  assert.deepEqual((await sql({ 'l.json': '[[1,"a"],[2,"b"]]' }, query)).headers, ['col1', 'col2']);
  assert.match((await sql({ 'bad.json': '[{"a": 1,}]' }, query)).error, /^bad\.json is not valid JSON\. /);
});

test('LK-221 codes keep their zeros and long numbers every digit', async () => {
  const csv = 'zip,id,longer,h,phone,n\n02134,9007199254740993,12345678901234567890,0x1A,+15551234567,1.50\n00501,5,7,0x10,+15551234568,-2\n';
  assert.deepEqual((await sql({ 'a.csv': csv }, 'select * from data')).rows, [['02134', '9007199254740993', '12345678901234567890', '0x1A', '+15551234567', '1.5'], ['00501', '5', '7', '0x10', '+15551234568', '-2']]);
  assert.deepEqual((await sql({ 'a.csv': csv }, 'select typeof(zip), typeof(id), typeof(longer), typeof(n), max(id) from data')).rows, [['text', 'integer', 'text', 'real', '9007199254740993']]);
  assert.deepEqual((await sql({ 'a.csv': csv }, "select n from data where zip = '00501' or id = 9007199254740993 order by id")).rows, [['-2'], ['1.5']]);
  const json = '[{"id":9007199254740993,"zip":"02134"},{"id":2,"zip":"5"}]';
  assert.deepEqual((await sql({ 'a.json': json }, 'select id, zip, typeof(zip) from data')).rows, [['9007199254740993', '02134', 'text'], ['2', '5', 'text']]);
  assert.match((await sql({ 'a.csv': 'v\n0.12345678901234567890\n' }, 'select * from data')).notes.join(), /more than 17 digits were rounded in v/);
});

test('LK-222 empty cells are NULL', async () => {
  const query = 'select avg(v), count(v), sum(v), min(v), max(v), count(n) from data';
  assert.deepEqual((await sql({ 'a.csv': 'v,n\n10,x\n,\n ,\n20,y\n,z' }, query)).rows, [['15', '2', '30', '10', '20', '3']]);
  assert.deepEqual((await sql({ 'a.json': '[{"v":10,"n":"x"},{"v":null},{"n":"q"},{"v":20,"n":""}]' }, query)).rows, [['15', '2', '30', '10', '20', '3']]);
  assert.deepEqual((await sql({ 'a.csv': 'v,n\n10,x\n,y\n20,z' }, 'select typeof(v) from data')).rows, [['real'], ['null'], ['real']]);
});

test('LK-631 columns are called as in the file, and equal names get a number', async () => {
  const headers = async (text) => (await sql({ 'a.csv': text }, 'select * from data')).headers;
  assert.deepEqual(await headers('user.id,user.name\n1,Ada'), ['user.id', 'user.name']);
  assert.deepEqual(await headers('first name,first-name,Name,name,,price.usd\n1,2,3,4,5,6,7'), ['first name', 'first-name', 'Name', 'name_2', 'col5', 'price.usd', 'col7']);
  assert.deepEqual((await sql({ 'a.csv': 'prénom,имя,a"b\nZoé,Анна,1' }, 'select "prénom", имя, "a""b" from data')).rows, [['Zoé', 'Анна', '1']]);
  const same = await sql([['same.csv', 'v\nfirst'], ['same.csv', 'v\nsecond'], ['Same.json', '[{"v":"third"}]']], 'select v from same union all select v from same_2 union all select v from same_3');
  assert.deepEqual([same.names, same.rows], [['same', 'same_2', 'Same_3'], [['first'], ['second'], ['third']]]);
});

test('LK-631 queries written for the changed names of 1.1.0 still work', async () => {
  for (const [query, rows] of [
    ['select first_name from data', [['Ada']]], ['select d.first_name, d.price from data d where price > 1 order by first_name', [['Ada', '2']]],
    ['select "first_name", _2024 from a', [['Ada', '3']]],
  ]) {
    const result = await sql({ 'a.csv': 'first name,price.usd,2024\nAda,2,3' }, query);
    assert.deepEqual([result.error, result.rows], [undefined, rows], query);
    assert.match(result.notes.join(), /The column "first name" is called first_name here/);
  }
  assert.deepEqual((await sql({ 'a.csv': 'data.id,order.no\n1,2' }, 'select * from data order by 1')).headers, ['data.id', 'order.no']);
  assert.match((await sql({ 'a.csv': 'a\n1' }, 'select missing from data')).error, /SQL error: no such column: missing/);
});

test('LK-631 queries with the names of 1.1.0 work when several files have such a column', async () => {
  const people = 'user name,user.id\nAda,1\nBo,2', orders = 'user name,order total\nAda,10\nBo,5', real = 'user_name,k\nAda,7\nCy,8';
  const files = { 'people.csv': people, 'orders.csv': orders, 'c.csv': real };
  // Version 1.1.0 changed the first line of every file to these names.
  const earlier = { 'people.csv': people.replace('user name,user.id', 'user_name,user'), 'orders.csv': orders.replace('user name,order total', 'user_name,order_total'), 'c.csv': real };
  for (const [query, rows] of [
    ['select p.user_name, o.order_total from people p join orders o on p.user_name = o.user_name', 2],
    ['select user_name from people union all select user_name from orders', 4],
    ['select a."user_name", b."user_name" from people a, orders b', 4],
    ['select "user_name" from orders', 2],
    ['select p.user_name, c.k from people p join c on p.user_name = c.user_name', 1],
    ['select user_name from people join orders using (user_name)', 2],
    // These name a column of another file, so SQLite would not complain.
    ['select k from c where user_name in (select user_name from people)', 1],
    ['select k from c where exists (select 1 from orders where user_name = \'Bo\')', 2],
    ['select k, order_total from c natural join orders', 1],
    // The second statement fails, not the first one.
    ['select 1; select user_name from orders', 1],
    ['create view v as select user_name from people; select 1; select v.user_name, order_total from v join orders on orders.user_name = v.user_name', 1],
    ['create table t as select "user_name" from people; insert into people (user_name) values (\'Di\'); select count(user_name) from people', 1],
    ['select max("user_name") || \' "user_name"\' from people -- "user_name"', 1],
  ]) {
    const now = await sql(files, query), then = await sql(earlier, query);
    assert.deepEqual([now.error, now.results], [then.error, then.results], query);
    assert.equal(now.rows.length, rows, query);
    assert.match(now.notes.join(), /The column "user name" is called user_name here, because the query does/, query);
  }
  // Queries with the names of the files are left alone.
  for (const [query, rows] of [
    ['select user_name, "user name" from c join people', [['Ada', 'Ada'], ['Ada', 'Bo'], ['Cy', 'Ada'], ['Cy', 'Bo']]],
    ['select user_name from c join people on k = 7', [['Ada'], ['Ada']]],
    ['select k from c where user_name in (select "user name" from people)', [['7']]],
    ['select user_name from (select "user_name" from c) join people on 1 = 1 where "user.id" = 1', [['Ada'], ['Cy']]],
    ['select k from c where user_name = (select user_name from c c2, people where k = 7 limit 1)', [['7']]],
  ]) {
    const result = await sql(files, query);
    assert.deepEqual([result.error, result.rows, result.notes], [undefined, rows, []], query);
  }
  assert.match((await sql(files, 'select user_name, missing from people')).error, /no such column: missing/);
});

test('LK-631 every statement may use the names of the file or those of 1.1.0', async () => {
  const people = 'first name,user.id\nAda,1\nBo,2\nCy,3', orders = 'user name,total\nAda,5', real = 'user_name,k\nAda,7\nDi,8';
  const rows = async (files, query) => { const { error, results } = await sql(files, query); assert.equal(error, undefined, query); return results.map((result) => result.rows.flat()); };
  const names = ['Ada', 'Bo', 'Cy'];
  for (const [query, expected] of [
    ['select first_name from people; select "first name" from people', [names, names]],
    ['select "first name" from people; select first_name from people; select "FIRST NAME" from people; select "first_name" from data', [names, names, names, names]],
    // Both names in one statement.
    ['select first_name, "first name", "user.id", user from people where "first name" = \'Bo\'', [['Bo', 'Bo', '2', '2']]],
    // The query changes tables and columns itself.
    ['begin; select first_name from people; rollback; select "first name", first_name from people limit 1', [names, ['Ada', 'Ada']]],
    ['alter table people rename column first_name to n; select n from people; drop table people; select 1', [names, ['1']]],
    ['create view v as select first_name from people; select first_name from v; select "first name" from people; select max(first_name) from v', [names, names, ['Cy']]],
    ['create table log (n); create trigger t after insert on people begin insert into log values (new.first_name); end; insert into people ("first name") values (\'Di\'); insert into people (first_name) values (\'Ed\'); select n from log; select count("first name") from people', [['Di', 'Ed'], ['5']]],
    // Words in double quotes that are no column of the table are text, as everywhere in SQLite.
    ['create table t (a); insert into t values ("first name"), ("first_name"); select a from t where a = "first name"', [['first name']]],
  ]) assert.deepEqual(await rows({ 'people.csv': people }, query), expected, query);
  const files = { 'people.csv': people.replace('first', 'user'), 'orders.csv': orders, 'c.csv': real };
  for (const [query, expected] of [
    // Read alone, each of these would find a column of another file.
    ['select k from c where user_name in (select user_name from people); select k from c where user_name in (select "user name" from people)', [['7'], ['7']]],
    ['select "user name" from people; select k from c natural join orders; select user_name from c', [names, ['7'], ['Ada', 'Di']]],
    ['create view v as select k from c where user_name in (select user_name from people); select "user name" from orders; select * from v', [['Ada'], ['7']]],
  ]) assert.deepEqual(await rows(files, query), expected, query);
  const { headers, notes } = await sql({ 'a.csv': people }, 'select max("first name") from a; select first_name from a');
  assert.deepEqual([headers, notes], [['max("first name")'], ['The column "first name" is called first_name here, because the query does.']]);
  assert.deepEqual((await sql({ 'a.csv': people }, 'select first_name from a; select * from a')).results.at(-1).columns, ['first name', 'user.id']);
  // A long list of statements.
  const many = Array.from({ length: 3000 }, (_, i) => `insert into a (first_name) values ('${i}');`).join('\n');
  assert.deepEqual(await rows({ 'a.csv': people }, many + 'select count("first name") from a'), [['3003']]);
});

test('SQL Playground reads other encodings, reports broken quotes and limits endless results', async () => {
  assert.deepEqual((await sql([['a.csv', Uint8Array.from([110, 10, 90, 111, 233])]], 'select * from data')).rows, [['Zoé']]);
  assert.match((await sql({ 'a.csv': 'a,b\n1,"x\n2,y' }, 'select * from data')).notes.join(), /has no partner/);
  assert.deepEqual((await sql({ 'a.tsv': 'a\tb,c\n1\t2,3' }, 'select * from data')).headers, ['a', 'b,c']);
  assert.deepEqual((await sql({ 'a.csv': 'a\n1' }, "select x'0aff' b, null n; select 2")).results.map(({ rows }) => rows), [[['0x0aff', '']], [['2']]]);
  const endless = await sql({ 'a.csv': 'a\n1' }, 'with recursive c(x) as (select 1 union all select x + 1 from c) select x from c');
  assert.deepEqual([endless.rows.length, endless.notes], [1000000, ['Only the first 1,000,000 rows of the result were read. Add LIMIT to the query to choose others.']]);
});

// DuckDB as in the browser, but in this process. The engine fetches missing extensions by itself, so this stand-in
// answers that there is nothing, and counts the attempts.
const asked = [];
globalThis.XMLHttpRequest = class { open(method, url) { asked.push(url); } send() { this.status = 0; } };
const duckFolder = new URL('../../node_modules/@duckdb/duckdb-wasm/dist/', import.meta.url);
const duckFile = name => fileURLToPath(new URL(name, duckFolder));
const duck = createRequire(import.meta.url)(duckFile('duckdb-node-blocking.cjs'));
const duckBundles = { mvp: { mainModule: duckFile('duckdb-mvp.wasm'), mainWorker: '' }, eh: { mainModule: duckFile('duckdb-eh.wasm'), mainWorker: '' } };
let duckEngine;
async function duckSql(files, ...queries) {
  duckEngine ??= duck.createDuckDB(duckBundles, new duck.VoidLogger(), duck.NODE_RUNTIME).then(async made => { await made.instantiate(() => {}); return made; });
  const db = await duckEngine;
  // This starts with an empty database.
  db.reset();
  db.open({});
  const connection = db.connect();
  const query = async sql => {
    const table = connection.query(sql), columns = arrowColumns(table);
    return { headers: table.schema.fields.map(({ name }) => name), rows: Array.from({ length: table.numRows }, (_, i) => columns.map(column => column[i])) };
  };
  await stayLocal(query);
  const list = (Array.isArray(files) ? files : Object.entries(files)).map(([name, contents]) => new File([contents], name));
  const { names, notes } = await loadFiles({ query, register: async (name, bytes) => db.registerFileBuffer(name, bytes), drop: async name => db.dropFile(name) }, list);
  const results = [];
  for (const text of queries) try { results.push((await query(text)).rows.map(row => row.map(cellText))); } catch (error) { results.push(duckProblem(error.message)); }
  return { names, notes, results };
}

test('LK-223 DuckDB reads JSON, JSONL and Parquet files with their types', async () => {
  const json = JSON.stringify([{ a: 1, s: "it's", tags: ['x', 'y"\\z'], at: { city: 'Oslo' }, day: '2024-01-02', mix: 1, ok: true }, { a: 2.5, s: '', tags: [], day: null, mix: 'x', ok: null }]);
  const { results: [rows, types] } = await duckSql({ 'a.json': json }, 'select * from data', 'select typeof(a), typeof(s), typeof(tags), typeof("at"), typeof(day), typeof(mix), typeof(ok) from data limit 1');
  assert.deepEqual(rows, [['1', "it's", '["x","y\\"\\\\z"]', '{"city":"Oslo"}', '2024-01-02', '1', 'true'], ['2.5', '', '[]', '', '', 'x', '']]);
  assert.deepEqual(types, [['DOUBLE', 'VARCHAR', 'VARCHAR[]', 'STRUCT(city VARCHAR)', 'DATE', 'VARCHAR', 'BOOLEAN']]);
  const lines = await duckSql({ 'b.jsonl': '{"id":9007199254740993,"v":1}\n{"id":2,"v":12345678901234567890}\n' }, 'select id, v, sum(v) over () from data order by id desc');
  assert.deepEqual(lines.results[0], [['9007199254740993', '1', '12345678901234567891'], ['2', '12345678901234567890', '12345678901234567891']]);
  const parquet = await duckSql({ 'small.parquet': samples['small-zstd.parquet'] }, 'select id, name, ids[2], st.s, raw, price, big from small where price > 1 order by id limit 1', "select typeof(ids), typeof(st), typeof(price), typeof(big) from small limit 1");
  assert.deepEqual(parquet.results, [[['1', 'name 1', '9007199254740994', 't1', '0xdead', '1.25', '12345678901234567890.123456789']], [['BIGINT[]', 'STRUCT(x BIGINT, s VARCHAR, b BLOB)', 'DECIMAL(6,2)', 'DECIMAL(38,9)']]]);
  const nested = await duckSql({ 'nested.parquet': samples['nested.parquet'] }, 'select l, s from data limit 1');
  assert.deepEqual(nested.results[0], [['[12345678901234567890.123456789,null,-0.500000000]', '{"p":0.10,"q":99999999999999999.99,"r":[{"d":-1.5,"i":"1 day"}]}']]);
  // Times of day that DuckDB cannot hold.
  const units = await duckSql({ 'units.parquet': samples['units.parquet'] }, 'select ms, ns from data');
  assert.deepEqual(units.results[0], [['10:11:12.123', '10:11:12.123456'], ['-5', '24:00:00']]);
  assert.match(units.notes.join(), /cannot hold all values of ms, us/);
});

test('LK-223 DuckDB keeps codes and long numbers of CSV files, other encodings and unusual file names', async () => {
  const csv = 'zip,id,long,mixed\n00501,9007199254740993,12345678901234567890,12345678901234567890\n02134,5,6,1.5\n';
  const { results: [rows, types] } = await duckSql({ "it's a file.csv": csv }, 'select * from it_s_a_file', 'select typeof(zip), typeof(id), typeof(long), typeof(mixed) from data limit 1');
  assert.deepEqual(rows, [['00501', '9007199254740993', '12345678901234567890', '12345678901234567890'], ['02134', '5', '6', '1.5']]);
  assert.deepEqual(types, [['VARCHAR', 'BIGINT', 'HUGEINT', 'VARCHAR']]);
  const quotes = await duckSql({ 'q.csv': "a,it's\n1,'x,y'\n2,'z'\n" }, 'select * from data', 'select "it\'s" from data where a = 2');
  assert.deepEqual(quotes.results, [[['1', 'x,y'], ['2', 'z']], [['z']]]);
  const dates = await duckSql({ 'd.tsv': 'day\tb\n31.12.2024\tx y\n01.02.2024\t\n' }, 'select day, b is null from data order by day');
  assert.deepEqual(dates.results[0], [['2024-02-01', 'true'], ['2024-12-31', 'false']]);
  const windows = await duckSql({ 'w.csv': 'a;b\r\n1;"x;1"\r\n2;y\r\n' }, 'select a, b from data');
  assert.deepEqual(windows.results[0], [['1', 'x;1'], ['2', 'y']]);
  const uneven = await duckSql({ 'u.csv': 'made by hand\na;b\n1;2\n3;4\n' }, 'select a, b from data');
  assert.deepEqual([uneven.results[0], uneven.notes], [[['1', '2'], ['3', '4']], ['u.csv: DuckDB left out the first line, because the columns differ from the lines below.']]);
  const old = await duckSql({ 'old.csv': Buffer.from('n\nZo\xe9\n', 'latin1') }, 'select n from data');
  assert.deepEqual(old.results[0], [['Zo\u00e9']]);
  assert.match(old.notes.join(), /Windows-1252/);
});

test('LK-633 files with the same name stay apart in DuckDB', async () => {
  const { names, results } = await duckSql([['same.csv', 'v\nfirst\n'], ['same.csv', 'v\nsecond\n'], ['same.json', '[{"v":"third"}]'], ['Same.csv', 'v\nfourth\n']], 'select (select v from same), (select v from same_2), (select v from same_3), (select v from "Same_4"), (select v from data)');
  assert.deepEqual(names, ['same', 'same_2', 'same_3', 'Same_4']);
  assert.deepEqual(results[0], [['first', 'second', 'third', 'fourth', 'first']]);
});

test('DuckDB Explorer shows dates, times, decimals, long numbers and intervals as DuckDB writes them', async () => {
  const { results } = await duckSql({ 'a.csv': 'v\n1\n' }, `select date '2024-01-02', date '0044-03-15 (BC)', timestamp '2024-01-02 03:04:05.123456', timestamp_ns '2024-01-02 03:04:05.123456789', time '10:11:12.5',
    1.5::decimal(9,2), -0.05::decimal(4,2), 170141183460469231731687303715884105727::hugeint, interval '14 months 2 days 3.5 seconds', 'x'::enum('x', 'y'), '\\xAA'::blob, date 'infinity', union_value(num := 2),
    {'d': date '2024-01-02', 'n': [1.50, null]}, map{'k': true}, (select sum(v) from data), null, false`);
  assert.deepEqual(results[0], [['2024-01-02', '0044-03-15 (BC)', '2024-01-02 03:04:05.123456', '2024-01-02 03:04:05.123456789', '10:11:12.5', '1.50', '-0.05', '170141183460469231731687303715884105727',
    '1 year 2 months 2 days 00:00:03.5', 'x', '0xaa', 'infinity', '2', '{"d":"2024-01-02","n":[1.50,null]}', '{"k":true}', '1', '', 'false']]);
});

test('DuckDB Explorer never asks the internet for extensions and names what is missing', async () => {
  asked.length = 0;
  const { results } = await duckSql({ 'a.json': '[{"v":1}]', 'b.csv': 'v\n2\n' }, "select json_extract('{}', '$')", 'select year(now())', "select * from read_parquet('a.json')", "select * from 'other.csv'", "select * from 'b.csv'", 'select current_date > date \'2024-01-01\', year(now()::timestamp) > 2023', `select '{"a":1}' ->> 'a'`);
  assert.match(results[0], /^json_extract needs the DuckDB extension "json", which is not part of LocalKit\.$/);
  assert.equal(results[6], '->> needs the DuckDB extension "json", which is not part of LocalKit.');
  assert.match(results[1], /needs the DuckDB extension "icu".*now\(\)::TIMESTAMP/);
  assert.match(results[2], /already loaded as tables/);
  assert.match(results[3], /Cannot access file "other\.csv"/);
  assert.deepEqual(results.slice(4, 6), [[['2']], [['true', 'true']]]);
  assert.deepEqual(asked, []);
});

const parameterNames = endpoint => endpoint.parameters.map(({ name, in: place, required }) => `${name} ${place}${required ? ' required' : ''}`);
test('LK-635 parameters of the path count, references are followed and the operation wins', () => {
  const { endpoints, notes } = openApiEndpoints({
    paths: {
      '/users/{user-id}': {
        parameters: [{ name: 'user-id', in: 'path', required: true }, { name: 'limit', in: 'query', required: true }, { name: 'limit', in: 'header' }],
        get: { parameters: [{ $ref: '#/components/parameters/P' }, { $ref: '#/components/parameters/a~1b%20c' }] },
        post: { parameters: [{ $ref: 'common.yaml#/parameters/page' }, { $ref: '#/components/parameters/loop' }, null] },
      },
      '/copy': { $ref: '#/paths/~1users~1{user-id}' },
      'x-note': 'text',
    },
    components: { parameters: { P: { $ref: '#/components/parameters/Q' }, Q: { name: 'limit', in: 'query' }, 'a/b c': { name: 'sort', in: 'query' }, loop: { $ref: '#/components/parameters/loop' } } },
  });
  assert.deepEqual(endpoints.map(({ method, path }) => `${method} ${path}`), ['GET /users/{user-id}', 'POST /users/{user-id}', 'GET /copy', 'POST /copy']);
  assert.deepEqual(parameterNames(endpoints[0]), ['user-id path required', 'limit query', 'limit header', 'sort query']);
  assert.deepEqual(parameterNames(endpoints[1]).slice(3), ['page not found: common.yaml#/parameters/page', 'loop not found: #/components/parameters/loop']);
  assert.match(notes.join(), /common\.yaml#\/parameters\/page, #\/components\/parameters\/loop\./);
});

test('LK-636 server addresses get a host, and Swagger 2 documents their own', () => {
  const url = (spec, path = '/x') => openApiEndpoints({ paths: { [path]: { get: {}, ...spec.item } }, ...spec }).endpoints[0].url;
  assert.equal(url({}), 'http://127.0.0.1:8080/x');
  assert.equal(url({ servers: [{ url: '/api/v1/' }] }), 'http://127.0.0.1:8080/api/v1/x');
  assert.equal(url({ servers: [{ url: './v1' }] }), 'http://127.0.0.1:8080/v1/x');
  assert.equal(url({ servers: [{ url: '//api.test/v1' }] }), 'http://api.test/v1/x');
  assert.equal(url({ servers: [{ url: 'https://{region}.api.test:{port}/v1/', variables: { region: { default: 'eu' }, port: { default: 8443 } } }] }), 'https://eu.api.test:8443/v1/x');
  assert.equal(url({ servers: [{ url: 'https://{name}.test' }] }), 'https://<name>.test/x');
  assert.equal(url({ servers: [{ url: 'https://a.test' }], item: { servers: [{ url: 'https://b.test' }] } }), 'https://b.test/x');
  assert.equal(url({ swagger: '2.0', host: 'api.test', basePath: '/v2', schemes: ['http', 'https'] }), 'https://api.test/v2/x');
  assert.equal(url({ swagger: '2.0', basePath: 'v2' }), 'http://127.0.0.1:8080/v2/x');
  assert.match(openApiEndpoints({ servers: [{ url: '/v1' }], paths: { '/x': { get: {} } } }).notes[0], /"\/v1" has no host/);
  assert.deepEqual(postmanUrl('https://api.test:8443/v1/items/{id}'), { raw: 'https://api.test:8443/v1/items/:id', protocol: 'https', host: ['api.test'], port: '8443', path: ['v1', 'items', ':id'], variable: [{ key: 'id', value: '<id>' }] });
});

test('LK-636 LK-637 the commands run in a shell, ask for exactly the paths of the document and leave none out', async (t) => {
  const seen = [];
  const server = createServer((request, response) => { let body = ''; request.on('data', part => { body += part; }).on('end', () => { seen.push([request.method, request.url, body].join(' ').trim()); response.end('ok'); }); });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  const paths = {
    '/users/{user-id}/x': { get: { summary: 'First line\necho RAN_SECOND_LINE\r\necho RAN_THIRD' }, post: { summary: 'With a body', requestBody: {} }, head: {}, delete: { summary: 7 } },
    "/it's/$HOME/`id`/$(id)/{a b}": { get: { summary: '\u2028' } }, '/list[1]/{a,b}/%7Bz%7D': { get: {} },
  };
  for (let i = 0; i < 30; i++) paths['/many/' + i] = { get: { summary: 'Many ' + i } };
  const { endpoints } = openApiEndpoints({ servers: [{ url: `http://127.0.0.1:${server.address().port}/api` }], paths });
  const output = await new Promise((done, failed) => execFile('sh', ['-c', curlCommands(endpoints).replaceAll('curl', 'curl -sS --max-time 20')], { timeout: 100000 }, (error, stdout, stderr) => error ? failed(error) : done(stdout + stderr)));
  assert.doesNotMatch(output, /RAN_|curl:|not found/);
  assert.deepEqual(seen, [
    'GET /api/users/<user-id>/x', 'POST /api/users/<user-id>/x {"example": true}', 'DELETE /api/users/<user-id>/x', 'HEAD /api/users/<user-id>/x',
    "GET /api/it's/$HOME/`id`/$(id)/<a%20b>", 'GET /api/list[1]/<a,b>/%7Bz%7D', ...Array.from({ length: 30 }, (_, i) => 'GET /api/many/' + i),
  ]);
});
