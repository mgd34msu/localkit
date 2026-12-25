import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pasted } from '../browser.mjs';

const PASSWORD = 'correct horse';
const TOTP = 'JBSWY3DPEHPK3PXP';
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const textFile = (name, text, mimeType = 'text/plain') => ({ name, mimeType, buffer: Buffer.from(text) });
const statusText = (page) => page.locator('#tool-widget [role=status]').first().textContent();
const says = (page, pattern) =>
  page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent || ''), pattern.source)
    .catch(async () => assert.match(await statusText(page), pattern));
const blob = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:vault-suite-blob')));
const setBlob = (page, value) => page.evaluate((text) => localStorage.setItem('localkit:vault-suite-blob', text), JSON.stringify(value));
const field = (page, name, index = 0) => page.locator(`[data-entry] [data-f=${name}]`).nth(index);
const values = (page, name) => page.locator(`[data-entry] [data-f=${name}]`).evaluateAll((nodes) => nodes.map((node) => node.value));
const eventually = async (read, expected) => {
  let value;
  for (let i = 0; i < 100; i++) {
    value = await read();
    if (JSON.stringify(value) === JSON.stringify(expected)) return;
    await wait(100);
  }
  assert.deepEqual(value, expected);
};
const menu = async (page, name, action) => {
  await page.click(`[data-menu="${name}"]`);
  await page.click(`[data-menu-action="${action}"]:visible`);
};
const create = async (page, password = PASSWORD) => {
  await page.click('[data-create-open]');
  await page.fill('[data-new-master]', password);
  await page.fill('[data-confirm-master]', password);
  await page.click('[data-create]');
  await says(page, /Vault unlocked/);
};
const unlock = async (page, password = PASSWORD) => {
  await page.fill('[data-master]', password);
  await page.click('[data-unlock]');
  await says(page, /Vault unlocked/);
};
const unlockAgain = async (page, password = PASSWORD) => {
  await page.reload();
  await page.waitForSelector('[data-master]');
  await unlock(page, password);
};
const secondTab = async (session, password = PASSWORD) => {
  const page = await session.context.newPage();
  await page.goto(`${session.origin}/#/tool/vault-suite`);
  await page.waitForSelector('[data-master]');
  await unlock(page, password);
  return page;
};
const add = async (page, texts = {}) => {
  const count = await page.locator('[data-entry]').count();
  await page.click('[data-add-entry]');
  await page.waitForFunction((before) => document.querySelectorAll('[data-entry]').length > before, count);
  for (const [name, text] of Object.entries(texts)) {
    await field(page, name).fill(text);
    await field(page, name).blur();
  }
  // Version 1.1.0 stores a moment after the field is left.
  await wait(500);
};
const backupOf = async (page) => {
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-export-backup]')]);
  return readFileSync(await download.path());
};
const chooseBackup = (page, content, name = 'vault.json') => page.setInputFiles('[data-import-backup]', textFile(name, content, 'application/json'));
// Uses all of localStorage except `free` characters.
const fillStorage = (page, free = 0) =>
  page.evaluate((room) => {
    localStorage.setItem('reserve', 'x'.repeat(room));
    for (let size = 1 << 20, index = 0; size >= 1; ) {
      try { localStorage.setItem('filler' + index++, 'x'.repeat(size)); } catch { size >>= 1; }
    }
    localStorage.removeItem('reserve');
  }, free);
const freeStorage = (page) => page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('filler')).forEach((key) => localStorage.removeItem(key)));
const makeKey = async (page, name) => {
  await page.fill('[data-key-name]', name);
  await page.click('[data-gen-key]');
  await says(page, new RegExp('key: ' + name));
};
const signText = async (page, message) => {
  await page.fill('[data-sign-message]', '');
  await page.evaluate(() => { document.querySelector('[data-sign-out]').value = ''; });
  await page.fill('[data-sign-message]', message);
  await page.click('[data-sign]');
  await page.waitForFunction(() => document.querySelector('[data-sign-out]').value);
  return page.inputValue('[data-sign-out]');
};
const verifyText = async (page, message, signature) => {
  await page.fill('[data-verify-message]', message);
  await page.fill('[data-verify-sig]', signature);
  await page.evaluate(() => { document.querySelector('[data-verify-out]').textContent = ''; });
  await page.click('[data-verify]');
  await page.waitForFunction(() => document.querySelector('[data-verify-out]').textContent);
  return page.textContent('[data-verify-out]');
};
const check = (name, run, options = {}) => ({
  tool: 'vault-suite',
  name,
  ...options,
  async run(context) {
    const session = await context.open(options.session);
    await run(await session.openTool('vault-suite'), session, context);
  },
});

export const checks = [
  check('a shown password of 20 characters is seen whole at every width of the window from 390 pixels on', async (page) => {
    await create(page);
    await add(page, { password: 'WmM3$Kd9!mQz7@Lp2#Wx' });
    await page.locator('.vault-entry [data-show]').first().click();
    for (const width of [390, 601, 768, 901, 1024, 1280, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await wait(200);
      const [seen, needed] = await field(page, 'password').evaluate((node) => [node.clientWidth, node.scrollWidth]);
      assert.ok(needed <= seen, `${needed} pixels of text in a field of ${seen} at ${width}`);
    }
  }),
  check('LK-088 a memorable phrase has six words and its strength comes from the number of choices', async (page) => {
    await create(page);
    await page.locator('[data-gen-memorable]').evaluate((node) => node.click());
    const phrases = new Set();
    for (let i = 0; i < 5; i++) {
      await page.click('[data-gen-run]');
      const phrase = await page.inputValue('[data-gen-out]');
      assert.match(phrase, /^[a-z]+(-[A-Z][a-z]+){5}-\d\d$/);
      phrases.add(phrase);
      // 2048 words to the power of 6, times 90 numbers
      assert.equal(await page.textContent('[data-gen-strength]'), '72 bits · Strong');
    }
    assert.equal(phrases.size, 5);
    await add(page);
    await page.click('[data-gen-fill]');
    await says(page, /set from the generator/);
    assert.ok(phrases.has(await field(page, 'password').inputValue()));
    // The entry shows the same strength, also after unlocking again. A phrase of version 1.1.0 is shown as weak.
    await eventually(() => page.locator('[data-strength]').first().textContent(), '72 bits · Strong');
    await add(page, { password: 'fable-Velvet-Umber-Harbor-48' });
    await unlockAgain(page);
    await eventually(() => page.locator('[data-strength]').allTextContents(), ['25 bits · Very weak', '72 bits · Strong']);
    await field(page, 'password', 1).fill('a'.repeat(32));
    await page.waitForFunction(() => /Very weak/.test(document.querySelectorAll('[data-strength]')[1].textContent));
  }),
  check('LK-421 the generator limits the length to 4 to 128, and short passwords do not stop the page', async (page) => {
    await create(page);
    const lengths = {};
    for (const [typed, length] of [['1', 4], ['0', 4], ['4', 4], ['500', 128], ['', 20], ['12', 12]]) {
      await page.fill('[data-gen-length]', typed);
      // Version 1.1.0 repeats the same random numbers forever when none of them fits.
      const clicks = page.evaluate(() => { for (let i = 0; i < 300; i++) document.querySelector('[data-gen-run]').click(); return document.querySelector('[data-gen-out]').value.length; });
      lengths[typed] = await Promise.race([clicks, wait(8000).then(() => 'the page does not answer')]);
      assert.equal(lengths[typed], length, `length ${typed || 'empty'}`);
      assert.equal(await page.inputValue('[data-gen-length]'), String(length));
    }
    assert.equal(await page.textContent('[data-gen-strength]'), '77 bits · Strong');
  }),
  ...[false, true].map((plainHttp) =>
    check(`LK-089 two tabs keep each other's entries, ${plainHttp ? 'plain HTTP' : 'localhost'}`, async (one, session) => {
      await create(one);
      await add(one, { title: 'First' });
      const two = await secondTab(session);
      await add(two, { title: 'Tab 2' });
      await add(one, { title: 'Tab 1' });
      await eventually(async () => (await values(one, 'title')).sort(), ['First', 'Tab 1', 'Tab 2']);
      await eventually(async () => (await values(two, 'title')).sort(), ['First', 'Tab 1', 'Tab 2']);
      // Both at the same moment
      const press = (page, title) => page.evaluate((text) => {
        document.querySelector('[data-add-entry]').click();
        const input = document.querySelector('[data-f=title]');
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, title);
      const all = ['First', 'Tab 1', 'Tab 2'];
      for (let round = 1; round <= 6; round++) {
        await Promise.all([press(one, `One ${round}`), press(two, `Two ${round}`)]);
        all.push(`One ${round}`, `Two ${round}`);
      }
      all.sort();
      await eventually(async () => (await values(one, 'title')).sort(), all);
      await unlockAgain(two);
      assert.deepEqual((await values(two, 'title')).sort(), all);
    }, { session: { plainHttp }, timeout: 90000 })),
  check('LK-089 typing goes on while another tab changes and deletes entries, and undo leaves the other tab\'s work alone', async (one, session) => {
    await create(one);
    await add(one, { title: 'Bank', username: 'ada' });
    await add(one, { title: 'Mail' });
    const two = await secondTab(session);
    await field(one, 'notes', 1).click();
    await one.keyboard.type('code 12');
    await field(two, 'url', 1).fill('https://bank.example');
    await field(two, 'url', 1).blur();
    await add(two, { title: 'Shop' });
    await eventually(() => values(one, 'title'), ['Shop', 'Mail', 'Bank']);
    // The cursor is where it was.
    await one.keyboard.type('34');
    assert.deepEqual([await values(one, 'notes'), await values(one, 'url')], [['', '', 'code 1234'], ['', '', 'https://bank.example']]);
    await one.keyboard.press('Tab');
    await eventually(() => values(two, 'notes'), ['', '', 'code 1234']);
    await menu(one, 'Edit', 'undo');
    await says(one, /^Undone/);
    await menu(one, 'Edit', 'undo');
    await says(one, /^Undone/);
    await menu(two, 'Edit', 'del-entry');
    await eventually(() => values(two, 'title'), ['Mail', 'Bank']);
    await eventually(() => values(one, 'title'), ['Mail', 'Bank']);
    await unlockAgain(one);
    assert.deepEqual([await values(one, 'title'), await values(one, 'notes'), await values(one, 'url')], [['Mail', 'Bank'], ['', ''], ['', 'https://bank.example']]);
  }, { timeout: 60000 }),
  check('LK-089 three tabs that change the vault at random moments lose nothing', async (one, session) => {
    await create(one);
    await add(one, { title: 'shared' });
    const pages = [one, await secondTab(session), await secondTab(session)], own = ['username', 'url', 'category'];
    await Promise.all(pages.map((page, tab) => page.evaluate(async ([name, number]) => {
      const type = (input, text, left) => {
        input.value = text;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (left) input.dispatchEvent(new Event('change', { bubbles: true }));
      };
      for (let step = 0; step < 20; step++) {
        if (step % 5 === 0) {
          document.querySelector('[data-add-entry]').click();
          type(document.querySelector('[data-f=title]'), `tab ${number} entry ${step}`, true);
        }
        const shared = [...document.querySelectorAll('[data-entry]')].find((card) => card.querySelector('[data-f=title]').value === 'shared');
        type(shared.querySelector(`[data-f=${name}]`), `step ${step}`, step % 3 > 0);
        await new Promise((resolve) => setTimeout(resolve, Math.random() * 120));
      }
    }, [own[tab], tab])));
    const state = (page) => page.locator('[data-entry]').evaluateAll((cards) => cards
      .map((card) => ['title', 'username', 'url', 'category', 'notes'].map((name) => card.querySelector(`[data-f=${name}]`).value).join('|')).sort());
    const expected = ['shared|step 19|step 19|step 19|'];
    for (let tab = 0; tab < 3; tab++) for (let step = 0; step < 20; step += 5) expected.push(`tab ${tab} entry ${step}||||`);
    expected.sort();
    for (const page of pages) await eventually(() => state(page), expected);
    await unlockAgain(one);
    assert.deepEqual(await state(one), expected);
  }, { timeout: 90000 }),
  check('LK-089 a backup imported in another tab takes the place of the open vault, also with the same master password', async (one, session) => {
    await create(one);
    await add(one, { title: 'In the backup' });
    const backup = await backupOf(one);
    await add(one, { title: 'Later' });
    const two = await secondTab(session);
    await chooseBackup(two, backup);
    await two.waitForSelector('[data-import-master]:visible').catch(() => assert.fail('the import does not ask for the password'));
    await two.fill('[data-import-master]', PASSWORD);
    await two.click('[data-import-go]');
    await says(two, /Backup imported/);
    await eventually(() => values(one, 'title'), ['In the backup']);
    await field(one, 'url').fill('https://after.example');
    await field(one, 'url').blur();
    await eventually(() => values(two, 'url'), ['https://after.example']);
    await unlockAgain(two);
    assert.deepEqual(await values(two, 'title'), ['In the backup']);
  }, { timeout: 60000 }),
  check('LK-089 a new master password or an erased vault in another tab locks this tab, and unsaved text stays', async (one, session) => {
    await create(one);
    await add(one, { title: 'Bank' });
    const two = await secondTab(session);
    await menu(two, 'Vault', 'change-pw');
    await two.fill('[data-change-new]', 'another password');
    await two.fill('[data-change-confirm]', 'another password');
    await two.click('[data-change-go]');
    await says(two, /^Master password changed/);
    await says(one, /master password/);
    assert.equal(await one.locator('[data-entry]').count(), 0);
    await unlock(one, 'another password');
    assert.deepEqual(await values(one, 'title'), ['Bank']);
    // The storage is full when the other tab erases the vault: the typed text is stored nowhere.
    await fillStorage(one);
    await field(one, 'notes').fill('only here '.repeat(20));
    await says(one, /Browser storage is full/);
    await two.evaluate(() => localStorage.removeItem('localkit:vault-suite-blob'));
    await says(one, /erased in another tab.*Download an encrypted backup/);
    assert.equal(await field(one, 'notes').inputValue(), 'only here '.repeat(20));
    const backup = await backupOf(one);
    await freeStorage(one);
    await one.click('[data-lock]');
    await one.evaluate(() => { location.hash = '#/'; });
    await one.evaluate(() => { location.hash = '#/tool/vault-suite'; });
    await one.waitForSelector('[data-master]');
    assert.match(await one.textContent('[data-vault-state]'), /not stored in the browser yet/);
    await setBlob(two, JSON.parse(backup));
    await unlockAgain(two, 'another password');
    assert.deepEqual(await values(two, 'notes'), ['only here '.repeat(20)]);
  }, { timeout: 90000 }),
  check('LK-090 importing a file that is no backup of a vault leaves the vault as it is', async (page, session, { open }) => {
    const other = await open();
    await other.page.goto(`${other.origin}/#/settings`);
    await other.page.evaluate(() => localStorage.setItem('localkit:favorites', '["json-formatter"]'));
    await other.page.fill('[data-backup-pass]', PASSWORD);
    const [download] = await Promise.all([other.page.waitForEvent('download', { timeout: 60000 }), other.page.click('[data-action=export-profile-enc]')]);
    const profile = readFileSync(await download.path(), 'utf8');
    await create(page);
    await add(page, { title: 'Bank' });
    const backup = JSON.parse(await backupOf(page)), before = await blob(page);
    await page.click('[data-lock]');
    const refused = async (content, reason, password = PASSWORD) => {
      // An empty status line, so that the message for the file before is not taken for the new one.
      await page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; });
      await chooseBackup(page, typeof content === 'string' ? content : JSON.stringify(content));
      const question = page.locator('[data-import-master]:visible');
      const answered = () => page.waitForFunction(() => document.querySelector('#tool-widget [role=status]').textContent.trim());
      await Promise.race([question.waitFor(), answered()]);
      if (await question.count()) {
        await page.fill('[data-import-master]', password);
        await page.click('[data-import-go]');
        await answered();
      }
      assert.deepEqual(await blob(page), before, `the vault was replaced by: ${reason}`);
      await says(page, reason);
      await page.keyboard.press('Escape');
      await question.waitFor({ state: 'hidden' });
    };
    await refused({ app: 'localkit-backup' }, /is not an encrypted LocalKit backup, or it is damaged\. Nothing was imported/);
    await refused('{"app":', /is not an encrypted LocalKit backup/);
    await refused(profile, /profile backup from Settings, not a vault.*Nothing was imported/);
    await refused({ ...backup, data: backup.data.slice(0, 40) }, /Wrong master password, or the file is damaged\. Nothing was imported/);
    await refused(backup, /Wrong master password/, 'not the password');
    await unlock(page);
    assert.deepEqual(await values(page, 'title'), ['Bank']);
  }, { timeout: 60000 }),
  check('LK-090 a replaced vault can be brought back from the lock screen', async (page, session, { open }) => {
    await create(page, 'old password');
    await add(page, { title: 'Old vault' });
    const other = await open();
    const source = await other.openTool('vault-suite');
    await create(source, 'new password');
    await add(source, { title: 'New vault' });
    const backup = await backupOf(source);
    await page.click('[data-lock]');
    const bring = async (content, password) => {
      await chooseBackup(page, content);
      await page.waitForSelector('[data-import-master]:visible').catch(() => assert.fail('the import does not ask for the password'));
      await page.fill('[data-import-master]', password);
      await page.keyboard.press('Enter');
      await says(page, /Backup imported/);
    };
    await bring(backup, 'new password');
    assert.deepEqual(await values(page, 'title'), ['New vault']);
    await page.click('[data-lock]');
    await page.click('[data-earlier-use]');
    await unlock(page, 'old password');
    assert.deepEqual(await values(page, 'title'), ['Old vault']);
    await page.click('[data-lock]');
    // Both are still there: the one that was replaced now, and nothing twice.
    assert.equal(await page.locator('[data-earlier-use]').count(), 1);
    await page.click('[data-earlier-use]');
    await unlock(page, 'new password');
    assert.deepEqual(await values(page, 'title'), ['New vault']);
    await page.click('[data-lock]');
    await page.click('[data-earlier-del]');
    await eventually(() => page.locator('[data-earlier-use]').count(), 0);
    // Without room for both vaults nothing is replaced.
    const before = await blob(page);
    await fillStorage(page);
    await chooseBackup(page, await backupOf(source));
    await page.fill('[data-import-master]', 'new password');
    await add(source);
    await page.click('[data-import-go]');
    await wait(600);
    assert.deepEqual(await blob(page), before);
  }, { timeout: 90000 }),
  check('LK-092 text that is still being typed is stored when the vault locks itself', async (page) => {
    await page.clock.install();
    await page.reload();
    await page.waitForSelector('[data-create-open]');
    await create(page);
    await add(page);
    await field(page, 'notes').focus();
    await page.keyboard.type('recovery 1234');
    await page.clock.fastForward(4 * 60 * 1000);
    assert.ok(await field(page, 'notes').isVisible(), 'locked after less than 5 minutes');
    await page.clock.fastForward(61 * 1000);
    await says(page, /^Vault locked after 5 idle minutes\.$/);
    await unlock(page);
    assert.equal(await field(page, 'notes').inputValue(), 'recovery 1234');
  }),
  ...[false, true].map((plainHttp) =>
    check(`LK-092 text that is still being typed is stored when the page reloads or another page opens, ${plainHttp ? 'plain HTTP' : 'localhost'}`, async (page) => {
      await create(page);
      await add(page);
      for (const [index, name] of ['title', 'username', 'password', 'url', 'category', 'notes'].entries()) {
        await field(page, name).focus();
        await page.keyboard.press('Control+A');
        await page.keyboard.type(name + index);
      }
      // At once, with the cursor in the notes
      await unlockAgain(page);
      const texts = async () => Promise.all(['title', 'username', 'password', 'url', 'category', 'notes'].map((name) => field(page, name).inputValue()));
      assert.deepEqual(await texts(), ['title0', 'username1', 'password2', 'url3', 'category4', 'notes5']);
      await field(page, 'notes').focus();
      await page.keyboard.type(' and more');
      await page.evaluate(() => { location.hash = '#/'; });
      await page.waitForSelector('#tool-widget', { state: 'detached' });
      await page.evaluate(() => { location.hash = '#/tool/vault-suite'; });
      await page.waitForSelector('[data-master]');
      await unlock(page);
      assert.match(await field(page, 'notes').inputValue(), / and more/);
    }, { session: { plainHttp }, timeout: 60000 })),
  check('LK-092 a field that cannot be stored keeps its text, and unlocking in this page brings it back', async (page) => {
    await create(page);
    await add(page, { title: 'Bank' });
    await fillStorage(page);
    const text = 'a long note '.repeat(30);
    await field(page, 'notes').fill(text);
    await says(page, /Browser storage is full\. Your last changes are kept only until this page closes/);
    assert.equal(await field(page, 'notes').inputValue(), text);
    await page.click('[data-lock]');
    assert.match(await page.textContent('[data-vault-state]'), /not stored in the browser yet/);
    await page.evaluate(() => { location.hash = '#/'; });
    await page.waitForSelector('#tool-widget', { state: 'detached' });
    await freeStorage(page);
    await page.evaluate(() => { location.hash = '#/tool/vault-suite'; });
    await page.waitForSelector('[data-master]');
    await unlock(page);
    assert.equal(await field(page, 'notes').inputValue(), text);
    await unlockAgain(page);
    assert.equal(await field(page, 'notes').inputValue(), text);
  }, { timeout: 60000 }),
  check('LK-422 after locking no text, password, code or name of the vault is left in the page', async (page) => {
    await create(page);
    await page.setInputFiles('[data-add-file]', textFile('tax-2025.txt', 'SECRET TAX DATA'));
    await says(page, /Stored tax/);
    await makeKey(page, 'Key of Ada');
    const signature = await signText(page, 'message to sign');
    await verifyText(page, 'message to verify', signature);
    await add(page, { title: 'Mail title', username: 'ada-user', password: 'Zebra-Pass-77', url: 'https://mail.example', category: 'Private', notes: 'door code 9917', totpSecret: TOTP });
    await page.click('[data-gen-run]');
    await field(page, 'title').click();
    await page.click('[data-entry-search]');
    await page.fill('[data-entry-search]', 'ada-user');
    await page.waitForFunction(() => /\d{6}/.test(document.querySelector('[data-totp-list] code')?.textContent));
    const code = await page.textContent('[data-totp-list] code');
    const secrets = ['tax-2025', 'Key of Ada', signature, 'message to sign', 'message to verify', 'Mail title', 'ada-user', 'Zebra-Pass-77', 'mail.example', 'Private', 'door code 9917', TOTP, code, await page.inputValue('[data-gen-out]'), PASSWORD];
    const inPage = (list) => page.evaluate((texts) => {
      const tool = document.querySelector('#tool-widget');
      const parts = [tool.innerHTML, tool.textContent, document.title, ...[...tool.querySelectorAll('input, textarea, select')].flatMap((node) => [node.value, node.defaultValue])];
      return texts.filter((text) => parts.some((part) => part?.includes(text)));
    }, list);
    assert.ok((await inPage(secrets)).length >= 10);
    await menu(page, 'Vault', 'change-pw');
    await page.fill('[data-change-new]', 'typed but not used');
    await page.click('[data-change-cancel]');
    await page.click('[data-lock-top]');
    await says(page, /^Locked\.$/);
    // Codes that were being computed must not come back.
    await wait(1300);
    assert.deepEqual(await inPage([...secrets, 'typed but not used']), []);
    await unlock(page);
    assert.equal(await page.locator('[data-entry]').count(), 1);
  }, { timeout: 60000 }),
  check('LK-423 a backup imported into an open vault is not overwritten by the old vault', async (page) => {
    await create(page);
    await add(page, { title: 'In the backup' });
    const backup = await backupOf(page);
    await add(page, { title: 'Later' });
    await chooseBackup(page, backup);
    await page.waitForSelector('[data-import-master]:visible').catch(() => {});
    if (await page.locator('[data-import-master]:visible').count()) {
      await page.fill('[data-import-master]', PASSWORD);
      await page.click('[data-import-go]');
    }
    await says(page, /Backup imported/);
    await eventually(() => values(page, 'title'), ['In the backup']);
    await field(page, 'url').fill('https://x.example');
    await field(page, 'url').blur();
    await wait(400);
    await unlockAgain(page);
    assert.deepEqual([await values(page, 'title'), await values(page, 'url')], [['In the backup'], ['https://x.example']]);
    // Undo does not bring the old vault back into the new one.
    await menu(page, 'Edit', 'undo');
    assert.deepEqual(await values(page, 'title'), ['In the backup']);
  }),
  check('LK-424 the generator and Delete selected entry work on the entry whose field has the focus', async (page) => {
    await create(page);
    await add(page, { title: 'Bank', password: 'bank-old' });
    await add(page, { title: 'Mail', password: 'mail-old' });
    await field(page, 'username', 1).click();
    await page.keyboard.type('bank user');
    assert.match(await page.textContent('[data-vault-summary]'), /selected: Bank/);
    await page.click('[data-gen-run]');
    await page.click('[data-gen-fill]');
    await says(page, /^Password for Bank set from the generator\.$/);
    assert.equal(await field(page, 'password').inputValue(), 'mail-old');
    assert.equal(await field(page, 'password', 1).inputValue(), await page.inputValue('[data-gen-out]'));
    // With the keyboard
    await field(page, 'notes').focus();
    assert.match(await page.textContent('[data-vault-summary]'), /selected: Mail/);
    await field(page, 'username', 1).focus();
    await menu(page, 'Edit', 'del-entry');
    await says(page, /^Entry deleted\.$/);
    assert.deepEqual(await values(page, 'title'), ['Mail']);
    // An entry that the search hides is not selected.
    await add(page, { title: 'Shop', password: 'shop-old' });
    await page.fill('[data-entry-search]', 'mail');
    await page.click('[data-gen-fill]');
    await says(page, /^Password for Mail set/);
    await page.fill('[data-entry-search]', 'nothing like this');
    await page.click('[data-gen-fill]');
    await says(page, /^Select an entry first\.$/);
    await page.fill('[data-entry-search]', '');
    assert.equal(await field(page, 'password').inputValue(), 'shop-old');
  }),
  check('LK-425 a file or backup downloaded from the Vault does not go into Your Files', async (page) => {
    await create(page);
    await page.setInputFiles('[data-add-file]', textFile('tax.txt', 'SECRET TAX DATA'));
    await says(page, /Stored tax/);
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-file-dl]')]);
    assert.equal(readFileSync(await download.path(), 'utf8'), 'SECRET TAX DATA');
    await backupOf(page);
    await wait(1500);
    assert.deepEqual(await page.evaluate(() => (JSON.parse(localStorage.getItem('localkit:your-files')) || []).map((row) => row.name)), []);
  }),
  check('LK-426 Verify finds the key that has signed, and Sign uses the chosen key', async (page, session) => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    await create(page);
    await makeKey(page, 'Key A');
    const byA = await signText(page, 'hello');
    await makeKey(page, 'Key B');
    assert.equal(await verifyText(page, 'hello', byA), 'Signature VALID for Key A.');
    const byB = await signText(page, 'hello');
    assert.match(await statusText(page), /^Signed with Key B/);
    assert.equal(await verifyText(page, 'hello', byB), 'Signature VALID for Key B.');
    assert.match(await verifyText(page, 'hello!', byB), /does not match/);
    const label = await page.locator('[data-sign-key] option').first().textContent();
    assert.match(label, /^Key A · Ed25519 · \d{4}-\d\d-\d\d /);
    await page.selectOption('[data-sign-key]', { label });
    assert.equal(await signText(page, 'hello'), byA);
    assert.match(await statusText(page), /^Signed with Key A \(Ed25519\)\.$/);
    // Two keys with the same name are told apart by their time.
    await makeKey(page, 'Key B');
    assert.match(await verifyText(page, 'hello', byB), /^Signature VALID for Key B of \d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.$/);
    // An RSA key among them, compared with OpenSSL
    const { createCipheriv, pbkdf2Sync } = await import('node:crypto');
    const der = (key, type) => key.export({ format: 'der', type }).toString('base64');
    const vault = { label: '', entries: [], files: [], keys: [
      { id: 'r', name: 'RSA key', type: 'RSA-2048', publicKey: der(publicKey, 'spki'), privateKey: der(privateKey, 'pkcs8'), createdAt: '2026-01-01T00:00:00.000Z' }] };
    const [salt, iv] = [Buffer.alloc(16, 1), Buffer.alloc(12, 2)], cipher = createCipheriv('aes-256-gcm', pbkdf2Sync(PASSWORD, salt, 150000, 32, 'sha256'), iv);
    const data = Buffer.concat([cipher.update(JSON.stringify(vault)), cipher.final(), cipher.getAuthTag()]);
    await page.click('[data-lock]');
    await setBlob(page, { app: 'localkit-backup', v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), data: data.toString('base64') });
    await unlock(page);
    const byRsa = await signText(page, 'hello ä');
    assert.equal(byRsa, sign('sha256', Buffer.from('hello ä'), privateKey).toString('base64'));
    await makeKey(page, 'Key C');
    assert.equal(await verifyText(page, 'hello ä', byRsa), 'Signature VALID for RSA key.');
    const [, row] = await page.locator('[data-key-row]').all();
    await row.locator('[data-key-pub]').click();
    await says(page, /Public key copied/);
    const raw = Buffer.from(await pasted(page), 'base64');
    const byC = await signText(page, 'hello ä');
    const spki = createPublicKey({ key: Buffer.concat([Buffer.from('302a300506032b6570032100', 'hex'), raw]), format: 'der', type: 'spki' });
    assert.ok(verify(null, Buffer.from('hello ä'), spki, Buffer.from(byC, 'base64')), 'OpenSSL refuses the signature');
  }, { timeout: 60000 }),
  check('LK-815 a signing key can be made in a browser without Ed25519', async (page) => {
    await create(page);
    await page.click('[data-gen-key]');
    await says(page, /^Generated/);
    const signature = await signText(page, 'hello');
    assert.match(await verifyText(page, 'hello', signature), /^Signature VALID/);
  }, { session: { init: () => {
    const { generateKey } = SubtleCrypto.prototype;
    SubtleCrypto.prototype.generateKey = function (algorithm, ...rest) {
      return (algorithm.name || algorithm) === 'Ed25519' ? Promise.reject(new DOMException('Unrecognized name.', 'NotSupportedError')) : generateKey.call(this, algorithm, ...rest);
    };
  } } }),
  // More than the findings of the review
  check('two changes in a row are both stored when the first encryption takes longer', async (page) => {
    await create(page);
    await add(page, { title: 'New' });
    await page.evaluate(() => { window.slowNext = true; });
    for (const [name, text] of [['title', 'First'], ['category', 'Second']]) {
      await field(page, name).fill(text);
      await field(page, name).dispatchEvent('change');
      await wait(200);
    }
    await wait(2000);
    await unlockAgain(page);
    assert.deepEqual([await values(page, 'title'), await values(page, 'category')], [['First'], ['Second']]);
  }, { session: { init: () => {
    const { encrypt } = SubtleCrypto.prototype;
    SubtleCrypto.prototype.encrypt = async function (...values) {
      const slow = window.slowNext;
      window.slowNext = false;
      const result = await encrypt.apply(this, values);
      if (slow) await new Promise((resolve) => setTimeout(resolve, 1500));
      return result;
    };
  } } }),
  check('a vault with a large file stores text that is typed while it is encrypted, and right before a reload', async (page) => {
    const content = Buffer.alloc(1_500_000, 'large file ');
    await create(page);
    await add(page, { title: 'Bank' });
    await page.setInputFiles('[data-add-file]', { name: 'large.txt', mimeType: 'text/plain', buffer: content });
    await says(page, /Stored large/);
    await page.evaluate(() => { window.slow = true; });
    await field(page, 'notes').focus();
    for (const part of ['one ', 'two ', 'three ']) {
      await page.keyboard.type(part);
      await wait(400);
    }
    await page.keyboard.type('four');
    await unlockAgain(page);
    assert.equal(await field(page, 'notes').inputValue(), 'one two three four');
    // And without leaving: it is stored after a moment.
    await field(page, 'url').fill('https://bank.example');
    const before = createHash('sha256').update((await blob(page)).data).digest('hex');
    for (let i = 0; i < 300 && createHash('sha256').update((await blob(page)).data).digest('hex') === before; i++) await wait(100);
    await page.evaluate(() => { document.querySelector('#tool-widget').remove(); });
    await unlockAgain(page);
    assert.equal(await field(page, 'url').inputValue(), 'https://bank.example');
    const [download] = await Promise.all([page.waitForEvent('download'), page.click('[data-file-dl]')]);
    assert.ok(readFileSync(await download.path()).equals(content));
  }, { timeout: 90000, session: { init: () => {
    const { encrypt } = SubtleCrypto.prototype;
    SubtleCrypto.prototype.encrypt = async function (...values) {
      const result = await encrypt.apply(this, values);
      if (window.slow) await new Promise((resolve) => setTimeout(resolve, 500));
      return result;
    };
  } } }),
  check('importing a profile asks before it replaces a vault, and No keeps it', async (page, session, { open }) => {
    await create(page, 'my password');
    await add(page, { title: 'Mine' });
    const other = await open();
    const source = await other.openTool('vault-suite');
    await create(source, 'other password');
    await source.goto(`${other.origin}/#/settings`);
    const [download] = await Promise.all([source.waitForEvent('download', { timeout: 60000 }), source.click('[data-action=export-profile]')]);
    const profile = readFileSync(await download.path()), before = await blob(page);
    await page.goto(`${session.origin}/#/settings`);
    await page.waitForSelector('#profile-import', { state: 'attached' });
    await page.setInputFiles('#profile-import', { name: 'profile.json', mimeType: 'application/json', buffer: profile });
    for (let i = 0; i < 600 && !session.log.some((line) => line.startsWith('dialog')); i++) await wait(50);
    await wait(500);
    assert.deepEqual(await blob(page), before);
    assert.match(session.log.find((line) => line.startsWith('dialog')) || 'no question', /This backup replaces the Vault in this browser/);
  }, { session: { dialogs: 'dismiss' } }),
  check('the menu bar scrolls below the page header on a phone', async (page) => {
    const hit = await page.evaluate(() => {
      const button = document.querySelector('#tool-widget [data-menu]');
      window.scrollBy({ top: button.getBoundingClientRect().top - 20, behavior: 'instant' });
      const box = button.getBoundingClientRect();
      return { top: box.top, header: Boolean(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest('.topbar')) };
    });
    assert.ok(hit.top < 40 && hit.header, JSON.stringify(hit));
  }, { session: { viewport: { width: 390, height: 844 } } }),
];
