// The service worker of LocalKit, for offline use and for shares from other apps.
// scripts/offline.mjs writes it to dist/sw.js and puts these constants in front of it:
//   cacheName  names this build
//   shell      what the home page needs; the new version starts only when all of it was loaded
//   keep       everything else that is loaded ahead, so that tools work offline before their first use
//   assets     all files of this build in /assets/. Their names change with their contents.
//   engines    a hash for each engine file outside /assets/ (TeX and OCR), whose names stay the same
const enginesName = 'localkit-engines';
const neverStored = ['/sw.js', '/healthz', '/build-profile.json'];
const storable = response => response.status === 200 && response.type === 'basic' && !response.redirected;

// Storing can fail at any time, such as when the browser's storage is full. LocalKit then works without it.
// Every file has one copy, whatever follows the "?" in its address. Engine files are kept apart, under
// their hash, so that they outlast a new version until their contents change.
const nameOf = path => Object.hasOwn(engines, path) ? enginesName : cacheName;
const keyOf = path => Object.hasOwn(engines, path) ? `${path}?${engines[path]}` : path;
const openCache = name => caches.open(name).catch(() => null);
const read = async path => (await openCache(nameOf(path)))?.match(keyOf(path)).catch(() => undefined);
const store = async (path, response) => {
  try { await (await caches.open(nameOf(path))).put(keyOf(path), response); return true; } catch { return false; }
};

self.addEventListener('install', event => event.waitUntil((async () => {
  await Promise.all(shell.map(async path => {
    const response = await fetch(path, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    if (storable(response)) await store(path, response);
  }));
  await self.skipWaiting();
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  for (const name of await caches.keys().catch(() => [])) {
    if (!name.startsWith('localkit-') || name === cacheName || name === enginesName) continue;
    try {
      const old = await caches.open(name);
      // Loaded engines that this build still uses stay.
      for (const request of await old.keys()) {
        const { pathname } = new URL(request.url);
        if (assets.includes(pathname) && !await read(pathname)) await store(pathname, await old.match(request));
      }
    } catch { /* they are loaded again */ }
    await caches.delete(name).catch(() => {});
  }
  try {
    const kept = await caches.open(enginesName);
    const current = new Set(Object.keys(engines).map(keyOf));
    for (const request of await kept.keys()) {
      const { pathname, search } = new URL(request.url);
      if (!current.has(pathname + search)) await kept.delete(request);
    }
  } catch { /* they stay until the next version */ }
  await self.clients.claim();
})()));

self.addEventListener('fetch', event => {
  const { request } = event;
  const { origin, pathname } = new URL(request.url);
  if (origin !== self.location.origin) return;
  if (request.method === 'POST' && pathname === '/share') { receiveShare(event); return; }
  // A tool that asks whether this server answers wants the server and not a kept copy. It sends 'no-store'.
  if (request.method !== 'GET' || request.cache === 'no-store' || neverStored.includes(pathname) || pathname.startsWith('/api/')) return;
  event.respondWith(request.mode === 'navigate' ? openPage(event, pathname) : openFile(event, pathname));
});
// Pages come from the server while it answers, so that a new version shows at once. A server out of reach often does not
// refuse the connection but stays silent. Then the kept page opens after a few seconds.
const PATIENCE = 3000;
async function openPage(event, pathname) {
  const asked = fetch(event.request).catch(() => null);
  if (pathname === '/') {
    event.waitUntil(asked.then(response => {
      if (response && storable(response) && response.headers.get('Content-Type')?.startsWith('text/html')) return store('/', response.clone());
    }));
  }
  const kept = await read(pathname) || await read('/');
  const response = await (kept ? Promise.race([asked, new Promise(done => setTimeout(done, PATIENCE, null))]) : asked);
  return response && response.status < 500 ? response : kept || response || Response.error();
}
async function openFile(event, pathname) {
  const stored = await read(pathname);
  if (stored) return stored;
  const response = await fetch(event.request).catch(() => null);
  if (response && storable(response)) event.waitUntil(store(pathname, response.clone()));
  return response || Response.error();
}

// The page asks for this after each start, so an interrupted run continues the next time.
let keeping = null;
async function keepFiles() {
  const cache = await openCache(cacheName);
  if (!cache) return;
  const { quota, usage } = await navigator.storage?.estimate?.().catch(() => ({})) || {};
  // Leave the rest to the user's own files when there is little space.
  if (quota - usage < 200e6) return;
  const have = new Set((await cache.keys()).map(request => new URL(request.url).pathname));
  const wanted = keep.filter(path => !have.has(path));
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let path = wanted.shift(); path; path = wanted.shift()) {
      const response = await fetch(path).catch(() => null);
      if (response?.status === 404) continue;
      if (!response || !storable(response) || !await store(path, response)) wanted.length = 0;
    }
  }));
}

// The browser hands over a share as a form. The page that opens next asks for its contents.
const shares = [];
function receiveShare(event) {
  const share = { form: event.request.formData().catch(() => null) };
  event.respondWith(Response.redirect('/?shared', 303));
  event.waitUntil(new Promise(done => {
    share.done = done;
    shares.push(share);
    setTimeout(() => { if (shares.includes(share)) shares.splice(shares.indexOf(share), 1); done(); }, 60000);
  }));
}
async function handOver(port) {
  const share = shares.shift();
  const form = await share?.form;
  port.postMessage(form ? {
    ...Object.fromEntries(['title', 'text', 'url'].map(name => [name, form.get(name) || ''])),
    files: form.getAll('files').filter(file => file instanceof File && (file.name || file.size)),
  } : null);
  share?.done();
}

self.addEventListener('message', event => {
  if (event.data === 'keep') event.waitUntil(keeping ||= keepFiles().catch(() => {}).finally(() => { keeping = null; }));
  if (event.data === 'shared') event.waitUntil(handOver(event.ports[0]));
});

// A tap on "… finished" brings the tab with that tool to the front, or else the LocalKit tab that was used last.
// The tag of the notification ends with the id of the tool. Without an open tab, the tool opens in a new one.
async function showPage(tag) {
  const tool = /^localkit-(.+)/.exec(tag)?.[1];
  const pages = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const page = pages.find(({ url }) => tool && url.split(/[/?=,#]/).includes(encodeURIComponent(tool))) || pages[0];
  // A tab that was closed in the meantime cannot be shown.
  if (!page || !await page.focus().catch(() => null)) await self.clients.openWindow(tool ? '/#/tool/' + encodeURIComponent(tool) : '/');
}
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(showPage(event.notification.tag));
});
