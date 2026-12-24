// Starts server.mjs in temporary folders with a small stand-in for dist/ and looks at the files it sends compressed.
// LOCALKIT_TEST_SERVER tests another server.mjs, for example the one of an older version.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { connect, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { brotliDecompressSync, gunzipSync, gzipSync } from 'node:zlib';

const serverFile = resolve(process.env.LOCALKIT_TEST_SERVER || fileURLToPath(new URL('../../server.mjs', import.meta.url)));
const work = mkdtempSync(join(tmpdir(), 'localkit-compression-'));
const running = [];
after(() => {
  for (const child of running) child.kill('SIGKILL');
  rmSync(work, { recursive: true, force: true });
});

// Makes the server print a line for every file that it compresses.
const counter = join(work, 'counter.mjs');
writeFileSync(counter, `
import zlib from 'node:zlib';
import { syncBuiltinESMExports } from 'node:module';
for (const name of ['gzip', 'brotliCompress']) {
  const original = zlib[name];
  zlib[name] = (contents, ...rest) => { console.log('compressing ' + name + ' ' + contents.length); return original(contents, ...rest); };
}
syncBuiltinESMExports();
`);

const script = Array.from({ length: 4000 }, (_, i) => `export const value${i} = ${(i * 7919) % 1009};\n`).join('');
const freePort = () => new Promise((done) => {
  const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => done(port)); });
});
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
async function until(condition) {
  for (let i = 0; i < 500 && !(await condition()); i++) await wait(20);
}
let folders = 0;
async function start(files) {
  const dir = join(work, 'server-' + ++folders);
  mkdirSync(join(dir, 'dist/assets'), { recursive: true });
  copyFileSync(serverFile, join(dir, 'server.mjs'));
  for (const [name, contents] of Object.entries({ 'index.html': '<!doctype html><title>LocalKit</title>', 'assets/app.js': script, ...files })) writeFileSync(join(dir, 'dist', name), contents);
  const port = await freePort();
  const child = spawn(process.execPath, ['--import', pathToFileURL(counter).href, 'server.mjs'], { cwd: dir, env: { PATH: process.env.PATH, HOME: process.env.HOME, HOST: '127.0.0.1', PORT: String(port) } });
  running.push(child);
  const server = {
    dir, port, log: '',
    compressed: () => server.log.split('\n').filter((line) => line.startsWith('compressing')),
    get: (path, accept, { headers = {}, ...options } = {}) => new Promise((done, failed) => {
      const request = httpRequest({ host: '127.0.0.1', port, path, agent: false, ...options, headers: { ...(accept === undefined ? {} : { 'Accept-Encoding': accept }), ...headers } }, (response) => {
        const parts = [];
        response.on('data', (part) => parts.push(part));
        response.on('error', failed);
        response.on('end', () => {
          const body = Buffer.concat(parts);
          const { 'content-encoding': coding = 'plain', etag, vary } = response.headers;
          done({ status: response.statusCode, headers: response.headers, body, coding, etag, vary });
        });
      });
      request.on('error', failed);
      request.end();
    }),
    stats: async () => JSON.parse((await server.get('/api/stats')).body),
  };
  for (const output of [child.stdout, child.stderr]) output.on('data', (part) => { server.log += part; });
  await until(() => /listening on http:/.test(server.log) || child.exitCode !== null);
  assert.match(server.log, /listening on http:/);
  return server;
}
const decode = { plain: (body) => body, gzip: gunzipSync, br: brotliDecompressSync };

test('text and WebAssembly files are sent compressed, and arrive unchanged', async () => {
  const engine = Buffer.from(script.repeat(3));
  const files = { 'engine.wasm': engine, 'style.css': script, 'page.html': script, 'data.json': script, 'picture.svg': script, 'list.txt': script, 'worker.mjs': script, 'manifest.webmanifest': script };
  const server = await start(files);
  for (const [name, contents] of Object.entries({ 'assets/app.js': script, ...files })) {
    for (const coding of ['gzip', 'br']) {
      const reply = await server.get('/' + name, coding);
      assert.deepEqual([reply.status, reply.coding, reply.vary], [200, coding, 'Accept-Encoding'], name);
      assert.equal(Number(reply.headers['content-length']), reply.body.length, name);
      assert.ok(reply.body.length < contents.length / 2, name);
      assert.ok(decode[coding](reply.body).equals(Buffer.from(contents)), name);
      const head = await server.get('/' + name, coding, { method: 'HEAD' });
      delete head.headers.date;
      delete reply.headers.date;
      assert.deepEqual([head.headers, head.body.length], [reply.headers, 0], name);
    }
    const plain = await server.get('/' + name);
    assert.deepEqual([plain.coding, plain.vary, plain.body.equals(Buffer.from(contents))], ['plain', 'Accept-Encoding', true], name);
  }
  const { headers } = await server.get('/engine.wasm', 'gzip');
  assert.equal(headers['content-type'], 'application/wasm');
  assert.equal((await server.get('/assets/app.js', 'gzip')).headers['cache-control'], 'public, max-age=31536000, immutable');
});

test('Accept-Encoding decides on the form', async () => {
  const server = await start();
  for (const [accept, coding] of [
    ['gzip, deflate, br, zstd', 'br'], ['gzip, deflate', 'gzip'], ['GZip', 'gzip'], ['BR;Q=1.0', 'br'], ['*', 'br'], ['br;q=0, *', 'gzip'], ['gzip;q=0.8, br;q=0.2', 'gzip'],
    ['gzip ; q=0.5 ,br; q=0', 'gzip'], ['identity;q=0, gzip', 'gzip'], ['identity;q=0.5, gzip;q=0.5', 'gzip'],
    [undefined, 'plain'], ['', 'plain'], [',', 'plain'], ['deflate', 'plain'], ['identity', 'plain'], ['gzip;q=0', 'plain'], ['gzip;q=0.000, br;q=0', 'plain'], ['*;q=0', 'plain'], ['identity;q=0', 'plain'],
    ['identity, gzip;q=0.5', 'plain'], ['gzip;q=some', 'plain'], ['notgzip', 'plain'],
  ]) assert.equal((await server.get('/assets/app.js', accept)).coding, coding, String(accept));
});

test('compressed, small and very large files, answers of the API and errors stay as they are', async () => {
  const noise = randomBytes(5000);
  const server = await start({ 'font.woff2': script, 'picture.png': script, 'words.gz': script, 'small.js': 'export {};', 'large.wasm': Buffer.alloc(8e6 + 1), 'noise.wasm': noise });
  for (const path of ['/font.woff2', '/picture.png', '/words.gz', '/small.js', '/large.wasm', '/', '/api/stats', '/healthz', '/missing.js']) {
    const reply = await server.get(path, 'gzip, br');
    assert.deepEqual([reply.coding, reply.vary], ['plain', undefined], path);
  }
  // This one does not get smaller.
  const reply = await server.get('/noise.wasm', 'gzip');
  assert.deepEqual([reply.coding, reply.vary, reply.body.equals(noise)], ['plain', 'Accept-Encoding', true]);
  assert.equal(reply.etag, (await server.get('/noise.wasm')).etag);
  assert.equal((await server.get('/noise.wasm', 'gzip', { headers: { 'If-None-Match': reply.etag } })).status, 304);
});

test('each form has its own tag, and unchanged files get 304', async () => {
  const server = await start();
  const tags = {};
  for (const accept of ['identity', 'gzip', 'br']) tags[accept] = (await server.get('/assets/app.js', accept)).etag;
  assert.equal(new Set(Object.values(tags)).size, 3);
  const ask = (accept, headers) => server.get('/assets/app.js', accept, { headers });
  for (const [accept, value, tag] of [
    ['gzip', tags.gzip, tags.gzip], ['gzip', `"other", W/${tags.gzip}`, tags.gzip], ['br, gzip', tags.gzip, tags.gzip], ['gzip', tags.identity, tags.identity],
    ['gzip', '*', tags.gzip], [undefined, tags.identity, tags.identity],
  ]) {
    const reply = await ask(accept, { 'If-None-Match': value });
    assert.deepEqual([reply.status, reply.etag, reply.vary, reply.body.length, reply.coding], [304, tag, 'Accept-Encoding', 0, 'plain'], `${accept} ${value}`);
  }
  // A copy that this browser could not read is sent again.
  for (const accept of [undefined, 'br', 'gzip;q=0']) assert.equal((await ask(accept, { 'If-None-Match': tags.gzip })).status, 200);
  const { 'last-modified': modified } = (await ask('gzip')).headers;
  const since = await ask('gzip', { 'If-Modified-Since': modified });
  assert.deepEqual([since.status, since.etag], [304, tags.gzip]);
  assert.equal((await ask('gzip', { 'If-Modified-Since': modified, 'If-None-Match': '"other"' })).status, 200);
  // A new build replaces files while the server runs.
  const file = join(server.dir, 'dist/assets/app.js');
  writeFileSync(file, script.replace('value0', 'value_'));
  utimesSync(file, new Date(), new Date(Date.now() + 5000));
  const reply = await ask('gzip', { 'If-None-Match': tags.gzip });
  assert.equal(reply.status, 200);
  assert.match(gunzipSync(reply.body).toString(), /^export const value_ /);
});

test('the start page is compressed ahead, other files once, and nothing is written to the disk', async () => {
  const page = `<!doctype html><script type="module" src="/assets/app.js"></script><p>${'LocalKit '.repeat(200)}`;
  const server = await start({ 'index.html': page, 'assets/tool.js': script + script });
  const list = () => readdirSync(server.dir, { recursive: true }).sort();
  const before = list();
  await until(() => server.compressed().length >= 4);
  const ahead = [`compressing gzip ${page.length}`, `compressing gzip ${script.length}`, `compressing brotliCompress ${page.length}`, `compressing brotliCompress ${script.length}`];
  assert.deepEqual(server.compressed(), ahead);
  for (const path of ['/', '/index.html', '/assets/app.js', '/assets//app.js']) assert.equal((await server.get(path, 'gzip')).coding, 'gzip', path);
  const replies = await Promise.all(Array.from({ length: 12 }, () => server.get('/assets/tool.js', 'gzip')));
  assert.ok(replies.every((reply) => gunzipSync(reply.body).toString() === script + script));
  await server.get('/assets/tool.js', 'gzip');
  await until(() => server.compressed().length > ahead.length);
  assert.deepEqual(server.compressed(), [...ahead, `compressing gzip ${script.length * 2}`]);
  assert.deepEqual(list(), before);
  // A new build arrives while the server runs. Its page and script are compressed as well as those of the first one.
  const next = script + '// next build\n';
  writeFileSync(join(server.dir, 'dist/assets/next.js'), next);
  writeFileSync(join(server.dir, 'dist/index.html'), page.replace('app.js', 'next.js'));
  await server.get('/', 'gzip');
  const prepared = () => server.compressed().filter((line) => line.endsWith(' ' + next.length));
  await until(() => prepared().length >= 2);
  assert.deepEqual(prepared(), [`compressing gzip ${next.length}`, `compressing brotliCompress ${next.length}`]);
  assert.equal((await server.get('/assets/next.js', 'gzip')).body.length, gzipSync(next, { level: 9 }).length);
});

test('compressed copies share 32 MB, and those used longest ago make room, but not the start page', async () => {
  // Random letters: each of these files takes about 5.5 MB.
  const files = Object.fromEntries(Array.from({ length: 7 }, (_, i) => [`assets/engine${i}.js`, randomBytes(5.5e6).toString('base64')]));
  const server = await start({ 'index.html': '<script src="/assets/app.js"></script>', ...files });
  const names = Object.keys(files);
  const large = () => server.compressed().filter((line) => !line.endsWith(' ' + script.length));
  await until(() => server.compressed().length >= 2);
  let kept = 0;
  for (const name of names) {
    const { body } = await server.get('/' + name, 'gzip');
    kept += body.length;
    await server.get('/' + names[1], 'gzip');
  }
  assert.ok(kept > 32 * 1024 * 1024, String(kept));
  // The lines can arrive a little later than the answers.
  await until(() => large().length >= names.length);
  for (const name of [names[1], names.at(-1), names[0]]) assert.equal(gunzipSync((await server.get('/' + name, 'gzip')).body).toString(), files[name]);
  await until(() => large().length > names.length);
  assert.equal((await server.get('/assets/app.js', 'gzip')).body.length, gzipSync(script, { level: 9 }).length);
  assert.equal(server.compressed().length, names.length + 3, 'only the file that was used longest ago is compressed again');
});

test('the statistics count what was sent, and cancelled downloads leave the server working', async () => {
  const large = randomBytes(3.5e6).toString('hex');
  const server = await start({ 'large.js': large });
  const sent = async () => (await server.stats()).bytesServed;
  const { body } = await server.get('/large.js', 'gzip');
  await until(async () => (await sent()) > 0);
  assert.equal(await sent(), body.length);
  await server.get('/large.js', 'gzip', { method: 'HEAD' });
  await server.get('/large.js', 'gzip', { headers: { 'If-None-Match': '*' } });
  assert.equal(await sent(), body.length);
  await Promise.all(Array.from({ length: 5 }, () => new Promise((done) => {
    const request = httpRequest({ host: '127.0.0.1', port: server.port, path: '/large.js', agent: false, headers: { 'Accept-Encoding': 'gzip' } }, (response) => {
      response.on('error', () => {});
      response.once('readable', () => { request.destroy(); done(); });
    });
    request.on('error', () => {});
    request.end();
  })));
  // These leave before the file is compressed.
  await Promise.all(Array.from({ length: 3 }, () => new Promise((done) => {
    const socket = connect(server.port, '127.0.0.1', () => socket.write('GET /large.js HTTP/1.1\r\nHost: x\r\nAccept-Encoding: br\r\n\r\n', () => { socket.destroy(); done(); }));
  })));
  const again = await server.get('/large.js', 'br');
  assert.equal(brotliDecompressSync(again.body).toString(), large);
  await wait(100);
  const total = (await sent()) - body.length - again.body.length;
  assert.ok(total >= 0 && total < 5 * body.length, String(total));
  assert.doesNotMatch(server.log, /failed/);
  assert.equal(readFileSync(join(server.dir, 'dist/large.js')).length, large.length);
});
