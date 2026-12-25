// Runs scripts/offline.mjs on a small stand-in for a build.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const script = fileURLToPath(new URL('../offline.mjs', import.meta.url));
const modules = fileURLToPath(new URL('../../node_modules', import.meta.url));
const folders = [];
after(() => Promise.all(folders.map(folder => rm(folder, { recursive: true, force: true }))));

const built = {
  'index.html': '<!doctype html><html><head>\n  <script type="module" src="/assets/index-AAAAAAAA.js"></script>\n</head><body></body></html>',
  'favicon.svg': '<svg/>', 'manifest.webmanifest': '{}', 'lan-request.js': '// one', 'ocr/worker.min.js': '// ocr', 'busytex/busytex.js': '// tex',
  'assets/index-AAAAAAAA.js': 'import(`./widgets-AAAAAAAA.js`);import("./tools-AAAAAAAA.js")',
  'assets/widgets-AAAAAAAA.js': 'new Worker("/assets/script-worker-AAAAAAAA.js")',
  'assets/tools-AAAAAAAA.js': '["./ffmpeg-core-AAAAAAAA.js","./duckdb-eh-AAAAAAAA.js","./sql-wasm-AAAAAAAA.js"]',
  'assets/script-worker-AAAAAAAA.js': '"/assets/emscripten-module-AAAAAAAA.wasm"+"/assets/emscripten-module.browser-AAAAAAAA.js"',
  'assets/emscripten-module-AAAAAAAA.wasm': 'js', 'assets/emscripten-module.browser-AAAAAAAA.js': '',
  'assets/ffmpeg-core-AAAAAAAA.js': '"/assets/ffmpeg-core-AAAAAAAA.wasm"', 'assets/ffmpeg-core-AAAAAAAA.wasm': 'ff',
  'assets/duckdb-eh-AAAAAAAA.js': '', 'assets/sql-wasm-AAAAAAAA.js': '',
};
async function put(folder, files, days = 0) {
  for (const [name, text] of Object.entries(files)) {
    const path = join(folder, 'dist', name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
    const time = new Date(Date.now() - days * 86400000);
    await utimes(path, time, time);
  }
}
async function build(profile = 'full', days = 0) {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-offline-'));
  folders.push(folder);
  await symlink(modules, join(folder, 'node_modules'));
  await writeFile(join(folder, 'package.json'), '{"version":"9.8.7"}');
  await put(folder, built, days);
  await finish(folder, profile);
  return folder;
}
const finish = (folder, profile = 'full') => promisify(execFile)(process.execPath, [script], { cwd: folder, env: { ...process.env, LOCALKIT_PROFILE: profile } });
const read = (folder, name) => readFile(join(folder, 'dist', name), 'utf8');
const profileOf = async folder => JSON.parse(await read(folder, 'build-profile.json'));
const assetsOf = folder => readdir(join(folder, 'dist/assets'));

test('LK-271 LK-550 LK-731 a slim build keeps the JavaScript and archive engines and names what is missing', async () => {
  const folder = await build('slim');
  const assets = await assetsOf(folder);
  assert.deepEqual(assets.filter(name => /ffmpeg-core|duckdb|sql-wasm/.test(name)), []);
  assert.deepEqual(assets.filter(name => /emscripten/.test(name)).length, 2);
  assert.deepEqual((await readdir(join(folder, 'dist/libarchive'))).sort(), ['libarchive.wasm', 'worker-bundle.js']);
  const root = await readdir(join(folder, 'dist'));
  assert.ok(!root.includes('ocr') && !root.includes('busytex'));
  const { removedEngines, profile, appVersion } = await profileOf(folder);
  assert.deepEqual([profile, appVersion, removedEngines], ['slim', '9.8.7', ['TeX', 'OCR', 'FFmpeg', 'DuckDB', 'SQLite']]);
  assert.match(await read(folder, 'index.html'), /<meta name="localkit-build" content="\w{16}" data-left-out="TeX,OCR,FFmpeg,DuckDB,SQLite">/);
  assert.deepEqual((await profileOf(await build())).removedEngines, []);
});

test('LK-697 the version changes with every served file, and only then', async () => {
  const folder = await build();
  const first = (await profileOf(folder)).version;
  const worker = await read(folder, 'sw.js');
  await finish(folder);
  assert.equal(await read(folder, 'sw.js'), worker, 'the same build again');
  await put(folder, { 'assets/index-OLDOLDOL.js': 'import("./gone-OLDOLDOL.js")' });
  await finish(folder);
  assert.equal(await read(folder, 'sw.js'), worker, 'with a file of an earlier build');
  const seen = new Set([first]);
  for (const name of ['lan-request.js', 'manifest.webmanifest', 'favicon.svg', 'ocr/worker.min.js']) {
    await put(folder, { [name]: '{"next":1}' });
    await finish(folder);
    const { version } = await profileOf(folder);
    assert.ok(!seen.has(version), name);
    seen.add(version);
    assert.ok((await read(folder, 'sw.js')).includes(version) && (await read(folder, 'index.html')).includes(version));
  }
  assert.equal((await read(folder, 'index.html')).match(/localkit-build/g).length, 1);
});

test('LK-697 files of earlier builds go after a day, those of this build never', async () => {
  const folder = await build('full', 3);
  assert.equal((await assetsOf(folder)).length, 10);
  await put(folder, { 'assets/index-OLDOLDOL.js': '' }, 3);
  await put(folder, { 'assets/index-NEWOLDNE.js': '' }, 0.5);
  await finish(folder);
  const left = await assetsOf(folder);
  assert.ok(!left.includes('index-OLDOLDOL.js') && left.includes('index-NEWOLDNE.js'));
  assert.equal(left.length, 11);
});

// A release whose scripts have other names.
const release = letter => Object.fromEntries(Object.entries(built).filter(([name]) => /index|widgets|tools/.test(name)).map(([name, text]) => [name.replace('AAAAAAAA', letter.repeat(8)), text.replace(/(index|widgets|tools)-AAAAAAAA/g, `$1-${letter.repeat(8)}`)]));
test('files stay for a day after the release that replaced them, however old they are', async () => {
  const folder = await build('full', 9), old = name => `${name}-AAAAAAAA.js`;
  await put(folder, release('B'));
  await finish(folder);
  let left = await assetsOf(folder);
  for (const name of ['index', 'widgets', 'tools']) assert.ok(left.includes(old(name)) && left.includes(`${name}-BBBBBBBB.js`), name);
  await finish(folder);
  assert.equal((await assetsOf(folder)).length, left.length, 'the same release again');
  // A day and a half later, with one more release.
  for (const name of ['index', 'widgets', 'tools']) await put(folder, { ['assets/' + old(name)]: '' }, 1.5);
  await put(folder, release('C'));
  await finish(folder);
  left = await assetsOf(folder);
  for (const name of ['index', 'widgets', 'tools']) assert.ok(!left.includes(old(name)) && left.includes(`${name}-BBBBBBBB.js`), name);
  assert.ok(left.includes('script-worker-AAAAAAAA.js'), 'still used');
});
test('an update from version 1.1.0 keeps the files that its open tabs still load', async () => {
  const folder = await build('full', 9);
  await put(folder, { 'sw.js': '\nconst cacheName = "localkit-1";\nconst preload = ["/","/assets/index-AAAAAAAA.js"];\n' });
  await put(folder, release('B'));
  await finish(folder);
  const left = await assetsOf(folder);
  for (const name of ['index', 'widgets', 'tools']) assert.ok(left.includes(`${name}-AAAAAAAA.js`), name);
});

test('LK-314 the service worker loads tools ahead, but not the large engines', async () => {
  const worker = await read(await build(), 'sw.js');
  const list = name => JSON.parse(worker.match(new RegExp(`^const ${name} = (.*);$`, 'm'))[1]);
  assert.deepEqual(list('shell'), ['/', '/favicon.svg', '/manifest.webmanifest', '/assets/index-AAAAAAAA.js']);
  const keep = list('keep');
  for (const path of ['/assets/widgets-AAAAAAAA.js', '/assets/script-worker-AAAAAAAA.js', '/lan-request.js', '/libarchive/libarchive.wasm', '/assets/sql-wasm-AAAAAAAA.js']) assert.ok(keep.includes(path), path);
  assert.deepEqual(keep.filter(path => /ffmpeg|duckdb|ocr|busytex/.test(path)), []);
});

test('LK-314 the service worker knows from a hash which engine files a release changed', async () => {
  const folder = await build();
  const engines = async () => JSON.parse((await read(folder, 'sw.js')).match(/^const engines = (.*);$/m)[1]);
  const before = await engines();
  assert.deepEqual(Object.keys(before), ['/busytex/busytex.js', '/ocr/worker.min.js']);
  await put(folder, { 'lan-request.js': '// two', 'busytex/busytex.js': '// TEX' });
  await finish(folder);
  const now = await engines();
  assert.equal(now['/ocr/worker.min.js'], before['/ocr/worker.min.js']);
  assert.notEqual(now['/busytex/busytex.js'], before['/busytex/busytex.js']);
  const slim = await read(await build('slim'), 'sw.js');
  assert.match(slim, /^const engines = \{\};$/m);
});

test('LK-320 load errors name the engine, other errors stay as they are', async () => {
  const { loadProblem } = await import('../../src/shared/loading.js');
  const failed = path => new TypeError(`Failed to fetch dynamically imported module: http://127.0.0.1:8318${path}`);
  assert.match(loadProblem(failed('/assets/duckdb-browser-7AsDNTJi.js')), /^DuckDB could not be loaded\. Check/);
  assert.match(loadProblem(failed('/assets/duckdb-browser-7AsDNTJi.js'), ['DuckDB']), /^DuckDB is not included in this slim build/);
  assert.match(loadProblem(failed('/assets/pdf-B6WRkujM.js'), ['DuckDB']), /^This part of LocalKit could not be loaded/);
  assert.match(loadProblem(new Error('error loading dynamically imported module: https://box.lan/assets/sql-wasm-x.js')), /^SQLite/);
  assert.match(loadProblem("Uncaught NetworkError: Failed to execute 'importScripts' on 'WorkerGlobalScope': The script at 'http://127.0.0.1:18631/ocr/worker.min.js' failed to load."), /^OCR/);
  assert.match(loadProblem(new TypeError('Importing a module script failed.')), /^This part/);
  for (const error of [new TypeError('Failed to fetch'), new Error('Choose a file.'), null]) assert.equal(loadProblem(error), '');
});
