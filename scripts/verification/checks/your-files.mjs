// Your Files: which tools it offers for a file, what "Open" does, and what its buttons are called. Also the choice of tools
// for a result with several files.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

const check = (tool, name, run) => ({ tool, name, async run({ open, fixtures }) { await run(await open({ plainHttp: true }), await fixtures()); } });
const TYPES = { png: 'image/png', wav: 'audio/wav', mp4: 'video/mp4', psd: 'image/vnd.adobe.photoshop', zip: 'application/zip', tar: 'application/x-tar', epub: 'application/epub+zip', wasm: 'application/wasm', txt: 'text/plain' };
const typeOf = (name) => TYPES[name.split('.').at(-1)] || '';

// Puts files into Your Files, as a download does, and opens the page.
async function gallery(session, files) {
  const page = await session.openTool('word-counter');
  for (const { name, buffer, type = typeOf(name) } of files) {
    await page.evaluate(([name, type, data]) => {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], { type }));
      link.download = name;
      document.querySelector('#main').append(link);
    }, [name, type, buffer.toString('base64')]);
    await page.waitForFunction((name) => localStorage.getItem('localkit:your-files')?.includes(JSON.stringify(name)), name);
  }
  return backToGallery(session);
}
async function backToGallery({ page, origin }) {
  await page.goto('about:blank');
  await page.goto(`${origin}/#/gallery`);
  await page.waitForSelector('[data-lib-row]');
  return page;
}
const inRow = (page, name, action) => page.locator('[data-lib-row]', { has: page.locator('[data-lib-name]', { hasText: name }) }).locator(`[data-action="${action}"]`);
const targets = (page) => page.locator('#lib-open-dialog[open] [data-lib-target]').evaluateAll((nodes) => nodes.map((node) => node.dataset.libTarget));
const toolOf = (page) => page.evaluate(() => location.hash.replace(/^#\/tool\//, ''));
async function openWith(page, name) {
  await inRow(page, name, 'lib-open-with').click();
  await page.waitForFunction((name) => document.querySelector('#lib-open-dialog[open] [data-lib-dialog-title]')?.textContent.includes(name), name);
  const ids = await targets(page);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('#lib-open-dialog').open);
  return ids;
}
// The tools of the home page for a file: the one that opens, and those in the line above it.
async function onHomePage({ page, origin }, { name, buffer }) {
  await page.goto('about:blank');
  await page.goto(`${origin}/#/`);
  await page.setInputFiles('#universal-file', { name, mimeType: typeOf(name), buffer });
  await page.waitForSelector('.drop-banner');
  return [await toolOf(page), ...await page.locator('[data-action="drop-alt"]').evaluateAll((nodes) => nodes.map((node) => node.dataset.dropTool))];
}
const sample = async (folder, name, shownAs = name) => ({ name: shownAs, buffer: await readFile(join(folder, name)) });
const offeredFor = async (page) => {
  await page.click('[data-action="send-to"]');
  await page.waitForSelector('#send-to-panel:not([hidden]) > *');
  return page.locator('#send-to-panel [data-kind="files"]').evaluateAll((nodes) => nodes.map((node) => node.dataset.sendTo));
};

export const checks = [
  check('your files', '"Open with…" offers the Studios and the tools that the home page offers for the same file', async (session, folder) => {
    const files = [await sample(folder, 'chart.png'), await sample(folder, 'tone.wav'), await sample(folder, 'video.mp4'), await sample(folder, 'archive.zip')], home = {};
    for (const file of files) home[file.name] = await onHomePage(session, file);
    const page = await gallery(session, files), offered = {};
    for (const { name } of files) offered[name] = await openWith(page, name);
    for (const { name } of files) {
      assert.deepEqual(home[name].filter((id) => !offered[name].includes(id)), [], `${name}: ${offered[name].join()}`);
      assert.ok(offered[name].includes('file-inspector'), name);
    }
    const includes = (name, ids) => assert.deepEqual(ids.filter((id) => !offered[name].includes(id)), [], `${name}: ${offered[name].join()}`);
    includes('chart.png', ['image-editor', 'image-convert', 'image-resize', 'image-compress']);
    includes('tone.wav', ['audio-suite', 'audio-volume', 'audio-trimmer', 'audio-fade', 'audio-converter']);
    includes('video.mp4', ['video-suite', 'video-trim', 'video-compress']);
    assert.ok(!offered['tone.wav'].some((id) => /^(?:image|pdf)-/.test(id)), offered['tone.wav'].join());
    await inRow(page, 'chart.png', 'lib-open-with').click();
    await page.click('[data-lib-target="image-resize"]');
    await page.waitForFunction(() => /chart\.png/.test(document.querySelector('#tool-form [data-selected]')?.textContent));
  }),
  check('your files', '"Open with…" goes by the content when the name says nothing, and a favorite comes first', async (session, folder) => {
    let page = await gallery(session, [{ ...await sample(folder, 'chart.png', 'picture'), type: '' }, await sample(folder, 'sample.psd')]);
    await page.evaluate(() => localStorage.setItem('localkit:favorites', '["remove-metadata"]'));
    page = await backToGallery(session);
    const ids = await openWith(page, 'picture');
    assert.equal(ids[0], 'remove-metadata', ids.join());
    assert.ok(ids.includes('image-convert'), ids.join());
    const forLayers = await openWith(page, 'sample.psd');
    assert.ok(forLayers.includes('image-editor') && forLayers.includes('psd-info'), forLayers.join());
    assert.ok(!forLayers.includes('social-suite'), 'Social Studio opens no Photoshop files');
  }),
  check('your files', '"Open" uses the tool of the home page when no Studio opens the file, and downloads nothing', async (session, folder) => {
    const files = [await sample(folder, 'archive.zip'), await sample(folder, 'sample.tar'), await sample(folder, 'sample.epub'), { name: 'unknown.zzz', type: '', buffer: Buffer.from([0, 1, 2, 3, 255, 254, 0, 0, 7]) }];
    let page = await gallery(session, files);
    const downloads = [];
    page.on('download', (download) => downloads.push(download.suggestedFilename()));
    const opened = [];
    for (const { name } of files) {
      page = await backToGallery(session);
      await inRow(page, name, 'lib-open').click();
      await page.waitForFunction((name) => location.hash.startsWith('#/tool/') && document.querySelector('#tool-form')?.textContent.includes(name), name);
      opened.push(await toolOf(page));
    }
    assert.deepEqual(opened, ['zip-tool', 'tar-browser', 'epub-reader', 'file-inspector']);
    assert.deepEqual(downloads, []);
  }),
  check('your files', 'every button names its file, also after the file got a new name', async (session) => {
    const page = await gallery(session, [{ name: 'one.txt', buffer: Buffer.from('1') }, { name: 'two.txt', buffer: Buffer.from('2') }]);
    const labels = (name) => page.locator('[data-lib-row]', { hasText: name }).locator('.library-actions > *').evaluateAll((nodes) => nodes.map((node) => node.getAttribute('aria-label')));
    const expected = (name) => ['Open', 'Open with…', 'Rename', 'Download', 'Delete'].map((action) => `${action} ${name}`);
    assert.deepEqual(await labels('one.txt'), expected('one.txt'));
    assert.deepEqual(await labels('two.txt'), expected('two.txt'));
    await inRow(page, 'one.txt', 'lib-rename').click();
    await page.keyboard.type('first.txt');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => [...document.querySelectorAll('[data-lib-name]')].some((node) => node.textContent === 'first.txt'));
    assert.deepEqual(await labels('first.txt'), expected('first.txt'));
    assert.deepEqual(await labels('two.txt'), expected('two.txt'));
  }),
  check('csv-sort-filter', 'a table that is made as CSV and as JSON can be sent to Data Studio', async (session) => {
    await session.runTool('csv-sort-filter', { input: 'a,b\n2,ü\n1,x' });
    const { page } = session, ids = await offeredFor(page);
    assert.ok(ids.includes('data-suite'), ids.join());
    await page.click('[data-send-to="data-suite"]');
    await page.waitForFunction(() => [...document.querySelectorAll('#tool-widget input')].some((field) => field.value === 'ü') || document.querySelector('#tool-widget')?.innerText.includes('ü'));
  }),
  check('pdf-to-images', 'a Studio gets the first file of a result that it opens, and a message names it', async (session, folder) => {
    const { page } = session, rows = [...Array(30)].map((_, i) => `r${i},${i % 7}`).join('\n');
    const cases = [
      ['pdf-to-images', { files: join(folder, 'sample.pdf') }, { 'image-editor': ['Image Editor uses sample-page-1.png of the 3 files.', /^Loaded/] }],
      ['outlier-detector', { input: `name,n\n${rows}\nbig,900\n`, column: 'n' }, { 'data-suite': ['Data Studio uses clean.csv of the 2 files.', /^Loaded clean\.csv/] }],
      ['id-photo-sheet', { files: join(folder, 'chart.png') }, { 'pdf-suite': ['PDF Studio uses id-photo-sheet.pdf of the 2 files.', /^Loaded id-photo-sheet\.pdf/], 'social-suite': ['Social Studio uses id-photo-sheet.png of the 2 files.', /^Subject loaded: id-photo-sheet\.png/] }],
      ['remove-metadata', { files: [join(folder, 'photo.png'), join(folder, 'photo.jpg')] }, { 'image-editor': ['Image Editor uses photo-clean.png of the 2 files.', /^Loaded/] }],
    ];
    for (const [tool, values, studios] of cases) for (const [studio, [message, status]] of Object.entries(studios)) {
      await session.runTool(tool, values);
      const ids = await offeredFor(page);
      assert.ok(ids.includes(studio), `${tool}: ${ids.join()}`);
      await page.click(`[data-send-to="${studio}"]`);
      await page.waitForFunction((source) => [...document.querySelectorAll('#tool-widget [role=status]')].some((node) => new RegExp(source).test(node.textContent.trim())), status.source);
      assert.equal(await page.locator('#notice').textContent(), message);
    }
  }),
  check('pdf-to-images', 'several pictures become the frames of a GIF, and one result with one file says nothing', async (session, folder) => {
    const { page } = session, send = async (studio, files) => {
      await session.runTool('pdf-to-images', { files });
      await offeredFor(page);
      await page.evaluate(() => { const notice = document.querySelector('#notice'); if (notice) notice.textContent = ''; });
      await page.click(`[data-send-to="${studio}"]`);
    };
    await send('gif-editor', join(folder, 'sample.pdf'));
    await page.waitForFunction(() => /^3 frames/.test(document.querySelector('#tool-widget [role=status]')?.textContent.trim() || ''));
    assert.doesNotMatch(await page.evaluate(() => document.querySelector('#notice')?.textContent || ''), / uses /);
    await send('image-editor', join(folder, 'letter.pdf'));
    await page.waitForFunction(() => [...document.querySelectorAll('#tool-widget [role=status]')].some((node) => /^Loaded/.test(node.textContent.trim())));
    assert.doesNotMatch(await page.evaluate(() => document.querySelector('#notice')?.textContent || ''), / uses /);
  }),
];
