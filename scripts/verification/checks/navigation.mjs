// The app around the tools: search, menu, page changes, Settings and lists, used with the keyboard alone.
import assert from 'node:assert/strict';
import { onMac } from '../other-browsers.mjs';

const PHONE = { width: 375, height: 700 };
const DESKTOP = { width: 1280, height: 800 };
const store = (values) => ({ init: `for (const [key, value] of Object.entries(${JSON.stringify(values)})) if (!localStorage.getItem('localkit:' + key)) localStorage.setItem('localkit:' + key, JSON.stringify(value));` });
async function visit(session, hash, ready = '#main > *') {
  await session.page.goto('about:blank');
  await session.page.goto(`${session.origin}/${hash}`);
  await session.page.waitForSelector(ready, { state: 'attached' });
  return session.page;
}
const go = async (page, hash) => {
  await page.evaluate((next) => { location.hash = next; }, hash);
  await page.waitForTimeout(100);
};
const focused = (page) => page.evaluate(() => {
  const node = document.activeElement;
  return { id: node.id, tag: node.tagName, action: node.dataset.action, text: node.textContent.trim().slice(0, 60), inMain: Boolean(node.closest('#main')), inMenu: Boolean(node.closest('.sidebar')) };
});
// What a screen reader is told about the controls of the page: role, name and states.
async function accessible(session) {
  const cdp = await session.context.newCDPSession(session.page);
  const { nodes } = await cdp.send('Accessibility.getFullAXTree');
  await cdp.detach();
  const byId = new Map(nodes.map((node) => [node.nodeId, node]));
  return nodes.filter((node) => !node.ignored).map((node) => ({
    role: node.role?.value, name: node.name?.value || '',
    ...Object.fromEntries((node.properties || []).map(({ name, value }) => [name, value.relatedNodes ? value.relatedNodes.map(({ idref }) => idref).join() : value.value])),
    children: (node.childIds || []).map((id) => byId.get(id)?.role?.value),
  }));
}
const CONTROLS = new Set(['button', 'link', 'textbox', 'searchbox', 'combobox', 'checkbox', 'spinbutton', 'switch', 'option', 'listbox']);
const search = async (page, words) => {
  await page.keyboard.press('Control+k');
  await page.keyboard.type(words);
};
const found = (page) => page.locator('#search-results .search-item strong').allTextContents();
const notice = (page) => page.locator('#notice').textContent({ timeout: 30000 }).catch(() => '');

// A second tab of the same browser.
async function tab(session, hash, ready, answer) {
  const page = await session.context.newPage();
  page.on('dialog', (dialog) => dialog.accept(answer));
  await page.goto(`${session.origin}/${hash}`);
  await page.waitForSelector(ready, { state: 'attached' });
  return page;
}
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
const FILES = [{ id: 'a', name: 'one.txt', size: 3, tool: 'word-counter', mime: '', time: 2, text: 'one' }, { id: 'b', name: 'two.txt', size: 3, tool: 'word-counter', mime: '', time: 1, text: 'two' }];

// For pages in the background, where the browser draws nothing and waitForFunction can wait forever.
async function until(look, what) {
  for (let i = 0; i < 600; i++) { if (await look()) return; await new Promise((done) => setTimeout(done, 100)); }
  assert.fail(what);
}

export const checks = [
  ...[DESKTOP, PHONE].map((viewport) => ({
    tool: 'word-counter',
    name: `LK-269 "Skip to content" moves the focus and keeps the tool open at ${viewport.width} pixels`,
    async run({ open }) {
      const session = await open({ viewport });
      const page = await session.openTool('word-counter');
      await page.locator('#tool-form [name="input"]').fill('one two three');
      const address = page.url();
      await page.evaluate(() => document.activeElement.blur());
      for (let i = 0; i < 80 && !(await page.evaluate(() => document.activeElement.classList.contains('skip'))); i++) await page.keyboard.press('Shift+Tab');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200);
      assert.equal(page.url(), address);
      assert.deepEqual([(await focused(page)).tag, (await focused(page)).text], ['H1', 'Word Counter']);
      assert.equal(await page.locator('#tool-form [name="input"]').inputValue(), 'one two three');
      await page.keyboard.press('Tab');
      assert.equal((await focused(page)).inMain, true);
    },
  })),
  {
    tool: 'settings',
    name: 'LK-304 the pickers for certificate, key and backup are reached with Tab and show the chosen file',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/settings', '[data-https-enabled]');
      const choosers = [];
      page.on('filechooser', (chooser) => choosers.push(chooser));
      await page.focus('[data-https-enabled]');
      for (const name of ['data-tls-cert-file', 'data-tls-key-file']) {
        await page.keyboard.press('Tab');
        assert.equal(await page.evaluate((attribute) => document.activeElement.hasAttribute(attribute), name), true, name);
        assert.notEqual(await page.evaluate(() => getComputedStyle(document.activeElement.closest('label')).outlineStyle), 'none', 'the focus can be seen');
      }
      await page.keyboard.press('Enter');
      await until(() => choosers.length, 'Enter does not open the file dialog');
      await choosers[0].setFiles({ name: '<b>home</b>.key', mimeType: 'text/plain', buffer: Buffer.from('key') });
      await page.setInputFiles('[data-tls-cert-file]', { name: 'home.pem', mimeType: 'text/plain', buffer: Buffer.from('certificate') });
      const names = (await accessible(session)).filter(({ role }) => role === 'button').map(({ name }) => name);
      assert.ok(names.includes('Certificate: home.pem') && names.includes('Key: <b>home</b>.key'), names.join(' | '));
      await page.focus('[data-action="export-profile-enc"]');
      await page.keyboard.press('Tab');
      assert.equal((await focused(page)).id, 'profile-import');
      const kept = JSON.stringify({ app: 'localkit-backup', v: 1, salt: '', iv: '', data: '' });
      await page.setInputFiles('#profile-import', { name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(kept) });
      await page.waitForFunction(() => document.activeElement.hasAttribute('data-backup-pass'));
      assert.match(await notice(page), /backup\.json is encrypted/);
    },
  },
  {
    tool: 'settings',
    name: 'LK-304 the names of certificate and key go away once they are sent',
    async run({ open }) {
      const session = await open();
      let sent;
      await session.page.route('**/api/server', async (route) => { sent = route.request().postDataJSON(); await route.fulfill({ json: { ok: true, saved: true, host: '127.0.0.1', port: 8318, httpsPort: 443, httpsEnabled: false, tlsHasCert: true } }); });
      const page = await visit(session, '#/settings', '[data-tls-cert-file]');
      await page.waitForFunction(() => /Currently listening/.test(document.querySelector('[data-bind-current]').textContent));
      const label = (name) => page.locator(`label:has([data-tls-${name}-file])`).innerText();
      await page.setInputFiles('[data-tls-cert-file]', { name: 'home.pem', mimeType: 'text/plain', buffer: Buffer.from('certificate') });
      await page.setInputFiles('[data-tls-key-file]', { name: 'home.key', mimeType: 'text/plain', buffer: Buffer.from('key') });
      assert.deepEqual([await label('cert'), await label('key')], ['Certificate: home.pem', 'Key: home.key']);
      await page.click('[data-action="save-server"]');
      await page.waitForFunction(() => document.querySelector('[data-tls-cert-file]').files.length === 0);
      assert.deepEqual([sent.certText, sent.keyText], ['certificate', 'key']);
      assert.deepEqual([await label('cert'), await label('key')], ['Certificate', 'Key']);
    },
  },
  {
    tool: 'home',
    name: 'LK-327 typing the name of any tool in the search puts it first, and Enter opens it',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/browse', '.tool-card');
      const wrong = await page.evaluate(() => {
        const names = [...document.querySelectorAll('.tool-card h3')].map((node) => node.textContent);
        document.querySelector('[data-action="search"]').click();
        const input = document.querySelector('#search-input');
        return names.filter((name) => {
          input.value = name;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return document.querySelector('#search-results .search-item strong')?.textContent !== name;
        });
      });
      assert.deepEqual(wrong, []);
      for (const [words, id] of [['PNG to JPG', 'png-to-jpg'], ['Image to ICO', 'favicon-generator'], ['jason formater', 'json-formatter']]) {
        await visit(session, '#/privacy');
        await search(page, words);
        await page.keyboard.press('Enter');
        await page.waitForFunction((wanted) => location.hash === '#/tool/' + wanted, id).catch(() => assert.fail(`${words} opened ${page.url()}`));
      }
      await visit(session, '#/');
      await search(page, 'settings');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => location.hash === '#/settings');
    },
  },
  {
    tool: 'home',
    name: 'LK-330 the camera goes off when the page is left, also while the browser still asks for it',
    async run({ open }) {
      const session = await open({ init: () => {
        window.cameras = [];
        const ask = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
        navigator.mediaDevices.getUserMedia = async (options) => {
          const stream = await ask(options);
          window.cameras.push(stream);
          if (window.wait) await new Promise((done) => { window.answer = done; });
          return stream;
        };
      } });
      const page = await visit(session, '#/browse', '.tool-card');
      const states = () => page.evaluate(() => window.cameras.flatMap((stream) => stream.getTracks().map((track) => track.readyState)));
      await go(page, '#/');
      await page.focus('[data-action="camera-intake"]');
      await page.keyboard.press('Enter');
      await page.waitForSelector('.camera-intake');
      assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.camera-intake'))), true, 'the focus is in the camera window');
      await page.goBack();
      await page.waitForSelector('.tool-card');
      assert.equal(await page.locator('.camera-intake').count(), 0);
      assert.deepEqual(await states(), ['ended']);
      await go(page, '#/');
      await page.click('[data-action="camera-intake"]');
      await page.waitForSelector('.camera-intake');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.camera-intake').count(), 0);
      assert.equal((await focused(page)).action, 'camera-intake');
      await page.evaluate(() => { window.wait = true; });
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => window.answer);
      await go(page, '#/browse');
      await page.evaluate(() => window.answer());
      await page.waitForTimeout(200);
      assert.equal(await page.locator('.camera-intake').count(), 0, 'no camera window on the next page');
      assert.deepEqual(await states(), ['ended', 'ended', 'ended']);
    },
  },
  {
    tool: 'json-formatter',
    name: 'LK-708 Studios and Copy link have their own icons',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('json-formatter');
      const file = await page.evaluate(async () => { location.hash = '#/privacy'; await new Promise((done) => setTimeout(done, 100)); return document.querySelector('#main .info-list section > svg').innerHTML; });
      await visit(session, '#/tool/json-formatter', '#tool-form');
      const icons = await page.evaluate(() => [document.querySelector('a[href="#/category/studios"] svg').innerHTML, document.querySelector('[data-action="copy-link"] svg').innerHTML]);
      assert.ok(!icons.includes(file) && icons[0] !== icons[1]);
    },
  },
  ...[[PHONE, 'phone'], [DESKTOP, 'desktop']].map(([viewport, name]) => ({
    tool: 'home',
    name: `LK-729 every control has a name for screen readers on a ${name}`,
    async run({ open }) {
      const session = await open({ viewport, ...store({ favorites: ['json-formatter'], preferences: { theme: 'dark', watchRules: [{ ext: 'log', action: 'drop' }], services: [{ name: 'NAS', url: 'http://nas.test' }], collections: { Mine: ['json-formatter'] } } }) });
      for (const [hash, ready] of [['#/', '.hero'], ['#/tool/word-counter', '#tool-form'], ['#/settings', '.settings-list'], ['#/recipes', '#recipe-steps'], ['#/category/studios', '.tool-card'], ['#/gallery', '#main h1'], ['#/admin', '#main h1']]) {
        const page = await visit(session, hash, ready);
        const nameless = (await accessible(session)).filter((node) => CONTROLS.has(node.role) && !node.name.trim());
        assert.deepEqual(nameless, [], hash);
        if (hash === '#/tool/word-counter') {
          const named = (await accessible(session)).filter(({ role }) => role === 'button').map((node) => [node.name, node.pressed]);
          assert.ok(named.some(([label]) => label === 'Search tools'), 'the search button');
          assert.ok(named.some(([label, pressed]) => label === 'Favorite' && pressed === 'false'), 'the favourite button');
          await page.focus('.tool-heading .favorite');
          await page.keyboard.press('Enter');
          assert.ok((await accessible(session)).some((node) => node.role === 'button' && node.name === 'Saved' && node.pressed === 'true'));
        }
      }
    },
  })),
  {
    tool: 'home',
    name: 'LK-736 each page has its own title, and after a page change the focus is on it, so that screen readers name the page',
    async run({ open }) {
      const session = await open(store({ favorites: ['json-formatter'], preferences: { theme: 'dark', collections: { 'My <b>set</b>': ['json-formatter'] } } }));
      const page = await visit(session, '#/', '.hero');
      assert.equal(await page.title(), 'LocalKit — Local toolbox');
      for (const [hash, title] of [['#/browse', 'All tools'], ['#/favorites', 'Favorites'], ['#/recent', 'Recent'], ['#/recipes', 'Recipes'], ['#/whats-new', "What's new"], ['#/gallery', 'Your files'], ['#/guide', 'Self-host guide'], ['#/admin', 'Server'], ['#/settings', 'Settings'], ['#/privacy', 'Privacy'], ['#/category/pdf', 'PDF'], ['#/browse?collection=My%20%3Cb%3Eset%3C%2Fb%3E', 'Collection: My <b>set</b>'], ['#/tool/word-counter', 'Word Counter'], ['#/tool/none', 'Tool unavailable'], ['#/category/constructor', 'Tool unavailable']]) {
        await go(page, hash);
        assert.equal(await page.title(), title + ' · LocalKit', hash);
        assert.equal(await page.locator('.breadcrumb span').innerText(), title, hash);
        assert.deepEqual([(await focused(page)).tag, (await focused(page)).inMain, (await focused(page)).text], ['H1', true, title], hash);
        assert.ok((await accessible(session)).some((node) => node.role === 'main' && node.name === title), hash);
      }
      await page.focus('.primary a[href="#/favorites"]');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.title.startsWith('Favorites'));
      await page.keyboard.press('Tab');
      assert.equal((await focused(page)).inMain, true, 'Tab goes on in the page');
      assert.equal(await page.evaluate(() => scrollY), 0);
    },
  },
  {
    tool: 'word-counter',
    name: 'LK-736 a page change leaves the focus to a field that has it',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/', '.hero');
      await go(page, '#/browse');
      assert.equal((await focused(page)).tag, 'H1');
      await page.evaluate(() => { const box = document.createElement('textarea'); box.id = 'outside'; document.body.append(box); box.focus(); });
      await page.keyboard.type('one ');
      await go(page, '#/privacy');
      await page.keyboard.type('two');
      assert.equal(await page.locator('#outside').inputValue(), 'one two');
      await session.openTool('word-counter');
      await page.locator('[name="input"]').focus();
      await page.keyboard.type('one ');
      await go(page, '#/tool/word-counter?chain=json-formatter');
      await page.waitForSelector('.second-tool');
      await page.keyboard.type('two');
      assert.equal(await page.locator('[name="input"]').first().inputValue(), 'one two', 'a tool that is added below');
    },
  },
  {
    tool: 'browse',
    name: 'LK-749 ext: narrows the list of all tools and the search',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/browse', '.tool-card');
      const count = async (words) => { await page.fill('#catalog-filter', words); return Number((await page.locator('#filter-count').textContent()).match(/\d+/)[0]); };
      const all = await count('');
      const pdf = await count('ext:pdf');
      assert.ok(pdf > 50 && pdf < 150, String(pdf));
      assert.equal(await count('ext:zzzz'), 0);
      assert.ok(await count('ext:csv convert') < await count('convert'));
      assert.equal(await count('ext:'), all, 'nothing is typed behind it yet');
      assert.equal(await count('xyzzyx'), 0);
      assert.ok(await count('xyzzyx image') <= 20, 'a word that no tool knows leaves the best tools for the others');
      await search(page, 'ext:zzzz');
      assert.match(await page.locator('#search-results').textContent(), /No matching tools/);
    },
  },
  {
    tool: 'settings',
    name: 'LK-750 the screen is kept awake after a visit to another tab, with one request at a time, and no longer once switched off',
    async run({ open }) {
      const session = await open({ init: () => {
        window.locks = [];
        let state = 'visible';
        Object.defineProperty(document, 'visibilityState', { get: () => state });
        window.show = (next) => {
          state = next;
          if (next === 'hidden') window.locks.forEach((lock) => lock.release());
          document.dispatchEvent(new Event('visibilitychange'));
        };
        Object.defineProperty(navigator, 'wakeLock', { value: { async request() {
          window.asked = (window.asked || 0) + 1;
          await new Promise((done) => setTimeout(done, 60));
          if (state !== 'visible') throw new DOMException('hidden', 'NotAllowedError');
          const lock = Object.assign(new EventTarget(), { released: false, async release() { if (this.released) return; this.released = true; this.dispatchEvent(new Event('release')); } });
          window.locks.push(lock);
          return lock;
        } } });
      } });
      const page = await visit(session, '#/settings', '[data-preference="wakeLock"]');
      const held = async () => { await page.waitForTimeout(250); return page.evaluate(() => [window.locks.filter((lock) => !lock.released).length, window.asked]); };
      const press = async () => { await page.focus('[data-preference="wakeLock"]'); await page.keyboard.press('Space'); };
      await press();
      assert.deepEqual(await held(), [1, 1], 'switched on');
      await page.evaluate(() => { window.show('hidden'); window.show('visible'); });
      assert.deepEqual(await held(), [1, 2], 'back from another tab');
      await go(page, '#/browse');
      await go(page, '#/settings');
      assert.deepEqual(await held(), [1, 2], 'another page');
      await page.evaluate(() => { window.show('hidden'); window.show('visible'); window.show('hidden'); });
      await page.waitForTimeout(20);
      await page.evaluate(() => window.show('visible'));
      assert.equal((await held())[0], 1, 'hidden again while the browser answers');
      await press();
      assert.equal((await held())[0], 0, 'switched off');
      await press();
      await press();
      assert.equal((await held())[0], 0, 'switched off while the browser answers');
      await page.evaluate(() => { window.show('hidden'); window.show('visible'); });
      assert.equal((await held())[0], 0);
    },
  },
  {
    tool: 'json-formatter',
    name: 'LK-751 screen text, camera, notifications and screen lock name the reason over plain HTTP',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const reason = 'This needs localhost or HTTPS.';
      for (const [hash, control] of [['#/tool/json-formatter', '[data-action="screen-ocr"]'], ['#/', '[data-action="camera-intake"]'], ['#/settings', '[data-preference="notify"]'], ['#/settings', '[data-preference="wakeLock"]']]) {
        const page = await visit(session, hash, control);
        await page.focus(control);
        await page.keyboard.press('Space');
        await page.waitForTimeout(300);
        assert.equal(await notice(page), reason, control);
        if (hash === '#/settings') assert.equal(await page.locator(control).isChecked(), false, control);
      }
    },
  },
  {
    tool: 'home',
    name: 'LK-752 the menu of a phone takes the focus, keeps Tab inside and closes with Escape',
    async run({ open }) {
      const session = await open({ viewport: PHONE, ...store({ preferences: { theme: 'dark', focusMode: true } }) });
      const page = await visit(session, '#/', '.hero');
      const toggle = async () => (await accessible(session)).find((node) => node.role === 'button' && node.name === 'Toggle navigation');
      assert.equal((await toggle()).expanded, false);
      await page.focus('.menu-toggle');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('.menu-toggle').getAttribute('aria-expanded'), 'true');
      assert.equal((await focused(page)).inMenu, true);
      assert.equal(await page.locator('.sidebar').evaluate((node) => getComputedStyle(node).opacity), '1', 'also in focus mode');
      const behind = [];
      for (let i = 0; i < 45; i++) {
        await page.keyboard.press(i < 25 ? 'Tab' : 'Shift+Tab');
        const place = await page.evaluate(() => { const node = document.activeElement; return node.closest('.sidebar, .scrim') || node === document.body ? '' : node.className || node.tagName; });
        if (place) behind.push(place);
      }
      assert.deepEqual(behind, []);
      const before = page.url();
      await page.focus('.sidebar a');
      await page.keyboard.press('r');
      assert.equal(page.url(), before, 'shortcuts of the page behind rest');
      await page.keyboard.press('Escape');
      assert.equal(await page.locator('.shell.nav-open').count(), 0);
      assert.equal((await focused(page)).action, 'mobile', 'the focus is back');
      assert.equal((await toggle()).expanded, false);
      await page.keyboard.press('Enter');
      await page.focus('.sidebar a[href="#/favorites"]');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.title.startsWith('Favorites'));
      assert.deepEqual([await page.locator('.shell.nav-open').count(), (await focused(page)).text], [0, 'Favorites']);
      await page.focus('.menu-toggle');
      await page.keyboard.press('Enter');
      await page.focus('.sidebar a[href="#/favorites"]');
      await page.keyboard.press('Enter');
      assert.equal(await page.locator('.shell.nav-open').count(), 0, 'the link of the page that is open');
      await page.focus('.menu-toggle');
      await page.keyboard.press('Enter');
      await page.setViewportSize(DESKTOP);
      await page.waitForTimeout(100);
      await page.focus('.global-search');
      assert.equal((await focused(page)).action, 'search', 'a wider window has no menu that covers the page');
    },
  },
  {
    tool: 'settings',
    name: 'LK-759 Job notifications go off again with a reason when the browser refuses them',
    async run({ open }) {
      for (const [answer, stays, reason] of [['denied', false, /blocks notifications/], ['default', false, /were not allowed/], ['granted', true, null]]) {
        const session = await open({ init: `window.Notification = class { static permission = 'default'; static async requestPermission() { await new Promise((done) => setTimeout(done, 50)); return (this.permission = '${answer}'); } };` });
        const page = await visit(session, '#/settings', '[data-preference="notify"]');
        await page.focus('[data-preference="notify"]');
        await page.keyboard.press('Space');
        await page.waitForTimeout(400);
        const stored = () => page.evaluate(() => Boolean(JSON.parse(localStorage.getItem('localkit:preferences') || '{}').notify));
        assert.deepEqual([await page.locator('[data-preference="notify"]').isChecked(), await stored()], [stays, stays], answer);
        if (reason) assert.match(await page.locator('section', { has: page.locator('[data-preference="notify"]') }).innerText(), reason);
        await page.reload();
        await page.waitForSelector('[data-preference="notify"]', { state: 'attached' });
        if (answer !== 'granted') assert.equal(await page.locator('[data-preference="notify"]').isChecked(), false);
      }
      // Version 1.1.0 stored the switch as on although the browser refused.
      const session = await open({ plainHttp: true, ...store({ preferences: { theme: 'dark', notify: true } }) });
      const page = await visit(session, '#/settings', '[data-preference="notify"]');
      assert.equal(await page.locator('[data-preference="notify"]').isChecked(), false);
      assert.match(await page.locator('section', { has: page.locator('[data-preference="notify"]') }).innerText(), /This needs localhost or HTTPS\./);
    },
  },
  {
    tool: 'json-formatter',
    name: 'LK-759 a finished tool is notified the way phones allow it, and its result is shown',
    async run({ open }) {
      const session = await open({ init: `
        localStorage.setItem('localkit:preferences', JSON.stringify({ theme: 'dark', notify: true, drafts: true }));
        window.Notification = class { static permission = 'granted'; constructor() { throw new TypeError('Illegal constructor'); } };
        window.told = [];
        Object.defineProperty(document, 'hidden', { get: () => true });
        Object.defineProperty(navigator.serviceWorker, 'ready', { value: Promise.resolve({ showNotification: async (title) => { window.told.push(title); } }) });` });
      const result = await session.runTool('json-formatter', { input: '{"a":1}' });
      assert.equal(result.error, undefined);
      assert.match(result.text, /"a": 1/);
      assert.deepEqual(await session.page.evaluate(() => window.told), ['LocalKit: JSON Formatter finished']);
    },
  },
  {
    tool: 'browse',
    name: 'LK-760 the filter of a collection stays inside the collection',
    async run({ open }) {
      const session = await open(store({ preferences: { theme: 'dark', collections: { 'My PDFs': ['pdf-merge', 'json-formatter'], One: ['pdf-merge'] } } }));
      const page = await visit(session, '#/browse?collection=My%20PDFs', '.tool-card');
      const shown = async (words) => { await page.focus('#catalog-filter'); await page.keyboard.press('Control+a'); await page.keyboard.press('Delete'); await page.keyboard.type(words); return [await page.locator('.tool-card h3').allTextContents(), await page.locator('#filter-count').textContent()]; };
      assert.deepEqual(await shown('image'), [[], '0 tools']);
      assert.deepEqual(await shown('merge'), [['Merge PDF'], '1 tool']);
      assert.deepEqual(await shown(''), [['Merge PDF', 'JSON Formatter'], '2 tools']);
      await go(page, '#/browse?collection=One');
      assert.deepEqual(await shown(''), [['Merge PDF'], '1 tool']);
      await go(page, '#/category/pdf');
      const [tools] = await shown('merge');
      assert.ok(tools.includes('Merge PDF') && tools.length < 10);
      assert.ok((await shown(''))[0].length > 60);
    },
  },
  ...[DESKTOP, PHONE].map((viewport) => ({
    tool: 'home',
    name: `LK-761 screen readers are told the chosen result and how many there are at ${viewport.width} pixels`,
    async run({ open }) {
      const session = await open({ viewport });
      const page = await visit(session, '#/privacy');
      await page.focus('.global-search');
      await page.keyboard.press('Enter');
      // The list changes once, when the words of the search have been loaded.
      await page.keyboard.type('photoshop');
      await page.waitForSelector('#search-results a.search-item[href^="#/tool/image-editor"]');
      await page.keyboard.press('Control+a');
      await page.keyboard.type('pdf');
      const heard = async () => {
        const nodes = await accessible(session);
        const field = nodes.find((node) => node.role === 'combobox');
        const chosen = nodes.filter((node) => node.role === 'option' && node.selected === true);
        const told = await page.evaluate(() => document.getElementById(document.activeElement.getAttribute('aria-activedescendant'))?.querySelector('strong').textContent);
        return { name: field?.name, expanded: field?.expanded, chosen: chosen.map((node) => node.name), told, list: nodes.find((node) => node.role === 'listbox')?.name };
      };
      const names = await found(page);
      for (let at = 0; at < 3; at++) {
        const now = await heard();
        assert.deepEqual([now.name, now.expanded, now.told, now.chosen.length, now.list], ['Find a tool', true, names[at], 1, 'Results']);
        assert.ok(now.chosen[0].startsWith(names[at]));
        assert.equal((await focused(page)).id, 'search-input');
        await page.keyboard.press('ArrowDown');
      }
      assert.match(await page.locator('#search-dialog [role="status"]').textContent(), /^\d+ tools, first 18 shown/);
      await page.keyboard.press('Control+a');
      await page.keyboard.type('sudoku');
      assert.match(await page.locator('#search-dialog [role="status"]').textContent(), /No matching tools/);
      assert.deepEqual([(await heard()).expanded, (await heard()).told], [false, undefined]);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      assert.equal((await focused(page)).action, 'search', 'the focus is back');
    },
  })),
  {
    tool: 'browse',
    name: 'LK-763 J starts at the first card on every page, and Enter opens the marked one',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/category/pdf', '.tool-card');
      const marked = () => page.evaluate(() => [...document.querySelectorAll('#main .card-link')].findIndex((node) => node.classList.contains('jk-focus')));
      const at = [];
      for (const key of 'jjkkjjj') { await page.keyboard.press(key); at.push(await marked()); }
      assert.deepEqual(at, [0, 1, 0, 0, 1, 2, 3]);
      await go(page, '#/category/images');
      assert.equal(await marked(), -1);
      await page.keyboard.press('j');
      assert.equal(await marked(), 0);
      await page.keyboard.press('j');
      const name = await page.locator('.tool-card h3').nth(1).textContent();
      assert.ok((await focused(page)).text.startsWith(name), 'the marked card has the focus');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await page.keyboard.press('j');
      assert.equal(await marked(), 3, 'J goes on from the card that Tab reached');
      await page.keyboard.press('k');
      await page.keyboard.press('k');
      await page.keyboard.press('Enter');
      await page.waitForFunction((wanted) => document.title.startsWith(wanted), name);
    },
  },
  {
    tool: 'settings',
    name: 'a switch in Settings keeps the focus, and what is typed and chosen there stays',
    async run({ open }) {
      const session = await open(store({ preferences: { theme: 'dark', remember: true, services: [{ name: 'One', url: 'http://one.test' }, { name: 'Two', url: 'http://two.test' }] } }));
      const page = await visit(session, '#/settings', '[data-preference="collapsed"]');
      await page.waitForFunction(() => /Currently listening/.test(document.querySelector('[data-bind-current]').textContent));
      await page.fill('[data-https-port]', '8443');
      await page.setInputFiles('[data-tls-cert-file]', { name: 'home.pem', mimeType: 'text/plain', buffer: Buffer.from('certificate') });
      for (const key of ['collapsed', 'remember', 'drafts']) {
        await page.focus(`[data-preference="${key}"]`);
        await page.keyboard.press('Space');
        await page.waitForTimeout(250);
        assert.equal(await page.evaluate(() => document.activeElement.dataset.preference), key);
      }
      assert.equal(await page.locator('.shell.collapsed').count(), 1);
      assert.equal(await page.locator('[data-preference="copies"]').isDisabled(), true);
      const theme = page.locator('.theme-button svg');
      const moon = await theme.innerHTML();
      await page.locator('[data-preference="theme"]').selectOption('light');
      assert.notEqual(await theme.innerHTML(), moon);
      await page.focus('[data-service-index="0"]');
      await page.keyboard.press('Enter');
      assert.match((await focused(page)).text, /remove/, 'the next service');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(200);
      assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-service-name')), true);
      await page.keyboard.type('NAS');
      await page.keyboard.press('Tab');
      await page.keyboard.type('http://nas.test');
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelector('[data-service-index]'));
      assert.deepEqual([(await focused(page)).action, await page.inputValue('[data-service-name]')], ['add-service', '']);
      await page.focus('[data-action="add-watch-rule"]');
      await page.keyboard.press('Enter');
      await page.keyboard.type('log');
      assert.equal(await page.inputValue('[data-rule-ext="0"]'), 'log');
      assert.deepEqual([await page.inputValue('[data-https-port]'), await page.locator('[data-tls-cert-file]').evaluate((input) => input.files.length)], ['8443', 1]);
    },
  },
  {
    tool: 'home',
    name: 'a change in another tab keeps what is typed, and shows up in Settings and on the home page',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/', '.hero');
      const other = await session.context.newPage();
      await other.goto(session.origin + '/#/settings');
      await other.waitForSelector('[data-preference="simpleMode"]', { state: 'attached' });
      await other.fill('[data-service-name]', 'half');
      await page.fill('[data-recipe-name]', 'typed here');
      await page.focus('[data-recipe-name]');
      const third = await session.context.newPage();
      await third.goto(session.origin + '/#/tool/word-counter');
      await third.waitForSelector('#tool-form');
      await third.click('.tool-heading .favorite');
      await until(() => page.evaluate(() => document.querySelector('#main .favorite.is-favorite')), 'the new favourite is not on the home page');
      assert.equal(await page.inputValue('[data-recipe-name]'), 'typed here');
      assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-recipe-name')), true);
      await third.evaluate(() => { location.hash = '#/settings'; });
      await third.locator('.switch', { has: third.locator('[data-preference="simpleMode"]') }).click();
      await until(() => other.locator('[data-preference="simpleMode"]').isChecked(), 'the switch in the other tab');
      assert.equal(await other.inputValue('[data-service-name]'), 'half');
      await until(() => page.evaluate(() => !document.querySelector('[data-recipe-name]')), 'the home page is not simpler');
    },
  },
  {
    tool: 'favorites',
    name: 'removing a favourite and renaming a file with the keyboard keep the place in the list',
    async run({ open }) {
      const session = await open(store({ favorites: ['json-formatter', 'word-counter', 'pdf-merge'], 'your-files': [{ id: 'a', name: 'one.txt', size: 3, kind: 'text', mime: 'text/plain', time: 1 }, { id: 'b', name: 'two.txt', size: 3, mime: 'text/plain', time: 2 }] }));
      const page = await visit(session, '#/favorites', '.tool-card');
      await page.focus('[data-star="word-counter"]');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => document.querySelectorAll('.tool-card').length === 2);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.star), 'pdf-merge');
      await visit(session, '#/gallery', '[data-action="lib-rename"]');
      await page.focus('[data-action="lib-rename"][data-id="a"]');
      await page.keyboard.press('Enter');
      await page.keyboard.type('new.txt');
      await page.keyboard.press('Enter');
      await page.waitForTimeout(150);
      assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.action, document.activeElement.dataset.id]), ['lib-rename', 'a']);
      assert.match(await page.locator('#main').innerText(), /new\.txt/);
    },
  },
  {
    tool: 'recipes',
    name: 'recipes are edited, saved and deleted with the keyboard without losing the place',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/recipes', '[data-recipe-load]');
      const press = async (selector) => { await page.focus(selector); await page.keyboard.press('Enter'); await page.waitForTimeout(150); return page.evaluate(() => ({ ...document.activeElement.dataset, tag: document.activeElement.tagName })); };
      const steps = () => page.locator('[data-step-tool]').evaluateAll((all) => all.map((node) => node.value));
      assert.ok('recipeDraftName' in await press('[data-recipe-load]'), 'Edit leads to the builder');
      const before = await steps();
      assert.ok(before.length > 1);
      const moved = await press('[data-step-move="1"][data-step="0"]');
      assert.deepEqual((await steps()).slice(0, 2), [before[1], before[0]]);
      assert.equal(moved.step, '1', 'the focus follows the step');
      assert.equal((await press('[data-step-remove="0"]')).stepRemove, '0');
      await page.focus('[data-step-tool="0"]');
      await page.keyboard.press('ArrowDown');
      await page.waitForTimeout(150);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.stepTool), '0');
      await page.fill('[data-recipe-draft-name]', 'Mine');
      assert.ok('recipeSave' in await press('[data-recipe-save]'));
      const left = await steps();
      assert.equal((await press('[data-recipe-delete]')).tag, 'H1', 'no other recipe is left to delete');
      assert.equal(await page.locator('[data-recipe-delete]').count(), 0);
      assert.deepEqual(await steps(), left, 'the builder keeps its steps');
    },
  },
  {
    tool: 'json-formatter',
    name: 'the lists for presets and the next tool look like the fields and are as tall as the buttons',
    async run({ open }) {
      for (const viewport of [DESKTOP, { width: 390, height: 844 }]) {
        const session = await open({ viewport });
        const page = await session.openTool('json-formatter');
        const [lists, button, field] = await page.evaluate(() => {
          const look = (node) => { const { backgroundColor, borderColor, borderRadius, color } = getComputedStyle(node); return { backgroundColor, borderColor, borderRadius, color }; };
          const height = (node) => Math.round(node.getBoundingClientRect().height);
          return [[...document.querySelectorAll('.preset-bar select')].map((node) => ({ ...look(node), height: height(node) })), height(document.querySelector('[data-action="save-preset"]')), look(document.querySelector('.form-field select'))];
        });
        assert.equal(lists.length, 2);
        for (const list of lists) assert.deepEqual(list, { ...field, height: button });
      }
    },
  },
  {
    tool: 'settings',
    name: 'the extension typed for a watch rule stays, with the focus, when another tab stores a preference',
    async run({ open }) {
      const session = await open(store({ preferences: { theme: 'dark', watchRules: [{ ext: '', action: 'drop' }, { ext: 'csv', action: 'drop' }] } }));
      const page = await visit(session, '#/settings', '[data-rule-ext]');
      const other = await tab(session, '#/browse', '.tool-card');
      await page.focus('[data-rule-ext="0"]');
      await page.keyboard.type('log');
      for (const collapsed of [1, 0]) {
        await other.click('[data-action="collapse"]');
        await until(async () => await page.locator('.shell.collapsed').count() === collapsed, 'the first tab does not follow');
        assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.ruleExt, document.activeElement.value]), ['0', collapsed ? 'log' : 'logx']);
        if (collapsed) await page.keyboard.type('x');
      }
      await page.keyboard.press('Tab');
      const rules = async () => (await stored(page, 'preferences')).watchRules;
      assert.deepEqual(await rules(), [{ ext: 'logx', action: 'drop' }, { ext: 'csv', action: 'drop' }]);
      // A saved rule is left alone too, and one that another tab changed is drawn again.
      await page.focus('[data-rule-ext="1"]');
      await page.keyboard.press('End');
      await page.keyboard.type('2');
      await other.evaluate(() => { location.hash = '#/settings'; });
      await other.waitForSelector('[data-rule-ext="0"]');
      await other.fill('[data-rule-ext="0"]', 'txt');
      await other.press('[data-rule-ext="0"]', 'Tab');
      await until(async () => await page.inputValue('[data-rule-ext="0"]') === 'txt', 'the rule of the other tab');
      assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.ruleExt, document.activeElement.value]), ['1', 'csv2']);
      await page.keyboard.press('Tab');
      await page.fill('[data-rule-ext="0"]', '');
      await page.press('[data-rule-ext="0"]', 'Tab');
      assert.deepEqual(await rules(), [{ ext: '', action: 'drop' }, { ext: 'csv2', action: 'drop' }], 'an extension can be removed');
      // The other tab hears of the new list a moment later. A click there before that would store the list that it knows.
      await until(async () => (await other.locator('[data-rule-ext]').evaluateAll((fields) => fields.map((field) => field.value))).join() === ',csv2', 'the list in the other tab');
      // The other tab removes a rule while one is typed here: no other rule may get the text.
      await page.focus('[data-rule-ext="0"]');
      await page.keyboard.type('half');
      await other.click('[data-action="delete-watch-rule"][data-rule-index="0"]');
      await until(async () => await page.locator('[data-rule-ext]').count() === 1, 'the removed rule');
      assert.deepEqual(await rules(), [{ ext: 'csv2', action: 'drop' }]);
      assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.ruleExt, document.activeElement.value]), ['0', 'csv2']);
    },
  },
  {
    tool: 'settings',
    name: 'erased data does not come back from another tab, nor a deleted key from the same one',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/', '.hero');
      const fill = () => page.evaluate(() => {
        const step = { id: 'json-formatter', values: {}, kind: 'auto' };
        for (const [key, value] of Object.entries({ favorites: ['json-formatter'], 'recipe-draft': { name: 'Secret draft', steps: [step] }, preferences: { theme: 'dark', simpleMode: false, pinnedTools: ['base64'], collections: { Mine: ['json-formatter'] }, services: [{ name: 'NAS', url: 'http://nas.test' }], recipes: [{ id: 'custom-1', title: 'Secret recipe', text: 'x', steps: [step] }] } })) localStorage.setItem('localkit:' + key, JSON.stringify(value));
      });
      const left = async () => { const { collections, services, recipes, pinnedTools } = await stored(page, 'preferences'); return { collections, services, recipes, pinned: pinnedTools.length }; };
      const none = { collections: undefined, services: undefined, recipes: undefined, pinned: 0 };
      await fill();
      await page.reload();
      await page.waitForSelector('.collection-row');
      const recipes = await tab(session, '#/recipes', '[data-recipe-draft-name]');
      const other = await tab(session, '#/settings', '[data-action="erase"]');
      await other.click('[data-action="erase"]');
      await until(async () => await page.locator('.collection-row, .service-dot').count() === 0 && !/Secret recipe/.test(await page.locator('#main').textContent()), 'the home page still shows erased data');
      await page.click('[data-action="theme"]');
      assert.deepEqual(await left(), none);
      assert.equal((await stored(page, 'preferences')).theme, 'light');
      await until(async () => await recipes.inputValue('[data-recipe-draft-name]') === '', 'the draft of a recipe');
      assert.deepEqual([await recipes.locator('[data-recipe-delete]').count(), await recipes.locator('[data-step-tool]').evaluateAll((all) => all.map((node) => node.value))], [0, ['']]);
      await other.evaluate(() => { location.hash = '#/recipes'; });
      await other.waitForSelector('[data-recipe-draft-name]');
      assert.equal(await other.inputValue('[data-recipe-draft-name]'), '');
      await fill();
      await page.reload();
      await go(page, '#/settings');
      await page.click('[data-action="storage-info"]');
      await page.click('[data-key="localkit:preferences"]');
      await page.click('[data-action="theme"]');
      assert.deepEqual(await left(), none, 'the deleted key');
    },
  },
  {
    tool: 'home',
    name: 'an open search stays with its words when another tab stores something',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/', '.hero');
      await search(page, 'merge p');
      const other = await tab(session, '#/tool/word-counter', '#tool-form');
      await other.click('.tool-heading .favorite');
      await until(() => page.evaluate(() => document.querySelector('#main .favorite.is-favorite')), 'the page behind the window');
      assert.deepEqual(await page.evaluate(() => [document.querySelector('#search-dialog').open, document.activeElement.id, document.activeElement.value]), [true, 'search-input', 'merge p']);
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => location.hash === '#/tool/pdf-merge');
      await go(page, '#/');
      await page.focus('[data-action="shortcuts"]');
      await page.keyboard.press('Enter');
      await other.click('.tool-heading .favorite');
      await until(() => page.evaluate(() => !document.querySelector('#main .favorite.is-favorite')), 'the page behind the shortcuts');
      assert.equal(await page.evaluate(() => document.querySelector('#shortcuts-dialog').open), true);
      await page.keyboard.press('Escape');
      assert.equal((await focused(page)).action, 'shortcuts');
    },
  },
  {
    tool: 'home',
    name: 'the open menu of a phone stays with its focus when another tab stores something',
    async run({ open }) {
      const session = await open({ viewport: PHONE });
      const page = await visit(session, '#/', '.hero');
      await page.focus('.menu-toggle');
      await page.keyboard.press('Enter');
      for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
      const { text } = await focused(page);
      const other = await tab(session, '#/tool/word-counter', '#tool-form');
      await other.click('.tool-heading .favorite');
      await until(() => page.evaluate(() => document.querySelector('#main .favorite.is-favorite')), 'the page behind the menu');
      assert.equal(await page.locator('.nav-open').count(), 1);
      assert.deepEqual([(await focused(page)).inMenu, (await focused(page)).text], [true, text]);
      await page.keyboard.press('Escape');
      await page.waitForFunction(() => document.activeElement.matches('.menu-toggle'));
    },
  },
  {
    tool: 'settings',
    name: 'saved drop rules follow another tab and deleted preferences, and lines that do not fit stay in the field',
    async run({ open }) {
      const session = await open(store({ preferences: { theme: 'dark', dropRules: [{ ext: 'a', tool: 'word-counter' }] } }));
      const page = await visit(session, '#/settings', '[data-drop-rules]');
      const other = await tab(session, '#/settings', '[data-drop-rules]');
      const saveRules = async (at, text) => { await at.fill('[data-drop-rules]', text); await at.click('[data-action="save-drop-rules"]'); };
      const rules = async () => (await stored(page, 'preferences')).dropRules.map(({ ext, tool }) => `${ext}=${tool}`);
      const shows = (at, text) => until(async () => await at.inputValue('[data-drop-rules]') === text, `the field does not show ${text}`);
      await saveRules(page, ' .LOG = text-analyzer\n\n');
      await shows(page, 'log=text-analyzer');
      await shows(other, 'log=text-analyzer');
      await saveRules(other, 'csv=csv-to-json');
      await shows(page, 'csv=csv-to-json');
      await page.click('[data-action="save-drop-rules"]');
      assert.deepEqual(await rules(), ['csv=csv-to-json']);
      await saveRules(page, 'csv=csv-to-json\nlog=no-such-tool');
      const told = await notice(page);
      assert.match(told, /Saved 1 drop rule\./);
      assert.match(told, /log=no-such-tool/);
      assert.deepEqual([await rules(), await page.inputValue('[data-drop-rules]')], [['csv=csv-to-json'], 'csv=csv-to-json\nlog=no-such-tool']);
      // What is typed and not saved yet stays when another tab saves.
      await saveRules(other, 'txt=word-counter');
      await other.click('[data-action="theme"]');
      await until(() => page.evaluate(() => document.documentElement.dataset.theme === 'light'), 'the first tab does not follow');
      await shows(page, 'csv=csv-to-json\nlog=no-such-tool');
      await saveRules(page, 'log=text-analyzer');
      await page.click('[data-action="storage-info"]');
      await page.click('[data-key="localkit:preferences"]');
      await shows(page, '');
      await shows(other, '');
    },
  },
  {
    tool: 'settings',
    name: 'Clear history keeps what is typed and chosen in Settings, and Erase local data does not',
    async run({ open }) {
      const session = await open(store({ history: ['json-formatter', 'word-counter'], recent: [{ id: 'x', name: 'old.txt', size: 1, time: 1, tool: 'word-counter' }] }));
      const page = await visit(session, '#/settings', '[data-custom-json]');
      await page.waitForFunction(() => /Currently listening/.test(document.querySelector('[data-bind-current]').textContent));
      const pem = () => page.setInputFiles('[data-tls-cert-file]', { name: 'home.pem', mimeType: 'text/plain', buffer: Buffer.from('certificate') });
      const typed = () => page.evaluate(() => [document.querySelector('[data-custom-json]').value, document.querySelector('[data-http-port]').value, document.querySelector('[data-tls-cert-file]').files.length]);
      await page.fill('[data-custom-json]', '[{"id":"mine"}]');
      await page.fill('[data-http-port]', '9999');
      await pem();
      await page.click('[data-action="storage-info"]');
      const history = page.locator('.storage-row', { has: page.locator('[data-key="localkit:history"]') });
      const before = await history.textContent();
      await page.focus('[data-action="clear-history"]');
      await page.keyboard.press('Enter');
      await until(async () => /cleared/.test(await notice(page)), 'the history is not cleared');
      assert.deepEqual(await typed(), ['[{"id":"mine"}]', '9999', 1]);
      assert.equal((await focused(page)).action, 'clear-history');
      assert.notEqual(await history.textContent(), before, 'the size in the storage list');
      assert.deepEqual([await stored(page, 'history'), await stored(page, 'recent')], [[], []]);
      await go(page, '#/recent');
      assert.match(await page.locator('#main').textContent(), /Nothing here yet/);
      await go(page, '#/settings');
      await page.fill('[data-custom-json]', 'private');
      await page.click('[data-action="erase"]');
      await until(async () => /erased/.test(await notice(page)), 'the data is not erased');
      assert.doesNotMatch(await page.inputValue('[data-custom-json]'), /private/);
    },
  },
  {
    tool: 'home',
    name: 'a button of the home page empties only its own fields',
    async run({ open }) {
      const session = await open(store({ favorites: ['json-formatter'], preferences: { theme: 'dark', collections: { Old: ['json-formatter'] }, recipes: [{ id: 'custom-1', title: 'Old recipe', text: 'x', steps: ['pdf-to-text', 'word-counter'] }] }, recent: [{ id: 'x', name: 'old.txt', size: 1, time: 1, tool: 'word-counter', saved: true }] }));
      const page = await visit(session, '#/', '.hero');
      const fields = () => page.evaluate(() => [
        ...['[data-recipe-name]', 'input[data-collection-name]'].map((name) => document.querySelector(name).value),
        ...['[data-recipe-step1]', '[data-recipe-step2]', '[data-recipe-kind]'].map((name) => document.querySelector(name).selectedIndex),
        document.querySelector('[data-tray-check]').checked,
      ]);
      const fill = async () => {
        await page.fill('[data-recipe-name]', 'My recipe');
        await page.fill('input[data-collection-name]', 'My set');
        for (const [name, index] of [['step1', 3], ['step2', 2], ['kind', 1]]) await page.selectOption(`[data-recipe-${name}]`, { index });
        await page.check('[data-tray-check]');
      };
      const all = ['My recipe', 'My set', 3, 2, 1, true];
      await fill();
      for (const [action, gone] of [['onboard-dismiss', '.onboard-list'], ['delete-collection', '.collection-row'], ['delete-recipe', '[data-recipe-id]']]) {
        await page.click(`[data-action="${action}"]`);
        await page.waitForFunction((name) => !document.querySelector(name), gone);
        assert.deepEqual(await fields(), all, action);
      }
      await page.click('[data-action="create-collection"]');
      await page.waitForSelector('.collection-row');
      assert.deepEqual(await fields(), ['My recipe', '', 3, 2, 1, true], 'create-collection');
      await fill();
      await page.click('[data-action="save-recipe"]');
      await page.waitForSelector('[data-recipe-id]');
      assert.deepEqual(await fields(), ['', 'My set', 0, 0, 0, true], 'save-recipe');
      const { collections, recipes, onboardDismissed } = await stored(page, 'preferences');
      assert.deepEqual([collections, recipes.map(({ title }) => title), onboardDismissed], [{ 'My set': ['json-formatter'] }, ['My recipe'], true]);
    },
  },
  {
    tool: 'recipes',
    name: 'half-typed text of a recipe step does not come back when another tab erases the data',
    async run({ open }) {
      const step = (id) => ({ id, values: {}, kind: 'auto' });
      for (const steps of [[step('find-replace')], [step('json-formatter'), step('find-replace')]]) {
        const session = await open();
        const page = await visit(session, '#/', '.hero');
        await page.evaluate((draft) => localStorage.setItem('localkit:recipe-draft', JSON.stringify(draft)), { name: 'Private', steps });
        await page.reload();
        await visit(session, '#/recipes', '#recipe-steps');
        const other = await tab(session, '#/settings', '[data-action="erase"]');
        await page.bringToFront();
        await page.evaluate(() => document.querySelectorAll('.recipe-step-values').forEach((node) => { node.open = true; }));
        await page.focus(`[data-step-field="${steps.length - 1}:find"]`);
        await page.keyboard.type('private text');
        await until(async () => JSON.stringify(await stored(page, 'recipe-draft')).includes('private text'), 'the draft is not saved');
        await other.click('[data-action="erase"]');
        await until(async () => await page.inputValue('[data-recipe-draft-name]') === '', 'the draft is still shown');
        await page.waitForTimeout(200);
        assert.equal(await stored(page, 'recipe-draft'), null);
        assert.deepEqual(session.log.filter((line) => /pageerror/.test(line)), []);
        // The page goes on working with a new draft.
        await page.selectOption('[data-step-tool="0"]', 'find-replace');
        await page.click('.recipe-step-values summary');
        await page.fill('[data-step-field="0:find"]', 'new');
        assert.deepEqual((await stored(page, 'recipe-draft')).steps[0].values.find, 'new');
      }
    },
  },
  {
    tool: 'privacy',
    name: 'a middle click with marked text stays on the page, and pasting the text still opens a tool',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/privacy', 'h1');
      await page.click('h1', { clickCount: 3 });
      await page.keyboard.press('Control+c');
      await page.click('.info-list section p', { button: 'middle' });
      await page.waitForTimeout(400);
      assert.equal(new URL(page.url()).hash, '#/privacy');
      await page.keyboard.press('Control+v');
      await page.waitForSelector('#tool-form');
      assert.equal((await page.inputValue('[name="input"]')).trim(), 'Privacy');
      // In a field, the middle click pastes as usual.
      await page.fill('[name="input"]', '');
      await page.click('.tool-heading h1', { clickCount: 3 });
      const heading = await page.evaluate(() => getSelection().toString().trim());
      const paste = page.evaluate(() => new Promise((done) => { addEventListener('paste', () => done(true), { once: true, capture: true }); setTimeout(done, 1500, false); }));
      await page.click('[name="input"]', { button: 'middle' });
      if (await paste) await until(async () => (await page.inputValue('[name="input"]')).trim() === heading, 'the marked text');
    },
  },
  {
    tool: 'gallery',
    name: 'the renaming of a file ends with any press elsewhere, also a right click, a middle click or a drag',
    async run({ open }) {
      const session = await open(store({ 'your-files': FILES }));
      const page = await visit(session, '#/gallery', '[data-action="lib-rename"]');
      const field = page.locator('[data-lib-rename-input]');
      const drag = async (from, x, y) => {
        const box = await page.locator(from).boundingBox();
        await page.mouse.move(box.x + 10, box.y + box.height / 2);
        await page.mouse.down();
        await page.mouse.move(box.x + 30, box.y + box.height / 2, { steps: 3 });
        await page.mouse.move(x, y, { steps: 3 });
        await page.mouse.up();
      };
      const ways = {
        right: () => page.click('h1', { button: 'right' }),
        middle: () => page.click('h1', { button: 'middle' }),
        'right on a button': () => page.click('[data-action="lib-rename"][data-id="b"]', { button: 'right' }),
        'marking text': () => drag('h1', 700, 400),
        'dragging a link': () => drag('[data-lib-tool="b"]', 700, 600),
      };
      for (const [way, press] of Object.entries(ways)) {
        await page.click('[data-action="lib-rename"][data-id="a"]');
        // A right click in the field itself, for its menu, goes on with the renaming.
        await field.click({ button: 'right' });
        await page.keyboard.press('Control+a');
        await page.keyboard.type(`${way}.txt`);
        assert.equal(await field.count(), 1, way);
        await press();
        await until(async () => await field.count() === 0, `the field is still there: ${way}`);
        assert.deepEqual([(await stored(page, 'your-files'))[0].name, await page.locator('[data-lib-name="a"]').textContent()], [`${way}.txt`, `${way}.txt`]);
      }
      // The file downloads under its new name at once, and a middle click opens the tool in a new tab.
      await visit(await open(), '#/tool/word-counter', '#tool-form').then(async (page) => {
        await page.fill('[name="input"]', 'one two');
        await page.click('#run');
        await until(async () => (await stored(page, 'your-files'))?.length, 'the result is not kept');
        await go(page, '#/gallery');
        await page.waitForFunction(() => document.querySelector('[data-lib-download]')?.href.startsWith('blob:'));
        await page.click('[data-action="lib-rename"]');
        await page.keyboard.type('new.txt');
        const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-lib-download]', { delay: 60 })]);
        assert.equal(download.suggestedFilename(), 'new.txt');
        await page.click('[data-action="lib-rename"]');
        await page.keyboard.type('newer.txt');
        const [opened] = await Promise.all([page.context().waitForEvent('page'), page.click('[data-lib-tool]', { ...onMac ? { modifiers: ['Meta'] } : { button: 'middle' }, delay: 60 })]);
        await opened.waitForURL(/word-counter/);
        assert.equal(await page.locator('[data-lib-name]').textContent(), 'newer.txt');
      });
    },
  },
  {
    tool: 'gallery',
    name: 'a file that is renamed before the browser has read it is saved under its new name',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/tool/word-counter', '#tool-form');
      await page.fill('[name="input"]', 'one two');
      await page.click('#run');
      await until(async () => (await stored(page, 'your-files'))?.length, 'the result is not kept');
      // Stored files are read only after letGo().
      await page.evaluate(() => {
        const wait = new Promise((done) => { window.letGo = done; });
        const { getFileHandle } = FileSystemDirectoryHandle.prototype;
        FileSystemDirectoryHandle.prototype.getFileHandle = async function (...given) { window.asked = true; await wait; return getFileHandle.apply(this, given); };
      });
      await go(page, '#/gallery');
      await page.waitForFunction(() => window.asked);
      await page.click('[data-action="lib-rename"]');
      await page.keyboard.type('late.txt');
      await page.keyboard.press('Enter');
      const link = page.locator('[data-lib-download]');
      assert.deepEqual([await link.getAttribute('href'), await link.getAttribute('download')], ['#', 'late.txt']);
      await page.evaluate(() => window.letGo());
      await page.waitForFunction(() => document.querySelector('[data-lib-download]').href.startsWith('blob:'));
      const [download] = await Promise.all([page.waitForEvent('download'), link.click()]);
      assert.deepEqual([download.suggestedFilename(), await page.locator('[data-lib-name]').textContent()], ['late.txt', 'late.txt']);
    },
  },
  {
    tool: 'gallery',
    name: 'clearing Your Files with the keyboard goes on from the page, and does not touch a page that was opened meanwhile',
    async run({ open }) {
      for (const plainHttp of [false, true]) {
        const session = await open({ plainHttp, ...store({ 'your-files': FILES }) });
        const page = await visit(session, '#/gallery', '[data-action="clear-gallery"]');
        await page.focus('[data-action="clear-gallery"]');
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => /Your Files is empty now/.test(document.querySelector('#notice')?.textContent));
        assert.deepEqual([await page.locator('.library-row').count(), await stored(page, 'your-files')], [0, []]);
        assert.equal((await focused(page)).tag, 'H1');
        await page.keyboard.press('Shift+Tab');
        assert.deepEqual([(await focused(page)).inMain, (await focused(page)).inMenu], [false, false], 'the focus started again at the top');
      }
      const session = await open(store({ 'your-files': FILES }));
      const page = await visit(session, '#/gallery', '[data-action="clear-gallery"]');
      // The files are deleted only after letGo().
      await page.evaluate(() => {
        const wait = new Promise((done) => { window.letGo = done; });
        const { getDirectory } = StorageManager.prototype;
        StorageManager.prototype.getDirectory = async function () { window.asked = true; await wait; return getDirectory.call(this); };
      });
      await page.click('[data-action="clear-gallery"]');
      await page.waitForFunction(() => window.asked);
      await go(page, '#/tool/word-counter');
      await page.fill('[name="input"]', 'typed meanwhile');
      await page.evaluate(() => { document.querySelector('[name="input"]').kept = true; window.letGo(); });
      await page.waitForFunction(() => /Your Files is empty now/.test(document.querySelector('#notice')?.textContent));
      assert.deepEqual(await page.evaluate(() => { const field = document.querySelector('[name="input"]'); return [field.kept, field.value]; }), [true, 'typed meanwhile']);
    },
  },
  {
    tool: 'gallery',
    name: 'Tab ends the renaming of a file at the next control, and another tab or window does not end it',
    async run({ open }) {
      const session = await open(store({ 'your-files': FILES }));
      const page = await visit(session, '#/gallery', '[data-action="lib-rename"]');
      const at = () => page.evaluate(() => ({ ...document.activeElement.dataset, value: document.activeElement.value }));
      const rename = async (id, name) => { await page.focus(`[data-action="lib-rename"][data-id="${id}"]`); await page.keyboard.press('Enter'); await page.keyboard.type(name); };
      const names = async () => (await stored(page, 'your-files')).map(({ name }) => name);
      await rename('b', 'x.txt');
      await page.keyboard.press('Tab');
      await page.waitForTimeout(100);
      assert.equal((await at()).libTool, 'b');
      assert.deepEqual(await names(), ['one.txt', 'x.txt']);
      assert.deepEqual(await page.evaluate(() => [document.querySelector('[data-lib-name="b"]').textContent, document.querySelector('[data-lib-download="b"]').download, document.querySelector('[data-action="lib-delete"][data-id="b"]').getAttribute('aria-label')]), ['x.txt', 'x.txt', 'Delete x.txt']);
      // This file moves to another group of the list.
      await rename('b', 'x.csv');
      await page.keyboard.press('Tab');
      await until(() => page.evaluate(() => /Data & spreadsheets/.test(document.querySelector('#main').textContent)), 'the group of the new name');
      assert.equal((await at()).libTool, 'b');
      await rename('a', 'newname');
      const other = await tab(session, '#/settings', '[data-preference="collapsed"]');
      for (const key of ['collapsed', 'keepResults']) await other.locator('.switch', { has: other.locator(`[data-preference="${key}"]`) }).click();
      await until(() => page.locator('.shell.collapsed').count(), 'the first tab does not follow');
      // The window loses the focus, and the field keeps it.
      await page.evaluate(() => document.activeElement.dispatchEvent(new FocusEvent('blur')));
      await page.keyboard.type('2');
      assert.deepEqual(await at(), { libRenameInput: 'a', value: 'newname2' });
      assert.deepEqual(await names(), ['one.txt', 'x.csv']);
      await page.keyboard.press('Escape');
      assert.deepEqual([(await at()).action, (await at()).id], ['lib-rename', 'a']);
      await until(async () => /switched off/.test(await page.locator('#main').textContent()), 'the change of the other tab is shown afterwards');
      assert.deepEqual([(await at()).action, (await at()).id], ['lib-rename', 'a']);
      assert.equal(await page.locator('[data-lib-name="a"]').textContent(), 'one.txt');
    },
  },
  {
    tool: 'gallery',
    name: 'pressing another button while a file is renamed saves the name and does what the button says',
    async run({ open }) {
      const session = await open(store({ 'your-files': FILES }));
      const page = await visit(session, '#/gallery', '[data-action="lib-rename"]');
      await page.click('[data-action="lib-rename"][data-id="a"]');
      await page.keyboard.type('one.csv');
      await page.click('[data-action="lib-rename"][data-id="b"]', { delay: 60 });
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.libRenameInput), 'b');
      await page.keyboard.type('two.csv');
      await page.click('[data-action="lib-open-with"][data-id="a"]', { delay: 60 });
      await page.waitForSelector('#lib-open-dialog[open]');
      assert.deepEqual((await stored(page, 'your-files')).map(({ name }) => name), ['one.csv', 'two.csv']);
      const other = await tab(session, '#/settings', '[data-preference="keepResults"]');
      await other.locator('.switch', { has: other.locator('[data-preference="keepResults"]') }).click();
      await page.waitForTimeout(300);
      assert.equal(await page.locator('#lib-open-dialog[open]').count(), 1, 'the window stays open');
      await page.keyboard.press('Escape');
      await until(async () => /2 files/.test(await page.locator('.browse-subhead').allTextContents().then((all) => all.join())) && /switched off/.test(await page.locator('#main').textContent()), 'the page is brought up to date afterwards');
      assert.deepEqual(await page.evaluate(() => [document.activeElement.dataset.action, document.activeElement.dataset.id]), ['lib-open-with', 'a']);
    },
  },
  {
    tool: 'word-counter',
    name: 'a tool page shows the favorites, pins and presets of another tab',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('word-counter');
      const other = await tab(session, '#/tool/word-counter', '#tool-form', 'Mine');
      await page.locator('[name="input"]').fill('typed here');
      await other.click('.tool-heading .favorite');
      await other.click('[data-action="pin-tool"]');
      await other.click('[data-action="save-preset"]');
      const buttons = () => page.evaluate(() => ['.tool-heading .favorite', '[data-action="pin-tool"]'].map((name) => { const node = document.querySelector(name); return `${node.textContent.trim()} ${node.getAttribute('aria-pressed')}`; }));
      const presets = () => page.locator('#preset-select option').allTextContents();
      await until(async () => (await presets()).includes('Mine'), 'the preset');
      await until(async () => (await buttons()).join() === 'Saved true,Pinned true', 'the buttons');
      assert.equal(await page.locator('.tool-heading .favorite').getAttribute('aria-label'), 'Saved');
      assert.equal(await page.locator('[data-action="delete-preset"]').isDisabled(), false);
      await page.selectOption('#preset-select', 'Mine');
      await other.evaluate(() => { const all = JSON.parse(localStorage.getItem('localkit:presets')); all['word-counter'].Second = { input: 'x' }; localStorage.setItem('localkit:presets', JSON.stringify(all)); });
      await until(async () => (await presets()).includes('Second'), 'the second preset');
      assert.equal(await page.inputValue('#preset-select'), 'Mine', 'the chosen preset stays chosen');
      await page.click('.tool-heading .favorite');
      await page.click('[data-action="pin-tool"]');
      await until(async () => (await stored(other, 'favorites')).length === 0 && (await stored(other, 'preferences')).pinnedTools.length === 0, 'pressing the buttons again');
      assert.deepEqual(await buttons(), ['Favorite false', 'Pin to home false']);
    },
  },
  {
    tool: 'home',
    name: 'the theme button follows the light and dark of the system',
    async run({ open }) {
      const session = await open({ ...store({ preferences: { theme: 'system' } }), context: { colorScheme: 'light' } });
      const page = await visit(session, '#/', '.hero');
      const look = () => page.evaluate(() => [document.documentElement.dataset.theme, document.querySelector('.theme-button svg').innerHTML]);
      const light = await look();
      await page.emulateMedia({ colorScheme: 'dark' });
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      const dark = await look();
      await page.reload();
      await page.waitForSelector('.hero');
      assert.deepEqual(await look(), dark);
      assert.notEqual(dark[1], light[1]);
    },
  },
  {
    tool: 'settings',
    name: 'keys are deleted from the storage list with the keyboard without losing the place',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/settings', '[data-action="storage-info"]');
      await page.evaluate(() => { for (const key of ['one', 'two']) localStorage.setItem('localkit:' + key, '"x"'); });
      await page.focus('[data-action="storage-info"]');
      await page.keyboard.press('Enter');
      await page.waitForSelector('#storage-info [data-key]');
      const keys = await page.locator('#storage-info [data-key]').evaluateAll((all) => all.map((node) => node.dataset.key));
      assert.ok(keys.length >= 2);
      await page.keyboard.press('Tab');
      for (const next of [...keys.slice(1), undefined]) {
        await page.keyboard.press('Enter');
        await until(async () => await page.evaluate(() => document.activeElement.dataset.key) === next, `the focus is not on ${next || 'the button above'}`);
      }
      assert.equal((await focused(page)).action, 'storage-info', 'nothing is left to delete');
    },
  },
  {
    tool: 'settings',
    name: 'LK-304 a backup passphrase that does not fit is named, and its field gets the focus',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/settings', '[data-backup-pass]');
      await page.evaluate(() => localStorage.setItem('localkit:favorites', '["json-formatter"]'));
      await page.fill('[data-backup-pass]', 'geheim');
      const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="export-profile-enc"]')]);
      const chunks = [];
      for await (const chunk of await download.createReadStream()) chunks.push(chunk);
      const file = (name, buffer) => page.setInputFiles('#profile-import', { name, mimeType: 'application/json', buffer });
      const backup = Buffer.concat(chunks);
      await page.fill('[data-backup-pass]', 'falsch');
      await file('home.json', backup);
      await page.waitForFunction(() => /passphrase/.test(document.querySelector('#notice')?.textContent));
      assert.equal(await notice(page), 'Wrong passphrase for home.json. Check the backup passphrase, then import it again.');
      assert.equal(await page.evaluate(() => document.activeElement.hasAttribute('data-backup-pass')), true);
      await file('broken.json', Buffer.from('{"app":"localkit-backup","salt":"%","iv":"%","data":"%"}'));
      await page.waitForFunction(() => /broken/.test(document.querySelector('#notice').textContent));
      assert.equal(await notice(page), 'broken.json is damaged and cannot be read.');
      await page.focus('[data-backup-pass]');
      await page.keyboard.press('Control+a');
      await page.keyboard.type('geheim');
      await page.evaluate(() => localStorage.removeItem('localkit:favorites'));
      await file('home.json', backup);
      await until(async () => (await stored(page, 'favorites').catch(() => null))?.[0] === 'json-formatter', 'the backup is not restored');
    },
  },
];
