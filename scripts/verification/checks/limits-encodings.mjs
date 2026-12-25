// Text files that do not name their encoding: the page says how a file was read and offers the other readings in one step, in
// the tools, the recipes and the Studios. Also UTF-32 with control characters, and the short line behind a long value in .env files.
import assert from 'node:assert/strict';

const file = (name, buffer) => ({ name, mimeType: 'application/octet-stream', buffer });
const utf16 = text => Buffer.from(text, 'utf16le');
const utf32 = text => { const bytes = Buffer.alloc([...text].length * 4); [...text].forEach((letter, i) => bytes.writeUInt32LE(letter.codePointAt(0), i * 4)); return bytes; };
// "Привет" and "Мир" in Windows-1251
const cyrillic = text => Buffer.from([...text].map(letter => { const code = letter.codePointAt(0); return code >= 0x410 && code <= 0x44f ? code - 0x350 : code; }));
const DIGITS = '१२३';
const question = page => page.locator('[data-encodings] .encoding-choice');
const pick = (page, encoding) => page.locator(`[data-encodings] [data-read-as="${encoding}"]`).click();
const other = (page, encoding) => page.locator('[data-encodings] [data-read-as-other]').selectOption(encoding);
const status = (page, words) => page.locator('[role=status]').filter({ hasText: words }).first().waitFor();
const check = (tool, name, run, options = {}) => ({ tool, name, timeout: 90000, async run({ open }) {
  const session = await open({ plainHttp: true, ...options });
  await run(session, session.page);
  assert.deepEqual(session.log.filter(line => line.startsWith('pageerror')), []);
} });
async function start({ page, openTool }, tool, upload) {
  await openTool(tool);
  await page.locator('#tool-form input[type=file]').first().setInputFiles(upload);
  await page.locator('#run').click();
  await page.locator('#result:not(:has(.result-empty))').waitFor();
}

export const checks = [
  check('encoding-converter', 'digits that can be UTF-16 or plain text are asked about, and the other reading takes one step', async (session, page) => {
    await start(session, 'encoding-converter', file('digits.txt', utf16(DIGITS)));
    await question(page).waitFor();
    assert.match(await question(page).textContent(), /digits\.txt was read as UTF-8/);
    // The button shows what the text would be.
    assert.match(await page.locator('[data-read-as="utf-16le"]').textContent(), new RegExp(DIGITS));
    await page.locator('[data-read-as="utf-16le"]').focus();
    await page.keyboard.press('Enter');
    await page.locator('#result', { hasText: 'your choice' }).waitFor();
    assert.match(await question(page).textContent(), /is read as UTF-16 LE, as you chose/);
    // The focus stays on the question, and the way back is there.
    assert.equal(await page.evaluate(() => Boolean(document.activeElement.closest('.encoding-choice'))), true);
    await pick(page, 'utf-8');
    await page.locator('.encoding-choice', { hasText: 'is read as UTF-8' }).waitFor();
    // A file that says what it is brings no question.
    await start(session, 'encoding-converter', file('plain.txt', Buffer.from('plain text\n')));
    assert.equal(await question(page).count(), 0);
  }),
  check('csv-to-json', 'tables, calendars, subtitles, checksum lists and SQL ask about a file in an old encoding and read it again', async (session, page) => {
    const cases = [
      ['csv-to-json', 'a.csv', 'name;city\nПривет;Мир\n'], ['ics-parser', 'a.ics', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nSUMMARY:Привет\r\nDTSTART:20260115T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR'],
      ['subtitle-studio', 'a.srt', '1\n00:00:01,000 --> 00:00:02,000\nПривет\n'], ['eml-viewer', 'a.eml', 'From: a@example.com\nSubject: x\n\nПривет\n'],
    ];
    for (const [tool, name, text] of cases) {
      await start(session, tool, file(name, cyrillic(text)));
      await question(page).waitFor();
      await other(page, 'windows-1251');
      await page.locator('#result', { hasText: 'Привет' }).waitFor();
      assert.match(await question(page).textContent(), /is read as .*1251.*as you chose/, tool);
    }
    await session.openTool('sql-playground');
    await page.locator('#tool-form input[type=file]').first().setInputFiles(file('t.csv', cyrillic('name\nПривет\n')));
    await page.locator('#tool-form [name=query]').fill('SELECT name FROM t');
    await page.locator('#run').click();
    await question(page).waitFor();
    await other(page, 'windows-1251');
    await page.locator('#result', { hasText: 'Привет' }).waitFor();
  }),
  check('csv-to-json', 'an encoding that is chosen while the tool still works reads the file again', async ({ page, openTool }) => {
    await openTool('csv-to-json');
    await page.locator('#tool-form input[type=file]').setInputFiles(file('a.csv', cyrillic('name;city\n' + 'Привет;Мир\n'.repeat(20000))));
    await question(page).waitFor();
    await page.evaluate(() => {
      document.querySelector('#run').click();
      const select = document.querySelector('[data-read-as-other]');
      select.value = 'windows-1251';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.locator('#result', { hasText: 'Привет' }).waitFor();
  }),
  check('text-suite', 'Text Studio reads the open file in another encoding, and Undo brings the first reading back', async ({ page, openTool }) => {
    await openTool('text-suite');
    await page.locator('[data-open]').setInputFiles(file('a.txt', cyrillic('Привет')));
    await question(page).waitFor();
    await other(page, 'windows-1251');
    await page.waitForFunction(() => document.querySelector('[data-editor]').value === 'Привет');
    await page.locator('[data-editor]').focus();
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => document.querySelector('[data-editor]').value === 'Ïðèâåò');
    // Text that was changed no longer comes from the file.
    await page.locator('[data-editor]').pressSequentially('x');
    await question(page).waitFor({ state: 'detached' });
  }),
  check('data-suite', 'Data Studio replaces the sheet of a file that is read in another encoding', async ({ page, openTool }) => {
    await openTool('data-suite');
    await page.locator('[data-open]').setInputFiles(file('a.csv', cyrillic('name;city\nПривет;Мир\n')));
    await question(page).waitFor();
    const sheets = await page.locator('[data-sheet-tabs] button').count();
    await other(page, 'windows-1251');
    await page.locator('.encoding-choice', { hasText: 'as you chose' }).waitFor();
    assert.equal(await page.locator('[data-sheet-tabs] button').count(), sheets);
    assert.match(await page.evaluate(() => [...document.querySelectorAll('.data-studio td, .data-studio td input, [role=gridcell]')].map(cell => cell.value ?? cell.textContent).join('|')), /Привет/);
  }),
  check('video-suite', 'Video Studio reads subtitles in another encoding', async ({ page, openTool }) => {
    await openTool('video-suite');
    await page.locator('[data-sub-file]').setInputFiles(file('a.srt', cyrillic('1\n00:00:01,000 --> 00:00:02,000\nПривет\n')));
    await question(page).waitFor({ state: 'attached' });
    await page.evaluate(() => { const select = document.querySelector('[data-read-as-other]'); select.value = 'windows-1251'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await page.waitForFunction(() => /as you chose/.test(document.querySelector('.encoding-choice')?.textContent));
    assert.match(await page.evaluate(async () => document.querySelector('[data-sub-file]').files[0].text()), /Привет/);
  }),
  check('case-converter', 'a contact file dropped on a tool with a text box fills it again in another encoding', async ({ page, openTool }) => {
    const vcard = 'BEGIN:VCARD\nVERSION:3.0\nFN:Привет\nEND:VCARD\n';
    await openTool('case-converter');
    await page.evaluate(bytes => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File([new Uint8Array(bytes)], 'a.vcf'));
      document.querySelector('#tool-form').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
    }, [...cyrillic(vcard)]);
    await question(page).waitFor();
    await other(page, 'windows-1251');
    await page.waitForFunction(() => document.querySelector('#tool-form textarea').value.includes('Привет'));
    // Another text is not that of the file.
    await page.locator('#tool-form textarea').first().fill('typed');
    await question(page).waitFor({ state: 'detached' });
  }),
  check('m3u-player', 'a playlist and a drawing in an old encoding are read again', async ({ page, openTool }) => {
    await openTool('m3u-player');
    await page.locator('input[accept*=m3u]').setInputFiles(file('a.m3u', cyrillic('#EXTM3U\n#EXTINF:-1,Привет\nhttp://127.0.0.1:9/a.mp3\n')));
    await question(page).waitFor();
    await other(page, 'windows-1251');
    await page.locator('#tool-widget', { hasText: 'Привет' }).waitFor();
    await openTool('vector-suite');
    await page.locator('[data-open]').setInputFiles({ ...file('a.svg', cyrillic('<svg xmlns="http://www.w3.org/2000/svg" width="90" height="40"><text x="5" y="20">Привет</text></svg>')), mimeType: 'image/svg+xml' });
    await question(page).waitFor();
    await other(page, 'windows-1251');
    await page.locator('.encoding-choice', { hasText: 'as you chose' }).waitFor();
    await page.locator('[data-export-svg]').click();
    await page.locator('[data-export-link] a').first().waitFor({ state: 'attached' });
    assert.match(await page.evaluate(async () => (await fetch(document.querySelector('[data-export-link] a').href)).text()), /Привет/);
  }),
  check('recipes', 'a recipe says how it read a file and runs again with the other encoding', async ({ page, origin }) => {
    await page.goto(`${origin}/#/recipes`);
    await page.selectOption('[data-step-tool="0"]', 'word-counter');
    await page.setInputFiles('#recipe-files', file('a.txt', cyrillic('Привет Мир')));
    await page.click('[data-recipe-run-draft]');
    await question(page).waitFor();
    assert.match(await page.locator('#recipe-log').innerText(), /has read a\.txt as Windows-1252/);
    await other(page, 'windows-1251');
    await page.locator('.encoding-choice', { hasText: 'as you chose' }).waitFor();
    await page.waitForFunction(() => /^Done/m.test(document.querySelector('#recipe-log').innerText));
  }),
  check('encoding-detector', 'the question fits a phone and has names for a screen reader', async (session, page) => {
    await start(session, 'encoding-detector', file('नमस्ते '.repeat(8).trim() + '.txt', utf16(DIGITS)));
    await question(page).waitFor();
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scrolling');
    assert.ok(await page.getByRole('group', { name: /^Encoding of/ }).isVisible());
    assert.ok(await page.getByRole('combobox', { name: 'Another encoding' }).isVisible());
  }, { viewport: { width: 390, height: 844 } }),
  check('encoding-converter', 'UTF-32 without a mark and with control characters opens as text', async (session, page) => {
    const text = 'one\x01two\x1b[0m\nlast\x02';
    await start(session, 'encoding-converter', file('a.txt', utf32(text)));
    await page.locator('#result', { hasText: 'UTF-32LE' }).waitFor();
    await start(session, 'encoding-converter', file('a.bin', Buffer.from(Array.from({ length: 4000 }, (_, i) => i * i * 31 % 251))));
    await page.locator('#result', { hasText: 'not a text file' }).waitFor();
  }),
  check('env-example-generator', 'a short line behind a value of 64 characters is asked about', async ({ page, runTool }) => {
    const input = `KEY=${'aB3d'.repeat(16)}\nx2Y=\nPORT=1\n`, id = 'env-example-generator';
    const open = await runTool(id, { input });
    assert.match(open.note, /can be the end of a secret: line 2/);
    assert.doesNotMatch(open.content, /x2Y=\s*PORT/);
    assert.match((await runTool(id, { input, shortLines: 'A setting without a value' })).content, /KEY=\s*x2Y=\s*PORT=/);
    assert.match((await runTool(id, { input, shortLines: 'The end of the value' })).note, /is the end of a value/);
    assert.ok(await page.locator('#tool-form [name=shortLines]').isVisible());
  }),
];
