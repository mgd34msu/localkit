// Lets tests in Node run tools that load files through Vite's '?url' imports: the address is then a data: URL, which
// fetch() can read. Import this file before the tool is run.
import { readFileSync } from 'node:fs';
import module from 'node:module';

module.registerHooks({
  resolve(specifier, context, next) {
    if (!specifier.endsWith('?url')) return next(specifier, context);
    const found = next(specifier.slice(0, -4), context);
    return { ...found, url: found.url + '?url', format: 'module', shortCircuit: true };
  },
  load(url, context, next) {
    if (!url.endsWith('?url')) return next(url, context);
    const address = `data:application/octet-stream;base64,${readFileSync(new URL(url)).toString('base64')}`;
    return { format: 'module', source: `export default ${JSON.stringify(address)};`, shortCircuit: true };
  },
});
