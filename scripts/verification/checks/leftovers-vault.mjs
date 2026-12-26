// Vault Studio, Secure Notes and code that cannot be loaded: what they say, and that the advice works step by step.
import assert from 'node:assert/strict';
import { createCipheriv, pbkdf2Sync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const BLOB = 'localkit:vault-suite-blob';
const PASSWORD = 'correct horse';
const TOTP = 'JBSWY3DPEHPK3PXP';
const MISSING = /could not be loaded\. Check that the LocalKit server is running/;
const statusText = (page) => page.locator('#tool-widget [role=status]').first().textContent();
// Waits for a message that matches. The act before it must not be able to show the same one twice, or clear() goes first.
const says = (page, pattern) =>
  page.waitForFunction(({ source, flags }) => new RegExp(source, flags).test(document.querySelector('#tool-widget [role=status]')?.textContent || ''), { source: pattern.source, flags: pattern.flags }, { timeout: 15000 })
    .catch(async () => assert.match(await statusText(page), pattern));
const clear = (page) => page.evaluate(() => { document.querySelector('#tool-widget [role=status]').textContent = ''; });
const press = async (page, selector, pattern) => {
  await clear(page);
  await page.locator(selector).first().click();
  if (pattern) await says(page, pattern);
};
const menu = async (page, name, action, pattern) => {
  await clear(page);
  await page.click(`[data-menu="${name}"]`);
  await page.click(`[data-menu-action="${action}"]:visible`);
  if (pattern) await says(page, pattern);
};
const create = async (page, password = PASSWORD) => {
  await page.click('[data-create-open]');
  await page.fill('[data-new-master]', password);
  await page.fill('[data-confirm-master]', password);
  await page.click('[data-create]');
  await says(page, /^Vault unlocked/);
};
const unlock = async (page, password, pattern = /^Vault unlocked/) => {
  await page.fill('[data-master]', password);
  await press(page, '[data-unlock]', pattern);
};
const field = (page, name, index = 0) => page.locator(`[data-entry] [data-f=${name}]`).nth(index);
const values = (page, name) => page.locator(`[data-entry] [data-f=${name}]`).evaluateAll((nodes) => nodes.map((node) => node.value));
const add = async (page, texts = {}) => {
  await press(page, '[data-add-entry]', /^Entry added/);
  for (const [name, text] of Object.entries(texts)) {
    await field(page, name).fill(text);
    await field(page, name).blur();
  }
};
const saved = async (page, act) => {
  const [download] = await Promise.all([page.waitForEvent('download', { timeout: 15000 }), act()]);
  return { name: download.suggestedFilename(), text: readFileSync(await download.path(), 'utf8') };
};
const backupOf = (page) => saved(page, () => page.locator('[data-export-backup-top]').click());
const chooseBackup = async (page, text, name = 'vault.json') => {
  await page.setInputFiles('[data-import-backup]', { name, mimeType: 'application/json', buffer: Buffer.from(text) });
  await page.locator('[data-import-master]').waitFor({ timeout: 15000 });
};
const importBackup = async (page, text, password, pattern) => {
  await chooseBackup(page, text);
  await page.fill('[data-import-master]', password);
  await press(page, '[data-import-go]', pattern);
};
const secondTab = async (session, password) => {
  const page = await session.context.newPage();
  await page.goto(`${session.origin}/#/tool/vault-suite`);
  await page.locator('[data-master]').waitFor();
  await unlock(page, password);
  return page;
};
const changePassword = async (page, password) => {
  await menu(page, 'Vault', 'change-pw');
  await page.fill('[data-change-new]', password);
  await page.fill('[data-change-confirm]', password);
  await page.click('[data-change-go]');
  await says(page, /^Master password changed/);
};
// A backup as version 1.1.0 writes it
const sealVault = (vault, password) => {
  const salt = Buffer.alloc(16, 1), iv = Buffer.alloc(12, 2), cipher = createCipheriv('aes-256-gcm', pbkdf2Sync(password, salt, 150000, 32, 'sha256'), iv);
  const data = Buffer.concat([cipher.update(JSON.stringify(vault)), cipher.final(), cipher.getAuthTag()]);
  return JSON.stringify({ app: 'localkit-backup', v: 1, salt: salt.toString('base64'), iv: iv.toString('base64'), data: data.toString('base64') });
};
// Whether the browser would ask before it closes the page
const asksToStay = (page) => page.evaluate(() => {
  const event = new Event('beforeunload', { cancelable: true });
  dispatchEvent(event);
  return event.defaultPrevented;
});
const vaultCheck = (name, run, options = {}) => ({
  tool: 'vault-suite',
  name,
  async run(context) {
    const session = await context.open(options.session);
    await run(await session.openTool('vault-suite'), session, context);
  },
});
const each = (name, run) => [false, true].map((plainHttp) => vaultCheck(`${name}, ${plainHttp ? 'plain HTTP' : 'localhost'}`, run, { session: { plainHttp } }));
const gone = (session) => session.context.setOffline(true);
const back = (session) => session.context.setOffline(false);
const signature = async (page, message) => {
  await page.fill('[data-sign-message]', message);
  await press(page, '[data-sign]', /^Signed with/);
  return page.inputValue('[data-sign-out]');
};

export const checks = [
  // ---- Code that cannot be loaded
  ...each('a server that cannot be reached does not make a vault or a backup damaged', async (page, session, { open }) => {
    // The vault comes from another profile, so that this page has not loaded anything for it yet.
    const other = await (await open()).openTool('vault-suite');
    await create(other);
    await add(other, { title: 'Bank' });
    const { text } = await backupOf(other);
    await page.evaluate(([name, value]) => localStorage.setItem(name, value), [BLOB, text]);
    await page.reload();
    await page.locator('[data-master]').waitFor();
    await gone(session);
    await unlock(page, PASSWORD, MISSING);
    assert.doesNotMatch(await statusText(page), /damaged|wrong|replace/i);
    await importBackup(page, text, PASSWORD, MISSING);
    assert.match(await statusText(page), /Nothing was imported/);
    assert.doesNotMatch(await statusText(page), /damaged|wrong/i);
    await page.keyboard.press('Escape');
    assert.equal(await page.evaluate((name) => localStorage.getItem(name), BLOB), text, 'the stored vault is as it was');
    await back(session);
    await unlock(page, PASSWORD);
    assert.deepEqual(await values(page, 'title'), ['Bank']);
  }),
  vaultCheck('a server that cannot be reached: creating a vault, codes, keys, signing and checking say so', async (page, session, { open }) => {
    await gone(session);
    await page.click('[data-create-open]');
    await page.fill('[data-new-master]', PASSWORD);
    await page.fill('[data-confirm-master]', PASSWORD);
    await page.click('[data-create]');
    await says(page, MISSING);
    assert.match(await statusText(page), /^The vault was not created/);
    await back(session);
    await page.click('[data-create]');
    await says(page, /^Vault unlocked/);
    await gone(session);
    await add(page, { title: 'Mail', totpSecret: TOTP });
    await page.waitForFunction(() => /could not be loaded/.test(document.querySelector('[data-totp-note]').textContent), null, { timeout: 15000 });
    assert.doesNotMatch(await page.textContent('[data-totp-list]'), /invalid/);
    await press(page, '[data-gen-key]', MISSING);
    assert.match(await statusText(page), /^No key was made/);
    // The codes come back by themselves.
    await back(session);
    await page.locator('.totp-row code').filter({ hasText: /^\d{6}$/ }).waitFor({ timeout: 30000 });
    assert.equal(await page.textContent('[data-totp-note]'), '');
    await press(page, '[data-gen-key]', /^Generated Ed25519 key/);
    const signed = await signature(page, 'hello'), { text } = await backupOf(page);
    // Another profile opens this vault and has not loaded the code for keys.
    const other = await open({ plainHttp: true }), tab = await other.openTool('vault-suite');
    await importBackup(tab, text, PASSWORD, /^Backup imported/);
    await gone(other);
    await tab.fill('[data-sign-message]', 'hello');
    await press(tab, '[data-sign]', MISSING);
    await tab.fill('[data-verify-message]', 'hello');
    await tab.fill('[data-verify-sig]', signed);
    await tab.click('[data-verify]');
    const answer = tab.locator('[data-verify-out]');
    await answer.filter({ hasText: /could not be loaded|does not match/ }).waitFor();
    assert.match(await answer.textContent(), MISSING);
    await back(other);
    await tab.click('[data-verify]');
    await answer.filter({ hasText: /VALID/ }).waitFor();
  }, { session: { plainHttp: true } }),
  {
    tool: 'secure-notes',
    name: 'a server that cannot be reached does not make notes or a profile backup damaged',
    async run({ open }) {
      const session = await open({ plainHttp: true }), page = await session.openTool('secure-notes');
      await page.fill('[data-pass]', PASSWORD);
      await page.click('[data-create]');
      await page.locator('[data-add]').waitFor({ timeout: 15000 });
      const vault = await page.evaluate(() => localStorage.getItem('localkit:vault'));
      await page.goto(`${session.origin}/#/settings`);
      await page.fill('[data-backup-pass]', PASSWORD);
      const profile = await saved(page, () => page.click('[data-action=export-profile-enc]'));
      // A page that has loaded nothing yet
      const later = await open({ plainHttp: true, init: `localStorage.setItem('localkit:vault', ${JSON.stringify(vault)})` });
      const notes = await later.openTool('secure-notes');
      await gone(later);
      await notes.fill('[data-pass]', PASSWORD);
      await notes.click('[data-unlock]');
      const status = notes.locator('#tool-widget [role=status]');
      await status.filter({ hasText: /\S/ }).waitFor();
      assert.match(await status.textContent(), MISSING);
      assert.equal(await notes.inputValue('[data-pass]'), PASSWORD, 'the passphrase stays for the next try');
      await back(later);
      await notes.click('[data-unlock]');
      await notes.locator('[data-add]').waitFor({ timeout: 15000 });

      const third = await open({ plainHttp: true }), { page: settings } = third;
      await settings.goto(`${third.origin}/#/settings`);
      await settings.fill('[data-backup-pass]', PASSWORD);
      await gone(third);
      await settings.setInputFiles('#profile-import', { name: 'profile.json', mimeType: 'application/json', buffer: Buffer.from(profile.text) });
      const notice = settings.locator('#notice');
      await notice.filter({ hasText: /\S/ }).waitFor();
      assert.match(await notice.innerText(), MISSING);
      assert.doesNotMatch(await notice.innerText(), /damaged/);
    },
  },
  {
    tool: 'decrypt-text',
    name: 'decrypting and reading codes name the missing part and not the password or the picture',
    async run({ open, fixtures }) {
      const folder = await fixtures(), made = await open();
      const sealed = (await made.runTool('encrypt-text', { input: 'hello', secret: PASSWORD })).text;
      const run = async (id, fill) => {
        const session = await open({ plainHttp: true }), page = await session.openTool(id);
        await fill(page);
        await page.waitForLoadState('networkidle');
        await gone(session);
        await page.click('#tool-form #run');
        const error = page.locator('#result .error');
        await error.waitFor();
        return error.innerText();
      };
      const text = await run('decrypt-text', async (page) => {
        await page.fill('[name=input]', sealed);
        await page.fill('[name=secret]', PASSWORD);
      });
      assert.match(text, MISSING);
      const picture = await run('qr-scanner', (page) => page.setInputFiles('#tool-form input[type=file]', join(folder, 'photo.png')));
      assert.match(picture, MISSING);
    },
  },
  {
    tool: 'json-path',
    name: 'a tool whose worker or reader cannot be loaded says which part is missing',
    async run({ open }) {
      const session = await open({ plainHttp: true }), { page } = session;
      // Some of them load another part first, which has no name of its own.
      const tools = {
        'json-path': [{ input: '{"a":1}', path: '$.a' }, 'The part that reads JSONPath'],
        'ndjson-filter': [{}, 'The part that reads JSONPath'],
        'regex-tester': [{ pattern: 'a', input: 'abc' }, 'The part that runs expressions'],
        'javascript-playground': [{}, 'The JavaScript runtime'],
        'rsa-key-generator': [{}, 'The part that makes RSA keys'],
        'toml-to-yaml': [{ input: 'a = 1' }, 'This part of LocalKit'],
        'csv-to-json': [{ input: 'a,b\n1,2' }, 'This part of LocalKit'],
      };
      for (const [id, [values, part]] of Object.entries(tools)) {
        await session.openTool(id);
        for (const [name, value] of Object.entries(values)) await page.fill(`#tool-form [name="${name}"]`, value);
        await page.route('**/*', (route) => route.abort('connectionrefused'));
        await page.locator('#result').evaluate((node) => { node.textContent = ''; });
        await page.click('#tool-form #run');
        const error = page.locator('#result .error');
        await error.waitFor();
        assert.match(await error.innerText(), new RegExp(`^(?:${part}|This part of LocalKit) could not be loaded\\. Check that the LocalKit server is running`), id);
        await page.unroute('**/*');
      }
    },
  },

  // ---- Changes that could not be stored
  vaultCheck('the backup is always the open vault, and changes under an earlier password are offered on their own', async (one, session, { open }) => {
    await create(one);
    await add(one, { title: 'Bank' });
    const two = await secondTab(session, PASSWORD);
    // The first tab types while the other one gives the vault another master password.
    await one.evaluate(() => {
      const input = document.querySelector('[data-f=notes]');
      let count = 0;
      window.typing = setInterval(() => { input.value = `typed ${++count}`; input.dispatchEvent(new Event('input', { bubbles: true })); }, 15);
    });
    await changePassword(two, 'new password 2');
    await says(one, /another master password now.*Download an encrypted backup to keep them/);
    await one.evaluate(() => clearInterval(window.typing));
    const typed = await field(one, 'notes').inputValue();
    await press(one, '[data-lock-top]', /^Locked/);
    await unlock(one, 'new password 2', /also holds changes that were not stored/);
    await add(one, { title: 'Added after unlocking' });
    const backup = await backupOf(one);
    const other = await (await open()).openTool('vault-suite');
    await importBackup(other, backup.text, 'new password 2', /^Backup imported/);
    assert.deepEqual(await values(other, 'title'), ['Added after unlocking', 'Bank']);
    // The kept changes have their own button, and their file opens with the password from before.
    assert.ok(await asksToStay(one));
    const kept = await saved(one, () => one.click('[data-kept-get]'));
    assert.equal(kept.name, 'unsaved-changes.json');
    await says(one, /master password that the vault had when they were made/);
    assert.equal(await asksToStay(one), false);
    await press(other, '[data-lock-top]', /^Locked/);
    await importBackup(other, kept.text, PASSWORD, /^Backup imported/);
    assert.deepEqual([await values(other, 'title'), await values(other, 'notes')], [['Bank'], [typed]]);
    await press(one, '[data-kept-del]', /discarded/);
    assert.equal(await one.locator('[data-kept-get]').count(), 0);
    assert.deepEqual(await values(one, 'title'), ['Added after unlocking', 'Bank']);
  }),
  ...each('after the vault was erased while somebody types, its backup can be imported at once', async (page) => {
    await create(page);
    await add(page, { title: 'Bank' });
    // A tab gets no event for what it removes itself, as when another tab erases the vault while this one stores.
    await page.evaluate((name) => localStorage.removeItem(name), BLOB);
    await field(page, 'notes').fill('typed at that moment');
    await says(page, /erased in another tab.*Download an encrypted backup/);
    // Without a backup nothing replaces the changes.
    await importBackup(page, sealVault({ entries: [] }, 'second vault'), 'second vault', /^Nothing was imported.*Download an encrypted backup of the vault first/);
    await page.keyboard.press('Escape');
    const { text } = await backupOf(page);
    assert.equal(await asksToStay(page), false);
    await press(page, '[data-lock-top]', /^Locked/);
    assert.match(await page.textContent('[data-vault-state]'), /erased in another tab/);
    assert.doesNotMatch(await page.textContent('[data-vault-state]'), /Unlock the vault to store them/);
    await importBackup(page, text, PASSWORD, /^Backup imported/);
    assert.deepEqual([await values(page, 'title'), await values(page, 'notes')], [['Bank'], ['typed at that moment']]);
    assert.equal(await page.locator('[data-kept-get]').count(), 0);
    await page.reload();
    await page.locator('[data-master]').waitFor();
    await unlock(page, PASSWORD);
    assert.deepEqual(await values(page, 'notes'), ['typed at that moment']);
  }),
  vaultCheck('a new vault can be made after the kept changes were downloaded or discarded', async (page) => {
    for (const way of ['[data-kept-get]', '[data-kept-del]']) {
      await create(page);
      await add(page, { title: 'Bank' });
      await page.evaluate((name) => localStorage.removeItem(name), BLOB);
      await field(page, 'notes').fill('typed ' + way);
      await says(page, /erased in another tab/);
      await press(page, '[data-lock-top]', /^Locked/);
      await press(page, '[data-create-open]', /changes that are not stored/);
      await press(page, way, /downloaded|discarded/);
      assert.equal(await asksToStay(page), false);
      await create(page, 'another vault');
      assert.equal(await page.locator('[data-entry], [data-kept-get]').count(), 0);
      await press(page, '[data-lock-top]', /^Locked/);
      await page.evaluate((name) => localStorage.removeItem(name), BLOB);
      await page.reload();
      await page.locator('[data-create-open]').waitFor();
    }
  }),
  vaultCheck('the import dialog says what happens to the vault that is here', async (page) => {
    await create(page);
    await add(page, { title: 'Bank' });
    const { text } = await backupOf(page);
    await add(page, { title: 'Later' });
    await chooseBackup(page, text);
    const about = page.locator('[data-import-about]'), keep = page.locator('[data-import-keep]');
    assert.match(await about.textContent(), /You can bring the replaced vault back/);
    await keep.evaluate((node) => node.click());
    assert.match(await about.textContent(), /lost for good/);
    assert.doesNotMatch(await about.textContent(), /bring the replaced vault back/);
    await keep.evaluate((node) => node.click());
    assert.match(await about.textContent(), /You can bring the replaced vault back/);
  }),

  // ---- The page
  ...[['phone', 390, 844, 'dark'], ['desktop', 1280, 800, 'light']].map(([name, width, height, theme]) => vaultCheck(`codes, entries and results fit the page, ${name}`, async (page) => {
    await create(page);
    await add(page, { title: 'A bank with a very long name that somebody has typed without thinking about the width of a phone'.repeat(2), totpSecret: TOTP, username: 'ada@example.org' });
    await add(page, { title: 'Mail', totpSecret: TOTP, username: 'ada' });
    await add(page, { title: 'Mail', totpSecret: TOTP, username: 'grace' });
    await page.locator('.totp-row strong', { hasText: 'Mail (ada)' }).waitFor();
    assert.deepEqual((await page.locator('.totp-row strong').allTextContents()).slice(0, 2), ['Mail (grace)', 'Mail (ada)']);
    for (let i = 0; i < 3; i++) for (const part of ['code', '[data-copy-code]']) {
      const box = await page.locator('.totp-row').nth(i).locator(part).boundingBox();
      const panel = await page.locator('[data-totp-list]').boundingBox();
      assert.ok(box && box.x >= panel.x && box.x + box.width <= panel.x + panel.width + 1, `${part} of row ${i}: ${JSON.stringify(box)}`);
    }
    const code = await page.locator('.totp-row code').first().textContent();
    await press(page, '[data-copy-code]', /^Copied the code for Mail \(grace\)/);
    await page.bringToFront();
    // A new code can come in between.
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    assert.ok(/^\d{6}$/.test(copied) && [code, await page.locator('.totp-row code').first().textContent()].includes(copied), `${copied} is not ${code}`);
    if (width < 600) {
      const widths = await page.locator('[data-entry]').first().evaluate((card) => [...card.querySelectorAll('[data-f]:not([data-f=password])')].map((node) => node.getBoundingClientRect().width / card.clientWidth));
      assert.ok(widths.every((share) => share > 0.8), JSON.stringify(widths));
    }
    for (const field of ['[data-gen-out]', '[data-sign-out]']) assert.ok(await page.locator(field).evaluate((node) => node.getBoundingClientRect().width / node.parentElement.clientWidth) > 0.95, field);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the page is not wider than the window');
  }, { session: { viewport: { width, height }, init: `location.protocol === 'about:' || localStorage.setItem('localkit:preferences', '${JSON.stringify({ theme })}')`, context: { permissions: ['clipboard-read', 'clipboard-write'] } } })),
  vaultCheck('answers are on the screen wherever the button is, and are read out once', async (page) => {
    await create(page);
    for (let i = 0; i < 6; i++) await add(page, { title: `Entry ${i}` });
    const inView = () => page.locator('#tool-widget [role=status]').first().evaluate((node) => {
      const box = node.getBoundingClientRect(), hit = document.elementFromPoint(box.left + 12, box.top + box.height / 2);
      return hit === node || `at ${Math.round(box.top)}`;
    });
    for (const [width, height] of [[1280, 800], [390, 844]]) {
      await page.setViewportSize({ width, height });
      await page.locator('[data-entry]').nth(5).locator('[data-copy-field=password]').scrollIntoViewIfNeeded();
      await clear(page);
      await page.locator('[data-entry]').nth(5).locator('[data-copy-field=password]').click();
      await says(page, /password/);
      assert.equal(await inView(), true, `an entry, ${width}`);
      await page.locator('[data-sign]').scrollIntoViewIfNeeded();
      await press(page, '[data-sign]', /^Generate a key first/);
      assert.equal(await inView(), true, `signing, ${width}`);
      await page.setInputFiles('[data-add-file]', { name: 'big.bin', mimeType: '', buffer: Buffer.alloc(2 * 1024 * 1024 + 1) });
      await says(page, /over 2 MB/);
      assert.equal(await inView(), true, `a file, ${width}`);
      // An open menu lies above the line.
      await page.evaluate(() => scrollTo(0, 0));
      await page.click('[data-menu="Edit"]');
      const item = page.locator('[data-menu-action="add-entry"]');
      assert.ok(await item.evaluate((node) => { const box = node.getBoundingClientRect(); return document.elementFromPoint(box.left + 20, box.top + box.height / 2) === node; }), `the menu, ${width}`);
      await page.keyboard.press('Escape');
    }
    // The dialogs have lines with the same words. While they are closed, nobody hears those.
    const live = await page.evaluate(() => [...document.querySelectorAll('[role=status], [role=alert], [aria-live]')].filter((node) => node.checkVisibility() && /over 2 MB/.test(node.textContent)).length);
    assert.equal(live, 1);
  }),
  {
    tool: 'text-suite',
    name: 'the line with the answers stays on the screen in every Studio',
    async run({ open }) {
      const session = await open({ viewport: { width: 390, height: 600 } });
      for (const id of ['image-editor', 'pdf-suite', 'data-suite', 'video-suite', 'audio-suite', 'text-suite', 'vector-suite', 'document-suite', 'social-suite', 'gif-editor']) {
        const page = await session.openTool(id);
        await page.locator('#tool-widget [role=status]').first().waitFor({ state: 'attached' });
        for (const end of [0, 1e6]) {
          const seen = await page.evaluate(async (y) => {
            const node = document.querySelector('#tool-widget [role=status]');
            node.textContent = 'An answer';
            scrollTo(0, y);
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
            const box = node.getBoundingClientRect();
            return box.top >= 0 && box.bottom <= innerHeight + 1 || `${Math.round(box.top)} to ${Math.round(box.bottom)}`;
          }, end);
          assert.equal(seen, true, `${id}, scrolled ${end ? 'down' : 'up'}`);
        }
      }
    },
  },

  // ---- Small answers
  vaultCheck('empty fields, missing titles, single things and a locked vault get their own sentences', async (page) => {
    for (const action of ['add-entry', 'gen-run', 'gen-copy', 'del-entry', 'undo']) await menu(page, 'Edit', action, /^Unlock the vault first\.$/);
    assert.equal(await page.inputValue('[data-gen-out]'), '');
    // Enter does what the main button of the dialog does.
    await page.click('[data-create-open]');
    await page.fill('[data-new-master]', PASSWORD);
    await page.fill('[data-confirm-master]', PASSWORD);
    await page.keyboard.press('Enter');
    await says(page, /^Vault unlocked\. 0 entries, 0 files, 0 keys\.$/);
    await add(page, { title: '' });
    assert.match(await page.textContent('[data-vault-summary]'), /1 entry · 0 files · 0 keys · selected: entry without a title/);
    await page.evaluate(() => navigator.clipboard.writeText('from before'));
    await press(page, '[data-copy-field=username]', /^There is no username in this entry yet\.$/);
    await press(page, '[data-copy-field=password]', /^There is no password in this entry yet\.$/);
    await press(page, '[data-gen-copy]', /^Generate a password first\.$/);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), 'from before');
    await press(page, '[data-gen-for]', /^New password generated for this entry\.$/);
    await press(page, '[data-gen-fill]', /^Password for this entry set from the generator\.$/);
    const eye = page.locator('[data-show]').first(), input = field(page, 'password');
    for (const shown of ['true', 'false']) {
      await eye.click();
      assert.deepEqual([await eye.getAttribute('aria-label'), await eye.getAttribute('aria-pressed'), await input.getAttribute('type')], ['Show password', shown, shown === 'true' ? 'text' : 'password']);
    }
    await menu(page, 'Vault', 'change-pw');
    await page.fill('[data-change-new]', 'new password 2');
    await page.fill('[data-change-confirm]', 'new password 2');
    await page.keyboard.press('Enter');
    await says(page, /^Master password changed/);
    await press(page, '[data-lock-top]', /^Locked/);
    await unlock(page, 'new password 2', /^Vault unlocked\. 1 entry, 0 files, 0 keys\.$/);
  }, { session: { context: { permissions: ['clipboard-read', 'clipboard-write'] } } }),
  vaultCheck('an old signature and an old answer go when the keys change', async (page) => {
    await create(page);
    const key = async (name) => { await page.fill('[data-key-name]', name); await press(page, '[data-gen-key]', new RegExp('key: ' + name)); };
    const out = page.locator('[data-verify-out]');
    await key('one');
    const signed = await signature(page, 'hello');
    await key('two');
    assert.equal(await page.inputValue('[data-sign-out]'), '');
    await page.fill('[data-verify-message]', 'hello');
    await page.fill('[data-verify-sig]', signed);
    await page.click('[data-verify]');
    await out.filter({ hasText: 'VALID for one' }).waitFor();
    await signature(page, 'hello');
    await press(page, '[data-key-del]', /^Key deleted/);
    assert.equal(await out.textContent(), 'Every key in this vault is tried.');
    // The chosen key is still there, and so is its signature.
    assert.notEqual(await page.inputValue('[data-sign-out]'), '');
    await press(page, '[data-key-del]', /^Key deleted/);
    assert.equal(await page.inputValue('[data-sign-out]'), '');
  }),
  vaultCheck('undo says so when another tab has changed the entry since', async (one, session) => {
    await create(one);
    await add(one);
    const two = await secondTab(session, PASSWORD);
    await field(two, 'title').fill('Changed by tab 2');
    await field(two, 'title').blur();
    await one.waitForFunction(() => document.querySelector('[data-f=title]').value === 'Changed by tab 2', null, { timeout: 15000 });
    await menu(one, 'Edit', 'undo', /^Nothing was undone, because another tab has changed the same part of the vault since\.$/);
    assert.deepEqual(await values(one, 'title'), ['Changed by tab 2']);
    await add(one, { title: 'Mine' });
    await menu(one, 'Edit', 'undo', /^Undone/);
    await menu(one, 'Edit', 'redo', /^Redone/);
    assert.deepEqual(await values(one, 'title'), ['Mine', 'Changed by tab 2']);
  }),
  vaultCheck('a stored file that is damaged is named, and the others still download', async (page) => {
    await create(page);
    await importBackup(page, sealVault({ label: 'Files', entries: [], keys: [], files: [{ id: 'a', name: 'bad.bin', type: '', data: '%%%' }, { id: 'b', name: 'good.txt', type: 'text/plain', data: 'aGVsbG8=' }] }, PASSWORD), PASSWORD, /^Backup imported/);
    assert.deepEqual(await page.evaluate((name) => Object.keys(JSON.parse(localStorage.getItem(name))).sort(), BLOB), ['app', 'data', 'iv', 'line', 'salt', 'v']);
    await press(page, '[data-file-dl=a]', /^bad\.bin is damaged and cannot be downloaded\.$/);
    assert.deepEqual(await saved(page, () => page.click('[data-file-dl=b]')), { name: 'good.txt', text: 'hello' });
  }),
  vaultCheck('generated passwords have a letter of each size, a digit and a symbol', async (page) => {
    await create(page);
    await page.fill('[data-gen-length]', '8');
    const made = await page.evaluate(() => Array.from({ length: 400 }, () => { document.querySelector('[data-gen-run]').click(); return document.querySelector('[data-gen-out]').value; }));
    assert.deepEqual(made.filter((text) => ![/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].every((kind) => kind.test(text))), []);
    await page.locator('[data-gen-symbols]').evaluate((node) => node.click());
    const plain = await page.evaluate(() => Array.from({ length: 400 }, () => { document.querySelector('[data-gen-run]').click(); return document.querySelector('[data-gen-out]').value; }));
    assert.deepEqual(plain.filter((text) => /[^A-Za-z0-9]/.test(text) || ![/[a-z]/, /[A-Z]/, /\d/].every((kind) => kind.test(text))), []);
  }),
  {
    tool: 'password-strength',
    name: 'ordinary passwords in Cyrillic, Greek and other scripts are rated like those in Latin letters',
    async run({ open }) {
      const session = await open();
      for (const password of ['пароль123', 'йцукен123', 'привет123', 'κωδικός123', 'パスワード']) {
        const { text } = await session.runTool('password-strength', { password });
        assert.match(text, /Very weak/, password);
      }
      assert.match((await session.runTool('password-strength', { password: 'жщфлзхбэъцымюгпкчр' })).text, /Strong|Excellent/);
    },
  },
  {
    tool: 'aes-cipher',
    name: 'a short IV is refused with the reason',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const { error } = await session.runTool('aes-cipher', { mode: 'Encrypt GCM', input: 'hello', key: '00'.repeat(32), iv: '01020304' });
      assert.match(error, /shorter than 8 bytes works only on localhost or HTTPS and not with 192-bit keys/);
    },
  },
];
