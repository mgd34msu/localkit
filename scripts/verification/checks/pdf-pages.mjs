import assert from 'node:assert/strict';
import { PDFName, decodePDFRawStream } from 'pdf-lib';
import {
  answersKept, answersPdf, answersShown, formattedPdf, formattedShown, manualPdf, metadataPdf, oddActionsPdf, pdfFile, scriptsPdf, tickPdf, viewKinds, viewsPdf, wholePdf,
} from '../pdf-samples.mjs';
import { difference, hasInk, qpdfCheck, readPdf, readPicture, render, words } from '../pdf-read.mjs';

const file = (name, buffer) => ({ name: name + '.pdf', mimeType: 'application/pdf', buffer });
const manual = file('manual', manualPdf(5));
const views = file('views', viewsPdf()), blankViews = file('blank', viewsPdf({ blank: true }));
const formPdf = (value) => file('form', pdfFile({
  1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] /DR << /Font << /Helv 6 0 R >> >> /DA (/Helv 12 Tf 0 g) >> >>', 2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources << >> /Annots [5 0 R] >>', 6: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  5: `<< /Type /Annot /Subtype /Widget /FT /Tx /T (Name) /V (${value}) /Rect [10 10 190 40] /P 3 0 R /F 4 >>`,
}));
const names = { Shared: 'SHAREDVALUE', 'Own.1': 'OWNVALUE 1', 'Own.2': 'OWNVALUE 2', 'Own.3': 'OWNVALUE 3', 'Own.4': 'OWNVALUE 4', 'Own.5': 'OWNVALUE 5' };
const numbersIn = (text, word) => [...new Set([...text.matchAll(new RegExp(word + ' (\\d)', 'g'))].map((match) => Number(match[1])))].sort();

async function make(open, tool, values) {
  const session = await open();
  const result = await session.runTool(tool, values);
  assert.equal(result.error, undefined, `${tool}: ${result.error}`);
  return result;
}
// The PDF that a tool makes. QPDF must accept it, and it may hold no page that is not shown.
async function makePdf(open, tool, values) {
  const { files, content } = await make(open, tool, values);
  return { ...(await inspect(files[0].bytes)), content };
}
async function inspect(bytes) {
  qpdfCheck(bytes);
  const read = await readPdf(bytes);
  assert.equal(read.loose, 0, 'the file holds pages that it does not show');
  return { ...read, bytes };
}
// What a file made from wholePdf('MAIN') and wholePdf('ADDED') says about the whole document. `opens` is a page number.
function wholeFacts({ document, text }) {
  const held = (name) => document.catalog.lookup(PDFName.of(name));
  const from = (word) => ['MAIN', 'ADDED'].filter((name) => text.includes(`${name} ${word}`));
  const opening = held('OpenAction')?.get(0);
  return {
    title: document.getTitle(), author: document.getAuthor(), language: held('Lang')?.decodeText(),
    opens: document.getPages().findIndex((page) => page.ref === opening) + 1, colours: from('COLOURS'), xmp: from('XMP'),
  };
}
const titleAndAuthor = ({ document }) => [document.getTitle(), document.getAuthor()];
const pageOwners = ({ document }) => document.getPages().map(({ node }) => (/% (\w)/.exec(Buffer.from(decodePDFRawStream(node.Contents().lookup?.(0) ?? node.Contents()).decode()).toString()) || [])[1]).join('');
function onlyPages(read, pages) {
  for (const word of ['SECRET PAGE', 'OWNVALUE', 'SPOKEN']) assert.deepEqual(numbersIn(read.text, word), pages, word);
}
// All pages of the views sample look the same to the reader, so their results must look the same too. The last page is
// drawn at another size inside, which rounds the edges of letters differently.
const same = (a, b, what) => { const share = difference(a, b); assert.ok(share < 0.35, `${what}: ${Math.round(share * 100)}% differs from the plain page`); };
function samePages(bytes, first = render(bytes, 1, 72)) {
  for (const [i, kind] of viewKinds.entries()) {
    // Poppler ignores the user unit of the last page and draws it at half the size.
    const other = render(bytes, i + 1, 72);
    same(first, Math.abs(other.width * 2 - first.width) < 2 ? render(bytes, i + 1, 144) : other, kind);
  }
  return first;
}

// PDF Studio with real mouse input. Positions are shares of the page as the preview shows it.
export async function studio(open, input, options = {}) {
  const session = await open({ viewport: { width: 1400, height: 1200 }, ...options });
  const page = await session.openTool('pdf-suite');
  const status = () => page.locator('[role=status]').first().textContent();
  const until = (words) => page.waitForFunction((source) => new RegExp(source).test(document.querySelector('#tool-widget [role=status]')?.textContent), words.source);
  await page.locator('[data-open]').setInputFiles(input);
  await until(/^Loaded/);
  // The first page is drawn after this message. It puts its own number into the field for the page.
  const shows = (number) => page.waitForFunction((n) => document.querySelector('[data-page-info]').textContent.startsWith(`Page ${n} of `), number);
  await shows(1);
  await page.locator('[data-zoom-actual]').click();
  const settle = () => page.waitForTimeout(350);
  await settle();
  const at = async (x, y) => { const box = await page.locator('[data-rotor]').boundingBox(); return [box.x + box.width * x, box.y + box.height * y]; };
  const api = {
    page, status, settle, until,
    async goTo(number) { await page.locator('[data-page-jump]').fill(String(number)); await page.locator('[data-page-jump]').press('Enter'); await shows(number); await settle(); },
    async press(name) { await page.locator(name).first().click(); await settle(); },
    async tool(name) { await page.locator(`[data-pdf-tool="${name}"]`).click(); },
    async click(x, y) { await page.mouse.click(...await at(x, y)); await settle(); },
    async drag(x, y, x2, y2) { await page.mouse.move(...await at(x, y)); await page.mouse.down(); await page.mouse.move(...await at(x2, y2), { steps: 4 }); await page.mouse.up(); await settle(); },
    async result(button) {
      await page.locator('[data-export-result]').evaluate((node) => { node.textContent = ''; });
      await page.locator(button).first().click();
      const link = page.locator('[data-export-result] a');
      await link.waitFor();
      return Buffer.from(await link.evaluate(async (node) => {
        const bytes = new Uint8Array(await (await fetch(node.href)).arrayBuffer());
        let text = '';
        for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return btoa(text);
      }), 'base64');
    },
    async pdf(button = '[data-export]') { return inspect(await api.result(button)); },
  };
  return api;
}

const marks = {
  'pdf-page-numbers': {}, 'pdf-header-footer': { header: 'My header', footer: 'My footer' }, 'pdf-sign': { label: 'Signed', x: 200, y: 100, size: 30 },
  'pdf-watermark': {}, 'pdf-add-date': { date: '2024-06-23' }, 'pdf-bates': {}, 'pdf-annotate': { action: 'Rectangle', x: 100, y: 50, width: 120, height: 40 }, 'crop-marks': {},
};

export const checks = [
  ...[
    ['pdf-delete-pages', { pages: '3' }, [1, 2, 4, 5]], ['pdf-extract', { pages: '1' }, [1]], ['pdf-extract-odd-even', { parity: 'Odd' }, [1, 3, 5]],
    ['pdf-reorder', { pages: '5,1' }, [1, 5]], ['pdf-organizer', { pages: '2,2,1' }, [1, 2]], ['pdf-split', { ranges: '1-2' }, [1, 2]],
    ['pdf-redact', { pages: '3', x: 60, y: 40, width: 300, height: 60 }, [1, 2, 4, 5]],
  ].map(([tool, values, pages]) => ({
    tool, name: `LK-015 LK-123 ${tool} keeps nothing of the other pages, but the form and bookmarks of its own`,
    async run({ open }) {
      const read = await makePdf(open, tool, { files: manual, ...values });
      onlyPages(read, pages);
      for (const n of pages) assert.ok(Object.keys(read.form).some((key) => key.startsWith('Own') && read.form[key] === `OWNVALUE ${n}`), `field of page ${n}`);
      assert.ok(read.bookmarks.length, 'bookmarks');
      assert.equal(read.document.getTitle(), 'Manual with Umlaut \xfc');
    },
  })),
  {
    tool: 'pdf-split-bookmarks', name: 'LK-015 LK-123 every part of a split holds only its own pages',
    async run({ open }) {
      const { files } = await make(open, 'pdf-split-bookmarks', { files: manual });
      const parts = await unzip(files[0].bytes);
      assert.equal(parts.length, 4);
      for (const [i, pages] of [[1], [2, 3], [4], [5]].entries()) onlyPages(await inspect(parts[i]), pages);
    },
  },
  {
    tool: 'pdf-merge', name: 'LK-123 merging keeps forms, bookmarks and labels of all files, and values of fields with the same name',
    async run({ open }) {
      for (const [tool, values] of [['pdf-merge', { files: [manual, formPdf('Ada'), formPdf('Lin')] }], ['pdf-insert-pages', { files: manual, insert: formPdf('Ada'), position: 2 }]]) {
        const read = await makePdf(open, tool, values);
        assert.deepEqual(read.form, tool === 'pdf-merge' ? { ...names, Name: 'Ada', Name_2: 'Lin' } : { ...names, Name: 'Ada' });
        assert.equal(read.bookmarks.length, 5);
        assert.deepEqual(numbersIn(read.text, 'SECRET PAGE'), [1, 2, 3, 4, 5]);
      }
    },
  },
  {
    tool: 'pdf-insert-pages', name: 'LK-123 the PDF that pages are inserted into keeps its title, language, opening page and field names at every position',
    async run({ open }) {
      for (const [position, pages, opens] of [[1, 'AAMM', 4], [2, 'MAAM', 4], [9, 'MMAA', 2]]) {
        const read = await makePdf(open, 'pdf-insert-pages', { files: file('main', wholePdf('MAIN')), insert: file('added', wholePdf('ADDED')), position });
        assert.equal(pageOwners(read), pages);
        assert.deepEqual(wholeFacts(read), { title: 'MAIN TITLE', author: 'MAIN AUTHOR', language: 'MAIN-LANG', opens, colours: ['MAIN'], xmp: ['MAIN'] });
        assert.deepEqual(read.form, { Name: 'MAIN VALUE', Name_2: 'ADDED VALUE' });
      }
    },
  },
  {
    tool: 'pdf-page-numbers', name: 'LK-123 a file for fast web view keeps its title and author',
    async run({ open }) {
      const fast = file('fast', manualPdf(5, { fastView: true })), own = ['Manual with Umlaut \xfc', 'Jane Author'];
      for (const [tool, values] of [['pdf-page-numbers', { files: fast }], ['pdf-merge', { files: [fast, formPdf('Ada')] }]]) assert.deepEqual(titleAndAuthor(await makePdf(open, tool, values)), own, tool);
      const { stats, files } = await make(open, 'pdf-metadata-editor', { files: fast, subject: 'New subject' });
      assert.deepEqual([stats.Title, stats.Author], own);
      assert.deepEqual(titleAndAuthor(await inspect(files[0].bytes)), own);
      assert.doesNotMatch((await makePdf(open, 'pdf-remove-metadata', { files: fast })).text, /Jane|Umlaut|Acme/);
    },
  },
  {
    tool: 'pdf-linearize', name: 'LK-123 a file that LocalKit compressed and linearized keeps its title and author when a page is deleted',
    async run({ open }) {
      const [compressed] = (await make(open, 'pdf-compress', { files: file('whole', wholePdf('MAIN')) })).files;
      const [linear] = (await make(open, 'pdf-linearize', { files: file('compressed', compressed.bytes) })).files;
      assert.deepEqual(titleAndAuthor(await makePdf(open, 'pdf-delete-pages', { files: file('linear', linear.bytes), pages: '1' })), ['MAIN TITLE', 'MAIN AUTHOR']);
    },
  },
  {
    tool: 'pdf-extract', name: 'LK-015 the note says what was not copied, and an encrypted file works',
    async run({ open, fixtures }) {
      assert.match((await make(open, 'pdf-extract', { files: manual, pages: '1' })).content, /4 links and 4 bookmarks to pages that are not in the new file were removed\. 1 attached file was not copied\./);
      const { execFileSync } = await import('node:child_process');
      const { writeFile } = await import('node:fs/promises');
      const folder = await fixtures();
      await writeFile(folder + '/manual-open.pdf', manual.buffer);
      execFileSync('qpdf', ['--encrypt', 'u', 'o', '256', '--', folder + '/manual-open.pdf', folder + '/manual-locked.pdf']);
      onlyPages(await makePdf(open, 'pdf-extract', { files: folder + '/manual-locked.pdf', password: 'u', pages: '1' }), [1]);
    },
  },
  ...Object.entries(marks).map(([tool, values]) => ({
    tool, name: `LK-124 ${tool} marks rotated, cropped and shifted pages where the reader sees them`,
    async run({ open }) {
      const { bytes } = await makePdf(open, tool, { files: blankViews, ...values });
      if (['pdf-page-numbers', 'pdf-bates'].includes(tool)) {
        // Every page has another number. Compare where the ink is instead.
        for (const [i, kind] of viewKinds.slice(0, 7).entries()) {
          const image = render(bytes, i + 1);
          assert.ok(hasInk(image, [300, 260, 400, 300]) && !hasInk(image, [0, 0, 400, 250]), kind);
        }
      } else assert.ok(hasInk(samePages(bytes)));
    },
  })),
  {
    tool: 'pdf-stamp-overlay', name: 'LK-124 a stamp page lies on the visible part of every page',
    async run({ open }) {
      for (const kind of ['plain', 'rotated 90', 'crop box']) {
        const { bytes } = await makePdf(open, 'pdf-stamp-overlay', { files: blankViews, stamp: file('stamp', viewsPdf({ kinds: [kind] })) });
        const first = samePages(bytes);
        assert.equal(difference(first, render(views.buffer, 1)), 0, kind);
      }
    },
  },
  {
    tool: 'pdf-crop', name: 'LK-124 the crop area is measured on the page as shown',
    async run({ open }) {
      const { bytes } = await makePdf(open, 'pdf-crop', { files: views, x: 30, y: 20, width: 200, height: 100 });
      const image = samePages(bytes);
      assert.deepEqual([image.width, image.height], [200, 100]);
      assert.ok(hasInk(image, [10, 10, 150, 45]));
    },
  },
  {
    tool: 'pdf-sign', name: 'LK-124 a click on the preview of a rotated page signs that place',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('pdf-sign');
      const rotated = file('rotated', viewsPdf({ blank: true, kinds: ['rotated 90'] }));
      await page.locator('#tool-form [name=files]').setInputFiles(rotated);
      await page.locator('[data-tool-preview]').click();
      const preview = page.locator('canvas.placement-canvas');
      await preview.waitFor();
      const box = await preview.boundingBox();
      await preview.click({ position: { x: box.width / 2, y: box.height / 2 } });
      const [x, y] = await Promise.all(['x', 'y'].map((key) => page.locator(`#tool-form [name=${key}]`).inputValue()));
      assert.ok(Math.abs(x - 200) < 3 && Math.abs(y - 150) < 3, `${x}, ${y}`);
      const { bytes } = await makePdf(open, 'pdf-sign', { files: rotated, label: 'Signed', x, y, size: 30 });
      const image = render(bytes);
      assert.ok(hasInk(image, [200, 145, 300, 195]) && !hasInk(image, [0, 0, 195, 300]));
    },
  },
  ...[['pdf-resize', { paper: 'Letter' }, 8], ['pdf-margins', {}, 8], ['pdf-scale-pages', { scale: 50 }, 8], ['pdf-n-up', { columns: 1, rows: 1 }, 8], ['pdf-booklet', {}, 4]].map(([tool, values, count]) => ({
    tool, name: `LK-127 ${tool} keeps pages upright and hides what was cropped away`,
    async run({ open }) {
      const { bytes, document } = await makePdf(open, tool, { files: views, ...values });
      assert.equal(document.getPageCount(), count);
      const first = render(bytes, 1);
      assert.ok(hasInk(first));
      for (let page = 2; page <= count; page++) same(first, render(bytes, page), `page ${page}`);
    },
  })),
  {
    tool: 'pdf-resize', name: 'LK-128 filled-in form values are drawn on the new pages, and a note says so',
    async run({ open }) {
      for (const [tool, values] of [['pdf-resize', {}], ['pdf-n-up', {}], ['pdf-booklet', {}], ['pdf-margins', {}], ['pdf-scale-pages', { scale: 50 }]]) {
        const { bytes, text, content } = await makePdf(open, tool, { files: formPdf('Ada'), ...values });
        assert.ok(hasInk(render(bytes)), tool + ' shows nothing');
        assert.ok(!text.includes('AcroForm'));
        assert.match(content, /Form fields are now part of the page/);
      }
    },
  },
  ...[
    ['pdf-resize', {}], ['pdf-n-up', {}], ['pdf-booklet', {}], ['pdf-margins', {}], ['pdf-scale-pages', { scale: 50 }], ['pdf-flatten', {}],
    ['pdf-stamp-overlay', { files: blankViews, stamp: file('answers', answersPdf()) }],
  ].map(([tool, values]) => ({
    tool, name: `LK-128 ${tool} keeps the answers of a form that leaves the drawing to the reader`,
    async run({ open }) {
      const { files: [{ bytes }], content } = await make(open, tool, { files: file('answers', answersPdf()), ...values });
      const shown = words(bytes);
      for (const word of answersShown) assert.ok(shown.includes(word), `${word} is missing: ${shown}`);
      for (const word of answersKept) assert.ok(!shown.includes(word), `${word} is shown`);
      assert.deepEqual((await inspect(bytes)).form, {});
      assert.ok(!/could not be drawn/.test(content), content);
    },
  })),
  ...['pdf-flatten', 'pdf-resize', 'pdf-n-up'].map((tool) => ({
    tool, name: `LK-128 ${tool} keeps amounts, dates and fonts of a form, and draws only values that the file does not show`,
    async run({ open }) {
      const { bytes, content } = await makePdf(open, tool, { files: file('formatted', formattedPdf()) });
      const shown = words(bytes);
      for (const word of formattedShown) assert.ok(shown.includes(word), `${word} is missing: ${shown}`);
      for (const word of ['Older text', '$0.00', '2024-06-23']) assert.ok(!shown.includes(word), `${word} is shown`);
      const { text } = await readPdf(bytes);
      for (const font of ['Times-Roman', 'Times-BoldItalic', 'Courier-Bold', 'Courier-Oblique']) assert.match(text, new RegExp(`^/BaseFont\\n${font}$`, 'm'));
      assert.match(content, /1 form value may be shown without its number or date format\./);
    },
  })),
  ...[['pdf-redact', { x: 1, y: 1, width: 3, height: 3 }], ['pdf-color-adjust', {}]].map(([tool, values]) => ({
    tool, name: `LK-128 ${tool} keeps ticks and values when a page becomes a picture`,
    async run({ open }) {
      const { files: [{ bytes }] } = await make(open, tool, { files: file('answers', answersPdf()), pages: '1', ...values });
      const image = render(bytes);
      // From the top: an old, an empty and no drawing, a tick stored under another name, one without a drawing, a list.
      for (let i = 0; i < 6; i++) assert.ok(hasInk(image, [20, 14 + i * 24, 180, 30 + i * 24]), `box ${i + 1}`);
      assert.ok(!hasInk(image, [20, 14 + 7 * 24, 180, 30 + 7 * 24]), 'the hidden box is shown');
      await inspect(bytes);
    },
  })),
  ...[['pdf-to-png', { scale: 1 }, 0], ['pdf-contact-sheet', { scale: 1, columns: 1 }, 12]].map(([tool, values, margin]) => ({
    tool, name: `LK-128 ${tool} shows a tick that is stored under another name`,
    async run({ open }) {
      const { files } = await make(open, tool, { files: file('tick', tickPdf()), ...values });
      assert.ok(hasInk(readPicture(files[0].bytes), [22, 22, 38, 38].map((at) => at + margin)));
    },
  })),
  {
    tool: 'pdf-delete-blank', name: 'LK-128 a page with nothing but a tick is not blank',
    async run({ open }) {
      const { document } = await makePdf(open, 'pdf-delete-blank', { files: file('tick', tickPdf()) });
      assert.equal(document.getPageCount(), 1);
      assert.equal(document.getPage(0).node.Annots()?.size(), 1);
    },
  },
  {
    tool: 'pdf-compare', name: 'LK-128 the name under which a tick is stored makes no difference',
    async run({ open }) {
      const { content } = await make(open, 'pdf-compare', { files: file('tick', tickPdf()), other: file('same', tickPdf('Yes')) });
      assert.equal(content.match(/[12]No difference/g)?.length, 2, content);
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-128 the preview of PDF Studio shows ticks of LibreOffice, and the file keeps its form as it was',
    async run({ open }) {
      const app = await studio(open, file('tick', tickPdf()));
      // The page number changes before the page is drawn.
      const ticked = () => app.page.waitForFunction(() => {
        const canvas = document.querySelector('[data-preview]');
        const { data } = canvas.getContext('2d').getImageData(canvas.width * .11, canvas.height * .22, canvas.width * .08, canvas.height * .16);
        return data.some((value, i) => i % 4 === 0 && value < 100);
      });
      await ticked();
      await app.press('[data-add-blank]');
      await app.until(/^Blank page added/);
      await app.goTo(1);
      await ticked().catch(() => assert.fail('The tick is gone after adding a page'));
      const { text } = await app.pdf();
      assert.match(text, /^\/on$/m);
      assert.doesNotMatch(text, /^\/Yes$/m);
    },
  },
  {
    tool: 'pdf-scale-pages', name: 'LK-128 the note speaks of the changed pages when others keep their form fields',
    async run({ open }) {
      for (const [tool, values] of [['pdf-scale-pages', { scale: 50 }], ['pdf-redact', { x: 60, y: 40, width: 300, height: 60 }], ['pdf-color-adjust', {}]]) {
        const { files: [{ bytes }], content } = await make(open, tool, { files: manual, pages: '3', ...values });
        assert.match(content, /Form fields on the changed pages can no longer be filled in\./, tool);
        assert.deepEqual(Object.keys((await inspect(bytes)).form).sort(), ['Own.1', 'Own.2', 'Own.4', 'Own.5', 'Shared'], tool);
      }
      const { content } = await makePdf(open, 'pdf-scale-pages', { files: manual, scale: 50 });
      assert.match(content, /Form fields are now part of the page and can no longer be filled in\./);
    },
  },
  {
    tool: 'pdf-flatten', name: 'LK-128 LK-473 a value outside Western European is drawn, and characters without a font are pictures or named',
    async run({ open }) {
      const drawn = await makePdf(open, 'pdf-flatten', { files: formPdf('\xfe\xff\x01\x41\x00w') });
      const { execFileSync } = await import('node:child_process');
      assert.match(execFileSync('pdftotext', ['-', '-'], { input: drawn.bytes }).toString(), /Łw/);
      assert.doesNotMatch(drawn.content, /could not be drawn/);
      for (const tool of ['pdf-flatten', 'pdf-n-up', 'pdf-stamp-overlay']) {
        for (const [value, note] of [['\x65\xe5', /Characters that the bundled fonts do not have are in the file as pictures\./], ['\x03\x78', /The PDF shows \? instead of a character that the installed fonts do not have: U\+0378\./]]) {
          const form = formPdf(`\xfe\xff${value}\x00w`);
          const { content } = await makePdf(open, tool, tool === 'pdf-stamp-overlay' ? { files: manual, stamp: form } : { files: form });
          assert.match(content, note, tool);
        }
      }
    },
  },
  {
    tool: 'pdf-color-adjust', name: 'LK-218 adjusted pages keep their visible shape',
    async run({ open }) {
      const { bytes } = await makePdf(open, 'pdf-color-adjust', { files: views });
      const first = render(bytes, 1);
      assert.deepEqual([first.width, first.height], [400, 300]);
      for (let page = 2; page <= 8; page++) same(first, render(bytes, page), viewKinds[page - 1]);
    },
  },
  {
    tool: 'pdf-remove-metadata', name: 'LK-014 LK-622 names of authors are gone from the whole file',
    async run({ open }) {
      const words = /DOCUMENTAUTHOR|PAGEAUTHOR|PICTUREAUTHOR|INFOAUTHOR|COMPANYFIELD|PRIVATEAUTHOR|ORPHANAUTHOR/g;
      for (const [tool, values] of [['pdf-remove-metadata', {}], ['pdf-metadata-editor', { mode: 'Clear all' }]]) {
        // The second file has blocks that do not say that they are metadata.
        for (const type of [undefined, '']) assert.deepEqual((await makePdf(open, tool, { files: file('metadata', metadataPdf(type)), ...values })).text.match(words), null, tool);
      }
      const { text, document } = await makePdf(open, 'pdf-metadata-editor', { files: file('metadata', metadataPdf()), author: 'New Name', keywords: 'tax return, 2024, home office' });
      assert.equal(document.getAuthor(), 'New Name');
      assert.equal(document.getKeywords(), 'tax return, 2024, home office');
      assert.ok(!/DOCUMENTAUTHOR|INFOAUTHOR/.test(text));
    },
  },
  {
    tool: 'pdf-security-sanitizer', name: 'LK-211 LK-623 scripts and attached files are gone, and the note says what was removed',
    async run({ open }) {
      const read = await makePdf(open, 'pdf-security-sanitizer', { files: file('scripts', scriptsPdf()) });
      assert.deepEqual(read.text.match(/[A-Z]+SCRIPT|setup-program|INVOICE CONTENT|PINNED CONTENT/g), null);
      assert.ok(read.text.includes('https://example.test/'));
      assert.match(read.content, /Removed: \d+ scripts, 1 program start, 1 form submission, .*2 attached files\./);
      const kept = await makePdf(open, 'pdf-security-sanitizer', { files: file('scripts', scriptsPdf()), removeAttachments: false });
      assert.ok(kept.text.includes('INVOICE CONTENT') && !/SCRIPT/.test(kept.text));
      assert.match(kept.content, /attached files were left in place/);
    },
  },
  {
    tool: 'pdf-security-sanitizer', name: 'LK-211 an action with extra entries is still an action, and automatic lists always go',
    async run({ open }) {
      const { text, content } = await makePdf(open, 'pdf-security-sanitizer', { files: file('odd', oddActionsPdf()) });
      assert.deepEqual(text.match(/[A-Z]+SCRIPT|setup-program/g), null);
      assert.equal(text.match(/^\/AA$/gm)?.length, 1, 'only the role called AA stays');
      assert.match(content, /Removed: 7 scripts, 1 program start, \d automatic actions\./);
      for (const kept of ['https://example.test/keep', 'https://example.test/after', 'TAGONE', 'TAGTWO', 'PROFILE']) assert.ok(text.includes(kept), kept);
    },
  },
  {
    tool: 'pdf-form-filler', name: 'LK-015 replaced form values do not stay in the file',
    async run({ open }) {
      for (const [tool, values] of [['pdf-form-filler', { valuesToFill: 'Shared=NEWVALUE' }], ['pdf-editor', { action: 'Fill form field', formField: 'Shared', label: 'NEWVALUE' }]]) {
        const { text, form } = await makePdf(open, tool, { files: manual, ...values });
        assert.deepEqual(form, { ...names, Shared: 'NEWVALUE' });
        assert.ok(!text.includes('SHAREDVALUE'), tool);
      }
    },
  },
  {
    tool: 'pdf-editor', name: 'LK-124 a blank page gets the visible shape of the page before it',
    async run({ open }) {
      const { document } = await makePdf(open, 'pdf-editor', { files: views, action: 'Insert blank page', pages: '7' });
      assert.deepEqual(Object.values(document.getPage(7).getSize()), [400, 300]);
    },
  },
  {
    tool: 'pdf-outline-editor', name: 'LK-124 new bookmarks open the visible top of their page',
    async run({ open }) {
      const { document } = await makePdf(open, 'pdf-outline-editor', { files: views, outline: viewKinds.map((kind, i) => `${kind} | ${i + 1}`).join('\n') });
      const { PDFName } = await import('pdf-lib');
      const read = (dict, key) => dict.lookup(PDFName.of(key));
      const tops = [];
      for (let item = read(read(document.catalog, 'Outlines'), 'First'); item; item = read(item, 'Next')) tops.push(read(item, 'Dest').asArray().slice(2, 4).map((value) => value.asNumber()));
      assert.deepEqual(tops, [[0, 300], [0, 0], [400, 0], [300, 400], [100, 450], [-100, 350], [100, 150], [20, 160]]);
    },
  },

  {
    tool: 'pdf-suite', name: 'LK-011 PDF Studio exports nothing of deleted or unselected pages',
    async run({ open }) {
      const app = await studio(open, manual, { plainHttp: true });
      onlyPages(await app.pdf('[data-extract]'), [1]);
      await app.goTo(2);
      await app.press('[data-page-op="del"]');
      onlyPages(await app.pdf(), [1, 3, 4, 5]);
      const parts = await unzip(await app.result('[data-split]'));
      for (const [i, page] of [1, 3, 4, 5].entries()) onlyPages(await inspect(parts[i]), [page]);
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-078 PDF Studio keeps form fields and bookmarks when it exports and merges, also after undo',
    async run({ open }) {
      const app = await studio(open, manual);
      const read = await app.pdf();
      assert.deepEqual(read.form, names);
      assert.equal(read.bookmarks.length, 5);
      await app.page.locator('[data-merge-file]').setInputFiles(formPdf('Ada'));
      await app.until(/^Merged/);
      await app.settle();
      const merged = await app.pdf();
      assert.deepEqual(merged.form, { ...names, Name: 'Ada' });
      assert.equal(merged.document.getPageCount(), 6);
      await app.page.locator('body').press('Control+z');
      await app.settle();
      assert.deepEqual((await app.pdf()).form, names);
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-622 a title and an author stored as UTF-8 are shown and exported with the right letters',
    async run({ open }) {
      const { stats } = await make(open, 'pdf-metadata-editor', { files: file('formatted', formattedPdf()), subject: 'New subject' });
      assert.deepEqual([stats.Title, stats.Author, stats.Subject], ['J\xfcrgen', '\xd6zil', 'New subject']);
      const app = await studio(open, file('formatted', formattedPdf()));
      assert.equal(await app.page.locator('[data-meta-title]').inputValue(), 'J\xfcrgen');
      const { document } = await app.pdf();
      assert.deepEqual([document.getTitle(), document.getAuthor()], ['J\xfcrgen', '\xd6zil']);
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-123 PDF Studio shows and keeps the title of a file for fast web view, and its opening page after a merge',
    async run({ open }) {
      const app = await studio(open, file('fast', metadataPdf(undefined, { fastView: true })));
      assert.deepEqual(await Promise.all(['title', 'author'].map((name) => app.page.locator(`[data-meta-${name}]`).inputValue())), ['Old title', 'INFOAUTHOR']);
      assert.deepEqual(titleAndAuthor(await app.pdf()), ['Old title', 'INFOAUTHOR']);
      await app.page.locator('[data-open]').setInputFiles(file('main', wholePdf('MAIN')));
      await app.until(/^Loaded main/);
      await app.settle();
      const says = { title: 'MAIN TITLE', author: 'MAIN AUTHOR', language: 'MAIN-LANG', opens: 2, colours: ['MAIN'], xmp: [] };
      assert.deepEqual(wholeFacts(await app.pdf()), says);
      await app.page.locator('[data-merge-file]').setInputFiles(file('added', wholePdf('ADDED')));
      await app.until(/^Merged/);
      await app.settle();
      const merged = await app.pdf();
      assert.equal(pageOwners(merged), 'MMAA');
      assert.deepEqual(wholeFacts(merged), says);
      assert.deepEqual(merged.form, { Name: 'MAIN VALUE', Name_2: 'ADDED VALUE' });
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-079 PDF Studio stores a picture that pages share once',
    async run({ open }) {
      const source = file('long', manualPdf(30));
      const { bytes, pictures, document } = await (await studio(open, source)).pdf();
      assert.equal(pictures, 1);
      // Nothing was drawn, so every page keeps its one content stream.
      for (const page of document.getPages()) assert.equal(page.node.Contents().size?.() ?? 1, 1);
      assert.ok(bytes.length < source.buffer.length, `${source.buffer.length} bytes became ${bytes.length}`);
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-080 rotating in PDF Studio adds to the rotation that a page has',
    async run({ open }) {
      const app = await studio(open, views);
      await app.press('[data-menu="Page"]');
      await app.press('[data-menu-action="sel-all"]');
      await app.press('[data-page-op="rotr"]');
      await app.settle();
      const { document, bytes } = await app.pdf();
      assert.deepEqual(document.getPages().map((page) => page.getRotation().angle), [90, 180, 270, 0, 90, 90, 180, 90]);
      samePages(bytes);
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-076 marks in PDF Studio are exported where the preview shows them', timeout: 90000,
    async run({ open }) {
      const app = await studio(open, blankViews);
      for (let page = 1; page <= 8; page++) {
        await app.goTo(page);
        assert.match(await app.page.locator('[data-page-panel-info]').textContent(), /400×300 pt/);
        await app.tool('text'); await app.click(0.5, 0.2);
        await app.tool('rect'); await app.drag(0.6, 0.5, 0.8, 0.7);
        await app.tool('draw'); await app.drag(0.1, 0.6, 0.3, 0.9);
      }
      const { bytes } = await app.pdf();
      const image = samePages(bytes);
      for (const [name, area] of Object.entries({ text: [200, 60, 245, 85], box: [235, 145, 325, 215], ink: [35, 175, 125, 275] })) assert.ok(hasInk(image, area), name);
      assert.ok(!hasInk(image, [0, 0, 400, 55]) && !hasInk(image, [130, 90, 230, 300]));
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-076 a note that reaches below the page is shown where the file will have it',
    async run({ open }) {
      const app = await studio(open, blankViews);
      await app.goTo(2);
      await app.tool('text');
      await app.click(0.5, 0.99);
      const [note, sheet] = await Promise.all(['.anno-text', '[data-inner]'].map((name) => app.page.locator(name).first().boundingBox()));
      assert.ok(Math.abs(note.y - (sheet.y + sheet.height - 18)) < 2, 'preview');
      assert.ok(hasInk(render((await app.pdf()).bytes, 2), [200, 280, 245, 300]), 'file');
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-076 work saved by version 1.1.0 opens with its marks where they were',
    async run({ open }) {
      const app = await studio(open, file('rotated', viewsPdf({ blank: true, kinds: ['rotated 90'] })));
      const { page } = app;
      await app.tool('text');
      await app.click(0.5, 0.2);
      assert.match(await page.locator('[data-page-panel-info]').textContent(), /400×300 pt/);
      const key = await (await page.waitForFunction(() => Object.keys(localStorage).find((name) => name.endsWith('autosave-pdf') && localStorage[name].includes('"Note"')))).jsonValue();
      const place = async () => {
        const [note, sheet] = [await page.locator('.anno-text').first().boundingBox(), await page.locator('[data-inner]').boundingBox()];
        return [(note.x - sheet.x) / sheet.width, (note.y - sheet.y) / sheet.height, note.height / sheet.height].map((value) => Math.round(value * 100));
      };
      const before = await place();
      // Version 1.1.0 kept points of the unturned page, which is 300 wide where the visible page is 400 wide.
      await page.goto('about:blank');
      await page.goBack();
      await page.evaluate((name) => {
        const state = JSON.parse(localStorage[name]);
        delete state.asSeen;
        for (const note of state.annotations[0].texts) for (const side of ['x', 'y', 'size']) note[side] *= 0.75;
        localStorage[name] = JSON.stringify(state);
      }, key);
      await page.goto('about:blank');
      await page.goBack();
      await app.until(/^Restored/);
      await app.settle();
      assert.deepEqual(await place(), before);
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-081 LK-397 PDF Studio crops what was marked and puts headers and numbers on the final page', timeout: 90000,
    async run({ open }) {
      const app = await studio(open, views);
      for (let page = 1; page <= 8; page++) { await app.goTo(page); await app.tool('crop'); await app.drag(0.2, 0.1, 0.9, 0.8); }
      await app.page.evaluate(() => {
        for (const [key, value] of Object.entries({ header: 'My header', footer: 'My footer', watermark: 'DRAFT' })) document.querySelector(`[data-stamp-${key}]`).value = value;
      });
      const { bytes, document } = await app.pdf();
      const { x, y, width, height } = document.getPage(0).getCropBox();
      assert.deepEqual([x, y, width, height].map(Math.round), [80, 60, 280, 210]);
      const image = samePages(bytes);
      assert.ok(hasInk(image, [36, 15, 100, 32]) && hasInk(image, [36, 175, 100, 190]), 'header and footer');
    },
  },
  {
    tool: 'pdf-suite', name: 'LK-081 PDF Studio refuses a crop that leaves nothing of the page',
    async run({ open }) {
      const app = await studio(open, views);
      await app.page.evaluate(() => { for (const side of ['left', 'right']) document.querySelector(`[data-crop-${side}]`).value = 60; });
      await app.page.locator('[data-apply-cropbox]').evaluate((button) => button.click());
      assert.match(await app.status(), /would leave nothing of the page/);
      const { width, height } = (await app.pdf()).document.getPage(0).getCropBox();
      assert.deepEqual([width, height], [400, 300]);
    },
  },
];

async function unzip(bytes) {
  const { ZipReader, Uint8ArrayReader, Uint8ArrayWriter } = await import('@zip.js/zip.js');
  const reader = new ZipReader(new Uint8ArrayReader(new Uint8Array(bytes)));
  const parts = [];
  for (const entry of await reader.getEntries()) parts.push(Buffer.from(await entry.getData(new Uint8ArrayWriter())));
  await reader.close();
  return parts;
}
