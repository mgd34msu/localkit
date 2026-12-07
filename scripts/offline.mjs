import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

await mkdir('dist/pdf-assets', { recursive: true });
for (const directory of ['cmaps', 'standard_fonts', 'wasm', 'iccs']) {
  await cp('node_modules/pdfjs-dist/' + directory, 'dist/pdf-assets/' + directory, { recursive: true });
}

const entry = await readFile('dist/index.html', 'utf8');
const files = await readdir('dist/assets');
const version = createHash('sha256').update(entry + files.sort().join('\n')).digest('hex').slice(0, 16);
const preload = ['/', '/favicon.svg', ...Array.from(entry.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g), match => match[1])];
await writeFile('dist/sw.js', `
const cacheName = 'localkit-${version}';
const preload = ${JSON.stringify(preload)};
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache => cache.addAll(preload)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith('localkit-') && key !== cacheName).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET' || new URL(event.request.url).origin !== self.location.origin) return;
  const navigation = event.request.mode === 'navigate';
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const key = navigation ? '/' : event.request;
    if (!navigation) {
      const cached = await cache.match(key);
      if (cached) return cached;
    }
    try {
      const response = await fetch(event.request);
      if (response.ok) await cache.put(key, response.clone());
      return response;
    } catch (error) {
      return await cache.match(key) || Response.error();
    }
  })());
});
`);
