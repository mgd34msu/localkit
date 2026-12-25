// Developer, homelab, picture, file, text and social tools through the page: what is stored, what is refused or named,
// which pictures count as the same, and long comparisons.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fillText } from '../browser.mjs';

const check = (tool, name, run, options) => ({ tool, name, timeout: 420000, async run({ open }) {
  const session = await open(options);
  await run((values, other = tool, more = { timeout: 120000 }) => session.runTool(other, values, more), session);
  assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
} });
const stored = (page) => page.evaluate(() => JSON.stringify({ ...localStorage }));
const kept = (page, id) => page.evaluate((id) => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').filter((entry) => entry.tool === id).length, id);
const until = async (test, message, seconds = 60) => {
  for (let i = 0; i < seconds * 10; i++) { if (await test()) return; await new Promise((done) => setTimeout(done, 100)); }
  assert.fail(message);
};
let folder;
const temporary = [], atEnd = () => temporary.forEach((path) => rmSync(path, { recursive: true, force: true }));
const newFolder = () => { if (!temporary.length) process.on('exit', atEnd); temporary.push(mkdtempSync(join(tmpdir(), 'localkit-other-'))); return temporary.at(-1); };
const inFolder = (name) => join(folder ??= newFolder(), name);
const magick = (name, ...args) => { execFileSync('magick', [...args, inFolder(name)]); return inFolder(name); };
const upload = (name, data) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.from(data) });
const words = (seed) => Array.from({ length: 220 }, (_, i) => 'abcdefghijklmnopqrstuvwxyz'.repeat(2).slice((i * seed * 7) % 26, ((i * seed * 7) % 26) + 2 + ((i * seed * 5) % 9))).join(' ');
const pageOfText = (name, seed, ...drawn) => magick(name, '-size', '800x1000', 'xc:white', '(', '-size', '640x', '-pointsize', '18', 'caption:' + words(seed), ')', '-geometry', '+80+80', '-composite', ...drawn);
// A TAR archive with the changes that `damage` makes.
const tar = (names, damage = () => {}) => {
  const at = newFolder();
  for (const name of names) writeFileSync(join(at, name), name.repeat(200));
  execFileSync('tar', ['--format=ustar', '-cf', 'x.tar', '-C', at, ...names], { cwd: at });
  const bytes = readFileSync(join(at, 'x.tar'));
  damage(bytes);
  return upload('x.tar', bytes);
};
const lines = (word) => Array.from({ length: 20000 }, (_, i) => `${word} line ${i}`).join('\n');

export const checks = [
  check('curl-generator', 'a password in an address or a body is in no draft, link or file of the library', async (run, { page }) => {
    for (const id of ['curl-generator', 'fetch-generator', 'axios-generator', 'httpie-generator']) {
      const { text } = await run({ url: `https://ada:PA55WORDX@127.0.0.1/${id}`, method: 'POST', body: '{"password":"PA55WORDX"}' }, id);
      assert.match(text, /PA55WORDX/, id);
    }
    await run({ url: 'https://127.0.0.1/', method: 'POST', body: 'user=ada&password=PA55WORDX' });
    await run({ input: "curl -u ada:PA55WORDX 'https://127.0.0.1/?token=PA55WORDX' -d '{\"password\":\"PA55WORDX\"}'", target: 'Axios' }, 'curl-converter');
    await run({ url: page.url().split('/#')[0] + '/healthz?token=PA55WORDX' }, 'http-client');
    await until(async () => /draft:http-client/.test(await stored(page)), 'There is no draft');
    assert.doesNotMatch(await stored(page), /PA55WORDX/);
    for (const id of ['curl-generator', 'fetch-generator', 'axios-generator', 'httpie-generator', 'curl-converter']) assert.equal(await kept(page, id), 0, id);
    await run({ url: 'https://ada:PA55WORDX@127.0.0.1/', method: 'PUT' });
    // Over plain HTTP a text box holds what is copied.
    await page.evaluate(() => document.addEventListener('copy', () => { window.copied = document.activeElement.value; }, true));
    await page.locator('[data-action="copy-link"]').click();
    await until(() => page.evaluate(() => window.copied), 'No link was copied');
    const link = Buffer.from((await page.evaluate(() => window.copied)).split('?d=')[1], 'base64url').toString();
    assert.match(link, /"method":"PUT"/);
    assert.doesNotMatch(link, /PA55WORDX/);
    await run({ url: 'https://127.0.0.1/list?page=2' });
    await until(() => kept(page, 'curl-generator'), 'A result without login data is not in Your Files');
    await until(async () => /page=2/.test(await stored(page)), 'The address is not in the draft');
  }, { plainHttp: true }),
  check('phash-duplicates', 'blank pages, scans with a dark border and any order of the files give the right groups', async (run) => {
    const pages = [1, 3, 5].map((seed) => pageOfText(`page${seed}.png`, seed)), blank = magick('blank.png', '-size', '800x1000', 'xc:white');
    const scans = [1, 3, 5].map((seed) => pageOfText(`scan${seed}.png`, seed, '-fill', 'gray30', '-draw', 'rectangle 0,0 7,999'));
    const groups = async (...files) => { const { stats, text } = await run({ files }); return [stats.Groups, stats.Duplicates, text]; };
    const none = ['0', '0', 'No near-duplicate images found.'];
    assert.deepEqual(await groups(...pages), none);
    assert.deepEqual(await groups(...scans), none);
    assert.deepEqual(await groups(pages[1], blank), none);
    for (const files of [[blank, ...pages], [...pages, blank], [pages[2], blank, pages[0], pages[1]]]) assert.deepEqual(await groups(...files), none);
    const copies = scans.map((scan, i) => magick(`copy${i}.jpg`, scan, '-resize', '50%', '-quality', '70')), other = magick('blank2.jpg', '-size', '600x750', 'xc:white');
    const set = [...scans, blank, ...copies, other];
    const inOrder = (text) => text.split(/\n?Group \d+:\n/).slice(1).map((group) => group.split('\n').map((line) => line.trim()).sort().join()).sort();
    const first = await groups(...set), last = await groups(...[...set].reverse());
    assert.deepEqual(first.slice(0, 2), ['4', '4']);
    assert.deepEqual(inOrder(last[2]), inOrder(first[2]));
    assert.deepEqual(inOrder(first[2]), ['blank.png,blank2.jpg', 'copy0.jpg,scan1.png', 'copy1.jpg,scan3.png', 'copy2.jpg,scan5.png']);
  }),
  check('text-diff', 'the page answers while 20,000 lines are compared that all differ, and Stop ends it', async (run, { page, openTool }) => {
    await openTool('text-diff');
    await fillText(page.locator('#tool-form [name="before"]'), lines('left'));
    await fillText(page.locator('#tool-form [name="after"]'), lines('right'));
    await page.locator('#tool-form #run').click();
    // The page cannot answer this while it compares by itself.
    await page.locator('#stop-run').click({ timeout: 30000 });
    await page.waitForFunction(() => !document.querySelector('#tool-form').hasAttribute('aria-busy'));
    assert.equal(await page.locator('#result .diff-output').count(), 0);
    await page.locator('#tool-form #run').click();
    await page.waitForFunction(() => document.querySelector('#result .diff-output'), null, { timeout: 120000 });
    assert.match(await page.locator('#result').innerText(), /20,?000[\s\S]*20,?000/);
    for (const id of ['diff-checker', 'markdown-diff']) {
      const { stats, text } = await run({ before: 'a\nb', after: 'a\nc', mode: 'Lines' }, id);
      assert.deepEqual([stats.Added, stats.Removed, text], ['1', '1', 'a\nb\nc'], id);
    }
    const letters = await run({ before: 'x'.repeat(3000) + 'cat', after: 'x'.repeat(3000) + 'cut', mode: 'Characters' });
    assert.deepEqual([letters.stats.Added, letters.stats.Removed], ['1', '1']);
    const json = await run({ before: JSON.stringify({ a: Array.from({ length: 3000 }, (_, i) => i) }), after: JSON.stringify({ a: Array.from({ length: 3000 }, (_, i) => i).slice(1) }) }, 'json-diff');
    assert.deepEqual([json.stats.Added, json.stats.Removed], ['0', '1']);
  }, { plainHttp: true }),
  check('tar-browser', 'files with another name in the ZIP are named, and a damaged first header hides only its own file', async (run, { page }) => {
    const alike = ['A.txt', 'a.txt', 'b', 'c', 'd', 'e'], renamed = /"a\.txt" is "a-2\.txt" in the ZIP file, because another file has the same name or one that differs only in capital letters/;
    assert.match((await run({ files: tar(alike) })).content, renamed);
    assert.match((await run({ mode: 'Browse', archiveFile: tar(alike) }, 'tar-tool')).content, renamed);
    const damaged = await run({ files: tar(['one.txt', 'two.txt', 'three.txt'], (bytes) => { bytes[2] ^= 1; }) });
    assert.deepEqual(damaged.table.map(([name]) => name), ['two.txt', 'three.txt']);
    assert.match(damaged.content, /archive is damaged: a checksum is wrong, so files are missing/);
    assert.match((await run({ files: upload('x.tar', 'no archive '.repeat(1000)) })).error, /may not be a TAR archive/);
    // A few files are offered one by one, and get another name only in the ZIP that holds all of them.
    const few = await run({ files: tar(['A.txt', 'a.txt', 'b']) });
    assert.doesNotMatch(few.content, /in the ZIP file/);
    await Promise.all([page.waitForEvent('download'), page.locator('[data-action="download-all"]').click()]);
    assert.match(await page.locator('#notice').innerText(), renamed);
  }),
  check('dockerfile-linter', 'tells what a shell behind a download gets, and settings that a program would refuse are named', async (run) => {
    const lint = async (script) => (await run({ input: `FROM alpine:3.20\nRUN ${script}\n` })).content;
    for (const script of ['curl u | sh -c "gpg --dearmor > k.gpg"', "curl u | sudo sh -c 'cat > a.list'"]) assert.doesNotMatch(await lint(script), /remote script|downloaded script/, script);
    assert.match(await lint('curl u | sh -c "sh"'), /Piping a remote script into a shell/);
    for (const script of ['curl -o a.sh u && chmod +x a.sh && ./a.sh', 'curl u -o /tmp/a.sh && chmod +x /tmp/a.sh && /tmp/a.sh', 'curl -Lo /usr/local/bin/t u && chmod +x /usr/local/bin/t && t -v']) assert.match(await lint(script), /Running a downloaded script or program without checking it/, script);
    assert.match((await run({ ports: '99999:80' }, 'docker-run-builder')).error, /99999/);
    assert.match((await run({ mode: 'Parse command', command: 'docker run --detach=false nginx:1' }, 'docker-run-builder')).text, /"extra": \[\s*"--detach=false"/);
    assert.match((await run({ domain: '~^www\\D+\\.example\\.com$' }, 'nginx-generator')).text, /server_name "?~\^www\\D\+/);
    assert.match((await run({ domain: 'example.com', spfIncludes: 'a.example, b.example', dmarcMail: 'rua=mailto:a@example.com' }, 'mail-auth-records')).text, /include:a\.example include:b\.example[\s\S]*rua=mailto:a@example\.com/);
  }),
  check('link-in-bio-generator', 'completes addresses and names left-out lines; dates and settings are kept or refused', async (run) => {
    const bio = await run({ links: 'Site | javascript:alert(1)\nShop | example.com\nwithout bar\nMail | me@example.com' });
    assert.deepEqual([...bio.text.matchAll(/<a href="([^"]*)"/g)].map(([, href]) => href), ['https://example.com', 'mailto:me@example.com']);
    assert.match(bio.content, /Line 1: Site \| javascript:alert\(1\)/);
    assert.match(bio.content, /Line 3: without bar/);
    assert.match((await run({ input: '2026-02-30T10:00Z', zone: 'UTC' }, 'timezone-converter')).error, /2026-02-30 is not in the calendar/);
    for (const input of ['5', 'hello 2026']) assert.match((await run({ input, zone: 'UTC' }, 'timezone-converter')).error, /is not a date and time/);
    assert.match((await run({ input: '2026-01-01 12:00', zone: 'Asia/Tokyo' }, 'timezone-converter')).content, /no offset, so it was read in the time zone of this device/);
    const { text } = await run({ input: '---\ntitle: A\nlayout: post\ndraft: true\n---\nbody', mode: 'Set frontmatter', title: 'B' }, 'markdown-frontmatter');
    assert.match(text, /^---\ntitle: B\nlayout: post\ndraft: true\ndate: [\d-]+\n---\nbody$/);
  }, { plainHttp: true }),
  check('json-to-xml', '20,000 objects are written completely', async (run) => {
    const { files } = await run({ input: JSON.stringify(Array.from({ length: 20000 }, (_, i) => ({ id: i, name: 'n' + i, tags: ['a', 'b'] }))) });
    const text = Buffer.from(files[0].bytes).toString();
    assert.equal(text.match(/<item>/g).length, 20000);
    assert.ok(text.endsWith('  <item>\n    <id>19999</id>\n    <name>n19999</name>\n    <tags>a</tags>\n    <tags>b</tags>\n  </item>\n</root>\n'));
  }),
];
