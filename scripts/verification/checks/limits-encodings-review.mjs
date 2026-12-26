// The question about the encoding for several files, after typing, and by keyboard on a phone.
import assert from 'node:assert/strict';

const cyrillic = text => Buffer.from([...text].map(letter => { const code = letter.codePointAt(0); return code >= 0x410 && code <= 0x44f ? code - 0x350 : code; }));
const file = (name, text) => ({ name, mimeType: 'application/octet-stream', buffer: Buffer.isBuffer(text) ? text : cyrillic(text) });
const question = page => page.locator('[data-encodings] .encoding-choice');
const other = (page, encoding, at = 0) => page.locator('[data-encodings] [data-read-as-other]').nth(at).selectOption(encoding);
const check = (tool, name, run, options = {}) => ({ tool, name, timeout: 90000, async run({ open }) {
  const session = await open({ plainHttp: true, ...options });
  await run(session, session.page);
  assert.deepEqual(session.log.filter(line => line.startsWith('pageerror')), []);
} });

export const checks = [
  check('sql-playground', 'files that were read in the same way share one question, for all of them or for one', async ({ openTool }, page) => {
    await openTool('sql-playground');
    const names = Array.from({ length: 12 }, (_, i) => `t${i + 1}.csv`);
    await page.locator('#tool-form input[type=file]').setInputFiles([...names.map(name => file(name, 'name\nПривет\n')), file('plain.csv', 'name\nplain\n')]);
    await page.locator('#tool-form [name=query]').fill('SELECT t1.name, t2.name AS other FROM t1, t2');
    await page.locator('#run').click();
    await question(page).waitFor();
    assert.equal(await question(page).count(), 1);
    assert.match(await question(page).locator('p').textContent(), /^\s*t1\.csv, t2\.csv, t3\.csv and 9 other files were read as Windows-1252/);
    assert.ok(await page.evaluate(() => document.querySelector('[data-encodings]').offsetHeight < 400 && document.documentElement.scrollWidth <= innerWidth));
    await other(page, 'windows-1251');
    await page.waitForFunction(() => document.querySelector('#result').innerText.split('Привет').length === 5);
    assert.match(await question(page).locator('p').textContent(), /and 9 other files are read as .*1251.*as you chose/);
    // One of them can be another one.
    await page.locator('[data-read-which]').selectOption({ label: 't2.csv' });
    await other(page, 'windows-1253');
    await page.waitForFunction(() => document.querySelectorAll('.encoding-choice').length === 2 && document.querySelector('#result').innerText.split('Привет').length === 3);
    assert.match(await question(page).nth(1).locator('p').textContent(), /t2\.csv is read as .*1253/);
    // The focus stays with the file that was answered for.
    assert.equal(await page.evaluate(() => document.activeElement.closest('.encoding-choice')?.getAttribute('aria-label')), 'Encoding of t2.csv');
  }, { viewport: { width: 390, height: 844 } }),
  check('csv-to-json', 'the question goes away when the text of the file is changed', async ({ openTool }, page) => {
    await openTool('csv-to-json');
    await page.locator('#tool-form input[type=file]').setInputFiles(file('a.csv', 'name;city\nПривет;Мир\n'));
    await question(page).waitFor();
    const box = page.locator('#tool-form textarea').first();
    await box.press('Control+End');
    await box.pressSequentially('x;y');
    await question(page).waitFor({ state: 'detached' });
    assert.match(await box.inputValue(), /x;y$/);
  }),
  check('line-ending-converter', 'no question about files whose line ends are the same in every likely encoding', async ({ openTool }, page) => {
    await openTool('line-ending-converter');
    await page.locator('#tool-form input[type=file]').setInputFiles([file('a.txt', 'Привет\r\nМир\r\n'), file('b.txt', Buffer.from('१२३', 'utf16le'))]);
    await page.locator('#run').click();
    await question(page).waitFor();
    assert.match(await question(page).locator('p').textContent(), /^\s*b\.txt was read as UTF-8/);
    assert.doesNotMatch(await page.locator('#result').innerText(), /Windows-1252/);
  }),
  check('env-example-generator', 'a secret in lines of 65 characters, and one in a comment, leave nothing in the copy', async ({ runTool }) => {
    const secret = 'aB3d'.repeat(40);
    const result = await runTool('env-example-generator', { input: `KEY=${secret.slice(0, 65)}\n${secret.slice(0, 20)}\naY=\n# OLD=${secret.slice(0, 48)}\n# VreRN2I=\nZ=1\n` });
    assert.match(result.content, /KEY=\s*# OLD=\s*Z=/);
    assert.doesNotMatch(result.content.replaceAll('such as x2Y=', ''), /aY=|VreRN2I/);
  }),
];
