// Work that can take long runs in a worker, src/tool-worker.js, so that the page goes on answering and Stop ends it at once.
// The libraries that read YAML, SQL, Markdown and code need seconds for a large file, and minutes for some texts that no person
// writes, such as a hundred thousand brackets. The worker loads the same files as the page: see toolWorker in vite.config.js.
import { chosenEncoding, noteReading } from './decode.js';
import { unpackOrder } from './key-order.js';
import { isMissingPart, workerProblem } from './loading.js';
import { Stopped } from './stop.js';

// These tools run there as a whole. Their run() uses nothing of the page.
export const APART = new Set(['alertmanager-rules-validator', 'compose-analyzer', 'css-formatter', 'github-actions-linter', 'graphql-formatter', 'html-formatter',
  'json-schema', 'lockfile-analyzer', 'markdown-formatter', 'markdown-frontmatter', 'openapi-explorer', 'sql-formatter', 'sql-minifier', 'toml-converter', 'toml-to-yaml', 'yaml-formatter',
  'yaml-json', 'yaml-outline', 'yaml-studio', 'yaml-to-toml']);
const SHORT = 2000; // characters. No library takes long for less, and the page then answers sooner than a worker starts.
// Chromium and Firefox give a worker half the room of a page for parts inside each other: 550 lists in YAML instead of 1,060. A text
// with more of them is read again in the page, where that room is used up or the work done in a moment.
const MOST_AGAIN = 200000;
const again = (error, value) => error.tooDeep && sizeOf(value) <= MOST_AGAIN;
const NAME = 'The part that reads long texts';
const sizeOf = value => typeof value === 'string' ? value.length : value instanceof Blob ? value.size : Array.isArray(value) ? value.reduce((sum, part) => sum + sizeOf(part), 0) : 0;
// Without a page this is the worker itself, or a unit test.
const inPage = value => typeof document === 'undefined' || typeof Worker === 'undefined' || sizeOf(value) <= SHORT;

// A worker that has finished waits a while for the next run, because many runs follow each other while the user types.
let waiting = null, timer;
async function takeWorker() {
  clearTimeout(timer);
  const worker = waiting;
  waiting = null;
  return worker ?? new Worker((await import('virtual:tool-worker')).default, { type: 'module' });
}
function giveBack(worker) {
  waiting?.terminate();
  waiting = worker;
  clearTimeout(timer);
  timer = setTimeout(() => { worker.terminate(); if (waiting === worker) waiting = null; }, 20000);
}
async function ask(message, { signal, progress } = {}) {
  const worker = await takeWorker();
  return new Promise((resolve, reject) => {
    const end = (error, answer) => {
      signal?.removeEventListener('abort', stop);
      worker.onmessage = worker.onerror = null;
      if (answer) giveBack(worker); else worker.terminate();
      if (error) reject(error); else resolve(answer);
    };
    const stop = () => end(new Stopped());
    worker.onmessage = ({ data }) => { if ('progress' in data) progress?.(data.progress); else end(null, data); };
    worker.onerror = event => { event.preventDefault?.(); end(workerProblem(event, NAME)); };
    if (signal?.aborted) { stop(); return; }
    signal?.addEventListener('abort', stop, { once: true });
    worker.postMessage(message);
  });
}
const failure = ({ message, name }) => isMissingPart(message) ? workerProblem({ message }, NAME) : Object.assign(new Error(message), { name });

/** Calls a function of markdown.js with `values`: longWork('markdownHTML', [text], { signal }). */
export async function longWork(name, values, options) {
  const here = async () => (await import('./markdown.js'))[name](...values);
  if (inPage(values)) return here();
  const { result, error } = await ask({ name, values }, options);
  if (error && again(error, values)) return here();
  if (error) throw failure(error);
  return result;
}
/** The tools, with a run() that starts those of APART in the worker. */
export const withLongWork = tools => Object.fromEntries(Object.entries(tools).map(([id, item]) => [id, !APART.has(id) ? item : { ...item, async run(values, context = {}) {
  if (inPage(Object.values(values))) return item.run(values, context);
  // The worker gets copies of the files, which know nothing about them.
  const files = Object.values(values).flat().filter(value => value instanceof Blob);
  const { result, orders, readings, error } = await ask({ tool: id, values, files, encodings: files.map(chosenEncoding) }, context);
  readings.forEach((reading, i) => { if (reading) noteReading(files[i], reading); });
  if (error && again(error, Object.values(values))) return item.run(values, context);
  if (error) throw failure(error);
  return orders ? { ...result, tree: unpackOrder({ data: result.tree, orders }) } : result;
} }]));
