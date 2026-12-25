// Lets tests in Node run tools that load files through Vite's '?url' imports: the address is then a data: URL, which
// fetch() can read. Import this file before the tool is run.
// It also gives the search its words: the page loads src/search-words.json by itself, but Node cannot import JSON like Vite.
import { readFileSync } from 'node:fs';
import module from 'node:module';
import { useSearchWords } from '../../src/shared/search.js';

const source = url => `export default ${JSON.stringify(`data:application/octet-stream;base64,${readFileSync(new URL(url)).toString('base64')}`)};`;

if (module.registerHooks) module.registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.endsWith('?url')) return next(specifier, context);
    const found = next(specifier.slice(0, -4), context);
    return { ...found, url: found.url + '?url', format: 'module', shortCircuit: true };
  },
  load: (url, context, next) => url.endsWith('?url') ? { format: 'module', source: source(url), shortCircuit: true } : next(url, context),
});
// Node before 22.15 takes such functions only from a module of their own.
else module.register('data:text/javascript,' + encodeURIComponent(`import { readFileSync } from 'node:fs';
const source = ${source};
export async function resolve(specifier, context, next) {
  if (!specifier.endsWith('?url')) return next(specifier, context);
  const found = await next(specifier.slice(0, -4), context);
  return { ...found, url: found.url + '?url', format: 'module', shortCircuit: true };
}
export const load = async (url, context, next) => url.endsWith('?url') ? { format: 'module', source: source(url), shortCircuit: true } : next(url, context);
`));

useSearchWords(JSON.parse(readFileSync(new URL('../../src/search-words.json', import.meta.url), 'utf8')));
