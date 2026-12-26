import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { BlobReader, BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { leaf, pkcs12 } from '../certificates.mjs';

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR4nGP4z8AARAwQCgAf7gP9i18U1AAAAABJRU5ErkJggg==', 'base64');
const CUBE = 'LUT_3D_SIZE 2\n' + [0, 1].flatMap((b) => [0, 1].flatMap((g) => [0, 1].map((r) => `${r} ${g} ${b}`))).join('\n') + '\n';
const wait = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const upload = (name, content, mimeType = '') => ({ name, mimeType, buffer: Buffer.from(content) });
const utf16 = (text) => Buffer.from('\ufeff' + text, 'utf16le');
async function zipOf(files) {
  const writer = new ZipWriter(new BlobWriter());
  for (const [name, text] of Object.entries(files)) await writer.add(name, typeof text === 'string' ? new TextReader(text) : new BlobReader(new Blob([text])));
  return Buffer.from(await (await writer.close()).arrayBuffer());
}
// A TAR archive with one file, as described in POSIX.1 (ustar).
function tarOf(name, text) {
  const head = Buffer.alloc(512), field = (value, at) => head.write(value, at, 'latin1');
  field(name, 0); field('0000644\0', 100); field('0000000\0', 108); field('0000000\0', 116);
  field(text.length.toString(8).padStart(11, '0') + '\0', 124); field('00000000000\0', 136); field('        ', 148); field('0', 156); field('ustar\x0000', 257);
  field(head.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0') + '\0 ', 148);
  return Buffer.concat([head, Buffer.from(text), Buffer.alloc((512 - text.length % 512) % 512 + 1024)]);
}
// A PDF with one line of text.
function pdfOf(text) {
  const stream = `BT /F1 18 Tf 40 700 Td (${text}) Tj ET`;
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  let out = '%PDF-1.4\n';
  const at = objects.map((body, index) => { const start = out.length; out += `${index + 1} 0 obj\n${body}\nendobj\n`; return start; }), table = out.length;
  return out + `xref\n0 6\n0000000000 65535 f \n${at.map((start) => String(start).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${table}\n%%EOF\n`;
}

const store = (page, values) => page.evaluate((entries) => { for (const [key, value] of Object.entries(entries)) localStorage.setItem('localkit:' + key, JSON.stringify(value)); }, values);
const stored = (page, key) => page.evaluate((name) => JSON.parse(localStorage.getItem('localkit:' + name)), key);
async function show(session, route = '', page = session.page) {
  await page.goto('about:blank');
  await page.goto(`${session.origin}/#/${route}`);
  await page.waitForSelector('#main > *');
  return page;
}
// Opens LocalKit with these stored values.
async function openWith(session, values, route = '') {
  await show(session);
  await store(session.page, values);
  return show(session, route);
}
const notice = (page) => page.evaluate(() => document.querySelector('#notice:not([hidden])')?.textContent || '');
const says = async (page, pattern, timeout = 30000) => {
  await page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#notice:not([hidden])')?.textContent || ''), pattern.source, { timeout, polling: 50 }).catch(async () => { assert.match(await notice(page) || 'no message', pattern); });
};
const toolOf = (page) => page.evaluate(() => location.hash.replace(/^#\/tool\//, ''));
// Chooses files on the home page and returns the id of the tool that opens.
async function intake(session, files) {
  await show(session);
  await session.page.setInputFiles('#universal-file', files);
  await session.page.waitForFunction(() => location.hash.startsWith('#/tool/') && document.querySelector('.drop-banner'));
  return toolOf(session.page);
}
const chosen = (page) => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#tool-form [data-selected]')].map((node) => [node.dataset.selected, node.textContent.replace(/\s+/g, ' ').trim()])));
async function finish(page) {
  await page.waitForFunction(() => {
    const result = document.querySelector('#result');
    return !document.querySelector('#tool-form')?.hasAttribute('aria-busy') && result?.firstElementChild && !result.querySelector('.result-empty');
  });
  return page.evaluate(() => ({
    error: document.querySelector('#result .error')?.textContent, content: document.querySelector('#result').textContent,
    table: [...document.querySelectorAll('#result tbody tr')].map((row) => [...row.cells].map((cell) => cell.textContent)), files: [...document.querySelectorAll('#result a.download-link')].map((link) => link.download),
  }));
}
const submit = async (page) => { await page.click('#tool-form #run'); return finish(page); };
const paste = (page, text) => page.evaluate((value) => {
  const clipboardData = new DataTransfer();
  clipboardData.setData('text/plain', value);
  document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
}, text);
const dropOn = (page, selector, name, base64) => page.evaluate(([target, title, data]) => {
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], title));
  document.querySelector(target).dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }));
}, [selector, name, Buffer.from(base64).toString('base64')]);

// Folders of the browser's private file storage stand in for folders on disk. window.nextFolder is the one to pick.
// Firefox and WebKit do not say for them whether they may be read.
const folders = () => {
  window.asked = 0;
  if (window.FileSystemHandle) FileSystemHandle.prototype.queryPermission ||= async () => 'granted';
  window.showDirectoryPicker = async () => { window.asked++; return (await navigator.storage.getDirectory()).getDirectoryHandle(window.nextFolder || 'inbox', { create: true }); };
};
const writeFiles = (page, folder, files) => page.evaluate(async ([name, entries]) => {
  const directory = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
  await Promise.all(Object.entries(entries).map(async ([title, text]) => {
    const writable = await (await directory.getFileHandle(title, { create: true })).createWritable();
    await writable.write(text);
    await writable.close();
  }));
}, [folder, files]);
const filesIn = (page, folder) => page.evaluate(async (name) => {
  const read = async (directory) => {
    const found = {};
    for await (const [title, handle] of directory.entries()) found[title] = handle.kind === 'directory' ? await read(handle) : await (await handle.getFile()).text();
    return found;
  };
  return read(await (await navigator.storage.getDirectory()).getDirectoryHandle(name));
}, folder);
const library = async (page, tool) => (await stored(page, 'your-files') || []).filter((row) => row.tool === tool).map((row) => row.name).sort();
async function until(test, what, timeout = 40000) {
  for (const end = Date.now() + timeout; !await test(); await wait(100)) assert.ok(Date.now() < end, `No ${what}`);
}
async function watching(session, rules) {
  const page = await openWith(session, { preferences: { watchRules: rules } }, 'settings');
  await page.click('[data-action="watch-pick"]');
  await says(page, /Watching/);
  return page;
}
// A stored row and file of Your Files.
const addRow = (page, key, { id, name, blobId, text = 'content', write = true }) => page.evaluate(async ([place, row]) => {
  if (row.write) {
    const writable = await (await (await navigator.storage.getDirectory()).getFileHandle(encodeURIComponent(row.blobId), { create: true })).createWritable();
    await writable.write(row.text);
    await writable.close();
  }
  const rows = JSON.parse(localStorage.getItem('localkit:' + place)) || [];
  localStorage.setItem('localkit:' + place, JSON.stringify([...rows, { id: row.id, name: row.name, blobId: row.blobId, size: row.text.length, mime: 'text/plain', kind: 'files', tool: 'text-analyzer', toolName: 'Text Analyzer', time: 1700000000000 }]));
}, [key, { id, name, blobId, text, write }]);
const hasFile = (page, blobId) => page.evaluate(async (name) => (await navigator.storage.getDirectory()).getFileHandle(encodeURIComponent(name)).then(() => true, () => false), blobId);
const names = (page) => page.locator('[data-lib-name]').allTextContents();

const check = (tool, name, run, options = {}) => ({ tool, name, timeout: 90000, async run({ open, fixtures }) { await run(await open(options), { open, fixtures }); } });
const allowed = { context: { bypassCSP: true } };
const definition = (entry) => ({ id: 'my-shout', name: 'My Shout', group: 'text', fields: [{ id: 'input', label: 'Text', type: 'textarea' }], run: '({ input }) => ({ text: input.toUpperCase() })', ...entry });
async function importTools(page, value) {
  await page.fill('[data-custom-json]', JSON.stringify(value));
  await page.click('[data-action="import-custom"]');
}

export const checks = [
  // ---- Watch folder ----
  check('watch folder', 'LK-045 three PDFs that arrive together are all processed', async (session) => {
    const page = await watching(session, [{ ext: 'pdf', action: 'tool:pdf-to-text' }]);
    await writeFiles(page, 'inbox', { 'jan.pdf': pdfOf('January'), 'feb.pdf': pdfOf('February'), 'mar.pdf': pdfOf('March') });
    await until(async () => (await library(page, 'pdf-to-text')).filter((name) => /^(jan|feb|mar)\.txt$/.test(name)).length === 3, 'three results');
    await says(page, /3 files processed/);
    assert.equal(await toolOf(page), 'pdf-to-text');
  }, { init: folders }),
  check('watch folder', 'LK-045 a recipe runs to its end for every file, and a file that fails is named', async (session) => {
    const page = await watching(session, [{ ext: 'pdf', action: 'recipe:pdf-text' }]);
    await writeFiles(page, 'inbox', { 'a.pdf': pdfOf('Lighthouse lighthouse keeper'), 'b.pdf': pdfOf('Orchard orchard apples'), 'c.pdf': 'no pdf' });
    await until(async () => (await library(page, 'keyword-extractor')).length >= 2, 'two results of the last step');
    await says(page, /2 of 3 files processed\. Failed: c\.pdf/, 20000);
  }, { init: folders }),
  check('watch folder', 'LK-045 files of different types without a rule are opened together in Create ZIP', async (session) => {
    const page = await watching(session, []);
    await writeFiles(page, 'inbox', { 'a.csv': 'x,y\n1,2\n', 'd.pdf': pdfOf('Report') });
    await page.waitForFunction(() => location.hash.startsWith('#/tool/'), null, { timeout: 40000 });
    assert.equal(await toolOf(page), 'zip-create');
    assert.match((await chosen(page)).files, /a\.csv.*d\.pdf|d\.pdf.*a\.csv/);
  }, { init: folders }),
  check('watch folder', 'LK-045 files wait while the user types', async (session) => {
    const page = await watching(session, [{ ext: 'txt', action: 'tool:text-analyzer' }]);
    await page.evaluate(() => { location.hash = '#/recipes'; });
    await page.fill('#recipe-input', 'A text that must not get lost');
    await writeFiles(page, 'inbox', { 'note.txt': 'hello' });
    await says(page, /note\.txt waits until you are done/, 15000);
    assert.equal(await page.inputValue('#recipe-input'), 'A text that must not get lost');
    await page.fill('#recipe-input', '');
    await page.evaluate(() => { document.activeElement.blur(); location.hash = '#/'; });
    await page.waitForFunction(() => location.hash === '#/tool/text-analyzer', null, { timeout: 15000 });
  }, { init: folders }),
  check('watch folder', 'LK-753 Pick folder changes the folder, and Stop watching forgets it', async (session) => {
    const page = await watching(session, []);
    await page.evaluate(() => { window.nextFolder = 'second'; });
    await page.click('[data-action="watch-pick"]');
    await until(async () => /watching "second"/.test(await page.locator('.watch-section', { hasText: 'Watch folder' }).textContent()), 'other folder');
    assert.equal(await page.evaluate(() => window.asked), 2);
    await page.click('[data-action="watch-stop"]');
    await says(page, /stopped/);
    assert.match(await page.locator('.watch-section', { hasText: 'Watch folder' }).textContent(), /Status: not watching/);
    assert.equal((await stored(page, 'preferences')).watchName, undefined);
  }, { init: folders }),
  check('watch folder', 'LK-753 a folder name that 1.1.0 left behind is not offered for resuming', async (session) => {
    const page = await openWith(session, { preferences: { watchName: 'inbox' } }, 'settings');
    await until(async () => /Status: not watching/.test(await page.locator('.watch-section', { hasText: 'Watch folder' }).textContent()), 'right status');
  }, { init: folders }),
  check('watch folder', 'LK-045 only one of two tabs processes a file', async (session) => {
    const page = await watching(session, [{ ext: 'txt', action: 'tool:text-analyzer' }]);
    const other = await session.context.newPage();
    await show(session, 'settings', other);
    await until(async () => /another LocalKit tab is watching/.test(await other.locator('.watch-section', { hasText: 'Watch folder' }).textContent()), 'note in the other tab');
    await writeFiles(page, 'inbox', { 'note.txt': 'hello' });
    await page.waitForFunction(() => location.hash === '#/tool/text-analyzer', null, { timeout: 20000 });
    await wait(5000);
    assert.match(other.url(), /#\/settings$/);
    // The other tab takes over when this one is closed.
    await page.close();
    await until(async () => /watching "inbox"/.test(await other.locator('.watch-section', { hasText: 'Watch folder' }).textContent()), 'takeover');
  }, { init: folders }),
  check('watch folder', 'a tab that was open before the folder was picked waits for its turn too', async (session) => {
    const page = await openWith(session, { preferences: { watchRules: [{ ext: 'txt', action: 'tool:text-analyzer' }] } }, 'settings'), other = await session.context.newPage();
    const status = (tab) => tab.locator('[data-watch-status]').textContent();
    await show(session, 'settings', other);
    assert.equal(await status(other), 'not watching');
    for (const folder of ['inbox', 'second']) {
      await page.evaluate((name) => { window.nextFolder = name; }, folder);
      await page.click('[data-action="watch-pick"]');
      await until(async () => await status(page) === `watching "${folder}"`, `folder "${folder}" in the first tab`);
      await until(async () => await status(other) === 'another LocalKit tab is watching', `note about "${folder}" in the other tab`, 15000);
    }
    await writeFiles(page, 'second', { 'note.txt': 'hello' });
    await page.waitForFunction(() => location.hash === '#/tool/text-analyzer', null, { timeout: 20000 });
    await wait(4000);
    assert.match(other.url(), /#\/settings$/);
    await page.close();
    await until(async () => await status(other) === 'watching "second"', 'takeover');
    await other.click('[data-action="watch-stop"]');
    await until(async () => await status(other) === 'not watching', 'end');
  }, { init: folders }),

  // ---- Saving to a folder ----
  check('zip-tool', 'LK-051 files of the same name are all saved, and existing files stay', async (session) => {
    const { page } = session;
    await show(session);
    await writeFiles(page, 'target', { 'top.txt': 'mine' });
    await session.runTool('zip-tool', { files: upload('docs.zip', await zipOf({ 'en/readme.txt': 'english', 'de/readme.txt': 'deutsch', 'top.txt': 'theirs' })) });
    await page.evaluate(() => { window.nextFolder = 'target'; });
    await page.click('[data-action="save-folder"]');
    await wait(1500);
    assert.deepEqual(await filesIn(page, 'target'), { en: { 'readme.txt': 'english' }, de: { 'readme.txt': 'deutsch' }, 'top.txt': 'mine', 'top-2.txt': 'theirs' });
    await says(page, /Saved 3 files.*top-2\.txt/);
  }, { init: folders }),

  // ---- Choosing a tool ----
  check('home', 'LK-288 .ods, .kml and certificate containers open a tool that says something true about them', async (session) => {
    const { page } = session;
    const ods = await zipOf({ mimetype: 'application/vnd.oasis.opendocument.spreadsheet', 'content.xml': '<office:document-content/>' });
    assert.equal(await intake(session, upload('plan.ods', ods)), 'file-inspector');
    assert.equal((await submit(page)).error, undefined);
    assert.equal(await intake(session, upload('trip.kml', '<?xml version="1.0"?><kml><Document><name>Trip</name></Document></kml>')), 'xml-formatter');
    assert.match((await submit(page)).content, /Trip/);
    for (const [name, content, message] of [['mine.p12', pkcs12, /PKCS#12/], ['mine.pfx', pkcs12, /PKCS#12/], ['chain.p7b', '-----BEGIN PKCS7-----\nMIIB\n-----END PKCS7-----\n', /PKCS/], ['site.csr', '-----BEGIN CERTIFICATE REQUEST-----\nMIIB\n-----END CERTIFICATE REQUEST-----\n', /request/i]]) {
      assert.equal(await intake(session, upload(name, content)), 'cert-inspector', name);
      assert.match((await submit(page)).error || 'no error', message, name);
    }
    assert.equal(await intake(session, upload('site.pem', leaf)), 'cert-inspector');
    assert.equal((await submit(page)).error, undefined);
  }),
  check('home', 'LK-289 LK-326 archives are opened and not packed again, and a LUT goes to its own field', async (session) => {
    const { page } = session;
    const tar = tarOf('inside.txt', 'hello');
    for (const [name, content] of [['sample.tar', tar], ['sample.tar.gz', gzipSync(tar)], ['sample.tgz', gzipSync(tar)]]) {
      assert.equal(await intake(session, upload(name, content)), 'tar-browser', name);
      const { error, table } = await submit(page);
      assert.equal(error, undefined, name);
      assert.equal(table[0][0], 'inside.txt');
    }
    assert.equal(await intake(session, upload('notes.csv.gz', gzipSync('a,b\n1,2\n'), 'application/gzip')), 'decompress-tool');
    assert.deepEqual((await submit(page)).files, ['notes.csv']);
    assert.equal(await intake(session, upload('look.cube', CUBE)), 'lut-applier');
    const fields = await chosen(page);
    assert.match(fields.lut, /look\.cube/);
    assert.doesNotMatch(fields.files, /look\.cube/);
    await page.setInputFiles('#tool-form [name="files"]', upload('photo.png', PNG, 'image/png'));
    assert.equal((await submit(page)).error, undefined);
  }),
  check('home', 'LK-326 a file given to a tool with several file fields switches the option that goes with the field', async (session) => {
    const { page } = session;
    await intake(session, upload('sample.tar', tarOf('inside.txt', 'hello')));
    await page.evaluate(() => { location.hash = '#/tool/tar-tool'; });
    await page.waitForSelector('#tool-form [name="archiveFile"]', { state: 'attached' });
    await page.evaluate((data) => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([Uint8Array.from(data)], 'sample.tar'));
      document.querySelector('#main').dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    }, [...tarOf('inside.txt', 'hello')]);
    await page.waitForFunction(() => /sample\.tar/.test(document.querySelector('[data-selected="archiveFile"]')?.textContent));
    assert.equal(await page.inputValue('#tool-form [name="mode"]'), 'Browse');
    assert.equal((await submit(page)).table[0][0], 'inside.txt');
    // Choosing a file in its own field switches the option as well.
    await session.openTool('tar-tool');
    await page.setInputFiles('#tool-form [name="archiveFile"]', upload('sample.tar', tarOf('inside.txt', 'hello')));
    assert.equal(await page.inputValue('#tool-form [name="mode"]'), 'Browse');
    // The pipeline that starts with OCR reads the PDF from the PDF field and goes on to the summary.
    await intake(session, upload('scan.pdf', pdfOf('Lighthouse keeper'), 'application/pdf'));
    await page.click('[data-action="drop-pipeline"][data-recipe="ocr-text"]');
    await page.waitForFunction(() => location.hash === '#/tool/text-summarizer' && /Lighthouse/i.test(document.querySelector('#tool-form textarea')?.value), null, { timeout: 40000 });
  }),
  check('home', 'LK-326 a PNG is not offered to tools for text, Word and PowerPoint', async (session) => {
    await intake(session, upload('photo.png', PNG, 'image/png'));
    const offered = await session.page.locator('[data-drop-tool]').evaluateAll((nodes) => [...new Set(nodes.map((node) => node.dataset.dropTool))]);
    assert.ok(offered.length >= 3, offered.join());
    for (const id of ['text-to-pdf', 'markdown-to-pdf', 'docx-to-pdf', 'pptx-to-pdf']) assert.ok(!offered.includes(id), id);
  }),
  check('home', 'LK-311 a default for .zip files or many visits to a ZIP tool do not change where Word and Excel files open', async (session, { fixtures }) => {
    const folder = await fixtures(), usage = { 'zip-tool': 40, 'zip-browser': 40 };
    const page = await openWith(session, { usage });
    assert.equal(await intake(session, join(folder, 'word.docx')), 'docx-to-pdf');
    await intake(session, join(folder, 'archive.zip'));
    await page.click('[data-action="drop-default"][data-drop-tool="zip-browser"], [data-action="drop-default"][data-drop-tool="zip-tool"]');
    for (const [name, id] of [['word.docx', 'docx-to-pdf'], ['spreadsheet.xlsx', 'spreadsheet-studio'], ['sample.epub', 'epub-reader']]) assert.equal(await intake(session, join(folder, name)), id);
  }),
  check('home', 'LK-311 the star keeps the default for the type that is shown', async (session, { fixtures }) => {
    const { page } = session;
    await intake(session, { name: 'my.report.docx', mimeType: '', buffer: await readFile(join(await fixtures(), 'word.docx')) });
    const star = page.locator('[data-action="drop-default"]').first(), tool = await star.getAttribute('data-drop-tool');
    assert.equal(await star.getAttribute('data-drop-ext'), 'docx');
    await star.click();
    assert.equal(await intake(session, join(await fixtures(), 'word.docx')), tool);
  }),
  check('home', 'LK-738 UTF-16 files from Windows are text', async (session) => {
    const { page } = session;
    const reg = utf16('Windows Registry Editor Version 5.00\r\n\r\n[HKEY_CURRENT_USER\\Software\\Größe]\r\n');
    assert.equal(await intake(session, upload('settings.reg', reg)), 'text-analyzer');
    await page.waitForFunction(() => /Größe/.test(document.querySelector('#tool-form textarea')?.value));
    assert.equal((await page.inputValue('#tool-form textarea')).startsWith('Windows Registry Editor'), true);
    await page.waitForFunction(() => /Windows Registry/.test(document.querySelector('[data-drop-preview]')?.textContent));
    await intake(session, upload('notes.txt', reg, 'text/plain'));
    assert.ok(!(await page.locator('[data-drop-tool]').evaluateAll((nodes) => nodes.map((node) => node.dataset.dropTool))).includes('audio-inspector'));
  }),
  check('home', 'LK-739 a drop rule counts for several files and for other spellings of its type', async (session, { fixtures }) => {
    const pictures = ['a.png', 'b.png'].map((name) => upload(name, PNG, 'image/png'));
    const page = await openWith(session, { preferences: { dropRules: [{ ext: 'png', tool: 'zip-create' }] } });
    assert.equal(await intake(session, pictures[0]), 'zip-create');
    assert.equal(await intake(session, pictures), 'zip-create');
    assert.match((await chosen(page)).files, /a\.png.*b\.png/);
    // A rule for jpg counts for .jpeg as well, and the other way round.
    const photo = await readFile(join(await fixtures(), 'chart.jpg'));
    for (const [ext, name] of [['jpg', 'photo.jpeg'], ['jpeg', 'photo.jpg']]) {
      await store(page, { preferences: { dropRules: [{ ext, tool: 'zip-create' }] } });
      assert.equal(await intake(session, upload(name, photo, 'image/jpeg')), 'zip-create', `${ext} for ${name}`);
    }
    await show(session, 'settings');
    assert.match(await page.locator('.watch-section', { hasText: 'Drop rules' }).textContent(), /Several files dropped together follow a rule if it fits all of them/);
  }),
  check('home', 'LK-740 several pictures open the batch tool, and the banner counts them once', async (session, { fixtures }) => {
    const photo = await readFile(join(await fixtures(), 'chart.jpg'));
    assert.equal(await intake(session, ['a.jpg', 'b.jpg'].map((name) => upload(name, photo, 'image/jpeg'))), 'batch-resize');
    assert.match(await session.page.locator('.drop-banner').textContent(), /^\s*Dropped 2 files (?!dropped)/);
    assert.equal(await intake(session, ['a.png', 'b.png', 'c.png'].map((name) => upload(name, PNG, 'image/png'))), 'batch-resize');
  }),
  check('home', 'LK-326 LK-740 files of different types open Create ZIP, and Attach Files to PDF gets the PDF and the rest in their fields', async (session, { fixtures }) => {
    const { page } = session, photo = upload('a.jpg', await readFile(join(await fixtures(), 'chart.jpg')), 'image/jpeg'), pdf = upload('d.pdf', pdfOf('Report'), 'application/pdf'), notes = upload('n.txt', 'hello', 'text/plain');
    for (const files of [[photo, pdf], [pdf, notes], [photo, { ...photo, name: 'b.jpg' }, pdf]]) {
      assert.equal(await intake(session, files), 'zip-create');
      const { files: names } = await chosen(page);
      for (const { name } of files) assert.ok(names.includes(name), `${name}: ${names}`);
    }
    assert.deepEqual((await submit(page)).files, ['archive.zip']);
    await intake(session, [photo, pdf, notes]);
    await page.locator('[data-drop-tool="pdf-attach-files"]').first().click();
    await page.waitForFunction(() => location.hash === '#/tool/pdf-attach-files' && document.querySelector('[data-selected="attachments"]')?.textContent.trim());
    const fields = await chosen(page);
    assert.match(fields.files, /^d\.pdf(?!.*(?:a\.jpg|n\.txt))/);
    assert.match(fields.attachments, /a\.jpg.*n\.txt/);
    assert.doesNotMatch(fields.attachments, /d\.pdf/);
    const { error, files: made } = await submit(page);
    assert.equal(error, undefined);
    assert.deepEqual(made, ['d-attached.pdf']);
  }),

  // ---- Pasted text ----
  check('home', 'LK-733 LK-762 pasted dates, phone numbers and letters', async (session) => {
    const { page } = session;
    for (const [text, expected, not] of [
      ['2026-01-05', null, 'scientific-calculator'], ['415-555-0132', null, 'scientific-calculator'], ['Dear Sam,\nthank you for the invoice.\nBest', 'word-counter', 'csv-studio'],
      ['name,city\nAda,London', 'csv-studio'], ['{"a":1}', 'json-studio'], ['3*4+2', 'scientific-calculator'], ['A=1\nB=2', 'env-studio'],
    ]) {
      await show(session);
      await paste(page, text);
      await page.waitForFunction(() => location.hash.startsWith('#/tool/'));
      const id = await toolOf(page);
      if (expected) assert.equal(id, expected, text);
      assert.notEqual(id, not, text);
      assert.equal(await page.locator('#result .error').count(), 0, text);
      await page.waitForFunction((value) => [...document.querySelectorAll('#tool-form textarea, #tool-form input')].some((node) => node.value === value) || document.querySelector('#tool-widget'), text);
    }
  }),
  check('recipes', 'LK-733 the Recipes page names tools for settings files, dates and phone numbers', async (session) => {
    const page = await show(session, 'recipes');
    for (const [text, label] of [['A=1\nB=2', 'key=value'], ['2026-01-05', 'date'], ['(415) 555-0132', 'phone number'], ['a,b\n1,2', 'CSV']]) {
      await page.fill('#recipe-input', text);
      await page.waitForFunction((part) => document.querySelector('#recipe-detect')?.textContent.includes(part), label, { timeout: 30000 });
      assert.ok(await page.locator('#recipe-detect [data-detect-pick]').count() > 0, `${label} has no tools`);
    }
  }),

  // ---- Custom tools ----
  check('custom tools', 'LK-310 a list of accepted types works, and damaged definitions do not stop any page', async (session) => {
    const page = await openWith(session, { 'custom-tools': [
      definition({ id: 'no-id', name: 'Field without id', fields: [...definition().fields, { type: 'text', label: 'just text' }] }), definition({ id: 'bad-field', name: 'Bad field', fields: [{ id: 'mode', type: 'select', options: 'x' }] }), definition({ id: 'bad-select', name: 'Bad select', fields: [{ id: 'mode', type: 'select' }] }), definition({ id: 'bad-run', name: 'Bad run', run: '((' }), null, 5, definition(),
    ] }, 'settings');
    await page.waitForSelector('[data-custom-json]');
    const list = await page.locator('.watch-section', { hasText: 'Custom tools' }).textContent();
    for (const pattern of [/Bad field.*Not in use: the choice "mode" has no list of options/, /Bad select.*Not in use/, /Bad run.*Not in use/]) assert.match(list, pattern);
    assert.equal((await session.runTool('my-shout', { input: 'hey' })).text, 'HEY');
    // Version 1.1.0 ran this one.
    assert.equal((await session.runTool('no-id', { input: 'hey' })).text, 'HEY');
    await show(session, 'settings');
    await importTools(page, [definition({ id: 'my-files', name: 'My files', fields: [{ id: 'files', type: 'files', accept: ['.csv', '.txt'] }], run: '({ files }) => ({ text: files[0].name })' }), definition({ id: 'broken', name: 'Broken one', fields: 'x' })]);
    await says(page, /Imported 1 custom tool\. Not imported: Broken one, because its fields are not a list/);
    assert.equal((await session.runTool('my-files', { files: upload('a.csv', 'x') })).text, 'a.csv');
    assert.equal(await page.locator('#tool-form [type="file"]').getAttribute('accept'), '.csv,.txt');
    for (const route of ['', 'browse', 'settings', 'recipes', 'gallery']) assert.ok((await (await show(session, route)).locator('#main').textContent()).length > 100, route);
  }, allowed),
  check('custom tools', 'LK-754 a definition with the id of a built-in tool is refused, and one stored by 1.1.0 is marked', async (session) => {
    const page = await openWith(session, { 'custom-tools': [definition({ id: 'json-formatter', name: 'Mine' })] }, 'settings');
    assert.match(await page.locator('.watch-section', { hasText: 'Custom tools' }).textContent(), /Mine json-formatter Not in use: a built-in tool has this id/);
    await importTools(page, definition({ id: 'csv-to-json', name: 'Other CSV' }));
    await says(page, /Not imported: Other CSV, because a built-in tool has this id/);
    assert.deepEqual((await stored(page, 'custom-tools')).map((entry) => entry.id), ['json-formatter']);
  }, allowed),
  check('custom tools', 'LK-310 deleting asks first', async (session) => {
    const page = await openWith(session, { 'custom-tools': [definition()] }, 'settings');
    await page.click('[data-action="delete-custom"]');
    await until(() => session.log.some((line) => /dialog confirm: Delete the custom tool .My Shout/.test(line)), 'question');
    assert.equal((await stored(page, 'custom-tools')).length, 1);
  }, { ...allowed, dialogs: 'dismiss' }),
  check('custom tools', 'LK-310 without permission from the server, stored definitions stay off and Settings says why', async (session) => {
    const page = await openWith(session, { 'custom-tools': [definition()] }, 'settings');
    assert.match(await page.locator('.watch-section', { hasText: 'Custom tools' }).textContent(), /My Shout my-shout Not in use: this server does not allow custom tools/);
    await importTools(page, definition({ id: 'second' }));
    await says(page, /LOCALKIT_ALLOW_CUSTOM_TOOLS=1/);
    assert.equal((await stored(page, 'custom-tools')).length, 1);
  }),
  ...[['accept', true], ['dismiss', false]].map(([dialogs, added]) => check('profile import', `LK-758 custom tools in a profile are named first, and ${added ? 'added after yes' : 'left out after no'}`, async (session) => {
    const { page } = session;
    await show(session, 'settings');
    const values = { 'localkit:favorites': ['pdf-merge'], 'localkit:custom-tools': [definition()], 'localkit:p:work:custom-tools': [definition({ id: 'spy', name: 'Second tool' })], 'localkit:profiles': ['main', 'work'] };
    const backup = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, JSON.stringify(value)]));
    await Promise.all([page.waitForEvent('load'), page.setInputFiles('#profile-import', upload('localkit-profile.json', JSON.stringify(backup), 'application/json'))]);
    await page.waitForSelector('#main > *');
    assert.match(session.log.join('\n'), /dialog confirm: .*2 custom tools: My Shout, Second tool/);
    assert.deepEqual(await stored(page, 'favorites'), ['pdf-merge']);
    assert.equal((await stored(page, 'custom-tools'))?.length || 0, added ? 1 : 0);
    assert.equal((await stored(page, 'p:work:custom-tools'))?.length || 0, added ? 1 : 0);
    if (!added) await says(page, /Its custom tools were left out/);
  }, { ...allowed, dialogs })),
  check('profile import', 'LK-758 an import that would replace the Vault, notes or recipes asks first', async (session) => {
    const page = await openWith(session, { favorites: ['pdf-merge'], 'vault-suite-blob': { salt: 'a', data: 'mine' }, preferences: { recipes: [{ id: 'r1', title: 'Mine', steps: ['pdf-to-text'] }] } }, 'settings');
    const values = { 'localkit:favorites': JSON.stringify(['pdf-merge', 'json-formatter']), 'localkit:vault-suite-blob': JSON.stringify({ app: 'localkit-backup', salt: 'b', iv: 'c', data: 'theirs' }), 'localkit:preferences': JSON.stringify({ theme: 'light' }) };
    await page.setInputFiles('#profile-import', upload('localkit-profile.json', JSON.stringify(values), 'application/json'));
    await says(page, /Nothing was imported/);
    const [question] = session.log.filter((line) => line.startsWith('dialog confirm'));
    assert.match(question, /the Vault/);
    assert.match(question, /recipes/);
    assert.doesNotMatch(question, /favorites/);
    assert.equal((await stored(page, 'vault-suite-blob')).data, 'mine');
  }, { dialogs: 'dismiss' }),

  // ---- Your Files ----
  check('your files', 'LK-333 deleting one file or all of them asks first', async (session) => {
    const page = await show(session);
    for (const n of [1, 2]) await addRow(page, 'your-files', { id: 'f' + n, name: `file ${n}.txt`, blobId: `library|main|f${n}` });
    await show(session, 'gallery');
    await page.click('[data-action="lib-delete"][data-id="f1"]');
    await page.click('[data-action="clear-gallery"]');
    await until(() => session.log.filter((line) => line.startsWith('dialog confirm')).length === 2, 'two questions');
    assert.match(session.log.join('\n'), /Delete .file 1\.txt. from Your Files/);
    assert.equal((await names(page)).length, 2);
    assert.ok(await hasFile(page, 'library|main|f1'));
  }, { dialogs: 'dismiss' }),
  check('your files', 'LK-333 a file that another profile lists is not deleted with the row', async (session) => {
    const page = await show(session);
    await store(page, { profiles: ['main', 'work'] });
    for (const key of ['your-files', 'p:work:your-files']) await addRow(page, key, { id: 'shared', name: 'shared.txt', blobId: 'gallery-shared' });
    await addRow(page, 'your-files', { id: 'own', name: 'own.txt', blobId: 'gallery-own' });
    await show(session, 'gallery');
    for (const id of ['shared', 'own']) await page.click(`[data-action="lib-delete"][data-id="${id}"]`);
    await until(async () => !await hasFile(page, 'gallery-own'), 'deletion');
    assert.ok(await hasFile(page, 'gallery-shared'));
    assert.deepEqual(await stored(page, 'your-files'), []);
    // The same for 'Clear library'.
    for (const key of ['your-files', 'p:work:your-files']) await addRow(page, key, { id: 'both', name: 'both.txt', blobId: 'main:library:both' });
    await addRow(page, 'your-files', { id: 'mine', name: 'mine.txt', blobId: 'main:library:mine' });
    await show(session, 'gallery');
    await page.click('[data-action="clear-gallery"]');
    await says(page, /Your Files is empty now/);
    assert.deepEqual([await hasFile(page, 'main:library:mine'), await hasFile(page, 'main:library:both')], [false, true]);
  }),
  check('your files', 'LK-333 LK-755 over plain HTTP a result is deleted with its stored file, and files reach another tab', async (session) => {
    const { page } = session;
    const files = () => page.evaluate(() => new Promise((resolve) => {
      const request = indexedDB.open('localkit-files', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('files');
      request.onsuccess = () => { const keys = request.result.transaction('files').objectStore('files').getAllKeys(); keys.onsuccess = () => { request.result.close(); resolve(keys.result.length); }; };
    }));
    await session.runTool('json-formatter', { input: '{"a":1}' });
    await until(async () => (await stored(page, 'your-files'))?.length > 0, 'stored result');
    await wait(500);
    await show(session, 'gallery');
    assert.ok(await files() > 0);
    for (let left = (await names(page)).length; left; left--) {
      await page.click('[data-action="lib-delete"]');
      await page.waitForFunction((count) => document.querySelectorAll('[data-lib-row]').length < count, left, { timeout: 30000 });
    }
    await until(async () => await files() === 0, 'deleted files');
    assert.match(session.log.join('\n'), /dialog confirm: Delete/);
    await intake(session, upload('a.csv', 'a,b\n1,2\n', 'text/csv'));
    const other = await session.context.newPage();
    await show(session, 'browse', other);
    await page.click('[data-action="drop-send-tab"]');
    await other.waitForFunction(() => location.hash === '#/tool/csv-studio');
    await says(page, /Sent to another LocalKit tab/);
  }, { plainHttp: true }),
  check('your files', 'LK-764 a file deleted in another tab disappears here', async (session) => {
    const page = await show(session);
    for (const n of [1, 2]) await addRow(page, 'your-files', { id: 'f' + n, name: `file ${n}.txt`, blobId: `library|main|f${n}` });
    await show(session, 'gallery');
    const other = await session.context.newPage();
    other.on('dialog', (dialog) => dialog.accept());
    await show(session, 'gallery', other);
    await other.click('[data-action="lib-delete"][data-id="f1"]');
    await page.waitForFunction(() => !document.querySelector('[data-lib-row="f1"]'), null, { timeout: 30000 });
    assert.deepEqual(await names(page), ['file 2.txt']);
  }),
  check('your files', 'LK-764 opening a row that is gone says so, and a row without its file leaves the list', async (session) => {
    const page = await show(session);
    await addRow(page, 'your-files', { id: 'lost', name: 'lost.txt', blobId: 'library|main|lost', write: false });
    for (const n of [1, 2]) await addRow(page, 'your-files', { id: 'f' + n, name: `file ${n}.txt`, blobId: `library|main|f${n}` });
    // While the browser cannot open its file storage, nothing says that a file is gone.
    const other = await session.context.newPage();
    await other.addInitScript(() => { StorageManager.prototype.getDirectory = async () => { throw new DOMException('An unexpected error', 'UnknownError'); }; });
    await show(session, 'gallery', other);
    await wait(1500);
    assert.deepEqual(await names(other), ['lost.txt', 'file 1.txt', 'file 2.txt']);
    await other.click('[data-action="lib-open"][data-id="f1"]');
    await says(other, /cannot read that file on this page/);
    await other.close();
    await show(session, 'gallery');
    await page.waitForFunction(() => !document.querySelector('[data-lib-row="lost"]'), null, { timeout: 30000 });
    await says(page, /no longer in this browser/);
    // Deleted without a message to this tab.
    await page.evaluate(() => { const rows = JSON.parse(localStorage.getItem('localkit:your-files')); localStorage.setItem('localkit:your-files', JSON.stringify(rows.filter((row) => row.id !== 'f1'))); });
    await page.click('[data-action="lib-open"][data-id="f1"]');
    await says(page, /That file was deleted/);
    assert.deepEqual(await names(page), ['file 2.txt']);
  }),
  check('your files', 'the ZIP backup is freed again', async (session) => {
    const page = await show(session);
    await addRow(page, 'your-files', { id: 'f1', name: 'file 1.txt', blobId: 'library|main|f1' });
    await show(session, 'gallery');
    for (let i = 0; i < 3; i++) { await Promise.all([page.waitForEvent('download'), page.click('[data-action="backup-gallery"]')]); await wait(200); }
    await page.evaluate(() => { location.hash = '#/browse'; });
    await until(async () => await page.evaluate(() => window.zips.size) === 0, 'freed ZIP links', 15000);
  }, { init: () => {
    window.zips = new Set();
    const { createObjectURL, revokeObjectURL } = URL;
    URL.createObjectURL = (blob) => { const url = createObjectURL.call(URL, blob); if (blob.type === 'application/zip') window.zips.add(url); return url; };
    URL.revokeObjectURL = (url) => { window.zips.delete(url); revokeObjectURL.call(URL, url); };
  } }),

  // ---- Other tabs and Studios ----
  check('home', 'LK-755 a file sent to another tab arrives there only', async (session) => {
    const { page } = session;
    await intake(session, upload('report.pdf', pdfOf('Report'), 'application/pdf'));
    await page.click('[data-action="drop-alt"][data-drop-tool="pdf-to-text"]').catch(() => page.locator('[data-action="drop-alt"]').first().click());
    await page.waitForFunction(() => location.hash !== '#/tool/pdf-editor');
    const before = await toolOf(page);
    await page.click('[data-action="drop-send-tab"]');
    await wait(1200);
    assert.equal(await toolOf(page), before);
    await says(page, /No other LocalKit tab has answered/);
    const other = await session.context.newPage();
    await show(session, 'browse', other);
    await page.click('[data-action="drop-send-tab"]');
    await says(page, /Sent to another LocalKit tab/);
    await other.waitForFunction(() => location.hash === '#/tool/pdf-editor');
    assert.equal(await toolOf(page), before);
  }),
  check('data-suite', 'a file dropped beside the drop areas of a Studio stays in the Studio', async (session) => {
    const { page } = session;
    await session.openTool('data-suite');
    await dropOn(page, '#tool-widget', 'x.pdf', pdfOf('x'));
    await says(page, /Data Studio cannot open x\.pdf/);
    assert.equal(await toolOf(page), 'data-suite');
    await dropOn(page, '#tool-widget', 'people.csv', 'name,city\nAda,London\n');
    await page.waitForFunction(() => /London/.test(document.querySelector('#tool-widget').textContent) || [...document.querySelectorAll('#tool-widget input, #tool-widget textarea')].some((node) => /London/.test(node.value)));
    assert.equal(await toolOf(page), 'data-suite');
  }),
  check('text-suite', 'Studios take a file without an ending by its content', async (session) => {
    const { page } = session, drawing = '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="40"><rect width="60" height="40" fill="#ff0000"/></svg>';
    const has = (text) => page.waitForFunction((wanted) => document.querySelector('#tool-widget').textContent.includes(wanted) || [...document.querySelectorAll('#tool-widget input, #tool-widget textarea')].some((node) => node.value.includes(wanted)), text)
      .catch(() => assert.fail(`"${text}" is not in the Studio`));
    for (const [tool, name, content, text] of [['text-suite', 'Makefile', 'all: build\n\techo done\n', 'echo done'], ['data-suite', 'people', 'name,city\nAda,London\n', 'London'], ['vector-suite', 'logo', drawing, 'logo'], ['pdf-suite', 'scan', pdfOf('x'), 'scan']]) {
      await session.openTool(tool);
      await dropOn(page, '#tool-widget', name, content);
      await has(text);
      assert.doesNotMatch(await page.evaluate(() => document.querySelector('#notice')?.textContent || ''), /cannot open/, tool);
    }
    await dropOn(page, '#tool-widget', 'notes', 'only text');
    await says(page, /PDF Studio cannot open notes/);
  }),

  // ---- Picture tools ----
  check('exif-date-renamer', 'the capture date of WebP files is found', async (session) => {
    const folder = await mkdtemp(join(tmpdir(), 'localkit-dates-'));
    try {
      const tiff = Buffer.alloc(64);
      // A TIFF header, one directory that points to the EXIF directory, and DateTimeOriginal in that.
      tiff.write('II*\0', 0, 'latin1'); tiff.writeUInt32LE(8, 4); tiff.writeUInt16LE(1, 8);
      tiff.writeUInt16LE(0x8769, 10); tiff.writeUInt16LE(4, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt32LE(26, 18);
      tiff.writeUInt16LE(1, 26); tiff.writeUInt16LE(0x9003, 28); tiff.writeUInt16LE(2, 30); tiff.writeUInt32LE(20, 32); tiff.writeUInt32LE(44, 36);
      tiff.write('2021:07:08 09:10:11\0', 44, 'latin1');
      const plain = execFileSync('magick', ['-size', '8x8', 'xc:red', 'webp:-']), size = Buffer.alloc(4), head = Buffer.alloc(18);
      head.write('VP8X', 0); head.writeUInt32LE(10, 4); head[8] = 8; head[12] = 7; head[15] = 7;
      size.writeUInt32LE(64);
      const body = Buffer.concat([Buffer.from('WEBP'), head, plain.subarray(12), Buffer.from('EXIF'), size, tiff]), riff = Buffer.alloc(8);
      riff.write('RIFF'); riff.writeUInt32LE(body.length, 4);
      const { content } = await session.runTool('exif-date-renamer', { files: upload('photo.webp', Buffer.concat([riff, body]), 'image/webp') });
      assert.match(content, /20210708_091011_photo\.webp/);
    } finally { await rm(folder, { recursive: true, force: true }); }
  }),
  check('perceptual-duplicate-finder', 'files that cannot be read are named and not counted', async (session) => {
    const result = await session.runTool('perceptual-duplicate-finder', { files: [upload('bad.jpg', 'x', 'image/jpeg'), upload('good.png', PNG, 'image/png')] });
    assert.equal(result.stats.Images, '1');
    assert.match(result.content, /bad\.jpg/);
  }),
];
