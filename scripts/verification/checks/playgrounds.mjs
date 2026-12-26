// JavaScript, HTML, SQL and DuckDB playgrounds, OpenAPI Explorer and the two diagram tools.
import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { askServer } from '../target.mjs';

const folder = mkdtempSync(join(tmpdir(), 'localkit-playgrounds-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
// Every call gets a folder of its own: checks run side by side, and a browser refuses a file that changed after it was chosen.
let made = 0;
const file = (name, contents) => { const path = join(folder, String(++made), name); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, contents); return path; };
// Safari also notes there that a result was replaced while the page still read it. The page has caught that.
const pageErrors = (session) => assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror') && !/blob:.*due to access control checks/.test(line)), []);
const engineOf = (page) => page.context().browser()?.browserType().name() ?? 'chromium';
// `mistakes`: the typed page makes mistakes on purpose, which are page errors too.
const check = (id, tool, name, run, { mistakes = false, ...options } = {}) => ({
  tool, name: `LK-${id} ${name}`,
  async run({ open, fixtures }) { const session = await open(options); await run((values, limits) => session.runTool(tool, values, limits), session, fixtures); if (!mistakes) pageErrors(session); },
});
// Waits for the end of a worker or for a text. Browsers give a busy worker two seconds.
const until = async (test, message, seconds = 30) => {
  for (let i = 0; i < seconds * 10; i++) { if (await test()) return; await new Promise((done) => setTimeout(done, 100)); }
  assert.fail(message);
};
// Starts something that never ends, stops it, starts it again and leaves the page.
async function stopsAndLeaves(session, tool, run) {
  const { page } = session;
  await run();
  const stopShown = () => page.locator('#stop-run').waitFor().catch(async () => assert.fail('No Stop button. The page shows: ' + await page.locator('#result').textContent()));
  await stopShown();
  await page.locator('#stop-run').click();
  assert.equal(await page.locator('#result').textContent(), 'Stopped.');
  assert.ok(await page.locator('#run').isEnabled());
  await until(() => !page.workers().length, 'The worker still runs after Stop');
  await page.locator('#run').click();
  await stopShown();
  await until(() => page.workers().length, 'No worker was started');
  await page.evaluate(() => { location.hash = '#/tool/uuid-generator'; });
  await until(() => !page.workers().length, 'The worker still runs on another page');
}

export const checks = [
  check('225', 'javascript-playground', 'async functions, promises and timers run to their end', async (run) => {
    assert.equal((await run({ input: 'async function f(){return 7}; f()' })).text, '→ 7');
    assert.equal((await run({ input: 'Promise.resolve(5).then(v => console.log(v)); 1' })).text, '5\n→ 1');
    assert.equal((await run({ input: 'console.log(await new Promise(done => setTimeout(done, 50, "waited")))' })).text, 'waited');
  }, { plainHttp: true }),
  check('225', 'javascript-playground', 'a failure in an async function is reported unless something handles it', async (run) => {
    const { text, error } = await run({ input: 'setTimeout(async () => { console.log("t"); throw new Error("boom") }, 10);\n["a"].forEach(async x => { await null; missing(x) })' });
    assert.deepEqual([text, error], ["t\nUncaught ReferenceError: 'missing' is not defined (line 2)", 'Uncaught Error: boom (line 1)']);
    assert.deepEqual(await run({ input: 'const q = Promise.reject(new Error("zz")); q.catch(() => console.log("caught"))' }).then(({ text, error }) => [text, error]), ['caught', undefined]);
  }),
  check('225', 'javascript-playground', 'an async function that declares its parameter again gets the value', async (run) => {
    assert.equal((await run({ input: 'async function f(opts) { var opts = opts || { x: 1 }; console.log(opts.x) }\nf({ x: 42 }); 1' })).text, '42\n→ 1');
    assert.equal((await run({ input: "async function add(a, b) { var a = Number(a); var b = Number(b); return a + b }\nadd('2', '3').then(v => console.log(v)); 1" })).text, '5\n→ 1');
  }),
  check('225', 'javascript-playground', 'await in front of a bracket, async functions as typed, and failures in computed methods, generators and subclasses', async (run) => {
    assert.equal((await run({ input: "(async()=>{\n  await(async()=>{ console.log('hi') })();\n  for await(const x of[1,2]) console.log(x)\n})()" })).text, 'hi\n1\n2');
    assert.equal((await run({ input: 'async function load(){ return await(1) }\nconsole.log(load.constructor.name, Object.prototype.toString.call(load));\nload.toString()' })).text, 'AsyncFunction [object AsyncFunction]\n→ async function load(){ return await(1) }');
    for (const input of ["const o = { async ['go']() { throw new Error('x') } }; const p = o.go(); 1", "async function* g() { throw new Error('x') }\nconst it = g(); it.next(); 1", "class P extends Promise {}\nnew P((a, b) => b(new Error('x'))); 1"]) assert.match((await run({ input })).error ?? 'no error', /^Uncaught Error: x/, input);
  }),
  check('639', 'javascript-playground', 'an endless loop of slow built-in functions ends after a few seconds, with its lines', async (run) => {
    const started = Date.now(), { text, error } = await run({ input: 'console.log("b"); while (true) "x".repeat(1e6)' });
    assert.deepEqual([text, error], ['b', 'The script was still running after 5 seconds and was stopped. Look for a loop that never ends.']);
    assert.ok(Date.now() - started < 45000);
  }),
  check('638', 'javascript-playground', 'NaN, Infinity, Map, Set and regular expressions are shown as they are', async (run) => {
    assert.equal((await run({ input: 'console.log(Infinity, 0/0, new Map([[1,2]]), new Set([3]), /ab+/g); 1/0' })).text, 'Infinity NaN Map(1) {1 => 2} Set(1) {3} /ab+/g\n→ Infinity');
  }),
  check('639', 'javascript-playground', 'console output stays when the script fails', async (run) => {
    const { text, error } = await run({ input: 'console.log("before");\nthrow new Error("after <b>logs</b>")' });
    assert.deepEqual([text, error], ['before', 'Uncaught Error: after <b>logs</b> (line 2)']);
  }),
  check('924', 'javascript-playground', 'every line of a loop is shown, and what is left out is counted', async (run) => {
    const lines = (await run({ input: 'for (let i = 1; i <= 250; i++) console.log("row " + i); console.error("FINAL TOTAL 7"); 42' })).text.split('\n');
    assert.deepEqual([lines.length, ...lines.slice(-3)], [252, 'row 250', 'error: FINAL TOTAL 7', '→ 42']);
    assert.match((await run({ input: 'for (let i = 1; i <= 3000; i++) console.log(i)' })).text, /\n… 2000 more console lines not shown …\n[^]*\n3000$/);
    assert.match((await run({ input: 'console.log("a".repeat(12000))' })).text, /only the first 10000 characters are shown/);
  }),
  check('639', 'javascript-playground', 'an endless loop is reported, can be stopped and ends with the page', async (run, session) => {
    const { text, error } = await run({ input: 'console.log("start"); while (true) {}' });
    assert.equal(text, 'start');
    assert.match(error, /still running after 5 seconds and was stopped/);
    await stopsAndLeaves(session, 'javascript-playground', () => session.page.locator('#run').click());
  }),
  // The preview runs page scripts, so its mistakes are page errors that belong to the test.
  check('219', 'html-playground', 'the script works on a real page: innerHTML, createElement, styles, events, forms and timers', async (run, { page }) => {
    const { text, files } = await run({
      html: '<p id="message">Edit this preview.</p><form><input name="who" value="Ada"><button>Send</button></form><button id="press" onclick="console.log(this.id)">Press</button><a href="https://example.test/">away</a>',
      script: `document.querySelector('p#message').innerHTML = '<b>changed</b>';
const item = document.createElement('p');
item.textContent = 'new'; item.style.color = 'rgb(255, 0, 0)'; item.className = 'item';
document.body.append(item);
document.querySelector('#press').addEventListener('click', event => { item.textContent = 'clicked'; console.log(event.type); });
document.querySelector('form').addEventListener('submit', event => { event.preventDefault(); console.log(new FormData(event.target).get('who')); });
localStorage.setItem('n', 1);
setTimeout(() => console.log('timer', localStorage.getItem('n')), 400);
console.log(getComputedStyle(item).color, item.getBoundingClientRect().width > 100);`,
    });
    // On a busy computer the timer may already have run. Its line is checked below.
    assert.equal(text.split('\n')[0], 'rgb(255, 0, 0) true');
    const frame = page.frameLocator('#result iframe');
    assert.equal(await frame.locator('#message').innerHTML(), '<b>changed</b>');
    await frame.locator('#press').click();
    await frame.locator('form button').click();
    await frame.locator('a').click();
    assert.equal(await frame.locator('.item').textContent(), 'clicked');
    await until(async () => (await page.locator('.text-output').textContent()).split('\n').length > 5, 'Output is missing');
    assert.deepEqual((await page.locator('.text-output').textContent()).split('\n').slice(1).sort(), ['Ada', 'The link was not opened, because this preview has no network access: https://example.test/', 'click', 'press', 'timer 1']);
    assert.match(files[0].bytes.toString(), /<b>changed<\/b>';\nconst item/);
  }, { plainHttp: true }),
  {
    tool: 'html-playground', name: 'LK-219 mistakes, endless loops and blocked addresses are reported, and nothing outside the frame is within reach',
    async run({ open, origin }) {
      const session = await open(), run = (script, html = '<p>hi</p>') => session.runTool('html-playground', { html, script });
      // In the words of Chromium, Safari or Firefox.
      assert.match((await run('console.log("a");\n\nnull.foo')).text, /^a\nUncaught TypeError: (?:Cannot read properties of null \(reading 'foo'\)|null is not an object \(evaluating 'null\.foo'\)|can't access property "foo" of null) \(line 3\)$/);
      assert.match((await run('let x = ;')).text, /^Uncaught SyntaxError: (?:Unexpected token|expected expression, got) ';' \(line 1\)$/);
      assert.match((await run('console.log("s"); while (true) {}')).text, /^s\nThe script was still running after 5 seconds and was stopped/);
      const reach = await run(`const tries = { page: () => parent.document.title, cookie: () => document.cookie, top: () => { top.location = 'https://example.test/'; } };
for (const [name, go] of Object.entries(tries)) try { go(); console.log(name, 'open'); } catch (error) { console.log(name, error.name); }
console.log(self.origin);
fetch('/api/stats').then(() => console.log('fetch open'), () => console.log('fetch closed'));`, '<img src="https://example.test/a.png">');
      assert.match(reach.text, /^page SecurityError\ncookie SecurityError\ntop SecurityError\nnull\n/);
      await until(async () => /fetch closed/.test(await session.page.locator('.text-output').textContent()), 'fetch() was not refused');
      assert.match(reach.text, /Not loaded: https:\/\/example\.test\/a\.png/);
      const policyOf = async (path) => (await askServer(origin, path)).headers['content-security-policy'];
      assert.match(await policyOf('/preview-frame.html'), /^sandbox allow-scripts allow-forms allow-modals; default-src 'none'; .*connect-src 'none'.*frame-ancestors 'self'$/);
      assert.match(await policyOf('/'), /^default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; .*connect-src 'self' blob: data:/);
      // Another page that opens the frame's document without its policy gets nothing.
      await session.page.goto(origin + '/preview-frame.html');
      assert.equal(await session.page.evaluate(() => { postMessage({ page: '<p id="shown">x</p>' }, '*'); return new Promise((done) => setTimeout(() => done(document.querySelector('#shown')), 300)); }), null);
    },
  },
  check('219', 'html-playground', 'a page made only by a script has a body', async (run, { page }) => {
    for (const html of ['', '<title>T</title>', '<!-- c -->']) {
      const { text, files } = await run({ html, script: "const h = document.createElement('h1'); h.textContent = 'Hi'; document.body.append(h)" });
      assert.equal(text, undefined);
      assert.equal(await page.frameLocator('#result iframe').locator('body > h1').textContent(), 'Hi');
      assert.match(files[0].bytes.toString(), /<body><script>const h/);
    }
  }, { plainHttp: true }),
  check('219', 'html-playground', 'scripts and forms that open an address get a message, and the page stays', async (run, { page, log }) => {
    const refused = 'The address was not opened, because this preview has no network access: ', frame = page.frameLocator('#result iframe');
    const lines = async (count) => { await until(async () => (await page.locator('.text-output').allTextContents()).join().split('\n').length >= count, 'Output is missing. The page shows: ' + await page.locator('#result').textContent()); return (await page.locator('.text-output').textContent()).split('\n'); };
    await run({
      html: `<h1>Mine</h1><button onclick="if (1 && true) location.href='https://example.test/'">Go</button><form action="https://example.test/form" method="post" onsubmit="event.stopPropagation()"><input name="a"><input type="submit"></form><a href="#end">end</a><p id="end">`,
      script: "document.forms[0].submit();\nwindow.location = '/api/stats';\nlocation.reload();\nconst a = document.createElement('a'); a.href = '/api/stats'; a.click(); a.dispatchEvent(new MouseEvent('click'));\nconst s = document.createElement('script'); s.textContent = \"location.assign('/api/stats')\"; document.body.append(s); eval('1');\ntry { history.pushState({}, '', '/other'); } catch { console.log('refused'); } console.log(location.pathname);\nonhashchange = () => console.log(location.hash);",
    });
    await frame.locator('button').click();
    await frame.locator('input[type=submit]').click();
    await frame.locator('a').click();
    const notSent = 'The form was not sent, because this preview has no network access.', link = 'The link was not opened, because this preview has no network access: /api/stats';
    // Safari does not let a page without an origin change its path.
    const paths = engineOf(page) === 'webkit' ? ['refused', '/preview-frame.html'] : ['/other'];
    assert.deepEqual(await lines(9 + paths.length), [notSent, refused + '/api/stats', 'The page was not loaded again, because it was still loading.', link, link, refused + '/api/stats', ...paths, refused + 'https://example.test/', notSent, '#end']);
    assert.equal(await frame.locator('h1').textContent(), 'Mine');
    // Later, a page can load itself again.
    await run({ html: '<button onclick="location.reload()">Again</button><i></i>', script: "document.querySelector('i').textContent = Math.random(); console.log('run')" });
    const first = await frame.locator('i').textContent();
    // A page is not loaded again until 40 ms after its load event. A longer timer that starts after this event ends later.
    await frame.locator('html').evaluate(() => new Promise((done) => { const look = () => (document.readyState === 'complete' ? setTimeout(done, 80) : setTimeout(look, 20)); setTimeout(look); }));
    await frame.locator('button').click();
    await until(async () => ![first, ''].includes(await frame.locator('i').textContent()), 'The page was not loaded again');
    assert.deepEqual(await lines(1), ['run']);
    // An address that is put together from parts cannot be seen in advance. The run ends at once and says what happened.
    const started = Date.now(), { text, error } = await run({ html: '<h1>Mine</h1>', script: "console.log('before'); window['loc' + 'ation'].href = 'https://example.test/'" });
    assert.deepEqual([text, error], ['before\nThe page opened another address, which this preview cannot show, because it has no network access.', undefined]);
    assert.ok(Date.now() - started < 45000);
    await until(async () => /Run it again to see it/.test(await frame.locator('body').textContent().catch(() => '')), 'The preview does not say that the page can be run again');
    // Chromium 153 does not say who has sent the message of a page that leaves. It is known by its word, and no other word counts.
    await page.addInitScript(() => { if (self === top) { addEventListener('message', ({ source, data }) => { if (source && data?.word) window.word = data.word; }); } });
    await run({ html: '<h1>Mine</h1>', script: "console.log('before', typeof previewWord)" });
    const send = (word) => page.evaluate((word) => dispatchEvent(new MessageEvent('message', { data: { word: word ?? window.word, lines: ['before'], left: true }, source: null })), word);
    await send('');
    await send('1-2-3-4');
    assert.deepEqual(await lines(1), ['before undefined']);
    await send();
    await until(async () => /Run it again to see it/.test(await frame.locator('body').textContent().catch(() => '')), 'A message without a sender was not recognized');
    assert.equal((await lines(2))[1], 'The page opened another address, which this preview cannot show, because it has no network access.');
    assert.deepEqual(log.filter((line) => /requestfailed.*api|inline event handler/.test(line)), []);
  }),
  check('219', 'html-playground', 'early links and direct connections do not leave the frame', async (run, { page }) => {
    const reached = [];
    const server = createServer((socket) => { reached.push('TCP'); socket.on('error', () => {}).destroy(); }), udp = createSocket('udp4').on('message', () => reached.push('UDP'));
    await Promise.all([new Promise((done) => server.listen(0, '127.0.0.1', done)), new Promise((done) => udp.bind(0, '127.0.0.1', done))]);
    try {
      const address = `http://127.0.0.1:${server.address().port}/`;
      const direct = `<script>parent.postMessage('inner ' + typeof RTCPeerConnection, '*'); const c = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${udp.address().port}' }] }); c.createDataChannel('x'); c.createOffer().then(o => c.setLocalDescription(o))</script>`;
      const { text } = await run({
        html: `<link rel="prerender" href="${address}a"><meta http-equiv="refresh" content="0;url=${address}b"><textarea><b></textarea>`,
        script: `addEventListener('message', event => console.log(event.data));
const link = () => document.head.appendChild(Object.assign(document.createElement('link'), { href: '${address}' + Math.random() }));
link().rel = 'prerender'; link().setAttribute('rel', 'prerender'); link().relList.add('prerender');
document.body.insertAdjacentHTML('beforeend', '<link rel="prerender" href="${address}c">');
document.write('<link rel=prerender href=${address}d>');
document.write('<link rel="prer'); document.write('ender" href="${address}e">'); document.close();
const xml = '<x:link xmlns:x="http://www.w3.org/1999/xhtml" rel="&r;" href="${address}f"/>', read = new DOMParser().parseFromString('<!DOCTYPE a [<!ENTITY r "prerender">]>' + xml, 'application/xml');
document.head.append(document.importNode(read.documentElement, true));
const tree = document.implementation.createDocument('', 'a').documentElement;
tree.innerHTML = xml.replace('&r;', 'prerender'); document.head.append(tree.firstChild);
if (document.body.appendHTML) document.body.appendHTML('<link rel="prerender" href="${address}g">', { sanitizer: { elements: ['link'], attributes: ['rel', 'href'] } });
else document.body.insertAdjacentHTML('beforeend', '<link rel="prerender" href="${address}g">');
document.body.append(Object.assign(document.createElement('iframe'), { srcdoc: \`<iframe srcdoc='<link rel="prerender" href="${address}h">'></iframe>\` }));
document.body.append(Object.assign(document.createElement('iframe'), { srcdoc: ${JSON.stringify(direct)} }));
document.body.appendChild(document.createElement('div')).attachShadow({ mode: 'closed' }).innerHTML = '<iframe srcdoc="' + ${JSON.stringify(direct)} + '"></iframe>';`,
      });
      assert.equal(text.match(/^<link rel="prerender"> was left out, because this preview has no network access\.$/gm)?.length, 10);
      assert.match(text, /^<meta http-equiv="refresh"> was left out/m);
      await until(async () => (await page.locator('.text-output').textContent()).split('inner undefined').length === 3, 'A frame inside the page has a direct connection');
      await page.waitForTimeout(1500);
      assert.deepEqual(reached, []);
      assert.equal(await page.frameLocator('#result iframe').locator('textarea').inputValue(), '<b>');
    } finally { server.close(); udp.close(); }
  }, { mistakes: true }),
  check('219', 'html-playground', 'handlers, scripts and elements that a script adds keep the page and end their loops', async (run, { page, log }) => {
    const refused = 'The address was not opened, because this preview has no network access: /api/stats', refresh = '<meta http-equiv="refresh"> was left out, because this preview has no network access.', frame = page.frameLocator('#result iframe');
    const lines = async (count) => { await until(async () => (await page.locator('.text-output').allTextContents()).join().split('\n').length >= count, 'Output is missing. The page shows: ' + await page.locator('#result').textContent()); return (await page.locator('.text-output').textContent()).split('\n'); };
    const { text } = await run({
      html: '<h1>Mine</h1><div></div>',
      script: `document.querySelector('div').innerHTML = '<button onclick="location.href=\\'/api/stats\\'">1</button><button onclick="location = \\'/api/stats\\'">2</button><button onclick="for (;;) {}">3</button><a href="javascript:location.assign(\\'/api/stats\\')">4</a>';
const meta = document.createElement('meta'); meta.httpEquiv = 'refresh'; meta.content = '0;url=/api/stats'; document.head.append(meta);
const other = document.createElement('meta'); other.setAttribute('http-equiv', 'Refresh'); other.content = '0;url=/api/stats'; document.head.append(other);
const area = document.createElement('textarea'); area.innerHTML = '<b onclick="location.href=1">'; console.log(area.value);
document.body.append(Object.assign(document.createElement('iframe'), { srcdoc: "<script>let n = 0; for (const x of [1, 2]) n += x; parent.postMessage('inner ' + n, '*')</" + 'script>' }));
addEventListener('message', event => console.log(event.data));`,
    });
    assert.deepEqual(text.split('\n').slice(0, 3), [refresh, refresh, '<b onclick="location.href=1">']);
    await lines(4);
    for (const name of ['1', '2']) await frame.getByRole('button', { name }).click();
    await frame.locator('a').click();
    assert.deepEqual((await lines(7)).slice(3), ['inner 3', refused, refused, refused]);
    await frame.getByRole('button', { name: '3' }).click();
    assert.match((await lines(8)).at(-1), /^The script was still running after 5 seconds and was stopped/);
    assert.equal(await frame.locator('h1').textContent(), 'Mine');
    assert.deepEqual(log.filter((line) => /requestfailed.*api|\/api\/stats/.test(line)), []);
  }, { mistakes: true, plainHttp: true }),
  check('219', 'html-playground', 'a page with a policy of its own, comments in document.write() and handlers in SVG text', async (run) => {
    assert.equal((await run({ html: `<meta http-equiv="Content-Security-Policy" content="script-src 'unsafe-inline'"><p></p>`, script: "document.querySelector('p').innerHTML = '<b onclick=\"for (;;) {}\">x</b>'; console.log(document.querySelector('p').innerHTML)" })).text, '<b onclick="for (;;) {}">x</b>');
    assert.equal((await run({ html: '<script>document.write("<!-- <scr" + "ipt> --><i>1 &lt; 2</i>"); document.write("<i>a <"); document.write(" b</i>")</script><p>end</p>', script: "console.log(document.querySelectorAll('i').length, document.body.innerText.trim().replace(/\\s+/g, ' '))" })).text, '2 1 < 2a < b end');
    assert.equal((await run({ script: `const svg = new DOMParser().parseFromString('<svg xmlns="http://www.w3.org/2000/svg" onclick="for (let i = 0; i &lt; 2; i++) console.log(i)"/>', 'image/svg+xml').documentElement;
document.body.append(svg); svg.dispatchEvent(new Event('click'))` })).text, '0\n1');
  }),
  check('219', 'html-playground', 'a page that shows its own code shows what was typed', async (run, { page }) => {
    const code = '\nfor (let i = 0; i < 2; i++) {\n  i / location.href.length;\n}\n', button = `<button onclick="location.hash='z'">b</button>`, own = `code.textContent = demo.textContent;
function greet(name) {
  return "Hi " + name;
}
d.innerHTML = '${button.replaceAll("'", "\\'")}'; d.innerHTML += '';
console.log([greet, d.firstChild.onclick.toString().includes('location.hash=')].join('\\n'));
console.log(d.innerHTML + d.firstChild.getAttribute('onclick') + new XMLSerializer().serializeToString(d) + d.firstChild.attributes[0].value);
console.log(document.documentElement.outerHTML);
setTimeout(() => { d.firstChild.click(); console.log(location.hash); location.nope() }, 200);`;
    await run({ html: `<pre id="code"></pre><div id="d"></div><iframe srcdoc="<b>1</b>"></iframe><script id="demo">${code}</script>`, css: '', script: own });
    await until(async () => /nope is not/.test((await page.locator('.text-output').allTextContents()).join()), 'Output is missing');
    const text = await page.locator('.text-output').textContent();
    const frame = page.frameLocator('#result iframe');
    assert.equal(await frame.locator('#code').textContent(), code);
    // Without the functions of the page, as a style that makes scripts visible shows it.
    assert.equal(await frame.locator('#demo').textContent(), code);
    assert.ok(text.startsWith(`function greet(name) {\n  return "Hi " + name;\n}\ntrue\n${button}location.hash='z'`), text);
    assert.ok(text.includes(`<script id="demo">${code}</script><script>${own}</script></body></html>`), text);
    assert.match(text, /\n#z\nUncaught TypeError: location\.nope is not a function\.?(?: \(In '[^']*', '[^']*' is undefined\))? \(line 9\)$/);
    assert.doesNotMatch(text, /__guard|__place|lk\[|data-closed|sourceURL|<meta/);
  }, { mistakes: true, plainHttp: true }),
  check('219', 'html-playground', 'localStorage works like that of a browser', async (run) => {
    const { text } = await run({ script: `console.log(localStorage.hasOwnProperty('a'), localStorage.toString(), localStorage instanceof Storage);
localStorage.setItem('a', 1); localStorage.b = 2; localStorage.b += 1;
console.log(localStorage.hasOwnProperty('a'), Object.keys(localStorage).join(), localStorage.length, localStorage.b, localStorage.getItem('toString'), JSON.stringify(localStorage));
for (const key in localStorage) if (localStorage.hasOwnProperty(key)) console.log(key, localStorage[key]);
delete localStorage.a; localStorage.removeItem('b'); console.log(localStorage.length, localStorage.a, 'b' in localStorage, sessionStorage.length);` });
    assert.equal(text, 'false [object Storage] true\ntrue a,b 2 21 null {"a":"1","b":"21"}\na 1\nb 21\n0 undefined false 0');
  }, { plainHttp: true }),
  check('219', 'html-playground', 'mistakes that the page handles itself are not reported, others are, in the right order', async (run, { page }) => {
    // Only Chromium puts "Uncaught" into the text of the event. In Firefox its line is that of the whole page.
    const shown = async () => (await page.locator('.text-output').allTextContents()).join().replace(/^oe (?:Uncaught )?(Error: q) \d+$/m, 'oe $1');
    const shows = async (values, expected) => { await run(values); await until(async () => await shown() === expected, 'Expected: ' + expected); };
    await shows({ script: "window.onerror = (m, s, l) => { console.log('oe', m, l); return true };\nsetTimeout(() => { throw new Error('q') }, 0);\nwindow.addEventListener('unhandledrejection', e => { e.preventDefault(); console.log('ur', e.reason) }); setTimeout(() => Promise.reject(4), 20)" }, 'oe Error: q\nur 4');
    await shows({ script: "addEventListener('error', e => console.log('seen'));\nsetTimeout(() => { throw new Error('q') }, 0); setTimeout(() => console.log('next'), 0)" }, 'seen\nUncaught Error: q (line 2)\nnext');
    await shows({ script: "addEventListener('error', e => { console.log('kept'); e.stopImmediatePropagation() });\nsetTimeout(() => { throw new Error('q') }, 0)" }, 'kept\nUncaught Error: q (line 2)');
    // In Safari the answer of this attribute, unlike that of window.onerror, does not count as an answer.
    if (engineOf(page) !== 'webkit') await shows({ html: '<body onerror="console.log(\'body\'); return true">', script: "setTimeout(() => { throw new Error('q') }, 0)" }, 'body');
  }, { mistakes: true }),
  check('219', 'html-playground', 'mistakes are named with their line wherever they happen, in the words of any browser', async (run, { page }) => {
    const shown = async () => (await page.locator('.text-output').allTextContents()).join();
    const image = 'src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"', nothing = '<p>x</p>';
    for (const [name, expected, script, html = nothing] of [
      ['syntax', /^Uncaught SyntaxError: .+ \(line 2\)$/, 'let a = 1;\nlet b = ;\nlet c = 3;'],
      ['listener', /^Uncaught ReferenceError: .*missing.* \(line 2\)$/, "addEventListener('load', () => {\n  missing.x = 1;\n});"],
      ['value', /^Uncaught "text" \(line 3\)$/, "\nfunction f() {\n  throw 'text';\n}\nf()"],
      ['made before', /^Uncaught Error: made \(line 1\)$/, "const e = new Error('made');\n\nsetTimeout(() => {\n  throw e;\n})"],
      ['second mistake', /^Uncaught TypeError: .*null.* \(line 2\)$/, 'try { missing() } catch {}\nconst { a } = null;'],
      ['class', /^Uncaught ReferenceError: .*Missing.* \(line 2\)$/, '\nclass A extends Missing {}'],
      ['reported', /^Uncaught Error: mine \(line 2\)$/, "\nreportError(new Error('mine'))"],
      ['handler', /^Uncaught ReferenceError: .*greet[^(]*$/, '', `<img onload="greet()" ${image}>`],
      ['address', /^Uncaught TypeError: location\.nope is not a function(?:\. \(In 'location\.nope\(\)', 'location\.nope' is undefined\))? \(line 1\)$/, 'location.nope()'],
      ['promise', /^Uncaught TypeError: late$/, "Promise.reject(new TypeError('late'))"],
      ['page and script', /^Uncaught TypeError: [^\n]*null[^\n]*\nhi$/, "console.log('hi')", '<script>\nnull.y\n</script>' + nothing],
    ]) {
      await run({ html, css: '', script });
      await until(async () => expected.test(await shown()), `${name} is not named as expected`).catch(async (error) => { throw new Error(`${error.message}: ${await shown()}`); });
    }
    // What the page sees of it.
    await run({ html: nothing, css: '', script: "onerror = (message, file, line, column, error) => { console.log(/null/.test(message), error.name); return true; };\nfunction go(a, a) { 'x'; return this === window && a }\nconst own = () => {};\nconsole.log(go(1, 2), own.name, go.length, String(own));\nnull.b;" });
    await until(async () => await shown() === '2 own 2 () => {}\ntrue TypeError', 'The page gets other values');
  }, { mistakes: true, plainHttp: true }),
  check('219', 'html-playground', 'text that only looks like a handler stays as typed', async (run, { page }) => {
    await run({ html: `<textarea>on x="for" onclick="for(;;){}"</textarea><p title='a > onclick="for(;;){}"'>t</p><button onclick='for (one = 1; one &lt; 3; one++); this.title = "&amp;amp; " + one; for(;;){}'>loop</button>`, script: '' });
    const frame = page.frameLocator('#result iframe');
    assert.equal(await frame.locator('textarea').inputValue(), 'on x="for" onclick="for(;;){}"');
    assert.equal(await frame.locator('p').getAttribute('title'), 'a > onclick="for(;;){}"');
    await frame.locator('button').click();
    assert.equal(await frame.locator('button').getAttribute('title'), '&amp; 3');
    await until(async () => /still running after 5 seconds/.test((await page.locator('.text-output').allTextContents()).join()), 'The loop was not stopped');
  }, { mistakes: true }),
  check('219', 'html-playground', 'a run from the history shows its own page again, and Stop removes the page', async (run, { page }) => {
    await run({ script: 'console.log("run 1")' });
    await page.locator('[name=script]').fill('console.log("run 2")');
    await page.locator('#run').click();
    const shows = (text) => until(async () => (await page.locator('#result .text-output').allTextContents()).join() === text, `"${text}" is not shown`);
    await shows('run 2');
    await page.locator('[data-run-history]').nth(1).click();
    await shows('run 1');
    assert.equal(await page.locator('#result iframe').count(), 1);
    // In Firefox and Safari a frame shares its thread with the page around it, so nobody can press a button meanwhile.
    if (engineOf(page) !== 'chromium') return;
    // The engine for this pattern cannot be interrupted from inside.
    await page.locator('[name=script]').fill('/(a+)+$/.test("a".repeat(40) + "b")');
    await page.locator('#run').click();
    await page.locator('#stop-run').click();
    assert.equal(await page.locator('#result').textContent(), 'Stopped.');
    assert.equal(page.frames().length, 1);
  }),
  check('219', 'html-playground', 'the console output goes on to the next step of a recipe', async (run, { page, origin }) => {
    const step = (id, values, kind = 'auto') => ({ id, values, kind });
    const recipe = { id: 'custom-1', title: 'Preview', text: '', steps: [step('html-playground', { html: '<p>one two</p>', css: '', script: 'console.log(document.body.innerText.toUpperCase()); console.log("end")' }), step('reverse-lines', {}, 'text')], glyph: 'cyan', icon: 'layers' };
    await page.goto(origin);
    await page.evaluate((value) => localStorage.setItem('localkit:preferences', JSON.stringify({ recipes: [value] })), recipe);
    await page.goto(origin + '/#/recipes');
    await page.reload();
    await page.locator('.recipe-row', { hasText: 'Preview' }).locator('[data-recipe-run]').click();
    await until(async () => /end\s+ONE TWO/.test(await page.locator('#recipe-result').textContent()), 'The second step did not get the text');
    assert.equal(await page.locator('iframe').count(), 0);
  }),
  check('220', 'sql-playground', 'an indented JSON list loads', async (run) => {
    const { table, files } = await run({ files: file('a.json', '[\n {"a": 1, "in": {"b": 2}},\n {"a": 2}\n]'), query: 'select * from data' });
    assert.deepEqual(table, [['1', '{"b":2}'], ['2', '']]);
    assert.equal(files[0].bytes.toString().replaceAll('\r', ''), 'a,in\n1,"{""b"":2}"\n2,');
  }, { plainHttp: true }),
  check('221', 'sql-playground', 'ZIP codes and long IDs stay as they are in the file, on screen and in query-result.csv', async (run) => {
    const text = 'zip,id,h\n02134,9007199254740993,0x1A\n00501,12345678901234567890,0x10';
    const { table, files } = await run({ files: file('zip.csv', text), query: 'select * from data' });
    assert.deepEqual(table, text.split('\n').slice(1).map((line) => line.split(',')));
    assert.equal(files[0].bytes.toString().replaceAll('\r', ''), text);
  }),
  check('222', 'sql-playground', 'empty cells do not count in averages', async (run) => {
    assert.deepEqual((await run({ files: file('v.csv', 'v,n\n10,a\n,b\n20,c'), query: 'select avg(v), count(v), sum(v), min(v), max(v), typeof(v) from data' })).table, [['15', '2', '30', '10', '20', 'real']]);
  }),
  check('631', 'sql-playground', 'dots and accents in column names, and two files with one name', async (run) => {
    assert.deepEqual((await run({ files: file('u.csv', 'user.id,user.name,prénom\n1,Ada,Zoé'), query: 'select "user.name", "prénom" from u' })).table, [['Ada', 'Zoé']]);
    const same = await run({ files: [file('one/same.csv', 'v\nfirst'), file('two/same.csv', 'v\nsecond')], query: 'select * from same union all select * from same_2' });
    assert.deepEqual([same.stats.Tables, same.table], ['same, same_2', [['first'], ['second']]]);
  }),
  check('631', 'sql-playground', 'queries of version 1.1.0 work when several files have a column with a changed name', async (run) => {
    const files = [file('people.csv', 'first name,user.id\nAda,1\nBo,2'), file('orders.csv', 'first name,order total\nAda,10\nBo,5'), file('c.csv', 'first_name,k\nAda,7')];
    const query = 'select p."first_name", o.order_total, c.k from people p join orders o on p.first_name = o.first_name left join c on c.first_name = p.first_name where p.first_name in (select first_name from orders) order by 1';
    const { table, content } = await run({ files, query });
    assert.deepEqual(table, [['Ada', '10', '7'], ['Bo', '5', '']]);
    assert.match(content, /The column "first name" is called first_name here, because the query does\./);
  }),
  check('631', 'sql-playground', 'one statement may use the changed name of 1.1.0 and the next one the name in the file', async (run) => {
    const { text } = await run({ files: file('people.csv', 'first name,user.id\nAda,1\nBo,2'), query: 'select first_name from people; select "first name" from people; select first_name, "first name" from people limit 1' });
    assert.deepEqual(text.split(/\n+/).filter((line) => /Ada|Bo|first/.test(line)).map((line) => line.trim().replace(/\s*[|\t]\s*/g, ',')), ['first_name', 'Ada', 'Bo', 'first name', 'Ada', 'Bo', 'first_name,first_name', 'Ada,Ada']);
  }),
  check('632', 'sql-playground', 'the page stays usable during an endless query, which can be stopped and ends with the page', async (run, session) => {
    const { page } = session;
    await session.openTool('sql-playground');
    await page.locator('[name=files]').setInputFiles(file('e.csv', 'a\n1'));
    await page.locator('[name=query]').fill('with recursive c(x) as (select 1 union all select x+1 from c) select count(*) from c');
    await stopsAndLeaves(session, 'sql-playground', () => page.locator('#run').click());
  }),
  check('632', 'sql-playground', 'a long result is shown as a table and saved in full', async (run) => {
    const result = await run({ files: file('e.csv', 'a\n1'), query: 'with recursive c(x) as (select 1 union all select x+1 from c limit 5000) select x from c' });
    assert.deepEqual([result.stats['Result rows'], result.table.length, result.text], ['5000', 500, undefined]);
    assert.equal(result.files[0].bytes.toString().trim().split('\n').length, 5001);
  }),
  check('223', 'duckdb-explorer', 'JSON, JSONL and Parquet files become tables, offline and over plain HTTP', async (run, { log }, fixtures) => {
    const samples = await fixtures();
    const { table, stats, error, files } = await run({ files: [join(samples, 'sample.parquet'), file('one.json', '[\n  {"name": "Ada", "zip": "00501"},\n  {"name": "Bo", "zip": null}\n]'), file('two.jsonl', '{"name":"Ada","id":9007199254740993}\n')], query: 'select name, zip, id, (select count(*) from sample) > 0 from one left join two using (name) order by name' }, { timeout: 60000 });
    assert.equal(error, undefined);
    assert.deepEqual(table.slice(-2), [['Ada', '00501', '9007199254740993', 'true'], ['Bo', '', '', 'true']]);
    assert.equal(stats.Tables, 'sample, one, two');
    assert.deepEqual(log.filter((line) => line.includes('duckdb.org')), []);
    assert.match(files[0].bytes.toString(), /^name,zip,id,.*\nAda,00501,9007199254740993,true\nBo,,,true\n$/);
  }, { plainHttp: true }),
  check('633', 'duckdb-explorer', 'two files with one name keep their own rows', async (run) => {
    const { table } = await run({ files: [file('d1/same.csv', 'v\nfirst\n'), file('d2/same.csv', 'v\nsecond\n')], query: 'select (select v from same) a, (select v from same_2) b' }, { timeout: 60000 });
    assert.deepEqual(table.at(-1), ['first', 'second']);
  }),
  check('634', 'duckdb-explorer', 'an endless query can be stopped and ends with the page', async (run, session) => {
    const { page } = session;
    await session.openTool('duckdb-explorer');
    await page.locator('[name=files]').setInputFiles(file('v.csv', 'v\n1\n'));
    await page.locator('[name=query]').fill('select count(*) from range(100000000000000)');
    await stopsAndLeaves(session, 'duckdb-explorer', async () => {
      await page.locator('#run').click();
      await until(async () => /Running query/.test(await page.locator('#result').textContent()), 'The query did not start', 60);
    });
  }),
  check('223', 'duckdb-explorer', 'dates and decimals are written as DuckDB writes them', async (run) => {
    const { table } = await run({ files: file('d.csv', 'day,price\n2024-01-02,1.5\n'), query: "select day, day + interval 1 hour, 1.5::decimal(9,2), sum(1), interval 14 month, 'x'::enum('x','y') from data group by day" }, { timeout: 60000 });
    assert.deepEqual(table.at(-1), ['2024-01-02', '2024-01-02 01:00:00', '1.50', '1', '1 year 2 months', 'x']);
  }),
  check('635', 'openapi-explorer', 'the docs name the parameters of the path and those behind references', async (run) => {
    const input = JSON.stringify({ openapi: '3.0.0', paths: { '/users/{user-id}': { parameters: [{ name: 'user-id', in: 'path', required: true }], get: { summary: 'Get', parameters: [{ $ref: '#/components/parameters/P' }] } } }, components: { parameters: { P: { name: 'limit', in: 'query' } } } });
    assert.match((await run({ input, mode: 'Markdown docs' })).text, /Parameters: `user-id` \(path, required\), `limit` \(query\)/);
  }),
  check('636', 'openapi-explorer', 'requests.sh stays a list of comments and complete commands', async (run) => {
    const input = JSON.stringify({ openapi: '3.0.0', servers: [{ url: '/api/v1' }], paths: { "/users/{user-id}/it's": { get: { summary: 'First line\necho RAN_SECOND_LINE' } } } });
    const { files: [{ bytes }], content } = await run({ input, mode: 'cURL snippets' });
    assert.equal(bytes.toString(), "#!/bin/sh\n# Generated from the OpenAPI document. Replace <placeholders>.\n# First line echo RAN_SECOND_LINE\ncurl -X GET \\\n  'http://127.0.0.1:8080/api/v1/users/<user-id>/it'\\''s'\n");
    assert.match(content, /"\/api\/v1" has no host/);
  }, { plainHttp: true }),
  check('637', 'openapi-explorer', 'all 30 endpoints get a command', async (run) => {
    const input = JSON.stringify({ openapi: '3.0.0', paths: Object.fromEntries(Array.from({ length: 30 }, (_, i) => ['/p' + i, { get: {} }])) });
    const { text, stats } = await run({ input, mode: 'cURL snippets' });
    assert.deepEqual([text.match(/^curl /gm).length, stats.Endpoints], [30, '30']);
  }),
  check('224', 'mermaid-studio', 'every kind of diagram has its words on screen, in diagram.svg and in diagram.png', async (run, { page }) => {
    const diagrams = {
      'Files|Valid?|yes|Process now|Report error': 'flowchart LR\n  A[Files] --> B{Valid?}\n  B -->|yes| C[Process now]\n  B -->|no| D["Report error"]',
      'Own setting|Second box': '%%{init: {"htmlLabels": true, "flowchart": {"htmlLabels": true}}}%%\nflowchart TD\n  P[Own setting] --> Q[Second box]',
      'Animal|+String name|inherits|Duck': 'classDiagram\n  class Animal {\n    +String name\n  }\n  Animal <|-- Duck : inherits',
      'Idle|start|Running': 'stateDiagram-v2\n  [*] --> Idle\n  Idle --> Running : start',
      'CUSTOMER|places|ORDER': 'erDiagram\n  CUSTOMER ||--o{ ORDER : places',
      'Top idea|Origins': 'mindmap\n  root((Top idea))\n    Origins',
      'My day|Work|Make tea': 'journey\n  title My day\n  section Work\n    Make tea: 5: Me',
    };
    for (const [words, input] of Object.entries(diagrams)) {
      const { files } = await run({ input, output: 'PNG download' });
      const shown = await page.locator('#result .shown-document svg').evaluate((svg) => [...svg.querySelectorAll('text')].filter((node) => node.getBoundingClientRect().width > 1).map((node) => node.textContent.trim()).join('|'));
      const saved = await page.evaluate((source) => {
        const parsed = new DOMParser().parseFromString(source, 'image/svg+xml');
        return parsed.querySelector('parsererror') ? 'not valid' : [...parsed.querySelectorAll('text')].map((node) => node.textContent.trim()).join('|');
      }, files[1].bytes.toString());
      for (const word of words.split('|')) assert.ok(shown.includes(word) && saved.includes(word), `${word} is missing: ${shown} / ${saved}`);
      assert.equal(files[0].name, 'diagram.png');
    }
  }),
  check('224', 'mermaid-studio', 'the words are in the pixels of the PNG, dark themes get a dark sheet and bold tags are applied', async (run, { page }) => {
    const pixels = async (label, head = '') => {
      const { files } = await run({ input: `${head}flowchart LR\n  A["${label}"]`, output: 'PNG download' });
      return page.evaluate(async (base64) => {
        const picture = await createImageBitmap(await (await fetch('data:image/png;base64,' + base64)).blob());
        const canvas = new OffscreenCanvas(picture.width, picture.height), context = canvas.getContext('2d');
        context.drawImage(picture, 0, 0);
        const { data } = context.getImageData(0, picture.height * 0.3, picture.width, picture.height * 0.4);
        let dark = 0;
        for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 300) dark++;
        return { share: dark / (data.length / 4), corner: [...context.getImageData(0, 0, 1, 1).data] };
      }, files[0].bytes.toString('base64'));
    };
    const words = await pixels('WWWWWWWWWW'), dots = await pixels('..........');
    assert.ok(words.share > dots.share + 0.02, JSON.stringify([words, dots]));
    assert.deepEqual(words.corner, [255, 255, 255, 255]);
    assert.deepEqual((await pixels('x', '%%{init: {"theme": "dark"}}%%\n')).corner, [51, 51, 51, 255]);
    await run({ input: 'flowchart LR\n  A["one <b>two</b> a < b"]' });
    const label = page.locator('#result .shown-document .node text');
    assert.match(await label.textContent(), /^one two\s*a\s*< b$/);
    assert.equal(await label.locator('tspan', { hasText: /^two$/ }).last().evaluate((node) => getComputedStyle(node).fontWeight), '700');
  }),
  check('224', 'mermaid-studio', 'a very tall diagram is saved, and a mistake leaves nothing on the page', async (run, { page }) => {
    const tall = await run({ input: 'flowchart TD\n' + Array.from({ length: 160 }, (_, i) => `  n${i} --> n${i + 1}`).join('\n'), output: 'PNG download' }, { timeout: 60000 });
    assert.equal(tall.error, undefined);
    const [width, height] = [16, 20].map((at) => tall.files[0].bytes.readUInt32BE(at));
    assert.ok(width > 250 && height >= 16384, `${width} × ${height}`);
    assert.match((await run({ input: 'flowchart LR\n  A[' })).error, /^Mermaid render error/);
    assert.equal(await page.locator('body > [id^=dlocalkit]').count(), 0);
  }),
  check('224', 'dot-diagram', 'graph.svg keeps labels and links, and a very tall graph is saved as a PNG', async (run, { page }) => {
    const { files } = await run({ input: 'digraph { a [label=<one <b>two</b><br/>three>, URL="https://example.com/?a=1&b=2"]; a -> b [label="errors & more"] }', output: 'PNG download' });
    assert.deepEqual(files.map(({ name }) => name), ['graph.png', 'graph.svg']);
    const svg = files[1].bytes.toString();
    assert.equal(await page.evaluate((source) => new DOMParser().parseFromString(source, 'image/svg+xml').querySelectorAll('parsererror').length, svg), 0);
    for (const part of ['two', 'three', 'errors &amp; more', 'https://example.com/?a=1&amp;b=2']) assert.ok(svg.includes(part), part);
    const tall = await run({ input: `digraph { ${Array.from({ length: 200 }, (_, i) => `n${i} -> n${i + 1};`).join(' ')} }`, output: 'PNG download' });
    assert.ok(tall.files?.[0]?.bytes.length > 24 && tall.files[0].bytes.readUInt32BE(20) >= 16384, tall.error || 'graph.png is empty');
  }),
];
