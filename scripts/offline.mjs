// The last step of a build: adds the files that Vite does not know, leaves the large engines out of a
// slim build, removes files of earlier builds, and writes the service worker and build-profile.json.
import { createReadStream } from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { engineOf, engines } from '../src/shared/loading.js';

const profile = process.env.LOCALKIT_PROFILE === 'slim' ? 'slim' : 'full';
const isAsset = path => path.startsWith('/assets/');
const list = async () => (await readdir('dist', { recursive: true, withFileTypes: true }))
  .filter(entry => entry.isFile()).map(entry => `${entry.parentPath.replace(/\\/g, '/').replace(/^dist/, '')}/${entry.name}`).sort();

await mkdir('dist/pdf-assets', { recursive: true });
for (const directory of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp('node_modules/pdfjs-dist/' + directory, 'dist/pdf-assets/' + directory, { recursive: true });
}
await mkdir('dist/libarchive', { recursive: true });
for (const name of ['worker-bundle.js', 'libarchive.wasm']) await cp('node_modules/libarchive.js/dist/' + name, 'dist/libarchive/' + name);

const removedEngines = profile === 'slim' ? Object.keys(engines) : [];
if (profile === 'slim') {
  // The page says which engine is missing when a tool needs one.
  for (const directory of ['busytex', 'ocr']) await rm('dist/' + directory, { recursive: true, force: true });
  for (const path of await list()) if (engineOf(path)) await rm('dist' + path);
}

// Vite keeps the files of earlier builds (emptyOutDir: false) so that open tabs survive a new release.
// A build consists of the files that its page and their scripts name.
const present = new Set((await list()).filter(isAsset));
async function filesNamedIn(start) {
  const found = [];
  const readNames = text => {
    for (const [name] of text.matchAll(/[\w.@~-]+\.\w+/g)) {
      const path = '/assets/' + name;
      if (present.has(path) && !found.includes(path)) found.push(path);
    }
  };
  readNames(start);
  for (const path of found) if (/\.(m?js|css)$/.test(path)) readNames(await readFile('dist' + path, 'utf8'));
  return found;
}
const entry = (await readFile('dist/index.html', 'utf8')).replace(/\s*<meta name="localkit-build"[^>]*>/, '');
const assets = await filesNamedIn(entry);
// Files of earlier builds are removed a day after the build that no longer uses them. Until now sw.js names the files of the
// build before this one. Those that this build has replaced get the present time.
const replaced = await filesNamedIn(await readFile('dist/sw.js', 'utf8').catch(() => ''));
const now = new Date();
for (const path of present) {
  if (assets.includes(path)) continue;
  if (replaced.includes(path)) await utimes('dist' + path, now, now);
  else if ((await stat('dist' + path)).mtimeMs < now - 24 * 60 * 60 * 1000) await rm('dist' + path, { force: true });
}

// Browsers load a new release when the version differs, so everything that is served counts.
const others = (await list()).filter(path => !isAsset(path) && !['/index.html', '/sw.js', '/build-profile.json'].includes(path));
const appVersion = JSON.parse(await readFile('package.json', 'utf8')).version || 'dev';
const worker = await readFile(new URL('./service-worker.js', import.meta.url), 'utf8');
const hash = createHash('sha256').update(JSON.stringify([appVersion, entry, worker, [...assets].sort()]));
const engineHashes = {};
for (const path of others) {
  const own = createHash('sha256');
  for await (const part of createReadStream('dist' + path)) own.update(part);
  const digest = own.digest('hex');
  hash.update(`\n${path} ${digest}`);
  if (engineOf(path)) engineHashes[path] = digest.slice(0, 16);
}
const version = hash.digest('hex').slice(0, 16);

const shell = ['/', '/favicon.svg', '/manifest.webmanifest', ...assets.filter(path => entry.includes(path))];
// Everything a browser keeps after the first visit: all but the large engines, single large files (AVIF
// and HEIC) and what only an installation needs.
const isLarge = async path => !['SQLite', undefined].includes(engineOf(path)) || (await stat('dist' + path)).size > 2e6;
const keep = [];
for (const path of [...assets, ...others]) {
  if (!shell.includes(path) && !/\/(LICENSE[^/]*|icon-\d+\.png)$/.test(path) && !await isLarge(path)) keep.push(path);
}
const constants = { cacheName: 'localkit-' + version, shell, keep, assets, engines: engineHashes };
await writeFile('dist/sw.js', Object.entries(constants).map(([name, value]) => `const ${name} = ${JSON.stringify(value)};\n`).join('') + worker);
await writeFile('dist/index.html', entry.replace(/\s*<\/head>/, `\n  <meta name="localkit-build" content="${version}" data-left-out="${removedEngines}">$&`));
await writeFile('dist/build-profile.json', JSON.stringify({ profile, version, appVersion, builtAt: new Date().toISOString(), removedEngines }, null, 2));
