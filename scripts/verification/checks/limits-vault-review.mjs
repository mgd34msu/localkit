// Tabs that still run version 1.1.0 store all of what they have once read. What this version has stored since then stays or
// is asked about: lists, notes and texts, Studio projects, and vaults that nobody had open.
import assert from 'node:assert/strict';
import { add, create, oldTab, open, PASSWORD, seal, settled, unlock, until, vaultCheck } from './limits-vault.mjs';

const asked = (page) => page.locator('[data-older] .older-row strong').allTextContents();
const asks = (page, names) => page.waitForFunction((names) => JSON.stringify([...document.querySelectorAll('[data-older] .older-row strong')].map((node) => node.textContent)) === JSON.stringify(names), names, { timeout: 15000 }).catch(async () => assert.deepEqual(await asked(page), names));
const stored = (page, key) => page.evaluate((key) => JSON.parse(localStorage.getItem('localkit:' + key)), key);
const holds = (page, key, value) => page.waitForFunction(([key, text]) => localStorage.getItem('localkit:' + key) === text, [key, JSON.stringify(value)], { timeout: 10000 }).catch(async () => assert.deepEqual(await stored(page, key), value));
const press = (page, choice) => page.locator(`[data-older-do=${choice}]`).first().press('Enter');
const both = (check) => [false, true].map((plainHttp) => ({ ...check, name: `${check.name}, ${plainHttp ? 'plain HTTP' : 'localhost'}`, async run({ open: start }) { await check.run(await start({ plainHttp })); } }));
const at = '2031-01-01T10:00:00.000Z';
const lists = [
  { tool: 'kanban-board', key: 'kanban', make: (...cards) => ({ todo: cards, doing: [], done: [] }), async add(page, name) { await page.fill('[data-card]', name); await page.click('[data-start]'); }, remove: (page, name) => page.locator('.kanban-card', { hasText: name }).locator('[data-delete]').click() },
  { tool: 'countdown-board', key: 'countdowns', make: (...names) => names.map((name) => ({ name, at })), async add(page, name) { await page.fill('[data-name]', name); await page.evaluate((at) => { const field = document.querySelector('[data-when]'), date = new Date(at); field.value = new Date(date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }, at); await page.click('[data-start]'); }, remove: (page, name) => page.locator('[data-list] .widget-controls', { hasText: name }).locator('button').click() },
  { tool: 'subscriptions-tracker', key: 'widget:subscriptions', make: (...names) => names.map((name) => ({ name, cost: 5, periodsPerYear: 12, label: 'month' })), async add(page, name) { await page.fill('#tool-widget [data-name]', name); await page.fill('[data-cost]', '5'); await page.click('[data-add]'); }, remove: (page, name) => page.locator('.subs-list li', { hasText: name }).locator('button').click() },
];

export const checks = [
  ...lists.map(({ tool, key, make, add, remove }) => ({
    tool,
    name: 'what a tab of 1.1.0 has dropped or brought back is asked about, in every tab and after a reload',
    async run({ open: start }) {
      const session = await start({ plainHttp: true, viewport: { width: 390, height: 800 } }), page = await open(session, tool), old = await oldTab(session, false);
      const save = (value) => old.page.evaluate(([key, value]) => window.old.save(key, value), [key, value]);
      await page.evaluate(([key, value]) => localStorage.setItem('localkit:' + key, JSON.stringify(value)), [key, make('Apple')]);
      await page.reload();
      await add(page, 'Berry');
      await holds(page, key, make('Apple', 'Berry'));
      await save(make('Apple', 'Old'));
      await asks(page, ['Berry']);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the question fits on a phone');
      await page.reload();
      await asks(page, ['Berry']);
      const other = await open(session, tool);
      await asks(other, ['Berry']);
      await press(page, 'add');
      for (const tab of [page, other]) await asks(tab, []);
      await holds(page, key, make('Apple', 'Old', 'Berry'));
      // Deleted here, stored again there.
      await remove(page, 'Apple');
      await holds(page, key, make('Old', 'Berry'));
      await save(make('Apple', 'Old', 'Later'));
      for (const tab of [page, other]) await asks(tab, ['Berry', 'Apple']);
      await press(page, 'drop');
      for (const tab of [page, other]) await asks(tab, ['Apple']);
      await press(other, 'delete');
      for (const tab of [page, other]) await asks(tab, []);
      await holds(page, key, make('Old', 'Later'));
      // Nobody has the tool open.
      await add(page, 'Cherry');
      await holds(page, key, make('Old', 'Later', 'Cherry'));
      await other.close();
      await page.goto('about:blank');
      await save(make('Old', 'Last'));
      await asks(await open(session, tool), ['Later', 'Cherry']);
    },
  })),
  {
    tool: 'scratchpad',
    name: 'lines that a tab of 1.1.0 did not know can be brought back',
    async run({ open: start }) {
      const session = await start({ plainHttp: true }), page = await open(session, 'scratchpad'), old = await oldTab(session, false), area = page.locator('#tool-widget textarea');
      await area.fill('one\nimportant line');
      await holds(page, 'scratchpad', 'one\nimportant line');
      await old.page.evaluate(() => window.old.save('scratchpad', 'one more'));
      await asks(page, ['important line']);
      await press(page, 'add');
      await page.waitForFunction(() => document.querySelector('#tool-widget textarea').value === 'one more\nimportant line');
      await asks(page, []);
      // A tab that has read this text only adds to it.
      await old.page.evaluate(() => window.old.save('scratchpad', 'one more\nimportant line\nnew'));
      await page.waitForFunction(() => document.querySelector('#tool-widget textarea').value.endsWith('new'));
      await page.waitForTimeout(600);
      assert.deepEqual(await asked(page), []);
      // Erased for good: nothing of the text stays.
      await page.evaluate(() => localStorage.removeItem('localkit:scratchpad'));
      await page.goto('about:blank');
      await old.page.reload();
      await old.page.waitForFunction(() => !Object.keys(localStorage).some((key) => key.startsWith('localkit-last:')));
    },
  },
  ...both({
    tool: 'secure-notes',
    name: 'notes that a tab of 1.1.0 has dropped are asked about, and stand nowhere unencrypted',
    async run(session) {
      const page = await open(session, 'secure-notes'), old = await oldTab(session, false);
      const enter = async (tab) => { await tab.fill('[data-pass]', PASSWORD); await tab.click('[data-create], [data-unlock]'); await tab.locator('[data-add]').waitFor(); };
      const write = async (title) => { await page.fill('[data-title]', title); await page.fill('[data-body]', `${title} secret`); await page.click('[data-add]'); await page.locator('.snippet-row', { hasText: title }).waitFor(); };
      const save = (...titles) => old.page.evaluate(([sealed]) => window.old.save('vault', sealed), [seal(JSON.stringify(titles.map((title) => ({ title, body: `${title} secret` }))))]);
      const titles = async (tab, names) => { await tab.waitForFunction((names) => JSON.stringify([...document.querySelectorAll('.snippet-row strong')].map((node) => node.textContent)) === JSON.stringify(names), names, { timeout: 15000 }); };
      await enter(page);
      await write('Apple');
      await write('Berry');
      const other = await open(session, 'secure-notes');
      await enter(other);
      await save('Apple', 'Old');
      for (const tab of [page, other]) await asks(tab, ['Berry']);
      assert.ok(!(await page.evaluate(() => JSON.stringify({ ...localStorage }))).includes('Berry'));
      await page.reload();
      await enter(page);
      await asks(page, ['Berry']);
      await press(page, 'add');
      for (const tab of [page, other]) { await titles(tab, ['Apple', 'Old', 'Berry']); await asks(tab, []); }
      await page.locator('.snippet-row', { hasText: 'Apple' }).locator('[data-del]').click();
      await titles(page, ['Old', 'Berry']);
      await save('Apple', 'Old', 'Berry');
      for (const tab of [page, other]) await asks(tab, ['Apple']);
      await press(page, 'delete');
      for (const tab of [page, other]) { await titles(tab, ['Old', 'Berry']); await asks(tab, []); }
    },
  }),
  ...['open', 'closed'].map((state) => ({
    tool: 'text-suite',
    name: `a project stays when a tab of 1.1.0 stores its own in its place, ${state} meanwhile`,
    async run({ open: start }) {
      const session = await start({ plainHttp: state === 'open' }), page = await open(session, 'text-suite'), old = await oldTab(session, false);
      const area = (tab) => tab.locator('#tool-widget textarea').first();
      await area(page).fill('Work of the new tab');
      await page.waitForFunction(() => localStorage.getItem('localkit:autosave-text')?.includes('Work of the new tab'));
      // The copy of the description in the database, which has several records. With `records` it is put back.
      const leaving = (tab, records) => tab.evaluate((records) => new Promise((done) => {
        const request = indexedDB.open('localkit-files');
        request.onsuccess = () => {
          const start = 'main:autosave:text-leaving', range = IDBKeyRange.bound(start, start + '\uffff');
          const transaction = request.result.transaction('files', 'readwrite'), store = transaction.objectStore('files'), keys = store.getAllKeys(range), values = store.getAll(range);
          for (const [key, value] of records || []) store.put(value, key);
          transaction.oncomplete = () => { request.result.close(); done(keys.result.length ? keys.result.map((key, index) => [key, values.result[index]]) : null); };
        };
      }), records);
      if (state === 'closed') {
        // The copy of the description is there.
        for (let tries = 0; !await leaving(page) && tries < 50; tries++) await page.waitForTimeout(100);
        await page.close();
      }
      let copy = null;
      for (let tries = 0; state === 'open' && !copy && tries < 50; tries++) { copy = await leaving(old.page); await page.waitForTimeout(100); }
      await old.page.evaluate(() => window.old.save('autosave-text', { text: 'Work of the old tab', name: 'document', wrap: true }));
      if (state === 'open') {
        // Without another edit, the tab stores its project under another name.
        await page.waitForFunction(() => localStorage.getItem('localkit:autosave-text2')?.includes('Work of the new tab'));
        await page.close();
        // As when the tab was closed before it had deleted the copy of the former name. The project must not be there twice.
        await leaving(old.page, copy);
      }
      // The one that was stored last opens, and the other one is an earlier project.
      const next = await open(session, 'text-suite'), order = ['Work of the new tab', 'Work of the old tab'];
      if (state === 'closed') order.reverse();
      const shows = (text) => next.waitForFunction((text) => document.querySelector('#tool-widget textarea').value === text, text);
      await shows(order[0]);
      assert.deepEqual(await next.locator('.earlier-projects button', { hasText: 'Open' }).allTextContents(), [`Open ${order[1]}`]);
      await next.locator('.earlier-projects button', { hasText: 'Open' }).click();
      await shows(order[1]);
    },
  })),
  {
    tool: 'text-suite',
    name: 'the last state that a closing page has left in localStorage stays when a tab of 1.1.0 stores in its place',
    async run({ open: start }) {
      const session = await start({ plainHttp: true }), old = await oldTab(session, false);
      await old.page.evaluate(() => {
        const savedAt = Date.now() - 1000, state = { savedAt, projectTitle: 'Left', text: 'Left by a closing page', name: 'document', wrap: true };
        localStorage.setItem('localkit-leaving:main:text', JSON.stringify({ savedAt, title: 'Left', text: JSON.stringify(state), by: 'closed', files: [] }) + '\n');
        window.old.save('autosave-text', { text: 'Work of the old tab', name: 'document', wrap: true });
      });
      const page = await open(session, 'text-suite'), shows = (text) => page.waitForFunction((text) => document.querySelector('#tool-widget textarea').value === text, text);
      await shows('Work of the old tab');
      assert.deepEqual(await page.locator('.earlier-projects button', { hasText: 'Open' }).allTextContents(), ['Open Left']);
      assert.equal(await page.evaluate(() => localStorage.getItem('localkit-leaving:main:text')), null);
      await page.locator('.earlier-projects button', { hasText: 'Open' }).click();
      await shows('Left by a closing page');
    },
  },
  ...vaultCheck('an entry stays when a tab of 1.1.0 stores while no vault page is open', async (session) => {
    const page = await create(session);
    await add(page, 'Bank');
    await settled(page);
    const old = await oldTab(session);
    await add(page, 'Only here');
    // So long that no note about the last changes is left, which would bring them back too.
    await page.waitForFunction(() => !Object.keys(localStorage).some((key) => key.startsWith('localkit-left:')));
    await settled(page);
    await page.close();
    await old.page.evaluate(() => { for (const key of Object.keys(localStorage)) if (key.startsWith('localkit-left:')) localStorage.removeItem(key); });
    await old.remove('Bank');
    const next = await open(session, 'vault-suite');
    await unlock(next);
    await until(next, ['Bank', 'Only here'], ['Bank']);
  }),
  ...vaultCheck('a vault that a tab of 1.1.0 replaces with another master password is among the earlier vaults', async (session) => {
    const page = await create(session);
    await add(page, 'Bank');
    await settled(page);
    const old = await oldTab(session);
    await add(page, 'Only here');
    await settled(page);
    await old.page.evaluate(async () => { window.old.password = 'other password'; await window.old.persist(); });
    await page.locator('[data-master]:visible').waitFor();
    await page.fill('[data-master]', 'other password');
    await page.click('[data-unlock]');
    await page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.includes('“Earlier vaults”'));
    await until(page, ['Bank'], []);
    await page.click('[data-lock-top]');
    await page.click('[data-earlier-use]');
    await unlock(page);
    await until(page, ['Bank', 'Only here'], []);
  }),
];
