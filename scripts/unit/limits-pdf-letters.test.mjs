// Hebrew and Arabic letters in the PDFs that LocalKit writes: their order, their joined forms and their fonts.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PDFDocument, rgb } from 'pdf-lib';
import { pdfText } from '../../src/shared/pdf-text.js';
import { styledFace, textStyles } from '../../src/shared/text-styles.js';
import { drawChangedFields } from '../../src/shared/pdf-pages.js';
import { render, words } from '../verification/pdf-read.mjs';

const packages = new URL('../../node_modules/', import.meta.url), color = rgb(0, 0, 0), loaded = [];
const load = (face, subset) => {
  const weight = face === 'bold' ? 700 : 400;
  loaded.push(`${face} ${subset}`);
  return readFile(new URL(subset === 'liberation' ? `pdfjs-dist/standard_fonts/LiberationSans-${face === 'bold' ? 'Bold' : 'Regular'}.ttf`
    : face === 'mono' ? `@fontsource-variable/jetbrains-mono/files/jetbrains-mono-${subset}-wght-normal.woff2`
    : ['hebrew', 'arabic'].includes(subset) ? `@fontsource/noto-sans-${subset}/files/noto-sans-${subset}-${subset}-${weight}-normal.woff`
    : `@fontsource/noto-sans/files/noto-sans-${subset}-${weight}-normal.woff`, packages));
};
async function start(texts) {
  loaded.length = 0;
  const document = await PDFDocument.create();
  return { document, page: document.addPage([612, 792]), type: await pdfText(document, { ...texts, load }) };
}
// What Poppler reads, without the signs that mark the direction, line by line
const readLines = (bytes) => words(bytes).normalize('NFC').replace(/[\u200e\u200f\u061c\u202a-\u202e\u2066-\u2069]/g, '').split('\n').map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
// The columns with ink between two heights of a page at 72 dpi, as [first, last]
function reach({ width, pixels }, top, bottom) {
  let first = Infinity, last = -1;
  for (let y = top; y < bottom; y++) for (let x = 0; x < width; x++) if (pixels[(y * width + x) * 3] < 160) { first = Math.min(first, x); last = Math.max(last, x); }
  return [first, last];
}

const samples = [
  'שלום עולם', 'كل عام وأنتم بخير', 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ', 'בְּרֵאשִׁית בָּרָא אֱלֹהִים', 'می‌خواهم به خانه بروم پچژگ', 'تمام انسان آزاد اور حقوق ہیں ٹڈڑے', 'יעדער מענטש איז פֿרײַ',
];
for (const face of ['regular', 'bold', 'mono']) {
  test(`Hebrew, Arabic, Persian, Urdu and Yiddish are in the PDF and can be read back in order (${face})`, async () => {
    const { document, page, type } = await start({ [face]: samples });
    samples.forEach((text, i) => type[face].draw(page, text, { x: 40, y: 740 - i * 30, size: 14, color, room: 500 }));
    assert.deepEqual(type.missing, []);
    assert.equal(type.note(), '');
    assert.deepEqual(readLines(await document.save()), samples.map((text) => text.normalize('NFC')));
    assert.deepEqual(loaded.filter((name) => /hebrew|arabic/.test(name)).sort(), [`${face === 'bold' ? 'bold' : 'regular'} arabic`, `${face === 'bold' ? 'bold' : 'regular'} hebrew`]);
    if (face === 'mono') for (const text of samples) assert.ok(Math.abs(type.mono.width(text) / 0.6 % 1 - 0.5) > 0.499, 'the text ends at a column');
  });
}

test('Arabic letters take their joined forms and lam-alef is one sign', async () => {
  const { type: { regular } } = await start({ regular: ['بببل لا ه\u200cه\u200d'] });
  const width = (text) => regular.width(text);
  assert.ok(width('ببب') < width('ب') * 2.2, 'three joined letters are much narrower than three separate ones');
  assert.ok(width('لا') < width('ل') + width('ا') - 0.05);
  // A joiner that nobody sees parts two letters, and marks take no room.
  assert.ok(width('ه\u200cه') > width('هه'));
  assert.equal(width('بَّ'), width('ب'));
});

test('lines in both directions stand in the right order after they were broken', async () => {
  const text = 'העלות (כולל מע"מ) היא 1,250.50 ש"ח לפי LocalKit Suite 1.2 (beta), עד 31/12/2025!';
  const { type: { regular } } = await start({ regular: [text] });
  // The characters as they stand on the page, from left to right
  const shown = (line) => regular.pieces(line).map((piece) => piece.text ? [...piece.text].reverse().join('') : piece.says ? piece.says : [...'0123456789,./ LocalKitSue1.2(beta)'].find((char) => regular.cell(char)[0]?.hex === piece.hex && !piece.text) ?? '').join('');
  const lines = regular.wrap(text, 170, 11);
  assert.ok(lines.length > 2);
  assert.equal(lines.join(' ').replace(/[\u200e\u200f\u061c]/g, ''), text);
  const all = lines.map(shown);
  assert.match(all[0], /ילע|תולעה$/);
  assert.ok(all.some((line) => line.includes('1,250.50')), all.join('|'));
  assert.ok(all.at(-1).startsWith('!'), 'the last sign stands at the left end');
  assert.ok(all.some((line) => line.includes('LocalKit Suite')), 'English words run from the left');
});

test('a line from the right ends at the right edge of its room, and other lines stay at the left', async () => {
  const lines = ['שלום', 'سلام 12', 'Hello שלום', '123'];
  const { document, page, type } = await start({ regular: lines });
  lines.forEach((text, i) => type.regular.draw(page, text, { x: 100, y: 700 - i * 40, size: 20, color, room: 300 }));
  const picture = render(await document.save()), ends = lines.map((_, i) => reach(picture, 72 + i * 40, 100 + i * 40));
  for (const [first, last] of ends.slice(0, 2)) assert.ok(last > 394 && last <= 400 && first > 300, `${first} to ${last}`);
  for (const [first] of ends.slice(2)) assert.ok(first >= 100 && first < 106, String(first));
  // Tabs lead to columns from the right as well.
  const [row] = [...type.regular.tabbed('שלום\t12', 300, 10)];
  assert.deepEqual(row.map(({ x }) => x), [0, 36]);
});

test('letters keep their joined form where the style changes inside a word', async () => {
  const styles = textStyles(), text = 'مر' + styles.mark('حبا', { bold: true }) + ' ' + styles.mark('שלום', { italic: true });
  const { document, page, type } = await start({ regular: ['مرحبا שלום'], bold: ['مرحبا'] });
  const lib = await import('pdf-lib'), face = styledFace(type, 'regular', styles, lib, () => {});
  face.draw(page, text, { x: 40, y: 700, size: 20, color, room: 500 });
  const picture = render(await document.save()), [first, last] = reach(picture, 60, 110);
  assert.ok(last > 530 && Math.abs(last - first - face.width(text, 20)) < 4, `${first} to ${last}, ${face.width(text, 20)} wide`);
});

test('PDFs without such letters load none of the new fonts', async () => {
  const { document, page, type } = await start({ regular: ['Zoë (1) नमस्ते'], mono: ['a  b'] });
  type.regular.draw(page, 'Zoë (1) नमस्ते', { x: 40, y: 700, size: 12, color, room: 400 });
  assert.ok(!loaded.some((name) => /hebrew|arabic/.test(name)), loaded.join());
  assert.match(words(await document.save()), /Zoë \(1\) नमस्ते/);
});

test('form fields show Hebrew and Arabic values', async () => {
  const document = await PDFDocument.create(), page = document.addPage([400, 300]), form = document.getForm();
  const values = { name: 'דוד לוי', city: 'القاهرة' };
  for (const [i, name] of Object.keys(values).entries()) form.createTextField(name).addToPage(page, { x: 20, y: 220 - i * 50, width: 300, height: 24 });
  for (const [name, text] of Object.entries(values)) form.getTextField(name).setText(text);
  const { missing } = await drawChangedFields(document, { load });
  assert.equal(missing, undefined);
  const bytes = await document.save({ updateFieldAppearances: false });
  assert.deepEqual(readLines(bytes), Object.values(values));
  assert.ok(execFileSync('pdffonts', ['-'], { input: bytes }).toString().includes('NotoSansHebrew'));
});
