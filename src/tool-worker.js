// The worker for work that can take long. See src/shared/long-work.js.
//   { name, values }                     calls a function of src/shared/markdown.js
//   { tool, values, files, encodings }   runs a tool. `files` are the files in `values`, with the encoding that the user chose for each
// It answers with { result } or { error }, and with { progress } while a tool runs. A tool also gives `readings`, what each file was
// read as, and `orders`, the order of the keys in the tree of its result.
import { chooseEncoding, readingOf } from './shared/decode.js';
import { packOrder } from './shared/key-order.js';
import { tools as data } from './tools/data.js';
import { tools as developer } from './tools/developer.js';
import { tools as devkit } from './tools/devkit.js';
import { tools as homelab } from './tools/homelab.js';
import { tools as playgrounds } from './tools/playgrounds.js';
import { tools as text } from './tools/text.js';

const tools = { ...data, ...developer, ...devkit, ...homelab, ...playgrounds, ...text };
// `tooDeep`: parts stand inside each other so often that there is no room to read them.
const problem = error => {
  const message = String(error?.message ?? error);
  return { message, name: error?.name ?? 'Error', tooDeep: Boolean(error?.tooDeep) || /call stack size exceeded|too much recursion|nested too deeply here/.test(message) };
};

self.onmessage = async ({ data: { name, tool, values, files = [], encodings = [] } }) => {
  if (name) {
    try { self.postMessage({ result: await (await import('./shared/markdown.js'))[name](...values) }); } catch (error) { self.postMessage({ error: problem(error) }); }
    return;
  }
  files.forEach((file, i) => { if (encodings[i]) chooseEncoding(file, encodings[i]); });
  const readings = () => files.map(file => readingOf(file));
  try {
    const result = await tools[tool].run(values, { progress: message => self.postMessage({ progress: message }) });
    const { data: tree, orders } = result?.tree === undefined ? {} : packOrder(result.tree);
    self.postMessage({ result: orders ? { ...result, tree } : result, orders, readings: readings() });
  } catch (error) { self.postMessage({ error: problem(error), readings: readings() }); }
};
