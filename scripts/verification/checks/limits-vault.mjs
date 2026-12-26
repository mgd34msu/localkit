// Tabs that still run version 1.1.0 beside Vault Studio and other tools: what is deleted there.
import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, pbkdf2Sync, randomBytes } from 'node:crypto';
import { until as untilRead } from '../browser.mjs';

export const PASSWORD = 'correct horse';
const status = '#tool-widget [role=status]';
export const says = (page, words) => page.waitForFunction(([selector, words]) => document.querySelector(selector)?.textContent.includes(words), [status, words]);
export const open = async (session, id) => {
  const page = await session.context.newPage();
  page.on('dialog', (dialog) => dialog.accept().catch(() => {}));
  await page.goto(`${session.origin}/#/tool/${id}`);
  await page.locator('#tool-widget > :not([data-studio-wait])').first().waitFor();
  return page;
};
export const unlock = async (page) => {
  await page.fill('[data-master]', PASSWORD);
  await page.click('[data-unlock]');
  await says(page, 'Vault unlocked');
};
// The vault as version 1.1.0 stored it, made by the OpenSSL of Node, because over plain HTTP the browser does not encrypt.
const keyOf = (salt, password = PASSWORD) => pbkdf2Sync(password, salt, 150000, 32, 'sha256');
export const seal = (text, password = PASSWORD) => {
  const salt = randomBytes(16), iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', keyOf(salt, password), iv);
  const data = Buffer.concat([cipher.update(text), cipher.final(), cipher.getAuthTag()]);
  return { app: 'localkit-backup', v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), data: data.toString('base64') };
};
const unseal = (payload) => {
  const [salt, iv, data] = ['salt', 'iv', 'data'].map((name) => Buffer.from(payload[name], 'base64')), cipher = createDecipheriv('aes-256-gcm', keyOf(salt), iv);
  cipher.setAuthTag(data.subarray(-16));
  return Buffer.concat([cipher.update(data.subarray(0, -16)), cipher.final()]).toString();
};
// The code of version 1.1.0 for reading and storing, without its page. It keeps what it has read until it is opened again.
export const oldTab = async (session, start = true) => {
  const page = await session.context.newPage();
  await page.exposeFunction('seal', (text, password) => seal(text, password || undefined));
  await page.exposeFunction('unseal', unseal);
  await page.goto(`${session.origin}/#/`);
  await page.evaluate(() => {
    const channel = new BroadcastChannel('localkit-state');
    window.old = {
      save(key, value) { localStorage.setItem('localkit:' + key, JSON.stringify(value)); channel.postMessage({ key, profile: 'main' }); },
      async open() {
        const { label, entries, files, keys } = JSON.parse(await window.unseal(JSON.parse(localStorage.getItem('localkit:vault-suite-blob'))));
        this.vault = { label: String(label || ''), entries, files, keys };
      },
      async persist() {
        this.save('vault-suite-blob', await window.seal(JSON.stringify(this.vault), this.password));
      },
      async remove(name) {
        for (const list of ['entries', 'files', 'keys']) this.vault[list] = this.vault[list].filter((item) => (item.title ?? item.name) !== name);
        await this.persist();
      },
      async add(title) {
        this.vault.entries.unshift({ id: Math.random().toString(36).slice(2), title, username: '', password: '', url: '', category: '', notes: '', totpSecret: '' });
        await this.persist();
      },
    };
  });
  if (start) await page.evaluate(() => window.old.open());
  return { remove: (name) => page.evaluate((name) => window.old.remove(name), name), add: (name) => page.evaluate((name) => window.old.add(name), name), page };
};
export const create = async (session) => {
  const page = await open(session, 'vault-suite');
  await page.click('[data-create-open]');
  await page.fill('[data-new-master]', PASSWORD);
  await page.fill('[data-confirm-master]', PASSWORD);
  await page.click('[data-create]');
  await says(page, 'Vault unlocked');
  return page;
};
export const add = async (page, title) => {
  await page.click('[data-add-entry]');
  const field = page.locator('[data-entry] [data-f=title]').first();
  await page.waitForFunction(() => document.querySelector('[data-entry] [data-f=title]')?.value === 'New entry');
  await field.fill(title);
  // The page says so once the name is stored as well.
  await page.locator(status).first().evaluate((node) => { node.textContent = ''; });
  await field.press('Tab');
  await page.waitForFunction((title) => document.querySelector('[data-entry] [data-f=title]')?.value === title, title);
};
const titles = (page) => page.locator('[data-entry] [data-f=title]').evaluateAll((nodes) => nodes.map((node) => node.value).sort());
const asked = (page) => page.locator('[data-doubts] .earlier-row strong').allTextContents();
export const until = async (page, wanted, doubts) => {
  await page.waitForFunction(([wanted, doubts]) => {
    const shown = [...document.querySelectorAll('[data-entry] [data-f=title]')].map((node) => node.value).sort(), rows = [...document.querySelectorAll('[data-doubts] .earlier-row strong')].map((node) => node.textContent);
    return JSON.stringify([shown, rows]) === JSON.stringify([wanted, doubts]);
  }, [[...wanted].sort(), doubts], { timeout: 15000 }).catch(async () => assert.deepEqual([await titles(page), await asked(page)], [[...wanted].sort(), doubts]));
};
// Whether everything that the page shows is stored.
export const settled = (page) => untilRead(() => page.evaluate(() => new Promise((done) => {
  const text = localStorage.getItem('localkit:vault-suite-blob');
  setTimeout(() => done(text === localStorage.getItem('localkit:vault-suite-blob')), 700);
})), Boolean, 'the vault stays as it is stored');
// So long that a page that closes or locks makes no note about its last changes, which would bring them back too. Where another
// window has covered this one meanwhile, there is a note from that moment. It goes at the next unlocking.
export const rested = (page) => page.waitForFunction(() => Object.keys(localStorage).every((key) => !key.startsWith('localkit-left:') || JSON.parse(localStorage.getItem(key)).time < Date.now() - 6000));
export const vaultCheck = (name, run, options) => [false, true].map((plainHttp) => ({ tool: 'vault-suite', name: `${name}, ${plainHttp ? 'plain HTTP' : 'localhost'}`, async run({ open: start }) { await run(await start({ plainHttp, ...options })); } }));
// Runs in the page: keeps the reports of other tabs in `reports` while `isHeld`. release(type) hands over the next one of this
// type, 'storage' or 'message', and says whether there was one. The page can also read a stored text late: it gets the texts in
// `before` until it has stored something there itself.
const holdReports = () => {
  const reports = window.reports = [], { getItem, setItem } = Storage.prototype;
  Storage.prototype.getItem = function (name) { return reports.before?.[name] ?? getItem.call(this, name); };
  Storage.prototype.setItem = function (name, value) { if (reports.before) delete reports.before[name]; return setItem.call(this, name, value); };
  let isReleasing = false;
  const hold = (event) => {
    if (!reports.isHeld || isReleasing) return;
    event.stopImmediatePropagation();
    reports.push(event);
  };
  addEventListener('storage', hold, true);
  window.BroadcastChannel = class extends BroadcastChannel { constructor(name) { super(name); this.addEventListener('message', hold); } };
  reports.release = (type) => {
    const index = reports.findIndex((event) => event.type === type);
    if (index < 0) return false;
    const [event] = reports.splice(index, 1);
    isReleasing = true;
    if (type === 'storage') dispatchEvent(new StorageEvent('storage', { key: event.key, oldValue: event.oldValue, newValue: event.newValue }));
    else event.target.dispatchEvent(new MessageEvent('message', { data: event.data }));
    isReleasing = false;
    return true;
  };
};

export const checks = [
  ...vaultCheck('the last entry deleted in a tab of 1.1.0 stays with a question that names it, and "Keep" counts everywhere', async (session) => {
    const page = await create(session);
    await add(page, 'Bank');
    await settled(page);
    const old = await oldTab(session), other = await open(session, 'vault-suite');
    await unlock(other);
    await add(page, 'Only here');
    await settled(page);
    await old.remove('Bank');
    for (const tab of [page, other]) await until(tab, ['Bank', 'Only here'], ['Bank']);
    assert.match(await page.locator(status).first().textContent(), /delete or keep: Bank\.$/);
    // The question is stored.
    await settled(page);
    await other.reload();
    await unlock(other);
    await until(other, ['Bank', 'Only here'], ['Bank']);
    await page.click('[data-doubt-keep]');
    await until(other, ['Bank', 'Only here'], []);
    // Also when the old tab goes on, and after a reload.
    await old.add('Later');
    for (const tab of [page, other]) await until(tab, ['Bank', 'Later', 'Only here'], []);
    await settled(page);
    await page.reload();
    await unlock(page);
    await old.add('Last');
    for (const tab of [page, other]) await until(tab, ['Bank', 'Last', 'Later', 'Only here'], []);
  }),
  // The browser reports to a page what other tabs have stored. The page can read a stored text before its report comes.
  ...vaultCheck('"Keep" also counts when the browser reports late what a tab of 1.1.0 has stored', async (session) => {
    const page = await create(session);
    await add(page, 'Bank');
    await settled(page);
    const old = await oldTab(session), other = await open(session, 'vault-suite');
    await unlock(other);
    await add(page, 'Only here');
    await settled(page);
    await page.evaluate(() => { window.reports.isHeld = true; });
    await old.remove('Bank');
    await until(other, ['Bank', 'Only here'], ['Bank']);
    await settled(other);
    const release = (type) => page.evaluate((type) => window.reports.release(type), type);
    // The one of the old tab. The page finds the vault that the other tab has made of it.
    await release('storage');
    await until(page, ['Bank', 'Only here'], ['Bank']);
    while (await release('message') || await release('storage'));
    await page.evaluate(() => { window.reports.isHeld = false; });
    await page.click('[data-doubt-keep]');
    await says(page, 'Kept Bank.');
    for (const tab of [page, other]) await until(tab, ['Bank', 'Only here'], []);
    await page.reload();
    await unlock(page);
    await until(page, ['Bank', 'Only here'], []);
  }, { init: `(${holdReports})()` }),
  ...vaultCheck('what a tab of 1.1.0 has deleted right before this page stores its own, and is reported only after that, is asked about', async (session) => {
    const page = await create(session);
    await add(page, 'Bank');
    await settled(page);
    const old = await oldTab(session);
    await page.evaluate((name) => { window.reports.isHeld = true; window.reports.before = { [name]: localStorage.getItem(name) }; }, 'localkit:vault-suite-blob');
    await old.remove('Bank');
    await add(page, 'Later');
    await page.evaluate(() => { while (window.reports.release('storage') || window.reports.release('message')); window.reports.isHeld = false; });
    await until(page, ['Bank', 'Later'], ['Bank']);
  }, { init: `(${holdReports})()` }),
  ...vaultCheck('"Delete" for what a tab of 1.1.0 has emptied counts in every tab, and Undo takes it back', async (session) => {
    const page = await create(session);
    await add(page, 'Bank');
    await add(page, 'Mail');
    await page.setInputFiles('[data-add-file]', { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') });
    await says(page, 'Stored note.txt');
    await page.click('[data-gen-key]');
    await says(page, 'Generated Ed25519 key');
    await settled(page);
    const old = await oldTab(session), other = await open(session, 'vault-suite');
    await unlock(other);
    for (const name of ['Mail', 'Bank', 'note.txt']) await old.remove(name);
    // While something is left, it says what the old tab has read, so nobody is asked.
    for (const tab of [page, other]) { await tab.waitForFunction(() => /· 0 files ·/.test(document.querySelector('[data-vault-summary]').textContent)); await until(tab, [], []); }
    await old.remove('Signing key');
    for (const tab of [page, other]) await until(tab, [], ['Signing key']);
    assert.equal(await page.locator('[data-key-row]').count(), 1);
    await settled(page);
    await page.setViewportSize({ width: 390, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the question fits on a phone');
    await page.locator('[data-doubt-del]').focus();
    await page.keyboard.press('Enter');
    for (const tab of [page, other]) await tab.waitForFunction(() => !document.querySelector('[data-key-row]') && !document.querySelector('[data-doubts] button'));
    assert.ok(await page.evaluate(() => document.activeElement.matches('[data-entry-search]')), 'the focus stays in the Studio');
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.click('[data-menu="Edit"]');
    await page.click('[data-menu-action="undo"]:visible');
    for (const tab of [page, other]) await until(tab, [], ['Signing key']);
  }),
  ...vaultCheck('a tab of 1.1.0 that puts another entry in the place of the only one does not bring that back', async (session) => {
    const page = await create(session);
    await add(page, 'Bank');
    await settled(page);
    const old = await oldTab(session);
    await old.add('New bank');
    await until(page, ['Bank', 'New bank'], []);
    await old.remove('Bank');
    await until(page, ['New bank'], []);
    await settled(page);
    await until(page, ['New bank'], []);
  }),
  ...vaultCheck('what a tab of 1.1.0 stores while the vault is locked here is joined at the next unlocking, also after a reload', async (session) => {
    const page = await create(session);
    await add(page, 'Bank');
    await settled(page);
    const old = await oldTab(session);
    await add(page, 'Only here');
    await rested(page);
    await settled(page);
    await page.click('[data-lock-top]');
    await page.locator('[data-master]').waitFor();
    await page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('localkit-left:')) localStorage.removeItem(key); });
    await old.remove('Bank');
    // The second reload comes right after the old tab has stored, so that the page may not have heard of it.
    await page.reload();
    await page.locator('[data-master]').waitFor();
    await old.add('Later');
    await old.remove('Later');
    await page.reload();
    await page.locator('[data-master]').waitFor();
    await unlock(page);
    // Whether "Later" is named depends on what the page has heard of.
    await page.waitForFunction(() => document.querySelectorAll('[data-doubts] .earlier-row strong').length);
    assert.ok((await asked(page)).includes('Bank'));
    assert.deepEqual((await titles(page)).filter((title) => title !== 'Later'), ['Bank', 'Only here']);
    await page.locator('[data-doubts] .earlier-row', { hasText: 'Bank' }).locator('[data-doubt-del]').click();
    await page.waitForFunction(() => ![...document.querySelectorAll('[data-entry] [data-f=title]')].some((node) => node.value === 'Bank'));
    assert.ok((await titles(page)).includes('Only here'));
  }),
  ...vaultCheck('an entry that was deleted here and that a tab of 1.1.0 stores again after a reload comes with a question', async (session) => {
    const page = await create(session);
    await add(page, 'Bank');
    await add(page, 'Mail');
    await settled(page);
    const old = await oldTab(session);
    await page.locator('[data-entry]', { has: page.locator('[data-f=title]') }).first().locator('[data-del-entry]').click();
    await until(page, ['Bank'], []);
    await settled(page);
    await page.reload();
    await unlock(page);
    await old.add('Later');
    await until(page, ['Bank', 'Later', 'Mail'], ['Mail']);
    await page.click('[data-doubt-del]');
    await until(page, ['Bank', 'Later'], []);
    await old.add('Last');
    await until(page, ['Bank', 'Last', 'Later'], []);
  }),
  ...[['snippets', 'snippets', async (page, name) => { await page.fill('[data-name]', name); await page.fill('[data-body]', name); await page.click('[data-add]'); }, (page) => page.click('[data-del="0"]'), []],
    ['kanban-board', 'kanban', async (page, name) => { await page.fill('[data-card]', name); await page.click('[data-start]'); }, (page) => page.locator('.kanban-card button', { hasText: '×' }).first().click(), { todo: [], doing: [], done: [] }]].map(([tool, key, make, remove, empty]) => ({
    tool,
    name: 'what a tab of 1.1.0 deletes right after it was added here stays deleted',
    async run({ open: start }) {
      const session = await start({ plainHttp: true }), page = await open(session, tool), old = await oldTab(session, false);
      if (tool === 'snippets') await make(page, 'first');
      await remove(page);
      await make(page, 'second');
      await old.page.evaluate(([key, empty]) => window.old.save(key, empty), [key, empty]);
      // Within this time a tab brings back what another one has overwritten in the same moment.
      await page.waitForTimeout(1500);
      assert.deepEqual(await page.evaluate((key) => JSON.parse(localStorage.getItem('localkit:' + key)), key), empty);
    },
  })),
];
