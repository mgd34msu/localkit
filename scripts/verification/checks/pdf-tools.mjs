import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import { contractPdf, formattedPdf, numberedPages, textPdf } from '../pdf-samples.mjs';
import { difference, hasInk, qpdfCheck, readPdf, readPicture, render, words } from '../pdf-read.mjs';
import { askServer } from '../target.mjs';

const file = (name, buffer, mimeType = 'application/pdf') => ({ name, mimeType, buffer: Buffer.from(buffer) });
const pdf = (name, ...rest) => file(name + '.pdf', textPdf(...rest));
const letter = pdf('letter', numberedPages(3));
// Changes a few characters of a PDF that is written as text.
const patched = (bytes, from, to) => Buffer.from(bytes.toString('latin1').replace(from, to), 'latin1');
const withInfo = (name, info) => file(name + '.pdf', patched(textPdf(['one', 'two'], { more: { 6: `<< ${info} >>` } }), '/Root 1 0 R', '/Root 1 0 R /Info 6 0 R'));
function inFolder(work) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-tools-'));
  try { return work(folder); } finally { rmSync(folder, { recursive: true }); }
}
// Runs a system program that reads the PDF in place of IN and writes OUT, or returns what the program says.
const run = (program, args, bytes) => inFolder((folder) => {
  writeFileSync(join(folder, 'in.pdf'), bytes);
  const said = execFileSync(program, args.map((arg) => ({ IN: join(folder, 'in.pdf'), OUT: join(folder, 'out') })[arg] || arg), { stdio: 'pipe' }).toString();
  return args.includes('OUT') ? readFileSync(join(folder, 'out')) : said;
});
const encrypt = (bytes, user, more = []) => run('qpdf', ['--encrypt', `--user-password=${user}`, '--owner-password=ownsecret', '--bits=256', '--modify=none', '--', ...more, 'IN', 'OUT'], bytes);
const restricted = file('statement.pdf', encrypt(letter.buffer, '')), locked = file('locked.pdf', encrypt(letter.buffer, 'open'));
const damaged = file('damaged.pdf', patched(textPdf([{ content: 'x' }, 'Second page'], {
  more: { 6: ['<< /Filter /FlateDecode >>', deflateSync('BT /F 12 Tf 72 700 Td (Hidden) Tj ET').toString('latin1').replace(/.{12}$/s, 'broken data!')] },
}), '/Contents 102 0 R', '/Contents 6   0 R'));

// Protected with a certificate, which only the program that made the file can use.
const certified = file('certified.pdf', Buffer.from(textPdf(['x'], { more: {
  6: '<< /Filter /Adobe.PubSec /SubFilter /adbe.pkcs7.s5 /V 4 /Length 128 /StmF /DefaultCryptFilter /StrF /DefaultCryptFilter /CF << /DefaultCryptFilter << /CFM /AESV2 /Length 16 /AuthEvent /DocOpen /Recipients [<3082010203>] >> >> >>',
} }).toString('latin1').replace('/Root 1 0 R', '/Root 1 0 R /Encrypt 6 0 R /ID [<00112233445566778899AABBCCDDEEFF> <00112233445566778899AABBCCDDEEFF>]'), 'latin1'));
// Contents in two parts. The second one of `emptyPart` names a filter but holds nothing.
const twoParts = (name, second) => file(name, patched(textPdf([{ content: 'BT /F 14 Tf 72 700 Td (Total due 1499 USD) Tj ET' }], { more: { 6: ['<< /Filter /FlateDecode >>', second], 7: '[101 0 R 6 0 R]' } }), '/Contents 101 0 R', '/Contents 7   0 R'));
const emptyPart = twoParts('empty-part.pdf', '');

// A run that works, and the PDF it makes. QPDF must find no fault in it.
async function make(session, tool, values) {
  const result = await session.runTool(tool, values);
  assert.equal(result.error, undefined, `${tool}: ${result.error}`);
  const { bytes } = result.files.find(({ name }) => name.endsWith('.pdf')) || {};
  if (bytes) qpdfCheck(bytes);
  return { ...result, bytes };
}
const flat = (text) => text.replace(/\s+/g, ' ').trim();
const said = (bytes) => flat(words(bytes));
// The places of the words as Poppler sees them: [{ text, left, top, right, bottom, page }]
const places = (bytes) => run('pdftotext', ['-bbox', 'IN', '-'], bytes).split('<page ').slice(1).flatMap((page, i) => [...page.matchAll(/xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)</g)]
  .map(([, left, top, right, bottom, text]) => ({ text, left: Number(left), top: Number(top), right: Number(right), bottom: Number(bottom), page: i + 1 })));
const boxes = (bytes) => Object.fromEntries([...run('pdfinfo', ['-box', 'IN'], bytes).matchAll(/^(\w+Box): +(.*)$/gm)].map(([, name, list]) => [name, list.trim().split(/ +/).map(Number)]));
const near = (list, wanted, what) => list.forEach((value, i) => assert.ok(Math.abs(value - wanted[i]) < 0.1, `${what}: ${list}`));
// The box around everything that is not white, in pixels: [left, top, right, bottom]
function inked({ width, height, pixels }, test = (r, g, b) => r + g + b < 600) {
  let box = [width, height, 0, 0];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = (y * width + x) * 3;
    if (test(pixels[i], pixels[i + 1], pixels[i + 2])) box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x + 1), Math.max(box[3], y + 1)];
  }
  return box;
}
const red = (r, g, b) => r > 180 && g < 90 && b < 90, blue = (r, g, b) => b > 180 && r < 90 && g < 90;
const at = ({ width, pixels }, x, y) => [...pixels.subarray((y * width + x) * 3, (y * width + x) * 3 + 3)];

const invoice = pdf('invoice', [{ content: 'BT /F 14 Tf 72 700 Td (Heading that stays) Tj 0 -40 Td (Total due 1499 USD to Jane Roe) Tj 0 -40 Td (Last line that stays) Tj ET' }]);
const oldLine = { action: 'Replace text', pages: '1', label: 'Total due 10 USD', x: 70, y: 120, width: 300, height: 20 };
const outlined = pdf('outlined', numberedPages(7), { bookmarks: [['(Chapter one)', 3], ['<FEFF0413043B043004320430>', 5]] });
const unzip = async (bytes) => Promise.all((await new ZipReader(new Uint8ArrayReader(new Uint8Array(bytes))).getEntries()).map(async (entry) => [entry.filename.normalize('NFC'), await entry.getData(new Uint8ArrayWriter())]));
const zipped = async (result) => Object.fromEntries((await unzip(result.files[0].bytes)).map(([name, bytes]) => [name, said(bytes)]));

export const checks = [
  {
    tool: 'pdf-bates', name: 'LK-125 stamps and page numbers stay on one line inside the page', async run({ open }) {
      const session = await open();
      for (const prefix of ['ACME CORP ', 'Exhibit A - ', 'State v. Smith ', 'Дело № ']) {
        const { bytes } = await make(session, 'pdf-bates', { files: letter, prefix });
        assert.match(said(bytes), new RegExp(`${prefix}000001.*${prefix}000003`), prefix);
        const number = places(bytes).find(({ text }) => text === '000001');
        assert.ok(number.bottom < 792 && number.right < 612 && number.top > 700, prefix);
      }
      assert.match(said((await make(session, 'pdf-page-numbers', { files: letter })).bytes), /1.*2.*3/);
    },
  },
  {
    tool: 'pdf-watermark', name: 'LK-125 a watermark that needs more lines does not print them over each other', async run({ open }) {
      const session = await open(), blank = pdf('blank', [{ content: '' }, { content: '', size: [300, 200] }]);
      const label = 'Confidential draft for the members of the board only, do not copy or pass on';
      const { bytes } = await make(session, 'pdf-watermark', { files: blank, label, opacity: 100, ink: '#000000' });
      assert.deepEqual([...run('pdftotext', ['-raw', 'IN', '-'], bytes).replace(/[\s\f]/g, '')].sort().join(''), [...(label + label).replace(/\s/g, '')].sort().join(''));
      // The lines are turned by 32 degrees. Turned back, there must be free rows between them.
      const { image, width, height } = inFolder((folder) => {
        writeFileSync(join(folder, 'a.pdf'), bytes);
        execFileSync('pdftoppm', ['-r', '72', '-f', '1', '-singlefile', '-png', join(folder, 'a.pdf'), join(folder, 'a')]);
        const image = readPicture(execFileSync('magick', [join(folder, 'a.png'), '-background', 'white', '-rotate', '32', 'png:-']));
        return { image, width: image.width, height: image.height };
      });
      let bands = 0, inside = false;
      for (let y = 0; y < height; y++) { const ink = hasInk(image, [0, y, width, y + 1]); if (ink && !inside) bands++; inside = ink; }
      assert.ok(bands >= 3, `${bands} separate lines`);
      for (const page of [1, 2]) {
        const picture = render(bytes, page), [left, top, right, bottom] = inked(picture);
        assert.ok(left > 2 && top > 2 && right < picture.width - 2 && bottom < picture.height - 2, `page ${page}: ${[left, top, right, bottom]}`);
      }
    },
  },
  {
    tool: 'pdf-header-footer', name: 'LK-125 long and large texts keep their line spacing and stay on the page', async run({ open }) {
      const session = await open(), long = 'text that is long enough to need a second line on a letter page at this size, and it ends with';
      const { bytes } = await make(session, 'pdf-header-footer', { files: letter, header: `Header ${long} HEADEND`, footer: `Footer ${long} FOOTEND`, size: 14 });
      const found = places(bytes).filter(({ page }) => page === 1);
      for (const word of ['Header', 'HEADEND', 'Footer', 'FOOTEND']) assert.ok(found.find(({ text, bottom, right }) => text === word && bottom < 792 && right < 612), word);
      const two = places((await make(session, 'pdf-annotate', { files: letter, label: 'One\nTwo', size: 40, y: 200 })).bytes).filter(({ page }) => page === 1);
      const gap = two.find(({ text }) => text === 'Two').bottom - two.find(({ text }) => text === 'One').bottom;
      assert.ok(gap > 40 && gap < 60, `lines are ${gap} apart`);
    },
  },
  {
    tool: 'pdf-editor', name: 'LK-126 replaced text is gone from the file, in the editor and in PDF Studio', async run({ open }) {
      const session = await open();
      for (const tool of ['pdf-editor', 'pdf-studio']) {
        const { bytes, content } = await make(session, tool, { files: invoice, ...oldLine });
        assert.equal(said(bytes), 'Heading that stays Total due 10 USD Last line that stays');
        assert.doesNotMatch((await readPdf(bytes)).text, /1499|Jane/);
        assert.match(content, /24 characters of the old text were taken out/);
      }
    },
  },
  {
    tool: 'pdf-editor', name: 'LK-126 words in a scan are only covered, and the tool says so before and after', async run({ open }) {
      const session = await open();
      const scan = pdf('scan', [{ content: 'q 612 0 0 792 0 0 cm /S Do Q', extra: '/Resources << /XObject << /S 6 0 R >> >>' }], { more: { 6: ['<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /BitsPerComponent 8 /ColorSpace /DeviceGray >>', '\x40\x80\xc0\xff'] } });
      const { content } = await make(session, 'pdf-editor', { files: scan, ...oldLine });
      assert.match(content, /only covered.*(“Redact”|Redact PDF)/);
      await session.openTool('pdf-editor');
      assert.match(await session.page.locator('body').innerText(), /“Replace text” takes the old text out of the file, but words inside a picture/);
      const { page } = session;
      await page.locator('#tool-form [name="files"]').setInputFiles(scan);
      for (const [key, value] of Object.entries(oldLine)) {
        const control = page.locator(`#tool-form [name="${key}"]`).first();
        if (key === 'action') await control.selectOption(value); else await control.fill(String(value));
      }
      const preview = page.getByRole('button', { name: 'Preview', exact: true });
      await preview.click();
      await page.waitForFunction(() => /will be only covered/.test(document.body.innerText));
      await page.locator('#tool-form [name="files"]').setInputFiles(invoice);
      await preview.click();
      await page.waitForFunction(() => /will take 24 characters out/.test(document.body.innerText));
    },
  },
  {
    tool: 'pdf-form-filler', name: 'LK-208 checkboxes, lists and radio buttons are filled, and other names are reported', async run({ open }) {
      const session = await open(), form = file('contract.pdf', contractPdf());
      const { bytes, table, content } = await make(session, 'pdf-form-filler', { files: form, valuesToFill: 'a=b=New=name\nagree=yes\nnews=no\ncity=Bergen\nsize=Large\nmissing=1' });
      assert.deepEqual(table.map((row) => row.slice(0, 3)), [
        ['a=b', 'Text', 'Filled'], ['agree', 'Checkbox', 'Checked'], ['news', 'Checkbox', 'Unchecked'], ['city', 'Dropdown', 'Selected'], ['signature', 'Signature', 'Not provided'], ['size', 'Radio group', 'Selected'], ['missing', '—', 'No field has this name'],
      ]);
      assert.match(content, /did not match a field: “missing”/);
      assert.deepEqual((await readPdf(bytes)).form, { 'a=b': 'New=name', agree: 'Yes', news: 'Off', city: 'BE', signature: '', size: 'Large' });
      assert.match(said(bytes), /New=name.*Bergen/, 'the list shows its own words');
      const page = render(bytes);
      assert.equal(hasInk(page, [74, 792 - 578, 90, 792 - 562]), true, 'the tick is drawn');
      assert.equal(hasInk(page, [74, 792 - 538, 90, 792 - 522]), false, 'the other tick is gone');
      const wrong = await make(session, 'pdf-form-filler', { files: form, valuesToFill: 'agree=perhaps\ncity=Paris' });
      assert.match(wrong.table[1][2], /^Failed: Use yes or no/);
      assert.match(wrong.table[3][2], /^Failed: Choose one of “Oslo”, “Bergen”/);
      const one = await make(session, 'pdf-editor', { files: form, action: 'Fill form field', formField: 'agree', label: 'yes' });
      assert.equal((await readPdf(one.bytes)).form.agree, 'Yes');
    },
  },
  {
    tool: 'pdf-form-filler', name: 'LK-208 every box of a checkbox field can be ticked, and spaces around a field name do no harm', async run({ open }) {
      const session = await open();
      const box = (more, left, top, width = 20) => `<< /Type /Annot /Subtype /Widget /F 4 /Rect [${left} ${top - 20} ${left + width} ${top}] ${more} >>`;
      const states = (on) => `/Parent 21 0 R /AS /Off /AP << /N << /${on} 8 0 R /Off 9 0 R >> >>`;
      const form = file('pay.pdf', textPdf([{ text: 'Payment', extra: '/Annots [20 0 R 22 0 R 23 0 R 24 0 R]' }], {
        catalog: '/AcroForm << /Fields [20 0 R 21 0 R] /DR << /Font << /Helv 4 0 R >> >> /DA (/Helv 12 Tf 0 g) >>',
        more: {
          8: ['<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] >>', '0 0 20 20 re f'], 9: ['<< /Type /XObject /Subtype /Form /BBox [0 0 20 20] >>', ''],
          20: box('/FT /Tx /T (who )', 72, 620, 200), 21: '<< /FT /Btn /T (pay) /Opt [(Card) (Cash) (Bank transfer)] /Kids [22 0 R 23 0 R 24 0 R] >>',
          22: box(states('0'), 72, 580), 23: box(states('1'), 112, 580), 24: box(states('2'), 152, 580),
        },
      }));
      const ticked = (bytes) => { const page = render(bytes); return [72, 112, 152].map((left) => hasInk(page, [left + 2, 214, left + 18, 230])); };
      for (const [value, boxes, result] of [['Cash', [false, true, false], 'Checked “Cash”'], ['bank transfer', [false, false, true], 'Checked “Bank transfer”'], ['yes', [true, false, false], 'Checked “Card”'], ['no', [false, false, false], 'Unchecked']]) {
        const { bytes, table } = await make(session, 'pdf-form-filler', { files: form, valuesToFill: `who=Ann Lee\npay=${value}` });
        assert.deepEqual(table.map((row) => row[2]), ['Filled', result]);
        assert.deepEqual(ticked(bytes), boxes, value);
        assert.match(said(bytes), /Ann Lee/);
      }
      assert.equal((await make(session, 'pdf-form-filler', { files: form, valuesToFill: 'pay=Cheque' })).table[1][2], 'Failed: Choose one of “Card”, “Cash”, “Bank transfer”, or no.');
      const listed = (files) => make(session, 'pdf-form-inspector', { files }).then(({ table }) => table[1]);
      assert.deepEqual(await listed(form), ['pay', 'Checkbox', 'Unchecked', 'Card, Cash, Bank transfer']);
      for (const tool of ['pdf-editor', 'pdf-studio']) {
        const fill = (formField, label) => make(session, tool, { files: form, action: 'Fill form field', formField, label });
        for (const name of ['who ', 'who']) assert.match(said((await fill(name, 'Zed')).bytes), /Zed/, `${tool}: “${name}”`);
        const { bytes, content } = await fill('pay', 'Cash');
        assert.deepEqual(ticked(bytes), [false, true, false]);
        assert.match(content, /Checked “Cash” in the field “pay”\./);
        assert.deepEqual(await listed(file('filled.pdf', bytes)), ['pay', 'Checkbox', 'Cash', 'Card, Cash, Bank transfer']);
      }
    },
  },
  {
    tool: 'pdf-split-bookmarks', name: 'LK-209 the bookmark splitter keeps the pages before the first bookmark and names in every alphabet', async run({ open }) {
      const session = await open(), bodies = ['Body of page 1 Body of page 2', 'Body of page 3 Body of page 4', 'Body of page 5 Body of page 6 Body of page 7'];
      const bookmarks = await make(session, 'pdf-split-bookmarks', { files: outlined });
      assert.deepEqual(await zipped(bookmarks), { 'outlined-00-front-matter.pdf': bodies[0], 'outlined-01-Chapter-one.pdf': bodies[1], 'outlined-02-Глава.pdf': bodies[2] });
      assert.equal(bookmarks.stats.Parts, '3');
      const plain = await zipped(await make(session, 'pdf-split-bookmarks', { files: pdf('p', numberedPages(3), { bookmarks: [['(A)', 1], ['(B)', 3]] }) }));
      assert.deepEqual(Object.keys(plain), ['p-01-A.pdf', 'p-02-B.pdf']);
    },
  },
  {
    tool: 'pdf-outline-editor', name: 'LK-210 and LK-919 bookmark titles with any sign, and the line of a mistake', async run({ open }) {
      const session = await open();
      const titles = ['Intro (draft', 'Part 1) Intro', 'Глава вторая', 'C:\\new\\docs', 'Café – résumé', 'Input | Output'];
      const { bytes } = await make(session, 'pdf-outline-editor', { files: letter, outline: titles.map((title, i) => `${title} | ${Math.ceil((i + 1) / 2)}`).join('\n') });
      assert.deepEqual((await readPdf(bytes)).bookmarks, titles.map((title, i) => [title, Math.ceil((i + 1) / 2), []]));
      for (const [outline, message] of [['Good | 1\nChapter | two', /^Line 2.*“two” is not a page number/], ['Chapter | 1.5', /^Line 1.*“1\.5” is not a page number/], ['Chapter | 9', /^Line 1.*this PDF has 3 pages/], ['Chapter', /^Line 1.*write the title/]]) {
        assert.match((await session.runTool('pdf-outline-editor', { files: letter, outline })).error, message);
      }
    },
  },
  {
    tool: 'crop-marks', name: 'LK-212 the sheet grows and the marks lie outside the page', async run({ open }) {
      const session = await open(), frame = '0 0 1 rg 0 0 360 270 re f', mm = 72 / 25.4;
      const { bytes } = await make(session, 'crop-marks', { files: pdf('card', [{ content: frame, size: [360, 270] }]), length: 8, offset: 3 });
      const found = boxes(bytes), room = 11 * mm;
      near(found.MediaBox, [-room, -room, 360 + room, 270 + room], 'MediaBox');
      near(found.TrimBox, [0, 0, 360, 270], 'TrimBox');
      const page = render(bytes, 1, 144), px = (value) => Math.round(value * 2);
      assert.deepEqual(inked(page, blue).map((value) => Math.round(value / 2)), [31, 31, 391, 301], 'the page keeps its size');
      // A mark ends 3 mm before the corner, on the line of the edge.
      assert.equal(hasInk(page, [0, px(room) - 3, px(8 * mm) - 2, px(room) + 3]), true, 'left mark');
      assert.equal(hasInk(page, [px(room) - 3, 0, px(room) + 3, px(8 * mm) - 2]), true, 'upper mark');
      assert.equal(hasInk(page, [px(8 * mm) + 3, 0, px(room) - 3, px(room) - 3]), false, 'free space beside the page');
      // What a crop box hides stays hidden, on a rotated page too.
      const cropped = pdf('cropped', [{ content: 'BT /F 20 Tf 60 60 Td (HIDDEN) Tj 100 100 Td (SHOWN) Tj ET', extra: '/CropBox [100 100 400 400] /Rotate 90' }]);
      const shown = await make(session, 'crop-marks', { files: cropped });
      near(boxes(shown.bytes).TrimBox, [100, 100, 400, 400], 'TrimBox');
      const view = render(shown.bytes);
      assert.equal(view.width, view.height);
      assert.equal(hasInk(view, [32, 332, 100, 362]) || hasInk(view, [9, 32, 27, 100]), false, 'hidden text shows up beside the page');
    },
  },
  {
    tool: 'pdf-attach-files', name: 'LK-217 attachments keep their full names and types, also equal ones', async run({ open }) {
      const session = await open(), text = (name, data, type = '') => file(name, data, type);
      const { bytes, content } = await make(session, 'pdf-attach-files', { files: letter, attachments: [text('zeta.txt', 'z', 'text/plain'), text('report.docx', 'd'), text('table.yaml', 'y'), text('table.toml', 't'), text('zeta.txt', 'second', 'text/plain'), text('odd (name.csv', 'o')] });
      assert.match(content, /zeta \(2\)\.txt/);
      const wanted = { 'odd (name.csv': 'o', 'report.docx': 'd', 'table.toml': 't', 'table.yaml': 'y', 'zeta (2).txt': 'second', 'zeta.txt': 'z' };
      const listed = run('pdfdetach', ['-list', 'IN'], bytes);
      for (const name of Object.keys(wanted)) assert.ok(listed.includes(`: ${name}\n`), `${name} in ${listed}`);
      assert.match((await readPdf(bytes)).text, /application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document/);
      const back = await make(session, 'pdf-attachments', { files: file('back.pdf', bytes) });
      const files = back.files.length === 1 && back.files[0].name.endsWith('.zip') ? await unzip(back.files[0].bytes) : back.files.map((item) => [item.name, item.bytes]);
      assert.deepEqual(Object.fromEntries(files.map(([name, data]) => [name, Buffer.from(data).toString()]).sort()), wanted);
    },
  },
  {
    tool: 'pdf-viewer', name: 'LK-471 phrases across bold words are found, and words are not split', async run({ open }) {
      const session = await open();
      const bold = pdf('bold', [{ content: 'BT /F 12 Tf 72 700 Td (We sold ) Tj /B 12 Tf (eleven) Tj /F 12 Tf ( red boxes. That is un) Tj /B 12 Tf (think) Tj /F 12 Tf (able,) Tj 0 -20 Td (says the report.) Tj ET' }]);
      for (const query of ['eleven red boxes', 'unthinkable', 'UNTHINKABLE, says']) assert.equal((await make(session, 'pdf-viewer', { files: bold, query })).stats['Matching pages'], '1', query);
      assert.equal((await make(session, 'pdf-viewer', { files: bold, query: 'twelve' })).stats['Matching pages'], 'None');
      const text = await make(session, 'pdf-to-text', { files: bold });
      assert.equal(flat(text.text), 'We sold eleven red boxes. That is unthinkable, says the report.');
      assert.equal(text.stats.Words, '11');
      assert.equal((await make(session, 'pdf-word-counter', { files: bold })).stats.Words, '11');
    },
  },
  {
    tool: 'pdf-word-counter', name: 'Words of scripts without spaces are counted one by one (found while fixing LK-471)', async run({ open }) {
      const session = await open();
      const page = await session.context.newPage();
      await page.setContent('<p lang="zh" style="font-size:20px">我喜欢学习中文。今天天气很好。</p>');
      const chinese = file('zh.pdf', await page.pdf());
      await page.close();
      assert.equal((await make(session, 'pdf-word-counter', { files: chinese })).stats.Words, '7');
      assert.equal((await make(session, 'pdf-viewer', { files: chinese, query: '今天天气' })).stats['Matching pages'], '1');
    },
  },
  {
    tool: 'pdf-merge', name: 'LK-472 files with editing restrictions work without a password', async run({ open }) {
      const session = await open();
      assert.equal((await make(session, 'pdf-merge', { files: [restricted, letter] })).stats.Pages, '6');
      for (const [tool, values] of [['pdf-extract', { pages: '2' }], ['pdf-sign', { label: 'Jane' }], ['pdf-interleave', { files: [letter, restricted] }], ['pdf-rotate', {}]]) {
        const { bytes } = await make(session, tool, { files: restricted, ...values });
        assert.match(said(bytes), /Body of page 2/, tool);
      }
      // Such a file with its objects in packed streams gave another message.
      const fast = file('fast.pdf', encrypt(letter.buffer, '', ['--linearize', '--object-streams=generate']));
      assert.match(said((await make(session, 'pdf-extract', { files: fast, pages: '3' })).bytes), /^Body of page 3$/);
    },
  },
  {
    tool: 'pdf-stamp-overlay', name: 'LK-472 every tool that takes a PDF has a password field, also for one of two files', async run({ open }) {
      const session = await open();
      for (const [tool, values] of [
        ['pdf-merge', { files: [locked, letter] }], ['pdf-interleave', { files: [letter, locked] }], ['pdf-insert-pages', { files: letter, insert: locked }], ['pdf-stamp-overlay', { files: letter, stamp: locked }], ['pdf-outline-editor', { files: locked, outline: 'A | 1' }], ['crop-marks', { files: locked }],
      ]) assert.match(said((await make(session, tool, { ...values, password: 'open' })).bytes), /Body of page 1/, tool);
      const { files } = await session.runTool('pdf-linearize', { files: locked, password: 'open' });
      assert.match(run('qpdf', ['--password=open', '--check', 'IN'], files[0].bytes), /File is linearized/);
    },
  },
  {
    tool: 'pdf-flatten', name: 'LK-474 a form with an empty signature box is flattened', async run({ open }) {
      const { bytes } = await make(await open(), 'pdf-flatten', { files: file('contract.pdf', contractPdf()) });
      assert.deepEqual((await readPdf(bytes)).form, {});
      assert.match(said(bytes), /Contract Old name/);
      assert.equal(hasInk(render(bytes), [74, 792 - 538, 90, 792 - 522]), true, 'the tick is still drawn');
    },
  },
  {
    tool: 'pdf-editor', name: 'LK-475 rectangles and images follow the opacity setting', async run({ open }) {
      const session = await open(), white = pdf('white', [{ content: '' }]), black = file('black.png', execFileSync('magick', ['-size', '40x40', 'xc:black', 'png:-']), 'image/png');
      for (const tool of ['pdf-editor', 'pdf-studio']) {
        for (const [opacity, light] of [[20, 204], [100, 0]]) {
          const image = render((await make(session, tool, { files: white, action: 'Image', overlay: black, opacity, x: 100, y: 100, width: 80, height: 80 })).bytes);
          assert.ok(Math.abs(at(image, 140, 140)[0] - light) <= 2, `${tool}, image at ${opacity}%: ${at(image, 140, 140)}`);
          const frame = render((await make(session, tool, { files: white, action: 'Rectangle', ink: '#000000', opacity, x: 100, y: 100, width: 80, height: 80 })).bytes, 1, 288);
          assert.ok(Math.abs(at(frame, 560, 400)[0] - light) <= 2, `${tool}, rectangle at ${opacity}%: ${at(frame, 560, 400)}`);
        }
      }
    },
  },
  {
    tool: 'pdf-unlock', name: 'LK-478 a wrong or missing password gives the same message in all tools', async run({ open }) {
      const session = await open();
      for (const tool of ['pdf-unlock', 'pdf-compress', 'pdf-rotate', 'pdf-to-text', 'pdf-to-png', 'pdf-validate', 'pdf-linearize', 'pdf-metadata-editor']) {
        assert.equal((await session.runTool(tool, { files: locked, password: 'wrong' })).error, 'The password is not correct for locked.pdf. Check it and try again.', tool);
      }
      for (const tool of ['pdf-compress', 'pdf-rotate', 'pdf-to-text']) assert.equal((await session.runTool(tool, { files: locked })).error, 'locked.pdf needs a password. Enter it in the password field, or remove it with Unlock PDF first.', tool);
      // Each tool names only what can be done there: Unlock PDF is open already.
      assert.equal((await session.runTool('pdf-unlock', { files: locked })).error, 'locked.pdf needs a password. Enter it in the password field.');
      assert.equal((await session.runTool('ocr-studio', { mode: 'Scanned PDF', pdfFile: locked })).error, 'locked.pdf needs a password. Enter it in the password field, or remove it with Unlock PDF first.');
      assert.match((await session.runTool('pdf-unlock', { files: file('note.pdf', 'just a text') })).error, /^note\.pdf could not be opened\. It is damaged or not a PDF\./);
    },
  },
  {
    tool: 'pdf-attachments', name: 'LK-619 attachments pinned to a page are extracted', async run({ open }) {
      const pinned = pdf('pinned', [{ text: 'a', extra: '/Annots [30 0 R]' }], { more: { 30: '<< /Type /Annot /Subtype /FileAttachment /Rect [100 100 120 120] /FS << /Type /Filespec /F (clip.txt) /UF (clip.txt) /EF << /F 31 0 R >> >> >>', 31: ['<< /Type /EmbeddedFile >>', 'pinned content'] } });
      const { stats, files } = await make(await open(), 'pdf-attachments', { files: pinned });
      assert.equal(stats.Attachments, '1');
      assert.deepEqual([files[0].name, files[0].bytes.toString()], ['clip.txt', 'pinned content']);
    },
  },
  {
    tool: 'pdf-attachments', name: 'LK-619 empty attachments, and attachments of damaged files', async run({ open }) {
      const session = await open(), spec = (name, id) => `<< /Type /Filespec /F (${name}) /UF (${name}) /EF << /F ${id} 0 R >> >>`;
      const plain = textPdf([{ text: 'a', extra: '/Annots [30 0 R]' }], {
        catalog: `/Names << /EmbeddedFiles << /Names [(none.txt) ${spec('none.txt', 32)} (some.txt) ${spec('some.txt', 33)}] >> >>`,
        more: { 30: `<< /Type /Annot /Subtype /FileAttachment /Rect [100 100 120 120] /FS ${spec('clip.txt', 31)} >>`, 31: ['<< /Type /EmbeddedFile >>', 'pinned'], 32: ['<< /Type /EmbeddedFile /Filter /FlateDecode >>', ''], 33: ['<< /Type /EmbeddedFile >>', 'listed'] },
      });
      const wanted = [['clip.txt', 'pinned'], ['none.txt', ''], ['some.txt', 'listed']];
      const found = async (bytes) => { const { files, content } = await make(session, 'pdf-attachments', { files: file('a.pdf', bytes) }); return [files.map(({ name, bytes }) => [name, bytes.toString()]).sort(), content]; };
      const [whole, said] = await found(plain);
      assert.deepEqual(whole, wanted);
      assert.doesNotMatch(said, /could not be read|damaged/);
      // Neither pdf-lib nor QPDF opens a file with this mistake: an entry of the table that is no number, and no list of pages.
      const [rest, note] = await found(patched(patched(plain, /\d{10} 00000 n/, '0000#00015 00000 n'), '/Type /Pages', '/Type /Pagez'));
      assert.deepEqual(rest, wanted);
      assert.match(note, /This PDF is damaged\. These are the attachments that can still be found in it\./);
    },
  },
  {
    tool: 'pdf-images', name: 'LK-619 scans stored as one bit for each point are extracted', async run({ open }) {
      const bits = Buffer.alloc(75 * 792, 0xff);
      for (let y = 100; y < 400; y++) bits.fill(0, y * 75 + 10, y * 75 + 40);
      const picture = (more) => [`<< /Type /XObject /Subtype /Image /Width 600 /Height 792 /BitsPerComponent 1 /Filter /FlateDecode ${more} >>`, deflateSync(bits).toString('latin1')];
      const draw = { content: 'q 600 0 0 792 0 0 cm /S Do Q', size: [600, 792] };
      const scan = pdf('scan', [{ ...draw, extra: '/Resources << /XObject << /S 6 0 R >> >>' }, { ...draw, extra: '/Resources << /XObject << /S 7 0 R >> >>' }], { more: { 6: picture('/ImageMask true'), 7: picture('/ColorSpace /DeviceGray') } });
      const { stats, files } = await make(await open(), 'pdf-images', { files: scan });
      assert.equal(stats.Images, '2');
      const [stencil, gray] = files.map(({ bytes }) => readPicture(bytes));
      assert.ok(difference(stencil, render(scan.buffer, 1)) < 0.03, 'the stencil looks like the page');
      assert.ok(difference(gray, render(scan.buffer, 2)) < 0.03, 'the gray picture looks like the page');
    },
  },
  {
    tool: 'pdf-version', name: 'LK-620 encryption is reported, with and without the password', async run({ open }) {
      const session = await open(), encrypted = async (values) => (await make(session, 'pdf-version', values)).stats;
      assert.equal((await encrypted({ files: letter })).Encrypted, 'No');
      assert.match((await encrypted({ files: restricted })).Encrypted, /^Yes \(AES-256\)\. It opens without a password/);
      const closed = await encrypted({ files: locked });
      assert.match(closed.Encrypted, /^Yes \(AES-256\)\. A password is needed/);
      assert.equal(closed.Version, '1.7');
      const opened = await encrypted({ files: locked, password: 'open' });
      assert.deepEqual([opened.Pages, opened.Encrypted], ['3', closed.Encrypted]);
    },
  },
  {
    tool: 'pdf-validate', name: 'LK-620 and LK-630 files protected with a certificate are not called invalid', async run({ open }) {
      const session = await open();
      for (const password of ['', 'any']) {
        const { stats, text } = await make(session, 'pdf-validate', { files: certified, password });
        assert.deepEqual([stats.Valid, stats.Encrypted], ['Not checked', 'Yes']);
        assert.match(text, /Encrypted: yes \(certificate or another program\)\. Only the program it was made for can open it\./);
        assert.equal((await make(session, 'pdf-version', { files: certified, password })).stats.Encrypted, 'Yes (certificate or another program). Only the program it was made for can open it.');
      }
      for (const tool of ['pdf-to-text', 'pdf-to-png', 'pdf-page-counter', 'pdf-rotate', 'pdf-attachments', 'pdf-unlock']) assert.match((await session.runTool(tool, { files: certified })).error, /^certified\.pdf is protected in a way that needs the program it was made for/, tool);
    },
  },
  {
    tool: 'pdf-validate', name: 'LK-126 and LK-630 page contents without any bytes are read as empty', async run({ open }) {
      const session = await open();
      for (const files of [emptyPart, file('empty.pdf', patched(emptyPart.buffer, '/Contents 7   0 R', '/Contents 6   0 R'))]) {
        const { stats } = await make(session, 'pdf-validate', { files });
        assert.equal(stats.Valid, 'Yes', files.name);
      }
      const { bytes, content } = await make(session, 'pdf-editor', { files: emptyPart, action: 'Replace text', label: 'NEW', x: 70, y: 75, width: 220, height: 22, size: 14 });
      assert.match(content, /15 characters of the old text were taken out of the file\./);
      assert.doesNotMatch((await readPdf(bytes)).text, /1499/);
      assert.doesNotMatch(said(bytes), /1499/);
      for (const tool of ['pdf-n-up', 'pdf-resize', 'pdf-margins', 'pdf-stamp-overlay']) assert.match(said((await make(session, tool, { files: emptyPart, ...(tool === 'pdf-stamp-overlay' ? { stamp: emptyPart } : {}) })).bytes), /Total due 1499 USD/, tool);
      assert.match((await session.runTool('pdf-n-up', { files: twoParts('broken.pdf', 'not packed') })).error, /^A damaged part of this PDF cannot be read\. Validate PDF can tell more\.$/);
    },
  },
  {
    tool: 'pdf-delete-blank', name: 'LK-621 pages with little or pale text stay, and removed pages are listed', async run({ open }) {
      const session = await open();
      const pages = pdf('pages', ['The first page', 'Part II', { content: '' }, { content: 'BT .8 g /F 12 Tf 72 700 Td (One pale sentence) Tj ET' }, '7', { content: '1 1 1 rg 0 0 100 100 re f' }, { content: '0 0 1 rg 100 100 100 100 re f' }]);
      const { bytes, stats, content } = await make(session, 'pdf-delete-blank', { files: pages });
      assert.equal(said(bytes), 'The first page Part II One pale sentence 7');
      assert.deepEqual([stats.Pages, stats['Removed pages']], ['5', '2']);
      assert.match(content, /Removed as blank: pages 3, 6\./);
      assert.match((await session.runTool('pdf-delete-blank', { files: pdf('none', [{ content: '' }]) })).error, /Every page/);
    },
  },
  {
    tool: 'pdf-contact-sheet', name: 'LK-624 thumbnails keep their shape', async run({ open }) {
      const session = await open(), content = '0 0 1 rg 100 100 100 100 re f';
      const { files } = await make(session, 'pdf-contact-sheet', { files: pdf('mixed', [{ content }, { content, size: [792, 612] }, { content, size: [420, 595] }]), columns: 3 });
      const sheet = readPicture(files[0].bytes);
      const cell = Math.floor(sheet.width / 3);
      for (let i = 0; i < 3; i++) {
        const rows = Array.from({ length: sheet.height }, (_, y) => sheet.pixels.subarray((y * sheet.width + i * cell) * 3, (y * sheet.width + (i + 1) * cell) * 3));
        const [left, top, right, bottom] = inked({ width: cell, height: sheet.height, pixels: Buffer.concat(rows) }, blue);
        assert.ok(Math.abs(right - left - (bottom - top)) <= 2 && Math.abs(right - left - 45) <= 2, `page ${i + 1}: ${right - left} x ${bottom - top}`);
      }
    },
  },
  {
    tool: 'pdf-contact-sheet', name: 'LK-624 many pages are spread over several sheets', async run({ open }) {
      const { files, stats, content } = await make(await open(), 'pdf-contact-sheet', { files: pdf('many', numberedPages(180)) });
      assert.deepEqual([files.length, stats.Sheets, stats.Pages], [2, '2', '180']);
      assert.match(content, /there are 2 sheets/);
    },
  },
  {
    tool: 'pdf-validate', name: 'LK-630 encrypted files are valid, and damaged pages are reported', async run({ open }) {
      const session = await open(), check = async (values) => { const { text, stats } = await make(session, 'pdf-validate', values); return [stats.Valid, text]; };
      assert.equal((await check({ files: letter }))[0], 'Yes');
      const [open1, restrictedText] = await check({ files: restricted });
      assert.equal(open1, 'Yes');
      assert.match(restrictedText, /Encrypted: yes \(AES-256\), opens without a password/);
      const [open2, lockedText] = await check({ files: locked, password: 'open' });
      assert.equal(open2, 'Yes');
      assert.match(lockedText, /Encrypted: yes \(AES-256\), opened with the supplied password/);
      const [closed, closedText] = await check({ files: locked });
      assert.equal(closed, 'Not checked');
      assert.match(closedText, /A password is needed/);
      // The place of the table of objects is wrong, so QPDF does not come as far as the password.
      const lost = file('lost.pdf', patched(locked.buffer, /startxref\n\d+/, 'startxref\n7'));
      const [unopened, unopenedText] = await check({ files: lost });
      assert.equal(unopened, 'Not checked');
      assert.match(unopenedText, /Encrypted: yes \(AES-256\)\. A password is needed/);
      const [opened, openedText] = await check({ files: lost, password: 'open' });
      assert.equal(opened, 'No, damaged');
      assert.match(openedText, /Encrypted: yes \(AES-256\), opened with the supplied password/);
      const [broken, brokenText] = await check({ files: damaged });
      assert.equal(broken, 'No, damaged');
      assert.match(brokenText, /The contents on page 1 cannot be read completely\./);
      const [cut] = await check({ files: file('cut.pdf', letter.buffer.subarray(0, letter.buffer.length - 300)) });
      assert.equal(cut, 'No, damaged');
      const [none, noneText] = await check({ files: file('note.pdf', '%PDF-1.4 only a note') });
      assert.equal(none, 'No');
      assert.match(noneText, /^Invalid PDF/);
    },
  },
  {
    tool: 'pdf-validate', name: 'LK-472 and LK-630 a part of LocalKit that cannot be loaded is not taken for a fault in the file', async run({ open, origin }) {
      const session = await open({ plainHttp: true });
      const part = /^This part of LocalKit could not be loaded\. Check that the LocalKit server/, engine = /^The PDF engine could not be loaded\. Check that the LocalKit server/;
      const note = file('note.pdf', '%PDF-1.4 only a note'), key = { files: locked, password: 'open' };
      const ticked = file('ticked.pdf', contractPdf());
      const texts = {};
      // The built files have changing names. pdf-lib and pdf.js are found by a sentence in them.
      for (const [what, lost, runs, message] of [
        ['pdf-lib', (path, code) => code().then((text) => text.includes('You can use `PDFDocument.load(')), [['pdf-rotate', { files: letter }], ['pdf-merge', { files: letter }], ['pdf-validate', { files: letter }], ['pdf-to-png', { files: ticked }]], part],
        ['pdf.js', (path, code) => code().then((text) => text.includes('Setting up fake worker failed')), [['pdf-to-text', { files: letter }], ['pdf-validate', { files: note }]], part],
        // Two files have this name: the worker, and a small one with its address.
        ['the address of the worker of pdf.js', (path, code) => /\/pdf-worker-[^/]*\.js$/.test(path) && code().then((text) => text.length < 1000), [['pdf-to-text', { files: letter }], ['pdf-validate', { files: note }]], part],
        ['the worker of pdf.js', (path, code) => /\/pdf-worker-[^/]*\.js$/.test(path) && code().then((text) => text.length > 1000), [['pdf-to-text', { files: letter }], ['pdf-validate', { files: note }]], part],
        ['QPDF', (path) => /\/qpdf-[^/]*\.wasm$/.test(path), [['pdf-compress', { files: letter }], ['pdf-rotate', key], ['pdf-validate', { files: letter }]], engine],
        ['the worker of QPDF', (path) => /\/qpdf-worker-[^/]*\.js$/.test(path), [['pdf-compress', { files: letter }], ['pdf-rotate', key]], engine],
      ]) {
        let blocked = 0;
        await session.context.route('**/assets/**', async (route) => {
          const { pathname } = new URL(route.request().url());
          const code = async () => (pathname.endsWith('.js') ? texts[pathname] ??= (await askServer(origin, pathname)).body : '');
          if (!await lost(pathname, code)) return route.fallback();
          blocked++;
          return route.abort();
        });
        for (const [tool, values] of runs) {
          blocked = 0;
          const { error } = await session.runTool(tool, values);
          assert.ok(blocked, `${tool} did not ask for ${what}`);
          assert.match(error || 'no error', message, `${tool} without ${what}`);
        }
        await session.context.unroute('**/assets/**');
      }
    },
  },
  {
    tool: 'pdf-protect', name: 'LK-839 new passwords may begin with - or @', async run({ open }) {
      const session = await open(), opens = (password, bytes) => run('qpdf', [`--password=${password}`, '--show-encryption', 'IN'], bytes);
      for (const [tool, values, password] of [['pdf-protect', { newKey: '-Abc123' }, '-Abc123'], ['pdf-protect', { newKey: 'x', owner: '@abc' }, '@abc'], ['pdf-change-password', { files: locked, password: 'open', newKey: '@abc' }, '@abc'], ['pdf-restrict', { newKey: '--', owner: '-' }, '--']]) {
        const result = await session.runTool(tool, { files: letter, ...values });
        assert.equal(result.error, undefined, `${tool} ${password}`);
        assert.match(opens(password, result.files[0].bytes), /R = 6/);
      }
    },
  },
  {
    tool: 'pdf-compress', name: 'LK-917 pictures stay as they are when the setting is off', async run({ open }) {
      const pixels = Buffer.alloc(400 * 300 * 3);
      for (let i = 0; i < pixels.length; i++) pixels[i] = 120 + 90 * Math.sin((i % 1200) / 170 + i / 60000) + (i * 7919 % 13);
      const photo = pdf('photo', [{ content: 'q 400 0 0 300 50 200 cm /S Do Q', extra: '/Resources << /XObject << /S 6 0 R >> >>' }], { more: { 6: ['<< /Type /XObject /Subtype /Image /Width 400 /Height 300 /BitsPerComponent 8 /ColorSpace /DeviceRGB /Filter /FlateDecode >>', deflateSync(pixels).toString('latin1')] } });
      const session = await open(), kind = (bytes) => run('pdfimages', ['-list', 'IN'], bytes).trim().split('\n').at(-1).trim().split(/ +/)[8];
      await session.openTool('pdf-compress');
      assert.equal(await session.page.getByLabel('Also recompress images as JPEG (some quality loss)').isChecked(), true);
      assert.equal(kind((await make(session, 'pdf-compress', { files: photo })).bytes), 'jpeg');
      const { bytes } = await make(session, 'pdf-compress', { files: photo, images: false });
      assert.equal(kind(bytes), 'image');
      assert.equal(difference(render(bytes), render(photo.buffer)), 0);
    },
  },
  {
    tool: 'pdf-stamp-overlay', name: 'LK-918 a stamp keeps its proportions on pages of another shape', async run({ open }) {
      const stamp = pdf('stamp', [{ content: '1 0 0 rg 206 296 200 200 re f' }]), sizes = [[612, 792], [792, 612], [420, 595]];
      const { bytes } = await make(await open(), 'pdf-stamp-overlay', { files: pdf('pages', sizes.map((size) => ({ text: 'x', size }))), stamp });
      sizes.forEach(([width, height], i) => {
        const [left, top, right, bottom] = inked(render(bytes, i + 1), red), side = 200 * Math.min(width / 612, height / 792);
        near([right - left, bottom - top, (left + right) / 2, (top + bottom) / 2].map((value, k) => (Math.abs(value - [side, side, width / 2, height / 2][k]) <= 1.5 ? 0 : value)), [0, 0, 0, 0], `page ${i + 1}`);
      });
    },
  },
  {
    tool: 'pdf-scale-pages', name: 'LK-922 the status line shows words', async run({ open }) {
      const session = await open({ init: () => {
        window.seen = new Set();
        const look = () => { const text = document.querySelector('#run-status, .run-status, [role="status"]')?.textContent; for (const node of document.querySelectorAll('[role="status"], [aria-live], #tool-form .status, .tool-status, .progress, #result .result-note')) seen.add(node.textContent.trim()); if (text) seen.add(text.trim()); };
        new MutationObserver(look).observe(document, { childList: true, characterData: true, subtree: true });
      } });
      for (const [tool, message] of [['pdf-scale-pages', /^Scaling 3 of 3 pages…/], ['pdf-color-adjust', /^Adjusting page 2 of 3…/]]) {
        await make(session, tool, { files: letter });
        const seen = await session.page.evaluate(() => [...window.seen]);
        assert.ok(seen.some((text) => message.test(text)), `${tool}: ${JSON.stringify(seen)}`);
        assert.ok(!seen.some((text) => /^0(\.\d+)?$/.test(text)), `${tool} shows a number: ${JSON.stringify(seen)}`);
      }
    },
  },
  {
    tool: 'pdf-color-adjust', name: 'LK-923 no worker is left behind', async run({ open }) {
      const session = await open();
      const count = async () => { await session.page.waitForTimeout(200); return session.page.workers().length; };
      for (const [tool, files] of [['pdf-color-adjust', letter], ['pdf-split-bookmarks', outlined], ['pdf-validate', restricted], ['pdf-merge', restricted], ['pdf-to-text', letter]]) {
        await make(session, tool, { files });
        assert.equal(await count(), 0, `${tool} leaves workers`);
      }
      // A run that fails closes its document as well.
      assert.match((await session.runTool('pdf-split-bookmarks', { files: letter })).error, /no bookmarks/);
      assert.equal(await count(), 0);
    },
  },
  {
    tool: 'pdf-metadata-editor', name: 'The result shows the values of the new file, and values with the UTF-8 mark are read (found while fixing LK-620)', async run({ open }) {
      const session = await open(), formatted = file('formatted.pdf', formattedPdf());
      const marked = Buffer.from('\ufeffJürgen').toString('latin1');
      const titled = withInfo('titled', `/Title (${marked}) /Author (${marked})`);
      assert.equal((await make(session, 'pdf-inspector', { files: titled })).stats.Title, 'Jürgen');
      assert.match((await make(session, 'pdf-validate', { files: titled })).text, /Title: Jürgen\nAuthor: Jürgen/);
      const cleared = await make(session, 'pdf-metadata-editor', { files: titled, mode: 'Clear all' });
      assert.equal(cleared.stats.Title, '—');
      assert.doesNotMatch((await readPdf(cleared.bytes)).text, /rgen/);
      assert.ok((await make(session, 'pdf-form-inspector', { files: formatted })).table.some((row) => row.includes('Jürgen')));
    },
  },
  {
    tool: 'pdf-add-date', name: 'The date of today is the one on the clock of this device (found while fixing LK-125)', async run({ open }) {
      // One of these places has another date than Greenwich at any time.
      const session = await open({ context: { timezoneId: new Date().getUTCHours() < 11 ? 'Pacific/Pago_Pago' : 'Pacific/Kiritimati' } });
      const today = await session.page.evaluate(() => { const now = new Date(); return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-'); });
      assert.match(said((await make(session, 'pdf-add-date', { files: letter, pages: '1' })).bytes), new RegExp(today));
    },
  },
  {
    tool: 'pdf-redact', name: 'The note of a redaction agrees in number (found while fixing LK-126)', async run({ open }) {
      const titled = withInfo('titled', '/Title (Report)');
      const { content } = await make(await open(), 'pdf-redact', { files: titled, pages: '2' });
      assert.match(content, /Rasterized 1 page\. 1 page was copied without redaction\. The title of the file stays readable\./);
    },
  },
  {
    tool: 'images-to-pdf', name: 'An image that cannot be read is named (found while fixing LK-619)', async run({ open }) {
      const good = file('good.png', execFileSync('magick', ['-size', '9x9', 'xc:red', 'png:-']), 'image/png');
      const session = await open();
      for (const tool of ['images-to-pdf', 'gif-maker']) assert.match((await session.runTool(tool, { files: [good, file('broken.png', 'text', 'image/png')] })).error, /^broken\.png(?:: | could not be opened)/, tool);
    },
  },
  {
    tool: 'pdf-version', name: 'A damaged object gives a plain message (found while fixing LK-630)', async run({ open }) {
      const odd = file('odd.pdf', patched(textPdf(['a']), '/MediaBox [0 0 612 792]', '/MediaBox [0 0 612    ]'));
      assert.match((await (await open()).runTool('pdf-version', { files: odd })).error, /^This PDF has damaged parts that this tool cannot handle\./);
    },
  },
  {
    tool: 'pdf-rotate', name: 'Names escaped with small letters keep their fonts (found while fixing LK-472)', async run({ open }) {
      const odd = pdf('odd', [{ content: 'BT /F#c4 12 Tf 72 700 Td (HEXFONT) Tj ET', extra: '/Resources << /Font << /F#c4 4 0 R >> >>' }]);
      assert.equal(said((await make(await open(), 'pdf-rotate', { files: odd })).bytes), 'HEXFONT');
    },
  },
];
