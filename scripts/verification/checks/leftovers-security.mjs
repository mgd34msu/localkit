// Security tools and custom tools through the page: file types, messages, private keys that are never stored, custom tools.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PDFDocument, PDFName, PDFString } from 'pdf-lib';
import { unzip, zip } from '../metadata-samples.mjs';
import { pemBlock } from '../scanner-samples.mjs';

const folder = mkdtempSync(join(tmpdir(), 'leftovers-security-'));
process.on('exit', () => rmSync(folder, { recursive: true, force: true }));
const file = (name, contents) => { const path = join(folder, name); writeFileSync(path, contents); return path; };
const check = (tool, name, run, options = {}) => ({ tool, name, async run({ open }) { const session = await open(options); await run(session); assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []); } });
const pdfOf = async () => {
  const document = await PDFDocument.create();
  document.setAuthor('Ada');
  const page = document.addPage([200, 200]);
  page.drawText('password: hunter22', { x: 20, y: 100 });
  page.node.set(PDFName.of('PieceInfo'), document.context.obj({ Illustrator: { Private: { AIPrivateData1: PDFString.of('drawing') } } }));
  return Buffer.from(await document.save({ useObjectStreams: false }));
};
const custom = (fields, more = {}) => ({
  // The empty page before the first one has no storage.
  init: `if (location.protocol !== 'about:' && !localStorage.getItem('localkit:custom-tools')) for (const [key, value] of Object.entries(${JSON.stringify(more)})) localStorage.setItem(key, JSON.stringify(value));
    if (location.protocol !== 'about:') localStorage.getItem('localkit:custom-tools') || localStorage.setItem('localkit:custom-tools', ${JSON.stringify(JSON.stringify([{ id: 'show-values', name: 'Show values', group: 'text', description: '', fields, run: 'values => ({ text: JSON.stringify(values, (key, value) => value instanceof File ? value.name : value) })' }]))})`,
  context: { bypassCSP: true },
});

export const checks = [
  check('metadata-scrubber', 'a ZIP archive with a PDF passes through whole, and an Illustrator file keeps its drawing', async ({ runTool }) => {
    const pdf = await pdfOf(), archive = await zip({ 'invoice.pdf': pdf, 'notes.txt': 'other file' }, { level: 0 });
    const { table, files } = await runTool('metadata-scrubber', { files: [file('stored.zip', archive), file('logo.ai', pdf), file('logo.pdf', pdf)] });
    const [, zipRow, drawing, plain] = table[0][0] === 'File' ? table : [null, ...table];
    assert.deepEqual(zipRow, ['stored.zip', 'Passed through (no stripper for this type)', 'Everything']);
    assert.match(drawing[2], /data that Illustrator stored to edit the file again/);
    assert.match(plain[1], /data that Illustrator stored to edit the file again/);
    assert.deepEqual(Object.keys(await unzip(files.find(({ name }) => name === 'stored.zip')?.bytes ?? files[0].bytes)), ['invoice.pdf', 'notes.txt']);
  }, { plainHttp: true }),
  check('pdf-validate', 'a ZIP archive that holds a PDF is not a valid PDF', async ({ runTool }) => {
    const path = file('archive.pdf', await zip({ 'invoice.pdf': await pdfOf() }, { level: 0 }));
    assert.match((await runTool('pdf-validate', { files: path })).text, /^Invalid PDF\n[^]*another kind of file with a PDF in it/);
    assert.match((await runTool('pdf-to-text', { files: path })).error, /archive\.pdf could not be opened/);
    for (const id of ['pdf-version', 'pdf-linearize']) assert.match((await runTool(id, { files: path })).error, /archive\.pdf could not be opened/, id);
    assert.match((await runTool('pdf-validate', { files: file('good.pdf', await pdfOf()) })).text, /^Valid PDF/);
  }),
  check('secret-scanner', 'a key cut at 57 characters does not stop the scan, and a PDF in a ZIP is listed as not scanned', async ({ runTool }) => {
    const cut = Buffer.from(pemBlock('PRIVATE KEY')).toString('base64').slice(0, 57);
    const text = await runTool('secret-scanner', { mode: 'Text', input: `DB_PASSWORD=geheim42\nclient-key-data: ${cut}\nmysql --password=geheim77 -ps3cret db` });
    assert.equal(text.stats?.Findings, '4', text.error);
    for (const value of ['geheim42', 'geheim77', 's3cret']) assert.ok(!JSON.stringify([text.table, text.text]).includes(value), value);
    const { stats, table } = await runTool('secret-scanner', { mode: 'ZIP archive', files: file('scan.zip', await zip({ 'a.pdf': Buffer.from(String(await pdfOf()).replaceAll('\0', ' ')), 'log.txt': cut })) });
    assert.equal(stats['Files scanned'], '1');
    assert.ok(table.some((row) => row[0] === 'Not scanned' && row[1] === 'a.pdf'));
  }),
  check('cert-inspector', 'a private key next to a certificate is never stored, and an old draft with one is removed', async ({ page, openTool, runTool }) => {
    for (const id of ['cert-inspector', 'cert-chain-sorter', 'cert-expiry-report']) {
      await openTool(id);
      const box = page.locator('#tool-form [name="input"]'), sample = await box.inputValue();
      await runTool(id, { input: `${sample}${pemBlock('PRIVATE KEY')}` });
      // Another field shows when drafts have been stored: this tool stores its draft later than the one before.
      await runTool('caesar-cipher', { input: `after ${id}` });
      await page.waitForFunction((word) => localStorage.getItem('localkit:draft:caesar-cipher')?.includes(word), id);
      assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /BEGIN PRIVATE KEY/, id);
    }
    await page.evaluate((pem) => localStorage.setItem('localkit:draft:cert-chain-sorter', JSON.stringify({ input: pem })), pemBlock('PRIVATE KEY'));
    await page.reload();
    await page.waitForSelector('#tool-form');
    assert.doesNotMatch(await page.evaluate(() => JSON.stringify(localStorage)), /BEGIN PRIVATE KEY/);
  }, { plainHttp: true }),
  check('jwt-decoder', 'tokens and texts that cannot be read get a sentence, and Bearer is left out', async ({ runTool }) => {
    assert.match((await runTool('jwt-decoder', { token: 'a!.b.c' })).error, /This is not a JWT: its first part is not readable\./);
    assert.match((await runTool('jwt-decoder', { token: 'bnVsbA.bnVsbA.x' })).error, /This is not a JWT: its first part does not name an algorithm\./);
    assert.match((await runTool('jwt-decoder', { token: 'Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.abc' })).text, /"sub": "x"/);
    assert.match((await runTool('decrypt-text', { input: 'not base64!', secret: '12345678' })).error, /does not have the LocalKit encryption format/);
  }),
  check('aes-cipher', 'encrypting a result again makes a new IV', async ({ runTool }) => {
    const values = { mode: 'Encrypt GCM', key: '00112233445566778899aabbccddeeff', iv: '' };
    const one = await runTool('aes-cipher', { ...values, input: 'first secret message' }), two = await runTool('aes-cipher', { ...values, input: one.text });
    assert.notEqual(one.stats['IV (hex)'], two.stats['IV (hex)']);
    assert.equal((await runTool('aes-cipher', { ...values, mode: 'Decrypt GCM', input: two.text })).text, one.text);
  }, { plainHttp: true }),
  check('a custom tool', 'hidden fields of a custom tool stay hidden, on its page and in a recipe', async ({ page, runTool, origin }) => {
    assert.deepEqual(JSON.parse((await runTool('show-values', { input: 'x' })).text), { version: '3', input: 'x', 'other:one': '' });
    assert.equal(await page.locator('#tool-form [name="version"]').getAttribute('type'), 'hidden');
    assert.doesNotMatch(await page.locator('#tool-form').innerText(), /Build number/);
    await page.goto(`${origin}/#/recipes`);
    await page.locator('[data-step-tool="0"]').selectOption('show-values');
    await page.locator('.recipe-step-values summary').click();
    await page.locator('[data-step-field="0:other:one"]').fill('typed');
    assert.doesNotMatch(await page.locator('.recipe-step-values').innerText(), /Build number/);
    await page.locator('[data-recipe-run-draft]').click();
    await page.locator('#recipe-result', { hasText: '"version":"3"' }).waitFor();
    assert.match(await page.locator('#recipe-result').innerText(), /"other:one":"typed"/);
  }, custom([{ id: 'version', label: 'Build number', type: 'hidden', value: '3' }, { id: 'input', label: 'Input', type: 'textarea' }, { id: 'other:one', label: 'Other', type: 'text', value: '' }])),
  check('mnemonic-backup-sheet', 'the sheet shows Japanese, Korean and Chinese words with the fonts of the device', async ({ runTool }) => {
    const { entropyToMnemonic } = await import('@scure/bip39');
    for (const [list, language, name] of [['japanese', 'ja', 'Japanese'], ['korean', 'ko', 'Korean'], ['simplified-chinese', 'zh-cn', 'Chinese (simplified)'], ['traditional-chinese', 'zh-tw', 'Chinese (traditional)']]) {
      const { wordlist } = await import(`@scure/bip39/wordlists/${list}.js`), input = entropyToMnemonic(new Uint8Array(16).fill(0x5a), wordlist);
      const { error, files } = await runTool('mnemonic-backup-sheet', { input });
      if (!execFileSync('fc-list', [`:lang=${language}`, 'file']).length) { assert.ok(error.includes(`Install a font for ${name}`), error); continue; }
      assert.equal(error, undefined, name);
      const path = file(`${list}.pdf`, files[0].bytes), out = join(folder, list);
      assert.match(execFileSync('pdftotext', ['-layout', path, '-']).toString().replace(/\s+/g, ' '), /1\. 2\. 3\. .*10\. 11\. 12\. Anyone with these words/);
      const pictures = execFileSync('pdfimages', ['-list', path]).toString().split('\n').map((line) => line.trim().split(/\s+/)).filter((row) => row[2] === 'image');
      assert.equal(pictures.length, 12);
      for (const row of pictures) assert.ok(Number(row[12]) >= 300, row.join(' '));
      // Twelve words in four rows and three columns: each place has ink behind the number.
      execFileSync('pdftoppm', ['-r', '72', '-gray', '-singlefile', path, out]);
      const pgm = readFileSync(`${out}.pgm`), [head] = pgm.toString('latin1').match(/^P5\s+\d+\s+\d+\s+\d+\s/), width = Number(head.split(/\s+/)[1]), pixels = pgm.subarray(head.length);
      for (let i = 0; i < 12; i++) {
        const left = 48 + (i % 3) * 170 + 26, base = 842 - 720 + Math.floor(i / 3) * 34;
        let ink = 0;
        for (let y = base - 12; y < base + 3; y++) for (let x = left; x < left + 60; x++) ink += Number(pixels[y * width + x] < 128);
        assert.ok(ink > 8, `${name}, word ${i + 1}: ${ink} dark pixels`);
      }
    }
  }, { plainHttp: true }),
  check('a custom tool', 'values that version 1.1.0 stored for fields with any id are used, and a hidden field has the value of the tool', async ({ page, origin }) => {
    const box = (label) => page.getByLabel(label, { exact: true }), shown = async (text) => { await page.locator('#tool-form #run').click(); await page.locator('#result', { hasText: text }).waitFor(); return JSON.parse((await page.locator('#result').innerText()).match(/\{.*\}/)[0]); };
    const open = async (query = '') => { await page.goto(`${origin}/#/`); await page.goto(`${origin}/#/tool/show-values${query}`); await box('One').waitFor(); };
    await page.goto(`${origin}/#/recipes`);
    await page.locator('[data-recipe-run="custom-1"]').click();
    await page.locator('#recipe-result', { hasText: '"elements":"typed one"' }).waitFor();
    assert.match(await page.locator('#recipe-result').innerText(), /"input":"hello","elements":"typed one","run":"typed two","version":"4"/);
    await open();
    assert.equal(await box('One').inputValue(), 'draft one');
    assert.equal(await box('Two').inputValue(), 'draft two');
    assert.deepEqual(await shown('draft one'), { input: '', elements: 'draft one', run: 'draft two', version: '4' });
    await page.locator('#preset-select').selectOption('Mine');
    assert.deepEqual(await shown('preset one'), { input: '', elements: 'preset one', run: 'preset two', version: '4' });
    await box('One').fill('new one');
    await page.waitForFunction(() => localStorage.getItem('localkit:draft:show-values').includes('new one'));
    assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('localkit:draft:show-values'))), { input: '', elements: 'new one', run: 'preset two' });
    await open('?d=' + Buffer.from(JSON.stringify({ elements: 'link one', run: 'link two', version: '3' })).toString('base64url'));
    assert.deepEqual(await shown('link one'), { input: '', elements: 'link one', run: 'link two', version: '4' });
  }, custom([{ id: 'input', label: 'Input', type: 'textarea' }, { id: 'elements', label: 'One', type: 'text', value: 'standard' }, { id: 'run', label: 'Two', type: 'text', value: 'standard' }, { id: 'version', label: 'Build number', type: 'hidden', value: '4' }], {
    'localkit:draft:show-values': { elements: 'draft one', run: 'draft two', version: '3' },
    'localkit:presets': { 'show-values': { Mine: { elements: 'preset one', run: 'preset two', version: '3' } } },
    'localkit:preferences': { recipes: [{ id: 'custom-1', title: 'My recipe', text: 'Show values', steps: [{ id: 'show-values', values: { input: 'hello', elements: 'typed one', run: 'typed two', version: '3' }, kind: 'auto' }], glyph: 'cyan', icon: 'layers' }] },
  })),
  check('a custom tool', 'a custom tool runs whatever its fields are called', async ({ page, openTool }) => {
    await openTool('show-values');
    for (const [label, value] of [['One', 'H He'], ['Two', 'b'], ['Three', 'c'], ['Four', 'd'], ['Five', 'e']]) await page.getByLabel(label, { exact: true }).fill(value);
    await page.locator('#tool-form input[type="file"]').setInputFiles(file('a.txt', 'x'));
    await page.locator('#tool-form button#run').click();
    await page.locator('#result', { hasText: '"elements":"H He"' }).waitFor();
    assert.match(await page.locator('#result').innerText(), /"elements":"H He","querySelector":"b","setAttribute":"c","run":"d","__proto__":"e","my\\"file":\["a\.txt"\]/);
  }, custom([{ id: 'elements', label: 'One', type: 'textarea' }, { id: 'querySelector', label: 'Two', type: 'text' }, { id: 'setAttribute', label: 'Three', type: 'text' }, { id: 'run', label: 'Four', type: 'text' }, { id: '__proto__', label: 'Five', type: 'text' }, { id: 'my"file', label: 'File', type: 'files' }])),
];
