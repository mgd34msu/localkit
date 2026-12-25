// Running a tool: live updates, chained tools, drafts, and what is stored in the browser.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const library = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').map(({ name, tool }) => ({ name, tool })));
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
const everything = (page) => page.evaluate(() => JSON.stringify({ ...localStorage }));
const form = (page, pane = 0) => page.locator('#tool-form').nth(pane);
const result = (page, pane = 0) => page.locator('#result').nth(pane);
const run = (page, pane = 0) => form(page, pane).locator('#run');
const field = (page, name, pane = 0) => form(page, pane).locator(`[name="${name}"]`);
const type = (locator, words, delay = 200) => locator.pressSequentially(words, { delay });

// Waits until `read` returns something that `accept` likes, and fails with the last value otherwise.
async function until(read, accept, label, timeout = 60000) {
  const end = Date.now() + timeout;
  let value;
  do {
    value = await read();
    if (accept(value)) return value;
    await pause(60);
  } while (Date.now() < end);
  assert.fail(`${label}; last seen: ${JSON.stringify(value)?.slice(0, 300)}`);
}
const shows = (page, pane, pattern) => until(() => result(page, pane).innerText(), (text) => pattern.test(text), `pane ${pane} does not show ${pattern}`);
const idle = (page, pane = 0) => until(() => form(page, pane).getAttribute('aria-busy'), (busy) => busy === null, `pane ${pane} stays busy`);
const linkWorks = (page, pane) => result(page, pane).locator('a.download-link').first().evaluate((link) => fetch(link.href).then((r) => r.text(), () => 'DEAD'));

export const checks = [
  {
    tool: 'word-counter',
    name: 'LK-006 typing in a live tool leaves Your Files alone, pressing Run adds one entry',
    async run({ open, fixtures }) {
      const files = await fixtures();
      const { page, runTool, openTool } = await open();
      await runTool('pdf-merge', { files: [join(files, 'document.pdf'), join(files, 'sample.pdf')] });
      const before = await until(() => library(page), (list) => list.some((entry) => entry.name === 'merged.pdf'), 'merged.pdf is not in Your Files');
      await openTool('word-counter');
      await type(field(page, 'input'), 'one two three four');
      await shows(page, 0, /Words\s*4/);
      await pause(300);
      assert.deepEqual(await library(page), before);
      await openTool('loan-calculator');
      await shows(page, 0, /Monthly payment/);
      await pause(300);
      assert.deepEqual(await library(page), before);
      await openTool('word-counter');
      await field(page, 'input').fill('five words are typed here');
      await run(page).click();
      await until(() => library(page), (list) => list.length === before.length + 1 && list[0].name === 'word-counter-result.txt', 'Run does not add one entry');
    },
  },
  {
    tool: 'lowercase',
    name: 'LK-006 choosing tools under Send output to adds nothing to Your Files until Run is pressed',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('lowercase');
      await field(page, 'input').fill('Some Text');
      await shows(page, 0, /some text/);
      const next = page.locator('[data-send-output]').first();
      await next.selectOption('word-counter');
      await shows(page, 1, /Words\s*2/);
      const passed = new Set();
      for (let step = 0; step < 6; step++) {
        const before = await next.inputValue();
        await next.press('ArrowDown');
        const id = await until(() => next.inputValue(), (value) => value !== before, 'the arrow key chooses nothing');
        await until(() => field(page, 'input', 1).inputValue(), (value) => value === 'some text', `${id} does not get the text`);
        await pause(250);
        passed.add(await page.locator('.second-tool h1').innerText());
      }
      assert.equal(passed.size, 6);
      await next.selectOption('uppercase');
      await shows(page, 1, /SOME TEXT/);
      await pause(300);
      assert.deepEqual(await library(page), []);
      await run(page).click();
      await until(async () => (await library(page)).map((entry) => entry.tool).sort().join(), (tools) => tools === 'lowercase,uppercase', 'Run does not keep both results');
    },
  },
  {
    tool: 'pdf-presentation',
    name: 'LK-006 turning the pages of a PDF presentation adds nothing to Your Files',
    async run({ open, fixtures }) {
      const files = await fixtures();
      const { page, runTool, openTool } = await open();
      await runTool('pdf-merge', { files: [join(files, 'document.pdf'), join(files, 'sample.pdf')] });
      await until(() => library(page), (list) => list.some((entry) => entry.name === 'merged.pdf'), 'merged.pdf is not in Your Files');
      await openTool('pdf-presentation');
      await field(page, 'files').setInputFiles(join(files, 'document.pdf'));
      await run(page).click();
      const at = (number) => until(() => page.locator('.presentation-controls span').innerText(), (text) => text.startsWith(`Page ${number} of 3`), `page ${number} is not shown`);
      await at(1);
      const before = await until(() => library(page), (list) => list[0].tool === 'pdf-presentation' && list.length === 2, 'Run is not kept');
      await pause(300);
      await page.locator('[data-next]').click();
      await at(2);
      await page.locator('[data-next]').press('ArrowRight');
      await at(3);
      await page.locator('[data-prev]').click();
      await at(2);
      await pause(400);
      assert.deepEqual(await library(page), before);
      assert.ok(await page.locator('[data-run-history]').count() <= 2, 'every page is an entry in Run history');
    },
  },
  {
    tool: 'pdf-presentation',
    name: 'LK-318 restoring an earlier page of a PDF presentation also sets the page field and the buttons',
    async run({ open, fixtures }) {
      const { page, openTool } = await open();
      await openTool('pdf-presentation');
      await field(page, 'files').setInputFiles(join(await fixtures(), 'document.pdf'));
      await run(page).click();
      const at = async (number) => {
        await until(() => page.locator('.presentation-controls span').innerText(), (text) => text === `Page ${number} of 3`, `the label does not say page ${number}`);
        await shows(page, 0, new RegExp(`Page\\s+${number}\\s`));
        assert.equal(await field(page, 'page').inputValue(), String(number));
        assert.deepEqual([await page.locator('[data-prev]').isDisabled(), await page.locator('[data-next]').isDisabled()], [number === 1, number === 3]);
      };
      await at(1);
      for (const number of [2, 3]) { await page.locator('[data-next]').click(); await at(number); }
      await page.locator('[data-run-history]').last().click();
      await at(1);
      await page.locator('[data-next]').click();
      await at(2);
    },
  },
  {
    tool: 'pdf-protect',
    name: 'LK-042 recipe passwords are hidden, never stored, and asked for when the recipe runs',
    async run({ open, fixtures }) {
      const files = await fixtures();
      const { page, origin } = await open();
      await page.goto(`${origin}/#/recipes`);
      await page.locator('[data-step-tool="0"]').selectOption('pdf-protect');
      await page.locator('.recipe-step-values summary').click();
      const secret = page.locator('[data-step-field="0:newKey"]');
      assert.equal(await secret.getAttribute('type'), 'password');
      await type(secret, 'hunter22xx', 20);
      await page.locator('[data-recipe-draft-name]').fill('Lock it');
      assert.ok(!(await everything(page)).includes('hunter22xx'), 'the password is stored while it is typed');
      await page.locator('[data-recipe-save]').click();
      await until(() => page.locator('.recipe-row').allInnerTexts(), (rows) => rows.some((row) => row.includes('Lock it')), 'the recipe is not saved');
      assert.ok(!(await everything(page)).includes('hunter22xx'), 'the password is stored in the recipe');
      await page.reload();
      await page.locator('#recipe-files').setInputFiles(join(files, 'document.pdf'));
      await page.locator('.recipe-row', { hasText: 'Lock it' }).locator('[data-recipe-run]').click();
      const dialog = page.getByRole('dialog', { name: /password/i });
      await dialog.locator('input[type="password"]').first().fill('hunter22xx');
      await page.keyboard.press('Enter');
      const link = page.locator('#recipe-result a[download$=".pdf"]').first();
      await link.waitFor();
      const bytes = await link.evaluate((node) => fetch(node.href).then((r) => r.arrayBuffer()).then((data) => [...new Uint8Array(data)]));
      const saved = join(files, 'recipe-protected.pdf');
      await writeFile(saved, Buffer.from(bytes));
      assert.match(execFileSync('pdftotext', ['-upw', 'hunter22xx', saved, '-'], { encoding: 'utf8' }), /My test record/);
      assert.throws(() => execFileSync('pdftotext', [saved, '-'], { stdio: 'pipe' }), 'the PDF opens without a password');
      assert.ok(!(await everything(page)).includes('hunter22xx'));
    },
  },
  {
    tool: 'pdf-protect',
    name: 'LK-042 a recipe saved by 1.1.0 with a password still opens, and the password leaves browser storage',
    async run({ open }) {
      const step = { id: 'pdf-protect', values: { password: '', newKey: 'old-recipe-pass', owner: '' }, kind: 'auto' };
      const recipe = { id: 'custom-1', title: 'Old lock', text: 'Protect PDF', steps: [step], glyph: 'cyan', icon: 'layers' };
      const { page, origin } = await open();
      await page.goto(origin + '/healthz');
      await page.evaluate(({ recipe, step }) => {
        localStorage.setItem('localkit:preferences', JSON.stringify({ theme: 'light', recipes: [recipe] }));
        localStorage.setItem('localkit:recipe-draft', JSON.stringify({ name: 'Old lock', steps: [step] }));
        localStorage.setItem('localkit:p:work:preferences', JSON.stringify({ recipes: [recipe] }));
      }, { recipe, step });
      await page.goto(`${origin}/#/recipes`);
      const row = page.locator('.recipe-row', { hasText: 'Old lock' });
      await row.waitFor();
      assert.ok(!(await everything(page)).includes('old-recipe-pass'));
      assert.equal((await stored(page, 'preferences')).theme, 'light');
      await row.locator('[data-recipe-run]').click();
      await page.getByRole('dialog', { name: /password/i }).waitFor();
    },
  },
  {
    tool: 'unit-converter',
    name: 'LK-048 an answer for earlier input disappears when the new input is rejected',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('unit-converter');
      await shows(page, 0, /Kilometer\s*0\.001/);
      await field(page, 'from').selectOption('Weight/Pound');
      const text = await until(() => result(page).innerText(), (value) => !/0\.001/.test(value), 'the old answer stays');
      assert.match(text, /same category/);
      await field(page, 'to').selectOption('Weight/Kilogram');
      await shows(page, 0, /Kilogram\s*0\.45359237/);
      await openTool('roman-numerals');
      await shows(page, 0, /MMXXVI/);
      await field(page, 'input').fill('zebra');
      assert.match(await until(() => result(page).innerText(), (value) => !/MMXXVI/.test(value), 'the old numeral stays'), /Roman numeral/);
      assert.equal(await page.locator('[data-action="copy"]').first().isVisible(), false);
    },
  },
  {
    tool: 'loan-calculator',
    name: 'LK-048 a value outside the allowed range is named instead of keeping the old figures',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('loan-calculator');
      await shows(page, 0, /212\.13/);
      await field(page, 'principal').fill('-5000');
      const text = await until(() => result(page).innerText(), (value) => !/212\.13/.test(value), 'the old figures stay');
      assert.match(text, /amount/i);
      assert.equal(await page.evaluate(() => document.activeElement.name), 'principal');
      await field(page, 'principal').fill('20000');
      await shows(page, 0, /212\.13/);
    },
  },
  {
    tool: 'bip39-seed',
    name: 'LK-049 recovery phrases, keys and plaintext are not kept as drafts, presets or links',
    async run({ open }) {
      const { page, openTool, context, origin } = await open();
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin }).catch(() => {});
      const typed = {
        'bip39-seed': { input: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' },
        'bip39-validator': { input: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong' },
        'mnemonic-backup-sheet': { input: 'zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong', title: 'My sheet' },
        'shamir-secret-sharing': { secret: 'my master secret' },
        'aes-cipher': { key: '00112233445566778899aabbccddeeff', input: 'attack at noon' },
        'encrypt-text': { input: 'plain secret text' },
        'rc4-cipher': { key: 'rivest-key' },
        'openpgp-tool': { input: 'pgp plain message' },
        'env-studio': { input: 'DB_PASSWORD=swordfish-env' },
      };
      for (const [id, values] of Object.entries(typed)) {
        await openTool(id);
        for (const [name, value] of Object.entries(values)) await field(page, name).fill(value);
        await pause(500);
      }
      await openTool('mnemonic-backup-sheet');
      assert.equal(await field(page, 'title').inputValue(), 'My sheet', 'other fields are still restored');
      const kept = await everything(page);
      for (const values of Object.values(typed)) for (const [name, value] of Object.entries(values)) if (name !== 'title') assert.ok(!kept.includes(value), `stored: ${value}`);
      await field(page, 'input').fill('zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong');
      await page.evaluate(() => { window.prompt = () => 'Sheet preset'; });
      await page.locator('[data-action="save-preset"]').click();
      await until(() => stored(page, 'presets'), (presets) => presets?.['mnemonic-backup-sheet']?.['Sheet preset'], 'the preset is not saved');
      assert.equal((await stored(page, 'presets'))['mnemonic-backup-sheet']['Sheet preset'].title, 'My sheet');
      assert.ok(!(await everything(page)).includes('zoo zoo'), 'the preset holds the phrase');
      await page.locator('[data-action="copy-link"]').click();
      const link = await until(() => page.evaluate(() => navigator.clipboard.readText()), (text) => text.includes('?d='), 'no link was copied');
      assert.ok(!Buffer.from(link.split('?d=')[1], 'base64url').toString().includes('zoo zoo'), 'the link holds the phrase');
    },
  },
  {
    tool: 'aes-cipher',
    name: 'LK-049 secrets that 1.1.0 stored in drafts and presets are removed, everything else stays',
    async run({ open }) {
      const { page, origin, openTool } = await open();
      await page.goto(origin + '/healthz');
      await page.evaluate(() => {
        const put = (key, value) => localStorage.setItem('localkit:' + key, JSON.stringify(value));
        put('draft:aes-cipher', { mode: 'Encrypt', input: 'old plain text', key: 'aabbccddeeff00112233445566778899', iv: '000102' });
        put('draft:word-counter', { input: 'an ordinary draft' });
        put('p:work:draft:bip39-seed', { input: 'legal winner thank year wave sausage worth useful legal winner thank yellow' });
        put('presets', { 'aes-cipher': { Mine: { key: 'aabbccddeeff00112233445566778899', iv: '000102' } }, 'case-converter': { Title: { style: 'title-case' } } });
      });
      await openTool('aes-cipher');
      const kept = await everything(page);
      assert.ok(!kept.includes('aabbccddeeff00112233445566778899') && !kept.includes('old plain text') && !kept.includes('legal winner'), kept);
      assert.equal(await field(page, 'iv').inputValue(), '000102');
      assert.deepEqual(await page.locator('#preset-select option').allInnerTexts(), ['Choose a preset…', 'Mine']);
      assert.deepEqual((await stored(page, 'presets'))['case-converter'], { Title: { style: 'title-case' } });
      await openTool('word-counter');
      assert.equal(await field(page, 'input').inputValue(), 'an ordinary draft');
    },
  },
  {
    tool: 'json-formatter',
    name: 'LK-050 each chained tool restores and saves its own draft',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('json-minifier');
      await field(page, 'input').fill('{"SECOND":"old draft"}');
      await pause(500);
      await openTool('json-formatter');
      await field(page, 'input').fill('{"FIRST":"important"}');
      await page.locator('[data-send-output]').selectOption('json-minifier');
      await field(page, 'input', 1).waitFor();
      await pause(200);
      assert.equal(await field(page, 'input').inputValue(), '{"FIRST":"important"}');
      assert.equal(await field(page, 'input', 1).inputValue(), '{"SECOND":"old draft"}');
      await field(page, 'input', 1).fill('{"typed":"pane two"}');
      await pause(500);
      assert.equal((await stored(page, 'draft:json-minifier')).input, '{"typed":"pane two"}');
      assert.equal((await stored(page, 'draft:json-formatter')).input, '{"FIRST":"important"}');
    },
  },
  {
    tool: 'password-generator',
    name: 'LK-305 generated passwords and keys are not kept, and a switch stops keeping results',
    async run({ open }) {
      const { page, runTool, openTool, origin } = await open();
      const files = () => page.evaluate(async () => {
        const names = [];
        for await (const name of (await navigator.storage.getDirectory()).keys()) names.push(name);
        return names;
      });
      for (const id of ['password-generator', 'ssh-key-generator', 'bip39-generator', 'basic-auth-header', 'csr-generator', 'wireguard-generator']) await runTool(id);
      await pause(400);
      assert.deepEqual(await library(page), []);
      assert.deepEqual(await files(), []);
      await runTool('word-counter', { input: 'kept by default' });
      await until(() => library(page), (list) => list.length === 1, 'an ordinary result is not kept');
      await page.goto(`${origin}/#/settings`);
      const keep = page.locator('[data-preference="keepResults"]');
      assert.equal(await keep.isChecked(), true);
      await page.locator('label.switch', { has: keep }).click();
      await runTool('uppercase', { input: 'not kept' });
      await openTool('case-converter');
      await pause(400);
      assert.equal((await library(page)).length, 1);
      await page.goto(`${origin}/#/privacy`);
      const text = await page.locator('main').innerText();
      assert.match(text, /results/i);
      assert.doesNotMatch(text, /File copies are optional and can be cleared in Settings/);
    },
  },
  {
    tool: 'password-generator',
    name: 'LK-305 what a password tool passes on is not stored by the next tool either',
    async run({ open }) {
      const { page, openTool, context, origin } = await open();
      await openTool('password-generator?chain=word-counter');
      await run(page).click();
      await shows(page, 1, /Words/);
      const [password] = (await result(page).locator('.text-output').innerText()).split('\n');
      assert.ok((await field(page, 'input', 1).inputValue()).includes(password));
      await field(page, 'input', 1).press('End');
      await type(field(page, 'input', 1), ' x', 20);
      await run(page, 1).click();
      await pause(700);
      assert.deepEqual(await library(page), []);
      assert.equal(await stored(page, 'draft:word-counter'), null);
      const second = page.locator('.second-tool');
      await page.evaluate(() => { window.prompt = () => 'Mine'; });
      await second.locator('[data-action="save-preset"]').click();
      await until(() => page.locator('#notice').innerText(), (text) => /Preset saved without: Input/.test(text), 'the message does not say what is left out');
      assert.deepEqual((await stored(page, 'presets'))['word-counter'].Mine, {});
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin }).catch(() => {});
      await second.locator('[data-action="copy-link"]').click();
      const link = await until(() => page.evaluate(() => navigator.clipboard.readText()), (text) => text.includes('?d='), 'no link was copied');
      assert.deepEqual(JSON.parse(Buffer.from(link.split('?d=')[1], 'base64url').toString()), {});
      await result(page).locator('..').locator('[data-action="send-to"]').click();
      await page.locator('[data-send-to][data-kind="text"]').first().click();
      await until(() => page.evaluate((text) => [...document.querySelectorAll('#tool-form textarea')].some((area) => area.value.includes(text)), password), Boolean, 'Send result to another tool passes nothing on');
      await page.locator('#tool-form textarea').first().press('End');
      await page.keyboard.type(' y');
      await pause(500);
      assert.ok(!(await everything(page)).includes(JSON.stringify(password).slice(1, -1)), 'the password is stored as a draft');
      await page.evaluate(() => localStorage.setItem('localkit:your-files', JSON.stringify([{ id: 'a', name: 'id_ed25519', tool: 'ssh-key-generator', toolName: 'SSH Key Generator', time: 1, size: 3, mime: 'text/plain', text: 'key' }])));
      await page.evaluate(() => { location.hash = '#/gallery'; });
      assert.match(await until(() => page.locator('#main').innerText(), (text) => /id_ed25519/.test(text), 'the earlier file is gone'), /One file here comes from tools that make or decrypt passwords/);
    },
  },
  {
    tool: 'password-generator',
    name: 'LK-305 a Studio does not autosave what a password tool passes on, and keeps saving everything else',
    async run({ open }) {
      const { page, openTool } = await open();
      const editor = page.locator('#tool-widget textarea').first();
      await openTool('password-generator?chain=text-suite');
      await editor.waitFor();
      await editor.fill('my own notes');
      await run(page).click();
      await until(() => editor.inputValue(), (text) => text.length > 30, 'Text Studio does not open the passwords');
      const [password] = (await editor.inputValue()).split('\n');
      assert.match(await page.locator('.second-tool').innerText(), /Autosave is off, because Text Studio was given the result of a tool for passwords, keys or encrypted data/);
      await editor.press('End');
      await type(editor, ' more', 40);
      await pause(2500);
      await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      const kept = await everything(page);
      assert.ok(!kept.includes(JSON.stringify(password).slice(1, -1)), 'the password is stored');
      assert.ok(kept.includes('my own notes'), 'what was edited before is lost');
      await openTool('text-suite');
      await until(() => editor.inputValue(), (text) => text === 'my own notes', 'the earlier work is not restored');
      await editor.fill('later work');
      await until(() => everything(page), (text) => text.includes('later work'), 'the Studio no longer saves');
      assert.equal(await page.locator('#main .not-kept').count(), 0);
    },
  },
  {
    tool: 'privacy',
    name: 'LK-305 the Privacy page names what Settings can switch off',
    async run({ open }) {
      const { page, origin } = await open();
      await page.goto(`${origin}/#/privacy`);
      const text = await page.locator('main').innerText();
      assert.match(text, /In Settings you can switch off tool results, tool inputs, recent files and file copies, clear the history, and erase everything\./);
      assert.match(text, /the work you have open in a Studio/);
      await page.goto(`${origin}/#/settings`);
      for (const name of ['keepResults', 'drafts', 'remember', 'copies']) assert.equal(await page.locator(`input[data-preference="${name}"]`).count(), 1, name);
      for (const action of ['clear-history', 'erase']) assert.equal(await page.locator(`[data-action="${action}"]`).count(), 1, action);
    },
  },
  {
    tool: 'markdown-preview',
    name: 'LK-313 a result that is only a file is passed on as its content, not its name',
    async run({ open }) {
      const { page, origin, openTool } = await open();
      const text = '# Title\n\nOne two three four five six seven eight nine ten.';
      await openTool('markdown-preview?chain=word-counter');
      await field(page, 'input').fill(text);
      await run(page).click();
      const input = await until(() => field(page, 'input', 1).inputValue(), (value) => value !== '', 'nothing was passed on');
      assert.match(input, /<h1\b[^>]*>Title<\/h1>/);
      assert.match(input, /nine ten/);
      await page.goto(`${origin}/#/recipes`);
      await page.locator('[data-step-tool="0"]').selectOption('markdown-preview');
      await page.locator('[data-recipe-add-step]').click();
      await page.locator('[data-step-tool="1"]').selectOption('word-counter');
      await page.locator('#recipe-input').fill(text);
      await page.locator('[data-recipe-run-draft]').click();
      const count = await until(() => page.locator('#recipe-result').innerText(), (value) => /Words/.test(value), 'the recipe shows no count');
      assert.ok(Number(count.match(/Words\s+(\d+)/)[1]) > 10, count);
    },
  },
  {
    tool: 'image-convert',
    name: 'LK-313 a recipe step that gets nothing usable says so',
    async run({ open, fixtures }) {
      const { page, origin } = await open();
      await page.goto(`${origin}/#/recipes`);
      await page.locator('[data-step-tool="0"]').selectOption('video-trim');
      await page.locator('[data-recipe-add-step]').click();
      await page.locator('[data-step-tool="1"]').selectOption('word-counter');
      await page.locator('#recipe-files').setInputFiles(join(await fixtures(), 'video.mp4'));
      await page.locator('[data-recipe-run-draft]').click();
      const log = await until(() => page.locator('#recipe-log').innerText(), (value) => /Failed|Done/.test(value), 'the recipe does not end');
      assert.match(log, /Failed: Step 2 \(Word Counter\) needs text/);
    },
  },
  {
    tool: 'image-convert',
    name: 'LK-313 figures about a picture or PDF are not passed on as if they were its text',
    async run({ open, fixtures }) {
      const files = await fixtures();
      const { page, openTool, origin } = await open();
      for (const [id, name] of [['word-counter', 'Word Counter'], ['json-formatter', 'JSON Formatter']]) {
        await openTool('image-convert?chain=' + id);
        await field(page, 'files').setInputFiles(join(files, 'chart.png'));
        const before = await field(page, 'input', 1).inputValue();
        await run(page).click();
        await shows(page, 1, new RegExp(`^\\s*Image Converter passed on no text or file that ${name} can use\\.\\s*$`));
        assert.equal(await field(page, 'input', 1).inputValue(), before);
      }
      // Figures without a file are the whole result.
      await openTool('loan-calculator?chain=word-counter');
      await run(page).click();
      await until(() => field(page, 'input', 1).inputValue(), (text) => /Monthly payment: 212\.13/.test(text), 'the figures of a calculator are not passed on');
      await page.goto(`${origin}/#/recipes`);
      await page.locator('[data-step-tool="0"]').selectOption('pdf-compress');
      await page.locator('[data-recipe-add-step]').click();
      await page.locator('[data-step-tool="1"]').selectOption('keyword-extractor');
      await page.locator('#recipe-files').setInputFiles(join(files, 'document.pdf'));
      await page.locator('[data-recipe-run-draft]').click();
      const log = await until(() => page.locator('#recipe-log').innerText(), (value) => /Failed|Done/.test(value), 'the recipe does not end');
      assert.match(log, /Failed: Step 2 \(Keyword Extractor\) needs text, but step 1 passed on only files/);
    },
  },
  {
    tool: 'json-formatter',
    name: 'LK-318 each chained tool keeps its own download link, buttons and history',
    async run({ open }) {
      const init = () => {
        window.showSaveFilePicker = async () => ({ createWritable: async () => ({ write: async (blob) => { window.saved = await blob.text(); }, close: async () => {} }) });
      };
      const { page, openTool } = await open({ init });
      await openTool('json-formatter?chain=json-minifier');
      await field(page, 'input').fill('{"FIRST":1}');
      await run(page).click();
      await shows(page, 0, /"FIRST": 1/);
      await idle(page);
      await until(() => form(page, 1).locator('[data-selected]').innerText(), (text) => /data\.json/.test(text), 'the file did not reach the second tool');
      const own = await linkWorks(page, 0);
      assert.match(own, /"FIRST": 1/);
      await run(page, 1).click();
      await shows(page, 1, /\{"FIRST":1\}/);
      assert.equal(await linkWorks(page, 0), own);
      assert.match(await linkWorks(page, 1), /\{"FIRST":1\}/);
      await result(page).locator('[data-action="save-back"]').click();
      assert.equal(await until(() => page.evaluate(() => window.saved), Boolean, 'nothing was saved'), own);
      for (const action of ['copy', 'copy-rich', 'qr-result']) assert.deepEqual(await page.locator(`[data-action="${action}"]`).evaluateAll((all) => all.map((button) => !button.hidden)), [true, true], action);
      await field(page, 'input').fill('{"FIRST":2}');
      await run(page).click();
      await shows(page, 0, /"FIRST": 2/);
      const history = page.locator('#run-history').first().locator('[data-run-history]');
      await until(() => history.count(), (count) => count === 2, 'the first tool does not have two runs in its history');
      await history.nth(1).click();
      await shows(page, 0, /"FIRST": 1/);
    },
  },
  {
    tool: 'case-converter',
    name: 'LK-318 the buttons above a chained tool act on that tool',
    async run({ open }) {
      const { page, openTool, context, origin } = await open();
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin }).catch(() => {});
      await openTool('lowercase?chain=case-converter');
      const second = page.locator('.second-tool');
      await field(page, 'input').fill('First Text');
      await field(page, 'input', 1).fill('second text');
      await field(page, 'style', 1).selectOption('title-case');
      await page.evaluate(() => { window.prompt = () => 'Mine'; });
      await second.locator('[data-action="save-preset"]').click();
      await until(() => stored(page, 'presets'), Boolean, 'no preset was saved');
      const presets = await stored(page, 'presets');
      assert.deepEqual(Object.keys(presets), ['case-converter']);
      assert.equal(presets['case-converter'].Mine.style, 'title-case');
      await second.locator('[data-action="copy-link"]').click();
      assert.match(await until(() => page.evaluate(() => navigator.clipboard.readText()), (text) => text.includes('?d='), 'no link was copied'), /#\/tool\/case-converter\?d=/);
      await second.locator('[data-action="pin-tool"]').click();
      assert.deepEqual((await stored(page, 'preferences')).pinnedTools, ['case-converter']);
      await second.locator('[data-action="reset-tool"]').click();
      await until(() => field(page, 'input', 1).inputValue(), (value) => value !== 'second text', 'the second tool is not reset');
      assert.equal(await field(page, 'input').inputValue(), 'First Text');
      await second.locator('#preset-select').selectOption('Mine');
      assert.equal(await field(page, 'style', 1).inputValue(), 'title-case');
      await page.goto('about:blank');
      await page.goto(origin + '/#/');
      await page.locator('#universal-drop').evaluate((node) => {
        const dataTransfer = new DataTransfer();
        dataTransfer.items.add(new File(['# My notes some words here'], 'notes.md', { type: 'text/markdown' }));
        node.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
      });
      const preview = () => until(() => page.locator('[data-drop-preview]').innerText(), (text) => text === '"# My notes some words here"', 'the banner does not show the start of the dropped file');
      await preview();
      await page.locator('[data-action="reset-tool"]').click();
      await preview();
    },
  },
  {
    tool: 'case-converter',
    name: 'LK-329 a preset can be chosen again right after it was saved',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('case-converter');
      await field(page, 'input').fill('some words');
      await field(page, 'style').selectOption('pascal-case');
      await shows(page, 0, /SomeWords/);
      await page.evaluate(() => { window.prompt = () => 'Mine'; });
      await page.locator('[data-action="save-preset"]').click();
      await until(() => page.locator('#preset-select option').allInnerTexts(), (names) => names.includes('Mine'), 'the preset is not listed');
      assert.equal(await field(page, 'input').inputValue(), 'some words');
      assert.match(await result(page).innerText(), /SomeWords/, 'saving a preset clears the result');
      await field(page, 'style').selectOption('snake-case');
      await page.locator('#preset-select').focus();
      await page.keyboard.press('M');
      await until(() => field(page, 'style').inputValue(), (value) => value === 'pascal-case', 'choosing the preset again does nothing');
    },
  },
  {
    tool: 'lowercase',
    name: 'LK-318 Print prints the tool it belongs to',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('lowercase?chain=uppercase');
      await field(page, 'input').fill('Some Words');
      await run(page).click();
      await field(page, 'input', 1).fill('some words');
      await run(page, 1).click();
      await shows(page, 1, /SOME WORDS/);
      await page.evaluate(() => { window.print = () => {}; });
      await page.emulateMedia({ media: 'print' });
      const printed = async (pane) => {
        await page.locator('[data-action="print-result"]').nth(pane).evaluate((button) => button.click());
        const words = await page.locator('#main').innerText();
        await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
        return ['some words', 'SOME WORDS'].filter((text) => words.includes(text));
      };
      assert.deepEqual(await printed(1), ['SOME WORDS']);
      assert.deepEqual(await printed(0), ['some words']);
    },
  },
  {
    tool: 'image-convert',
    name: 'LK-319 a chained Studio opens the file that the first tool makes',
    timeout: 90000,
    async run({ open, fixtures }) {
      const files = await fixtures();
      const { page, openTool } = await open();
      await openTool('image-convert');
      const targets = await page.locator('[data-send-output] option').evaluateAll((all) => all.map((option) => option.value));
      for (const id of ['barcode-scanner', 'image-editor', 'pdf-suite', 'data-suite', 'gif-editor', 'image-resize', 'word-counter']) assert.ok(targets.includes(id), id);
      for (const id of ['stopwatch', 'snake-game', 'world-clock', 'metronome', 'vault-suite']) assert.ok(!targets.includes(id), id);
      await field(page, 'files').setInputFiles(join(files, 'chart.png'));
      await page.locator('[data-send-output]').selectOption('image-editor');
      const second = page.locator('.second-tool');
      await second.locator('input[data-open]').waitFor({ state: 'attached' });
      await run(page).click();
      await until(() => second.innerText(), (text) => /384\s*[×x]\s*256/.test(text), 'the editor does not show the 384 x 256 image');
      await openTool('images-to-pdf?chain=pdf-suite');
      await field(page, 'files').setInputFiles(join(files, 'chart.png'));
      await second.locator('input[data-open]').waitFor({ state: 'attached' });
      await run(page).click();
      await until(() => second.innerText(), (text) => /1 page/i.test(text) && !/No pages/.test(text), 'PDF Studio does not show the page');
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-319 a Studio keeps the saved work when it is chosen under Send output to, and offers the result',
    async run({ open }) {
      const { page, openTool } = await open();
      const editor = page.locator('#tool-widget textarea').first();
      const offer = page.locator('.second-tool [data-offer]');
      const saved = async (words) => assert.match(JSON.stringify(await until(() => stored(page, 'autosave-text'), Boolean, 'nothing is saved')), words);
      await openTool('text-suite');
      await editor.fill('MY NOTES');
      await until(() => stored(page, 'autosave-text'), (work) => /MY NOTES/.test(JSON.stringify(work)), 'the Studio does not save');
      await openTool('lowercase');
      await field(page, 'input').fill('Some Text');
      await shows(page, 0, /some text/);
      await page.locator('[data-send-output]').first().selectOption('text-suite');
      assert.match(await offer.innerText(), /^The result of lowercase is not open here yet\. Opening it can replace what is in Text Studio\./);
      await field(page, 'input').fill('Other Text');
      await shows(page, 0, /other text/);
      await pause(1800);
      assert.equal(await editor.inputValue(), 'MY NOTES');
      await saved(/MY NOTES/);
      await offer.getByRole('button').press('Enter');
      await until(() => editor.inputValue(), (text) => text === 'other text', 'the button does not open the result');
      assert.equal(await offer.count(), 0);
      await page.keyboard.press('Tab');
      assert.ok(await page.evaluate(() => document.querySelector('.second-tool #tool-widget').contains(document.activeElement)), 'the keyboard focus is lost');
      await field(page, 'input').fill('Third Text');
      await offer.waitFor();
      await run(page).click();
      await until(() => editor.inputValue(), (text) => text === 'third text', 'Run does not open the result');
      assert.equal(await offer.count(), 0);
      // A result that has gone, and one that the Studio cannot open, are not offered.
      await openTool('roman-numerals?chain=text-suite');
      await offer.waitFor();
      await field(page, 'input').fill('zebra');
      await offer.waitFor({ state: 'detached' });
      await page.locator('[data-send-output]').first().selectOption('image-editor');
      await field(page, 'input').fill('5');
      await until(() => offer.innerText(), (text) => text === 'Image Editor cannot open the result of Roman Numeral Converter.', 'no message');
    },
  },
  {
    tool: 'barcode-scanner',
    name: 'LK-319 Barcode Scanner reads the picture that the tool before it makes',
    async run({ open, fixtures }) {
      const init = () => {
        window.BarcodeDetector = class { async detect(picture) { return [{ rawValue: `${picture.width} x ${picture.height}`, format: 'qr_code' }]; } };
      };
      const { page, openTool } = await open({ init });
      await openTool('image-convert?chain=barcode-scanner');
      await field(page, 'files').setInputFiles(join(await fixtures(), 'chart.png'));
      await run(page).click();
      await until(() => page.locator('.second-tool [data-results]').innerText(), (text) => /384 x 256/.test(text), 'the scanner does not get the picture');
    },
  },
  {
    tool: 'decrypt-file',
    name: 'LK-319 a decrypted picture reaches Image Editor, which does not store it',
    async run({ open, fixtures }) {
      const files = await fixtures();
      const { page, openTool, runTool } = await open();
      const [locked] = (await runTool('encrypt-file', { files: join(files, 'chart.png'), secret: 'pass word 1' })).files;
      await writeFile(join(files, locked.name), locked.bytes);
      await openTool('decrypt-file?chain=image-editor');
      const second = page.locator('.second-tool');
      await second.locator('input[data-open]').waitFor({ state: 'attached' });
      await field(page, 'files').setInputFiles(join(files, locked.name));
      await field(page, 'secret').fill('pass word 1');
      await run(page).click();
      await until(() => second.innerText(), (text) => /384\s*[×x]\s*256/.test(text), 'the editor does not show the 384 x 256 image');
      await pause(2500);
      assert.equal(await stored(page, 'autosave-image'), null);
      assert.deepEqual(await page.evaluate(async () => {
        const names = [];
        for await (const name of (await navigator.storage.getDirectory()).keys()) if (name.includes('autosave')) names.push(name);
        return names;
      }), []);
    },
  },
  {
    tool: 'markdown-to-html',
    name: 'LK-324 text from another tool replaces a chosen file that would be read instead',
    async run({ open, fixtures }) {
      const files = await fixtures();
      const { page, openTool } = await open();
      const own = join(files, 'own.md');
      await writeFile(own, '# Own file');
      await openTool('lowercase?chain=markdown-to-html');
      await field(page, 'files', 1).setInputFiles(own);
      await field(page, 'input').fill('NEW TEXT FROM FIRST');
      await run(page).click();
      await shows(page, 1, /<p>new text from first<\/p>/);
      assert.equal(await form(page, 1).locator('[data-selected]').innerText(), '');
      assert.match(await page.locator('#notice').innerText(), /Markdown to HTML now uses the text from lowercase instead of own\.md\./);
      await field(page, 'files', 1).setInputFiles(own);
      await shows(page, 1, /<h1\b[^>]*>Own file<\/h1>/);
      // A logo belongs to the text and stays.
      await openTool('lowercase?chain=logo-qr-generator');
      await field(page, 'files', 1).setInputFiles(join(files, 'chart.png'));
      await field(page, 'input').fill('HELLO');
      await run(page).click();
      await until(() => field(page, 'input', 1).inputValue(), (text) => text === 'hello', 'the text is not passed on');
      assert.match(await form(page, 1).locator('[data-selected]').innerText(), /chart\.png/);
      // So do the files of a LaTeX project, and a message says which text is used.
      await writeFile(join(files, 'main.tex'), 'x');
      await openTool('lowercase?chain=latex-editor');
      await field(page, 'files', 1).setInputFiles([join(files, 'main.tex'), join(files, 'chart.png')]);
      await field(page, 'input').fill('HELLO');
      await run(page).click();
      await until(() => page.locator('#notice').innerText(), (text) => /LaTeX.* uses main\.tex, not the text from lowercase/.test(text), 'no message');
      assert.match(await form(page, 1).locator('[data-selected]').innerText(), /main\.tex[^]*chart\.png/);
    },
  },
  {
    tool: 'mortgage-calculator',
    name: 'LK-321 a cleared number is asked for, not replaced by a hidden default',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('mortgage-calculator');
      await shows(page, 0, /3054\.68683889/);
      await field(page, 'down').fill('');
      const text = await until(() => result(page).innerText(), (value) => !/3054/.test(value), 'the payment still uses the default');
      assert.match(text, /Enter a value for Down payment/);
      await run(page).click();
      await shows(page, 0, /Enter a value for Down payment/);
      await field(page, 'down').fill('0');
      await shows(page, 0, /3818\.35854861/);
      await field(page, 'down').fill('');
      await pause(500);
      await openTool('mortgage-calculator');
      assert.equal(await field(page, 'down').inputValue(), '');
    },
  },
  {
    tool: 'mortgage-calculator',
    name: 'LK-321 in a custom tool only a number with a default value has to be filled in',
    async run({ open }) {
      const custom = [{ id: 'limit-check', name: 'Limit check', group: 'text', description: 'Shows its values.', fields: [{ id: 'limit', label: 'Limit', type: 'number' }, { id: 'empty', label: 'Empty', type: 'number', value: '' }, { id: 'start', label: 'Start', type: 'number', value: 5 }, { id: 'end', label: 'End', type: 'number', value: 9, optional: true }], run: `values => ({ text: Object.entries(values).map(([id, value]) => id + '=' + typeof value + ' ' + value).join(', ') })` }];
      const init = `localStorage.getItem('localkit:custom-tools') || localStorage.setItem('localkit:custom-tools', ${JSON.stringify(JSON.stringify(custom))})`;
      const { page, openTool, origin } = await open({ init, context: { bypassCSP: true } });
      await openTool('limit-check');
      await run(page).click();
      await shows(page, 0, /limit=undefined undefined, empty=string , start=number 5, end=number 9/);
      await field(page, 'limit').fill('2');
      await field(page, 'end').fill('');
      await run(page).click();
      await shows(page, 0, /limit=number 2, empty=string , start=number 5, end=string /);
      await field(page, 'start').fill('');
      await run(page).click();
      await shows(page, 0, /Enter a value for Start\./);
      await page.goto(`${origin}/#/recipes`);
      await page.locator('[data-step-tool="0"]').selectOption('limit-check');
      await page.locator('[data-recipe-run-draft]').click();
      await until(() => page.locator('#recipe-result').innerText(), (text) => /limit=undefined undefined, empty=string , start=number 5/.test(text), 'the recipe stops at the empty number');
    },
  },
  {
    tool: 'image-resize',
    name: 'LK-321 a number cleared in a recipe is asked for, and one that 1.1.0 stored as empty still means 0',
    async run({ open, fixtures }) {
      const { page, origin } = await open();
      const recipe = { id: 'custom-1', title: 'Old size', text: 'Image Resizer', steps: [{ id: 'image-resize', values: { width: 192, height: '' }, kind: 'auto' }], glyph: 'cyan', icon: 'layers' };
      await page.goto(origin + '/healthz');
      await page.evaluate((entry) => localStorage.setItem('localkit:preferences', JSON.stringify({ recipes: [entry] })), recipe);
      await page.goto(`${origin}/#/recipes`);
      await page.locator('#recipe-files').setInputFiles(join(await fixtures(), 'chart.png'));
      const row = page.locator('.recipe-row', { hasText: 'Old size' });
      const ended = () => until(() => page.locator('#recipe-log').innerText(), (text) => /Failed|Done\./.test(text), 'the recipe does not end');
      await row.locator('[data-recipe-run]').click();
      assert.doesNotMatch(await ended(), /Failed/);
      const size = await page.locator('#recipe-result a[download]').first().evaluate((link) => fetch(link.href).then((r) => r.blob()).then(createImageBitmap).then(({ width, height }) => [width, height]));
      assert.deepEqual(size, [192, 128]);
      await row.locator('[data-recipe-load]').click();
      const height = page.locator('[data-step-field="0:height"]');
      await page.locator('.recipe-step-values summary').click();
      assert.equal(await height.inputValue(), '0');
      await height.fill('');
      await height.press('Tab');
      await page.reload();
      await page.locator('.recipe-step-values summary').click();
      assert.equal(await height.inputValue(), '');
      await page.locator('#recipe-files').setInputFiles(join(await fixtures(), 'chart.png'));
      await page.locator('[data-recipe-run-draft]').click();
      assert.match(await ended(), /Enter a value for Height/);
      await height.fill('0');
      await height.press('Tab');
      await page.locator('[data-recipe-run-draft]').click();
      assert.doesNotMatch(await ended(), /Failed/);
    },
  },
  {
    tool: 'lowercase',
    name: 'LK-324 live updates travel through the whole chain',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('lowercase?chain=uppercase,word-counter');
      await field(page, 'input').fill('Hello World');
      await run(page).click();
      await shows(page, 1, /HELLO WORLD/);
      await shows(page, 2, /Words\s*2/);
      const top = await page.evaluate(() => scrollY);
      await page.evaluate(() => scrollTo(0, 0));
      await field(page, 'input').fill('Changed text now');
      await shows(page, 0, /changed text now/);
      await shows(page, 1, /CHANGED TEXT NOW/);
      await shows(page, 2, /Words\s*3/);
      assert.ok(top > 0, 'Run scrolls to the next tool');
      assert.ok(await page.evaluate(() => scrollY) < top, 'typing does not scroll away');
      assert.deepEqual((await library(page)).map((entry) => entry.tool).sort(), ['lowercase', 'uppercase', 'word-counter']);
    },
  },
  {
    tool: 'lowercase',
    name: 'LK-324 a result for earlier input says so, also when the tool was still working',
    async run({ open }) {
      const slow = [{ id: 'slow-check', name: 'Slow check', group: 'text', description: 'Takes a second.', fields: [{ id: 'input', label: 'Input', type: 'textarea', value: 'a' }], run: `async ({ input }) => { await new Promise(done => setTimeout(done, 1000)); if (input === 'bad') throw new Error('Bad input.'); return 'done: ' + input; }` }];
      const init = `localStorage.getItem('localkit:custom-tools') || localStorage.setItem('localkit:custom-tools', ${JSON.stringify(JSON.stringify(slow))})`;
      const { page, openTool } = await open({ init, context: { bypassCSP: true } });
      const note = (pane) => result(page, pane).locator('[data-outdated]').innerText({ timeout: 500 }).catch(() => '');
      await openTool('lowercase?chain=slow-check,uppercase');
      const pass = async (words) => {
        await field(page, 'input').fill(words);
        await run(page).click();
        await until(() => field(page, 'input', 1).inputValue(), (text) => text === words, 'the text is not passed on');
      };
      await pass('one');
      await run(page, 1).click();
      await pass('two');
      const text = await shows(page, 1, /done: one/);
      assert.match(text, /^lowercase has a new result\. Press Run tool to use it here\./);
      assert.ok(await result(page, 1).evaluate((node) => node.classList.contains('outdated')));
      await shows(page, 2, /DONE: ONE/);
      assert.equal(await note(2), 'This result is for earlier input.');
      await run(page, 1).click();
      await shows(page, 2, /DONE: TWO/);
      assert.deepEqual([await note(1), await note(2)], ['', '']);
      assert.doesNotMatch(await result(page, 1).getAttribute('class'), /outdated/);
      // A run that fails belongs to its own input as well.
      await pass('bad');
      await run(page, 1).click();
      await pass('good');
      assert.match(await shows(page, 1, /Bad input/), /lowercase has a new result/);
      // The same when the tool has failed before the new result comes.
      await pass('bad');
      await run(page, 1).click();
      await until(() => result(page, 1).innerText(), (words) => words.trim() === 'Bad input.', 'the error is not shown alone');
      await pass('fine');
      assert.match(await shows(page, 1, /Bad input/), /lowercase has a new result\. Press Run tool to use it here\./);
    },
  },
  {
    tool: 'hash-generator',
    name: 'LK-324 the note above an earlier result follows the first tool',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('roman-numerals?chain=hash-generator');
      await field(page, 'input').fill('1999');
      await until(() => field(page, 'input', 1).inputValue(), (text) => text === 'MCMXCIX', 'the numeral is not passed on');
      await run(page, 1).click();
      await shows(page, 1, /[0-9a-f]{64}/);
      const note = (pattern) => until(() => result(page, 1).locator('[data-outdated]').allInnerTexts(), (texts) => texts.length === 1 && pattern.test(texts[0]), `the note is not ${pattern}`);
      await field(page, 'input').fill('zebra');
      await note(/^Roman Numeral Converter has no result for its current input\./);
      await field(page, 'input').fill('5');
      await note(/^Roman Numeral Converter has a new result\. Press Run tool to use it here\.$/);
      assert.equal(await field(page, 'input', 1).inputValue(), 'V');
      await run(page, 1).click();
      await until(() => result(page, 1).locator('[data-outdated]').count(), (count) => count === 0, 'the note stays after Run');
    },
  },
  {
    tool: 'text-suite',
    name: 'LK-324 a failed run, Stop and Reset also work in front of a Studio, and the tool behind it says that its result is for earlier input',
    async run({ open }) {
      const slow = [{ id: 'slow-check', name: 'Slow check', group: 'text', description: 'Takes long.', fields: [{ id: 'input', label: 'Input', type: 'textarea', value: 'a' }], run: `async ({ input }) => { if (input === 'bad') throw new Error('Bad input.'); await new Promise(done => setTimeout(done, 600000)); return input; }` }];
      // The frame that runs the tool has no storage.
      const init = `try { localStorage.getItem('localkit:custom-tools') || localStorage.setItem('localkit:custom-tools', ${JSON.stringify(JSON.stringify(slow))}); } catch {}`;
      const { page, openTool } = await open({ init, context: { bypassCSP: true } });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      const reset = page.locator('[data-action="reset-tool"]').first();
      const focused = () => reset.evaluate((button) => button === document.activeElement);
      const stop = async () => {
        await field(page, 'input').fill('long');
        await run(page).click();
        await page.locator('#stop-run').first().click();
        await shows(page, 0, /^Stopped\.$/);
      };
      // The Studio has no form and no result, so Word Counter has the second of both.
      await openTool('slow-check?chain=text-suite,word-counter');
      const count = async (words, number) => {
        await field(page, 'input', 1).fill(words);
        await until(() => result(page, 1).innerText(), (text) => new RegExp(`Words\\s*${number}\\b`).test(text) && !/earlier input/.test(text), `Word Counter does not count ${number} words`);
      };
      const note = (text) => until(() => result(page, 1).locator('[data-outdated]').allInnerTexts(), (texts) => texts.join() === text, `the note is not '${text}'; page errors: ${errors}`);
      await count('one two', 2);
      await field(page, 'input').fill('bad');
      await run(page).click();
      await shows(page, 0, /Bad input/);
      await note('Slow check has no result for its current input. This result is for earlier input.');
      await count('one two three', 3);
      await stop();
      await note('Slow check was stopped. This result is for earlier input.');
      await count('one two three four', 4);
      await reset.click();
      await note('Slow check was reset. This result is for earlier input.');
      assert.ok(await focused(), 'the keyboard focus is lost');
      await openTool('slow-check?chain=text-suite');
      await stop();
      for (const id of ['text-suite', 'image-editor', 'barcode-scanner']) {
        await openTool('roman-numerals?chain=' + id);
        const first = await shows(page, 0, /MMXXVI/);
        await field(page, 'input').fill('zebra');
        await until(() => result(page).locator('.error').count(), (number) => number === 1, 'no error for zebra');
        await reset.click();
        await until(() => result(page).innerText(), (text) => text === first, `Roman Numeral Converter does not start again in front of ${id}; page errors: ${errors}`);
        assert.ok(await focused(), `the keyboard focus is lost in front of ${id}`);
      }
      assert.deepEqual(errors, []);
    },
  },
  {
    tool: 'image-convert',
    name: 'LK-325 Run works again after files were passed to a live tool',
    async run({ open, fixtures }) {
      const files = await fixtures();
      const { page, openTool } = await open();
      await openTool('image-convert?chain=image-viewer');
      await field(page, 'files').setInputFiles(join(files, 'chart.png'));
      await run(page).click();
      await shows(page, 1, /384/);
      await idle(page);
      assert.equal(await run(page).isEnabled(), true);
      await field(page, 'files').setInputFiles(join(files, 'cutout.png'));
      await run(page).click();
      await until(() => result(page).innerText(), (text) => /cutout/.test(text), 'the second picture is not converted');
    },
  },
  {
    tool: 'image-convert',
    name: 'LK-329 presets and Send output to keep the chosen file and the result',
    async run({ open, fixtures }) {
      const files = await fixtures();
      const { page, openTool } = await open();
      const intact = async (label) => {
        assert.match(await form(page).locator('[data-selected]').innerText(), /chart\.png/, label);
        assert.match(await result(page).innerText(), /384/, label);
        assert.notEqual(await linkWorks(page, 0), 'DEAD', label);
      };
      await openTool('image-convert');
      await field(page, 'files').setInputFiles(join(files, 'chart.png'));
      await run(page).click();
      await shows(page, 0, /384/);
      await page.evaluate(() => { window.prompt = () => 'Mine'; });
      await page.locator('[data-action="save-preset"]').click();
      await until(() => page.locator('#preset-select option').allInnerTexts(), (names) => names.includes('Mine'), 'the preset is not listed');
      await intact('after Save preset');
      await page.locator('#preset-select').selectOption('Mine');
      await page.locator('[data-action="delete-preset"]').click();
      await until(() => page.locator('#preset-select option').count(), (count) => count === 1, 'the preset is still listed');
      assert.equal(await page.locator('[data-action="delete-preset"]').isDisabled(), true);
      await intact('after Delete preset');
      await page.locator('[data-send-output]').first().selectOption('image-resize');
      await until(() => form(page, 1).locator('[data-selected]').first().innerText().catch(() => ''), (text) => /chart/.test(text), 'the existing result is not passed on');
      await intact('after Send output to');
      await page.locator('[data-action="split-close"]').click();
      await until(() => page.locator('.second-tool').count(), (count) => count === 0, 'the second tool stays');
      await intact('after closing the second tool');
      await page.goBack();
      await page.locator('.second-tool').waitFor();
      await intact('after going back');
      await page.locator('[data-action="split-close"]').press('Enter');
      await page.locator('.second-tool').waitFor({ state: 'detached' });
      await intact('after closing the next tool');
      assert.ok(await page.evaluate(() => document.activeElement.hasAttribute('data-send-output')), 'closing the next tool loses the keyboard focus');
    },
  },
  {
    tool: 'case-converter',
    name: 'LK-324 Save chain as recipe keeps the options chosen in each tool',
    async run({ open }) {
      const { page, openTool, origin } = await open();
      await openTool('lowercase?chain=case-converter');
      await field(page, 'style', 1).selectOption('title-case');
      await page.locator('[data-action="save-chain-recipe"]').first().click();
      const { recipes } = await until(() => stored(page, 'preferences'), (prefs) => prefs?.recipes?.length, 'no recipe was saved');
      assert.deepEqual(recipes[0].steps.map(({ id, values }) => ({ id, values })), [{ id: 'lowercase', values: {} }, { id: 'case-converter', values: { style: 'title-case' } }]);
      await page.goto(`${origin}/#/recipes`);
      await page.locator('#recipe-input').fill('SOME WORDS');
      await page.locator('.recipe-row', { hasText: recipes[0].title }).last().locator('[data-recipe-run]').click();
      await until(() => page.locator('#recipe-result .text-output').innerText(), (text) => text.trim() === 'Some Words', 'the recipe does not use the chosen style');
    },
  },
  {
    tool: 'word-counter',
    name: 'LK-318 typing does not push earlier runs out of Run history',
    async run({ open }) {
      // A pause of more than ten seconds ends a stretch of typing. Here the clock stands still, however slow the computer is.
      const { page, openTool } = await open({ init: () => { const now = Date.now(); Date.now = () => now; } });
      await openTool('word-counter');
      for (const words of ['one', 'one two']) {
        await field(page, 'input').fill(words);
        await run(page).click();
        await shows(page, 0, words === 'one' ? /Words\s*1/ : /Words\s*2/);
      }
      await field(page, 'input').press('End');
      await type(field(page, 'input'), ' a b c d e f g h', 210);
      await shows(page, 0, /Words\s*10/);
      const entries = page.locator('[data-run-history]');
      // Two for Run and one for the typing after it.
      await until(() => entries.count(), (count) => count === 3, 'there are more entries than runs');
      await entries.last().click();
      await shows(page, 0, /Words\s*1\s/);
      // Runs that follow Run in the first tool are not typing.
      await openTool('lowercase?chain=uppercase');
      for (const words of ['First', 'Second']) {
        await field(page, 'input').fill(words);
        await run(page).click();
        await shows(page, 1, new RegExp(words.toUpperCase()));
      }
      await until(() => page.locator('#run-history').evaluateAll((all) => all.map((node) => node.querySelectorAll('[data-run-history]').length)), (counts) => counts.join() === '2,2', 'the second tool does not keep both runs');
    },
  },
  {
    tool: 'jwks-viewer',
    name: 'LK-313 a result without text does not show or copy the word undefined',
    async run({ open }) {
      const { page, runTool } = await open();
      const shown = await runTool('jwks-viewer');
      assert.ok(shown.table.length > 0);
      assert.equal(shown.text, undefined);
      assert.doesNotMatch(await result(page).innerText(), /undefined/);
      await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text) => { window.copied = text; } } }); });
      await page.locator('[data-action="copy"]').click();
      const copied = await until(() => page.evaluate(() => window.copied), Boolean, 'nothing was copied');
      assert.doesNotMatch(copied, /undefined/);
      assert.ok(copied.includes(shown.table[0][0]), copied);
    },
  },
  {
    tool: 'word-counter',
    name: 'notes and unreadable input are shown above a result and stay text',
    async run({ open }) {
      const custom = [{ id: 'notes-check', name: 'Notes check', group: 'text', description: 'Returns notes.', fields: [{ id: 'input', label: 'Input', type: 'textarea', value: 'a' }], run: `() => ({ notes: ['Showing 150 of <b>365</b> rows'], text: 'the result', skipped: Array.from({ length: 22 }, (_, i) => ({ input: 'line ' + i, reason: 'Not a number.' })) })` }];
      const init = `localStorage.getItem('localkit:custom-tools') || localStorage.setItem('localkit:custom-tools', ${JSON.stringify(JSON.stringify(custom))})`;
      const { page, openTool } = await open({ init, context: { bypassCSP: true } });
      await openTool('notes-check');
      await run(page).click();
      const shown = await shows(page, 0, /the result/);
      assert.match(shown, /^Showing 150 of <b>365<\/b> rows\s+22 entries could not be read:\s+line 0 Not a number\.[^]*line 19 Not a number\.\s+and 2 more\s+the result/);
    },
  },
  {
    tool: 'hash-generator',
    name: 'LK-747 Run keeps the keyboard focus',
    async run({ open }) {
      const { page, openTool } = await open();
      await openTool('hash-generator');
      await field(page, 'input').fill('hello');
      for (const key of ['Enter', 'Space', 'Enter']) {
        await run(page).focus();
        await page.keyboard.press(key);
        await shows(page, 0, /2cf24dba/);
        await idle(page);
        assert.equal(await page.evaluate(() => document.activeElement.id), 'run', key);
      }
    },
  },
  {
    tool: 'image-convert',
    name: 'LK-748 a pasted image goes to the tool that the message names',
    async run({ open }) {
      const { page, openTool } = await open();
      const paste = (target) => page.evaluate(async (selector) => {
        const blob = await new Promise((resolve) => Object.assign(document.createElement('canvas'), { width: 4, height: 4 }).toBlob(resolve));
        const data = new DataTransfer();
        data.items.add(new File([blob], 'shot.png', { type: 'image/png' }));
        document.querySelector(selector).dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
      }, target);
      await openTool('image-convert?chain=image-compress');
      await field(page, 'files', 1).waitFor({ state: 'attached' });
      await paste('body');
      await until(() => page.locator('#notice').innerText(), (text) => /Added to Image Converter/.test(text), 'no message');
      assert.match(await form(page).locator('[data-selected]').innerText(), /shot\.png/);
      assert.equal(await form(page, 1).locator('[data-selected]').innerText(), '');
    },
  },
];
