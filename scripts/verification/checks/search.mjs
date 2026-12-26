// The search in all its places: the dialog behind Ctrl+K and the start page, and the field above the list of all tools.
import assert from 'node:assert/strict';

const WORDS = /\/search-words[^/]*\.json/;
const idOf = (href) => href.replace(/^#\/tool\//, '').split('?')[0];
const inDialog = (page) => page.locator('#search-results a.search-item').evaluateAll((rows) => rows.map((row) => row.getAttribute('href'))).then((list) => list.map(idOf));
const inList = (page) => page.locator('#main .tool-card').evaluateAll((cards) => cards.map((card) => (card.matches('a') ? card : card.querySelector('a[href^="#/tool/"]')).getAttribute('href'))).then((list) => list.map(idOf));
async function visit({ page, origin }, hash, wanted) {
  await page.goto('about:blank');
  await page.goto(`${origin}/${hash}`);
  await page.waitForSelector(wanted);
  return page;
}
// Until the words are loaded, names and descriptions answer. The page draws the list again by itself then.
const wordsAreThere = (page) => page.waitForFunction(() => document.querySelector('#search-results a.search-item')?.getAttribute('href').startsWith('#/tool/image-editor'));
async function openDialog(page) {
  await page.keyboard.press('Control+k');
  await page.fill('#search-input', 'photoshop');
  await wordsAreThere(page);
}
// Holds back or refuses the file with the words. `rules.answer` is 'wait', 'refuse' or 'give'.
async function control(page, answer) {
  const rules = { answer, asked: 0, waiting: [] };
  await page.route(WORDS, (route) => {
    rules.asked++;
    if (rules.answer === 'wait') rules.waiting.push(route);
    else return rules.answer === 'refuse' ? route.fulfill({ status: 404, body: '' }) : route.continue();
  });
  return rules;
}

export const checks = [
  {
    tool: 'video-converter',
    name: 'the search dialog puts the tool that is meant first for file types and everyday words',
    async run({ open }) {
      const session = await open({ plainHttp: true }), missed = [];
      const page = await visit(session, '#/browse', '#main .tool-card');
      await openDialog(page);
      for (const [query, wanted] of Object.entries({
        mov: 'video-converter', 'mp4 to mp3': 'extract-audio', 'png to icon': 'favicon-generator', 'jpg to icon': 'favicon-generator', 'open rar file': '7z-browser', 'open 7z file': '7z-browser',
        'collage maker': 'image-combine', 'blur faces': 'image-redact', 'csv to excel converter': 'data-suite', 'todo app': 'kanban-board', 'cm to feet': 'length-converter',
        'make photo smaller': 'image-compress', 'verify md5': 'file-hash', 'sha 256': 'hash-generator', '8px': 'grid-calculator', 'remove pages by range': 'pdf-delete-pages', 'convert dpi': 'dpi-calculator',
        'free video converter': 'video-converter', 'online json viewer': 'json-viewer', 'mp4 to wav': 'extract-audio', 'mp4 to jpg': 'video-frames', unrar: '7z-browser', 'zip to tar': 'archive-converter',
        'photo to jpg': 'image-convert', 'convert to pdf': 'images-to-pdf', 'text from image': 'ocr-studio', 'ebook reader': 'epub-reader', 'pdf size reducer': 'pdf-compress', 'to do': 'kanban-board',
        'combine my pdf files': 'pdf-merge', 'pasword generater': 'password-generator', 'unknownword merge pdf': 'pdf-merge',
      })) {
        await page.fill('#search-input', query);
        const [first] = await inDialog(page);
        if (first !== wanted) missed.push(`${query}: ${first}`);
      }
      assert.deepEqual(missed, []);
      // The page or action of a name still comes before tools.
      for (const [query, action] of [['open settings', 'palette-settings'], [' Open   Settings ', 'palette-settings'], ['settings', 'palette-settings'], ['open recent files', 'palette-recent'], ['dark mode', 'palette-theme']]) {
        await page.fill('#search-input', query);
        assert.equal(await page.locator('#search-results .search-item').first().getAttribute('data-action'), action, query);
      }
      await page.fill('#search-input', 'make photo smaller');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => location.hash.startsWith('#/tool/image-compress'));
    },
  },
  {
    tool: 'jpg-to-png',
    name: 'arrows, signs, nouns, British spellings and "pdf converter" find what is meant, in the dialog and in the list of all tools',
    async run({ open }) {
      const session = await open({ plainHttp: true }), missed = [];
      const page = await visit(session, '#/browse', '#main .tool-card');
      const wanted = Object.entries({
        'jpg->png': 'jpg-to-png', 'jpg > png': 'jpg-to-png', 'jpg → webp': 'jpg-to-webp', 'json -> csv': 'json-to-csv', qr: 'qr-generator', notes: 'secure-notes', weekdays: 'working-days', 'diff files': 'file-compare',
        'file comparison': 'file-compare', 'checksum verification': 'sums-verifier', 'size reduction': 'pdf-compress', minification: 'json-minifier', 'analyse csv': 'csv-analyzer', 'summarise text': 'text-summarizer', 'minimise css': 'css-minifier',
        'pdf converter': 'images-to-pdf', 'word file converter': 'docx-to-pdf', 'mqtt port': 'common-ports-reference',
      });
      await openDialog(page);
      for (const [query, id] of wanted) {
        await page.fill('#search-input', query);
        const [first] = await inDialog(page);
        if (first !== id) missed.push(`${query}: ${first}`);
      }
      for (const query of ['?', '😀', '***']) {
        await page.fill('#search-input', query);
        const found = await inDialog(page);
        if (found.length) missed.push(`${query}: ${found.length} tools`);
      }
      await page.fill('#search-input', 'jpg->png');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => location.hash.startsWith('#/tool/'));
      if (!page.url().includes('#/tool/jpg-to-png')) missed.push(`Enter opens ${page.url()}`);
      await visit(session, '#/browse', '#main .tool-card');
      await page.fill('#catalog-filter', 'photoshop');
      await page.waitForFunction(() => document.querySelector('#catalog-items a[href^="#/tool/image-editor"]'));
      // From here on the words are there, and the list is drawn with the key press.
      for (const [query, id] of [...wanted, ['?', undefined], ['😀', undefined], ['...', undefined]]) {
        await page.fill('#catalog-filter', query);
        const found = await inList(page);
        if (found[0] !== id) missed.push(`list, ${query}: ${found[0]}`);
      }
      assert.deepEqual(missed, []);
    },
  },
  {
    tool: 'archive-converter',
    name: 'makers and converters, joined file types, commands, questions and numbers find what is meant, in the dialog and in the list of all tools',
    async run({ open }) {
      const session = await open({ plainHttp: true }), missed = [];
      const page = await visit(session, '#/browse', '#main .tool-card');
      const wanted = Object.entries({
        'zip converter': 'archive-converter', 'convert zip files': 'archive-converter', 'pdf creator': 'text-to-pdf', 'create a pdf': 'text-to-pdf', 'picture frame': 'image-border', 'framed photo': 'image-border',
        heictopng: 'image-convert', mp4topng: 'video-frames', jpg2pdf: 'images-to-pdf', word2pdf: 'docx-to-pdf', mp42gif: 'video-to-gif', 'who made this photo': 'image-metadata', 'correct the date of my photos': 'exif-date-renamer',
        'pdf won’t print': 'pdf-unlock', 'make my pdf safe to send': 'pdf-protect', 'diff -r': 'folder-compare', 'nginx -t': 'proxy-config-checker', 'ssh-keygen -t ed25519': 'ssh-key-generator', 'utf-8 bytes': 'hex-encoder', 'is it utf-8': 'encoding-detector',
      });
      await openDialog(page);
      for (const [query, id] of wanted) {
        await page.fill('#search-input', query);
        const [first] = await inDialog(page);
        if (first !== id) missed.push(`${query}: ${first}`);
      }
      for (const [query, ids] of [['pdf maker', ['images-to-pdf', 'text-to-pdf', 'html-to-pdf', 'docx-to-pdf']], ['code 128', ['barcode-generator', 'barcode-scanner']], ['x.509', ['cert-inspector', 'pem-der-converter']]]) {
        await page.fill('#search-input', query);
        const found = (await inDialog(page)).slice(0, 6);
        for (const id of ids) if (!found.includes(id)) missed.push(`${query}: no ${id}`);
      }
      assert.deepEqual(missed, []);
      await page.fill('#search-input', 'heic2jpg');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => location.hash.startsWith('#/tool/'));
      if (!page.url().includes('#/tool/image-convert')) missed.push(`Enter opens ${page.url()}`);
      await visit(session, '#/browse', '#main .tool-card');
      await page.fill('#catalog-filter', 'photoshop');
      await page.waitForFunction(() => document.querySelector('#catalog-items a[href^="#/tool/image-editor"]'));
      for (const [query, id] of wanted) {
        await page.fill('#catalog-filter', query);
        const [first] = await inList(page);
        if (first !== id) missed.push(`list, ${query}: ${first}`);
      }
      assert.deepEqual(missed, []);
    },
  },
  {
    tool: 'unit-converter',
    name: 'a tool that has just the typed text as an expression comes first, and authorization, organization and frames mean what they say',
    async run({ open }) {
      const session = await open({ plainHttp: true }), missed = [];
      const page = await visit(session, '#/browse', '#main .tool-card');
      await openDialog(page);
      const wanted = Object.entries({
        'conversion table': 'unit-converter', 'picture from characters': 'image-to-ascii', 'image as pointer': 'cursor-generator', 'still from gif': 'gif-to-png',
        authorization: 'basic-auth-header', authorisation: 'basic-auth-header', 'bearer authorization': 'basic-auth-header', 'organisation chart': 'mermaid-studio', frames: 'video-frames', 'convert frames': 'video-frames', frame: 'image-border',
      });
      for (const [query, id] of wanted) {
        await page.fill('#search-input', query);
        const [first] = await inDialog(page);
        if (first !== id) missed.push(`${query}: ${first}`);
      }
      await visit(session, '#/browse', '#main .tool-card');
      await page.fill('#catalog-filter', 'photoshop');
      await page.waitForFunction(() => document.querySelector('#catalog-items a[href^="#/tool/image-editor"]'));
      for (const [query, id] of wanted) {
        await page.fill('#catalog-filter', query);
        const [first] = await inList(page);
        if (first !== id) missed.push(`list, ${query}: ${first}`);
      }
      assert.deepEqual(missed, []);
    },
  },
  {
    tool: 'pdf-compress',
    name: 'the start page opens the same search, and Enter opens the first tool',
    async run({ open }) {
      const session = await open();
      for (const button of ['.hero-actions [data-action="search"]', '.global-search']) {
        const page = await visit(session, '#/', '.hero');
        await page.click(button);
        await page.keyboard.type('make pdf smaller');
        await page.waitForFunction(() => document.querySelector('#search-results a.search-item')?.getAttribute('href').startsWith('#/tool/pdf-compress'));
        await page.keyboard.press('Enter');
        await page.waitForFunction(() => location.hash.startsWith('#/tool/pdf-compress'));
      }
    },
  },
  {
    tool: 'grid-calculator',
    name: 'the list of all tools finds tools by everyday words and former names, and stays short',
    async run({ open }) {
      const session = await open();
      const page = await visit(session, '#/browse', '#main .tool-card'), all = (await inList(page)).length;
      const wanted = [['photoshop', 'image-editor'], ['8px', 'grid-calculator'], ['8px grid calculator', 'grid-calculator'], ['remove pages by range', 'pdf-delete-pages'], ['json schema generator', 'json-schema'],
        ['convert dpi', 'dpi-calculator'], ['flip and crop', 'image-transform'], ['create icon', 'favicon-generator'], ['icons', 'favicon-generator'], ['collage maker', 'image-combine'], ['shrink holiday pictures', 'image-compress']];
      for (const [query, id] of wanted) {
        await page.fill('#catalog-filter', query);
        await page.waitForFunction((id) => document.querySelector(`#catalog-items a[href^="#/tool/${id}"]`), id);
        const found = await inList(page);
        assert.ok(found.length < all / 10, `${query}: ${found.length}`);
        assert.equal(await page.locator('#filter-count').textContent(), `${found.length} tool${found.length === 1 ? '' : 's'}`);
      }
      await page.fill('#catalog-filter', '');
      assert.equal((await inList(page)).length, all);
    },
  },
  {
    tool: 'image-editor',
    name: 'a search that is typed before its words are loaded is answered again by itself, and keeps the cursor and the chosen result',
    async run({ open }) {
      const session = await open(), rules = await control(session.page, 'wait');
      const page = await visit(session, '#/browse', '#main .tool-card');
      await page.focus('#catalog-filter');
      await page.keyboard.type('photoshop');
      assert.deepEqual((await inList(page)).filter((id) => id === 'image-editor'), []);
      await page.keyboard.press('ArrowLeft');
      const give = async () => { rules.answer = 'give'; for (const route of rules.waiting.splice(0)) await route.continue(); };
      await give();
      await page.waitForFunction(() => document.querySelector('#catalog-items a[href^="#/tool/image-editor"]'));
      assert.deepEqual(await page.evaluate(() => [document.activeElement.id, document.activeElement.value, document.activeElement.selectionStart]), ['catalog-filter', 'photoshop', 8]);
      assert.equal(rules.asked, 1, 'the words are loaded once');

      rules.answer = 'wait';
      await visit(session, '#/', '.hero');
      await page.keyboard.press('Control+k');
      await page.keyboard.type('compress');
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowDown');
      const chosen = () => page.locator('#search-results .highlight strong').textContent();
      const before = await chosen(), rows = await inDialog(page);
      await give();
      await page.waitForFunction((old) => [...document.querySelectorAll('#search-results a.search-item')].map((row) => row.getAttribute('href').replace(/^#\/tool\//, '').split('?')[0]).join() !== old, rows.join());
      assert.equal(await chosen(), before);
      assert.equal(await page.evaluate(() => document.activeElement.id), 'search-input');
    },
  },
  {
    tool: 'pdf-merge',
    name: 'without its words the search answers from names and descriptions everywhere, says nothing about it, and tries again',
    async run({ open }) {
      const session = await open(), rules = await control(session.page, 'refuse');
      const page = await visit(session, '#/browse', '#main .tool-card');
      await page.fill('#catalog-filter', 'merge pdf');
      await page.waitForFunction(() => document.querySelector('#catalog-items .tool-card h3')?.textContent === 'Merge PDF');
      await visit(session, '#/', '.hero');
      await page.click('.hero-actions [data-action="search"]');
      for (const [query, wanted] of [['png to jpg', 'png-to-jpg'], ['word count', 'word-counter'], ['json formater', 'json-formatter'], ['compress image', 'image-compress']]) {
        await page.fill('#search-input', query);
        assert.equal((await inDialog(page))[0], wanted, query);
      }
      assert.ok(rules.asked > 1);
      assert.equal(await page.locator('#notice:not([hidden])').count(), 0);
      assert.deepEqual(session.log.filter((line) => /pageerror|dialog/.test(line)), []);
      rules.answer = 'give';
      await page.fill('#search-input', 'photoshop');
      await wordsAreThere(page);
    },
  },
];
