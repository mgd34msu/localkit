// The large engines (TeX, OCR, FFmpeg, DuckDB, SQLite, archives). Firefox and Safari do not say which file they could not load,
// and some engines wait forever for a file that is missing. So the code that loads an engine has to name it.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

globalThis.document ||= { querySelector: () => null };
const { cannotLoad, startEngine } = await import('../../src/shared/loading.js');

const source = fileURLToPath(new URL('../../src/', import.meta.url));
const scripts = readdirSync(source, { recursive: true }).filter((name) => name.endsWith('.js')).map((name) => join(source, name));
// The part of a text between the bracket at `from` and the one that closes it. Enough for calls that load something.
function inBrackets(text, from) {
  for (let i = from, depth = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && !--depth) return [from, i];
  }
  return [from, text.length];
}
const engine = "(?:tesseract\\.js|texlyre-busytex|libarchive\\.js|sql\\.js|@ffmpeg/|@duckdb/)";
const loads = new RegExp(`\\bimport\\('${engine}[^']*'\\)|\\bTesseract\\.createWorker\\(|\\bffmpeg\\.load\\(|\\brunner\\.initialize\\(`, 'g');
function unnamed(text) {
  const named = [...text.matchAll(/\b(?:ofEngine|startEngine)\(/g)].map((match) => inBrackets(text, match.index + match[0].length - 1));
  return [...text.matchAll(loads)].filter(({ index }) => !named.some(([from, to]) => index > from && index < to)).map(([what]) => what);
}

test('every load and start of an engine names it', () => {
  assert.deepEqual(unnamed("await ofEngine('OCR', import('tesseract.js')); import('./tools/images.js')"), []);
  assert.deepEqual(unnamed("ofEngine('OCR', x()); import('tesseract.js'); runner.initialize(true)"), ["import('tesseract.js')", 'runner.initialize(']);
  const found = scripts.flatMap((path) => unnamed(readFileSync(path, 'utf8')).map((what) => `${relative(source, path)}: ${what}`));
  assert.deepEqual(found, [], 'ofEngine() or startEngine() of src/shared/loading.js has to stand around these');
  // The search still finds the places.
  const all = scripts.flatMap((path) => [...readFileSync(path, 'utf8').matchAll(loads)]);
  assert.ok(all.length >= 14, `only ${all.length} places`);
});

test('an engine that waits for a missing file ends with its name, and one that is whole goes on', async (t) => {
  const forever = new Promise(() => {}), asked = [];
  let missing = [], silent = false;
  t.mock.method(globalThis, 'fetch', (path, { method = 'GET' } = {}) => {
    asked.push(`${method} ${path}`);
    if (silent) return forever;
    return Promise.resolve(new Response(null, { status: missing.includes(`${method} ${path}`) || missing.includes(path) ? 404 : 200 }));
  });
  const reason = (promise) => promise.then(() => 'started', ({ message }) => message);
  assert.equal(await startEngine('TeX', ['/a', '/b'], Promise.resolve('started')), 'started');
  // Whole files are never asked for, because some are very large.
  assert.deepEqual(asked, ['HEAD /a', 'HEAD /b']);
  missing = ['/b'];
  assert.equal(await reason(startEngine('TeX', ['/a', '/b'], forever)), cannotLoad('TeX'));
  assert.equal(await reason(startEngine('TeX', ['/a', '/b'], Promise.reject(new Error('BusyTeX worker failed to initialize')))), cannotLoad('TeX'));
  // The server does not have the file any more, but the browser has kept it.
  missing = ['HEAD /b'];
  assert.equal(await startEngine('TeX', ['/a', '/b'], new Promise((done) => setTimeout(done, 20, 'started'))), 'started');
  // Other errors stay as they are, and a run that was stopped does not wait for an answer.
  missing = [];
  assert.equal(await reason(startEngine('TeX', ['/a'], Promise.reject(new Error('out of memory')))), 'out of memory');
  silent = true;
  assert.equal(await reason(startEngine('TeX', ['/a'], Promise.reject(new Error('Stopped.')), AbortSignal.abort())), 'Stopped.');
  assert.equal(await startEngine('TeX', ['/a'], Promise.resolve('started')), 'started');
});
