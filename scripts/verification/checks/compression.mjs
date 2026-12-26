// Files that the server sends compressed, as a browser receives them.
import assert from 'node:assert/strict';
import { inWebKit, onMac, ownAddress } from '../other-browsers.mjs';

// Notes every file that the page loads, with its size on the wire.
async function watchFiles(page) {
  const files = new Map();
  const client = await page.context().newCDPSession(page);
  await client.send('Network.enable');
  client.on('Network.responseReceived', ({ requestId, response }) => {
    const headers = Object.fromEntries(Object.entries(response.headers).map(([name, value]) => [name.toLowerCase(), value]));
    files.set(requestId, { path: new URL(response.url).pathname, coding: headers['content-encoding'], isSmall: Number(headers['content-length']) < 1024, bytes: 0 });
  });
  client.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => {
    if (files.has(requestId)) files.get(requestId).bytes = encodedDataLength;
  });
  return { list: () => [...files.values()], clear: () => files.clear() };
}
const total = (files) => files.reduce((sum, { bytes }) => sum + bytes, 0);

export const checks = [
  ...[[false, 'br', 'on this machine'], [true, 'gzip', 'over plain HTTP']].map(([plainHttp, coding, where]) => ({
    name: `the first visit ${where} loads scripts and styles compressed, and a reload loads almost nothing`,
    async run({ open }) {
      const { page, origin, log } = await open({ plainHttp });
      const files = await watchFiles(page);
      const visit = async (go) => {
        files.clear();
        await go();
        await page.waitForSelector('#main > *');
        await page.waitForLoadState('networkidle');
        return files.list();
      };
      const first = await visit(() => page.goto(origin + '/#/'));
      const texts = first.filter(({ path }) => /^\/assets\/.*\.(js|css)$/.test(path));
      assert.ok(texts.some(({ path }) => path.endsWith('.js')) && texts.some(({ path }) => path.endsWith('.css')));
      // Less than 1 KB fits into one packet anyway, so the server sends it as it is.
      assert.deepEqual(texts.filter((file) => file.coding !== coding && !file.isSmall), []);
      assert.ok(total(first) < 800e3, `${total(first)} bytes`);
      const again = await visit(() => page.reload());
      assert.ok(total(again) < 20e3, `${total(again)} bytes after a reload`);
      // The test browser blocks service workers and says so.
      assert.deepEqual(log.filter((entry) => !entry.includes('Service Worker')), []);
    },
  })),
  {
    name: 'engines that arrive compressed can be started while they load, over plain HTTP too',
    async run({ open }) {
      for (const [plainHttp, coding] of [[false, 'br'], [true, 'gzip']]) {
        const { page, origin } = await open({ plainHttp });
        await page.goto(origin + '/#/');
        const engine = await page.evaluate(async () => {
          const response = await fetch('/libarchive/libarchive.wasm');
          const { headers } = response;
          const module = await WebAssembly.compileStreaming(response);
          return { coding: headers.get('Content-Encoding'), exports: WebAssembly.Module.exports(module).length };
        });
        // WebKit on Linux asks for no Brotli. Safari on a Mac does not tell pages about this header.
        if (engine.coding !== null || !ownAddress) assert.equal(engine.coding, inWebKit && !onMac ? 'gzip' : coding);
        assert.ok(engine.exports > 10);
      }
    },
  },
];
