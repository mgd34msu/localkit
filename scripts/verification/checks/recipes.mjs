// Recipes, pipelines, copied links, and what stays on a page when settings change.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolCommand } from '../fixtures.mjs';

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(read, accept, label, timeout = 60000) {
  const end = Date.now() + timeout;
  let value;
  do {
    value = await read();
    if (accept(value)) return value;
    await pause(60);
  } while (Date.now() < end);
  assert.fail(`${label}; last seen: ${JSON.stringify(value)?.slice(0, 400)}`);
}
const textFile = (name, text, mimeType = 'text/plain') => ({ name, mimeType, buffer: Buffer.from(text) });
const log = (page) => page.locator('#recipe-log').innerText();
const shown = (page) => page.locator('#recipe-result').innerText();
const row = (page, title) => page.locator('.recipe-row', { hasText: title }).first();
const start = (page, title) => row(page, title).locator('[data-recipe-run]').click();
const ended = (page, timeout = 60000) => until(() => log(page), (text) => /^(?:Done|Failed|Stopped)/m.test(text), 'the recipe does not end', timeout);
const result = (page) => page.locator('#result').first();
const field = (page, name) => page.locator(`#tool-form [name="${name}"]`).first();
const hash = (page) => page.evaluate(() => location.hash);

async function recipesPage(open, options) {
  const session = await open(options);
  await session.page.goto(`${session.origin}/#/recipes`);
  await session.page.locator('[data-recipes-page]').waitFor();
  return session;
}
async function runRecipe(page, title, { text, files } = {}) {
  if (text != null) await page.locator('#recipe-input').fill(text);
  if (files) await page.locator('#recipe-files').setInputFiles(files);
  await start(page, title);
  return ended(page);
}
// Stores recipes as version 1.1.0 did, and loads the page with them.
async function withRecipes(session, recipes, address = '#/') {
  await session.page.goto(session.origin);
  await session.page.evaluate((list) => {
    const prefs = JSON.parse(localStorage.getItem('localkit:preferences') || '{}');
    localStorage.setItem('localkit:preferences', JSON.stringify({ ...prefs, recipes: list }));
  }, recipes.map((recipe, index) => ({ id: 'custom-' + index, text: recipe.title, glyph: 'cyan', icon: 'layers', ...recipe })));
  await session.page.goto('about:blank');
  await session.page.goto(`${session.origin}/${address}`);
}
const card = (page, title) => page.locator('.pipeline-card').filter({ has: page.locator('h3', { hasText: new RegExp(`^${title}$`) }) });
// Runs `work` in a new folder, which is deleted afterwards.
async function inFolder(work) {
  const folder = await mkdtemp(join(tmpdir(), 'localkit-recipes-'));
  try { return await work(folder); } finally { await rm(folder, { recursive: true, force: true }); }
}
async function zipOf(folder, name, files) {
  for (const [file, text] of Object.entries(files)) await writeFile(join(folder, file), text);
  execFileSync('zip', ['-q', name, ...Object.keys(files)], { cwd: folder });
  return join(folder, name);
}
const holdOCR = async (page) => {
  const held = [];
  let holding = true;
  await page.route('**/ocr/**', (route) => { if (holding) held.push(route); else return route.continue(); });
  return async () => { holding = false; for (const route of held) await route.continue().catch(() => {}); };
};

export const checks = [
  {
    tool: 'secret-scanner',
    name: 'LK-040 Archive secret scan reads the files of the archive, on Recipes and from the drop banner',
    run: ({ open }) => inFolder(async (folder) => {
      const clean = await zipOf(folder, 'clean.zip', { 'list.txt': 'milk and bread\n' });
      const leaky = await zipOf(folder, 'leaky.zip', { 'conf.txt': 'key = AKIAQWERTYUIOPASDFGH\n' });
      const { page, origin } = await recipesPage(open);
      await runRecipe(page, 'Archive secret scan', { files: clean });
      assert.match(await shown(page), /Findings\s*0/);
      await runRecipe(page, 'Archive secret scan', { files: leaky });
      const found = await until(() => shown(page), (text) => /conf\.txt/.test(text), 'the file with the key is not named');
      assert.match(found, /Findings\s*1/);
      assert.doesNotMatch(found, /DATABASE_URL|input/);
      await page.goto(`${origin}/#/`);
      await page.locator('#universal-file').setInputFiles(leaky);
      await page.locator('[data-action="drop-pipeline"]', { hasText: 'Archive secret scan' }).click();
      await until(() => result(page).innerText(), (text) => /Findings\s*1[\s\S]*conf\.txt/.test(text), 'the pipeline does not scan the archive');
    }),
  },
  {
    tool: 'pdf-delete-pages',
    name: 'LK-041 every text setting of a file tool can be entered in a recipe step',
    async run({ open, fixtures }) {
      const { page } = await recipesPage(open);
      await page.locator('[data-step-tool="0"]').selectOption('pdf-delete-pages');
      await page.locator('.recipe-step-values summary').click();
      await page.locator('[data-step-field="0:pages"]').fill('1');
      await page.locator('#recipe-files').setInputFiles(join(await fixtures(), 'document.pdf'));
      await page.locator('[data-recipe-run-draft]').click();
      assert.match(await ended(page), /Done\.$/);
      await page.locator('#recipe-result a[download$=".pdf"]').waitFor();
      // The step values stay open for the new tool.
      await page.locator('[data-step-tool="0"]').selectOption('image-watermark');
      await page.locator('[data-step-field="0:caption"]').waitFor();
    },
  },
  {
    tool: 'json-to-xml',
    name: 'LK-043 a chosen file is the text of a tool without a file field, also in a batch',
    async run({ open }) {
      const { page } = await recipesPage(open);
      await runRecipe(page, 'JSON to XML', { files: textFile('order.json', '{"order":{"ref":"ZQ-7781"}}', 'application/json') });
      assert.match(await shown(page), /<ref>ZQ-7781<\/ref>/);
      assert.doesNotMatch(await shown(page), /Ada/);
      await page.locator('#recipe-batch').check();
      await runRecipe(page, 'JSON to XML', { files: [textFile('a.json', '{"one":1}'), textFile('b.json', '{"two":2}')] });
      await until(() => shown(page), (text) => /<one>1<\/one>[\s\S]*<two>2<\/two>/.test(text), 'a batch does not use both files');
      await page.locator('#recipe-files').setInputFiles({ name: 'photo.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([0, 1, 2, 255, 254, 0, 0, 9]) });
      await start(page, 'JSON to XML');
      assert.match(await ended(page), /Failed: Step 1 \(JSON to XML\) needs text, but photo\.bin is not a text file\./);
    },
  },
  {
    tool: 'csv-chart',
    name: 'LK-044 the Recipes page draws charts, takes pasted CSV and packs the text results of a batch',
    run: ({ open, fixtures }) => inFolder(async (folder) => {
      const files = await fixtures(), { page } = await recipesPage(open);
      await runRecipe(page, 'CSV to SQL query', { files: join(files, 'data.csv') });
      await page.locator('#recipe-result canvas').waitFor();
      await page.locator('#recipe-files').setInputFiles([]);
      assert.match(await runRecipe(page, 'CSV to SQL query', { text: 'name,score\nAda,3\nBob,9\n' }), /Done\.$/);
      await page.locator('#recipe-result canvas').waitFor();
      await page.locator('#recipe-batch').check();
      await runRecipe(page, 'PDF text to keywords', { files: [join(files, 'document.pdf'), join(files, 'sample.pdf')] });
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-recipe-zip]').click()]);
      await download.saveAs(join(folder, 'out.zip'));
      const list = execFileSync('unzip', ['-Z1', join(folder, 'out.zip')], { encoding: 'utf8' }).trim().split('\n').sort();
      assert.deepEqual(list, ['document.txt', 'sample.txt']);
      assert.match(execFileSync('unzip', ['-p', join(folder, 'out.zip'), 'document.txt'], { encoding: 'utf8' }), /record\t1/);
    }),
  },
  {
    tool: 'svg-to-png',
    name: 'LK-044 the notes of a tool are shown with the result of a recipe',
    async run({ open }) {
      const { page } = await recipesPage(open);
      await page.locator('[data-step-tool="0"]').selectOption('svg-to-png');
      await page.locator('#recipe-files').setInputFiles(textFile('a.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><script>1</script><rect width="40" height="40" fill="red"/></svg>', 'image/svg+xml'));
      await page.locator('[data-recipe-run-draft]').click();
      await ended(page);
      await until(() => shown(page), (text) => /Left out of this SVG: scripts/.test(text), 'the note is missing');
    },
  },
  {
    tool: 'keyword-extractor',
    name: 'LK-047 a pipeline goes through all steps of a saved recipe with their values',
    async run({ open }) {
      const session = await open(), { page } = session;
      await withRecipes(session, [{ title: 'Three steps', steps: [{ id: 'case-converter', values: { style: 'snake-case' }, kind: 'auto' }, { id: 'keyword-extractor', values: { count: 2 }, kind: 'text' }, { id: 'word-counter', values: {}, kind: 'auto' }] }]);
      await card(page, 'Three steps').click();
      await field(page, 'input').waitFor();
      assert.equal(await field(page, 'style').inputValue(), 'snake-case');
      await field(page, 'input').pressSequentially('one two', { delay: 120 });
      await pause(700);
      assert.equal(await hash(page), '#/tool/case-converter', 'typing in a live tool must not go on');
      await page.locator('#run').click();
      await until(() => hash(page), (value) => value === '#/tool/word-counter', 'the third step does not open');
      await until(() => result(page).innerText(), (text) => /Words\s*\d/.test(text), 'the third step does not run');
      assert.match(await field(page, 'input').inputValue(), /Keyword\tCount/);
      await page.goBack();
      assert.equal(await hash(page), '#/tool/keyword-extractor');
    },
  },
  {
    tool: 'keyword-extractor',
    name: 'LK-047 the second step of a built-in pipeline runs by itself',
    async run({ open, fixtures }) {
      const session = await open(), { page } = session;
      await page.goto(session.origin);
      await card(page, 'PDF text to keywords').click();
      await field(page, 'files').setInputFiles(join(await fixtures(), 'document.pdf'));
      await page.locator('#run').click();
      await until(() => hash(page), (value) => value === '#/tool/keyword-extractor', 'the second tool does not open');
      await until(() => result(page).innerText(), (text) => /record\s+1/.test(text), 'the second tool does not run');
    },
  },
  {
    tool: 'recipes',
    name: 'LK-053 theme, sidebar and other tabs leave the input, files and result of Recipes alone',
    async run({ open }) {
      const session = await recipesPage(open), { page } = session;
      await runRecipe(page, 'JSON to XML', { files: textFile('mine.json', '{"mine":1}') });
      const before = await shown(page);
      const state = () => page.evaluate(() => [document.querySelector('#recipe-input').value, document.querySelector('#recipe-files').files.length, document.querySelector('#recipe-result').innerText, document.activeElement.id]);
      await page.locator('#recipe-input').fill('typed text');
      const other = await page.context().newPage();
      await other.goto(`${session.origin}/#/tool/word-counter`);
      await field(other, 'input').waitFor();
      await pause(400);
      assert.deepEqual(await state(), ['typed text', 1, before, 'recipe-input']);
      for (const action of ['theme', 'collapse']) await page.locator(`[data-action="${action}"]`).click();
      await pause(300);
      assert.deepEqual((await state()).slice(0, 3), ['typed text', 1, before]);
    },
  },
  {
    tool: 'settings',
    name: 'LK-053 a changed setting or another tab keeps what was typed in Settings, and the focus',
    async run({ open }) {
      const session = await open(), { page } = session;
      await page.goto(`${session.origin}/#/settings`);
      await page.locator('[data-drop-rules]').fill('log=word-counter');
      await page.locator('[data-service-name]').fill('NAS');
      await page.locator('[data-tls-cert-file]').setInputFiles(textFile('cert.pem', 'x'));
      const state = () => page.evaluate(() => [document.querySelector('[data-drop-rules]').value, document.querySelector('[data-service-name]').value, document.querySelector('[data-tls-cert-file]').files.length]);
      const size = page.locator('[data-preference="uiScale"]');
      await size.focus();
      await page.keyboard.press('ArrowDown');
      await pause(150);
      await page.keyboard.press('ArrowDown');
      assert.equal(await size.inputValue(), '125');
      await page.locator('[data-preference="simpleMode"]').focus();
      await page.keyboard.press('Space');
      await pause(200);
      assert.equal(await page.evaluate(() => document.activeElement.dataset.preference), 'simpleMode');
      const other = await page.context().newPage();
      await other.goto(`${session.origin}/#/tool/json-formatter`);
      await field(other, 'input').waitFor();
      await pause(400);
      assert.deepEqual(await state(), ['log=word-counter', 'NAS', 1]);
    },
  },
  {
    tool: 'browse',
    name: 'LK-053 a star keeps the filter of All tools',
    async run({ open }) {
      const session = await open(), { page } = session;
      await page.goto(`${session.origin}/#/browse`);
      // The words of the search are loaded with its first use, which can make the list longer.
      await page.locator('#catalog-filter').fill('photoshop');
      await page.locator('#catalog-items a[href^="#/tool/image-editor"]').waitFor();
      await page.locator('#catalog-filter').fill('watermark');
      const count = await page.locator('#filter-count').innerText();
      await page.locator('#catalog-items [data-star]').first().click();
      const other = await page.context().newPage();
      await other.goto(`${session.origin}/#/tool/uppercase`);
      await field(other, 'input').waitFor();
      await pause(400);
      assert.deepEqual([await page.locator('#catalog-filter').inputValue(), await page.locator('#filter-count').innerText()], ['watermark', count]);
      assert.equal(await page.locator('#catalog-items [data-star]').first().getAttribute('aria-pressed'), 'true');
    },
  },
  {
    tool: 'ocr-studio',
    name: 'LK-307 a run goes on while another page is open, can be stopped there again, and shows its result',
    run: ({ open }) => inFolder(async (folder) => {
      // Without a text the second step has nothing to work with.
      const scan = join(folder, 'scan.png');
      toolCommand('magick', ['-size', '900x200', 'xc:white', '-pointsize', '30', '-annotate', '+40+90', 'The meeting starts at nine. Everybody brings a pen.', scan]);
      const { page, origin } = await recipesPage(open);
      const release = await holdOCR(page);
      await page.locator('#recipe-files').setInputFiles(scan);
      await start(page, 'Scan to summary');
      await page.goto(`${origin}/#/favorites`);
      await page.goto(`${origin}/#/recipes`);
      await page.locator('[data-recipe-stop]').waitFor();
      assert.match(await log(page), /Step 1: OCR Studio/);
      await page.goto(`${origin}/#/favorites`);
      await release();
      await until(() => page.locator('#notice').innerText(), (text) => /Recipe finished: Scan to summary\. Open Recipes/.test(text), 'the end is not announced');
      await page.goto(`${origin}/#/recipes`);
      assert.match(await log(page), /Done\.$/);
      assert.match(await shown(page), /Sentences/);
    }),
  },
  {
    tool: 'pdf-to-text',
    name: 'LK-308 a bad file does not stop a batch, and the other results are shown',
    async run({ open, fixtures }) {
      const files = await fixtures(), { page } = await recipesPage(open);
      await page.locator('#recipe-batch').check();
      await page.locator('#recipe-files').setInputFiles(['document.pdf', 'protected.pdf', 'sample.pdf'].map((name) => join(files, name)));
      await start(page, 'PDF text to keywords');
      const text = await until(() => log(page), (value) => /^Done\. \d|\n(?:Done|Failed)[^\n]*$/.test(value) && !/Step 1 \(PDF to Text\)[^\n]*$/.test(value), 'the batch does not end');
      assert.match(text, /Failed: Step 1 \(PDF to Text\)/);
      assert.match(text, /Done\. 2 of 3 files worked, 1 failed\.$/);
      assert.match(await shown(page), /document\.pdf[\s\S]*record[\s\S]*protected\.pdf: failed[\s\S]*sample\.pdf[\s\S]*record/);
    },
  },
  {
    tool: 'word-counter',
    name: 'LK-309 the values of a copied link do not come back after an edit',
    async run({ open }) {
      const session = await open(), { page } = session;
      await page.goto(`${session.origin}/#/tool/word-counter`);
      await field(page, 'input').fill('from the link');
      await page.evaluate(() => { window.copied = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copied = text; } } }); });
      await page.locator('[data-action="copy-link"], [data-action="share-tool"]').first().click();
      const link = await until(() => page.evaluate(() => window.copied), Boolean, 'no link was copied');
      const fresh = await open();
      const address = fresh.origin + new URL(link).pathname + new URL(link).hash;
      const input = field(fresh.page, 'input');
      await fresh.page.goto(address);
      await until(() => input.inputValue(), (value) => value === 'from the link', 'the link is not applied');
      await fresh.page.reload();
      await until(() => input.inputValue(), (value) => value === 'from the link', 'an unchanged link survives a reload');
      await input.fill('my own text');
      await pause(700);
      await fresh.page.reload();
      await input.waitFor();
      assert.equal(await input.inputValue(), 'my own text');
      await fresh.page.goto('about:blank');
      await fresh.page.goto(address);
      await until(() => input.inputValue(), (value) => value === 'from the link', 'the link is not applied again');
      await fresh.page.locator('[data-action="reset-tool"]').first().click();
      await until(() => input.inputValue(), (value) => value === '', 'Reset brings the link back');
    },
  },
  {
    tool: 'pdf-to-text',
    name: 'LK-322 an abandoned pipeline does not take over the next tool',
    async run({ open }) {
      const session = await open(), { page } = session;
      await page.goto(session.origin);
      await card(page, 'PDF text to keywords').click();
      await field(page, 'files').waitFor();
      // Without a reload, as a link in the menu does it.
      await page.evaluate(() => { location.hash = '#/tool/word-counter'; });
      await field(page, 'input').fill('one two three');
      await page.locator('#run').click();
      await until(() => result(page).innerText(), (text) => /Words\s*3/.test(text), 'Word Counter does not run');
      await pause(500);
      assert.equal(await hash(page), '#/tool/word-counter');
    },
  },
  {
    tool: 'pdf-compress',
    name: 'LK-323 LK-730 a saved recipe is offered for a dropped file and passes real files on',
    async run({ open, fixtures }) {
      const session = await open(), { page } = session;
      await withRecipes(session, [{ title: 'Smaller, then text', steps: [{ id: 'pdf-compress', values: {}, kind: 'auto' }, { id: 'pdf-to-text', values: {}, kind: 'files' }] }]);
      await page.locator('#universal-file').setInputFiles(join(await fixtures(), 'document.pdf'));
      await page.locator('[data-action="drop-pipeline"]', { hasText: 'Smaller, then text' }).click();
      await until(() => result(page).innerText(), (text) => /My test record/.test(text), 'the second step gives no text');
      assert.equal(await hash(page), '#/tool/pdf-to-text');
      assert.doesNotMatch(await page.locator('#tool-form').innerText(), /NaN/);
    },
  },
  {
    tool: 'ocr-studio',
    name: 'LK-734 Stop ends a step that cannot be interrupted, and a new run starts right after',
    async run({ open, fixtures }) {
      const files = await fixtures(), { page } = await recipesPage(open);
      const release = await holdOCR(page);
      await page.locator('[data-step-tool="0"]').selectOption('ocr-studio');
      await page.locator('#recipe-files').setInputFiles(join(files, 'contrast.png'));
      await page.locator('[data-recipe-run-draft]').click();
      await until(() => log(page), (text) => /Step 1/.test(text), 'the recipe does not start');
      await page.evaluate(() => document.querySelector('[data-recipe-stop]').click());
      await until(() => log(page), (text) => /Stopped\.$/.test(text), 'the recipe does not stop');
      await release();
      await page.locator('#recipe-files').setInputFiles([]);
      await runRecipe(page, 'JSON to XML', { text: '{"later":1}' });
      await pause(1500);
      assert.match(await shown(page), /<later>1<\/later>/);
      assert.doesNotMatch(await log(page), /OCR/);
    },
  },
  {
    tool: 'keyword-extractor',
    name: 'LK-735 a number that 1.1.0 stored as empty counts as the default where 0 is not possible',
    async run({ open }) {
      const session = await open(), { page } = session;
      await withRecipes(session, [{ title: 'Old keywords', steps: [{ id: 'keyword-extractor', values: { count: '' }, kind: 'auto' }] }], '#/recipes');
      const text = await runRecipe(page, 'Old keywords', { text: 'apple pear apple plum' });
      assert.match(text, /Done\.$/);
      assert.match(await shown(page), /apple\s+2/);
    },
  },
  {
    tool: 'pdf-to-text',
    name: 'LK-741 resuming a watched folder leaves the open tool and its file alone',
    async run({ open, fixtures }) {
      const session = await open(), { page } = session;
      await page.goto(session.origin);
      await page.evaluate(async () => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('watched', { create: true });
        for (let index = 0; index < 300; index++) await folder.getFileHandle(`file-${index}.txt`, { create: true });
        const db = await new Promise((done) => { const request = indexedDB.open('localkit-handles', 1); request.onupgradeneeded = () => request.result.createObjectStore('handles'); request.onsuccess = () => done(request.result); });
        await new Promise((done) => { const entry = db.transaction('handles', 'readwrite'); entry.objectStore('handles').put(folder, 'watch-folder'); entry.oncomplete = done; });
        db.close();
      });
      // The folder is read once the file has been chosen.
      await page.addInitScript(() => {
        const read = FileSystemDirectoryHandle.prototype.values;
        window.letGo = null;
        const wait = new Promise((done) => { window.letGo = done; });
        FileSystemDirectoryHandle.prototype.values = async function* () { await wait; yield* read.call(this); window.folderRead = true; };
        FileSystemHandle.prototype.queryPermission ||= async () => 'granted';
      });
      await page.goto('about:blank');
      await page.goto(`${session.origin}/#/tool/pdf-to-text`);
      await field(page, 'files').setInputFiles(join(await fixtures(), 'document.pdf'));
      await page.evaluate(() => { document.querySelector('#tool-form').mine = true; window.letGo(); });
      await until(() => page.evaluate(() => window.folderRead), Boolean, 'the folder is not read');
      await pause(500);
      assert.ok(await page.evaluate(() => document.querySelector('#tool-form').mine), 'the page was drawn again');
      assert.match(await page.locator('#tool-form').innerText(), /document\.pdf/);
    },
  },
  {
    tool: 'pdf-to-text',
    name: 'LK-047 LK-322 a watch rule runs all steps of a recipe on a new file',
    async run({ open, fixtures }) {
      const session = await open(), { page } = session;
      await page.goto(session.origin);
      await page.evaluate(async () => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('watched', { create: true });
        const db = await new Promise((done) => { const request = indexedDB.open('localkit-handles', 1); request.onupgradeneeded = () => request.result.createObjectStore('handles'); request.onsuccess = () => done(request.result); });
        await new Promise((done) => { const entry = db.transaction('handles', 'readwrite'); entry.objectStore('handles').put(folder, 'watch-folder'); entry.oncomplete = done; });
        db.close();
        localStorage.setItem('localkit:preferences', JSON.stringify({ watchRules: [{ ext: 'pdf', action: 'recipe:pdf-text' }] }));
      });
      await page.addInitScript(() => { FileSystemHandle.prototype.queryPermission ||= async () => 'granted'; });
      await page.goto('about:blank');
      await page.goto(session.origin);
      await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:preferences')).watchName), (name) => name === 'watched', 'the folder is not watched');
      await pause(300);
      await page.evaluate(async (bytes) => {
        const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('watched');
        const writer = await (await folder.getFileHandle('new.pdf', { create: true })).createWritable();
        await writer.write(new Uint8Array(bytes));
        await writer.close();
      }, [...await readFile(join(await fixtures(), 'document.pdf'))]);
      await until(() => hash(page), (value) => value === '#/tool/keyword-extractor', 'the second step does not open');
      await until(() => result(page).innerText(), (text) => /record\s+1/.test(text), 'the second step does not run');
    },
  },
  {
    tool: 'recipes',
    name: 'PDF text to keywords gives what its tools give one by one',
    async run({ open, fixtures }) {
      const files = await fixtures(), session = await recipesPage(open), { page } = session;
      const lines = (text) => text.split('\n').map((line) => line.trim()).filter(Boolean).join('\n');
      await runRecipe(page, 'PDF text to keywords', { files: join(files, 'document.pdf') });
      const recipe = lines(await shown(page));
      const pdf = await session.runTool('pdf-to-text', { files: join(files, 'document.pdf') });
      const words = pdf.text.slice(pdf.text.indexOf('My test record'), pdf.text.indexOf('Last visible page') + 'Last visible page'.length);
      await session.runTool('keyword-extractor', { input: words });
      const byHand = lines(await result(page).innerText());
      for (const word of ['test', 'record', 'last', 'visible', 'page']) {
        const line = new RegExp(`^${word}\\s+1$`, 'm');
        assert.match(recipe, line);
        assert.match(byHand, line);
      }
    },
  },
  {
    tool: 'recipes',
    name: 'a recipe over plain HTTP runs, and results with keys are not kept',
    async run({ open }) {
      const { page } = await recipesPage(open, { plainHttp: true });
      await page.locator('[data-step-tool="0"]').selectOption('password-generator');
      await page.locator('[data-recipe-run-draft]').click();
      assert.match(await ended(page), /Done\.$/);
      await pause(500);
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').length), 0);
    },
  },
  {
    tool: 'csv-to-json',
    name: 'the results of a batch are named after the input files, in the ZIP, in Your Files and on the page',
    run: ({ open }) => inFolder(async (folder) => {
      const { page } = await recipesPage(open);
      await page.locator('[data-step-tool="0"]').selectOption('csv-to-json');
      await page.locator('#recipe-batch').check();
      await page.locator('#recipe-files').setInputFiles([textFile('empty.txt', ''), textFile('sales-february.csv', 'Month,Sum\nFebruary,2\n'), textFile('sales-march.csv', 'Month,Sum\nMarch,3\n'), textFile('sales-march.txt', 'Month,Sum\nApril,4\n')]);
      await page.locator('[data-recipe-run-draft]').click();
      assert.match(await until(() => log(page), (text) => /worked/.test(text), 'the batch does not end'), /3 of 4 files worked, 1 failed/);
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-recipe-zip]').click()]);
      await download.saveAs(join(folder, 'out.zip'));
      const names = ['sales-february-data.json', 'sales-march-csv-data.json', 'sales-march-txt-data.json'];
      assert.deepEqual(execFileSync('unzip', ['-Z1', join(folder, 'out.zip')], { encoding: 'utf8' }).trim().split('\n'), names);
      for (const [index, month] of ['February', 'March', 'April'].entries()) assert.match(execFileSync('unzip', ['-p', join(folder, 'out.zip'), names[index]], { encoding: 'utf8' }), new RegExp(`"${month}"`));
      assert.deepEqual(await page.locator('#recipe-result a[download]').evaluateAll((links) => links.map((link) => link.download)), names);
      const kept = await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').map((entry) => entry.name)), (list) => list.length >= 3, 'the results are not kept');
      assert.deepEqual(kept.sort(), names);
      // Without Batch, a file gives what the tool names it.
      await page.locator('#recipe-batch').uncheck();
      await page.locator('#recipe-files').setInputFiles(textFile('alone.csv', 'a,b\n1,2\n'));
      await page.locator('[data-recipe-run-draft]').click();
      await ended(page);
      assert.equal(await page.locator('#recipe-result a[download]').first().getAttribute('download'), 'data.json');
    }),
  },
  {
    tool: 'recipes',
    name: 'Edit and Save change an own recipe, Save as new adds one, and no two have the same name',
    async run({ open }) {
      const session = await open(), { page } = session;
      await withRecipes(session, [{ title: 'First', steps: [{ id: 'json-to-xml', values: {}, kind: 'auto' }] }, { title: 'Weekly CSV', steps: [{ id: 'csv-to-json', values: {}, kind: 'auto' }, { id: 'json-to-xml', values: {}, kind: 'auto' }] }, { title: 'Last', kind: 'text', steps: ['case-converter', 'word-counter'] }], '#/recipes');
      const recipes = () => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:preferences')).recipes.map(({ id, title, text, steps }) => [id, title, text, steps.map((step) => step.id ?? step).join()]));
      const name = page.locator('[data-recipe-draft-name]'), saveAsNew = page.locator('[data-recipe-save="new"]'), save = page.locator('[data-recipe-save]').first();
      const before = await recipes();
      assert.equal(await saveAsNew.count(), 0);
      await row(page, 'Weekly CSV').locator('[data-recipe-load]').click();
      assert.match(await page.locator('#recipe-open').innerText(), /You are editing “Weekly CSV”/);
      await page.locator('[data-step-tool="1"]').selectOption('case-converter');
      await name.fill('Every week');
      await save.click();
      const changed = ['custom-1', 'Every week', 'CSV to JSON → Case Converter', 'csv-to-json,case-converter'];
      assert.deepEqual(await recipes(), [before[0], changed, before[2]]);
      assert.equal(await page.locator('.recipe-row', { hasText: 'Every week' }).count(), 1);
      assert.match(await page.locator('#recipe-open').innerText(), /You are editing “Every week”/);
      // A copy gets a name of its own, and is the one that is open from then on. The page knows that after a reload too.
      await saveAsNew.click();
      assert.equal(await name.inputValue(), 'Every week (2)');
      await page.reload();
      await page.locator('[data-step-tool="1"]').selectOption('word-counter');
      await save.click();
      const all = await recipes();
      assert.deepEqual(all.slice(0, 3), [before[0], changed, before[2]]);
      assert.deepEqual([all.length, ...all[3].slice(1)], [4, 'Every week (2)', 'CSV to JSON → Word Counter', 'csv-to-json,word-counter']);
      // A recipe of an old version, with only the ids of tools.
      await row(page, 'Last').locator('[data-recipe-load]').click();
      await name.fill('Oldest');
      await save.click();
      assert.deepEqual((await recipes())[2], ['custom-2', 'Oldest', 'Case Converter → Word Counter', 'case-converter,word-counter']);
      assert.match(await runRecipe(page, 'Oldest', { text: 'one two' }), /Done\.$/);
      // A built-in recipe is only copied. A recipe that is deleted while it is open is saved as a new one.
      await row(page, 'Archive secret scan').locator('[data-recipe-load]').click();
      assert.equal(await saveAsNew.count(), 0);
      await save.click();
      assert.equal((await recipes()).at(-1)[1], 'Archive secret scan (2)');
      await row(page, 'Archive secret scan (2)').locator('[data-recipe-delete]').click();
      assert.equal(await page.locator('#recipe-open').innerText(), '');
      await save.click();
      assert.equal((await recipes()).filter(([, title]) => title.startsWith('Archive')).length, 1);
    },
  },
  {
    tool: 'recipes',
    name: 'Edit and New recipe ask before they replace what is not saved in the builder',
    async run({ open }) {
      const session = await recipesPage(open, { dialogs: 'dismiss' }), { page } = session;
      const asked = () => session.log.splice(0).filter((line) => line.startsWith('dialog'));
      const builder = async () => [await page.locator('[data-recipe-draft-name]').inputValue(), ...await page.locator('[data-step-tool]').evaluateAll((all) => all.map((node) => node.value))];
      const edit = (title) => row(page, title).locator('[data-recipe-load]').click();
      // Nothing is lost with an empty builder, or with a recipe as it is in the list.
      await edit('PDF text to keywords');
      await edit('CSV to SQL query');
      await page.reload();
      await edit('JSON to XML');
      assert.deepEqual([await builder(), asked()], [['JSON to XML', 'json-to-xml'], []]);
      await page.locator('[data-recipe-draft-name]').fill('Unsaved big one');
      await page.locator('[data-recipe-add-step]').click();
      await page.locator('[data-step-tool="1"]').selectOption('case-converter');
      const mine = ['Unsaved big one', 'json-to-xml', 'case-converter'];
      await edit('JSON to XML');
      assert.deepEqual(await builder(), mine);
      assert.match(asked().join(), /What is in the builder is not saved\. Open “JSON to XML” instead\?/);
      await page.locator('[data-recipe-new]').click();
      assert.deepEqual([await builder(), asked().length], [mine, 1]);
      await page.locator('[data-recipe-save]').first().click();
      await edit('JSON to XML');
      await edit('Unsaved big one');
      assert.deepEqual([await builder(), asked()], [mine, []]);
      await page.locator('.recipe-step-values summary').last().click();
      await page.locator('[data-step-field="1:style"]').selectOption('title-case');
      await edit('JSON to XML');
      assert.match(asked().join(), /Your changes to “Unsaved big one” are not saved/);
      page.removeAllListeners('dialog');
      page.on('dialog', (dialog) => dialog.accept());
      await page.locator('[data-recipe-new]').click();
      assert.deepEqual(await builder(), ['', '']);
      assert.equal(await page.locator('#recipe-open').innerText(), '');
    },
  },
  {
    tool: 'recipes',
    name: 'the builder names a step without a tool instead of leaving it out of the run or the saved recipe',
    async run({ open }) {
      const session = await open(), { page } = session;
      await page.goto(session.origin + '/healthz');
      await page.evaluate(() => localStorage.setItem('localkit:recipe-draft', JSON.stringify({ name: 'Part', steps: ['json-formatter', 'tool-of-the-full-build', 'json-to-xml'].map((id) => ({ id, kind: 'auto', values: {} })) })));
      await page.goto(`${session.origin}/#/recipes`);
      const second = page.locator('[data-step-tool="1"]'), notice = () => page.locator('#notice').innerText();
      assert.match(await second.locator('option:checked').innerText(), /tool-of-the-full-build/);
      await page.locator('#recipe-input').fill('{"a":1}');
      for (const button of ['[data-recipe-run-draft]', '[data-recipe-save]']) {
        await page.locator(button).first().click();
        assert.match(await until(notice, Boolean, 'nothing is said'), /^Step 2 \(tool-of-the-full-build\) is not a runnable tool\./);
        assert.equal(await page.evaluate(() => document.activeElement.dataset.stepTool), '1');
        await page.evaluate(() => { document.querySelector('#notice').textContent = ''; });
      }
      await second.selectOption('');
      for (const button of ['[data-recipe-run-draft]', '[data-recipe-save]']) {
        await page.locator(button).first().click();
        assert.match(await until(notice, Boolean, 'nothing is said'), /^Step 2 has no tool\./);
        await page.evaluate(() => { document.querySelector('#notice').textContent = ''; });
      }
      assert.equal(await log(page), '');
      assert.equal(await page.locator('[data-recipe-delete]').count(), 0);
      await page.locator('[data-step-remove="1"]').click();
      await page.locator('[data-recipe-run-draft]').click();
      assert.match(await ended(page), /Done\.$/);
      // A saved recipe says it before its first step runs.
      await withRecipes(session, [{ title: 'From elsewhere', steps: [{ id: 'json-formatter', values: {} }, { id: 'tool-of-the-full-build', values: {} }] }], '#/recipes');
      const text = await runRecipe(page, 'From elsewhere', { text: '{"a":1}' });
      assert.match(text, /Failed: Step 2 \(tool-of-the-full-build\) is not a runnable tool\./);
      assert.doesNotMatch(text, /Step 1/);
    },
  },
  {
    tool: 'csv-chart',
    name: 'CSV to SQL query charts all rows of the file',
    async run({ open }) {
      const session = await recipesPage(open), { page } = session;
      const file = textFile('sales.csv', 'Day,Sum\n' + Array.from({ length: 12 }, (_, i) => `d${i + 1},${100 + i}\n`).join(''), 'text/csv');
      // Filled stretches on a line through the lower part of all bars.
      const bars = (where) => page.locator(`${where} canvas`).evaluate((canvas) => {
        const { data } = canvas.getContext('2d').getImageData(0, canvas.height - 80, canvas.width, 1);
        let count = 0;
        for (let x = 1; x < canvas.width; x++) if (data[x * 4 + 3] > 128 && data[x * 4 - 1] <= 128) count++;
        return count;
      });
      await runRecipe(page, 'CSV to SQL query', { files: file });
      assert.equal(await bars('#recipe-result'), 12);
      await page.goto(session.origin);
      await card(page, 'CSV to SQL query').click();
      await field(page, 'files').setInputFiles(file);
      await page.locator('#run').click();
      await until(() => hash(page), (value) => value === '#/tool/csv-chart', 'the second tool does not open');
      await page.locator('#result canvas').waitFor();
      assert.equal(await bars('#result'), 12);
    },
  },
  {
    tool: 'pdf-to-text',
    name: 'the note under a password in a recipe step says when it is asked for',
    async run({ open, fixtures }) {
      const files = await fixtures(), { page } = await recipesPage(open);
      const note = async (tool, id) => {
        await page.locator('[data-step-tool="0"]').selectOption(tool);
        await page.locator('.recipe-step-values').evaluate((details) => { details.open = true; });
        return page.locator('.recipe-field', { has: page.locator(`[data-step-field="0:${id}"]`) }).locator('small').innerText();
      };
      assert.equal(await note('hmac-signer', 'secret'), 'Not stored. You are asked for it whenever the saved recipe runs, or here if it is empty.');
      // Filled in here, the run uses it and asks nothing.
      await page.locator('[data-step-field="0:secret"]').fill('k');
      await page.locator('#recipe-input').fill('abc');
      await page.locator('[data-recipe-run-draft]').click();
      assert.match(await ended(page), /Done\.$/);
      assert.equal(await page.locator('.secrets-dialog').count(), 0);
      assert.equal(await note('vigenere-cipher', 'key'), 'Not stored. If you change it, you are asked for it whenever the saved recipe runs.');
      assert.match(await note('pdf-to-text', 'password'), /^Not stored\. If you fill it in, you are asked for it whenever the saved recipe runs\. If you leave it empty, you are not asked\.$/);
      const dialog = page.locator('.secrets-dialog');
      await page.locator('#recipe-files').setInputFiles(join(files, 'document.pdf'));
      await page.locator('[data-recipe-draft-name]').fill('Read');
      await page.locator('[data-recipe-save]').first().click();
      await start(page, 'Read');
      assert.match(await ended(page), /Done\.$/);
      await page.locator('[data-step-field="0:password"]').fill('localkit');
      await page.locator('[data-recipe-save]').first().click();
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('localkit:preferences')).recipes.map(({ steps }) => [steps[0].values, steps[0].ask])), [[{}, ['password']]]);
      await start(page, 'Read');
      await dialog.locator('input').fill('localkit');
      await dialog.locator('button[value="run"]').click();
      assert.match(await ended(page), /Done\.$/);
    },
  },
  {
    tool: 'csv-to-json',
    name: 'a picture and a PDF are refused where a recipe step reads text, also when they are named like a table',
    run: ({ open, fixtures }) => inFolder(async (folder) => {
      execFileSync('magick', ['-size', '30x30', 'gradient:red-blue', join(folder, 'tiny.png')]);
      const files = await fixtures(), png = await readFile(join(folder, 'tiny.png')), { page } = await recipesPage(open);
      await page.locator('[data-step-tool="0"]').selectOption('csv-to-json');
      await page.locator('#recipe-batch').check();
      await page.locator('#recipe-files').setInputFiles([
        { name: 'tiny.png', mimeType: 'image/png', buffer: png }, { name: 'renamed.csv', mimeType: 'text/csv', buffer: png },
        { name: 'contract.pdf', mimeType: 'application/pdf', buffer: await readFile(join(files, 'document.pdf')) }, textFile('good.csv', 'name,town\nAnna,Köln\n'),
      ]);
      await page.locator('[data-recipe-run-draft]').click();
      const text = await until(() => log(page), (value) => /worked/.test(value), 'the batch does not end');
      for (const name of ['tiny.png', 'renamed.csv', 'contract.pdf']) assert.ok(text.includes(`Failed: Step 1 (CSV to JSON) needs text, but ${name} is not a text file.`), `${name}: ${text}`);
      assert.match(text, /Done\. 1 of 4 files worked, 3 failed\.$/);
      assert.match(await shown(page), /Köln/);
    }),
  },
  {
    tool: 'word-counter',
    name: 'a text result of a recipe can be copied and downloaded, and one good file of a batch makes a ZIP',
    run: ({ open }) => inFolder(async (folder) => {
      const { page } = await recipesPage(open);
      const clicked = async (selector) => {
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator(selector).click()]);
        const path = join(folder, 'got-' + download.suggestedFilename());
        await download.saveAs(path);
        return { name: download.suggestedFilename(), path };
      };
      await page.evaluate(() => { window.copied = []; for (const type of ['copy', 'cut']) document.addEventListener(type, () => window.copied.push(String(getSelection()) || document.activeElement.value)); if (navigator.clipboard) navigator.clipboard.writeText = async (text) => { window.copied.push(text); }; });
      await page.locator('[data-step-tool="0"]').selectOption('word-counter');
      await page.locator('#recipe-batch').check();
      await page.locator('#recipe-files').setInputFiles([textFile('letter.txt', 'one two three'), { name: 'photo.bin', mimeType: 'application/octet-stream', buffer: Buffer.from([0, 1, 2, 255, 254, 0, 0, 9]) }]);
      await page.locator('[data-recipe-run-draft]').click();
      await until(() => log(page), (value) => /1 of 2 files worked/.test(value), 'the batch does not end');
      const zip = await clicked('[data-recipe-zip]');
      assert.equal(execFileSync('unzip', ['-Z1', zip.path], { encoding: 'utf8' }).trim(), 'letter.txt');
      const single = await clicked('[data-recipe-save-result]');
      assert.equal(single.name, 'letter.txt');
      const text = await readFile(single.path, 'utf8');
      assert.match(text, /^Words: 3$/m);
      assert.equal(execFileSync('unzip', ['-p', zip.path, 'letter.txt'], { encoding: 'utf8' }), text);
      assert.equal(await page.locator('#recipe-result [data-action="copy"]').count(), 1, 'the failed file has buttons');
      await page.locator('#recipe-result [data-action="copy"]').click();
      await until(() => page.evaluate(() => window.copied), (list) => list.at(-1) === text, 'Copy does not copy the figures');
      // One run on text, with an edit right before the button is pressed.
      await page.locator('[data-recipe-clear-files]').click();
      await page.locator('[data-step-tool="0"]').selectOption('case-converter');
      await page.locator('#recipe-input').fill('hello you');
      await page.locator('[data-recipe-run-draft]').click();
      await page.locator('#recipe-result .text-output').waitFor();
      assert.equal(await page.locator('[data-recipe-zip]').count(), 0);
      await page.locator('#recipe-result .text-output').fill('CHANGED');
      const changed = await clicked('[data-recipe-save-result]');
      assert.deepEqual([changed.name, await readFile(changed.path, 'utf8')], ['case-converter-result.txt', 'CHANGED']);
      // The text of this result is in its file, so there is nothing else to download.
      await page.locator('#recipe-input').fill('{"a":1}');
      await start(page, 'JSON to XML');
      await page.locator('#recipe-result a[download="data.xml"]').waitFor();
      await page.locator('#recipe-result [data-action="copy"]').click();
      await until(() => page.evaluate(() => window.copied.at(-1)), (value) => /<a>1<\/a>/.test(value), 'Copy does not copy the XML');
      assert.equal(await page.locator('[data-recipe-save-result]').isVisible(), false);
    }),
  },
  {
    tool: 'a custom tool',
    name: 'a chart that a recipe shows without a file can be downloaded as a picture',
    run: ({ open }) => inFolder(async (folder) => {
      const init = `if (location.protocol !== 'about:') localStorage.setItem('localkit:custom-tools', ${JSON.stringify(JSON.stringify([{ id: 'only-chart', name: 'Only chart', group: 'data', description: '', fields: [{ id: 'input', label: 'Input', type: 'textarea' }], run: "() => ({ chart: { mode: 'Bar', points: [['May', 2], ['June', 5]], label: 'Sum' } })" }]))})`;
      const { page } = await recipesPage(open, { init, context: { bypassCSP: true } });
      await page.locator('[data-step-tool="0"]').selectOption('only-chart');
      await page.locator('#recipe-input').fill('x');
      await page.locator('[data-recipe-run-draft]').click();
      await page.locator('#recipe-result canvas').waitFor();
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-recipe-save-result]').click()]);
      assert.equal(download.suggestedFilename(), 'only-chart-result.png');
      await download.saveAs(join(folder, 'chart.png'));
      assert.equal(execFileSync('magick', ['identify', '-format', '%m %wx%h', join(folder, 'chart.png')], { encoding: 'utf8' }), 'PNG 720x340');
      // CSV Charts saves the same picture for the same numbers.
      await page.locator('[data-step-tool="0"]').selectOption('csv-chart');
      await page.locator('#recipe-input').fill('Month,Sum\nMay,2\nJune,5\n');
      await page.locator('[data-recipe-run-draft]').click();
      const saved = page.locator('#recipe-result a[download="chart.png"]');
      await saved.waitFor();
      assert.deepEqual(Buffer.from(await saved.evaluate(async (node) => [...new Uint8Array(await (await fetch(node.href)).arrayBuffer())])), await readFile(join(folder, 'chart.png')));
      // A picture that cannot be made is named.
      await page.locator('[data-step-tool="0"]').selectOption('only-chart');
      await page.locator('[data-recipe-run-draft]').click();
      await page.locator('[data-recipe-save-result]').waitFor();
      await page.evaluate(() => { HTMLCanvasElement.prototype.toBlob = (done) => done(null); });
      await page.locator('[data-recipe-save-result]').click();
      await until(() => page.locator('#notice').innerText(), (text) => /only-chart-result: The browser could not save a PNG picture/.test(text), 'nothing is said about the picture');
    }),
  },
  {
    tool: 'recipes',
    name: 'the line under Files names the type of the files, not a file',
    async run({ open }) {
      const { page } = await recipesPage(open), line = () => page.locator('#recipe-detect').innerText();
      const says = (expected) => until(line, (text) => text.startsWith(expected) && /start with: \S/i.test(text), `the line does not begin with ${expected}`);
      const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, 0, 0, 0, 13]);
      const choose = (...files) => page.locator('#recipe-files').setInputFiles(files);
      await choose(textFile('a.csv', 'a,b\n1,2\n'));
      await says('File looks like CSV — start with: CSV');
      await choose(textFile('letter.txt', 'Dear Sam'));
      await says('File looks like plain text — start with:');
      await choose({ name: 'no ending', mimeType: '', buffer: png });
      await says('File looks like PNG — start with:');
      await choose(textFile('a.csv', 'a,b\n1,2\n'), { name: 'one.png', mimeType: 'image/png', buffer: png }, { name: 'two.png', mimeType: 'image/png', buffer: png });
      await says('Files look like CSV and PNG — start with:');
      await page.locator('[data-recipe-clear-files]').click();
      assert.equal(await line(), '');
    },
  },
  {
    tool: 'recipes',
    name: 'Run in the list of recipes goes to the result, unless the user goes elsewhere meanwhile',
    async run({ open }) {
      const { page } = await recipesPage(open);
      await page.setViewportSize({ width: 1280, height: 800 });
      const isInView = (selector) => page.locator(selector).evaluate((element) => {
        const { top } = element.getBoundingClientRect();
        return top >= document.querySelector('.topbar').getBoundingClientRect().bottom && top < innerHeight - 100;
      });
      await page.locator('#recipe-input').fill('{"a":1}');
      await page.evaluate(() => scrollTo(0, 0));
      await start(page, 'JSON to XML');
      await page.locator('#recipe-result a[download]').waitFor();
      await ended(page);
      await until(() => isInView('#recipe-result .text-output'), Boolean, 'the result is not in the visible part');
      assert.ok(await isInView('#recipe-log'), 'the log is not in the visible part');
      // A batch with a long log ends at its first result.
      await page.locator('#recipe-batch').check();
      await page.locator('#recipe-files').setInputFiles(Array.from({ length: 30 }, (_, i) => textFile(`data-${i}.json`, `{"a":${i}}`)));
      await page.evaluate(() => scrollTo(0, 0));
      await start(page, 'JSON to XML');
      await until(() => log(page), (text) => /30 of 30 files worked/.test(text), 'the batch does not end');
      await until(() => isInView('[data-recipe-zip]'), Boolean, 'the results of the batch are not in the visible part');
      // Someone who has gone back to the list stays there.
      await page.evaluate(() => scrollTo(0, 0));
      await page.evaluate(() => {
        const log = document.querySelector('#recipe-log');
        new MutationObserver((_, observer) => { if (log.children.length > 2) { observer.disconnect(); scrollTo(0, 0); } }).observe(log, { childList: true });
      });
      await start(page, 'JSON to XML');
      await until(() => log(page), (text) => /30 of 30 files worked/.test(text), 'the second batch does not end');
      await page.locator('[data-recipe-zip]').waitFor();
      await pause(300);
      assert.equal(await page.evaluate(() => scrollY), 0);
    },
  },
  {
    tool: 'recipes',
    name: 'opened step values stay open when steps are added, moved, removed or changed',
    async run({ open }) {
      const { page } = await recipesPage(open);
      const add = async (id) => { await page.locator('[data-recipe-add-step]').click(); await page.locator('[data-step-tool]').last().selectOption(id); };
      const state = (expected, label) => until(() => page.locator('.recipe-step-row').evaluateAll((rows) => rows.map((row) => [row.querySelector('[data-step-tool]').value, Boolean(row.querySelector('details')?.open)].join(' '))), (list) => list.join() === expected.join(), label);
      await page.locator('[data-step-tool="0"]').selectOption('case-converter');
      await page.locator('.recipe-step-values summary').first().click();
      await add('word-counter');
      await add('json-to-xml');
      await state(['case-converter true', 'word-counter false', 'json-to-xml false'], 'after adding');
      await page.locator('[data-step-move="1"][data-step="0"]').click();
      await state(['word-counter false', 'case-converter true', 'json-to-xml false'], 'after moving');
      await page.locator('[data-step-remove="0"]').click();
      await state(['case-converter true', 'json-to-xml false'], 'after removing');
      await page.locator('[data-step-tool="1"]').selectOption('word-counter');
      await state(['case-converter true', 'word-counter false'], 'after changing another tool');
      await page.locator('[data-step-tool="0"]').selectOption('slug-generator');
      await state(['slug-generator true', 'word-counter false'], 'after changing the tool of the open step');
      await page.locator('.recipe-step-values summary').first().click();
      await add('json-to-xml');
      await state(['slug-generator false', 'word-counter false', 'json-to-xml false'], 'after closing');
    },
  },
  {
    tool: 'recipes',
    name: 'an own recipe is deleted only after a question, and the page says that it is gone',
    async run({ open }) {
      for (const dialogs of ['dismiss', 'accept']) {
        const session = await open({ dialogs }), { page } = session;
        await withRecipes(session, [{ title: 'Mine', steps: [{ id: 'json-to-xml', values: {}, kind: 'auto' }] }], '#/recipes');
        await row(page, 'Mine').locator('[data-recipe-delete]').click();
        assert.ok(session.log.some((line) => line.includes('Delete the recipe “Mine”? This cannot be undone.')), 'no question');
        if (dialogs === 'accept') await until(() => page.locator('#notice').innerText(), (value) => value.includes('Recipe "Mine" deleted.'), 'the page does not say that the recipe is gone');
        const left = await page.evaluate(() => JSON.parse(localStorage.getItem('localkit:preferences')).recipes.length);
        assert.deepEqual([left, await page.locator('[data-recipe-delete]').count()], dialogs === 'accept' ? [0, 0] : [1, 1]);
      }
    },
  },
  {
    tool: 'csv-chart',
    name: 'the charts of a batch are named after the input files, in the ZIP and in Your Files',
    run: ({ open }) => inFolder(async (folder) => {
      const { page } = await recipesPage(open), names = ['sales-chart.png', 'costs-chart.png'];
      await page.locator('#recipe-batch').check();
      await runRecipe(page, 'CSV to SQL query', { files: [textFile('sales.csv', 'name,score\nAda,3\nBob,9\n'), textFile('costs.csv', 'name,score\nEve,4\nJo,2\n')] });
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-recipe-zip]').click()]);
      await download.saveAs(join(folder, 'out.zip'));
      assert.deepEqual(execFileSync('unzip', ['-Z1', join(folder, 'out.zip')], { encoding: 'utf8' }).trim().split('\n'), names);
      const kept = await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').map((entry) => entry.name)), (list) => list.length >= 2, 'the charts are not kept');
      assert.deepEqual(kept.sort(), names.toSorted());
    }),
  },
  {
    tool: 'toml-converter',
    name: 'the mark under a mistake stands below its place, in the result and in the log',
    async run({ open }) {
      const { page } = await recipesPage(open);
      await page.locator('[data-step-tool="0"]').selectOption('toml-converter');
      await page.locator('#recipe-input').fill('a = ');
      await page.locator('[data-recipe-run-draft]').click();
      await ended(page);
      const look = () => page.locator('#recipe-result .error, #recipe-log li').evaluateAll((all) => all.map((node) => node.querySelector('.quoted-lines')).filter(Boolean).map((node) => {
        const context = document.createElement('canvas').getContext('2d'), style = getComputedStyle(node);
        context.font = `16px ${style.fontFamily}`;
        return [style.whiteSpace, context.measureText('i').width === context.measureText('W').width, /a = \n +\^/.test(node.textContent)].join();
      }));
      assert.deepEqual(await look(), ['pre,true,true', 'pre,true,true']);
      // Both are drawn again when the page is opened again.
      await page.evaluate(() => { location.hash = '#/favorites'; });
      await page.waitForFunction(() => !document.querySelector('[data-recipes-page]'));
      await page.evaluate(() => { location.hash = '#/recipes'; });
      await page.locator('#recipe-result .error').waitFor();
      assert.deepEqual(await look(), ['pre,true,true', 'pre,true,true']);
      assert.doesNotMatch(await page.locator('#notice').innerText(), /\^/);
    },
  },
  {
    tool: 'wake-on-lan-builder',
    name: 'a step with a field of one line uses the first line of what it receives, and says so',
    async run({ open }) {
      const session = await open(), { page } = session;
      await withRecipes(session, [{ title: 'Wake', steps: [{ id: 'mac-address-generator', values: {}, kind: 'auto' }, { id: 'wake-on-lan-builder', values: {}, kind: 'auto' }] }], '#/recipes');
      await start(page, 'Wake');
      const text = await ended(page);
      assert.match(text, /Done\.$/);
      assert.match(text, /Wake-on-LAN Builder: takes one line and uses the first of the 5 lines\./);
      // The same recipe on the pages of its tools.
      await page.evaluate(() => { location.hash = '#/'; });
      await card(page, 'Wake').click();
      await page.locator('#run').click();
      await until(() => hash(page), (value) => value === '#/tool/wake-on-lan-builder', 'the second tool does not open');
      await until(() => field(page, 'mac').inputValue(), (value) => /^[\dA-F]{2}(?::[\dA-F]{2}){5}$/i.test(value), 'the field does not hold one address');
      await until(() => result(page).innerText(), (value) => /Packet bytes\s*102/.test(value), 'the second tool gives no packet');
      assert.match(await page.locator('.pipeline-bar').innerText(), /takes one line and uses the first of the 5 lines\./);
    },
  },
  {
    tool: 'openpgp-tool',
    name: 'Hebrew and Arabic text runs from right to left in the fields of the Recipes page',
    async run({ open }) {
      const { page } = await recipesPage(open);
      // Which text fields have the style, by the text that was typed there.
      const fields = page.locator('#recipe-input, [data-recipe-draft-name], [data-step-field]:is(textarea, [type="text"])');
      const styled = () => fields.evaluateAll((all) => all.map((node) => [node.dataset.stepField || node.id || 'name', getComputedStyle(node).unicodeBidi === 'plaintext'].join(' ')).sort());
      const everywhere = async (text) => { for (const field of await fields.all()) await field.fill(text); return styled(); };
      for (const [tool, field] of [['openpgp-tool', '0:key'], ['image-watermark', '0:caption']]) {
        await page.locator('[data-step-tool="0"]').selectOption(tool);
        await page.locator('.recipe-step-values').first().evaluate((node) => { node.open = true; });
        const plain = await everywhere('plain words'), hebrew = await everywhere('שלום עולם.');
        assert.ok(plain.includes(`${field} false`) && plain.length > 2, plain.join());
        assert.deepEqual([plain.filter((line) => line.endsWith('true')), hebrew.filter((line) => line.endsWith('false'))], [[], []], tool);
      }
      // The texts and their direction are there again when the page or the list of steps is drawn anew.
      const caption = page.locator('[data-step-field="0:caption"]');
      await page.locator('[data-recipe-add-step]').click();
      assert.deepEqual([await caption.inputValue(), (await styled()).filter((line) => line.endsWith('false'))], ['שלום עולם.', []]);
      await page.evaluate(() => { location.hash = '#/tool/json-to-xml'; });
      await page.locator('#tool-form').waitFor();
      await page.evaluate(() => { location.hash = '#/recipes'; });
      await page.locator('[data-recipes-page]').waitFor();
      assert.deepEqual([await caption.inputValue(), await page.locator('#recipe-input').inputValue(), (await styled()).filter((line) => line.endsWith('false'))], ['שלום עולם.', 'שלום עולם.', []]);
      // One very long line would take seconds for every key.
      await page.locator('#recipe-input').fill('שלום ' + 'x'.repeat(150000));
      assert.ok((await styled()).includes('recipe-input false'));
    },
  },
  {
    tool: 'pdf-merge',
    name: 'the files of a recipe are listed, can be moved, removed and added to, and are merged in that order',
    async run({ open }) {
      const { page } = await recipesPage(open, { plainHttp: true, viewport: { width: 390, height: 844 } });
      const { PDFDocument } = await import('pdf-lib');
      // Each file has a page of its own width, which tells the pages of the result apart.
      const pdf = async (name, width) => {
        const made = await PDFDocument.create();
        made.addPage([width, 300]);
        return { name, mimeType: 'application/pdf', buffer: Buffer.from(await made.save()) };
      };
      const [a, b, c, d, e] = await Promise.all([['a.pdf', 101], ['b.pdf', 102], ['c.pdf', 103], ['d.pdf', 104], ['e.pdf', 105]].map((file) => pdf(...file)));
      const list = page.locator('[data-recipe-file-list]'), listed = () => list.locator('span').allInnerTexts().then((all) => all.map((name) => name[0]).join(''));
      const press = (name) => list.getByRole('button', { name, exact: true }).click();
      const inField = () => page.locator('#recipe-files').evaluate((node) => [...node.files].map((file) => file.name[0]).join(''));
      const focused = () => page.evaluate(() => document.activeElement.getAttribute('aria-label') || document.activeElement.id || document.activeElement.innerText.trim());
      const add = async (...files) => {
        const [chooser] = await Promise.all([page.waitForEvent('filechooser'), press('Add more files')]);
        assert.equal(chooser.isMultiple(), true);
        await chooser.setFiles(files);
      };
      assert.equal(await list.isVisible(), false);
      await page.locator('#recipe-files').setInputFiles([a]);
      assert.equal(await list.locator('[data-move-file]').count(), 0);
      await add(b, c);
      await until(listed, (now) => now === 'abc', 'files are not added to the list');
      assert.equal(await focused(), 'Add more files');
      assert.equal(await list.getByRole('button', { name: 'Move up a.pdf (1 of 3)' }).isDisabled(), true);
      await press('Move up c.pdf (3 of 3)');
      assert.deepEqual([await listed(), await focused()], ['acb', 'Move up c.pdf (2 of 3)']);
      await page.keyboard.press('Enter');
      assert.deepEqual([await listed(), await inField(), await focused()], ['cab', 'cab', 'Move down c.pdf (1 of 3)']);
      await page.locator('[data-step-tool="0"]').selectOption('pdf-merge');
      await page.locator('[data-recipe-run-draft]').click();
      assert.match(await ended(page), /Done\.$/);
      const bytes = await page.locator('#recipe-result a[download]').first().evaluate(async (node) => [...new Uint8Array(await (await fetch(node.href)).arrayBuffer())]);
      assert.deepEqual((await PDFDocument.load(Uint8Array.from(bytes))).getPages().map((one) => one.getWidth()), [103, 101, 102]);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the list is wider than a phone');
      await add(d);
      await until(listed, (now) => now === 'cabd', 'a file is not added to the end');
      await press('Remove a.pdf');
      assert.deepEqual([await listed(), await inField(), await focused()], ['cbd', 'cbd', 'recipe-files']);
      // The order is still there when the page is opened again.
      await page.evaluate(() => { location.hash = '#/favorites'; });
      await page.waitForFunction(() => !document.querySelector('[data-recipes-page]'));
      await page.evaluate(() => { location.hash = '#/recipes'; });
      await list.waitFor();
      assert.deepEqual([await listed(), await inField()], ['cbd', 'cbd']);
      // Choosing in the field itself replaces the list.
      await page.locator('#recipe-files').setInputFiles([e]);
      assert.equal(await listed(), 'e');
      await page.locator('[data-recipe-clear-files]').click();
      assert.deepEqual([await list.isVisible(), await inField()], [false, '']);
    },
  },
  {
    tool: 'case-converter',
    name: 'a recipe that ends with an empty text says so and offers nothing to copy',
    async run({ open }) {
      const { page } = await recipesPage(open), buttons = page.locator('#recipe-result button:visible');
      const run = async (text) => { await page.locator('#recipe-input').fill(text); await page.locator('[data-recipe-run-draft]').click(); assert.match(await ended(page), /Done\.$/); };
      await page.locator('[data-step-tool="0"]').selectOption('case-converter');
      for (const text of ['', ' \n ']) {
        await run(text);
        assert.equal((await shown(page)).trim(), 'The recipe finished with no text or file output.', JSON.stringify(text));
        assert.equal(await buttons.count(), 0);
      }
      await run('one');
      assert.doesNotMatch(await shown(page), /finished with no text/);
      assert.equal(await buttons.count(), 2);
    },
  },
  {
    tool: 'pdf-watermark',
    name: 'a color in the step values is shown as an area',
    async run({ open }) {
      const { page } = await recipesPage(open);
      await page.locator('[data-step-tool="0"]').selectOption('pdf-watermark');
      await page.locator('.recipe-step-values summary').first().click();
      const area = await page.locator('.recipe-step-fields input[type="color"]').first().evaluate((input) => {
        const style = getComputedStyle(input);
        return input.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      });
      assert.ok(area >= 18, `the area of the color is ${area} pixels high`);
    },
  },
  {
    tool: 'pdf-to-text',
    name: 'an optional password that is emptied after a reload is no longer asked for',
    async run({ open }) {
      const { page } = await recipesPage(open), password = page.locator('[data-step-field="0:password"]'), note = page.locator('.recipe-field', { has: password }).locator('small');
      const stored = () => page.evaluate(() => [JSON.parse(localStorage.getItem('localkit:preferences')).recipes[0].steps[0].ask ?? null, JSON.parse(localStorage.getItem('localkit:recipe-draft')).steps[0].ask ?? null]);
      const openValues = () => page.locator('.recipe-step-values').evaluate((details) => { details.open = true; });
      const save = () => page.locator('[data-recipe-save]').first().click();
      await page.locator('[data-step-tool="0"]').selectOption('pdf-to-text');
      await page.locator('[data-recipe-draft-name]').fill('Read');
      await openValues();
      await password.fill('localkit');
      assert.equal(await note.innerText(), 'Not stored. You are asked for it whenever the saved recipe runs.');
      await save();
      assert.deepEqual(await stored(), [['password'], ['password']]);
      await page.reload();
      await page.locator('[data-recipes-page]').waitFor();
      await openValues();
      assert.equal(await note.innerText(), 'Not stored. You are asked for it whenever the recipe runs.');
      // Saving without a change keeps the question.
      await save();
      assert.deepEqual((await stored())[0], ['password']);
      await password.fill('y');
      await password.fill('');
      assert.match(await note.innerText(), /If you leave it empty, you are not asked\.$/);
      assert.deepEqual(await stored(), [['password'], null]);
      await save();
      assert.deepEqual(await stored(), [null, null]);
    },
  },
  {
    tool: 'recipes',
    name: 'Save as new keeps the year in the name of a recipe',
    async run({ open }) {
      const session = await open(), { page } = session, titles = () => page.locator('.recipe-row strong').allInnerTexts();
      await withRecipes(session, [{ title: 'Budget (2024)', steps: [{ id: 'json-to-xml', values: {}, kind: 'auto' }] }], '#/recipes');
      await row(page, 'Budget (2024)').locator('[data-recipe-load]').click();
      for (const number of [2, 3]) {
        await page.locator('[data-recipe-save="new"]').click();
        await until(titles, (list) => list.at(-1) === `Budget (2024) (${number})`, 'the copy has another name');
      }
    },
  },
  {
    tool: 'epub-reader',
    name: 'Download and the ZIP of a batch hold the document or picture that a result shows, or the figures that are the result',
    run: ({ open, fixtures }) => inFolder(async (folder) => {
      const files = await fixtures(), { page } = await recipesPage(open), epub = await readFile(join(files, 'sample.epub'));
      const list = (path) => execFileSync('unzip', ['-Z1', path], { encoding: 'utf8' }).trim().split('\n').sort();
      const run = async (tool, chosen, batch = false) => {
        await page.locator('[data-step-tool="0"]').selectOption(tool);
        await page.locator('#recipe-batch').setChecked(batch);
        await page.locator('#recipe-files').setInputFiles(chosen);
        await page.locator('[data-recipe-run-draft]').click();
        assert.match(await ended(page), /Done\./);
        await page.locator(batch ? '[data-recipe-zip]' : '[data-recipe-save-result]').waitFor();
      };
      const save = async (selector) => {
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator(selector).first().click()]), name = download.suggestedFilename();
        await download.saveAs(join(folder, name));
        return name;
      };
      const book = { name: 'one.epub', mimeType: 'application/epub+zip', buffer: epub };
      await run('epub-reader', book);
      assert.equal(await save('[data-recipe-save-result]'), 'epub-reader-result.html');
      assert.match(await readFile(join(folder, 'epub-reader-result.html'), 'utf8'), /^<!doctype html>[^]*Chapter 1/);
      await run('epub-reader', [book, { ...book, name: 'two.epub' }], true);
      assert.deepEqual(list(join(folder, await save('[data-recipe-zip]'))), ['one.html', 'two.html']);
      assert.equal(await save('[data-recipe-save-result]'), 'one.html');
      execFileSync('magick', ['-size', '64x64', 'xc:red', join(folder, 'a.pdf')]);
      await run('pdf-viewer', join(folder, 'a.pdf'));
      assert.equal(await save('[data-recipe-save-result]'), 'pdf-viewer-result.png');
      assert.equal(execFileSync('magick', [join(folder, 'pdf-viewer-result.png'), '-format', '%[hex:p{20,20}]', 'info:'], { encoding: 'utf8' }).slice(0, 6), 'FF0000');
      // The list of what the camera has written is the result, and so are the figures of a picture without it. The picture shown
      // beside them is only a smaller view.
      const jpeg = execFileSync('magick', ['-size', '64x64', 'xc:red', 'jpg:-']), tiff = Buffer.from('49492a00080000000100' + '0f010200060000001a000000' + '00000000' + '43616e6f6e00', 'hex');
      const exif = Buffer.concat([Buffer.from([0xff, 0xe1, 0, tiff.length + 8]), Buffer.from('Exif\0\0'), tiff]);
      await run('image-metadata', { name: 'photo.jpg', mimeType: 'image/jpeg', buffer: Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]) });
      assert.equal(await save('[data-recipe-save-result]'), 'image-metadata-result.txt');
      assert.match(await readFile(join(folder, 'image-metadata-result.txt'), 'utf8'), /"Canon"/);
      const wide = { name: 'wide.png', mimeType: 'image/png', buffer: execFileSync('magick', ['-size', '3000x200', 'xc:red', 'png:-']) }, small = { name: 'small.jpg', mimeType: 'image/jpeg', buffer: jpeg };
      await run('image-dimensions', wide);
      assert.equal(await save('[data-recipe-save-result]'), 'image-dimensions-result.txt');
      assert.match(await readFile(join(folder, 'image-dimensions-result.txt'), 'utf8'), /^Width: 3000\nHeight: 200\n/);
      await run('image-dimensions', [wide, small], true);
      assert.deepEqual(list(join(folder, await save('[data-recipe-zip]'))), ['small.txt', 'wide.txt']);
    }),
  },
  {
    tool: 'csv-to-json',
    name: 'one file with Batch ticked gives results that are named after it, in the ZIP and in Your Files',
    run: ({ open }) => inFolder(async (folder) => {
      const { page } = await recipesPage(open), kept = [];
      await page.locator('#recipe-batch').check();
      await page.locator('#recipe-files').setInputFiles(textFile('orders.csv', 'm,v\nMay,2\n'));
      for (const [tool, name] of [['csv-analyzer', 'orders.txt'], ['csv-to-json', 'orders-data.json']]) {
        await page.locator('[data-step-tool="0"]').selectOption(tool);
        await page.locator('[data-recipe-run-draft]').click();
        assert.match(await ended(page), /Done\.$/);
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-recipe-zip]').click()]);
        await download.saveAs(join(folder, tool + '.zip'));
        assert.equal(execFileSync('unzip', ['-Z1', join(folder, tool + '.zip')], { encoding: 'utf8' }).trim(), name);
        kept.unshift(name);
        await until(() => page.evaluate(() => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').map((entry) => entry.name)), (list) => list.join() === kept.join(), 'Your Files has other names');
      }
    }),
  },
  {
    tool: 'recipes',
    name: 'Run recipe goes to a result out of sight also when an earlier result is on the page',
    async run({ open }) {
      for (const [prior, height] of [['result', 800], ['error', 800], ['batch', 800], ['result', 844]]) {
        const { page, close } = await recipesPage(open);
        await page.setViewportSize({ width: height === 844 ? 390 : 1280, height });
        const run = async () => { await page.locator('[data-recipe-run-draft]').click(); await until(() => page.locator('[data-recipe-stop]').isHidden(), Boolean, 'the recipe does not end'); await ended(page); };
        const top = () => page.locator('#recipe-result').evaluate((element) => element.getBoundingClientRect().top);
        await page.locator('[data-step-tool="0"]').selectOption('csv-to-json');
        if (prior !== 'batch') {
          await page.locator('#recipe-input').fill(prior === 'error' ? '"a' : 'a,b\n1,2');
          await run();
        }
        await page.locator('#recipe-batch').check();
        await page.locator('#recipe-files').setInputFiles(Array.from({ length: 40 }, (_, i) => textFile(`d${i}.csv`, `a,b\n${i},2\n`)));
        if (prior === 'batch') { await run(); await page.locator('[data-recipe-run-draft]').scrollIntoViewIfNeeded(); }
        await run();
        await until(top, (value) => value >= 0 && value < 300, `the result is out of sight after an earlier ${prior} at ${height}`, 10000);
        assert.equal(await page.locator('#recipe-result').evaluate((element) => element.parentElement.style.minHeight), '');
        await close?.();
      }
    },
  },
  {
    tool: 'markdown-to-pdf',
    name: 'a picture for a tool that needs text, and a file that is gone, are named with the step',
    run: ({ open }) => inFolder(async (folder) => {
      const { page } = await recipesPage(open), path = join(folder, 'tiny.png'), gone = join(folder, 'gone.csv');
      execFileSync('magick', ['-size', '30x30', 'gradient:red-blue', path]);
      const run = async (tool) => { await page.locator('[data-step-tool="0"]').selectOption(tool); await page.locator('[data-recipe-run-draft]').click(); return ended(page); };
      await page.locator('#recipe-files').setInputFiles(path);
      for (const [tool, name] of [['markdown-to-pdf', 'Markdown to PDF'], ['text-to-pdf', 'Text to PDF'], ['html-to-pdf', 'HTML to PDF']]) {
        assert.ok((await run(tool)).endsWith(`Failed: Step 1 (${name}) needs text, but tiny.png is not a text file.`), await log(page));
      }
      for (const [tool, name] of [['csv-to-json', 'CSV to JSON'], ['case-converter', 'Case Converter']]) {
        await writeFile(gone, 'a,b\n1,2\n');
        await page.locator('#recipe-files').setInputFiles(gone);
        // The browser notes the date of the file with the first reading.
        await page.locator('#recipe-files').evaluate((input) => input.files[0].arrayBuffer().then(() => {}));
        await rm(gone);
        const text = await run(tool);
        assert.ok(text.split('\n').at(-1).startsWith(`Failed: Step 1 (${name}): `), text);
      }
    }),
  },
];
