// Developer, data and network tools through the page: linters, converters, schedules, addresses, playgrounds, number fields.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import http from 'node:http';
import { compilesNothing } from '../other-browsers.mjs';
import { textPdf } from '../pdf-samples.mjs';

const check = (tool, name, run, { timeout, ...options } = {}) => ({ tool, name, ...(timeout && { timeout }), async run({ open }) {
  const session = await open(options);
  await run((values, other = tool, more) => session.runTool(other, values, more), session);
  assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
} });
const file = (name, buffer, mimeType = 'text/plain') => ({ name, mimeType, buffer: Buffer.from(buffer) });
const picture = (name, ...args) => file(name, execFileSync('magick', [...args, name.split('.').pop() + ':-'], { maxBuffer: 1 << 26 }), 'image/' + name.split('.').pop());
const lint = (run) => `FROM alpine:3.20\nRUN ${run}\nUSER a\nHEALTHCHECK NONE\n`;

export const checks = [
  check('dockerfile-linter', 'finds a download that reaches a shell through groups, starters, quoted commands, variables and files', async (run) => {
    for (const line of ['{ curl u; } | sh', 'curl u | sudo env X=1 bash', 'curl u | { sh; }', 'su app -c "curl u | sh"', 'X="$(curl u)"; echo "$X" | sh', '<<EOT bash\ncurl u | sh\nEOT']) {
      assert.match(JSON.stringify((await run({ input: lint(line) })).table ?? ''), /remote script into a shell/, line);
    }
    assert.match(JSON.stringify((await run({ input: lint('curl -o i.sh u && sh i.sh') })).table ?? ''), /downloaded script or program without checking it/);
    assert.equal((await run({ input: lint('curl -o i.sh u && echo "aa  i.sh" | sha256sum -c && sh i.sh') })).table?.length ?? 0, 0);
    const long = await run({ input: lint(`curl u | ${'A=1 '.repeat(20000)}x`) }, undefined, { timeout: 30000 });
    assert.equal(long.error, undefined);
  }),
  check('github-actions-linter', 'finds a step that runs a downloaded file', async (run) => {
    const { table } = await run({ input: 'on: push\npermissions: {}\njobs:\n  a:\n    runs-on: x\n    steps:\n      - run: curl -o i.sh https://x.example/i.sh\n      - run: bash i.sh\n' });
    assert.match(JSON.stringify(table ?? ''), /downloaded script or program is run without a check/);
  }),
  check('eta-calculator', 'measures, percentages and rates take decimals', async (run) => {
    const eta = await run({ distance: 12.5, speed: 62.5 });
    assert.equal(eta.error, undefined);
    assert.match(eta.content, /0h 12m/);
    assert.match((await run({ load: 7.4, capacity: 11.1, kind: 'Runtime from capacity' }, 'battery-runtime-calculator')).content, /1\.35/);
    assert.equal((await run({ load: 7.4, capacity: 11.1, kind: 'Runtime from capacity' }, 'ups-runtime-calculator')).error, undefined);
    assert.match((await run({ input: '0, 1000', percent: 99.9 }, 'percentile-calculator')).content, /999/);
    const scaled = await run({ files: file('a4.pdf', textPdf(['one']), 'application/pdf'), scale: 70.7 }, 'pdf-scale-pages');
    assert.equal(scaled.error, undefined);
    assert.equal(scaled.files.length, 1);
    assert.match((await run({ zoneA: 'Europe/London', zoneB: 'Europe/London', zoneC: 'Europe/London', date: '2026-01-05', startHour: 8.5, endHour: 9.25 }, 'meeting-window-finder')).content, /08:30–09:15/);
  }),
  check('image-filters', 'percentages of pictures and sound take decimals', async (run) => {
    const image = picture('a.png', '-size', '40x30', 'gradient:red-blue');
    for (const [id, values] of [['image-filters', { filter: 'Threshold', amount: 12.5 }], ['photo-editor', { brightness: 102.5 }], ['batch-watermark', { opacity: 33.3 }]]) {
      const result = await run({ files: image, ...values }, id);
      assert.equal(result.error, undefined, id);
      assert.ok(result.files.length || result.canvas || result.content, id);
    }
  }),
  check('crontab-generator', 'a weekday with a step goes on to Sunday', async (run) => {
    const days = new Set((await run({ dow: '6/1' })).text.match(/\b(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/g));
    assert.deepEqual([...days].sort(), ['Sat', 'Sun']);
    // Version 1.1.0 did this, and has to go on with it. It also has to answer a pasted address in words that help.
    assert.match((await run({ endpoint: 'http://x:1' }, 'wireguard-generator')).error, /is a web address\. Leave out http:\/\/ and write only x:1\./);
  }),
  check('ipv4-range-expander', 'reads one range per line', async (run) => {
    const { text, content } = await run({ input: '192.168.1.10-12\n10.0.0.0/30' });
    assert.equal(text, '192.168.1.10\n192.168.1.11\n192.168.1.12\n10.0.0.0\n10.0.0.1\n10.0.0.2\n10.0.0.3');
    assert.match(content, /Ranges/);
  }),
  check('yaml-json', 'converts both ways without losing digits, text or keys', async (run) => {
    assert.equal((await run({ mode: 'JSON to YAML', input: '{"yes":"yes","t":"07:32:00","l":0.1234567890123456789}' })).text, '"yes": "yes"\nt: "07:32:00"\nl: 0.1234567890123456789\n');
    const { text, content } = await run({ mode: 'YAML to JSON', input: 'a: 0.1234567890123456789\nb: !!binary aGk=\nc: !!float 3\nzip: 02134' });
    assert.equal(text.replace(/\s/g, ''), '{"a":0.1234567890123456789,"b":"aGk=","c":3,"zip":2134}');
    assert.match(content, /Base64 text: b\..*start with zeros.*: zip\./s);
    assert.match((await run({ mode: 'YAML to JSON', input: '1: a\n"1": b' })).error, /same name, “1”/);
    assert.match((await run({ mode: 'YAML to JSON', input: '1: a\n"1": b' }, 'yaml-formatter')).error, /same name, “1”/);
  }),
  check('toml-converter', 'keeps decimals and times with many digits or names them', async (run) => {
    const toml = await run({ mode: 'JSON to TOML', input: '{"a":0.1234567890123456789}' });
    assert.equal(toml.text, 'a = "0.1234567890123456789"\n');
    assert.match(toml.content, /every digit.*: a\./);
    assert.equal((await run({ mode: 'TOML to JSON', input: 'a = 0.1234567890123456789\nt = 12:00:00.123456789' })).text.replace(/\s/g, ''), '{"a":0.1234567890123456789,"t":"12:00:00.123456789"}');
  }),
  check('yaml-studio', 'the result of a path is quoted for readers of YAML 1.1', async (run) => {
    assert.equal((await run({ input: 'a:\n  b: "yes"\n  c: "07:32:00"\n  d: 0.1234567890123456789\n', query: '$.a' })).text, 'b: "yes"\nc: "07:32:00"\nd: 0.1234567890123456789\n');
  }),
  check('yaml-to-toml', 'names numbers that lose zeros in front', async (run) => {
    assert.match((await run({ input: 'zip: 02134\nb: 08' })).content, /start with zeros.*: zip, b\./s);
  }),
  check('json-to-xml', 'writes lists that are nested very deeply', async (run) => {
    const { error, text } = await run({ input: '['.repeat(1500) + '7' + ']'.repeat(1500) });
    assert.equal(error, undefined);
    assert.equal(text.match(/<item>/g).length, 1500);
  }),
  check('alertmanager-rules-validator', 'says when an expression is a mapping and not text', async (run) => {
    assert.match((await run({ input: 'groups:\n  - name: a\n    rules:\n      - alert: Down\n        expr: {job="api"}\n        labels: {severity: high}' })).content, /Down: expr is not text/);
  }),
  check('zip-create', 'names that differ only in capital letters are told, and results get a number', async (run) => {
    const files = [file('a.txt', '1'), file('A.txt', '2')];
    assert.match((await run({ files })).content, /only in capital letters: a\.txt and A\.txt/);
    const renamed = await run({ files, prefix: 'n-' }, 'batch-rename');
    assert.deepEqual(renamed.table.map((row) => row[1]), ['n-a.txt', 'n-A-2.txt']);
  }),
  check('bank-statement-normalizer', 'stray quotation marks do not stop a file', async (run) => {
    const { table, error } = await run({ input: 'Date,Description,Amount\n1,"Coffee "Bar" x",-4.50\n2,"5" pipe,3\n3,b,4' });
    assert.equal(error, undefined);
    assert.deepEqual(table.map((row) => row.slice(1, 3)).filter((row) => row[1] !== ''), [['Coffee "Bar" x', '-4.5'], ['b', '4']]);
  }),
  check('html-playground', 'a page that opens an address through eval, a computed name or an inner frame connects to nobody', async (run, { page }) => {
    let connections = 0;
    const server = http.createServer((request, response) => response.end('x')).on('connection', () => connections++);
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    try {
      const to = `http://127.0.0.1:${server.address().port}/x`, inner = (code) => `const f = document.createElement('iframe'); f.srcdoc = "<script>${code}<\\/script>"; document.body.append(f)`;
      for (const script of [`eval("location.href='${to}'")`, `window['loc' + 'ation'].href = '${to}'`, inner(`location.href='${to}'`)]) {
        await run({ html: '<p>x</p>', css: '', script });
        await page.waitForTimeout(800);
        assert.equal(connections, 0, script);
      }
      // The page itself still works, with a frame inside it.
      const { text } = await run({ html: '<p>x</p>', css: '', script: `addEventListener('message', (event) => console.log(event.data)); ${inner("parent.postMessage('inner', '*')")}; location.hash = '#a'; console.log(location.hash)` });
      assert.match(text, /^#a/);
    } finally { server.closeAllConnections(); server.close(); }
  }, { plainHttp: true }),
  check('html-playground', 'the text of a script has its own length, and observers do not see it change', async (run, { page }) => {
    await run({ html: '<p>x</p><script id="s">for (const x of [1]) { x; location.hash; }</script>', css: '', script: "let n = 0; new MutationObserver((list) => { n += list.length; }).observe(document, { subtree: true, characterData: true }); console.log(s.firstChild.length === s.firstChild.data.length, s.firstChild.length); setTimeout(() => console.log('changes', n), 300);" });
    await page.locator('#result .text-output', { hasText: 'changes' }).waitFor();
    assert.equal(await page.locator('#result .text-output').textContent(), 'true 42\nchanges 0');
  }, { plainHttp: true }),
  // The frame is shown 300 ms after it was put into the page, or never.
  ...[[300, 'starts when the frame has its size', 'true true'], [0, 'also starts in a frame that stays hidden', 'false false']].map(([after, name, expected]) =>
    check('html-playground', `the script ${name}`, async (run) => {
      const script = 'console.log(innerWidth > 100, document.body.getBoundingClientRect().width > 100)';
      assert.equal((await run({ html: '<p>x</p>', css: '', script })).text, expected);
    }, { plainHttp: true, init: `if (parent === self) addEventListener('DOMContentLoaded', () => {
      const style = document.createElement('style');
      style.textContent = '.preview-frame { display: none }';
      document.head.append(style);
      new MutationObserver((records, observer) => {
        if (!document.querySelector('.preview-frame')) return;
        observer.disconnect();
        if (${after}) setTimeout(() => style.remove(), ${after});
      }).observe(document.body, { childList: true, subtree: true });
    });` })),
  check('javascript-playground', 'says in plain words when functions call each other too deeply', async (run, { page }) => {
    const { error } = await run({ input: 'async function r() { return await r() }\nr()' });
    const depth = /too deeply and was stopped\. Look for a function that calls itself without an end\. Async functions can go about ([\d,]+) calls deep here, plain functions about ([\d,]+)\.$/.exec(error);
    assert.ok(depth, error);
    // How deep that is depends on the browser. What the message says is true, and a script can catch what goes deeper.
    const [later, plain] = depth.slice(1).map((calls) => Number(calls.replace(',', '')));
    // Safari compiles no script of a page over plain HTTP from another computer, and a call takes twice the room there.
    const slow = await compilesNothing(page);
    assert.ok(slow ? later >= 90 && plain >= 200 : later >= 200 && plain >= 600, error);
    // Work after which a browser compiles more of the engine. A script may calculate for 5 seconds.
    const work = `const list = Array.from({ length: 3000 }, (_, id) => ({ id }));\nfor (let i = 0; i < ${slow ? 3 : 20}; i++) JSON.parse(JSON.stringify(list.map(d => ({ ...d, i })).sort((a, b) => b.id - a.id)));\nawait new Promise(done => setTimeout(done, 300));\n`;
    for (const before of ['', work]) {
      const { text, error } = await run({ input: `${before}function r(n) { return n ? r(n - 1) : "ok" }\nr(${plain})` });
      assert.equal(error ?? text, '→ ok', before);
    }
    assert.equal((await run({ input: `async function f(n) { return n && 1 + await f(n - 1); }\nf(${later}).then(n => console.log(n)); 0` })).text, `${later}\n→ 0`);
    assert.equal((await run({ input: `let n = 0;\nfunction r() { n++; r(); }\ntry { r(); } catch (e) { console.log(e.name, e.message, n >= ${plain}); }` })).text, 'InternalError stack overflow true');
  }, { plainHttp: true }),
  check('latex-editor', 'LuaLaTeX names a damaged picture in a plain sentence', async (run) => {
    const source = (name) => `\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n\\includegraphics[width=2cm]{${name}}\n\\end{document}\n`;
    for (const name of ['bad.png', 'bad.jpg', 'bad.pdf']) {
      const { error } = await run({ files: [file('t.tex', source(name)), file(name, 'this is only text')], engine: 'LuaLaTeX', rerun: false }, undefined, { timeout: 200000 });
      assert.match(error, new RegExp(`^TeX could not use the picture ${name.replace('.', '\\.')}\\. Save it again`));
    }
  }, { timeout: 280000 }),
];
