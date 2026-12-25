// The download of the TeX archive during the build: connections that crawl, stand still or break off, and builds that were ended.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { download, takeUnfinished } from '../download.mjs';

const content = Buffer.from(Array.from({ length: 300_000 }, (_, i) => i * 7919 % 251));

// Sends the head of the answer and the bytes up to `to`, but does not end it.
const begin = (response, from, to = content.length) => {
  response.writeHead(from ? 206 : 200, { 'content-length': content.length - from, ...(from && { 'content-range': `bytes ${from}-${content.length - 1}/${content.length}` }) });
  if (to > from) response.write(content.subarray(from, to));
};
const all = (response, from) => { begin(response, from); response.end(); };
const standsStill = (response, from) => begin(response, from, from + 50_000);
const breaksOff = (response, from) => { begin(response, from, from + 50_000); setTimeout(() => response.destroy(), 100); };
const status = (code) => (response) => { response.writeHead(code); response.end('no'); };

// A server that answers each request with the next of `answers`. The last one stays. Returns what each request asked for, the
// number of connections, the lines about the progress, and the file.
async function run(t, answers, { file = 'archive', before, ...options } = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-download-')), asked = [], said = [];
  const server = createServer((request, response) => {
    asked.push(request.headers.range);
    answers[Math.min(asked.length, answers.length) - 1](response, Number(/^bytes=(\d+)-$/.exec(request.headers.range || '')?.[1] || 0));
  });
  let connections = 0;
  server.on('connection', () => { connections++; });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); server.close(); await rm(folder, { recursive: true, force: true }); });
  const path = join(folder, file);
  if (before) await writeFile(path, before);
  const error = await download(`http://127.0.0.1:${server.address().port}/archive`, path, { say: (line) => said.push(line), pauses: [1, 1], ...options }).then(() => undefined, (one) => one);
  assert.equal(connections, asked.length, 'each request has its own connection');
  return { asked, said, error, file: await readFile(path) };
}
const isWhole = ({ error, file }) => { assert.equal(error, undefined); assert.ok(file.equals(content), `${file.length} bytes`); };
// The second request asks for the bytes after those that the first one brought.
const wentOn = ({ asked }) => { assert.equal(asked[0], undefined); assert.match(asked[1], /^bytes=[1-9]\d*-$/); };

test('a connection that crawls is replaced, and the new one goes on at the same byte', { timeout: 60_000 }, async (t) => {
  const result = await run(t, [standsStill, all], { look: 1000 });
  isWhole(result);
  wentOn(result);
  assert.deepEqual(result.said, ['  This connection is slow. Going on with a new one.']);
});

test('after some slow connections in a row the next ones get more time, so a slow line is not cut again and again, and a good connection is still found', { timeout: 60_000 }, async (t) => {
  const crawls = (response, from) => {
    begin(response, from, 0);
    let at = from;
    const step = () => { response.write(content.subarray(at, at + 10_000)); at += 10_000; if (at < content.length) setTimeout(step, 40); else response.end(); };
    setTimeout(step, 40);
  };
  // When the server cannot send a part, a new connection would begin at the first byte again.
  const noParts = await run(t, [standsStill, (response) => crawls(response, 0)], { look: 200, slow: 1e9, tries: 2 });
  isWhole(noParts);
  assert.equal(noParts.asked.length, 2);
  const slowLine = await run(t, [crawls], { look: 200, slow: 1e9, tries: 2 });
  isWhole(slowLine);
  assert.ok(slowLine.asked.length > 2 && slowLine.asked.length < 9, `${slowLine.asked.length} connections`);
  assert.equal(slowLine.said.length, slowLine.asked.length - 1);
  const progress = await run(t, [crawls], { every: 100 });
  isWhole(progress);
  assert.match(progress.said[0], /^ {2}0\.\d of 0\.3 MB, \d+ KB per second$/);
  const badStretch = await run(t, [...Array(5).fill(standsStill), all], { look: 100, tries: 2 });
  isWhole(badStretch);
  assert.equal(badStretch.asked.length, 6);
});

test('a connection that breaks off or brings nothing any more is replaced after a wait, and a server that cannot send a part sends all again', { timeout: 60_000 }, async (t) => {
  const broken = await run(t, [breaksOff, all]);
  isWhole(broken);
  wentOn(broken);
  assert.deepEqual(broken.said, ['  Interrupted: the connection broke off. Going on with a new connection.']);
  const silent = await run(t, [standsStill, all], { silence: 1000 });
  isWhole(silent);
  wentOn(silent);
  assert.deepEqual(silent.said, ['  Interrupted: nothing arrives any more. Going on with a new connection.']);
  const noParts = await run(t, [breaksOff, status(503), (response) => all(response, 0)]);
  isWhole(noParts);
  assert.equal(noParts.asked[2], noParts.asked[1]);
  // The server names another address, as GitHub does.
  const moved = await run(t, [(response) => { response.writeHead(302, { location: '/other?key=1' }); response.end('see there'); }, all], { before: content.subarray(0, 5) });
  isWhole(moved);
  assert.deepEqual(moved.asked, ['bytes=5-', 'bytes=5-']);
  // The answer begins at another byte than the one that was asked for.
  isWhole(await run(t, [breaksOff, (response) => begin(response, 7), all]));
});

test('a download goes on with the file that is there, also when all of it is there', { timeout: 60_000 }, async (t) => {
  const half = await run(t, [all], { before: content.subarray(0, 123_456) });
  isWhole(half);
  assert.deepEqual(half.asked, ['bytes=123456-']);
  const past = (response) => { response.writeHead(416, { 'content-range': `bytes */${content.length}` }); response.end(); };
  const whole = await run(t, [past], { before: content });
  isWhole(whole);
  assert.equal(whole.asked.length, 1);
  const tooLong = await run(t, [past, all], { before: Buffer.concat([content, content]) });
  isWhole(tooLong);
  assert.deepEqual(tooLong.asked, [`bytes=${2 * content.length}-`, undefined]);
});

test('a download that cannot work ends with the reason, and keeps what has arrived', { timeout: 60_000 }, async (t) => {
  const closed = createServer().listen(0, '127.0.0.1');
  await once(closed, 'listening');
  const { port } = closed.address();
  await new Promise((done) => closed.close(done));
  await assert.rejects(download(`http://127.0.0.1:${port}/archive`, join(tmpdir(), `localkit-download-${process.pid}`), { say() {}, pauses: [1] }), /^Error: The download stopped at 0\.0 MB: connect ECONNREFUSED 127\.0\.0\.1:\d+\.$/);
  await rm(join(tmpdir(), `localkit-download-${process.pid}`));
  const missing = await run(t, [status(404)]);
  assert.equal(missing.error.message, 'The download stopped at 0.0 MB: the server answered with status 404.');
  assert.equal(missing.asked.length, 1);
  const busy = await run(t, [breaksOff, status(503)]);
  assert.match(busy.error.message, /^The download stopped at 0\.\d of 0\.3 MB: the server answered with status 503\.$/);
  assert.equal(busy.asked.length, 3);
  assert.ok(busy.file.length > 0 && busy.file.equals(content.subarray(0, busy.file.length)));
});

test('a full disk ends the download at once', { skip: !existsSync('/dev/full'), timeout: 60_000 }, async (t) => {
  const said = [], server = createServer((request, response) => all(response, 0)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await assert.rejects(download(`http://127.0.0.1:${server.address().port}/archive`, '/dev/full', { say: (line) => said.push(line) }), /^Error: The download stopped at 0\.0 of 0\.3 MB: ENOSPC: no space left on device, write\.$/);
  assert.deepEqual(said, []);
});

test('a build goes on with the longest file that an ended build has left, deletes the others, and leaves the file of a build that runs', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-download-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const ended = [1, 2, 3].map(() => spawnSync(process.execPath, ['-e', '']).pid), own = ended.pop();
  await Promise.all([[`a.gz-${ended[0]}.partial`, 'short'], [`a.gz-${ended[1]}.partial`, 'the longest'], [`a.gz-${process.pid}.partial`, 'of a build that runs'], [`b.gz-${ended[0]}.partial`, 'another file, longer'], ['a.gz-x.partial', '']].map(([name, text]) => writeFile(join(folder, name), text)));
  const mine = await takeUnfinished(folder, 'a.gz', own);
  assert.equal(mine, join(folder, `a.gz-${own}.partial`));
  assert.equal(await readFile(mine, 'utf8'), 'the longest');
  assert.deepEqual((await readdir(folder)).sort(), [`a.gz-${own}.partial`, `a.gz-${process.pid}.partial`, 'a.gz-x.partial', `b.gz-${ended[0]}.partial`].sort());
  // The number of a process can come again, for example in a container.
  assert.equal(await readFile(await takeUnfinished(folder, 'a.gz', own), 'utf8'), 'the longest');
});

test('the TeX step says what to do when the archive cannot be downloaded, and deletes only a damaged file', async (t) => {
  const script = fileURLToPath(new URL('../tex-assets.mjs', import.meta.url));
  const name = `busytex-${/^const version = '(.+)';$/m.exec(await readFile(script, 'utf8'))[1]}.tar.gz`;
  const folder = await mkdtemp(join(tmpdir(), 'localkit-download-')), cache = join(folder, '.cache/localkit');
  t.after(() => rm(folder, { recursive: true, force: true }));
  await mkdir(cache, { recursive: true });
  await writeFile(join(cache, `${name}-${spawnSync(process.execPath, ['-e', '']).pid}.partial`), 'abc');
  const step = (statusCode, headers, text) => spawnSync(process.execPath, [`--import=data:text/javascript,${encodeURIComponent(`
    import https from 'node:https';
    import { EventEmitter } from 'node:events';
    import { Readable } from 'node:stream';
    https.get = (url, options, answer) => { queueMicrotask(() => answer(Object.assign(Readable.from([Buffer.from('${text}')]), { statusCode: ${statusCode}, headers: ${JSON.stringify(headers)} }))); return new EventEmitter(); };`)}`, script], { cwd: folder, encoding: 'utf8', env: { ...process.env, LOCALKIT_PROFILE: '', LOCALKIT_TEX_ARCHIVE: '' } });
  const files = async () => Promise.all((await readdir(cache)).map((file) => readFile(join(cache, file), 'utf8')));
  const missing = step(404, {}, 'no');
  assert.equal(missing.status, 1, missing.stderr);
  assert.match(missing.stderr, /^The download stopped at 0\.0 MB: the server answered with status 404\.\nThe next build goes on from there\. .*LOCALKIT_TEX_ARCHIVE/);
  assert.deepEqual(await files(), ['abc']);
  const damaged = step(206, { 'content-range': 'bytes 3-5/6' }, 'def');
  assert.equal(damaged.status, 1, damaged.stderr);
  assert.match(damaged.stderr, /The checksum of \.cache\/localkit\/\S+ does not match the pinned BusyTeX release\./);
  assert.deepEqual(await files(), []);
});
