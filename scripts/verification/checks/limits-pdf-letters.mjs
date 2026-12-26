// Hebrew, Arabic and all other letters in the PDFs that LocalKit writes. What Poppler draws is compared with what the
// browser draws with the same fonts, and what it reads with the text that was typed.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PDFDocument, PDFHexString, PDFName } from 'pdf-lib';
import { toolCommand } from '../fixtures.mjs';
import { engine, inWebKit, onMac } from '../other-browsers.mjs';
import { qpdfCheck, render, words } from '../pdf-read.mjs';
import { screen } from './pdf-studio-export.mjs';
import { file, statusOf, studio } from './pdf-studio.mjs';

// A Mac draws letters bolder than Poppler. The canvas of Safari also sets Hebrew points closer, and puts the brackets of
// Hebrew words in an English line, and of English words in a Hebrew one, at the wrong end. The PDF is the same as from Chromium.
const inSafari = engine === 'safari', otherOnCanvas = inSafari ? [1, 7, 8] : [];
const plain = (text) => text.normalize('NFC').replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '').replace(/\s+/g, ' ').trim();
const linesOf = (bytes) => words(bytes).split(/[\n\f]/).map(plain).filter(Boolean);
const pdfOf = ({ error, files }) => { assert.equal(error, undefined); qpdfCheck(files[0].bytes); return files[0].bytes; };
// The words of the first page with their places in points. Here Poppler lists the letters as they stand on the page.
const typed = (word) => (/[\u0590-\u08ff]/.test(word) ? [...word].reverse().join('') : word);
const placesOf = (bytes) => [...toolCommand('pdftotext', ['-bbox', '-', '-'], bytes).toString().matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)</g)]
  .map(([, left, top, right, , word]) => ({ left: Number(left), right: Number(right), top: Number(top), word: typed(plain(word)) }));
const page = async (...size) => { const document = await PDFDocument.create(); document.addPage(size); return Buffer.from(await document.save()); };

const dark = ({ width, pixels }, x, y) => pixels[(y * width + x) * 3 + 1] < 128;
const inkIn = (image, [left, top, right, bottom]) => Array.from({ length: bottom - top }, (_, y) => Array.from({ length: right - left }, (_, x) => dark(image, left + x, top + y)));
// The part of an area with ink, as rows of true and false
function inkOf(image, [left, top, right, bottom] = [0, 0, image.width, image.height]) {
  const box = [Infinity, Infinity, -1, -1];
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) if (dark(image, x, y)) { box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
  assert.ok(box[2] >= 0, 'nothing is drawn there');
  return inkIn(image, [box[0], box[1], box[2] + 1, box[3] + 1]);
}
// The share of the ink in one picture that has none within `near` pixels in the other. 0 means that the letters are the same.
function unlike(a, b, near = 2) {
  const lost = (one, other) => one.reduce((sum, row, y) => sum + row.filter((ink, x) => {
    if (!ink) return false;
    for (let dy = -near; dy <= near; dy++) for (let dx = -near; dx <= near; dx++) if (other[y + dy]?.[x + dx]) return false;
    return true;
  }).length, 0);
  return (lost(a, b) + lost(b, a)) / a.flat().filter(Boolean).length;
}
// WebKit on Linux draws some Arabic words of this font lower than others, on a page as well. How much ink stands in each column is
// the same as in Firefox there. This is the share by which it differs, in the mean of 9 columns.
function unlikeColumns(a, b, near = 4) {
  const inks = [a, b].map((rows) => rows[0].map((_, x) => rows.filter((row) => row[x]).length)), width = Math.max(...inks.map((ink) => ink.length));
  const mean = (ink, x) => Array.from({ length: 2 * near + 1 }, (_, i) => ink[x - near + i] ?? 0).reduce((sum, count) => sum + count, 0) / (2 * near + 1);
  return Array.from({ length: width }, (_, x) => Math.abs(mean(inks[0], x) - mean(inks[1], x))).reduce((sum, by) => sum + by, 0) / inks[0].reduce((sum, count) => sum + count, 0);
}
const fontFile = (subset, weight) => readFileSync(new URL(`../../../node_modules/@fontsource/noto-sans${/^(?:hebrew|arabic)$/.test(subset) ? '-' + subset : ''}/files/noto-sans-${subset}-${weight}-normal.woff`.replace(/noto-sans-(hebrew|arabic)-(\d)/, 'noto-sans-$1-$1-$2'), import.meta.url)).toString('base64');
// Draws lines on a canvas with the font files that LocalKit writes with. Returns pictures in the form of render().
async function drawn(tab, lines, { size, weight = 400 }) {
  const fonts = Object.fromEntries(['latin', 'hebrew', 'arabic'].map((subset) => [subset, fontFile(subset, weight)]));
  const all = await tab.evaluate(async ({ lines, fonts, size, weight }) => {
    for (const [name, data] of Object.entries(fonts)) {
      const face = new FontFace('Check ' + name, Uint8Array.from(atob(data), (char) => char.charCodeAt(0)), { weight: String(weight) });
      document.fonts.add(await face.load());
    }
    return lines.map((line) => {
      const canvas = document.createElement('canvas');
      [canvas.width, canvas.height] = [2200, size * 3];
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.fillStyle = '#000';
      Object.assign(ctx, { font: `${weight} ${size}px "Check latin", "Check hebrew", "Check arabic"`, fontKerning: 'none', direction: /^[^a-z]*[\u0590-\u08ff]/i.test(line) ? 'rtl' : 'ltr', textAlign: 'left' });
      ctx.fillText(line, 20, size * 2);
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let ink = '';
      for (let i = 1; i < data.length; i += 4) ink += data[i] < 128 ? '1' : '0';
      return { width: canvas.width, height: canvas.height, ink };
    });
  }, { lines, fonts, size, weight });
  return all.map(({ width, height, ink }) => ({ width, height, pixels: Uint8Array.from({ length: ink.length * 3 }, (_, i) => (ink[Math.floor(i / 3)] === '1' ? 0 : 255)) }));
}

const lines = [
  'שלום עולם, זהו מסמך (ראשון) משנת 2025.', 'בְּרֵאשִׁית בָּרָא אֱלֹהִים אֵת הַשָּׁמַיִם', 'مرحبا بالعالم، هذا مستند (تجريبي) رقم 12!', 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ',
  'می‌خواهم ۱۲۳ کتاب پرچم گچ ژاله', 'تمام انسان آزاد اور حقوق ہیں ٹڈڑے', 'יעדער מענטש איז פֿרײַ', 'Hello שלום (עולם) world 123.', 'קנינו LocalKit 1.2 (beta) ב-₪1,250.50',
];
const check = (tool, name, run, timeout = 60000) => ({ tool, name, timeout, run });
export const checks = [
  check('text-to-pdf', 'Hebrew, Arabic, Persian, Urdu and Yiddish look like in the browser and can be copied', async ({ open }) => {
    const session = await open(), bytes = pdfOf(await session.runTool('text-to-pdf', { input: lines.join('\n\n') })), read = linesOf(bytes);
    // Poppler puts signs between two directions elsewhere, also in the PDFs of Chromium. The other lines are complete.
    for (const i of [1, 3, 5, 6]) assert.equal(read[i], plain(lines[i]));
    for (const word of ['می‌خواهم', 'کتاب پرچم گچ ژاله', 'מסמך', 'ראשון', 'مستند', 'تجريبي', 'שלום', 'קנינו', 'LocalKit 1.2']) assert.ok(read.join('\n').includes(word), word);
    const zoom = 4, picture = render(bytes, 1, 72 * zoom), places = placesOf(bytes), wanted = await drawn(session.page, lines, { size: 11 * zoom });
    const [first] = places, edge = picture.width / zoom - 48;
    lines.forEach((line, i) => {
      const top = Math.round((first.top - 4 + i * 30.8) * zoom), row = [0, top, picture.width, top + 24 * zoom];
      const byColumns = inWebKit && !onMac && /[\u0600-\u06ff]/.test(line);
      const share = otherOnCanvas.includes(i) ? 0 : (byColumns ? unlikeColumns : unlike)(inkOf(picture, row), inkOf(wanted[i]), ...(inSafari ? [4] : []));
      assert.ok(share < (byColumns ? 0.16 : inSafari ? 0.01 : 0.004), `${line}: ${share} of the ink is somewhere else`);
      const ends = places.filter((place) => Math.abs(place.top - first.top - i * 30.8) < 5);
      if (/^H/.test(line)) assert.ok(Math.abs(Math.min(...ends.map(({ left }) => left)) - 48) < 1.5, line);
      else assert.ok(Math.abs(Math.max(...ends.map(({ right }) => right)) - edge) < 1.5, `${line} ends at ${Math.max(...ends.map(({ right }) => right))}, not at ${edge}`);
    });
  }),
  check('markdown-to-pdf', 'headings, lists, tables and code with Hebrew and Arabic have the sides of a page', async ({ open }) => {
    const session = await open();
    const bytes = pdfOf(await session.runTool('markdown-to-pdf', { input: '# كتاب **جديد**\n\n1. אחת\n2. שתיים\n\n| שם | מחיר |\n|-|-|\n| תפוח | 12.50 |\n\n```\nsay("שלום");\n```\n\nEnglish text', footerText: 'סוף' }));
    const places = placesOf(bytes), of = (word) => { const found = places.find((place) => place.word === word); assert.ok(found, `${word} in ${places.map((place) => place.word).join(' ')}`); return found; };
    assert.ok(of('كتاب').left > of('جديد').right && of('كتاب').right > 540);
    // The number stands to the right of its item, and the first column of the table at the right.
    const number = places.find(({ word, top }) => /^\.?2\.?$/.test(word) && Math.abs(top - of('שתיים').top) < 3);
    assert.ok(number.left > of('שתיים').right, 'the number of the item');
    assert.ok(of('שם').left > of('מחיר').right + 100 && of('שם').right > 530);
    assert.ok(of('12.50').right > 280 && of('12.50').right < 310);
    assert.ok(places.find(({ word }) => /say|yas/.test(word)).left < 50, 'code begins at the left');
    assert.ok(of('English').left < 50 && of('סוף').right > 500);
    const fonts = toolCommand('pdffonts', ['-'], bytes).toString();
    assert.match(fonts, /NotoSansArabic-Bold/);
    // A page says itself where its text begins.
    const page = placesOf(pdfOf(await session.runTool('html-to-pdf', { input: '<html dir="rtl"><p>English</p><p dir="ltr">a שלום</p></html>' })));
    assert.ok(page.find(({ word }) => word === 'English').right > 540 && page.find(({ word }) => word === 'a').left < 50);
  }),
  check('text-to-pdf', 'letters without a font are drawn by the browser, and only those that the device lacks are named', async ({ open }) => {
    const session = await open(), text = 'ไทย ქართული 日本語 한국어 ok';
    const result = await session.runTool('text-to-pdf', { input: text }), bytes = pdfOf(result);
    assert.match(result.content, /Characters that the bundled fonts do not have are in the file as pictures\./);
    assert.doesNotMatch(result.content, /shows \?/);
    assert.ok(linesOf(bytes).includes(plain(text)), linesOf(bytes).join('\n'));
    assert.ok(toolCommand('pdfimages', ['-list', '-'], bytes).toString().split('\n').filter((row) => /\ssmask\s/.test(row)).length >= 4);
    const picture = render(bytes, 1, 216), top = Math.round(placesOf(bytes)[0].top * 3);
    assert.ok(inkOf(picture, [140, top - 6, 400, top + 40]).length > 20, 'the letters are drawn');
    const lacking = await session.runTool('text-to-pdf', { input: 'ok \u0378' });
    assert.match(lacking.content, /The PDF shows \? instead of a character that the installed fonts do not have: U\+0378\./);
  }),
  check('pdf-flatten', 'form values with Hebrew, Arabic and Japanese letters are drawn', async ({ open }) => {
    const document = await PDFDocument.create(), sheet = document.addPage([400, 300]), form = document.getForm(), values = { a: 'דוד לוי', b: 'محمد 12', c: '日本 ok' };
    for (const [i, name] of Object.keys(values).entries()) form.createTextField(name).addToPage(sheet, { x: 20, y: 220 - i * 50, width: 300, height: 24 });
    const empty = await PDFDocument.load(await document.save()), fields = empty.getForm();
    for (const [name, text] of Object.entries(values)) {
      const { acroField } = fields.getTextField(name);
      acroField.dict.set(PDFName.of('V'), PDFHexString.fromText(text));
      for (const { dict } of [acroField, ...acroField.getWidgets()]) dict.delete(PDFName.of('AP'));
    }
    const session = await open(), result = await session.runTool('pdf-flatten', { files: file('form.pdf', Buffer.from(await empty.save({ updateFieldAppearances: false }))) }), bytes = pdfOf(result), read = linesOf(bytes).join('\n');
    assert.match(result.content, /Characters that the bundled fonts do not have are in the file as pictures\./);
    for (const word of ['דוד לוי', 'محمد', '日本']) assert.ok(read.includes(word), `${word} in ${read}`);
    inkOf(render(bytes), [22, 150, 200, 175]);
  }),
  check('pdf-suite', 'Hebrew and Arabic in PDF Studio are letters in the file and stand where the page shows them', async ({ open }) => {
    const app = await studio(open, file('one.pdf', await page(612, 792))), notes = ['שלום (עולם) 12', 'مرحبا، LocalKit 1.2!', 'ok שלום 5'];
    await app.click('[data-zoom-actual]');
    await app.tool('text');
    const fill = (values) => app.page.evaluate((all) => {
      for (const [name, value] of Object.entries(all)) { const node = document.querySelector(`[data-${name}]`); node.value = value; for (const type of ['input', 'change']) node.dispatchEvent(new Event(type, { bubbles: true })); }
    }, values);
    for (const [i, note] of notes.entries()) { await fill({ 'anno-text': note, 'anno-size': 40, 'anno-color': '#000000' }); await app.tap(0.1, 0.12 + i * 0.12); }
    await fill({ 'stamp-header': 'كتاب جديد', 'stamp-watermark': 'סודי', 'stamp-wm-opacity': 90 });
    const bytes = await app.exported(), read = linesOf(bytes).join('\n');
    assert.match(await statusOf(app.page), /^Exported 1 page\.(?! Characters)/);
    for (const word of ['שלום', 'עולם', 'مرحبا', 'LocalKit 1.2', 'كتاب جديد']) assert.ok(read.includes(word), `${word} in ${read}`);
    assert.ok(!/image/.test(toolCommand('pdfimages', ['-list', '-'], bytes).toString().split('\n').slice(2).join('')));
    const [shown, written] = [await screen(app), render(bytes)];
    // Both have the same scale, so they are compared where they stand. At one pixel for a point, letters can lie one pixel
    // apart, and macOS draws them a little bolder.
    for (const [name, area] of [...notes.map((note, i) => [note, [30, Math.round((0.11 + i * 0.12) * 792), 560, Math.round((0.2 + i * 0.12) * 792)]]), ['header', [30, 10, 300, 40]]]) {
      const share = unlike(inkIn(shown, area), inkIn(written, area), (name === 'header' ? 2 : 1) + (inSafari ? 1 : 0));
      assert.ok(share < (name === 'header' ? 0.08 : 0.03), `${name}: ${share} of the ink is somewhere else`);
    }
  }, 90000),
];
