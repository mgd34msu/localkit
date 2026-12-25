import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { TextReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { paste, processorTime, readResult } from '../browser.mjs';

// Runs a Poppler program on the PDF bytes.
function poppler(program, options, bytes, last = ['-']) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-pdf-'));
  try {
    writeFileSync(join(folder, 'a.pdf'), bytes);
    return execFileSync(program, [...options, join(folder, 'a.pdf'), ...last], { maxBuffer: 1 << 28 });
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
const textOf = (result, ...options) => {
  assert.equal(result.error, undefined);
  return poppler('pdftotext', options.length ? options : ['-layout'], result.files[0].bytes).toString();
};
const linesOf = (result) => textOf(result).split(/[\n\f]/).map((line) => line.trimEnd()).filter(Boolean);
const squeeze = (value) => value.replace(/\s+/g, ' ').trim();
const wordsOf = (bytes) => [...poppler('pdftotext', ['-bbox'], bytes).toString().matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)</g)]
  .map(([, left, top, right, bottom, word]) => ({ left: +left, top: +top, right: +right, bottom: +bottom, word }));
// The first page drawn at 72 dpi times `zoom`: the box around the pixels that match, in points, and how many there are.
function painted(bytes, matches, zoom = 1) {
  const data = poppler('pdftoppm', ['-r', String(72 * zoom), '-f', '1', '-l', '1'], bytes, []);
  const [head, width, height] = data.subarray(0, 40).toString('latin1').match(/^P6\s+(\d+)\s+(\d+)\s+255\s/);
  const box = { left: Infinity, top: Infinity, right: -1, bottom: -1, count: 0, width: width / zoom, height: height / zoom };
  for (let y = 0, at = head.length; y < +height; y++) for (let x = 0; x < +width; x++, at += 3) {
    if (!matches(data[at], data[at + 1], data[at + 2], y / zoom)) continue;
    box.count++;
    box.left = Math.min(box.left, x / zoom); box.right = Math.max(box.right, (x + 1) / zoom);
    box.top = Math.min(box.top, y / zoom); box.bottom = Math.max(box.bottom, (y + 1) / zoom);
  }
  box.share = box.count / zoom ** 2 / ((box.right - box.left) * (box.bottom - box.top));
  return box;
}
const magenta = (red, green, blue) => red > 200 && green < 60 && blue > 200;
function png(width, height, [red, green, blue] = [255, 0, 255]) {
  const chunk = (name, data) => {
    const body = Buffer.concat([Buffer.from(name), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  const row = Buffer.concat([Buffer.of(0), Buffer.alloc(width * 3, Buffer.of(red, green, blue))]);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(Array(height).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const logo = { name: 'logo.png', mimeType: 'image/png', buffer: png(300, 90) };
const picture = (width, height) => 'data:image/png;base64,' + png(width, height).toString('base64');

async function zip(name, files) {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const [path, content] of Object.entries(files)) await writer.add(path, new TextReader('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + content), { useWebWorkers: false });
  return { name, mimeType: 'application/zip', buffer: Buffer.from(await writer.close()) };
}
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', packaged = 'http://schemas.openxmlformats.org/package/2006/';
const paragraph = (value) => `<w:p><w:r><w:t>${value}</w:t></w:r></w:p>`;
const cell = (values, columns = 1) => `<w:tc><w:tcPr>${columns > 1 ? `<w:gridSpan w:val="${columns}"/>` : ''}</w:tcPr>${[values].flat().map(paragraph).join('')}</w:tc>`;
const wordFile = (name, body, parts = {}) => zip(name, {
  '[Content_Types].xml': `<Types xmlns="${packaged}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  '_rels/.rels': `<Relationships xmlns="${packaged}relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="word/document.xml"/></Relationships>`,
  'word/document.xml': `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  ...parts,
});
// A Word file with lists. `items` are texts, or [text, list, level].
const listed = (name, items, numbering) => wordFile(name, items.map((entry) => Array.isArray(entry)
  ? paragraph(entry[0]).replace('<w:p>', `<w:p><w:pPr><w:numPr><w:ilvl w:val="${entry[2] || 0}"/><w:numId w:val="${entry[1]}"/></w:numPr></w:pPr>`) : entry.startsWith('<') ? entry : paragraph(entry)).join(''), {
  'word/_rels/document.xml.rels': `<Relationships xmlns="${packaged}relationships"><Relationship Id="rId1" Type="${office}/numbering" Target="numbering.xml"/><Relationship Id="rId2" Type="${office}/styles" Target="styles.xml"/></Relationships>`,
  'word/numbering.xml': `<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${numbering}</w:numbering>`,
  'word/styles.xml': `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:pPr><w:numPr><w:numId w:val="5"/></w:numPr></w:pPr></w:style></w:styles>`,
});
const level = (at, format, text, start = 1, more = '') => `<w:lvl w:ilvl="${at}"><w:start w:val="${start}"/><w:numFmt w:val="${format}"/>${more}<w:lvlText w:val="${text}"/></w:lvl>`;
const outline = (id, ...levels) => `<w:abstractNum w:abstractNumId="${id}">${levels.join('')}</w:abstractNum>`;
const lists = (count) => Array.from({ length: count }, (_, i) => `<w:num w:numId="${i + 1}"><w:abstractNumId w:val="${i}"/></w:num>`).join('');
const word = () => wordFile('staff.docx', `<w:tbl><w:tblPr/>${[
  cell('Staff roster', 3), cell('Name') + cell('Role') + cell('Phone'), cell(['Maria', 'Lopez']) + cell('Nurse') + cell('555-0147'),
].map((row) => `<w:tr>${row}</w:tr>`).join('')}</w:tbl>${paragraph('After')}`);
// Word paragraphs with tabs and spaces, in a chosen font.
const typed = (value, font) => `<w:p><w:r>${font ? `<w:rPr><w:rFonts w:ascii="${font}" w:hAnsi="${font}"/></w:rPr>` : ''}${value.split(/(\t)/).filter(Boolean).map((part) => part === '\t' ? '<w:tab/>' : `<w:t xml:space="preserve">${part}</w:t>`).join('')}</w:r></w:p>`;
const parts = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${office}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const slide = (...rows) => `<p:sld ${parts}><p:cSld><p:spTree>${rows.map((row) => `<p:sp><p:txBody><a:p>${row.split('\n').map((run) => `<a:r><a:t>${run}</a:t></a:r>`).join('<a:br/>')}</a:p></p:txBody></p:sp>`).join('')}</p:spTree></p:cSld></p:sld>`;
const slides = (listed = true) => zip('deck.pptx', {
  ...(listed ? {
    'ppt/presentation.xml': `<p:presentation ${parts}><p:sldIdLst>${[3, 1, 2].map((id) => `<p:sldId id="${255 + id}" r:id="rId${id}"/>`).join('')}</p:sldIdLst></p:presentation>`,
    'ppt/_rels/presentation.xml.rels': `<Relationships xmlns="${packaged}relationships">${[1, 2, 3].map((id) => `<Relationship Id="rId${id}" Type="${office}/slide" Target="${id === 2 ? '/ppt/' : ''}slides/slide${id}.xml"/>`).join('')}</Relationships>`,
  } : {}),
  'ppt/slides/slide1.xml': slide('Budget\nOverview', 'file one'),
  'ppt/slides/slide2.xml': slide('Second', 'file two'),
  'ppt/slides/slide3.xml': slide('Third', 'file three'),
});

const names = ['Łukasz Dvořák', 'Őrség utca 5', 'İstanbul Şişli Ağa', 'Привет Мир', 'Ελληνικά', 'Nguyễn Thị Ánh'];
const company = 'Example Trading Company Ltd · Registered in England 01234567 · VAT GB123456789 · 1 Long Street, London · example.test';
const sentence = 'The quick brown fox jumps over the lazy dog and keeps running through the long grass until the evening comes at last. ';
const pictures = async (fixtures) => {
  const folder = await fixtures();
  return ['chart.webp', 'animation.gif', 'chart.bmp', 'vector.svg'].map((name) => join(folder, name));
};
// Fills Document Studio, makes the PDF and returns its bytes and the status line.
async function studio(session, { sender = '', currency = 'USD', title = '', logoFile, watermark = '', opacity = '10', notes = '' }) {
  const page = await session.openTool('document-suite');
  await page.evaluate(({ sender, currency, title, watermark, opacity, notes }) => {
    const set = (name, value) => { const node = document.querySelector(`[data-${name}]`); node.value = value; node.dispatchEvent(new Event('input', { bubbles: true })); node.dispatchEvent(new Event('change', { bubbles: true })); };
    set('sender', sender); set('currency', currency); set('doc-title', title); set('watermark-text', watermark); set('watermark-opacity', opacity); set('notes', notes);
  }, { sender, currency, title, watermark, opacity, notes });
  if (logoFile) await page.locator('[data-logo-image]').setInputFiles(logoFile);
  await page.locator('[data-generate]').click();
  await page.waitForFunction(() => /^(Generated|Could not)/.test(document.querySelector('.document-studio [role="status"]').textContent));
  const status = await page.locator('.document-studio [role="status"]').textContent();
  const link = page.locator('[data-export-result] a');
  const bytes = await link.count() ? Buffer.from(await link.evaluate(async (node) => Array.from(new Uint8Array(await (await fetch(node.href)).arrayBuffer())))) : null;
  return { page, status, bytes };
}

export const checks = [
  {
    tool: 'invoice-generator',
    name: 'LK-106 prints rupee signs and names of many scripts',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const result = await session.runTool('invoice-generator', { sender: names.join('\n'), items: 'Żółty kubek,1,154.98', currency: 'INR' });
      const shown = textOf(result).normalize('NFC');
      for (const name of [...names, 'Żółty kubek', 'Total ₹154.98']) assert.ok(squeeze(shown).includes(name), name);
      assert.doesNotMatch(result.content, /The PDF shows/);
      const fonts = poppler('pdffonts', [], result.files[0].bytes, []).toString();
      assert.ok(fonts.split('\n').slice(2).filter(Boolean).every((line) => /CID TrueType\s+Identity-H\s+yes/.test(line)), fonts);
    },
  },
  {
    tool: 'invoice-generator',
    name: 'LK-106 joins Hindi letters instead of stopping with an error',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('invoice-generator', { sender: 'नमस्ते दुनिया', recipient: 'क्षत्रिय किताब' });
      assert.match(squeeze(textOf(result)), /नमस्ते दुनिया .*क्षत्रिय किताब/);
      // क्ष is one joined glyph, so the word has fewer glyphs than letters.
      const word = wordsOf(result.files[0].bytes).find((one) => one.word === 'क्षत्रिय');
      assert.ok(word.right - word.left < 40, String(word.right - word.left));
    },
  },
  {
    tool: 'invoice-generator',
    name: 'LK-106 characters no installed font has are drawn by the browser, and those that the device lacks are named',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('invoice-generator', { recipient: '日本', notes: 'Thanks 🎉' });
      assert.match(result.content, /Characters that the bundled fonts do not have are in the file as pictures\./);
      assert.doesNotMatch(result.content, /shows \?/);
      assert.match(textOf(result), /日本[\s\S]*Thanks 🎉/);
      const lacking = await session.runTool('invoice-generator', { recipient: '\u0378\u0379', notes: 'Thanks \u{1fbff}' });
      assert.match(lacking.content, /The PDF shows \? instead of characters that the installed fonts do not have: U\+0378, U\+0379, U\+1FBFF\./);
      assert.match(textOf(lacking), /\?\?[\s\S]*Thanks \?/);
      // Emoji where a text is cut for measuring: no half of one is named.
      const note = /The PDF shows \? instead of a character that the installed fonts do not have: U\+1FBFF\./;
      assert.match((await session.runTool('text-to-pdf', { input: 'ab '.repeat(199) + 'xy\u{1fbff} end' })).content, note);
      assert.match((await session.runTool('markdown-to-pdf', { input: `|a|b|\n|-|-|\n|${'x'.repeat(199)}\u{1fbff}z|2|` })).content, note);
    },
  },
  {
    tool: 'invoice-generator',
    name: 'LK-106 says so when a font cannot be loaded, and works again afterwards',
    async run({ open }) {
      const session = await open();
      await session.page.route(/noto-sans-cyrillic-400.*woff$/, (route) => route.abort());
      const failed = await session.runTool('invoice-generator', { sender: 'Привет' });
      assert.match(failed.error, /A font for this PDF could not be loaded\. Check that the LocalKit server is running and that this device reaches it, then try again\./);
      await session.page.unroute(/noto-sans-cyrillic-400.*woff$/);
      assert.match(textOf(await session.runTool('invoice-generator', { sender: 'Привет' })), /Привет/);
    },
  },
  {
    tool: 'document-suite',
    name: 'LK-106 Document Studio prints rupee signs and says what it cannot print',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const { page, status, bytes } = await studio(session, { sender: names.join('\n'), currency: 'INR', notes: '日 → ✓ \u0378' });
      const shown = squeeze(poppler('pdftotext', ['-layout'], bytes).toString().normalize('NFC'));
      for (const name of names) assert.ok(shown.includes(name), name);
      assert.match(shown, /Total ₹/);
      assert.match(shown, /日 ?→ ?✓ ?\?/);
      assert.match(status, /^Generated Invoice PDF\. The PDF shows \? instead of a character .*: U\+0378\. Characters that the bundled fonts do not have are in the file as pictures\.$/);
      await page.locator('[data-menu="Export"]').click();
      await page.locator('[data-menu-action="preview"]').click();
      await page.waitForFunction(() => /Page 1 of 1|failed/.test(document.querySelector('[data-preview-info]').textContent));
      assert.match(await page.locator('[data-preview-info]').textContent(), /Page 1 of 1/);
    },
  },
  {
    tool: 'invoice-generator',
    name: 'LK-106 keeps amounts whole whose parts are joined by no-break spaces, and breaks long phrases between the words',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const whole = async (tool, values, ...parts) => {
        const shown = linesOf(await session.runTool(tool, values)).map(squeeze);
        for (const part of parts) assert.ok(shown.some((line) => line.includes(part)), `${tool}: ${part} in ${shown.join(' / ')}`);
        return shown.join(' ');
      };
      // Browsers write Swiss francs with such a space.
      await whole('invoice-generator', { items: 'Dam,1,1234567890.5', currency: 'CHF' }, 'Dam 1 CHF 1,234,567,890.50 CHF 1,234,567,890.50');
      const amount = '1\u202f234\u202f567,00\u00a0€', phrase = 'The committee reviewed several proposals concerning international telecommunications infrastructure before recommending comprehensive modernization';
      await whole('markdown-to-pdf', { input: `|Item|Amount|Tax|Net|Gross|Paid|Due|\n|-|-|-|-|-|-|-|\n|a|CHF\u00a01,234,567.00|CHF\u00a01,234,567.00|${Array(4).fill(amount).join('|')}|` },
        'a CHF 1,234,567.00 CHF 1,234,567.00 ' + Array(4).fill('1 234 567,00 €').join(' '));
      for (const tool of ['text-to-pdf', 'html-to-pdf']) assert.ok((await whole(tool, { input: phrase.replaceAll(' ', '\u00a0') })).includes(phrase), tool);
      assert.ok((await whole('html-to-pdf', { input: `<table><tr><td>${phrase.replaceAll(' ', '&nbsp;')}</td></tr></table>` })).includes(phrase));
      await whole('qr-label-sheet', { caption: 'Regal 12 Schraubenzieher Kreuzschlitz'.replaceAll(' ', '\u00a0') }, 'Schraubenzieher', 'Kreuzschlitz');
      await whole('address-labels', { input: 'Ann Lee\n' + 'Headquarters Administration Department International'.replaceAll(' ', '\u00a0') }, 'Administration', 'Department');
    },
  },
  {
    tool: 'text-to-pdf',
    name: 'LK-107 keeps indentation, tabs and columns of plain text',
    async run({ open }) {
      const session = await open();
      const source = 'def total(items):\n    result = 0\n    for item in items:\n        result += item\n\nName       Qty   Price\nApple        3    1.50\nWatermelon  12   10.25\nTab\tstop';
      const result = await session.runTool('text-to-pdf', { input: source });
      assert.deepEqual(linesOf(result).slice(0, 4), source.split('\n').slice(0, 4));
      const at = Object.fromEntries(wordsOf(result.files[0].bytes).map((one) => [one.word, one]));
      const same = (a, b, edge) => assert.ok(Math.abs(at[a][edge] - at[b][edge]) < 0.1, `${a} and ${b}`);
      same('3', '12', 'right'); same('Qty', '12', 'right'); same('1.50', '10.25', 'right'); same('Name', 'Apple', 'left');
      // A tab leads to the ninth column.
      assert.ok(Math.abs(at.stop.left - at.Name.left - (at['12'].right - at.Name.left) / 14 * 8) < 0.1);
      const prose = await session.runTool('text-to-pdf', { input: 'One sentence.  Another sentence follows here.' });
      assert.match(poppler('pdffonts', [], prose.files[0].bytes, []).toString(), /NotoSans-Regular(?![\s\S]*JetBrains)/);
    },
  },
  ...[['markdown-to-pdf', 'Before\n\n```\nif x:\n    if y:\n        go()\n```\n\nAfter'], ['html-to-pdf', '<p>Before</p><pre><code>if x:\n    if y:\n        go()\n</code></pre><p>After</p>']].map(([tool, input]) => ({
    tool,
    name: 'LK-107 keeps the indentation of code blocks',
    async run({ open }) {
      const session = await open();
      assert.deepEqual(linesOf(await session.runTool(tool, { input })).slice(0, 5), ['Before', 'if x:', '    if y:', '        go()', 'After']);
    },
  })),
  {
    tool: 'docx-to-pdf',
    name: 'LK-108 LK-457 keeps all columns under a merged title row and separates paragraphs in a cell',
    async run({ open }) {
      const session = await open();
      const shown = squeeze(textOf(await session.runTool('docx-to-pdf', { files: await word() })));
      assert.match(shown, /^Staff roster Name Role Phone Maria Nurse 555-0147 Lopez After/);
    },
  },
  {
    tool: 'docx-to-pdf',
    name: 'LK-107 keeps tabs, indentation and columns of a Word document',
    async run({ open }) {
      const session = await open();
      const story = 'It was a dark and stormy night, and the rain fell in torrents, except at occasional intervals, when it was checked by a gust of wind.';
      const body = [['Fruit\tQty\tPrice'], ['Watermelon seeds\t12\t10.25'], ['Pear\t4\t1.50'], ['Next'], ['\t' + story], ['    indented'], ['wide      gap'], ['Last'],
        ['def f(x):', 'Courier New'], [''], ['    if x:', 'Courier New'], ['        go()', 'Consolas'], ['End']].map((row) => typed(...row)).join('');
      const result = await session.runTool('docx-to-pdf', { files: await wordFile('columns.docx', body) });
      const words = wordsOf(result.files[0].bytes), at = Object.fromEntries(words.map((one) => [one.word, one]));
      const same = (...list) => list.forEach((name) => assert.ok(Math.abs(at[name].left - at[list[0]].left) < 0.1, `${name} and ${list[0]}`));
      same('Fruit', 'Watermelon', 'Pear', 'Next', 'def', 'End');
      same('Qty', '12', '4'); same('Price', '10.25', '1.50');
      assert.ok(at.Qty.left > at.seeds.right && at.Price.left > at.Qty.right + 5);
      assert.ok(Math.abs(at.It.left - at.Next.left - 36) < 0.1 && at.indented.left > at.Next.left + 8 && at.gap.left > at.wide.right + 14);
      assert.ok(words.every((one) => one.right <= 564.5));
      // The listing is in a fixed-width font: its indentation is exactly four and eight of its characters.
      const step = (at['f(x):'].right - at.def.left) / 9;
      assert.ok(Math.abs(at.if.left - at.def.left - step * 4) < 0.1 && Math.abs(at['go()'].left - at.def.left - step * 8) < 0.1);
      assert.ok(at.if.top - at.def.top > (at['go()'].top - at.if.top) * 1.9, 'the empty line is kept');
    },
  },
  {
    tool: 'markdown-to-pdf',
    name: 'LK-106 LK-107 prints file trees and line drawing in code blocks',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const tree = ['├── a.js', '│   └── b.js', '└── c.js'];
      const result = await session.runTool('markdown-to-pdf', { input: '```\n' + tree.join('\n') + '\n```\n\n# ├ ♥ Title\n\n═╬ ■ ♪' });
      assert.deepEqual(linesOf(result).slice(0, 5).map((line, i) => i < 3 ? line : squeeze(line)), [...tree, '├ ♥ Title', '═╬ ■ ♪']);
      assert.doesNotMatch(result.content, /The PDF shows/);
      assert.ok(poppler('pdffonts', [], result.files[0].bytes, []).toString().split('\n').slice(2).filter(Boolean).every((line) => /\syes\s+(?:yes|no)\s+yes\s/.test(line)));
    },
  },
  {
    tool: 'markdown-to-pdf',
    name: 'LK-108 prints tables with 11 and with 40 columns',
    async run({ open }) {
      const session = await open();
      const table = (count) => [1, 0, 2].map((row) => '|' + Array.from({ length: count }, (_, i) => row ? `r${row}c${i + 1}` : '-').join('|') + '|').join('\n');
      const result = await session.runTool('markdown-to-pdf', { input: `Before\n\n${table(11)}\n\nBetween\n\n${table(40)}\n\nAfter` });
      const [first, second] = textOf(result).split('Between');
      for (let i = 1; i <= 11; i++) for (const row of [1, 2]) assert.match(first, new RegExp(`\\br${row}c${i}\\b`));
      for (let i = 1; i <= 40; i++) for (const row of [1, 2]) assert.match(second, new RegExp(`\\br${row}c${i}\\b`));
      const words = wordsOf(result.files[0].bytes);
      for (const one of words) assert.ok(one.left > 40 && one.right < 572, one.word);
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'LK-108 follows cells that span rows and columns',
    async run({ open }) {
      const session = await open();
      const input = '<table><caption>Stock</caption><tr><th>Shop</th><th colspan="2">Sales</th></tr><tr><td rowspan="2">North</td><td>May</td><td>10</td></tr><tr><td>June</td><td>20</td></tr></table>';
      const result = await session.runTool('html-to-pdf', { input });
      const at = Object.fromEntries(wordsOf(result.files[0].bytes).map((one) => [one.word, one.left]));
      assert.equal(at.May, at.June);
      assert.equal(at['10'], at['20']);
      assert.equal(at.Sales, at.May);
      assert.ok(at.North < at.May && at.May < at['10'] && at.Stock);
    },
  },
  {
    tool: 'markdown-to-pdf',
    name: 'LK-109 prints numbers, and nested items with a bullet and an indent',
    async run({ open }) {
      const session = await open();
      const input = '1. Boil water\n2. Add tea\n   - Green\n   - Black\n3. Wait\n\nThen\n\n- [x] cups\n- [ ] milk';
      const lines = linesOf(await session.runTool('markdown-to-pdf', { input })), indent = (line) => line.search(/\S/);
      assert.deepEqual(lines.slice(0, 8).map(squeeze), ['1. Boil water', '2. Add tea', '• Green', '• Black', '3. Wait', 'Then', '• [x] cups', '• [ ] milk']);
      assert.ok(indent(lines[2]) > indent(lines[1]) + 3 && indent(lines[4]) === indent(lines[0]));
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'LK-109 LK-457 separates nested list items, and follows start, type and value',
    async run({ open }) {
      const session = await open();
      const input = '<ul><li>Fruit<ul><li>Apple</li><li>Pear</li></ul></li></ul><ol start="9"><li>Nine</li><li><p>Ten</p><p>more</p></li><li value="20">Twenty</li></ol><ol type="a"><li>first</li></ol><ol type="I" start="4"><li>fourth</li></ol><h2>Annual<br>Review</h2>';
      assert.deepEqual(linesOf(await session.runTool('html-to-pdf', { input })).slice(0, 11).map(squeeze), ['• Fruit', '• Apple', '• Pear', '9. Nine', '10. Ten', 'more', '20. Twenty', 'a. first', 'IV. fourth', 'Annual', 'Review']);
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'LK-109 follows the list style given in the page',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('html-to-pdf', { input: '<ol style="list-style-type:lower-alpha"><li>one</li><li>two</li></ol><ol style="list-style:upper-roman"><li>three</li><li style="list-style-type:decimal">four</li></ol><ul style="list-style:none"><li>five</li></ul>' });
      assert.deepEqual(linesOf(result).map(squeeze).slice(0, 5), ['a. one', 'b. two', 'I. three', '2. four', 'five']);
    },
  },
  {
    tool: 'docx-to-pdf',
    name: 'LK-109 prints the numbers of Word lists as Word does',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const numbering = outline(0, level(0, 'decimal', '%1.'), level(1, 'lowerLetter', '%2)')) + outline(1, level(0, 'lowerLetter', '%1.')) + outline(2, level(0, 'decimal', '%1.', 7))
        + outline(3, ...Array.from({ length: 9 }, (_, i) => level(i, 'decimal', Array.from({ length: i + 1 }, (_, n) => `%${n + 1}`).join('.')))) + outline(4, level(0, 'upperRoman', 'Part %1:', 1, '<w:pStyle w:val="Heading1"/>')) + outline(5, level(0, 'bullet', '\uf0b7')) + lists(6);
      const heading = (text) => paragraph(text).replace('<w:p>', '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>');
      const table = `<w:tbl><w:tblPr/><w:tr>${cell('left').replace('<w:p>', '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>')}${cell('right')}</w:tr></w:tbl>`;
      const file = await listed('lists.docx', [heading('Start'), ['Unpack', 1], ['Copy', 1], 'This may take a while.', ['Start the server', 1], ['inner', 1, 1], ['inner two', 1, 1], ['term', 2], ['term two', 2], ['seventh', 3], ['eighth', 3],
        heading('Next'), ['deep', 4, 8], ['dot', 6], table, ['last', 1]], numbering);
      assert.deepEqual(linesOf(await session.runTool('docx-to-pdf', { files: file })).map(squeeze).slice(0, -1), ['Part I: Start', '1. Unpack', '2. Copy', 'This may take a while.', '3. Start the server', 'a) inner', 'b) inner two', 'a. term', 'b. term two', '7. seventh', '8. eighth',
        'Part II: Next', '1.1.1.1.1.1.1.1.1 deep', '• dot', '4. left right', '5. last']);
    },
  },
  {
    tool: 'docx-to-pdf',
    name: 'LK-109 says so when the numbers of a Word file cannot be read',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('docx-to-pdf', { files: await listed('odd.docx', [['one', 1], ['two', 1]], outline(0, level(0, 'decimal', '%1 & ')) + lists(1)) });
      assert.deepEqual(linesOf(result).map(squeeze).slice(0, 2), ['1. one', '2. two']);
      assert.match(result.content, /list numbers in this file could not be read/);
    },
  },
  {
    tool: 'address-labels',
    name: 'LK-144 LK-497 prints every line inside its label, in any script',
    async run({ open }) {
      const session = await open();
      const input = 'Ann Lee\nCompany Ltd\nDept 9\nFloor 3\n12 Long Street\nSpringfield\nUnited Kingdom\n \nMAXIMILIAN WOLFGANG MONTGOMERY WARD\nul. Świętokrzyska 1\nŁódź\n\t\nИван Петров\nМосква\n\n\nBob Ray\nOslo';
      const result = await session.runTool('address-labels', { input });
      assert.equal(result.stats.Labels, '4');
      const words = wordsOf(result.files[0].bytes);
      for (const value of input.split(/\s+/)) assert.ok(words.some((one) => one.word === value), value);
      for (const one of words) {
        const column = Math.floor((one.left - 36) / 180), row = Math.floor((one.top - 36) / 72);
        assert.ok(one.right <= 36 + (column + 1) * 180 && one.bottom <= 36 + (row + 1) * 72, `${one.word} leaves its label`);
      }
      const tooLong = await session.runTool('address-labels', { input: 'Ann Lee\nOslo\n\n' + Array.from({ length: 12 }, (_, i) => 'Line ' + (i + 1)).join('\n') });
      assert.match(tooLong.error, /Address 2, "Line 1", does not fit on a label/);
      const party = await session.runTool('address-labels', { input: 'x'.repeat(59) + '🎉' + 'y'.repeat(400) });
      assert.match(party.error, /Address 1, "x{59}", does not fit on a label/);
    },
  },
  {
    tool: 'qr-label-sheet',
    name: 'LK-497 prints captions in any script without cutting them',
    async run({ open }) {
      const session = await open();
      const shown = squeeze(textOf(await session.runTool('qr-label-sheet', { input: 'one', caption: 'Skříň 4, Půlka 12, vlevo dole', footerText: 'Склад №1' })));
      assert.match(shown, /Skříň 4, Půlka 12, vlevo dole/);
      assert.match(shown, /Склад №1/);
    },
  },
  {
    tool: 'text-to-pdf',
    name: 'LK-449 converts 40,000 characters without spaces while the page stays usable',
    async run({ open }) {
      const session = await open();
      const input = Buffer.from(Array.from({ length: 30000 }, (_, i) => (i * 7919) % 251)).toString('base64');
      const page = await session.openTool('text-to-pdf');
      await paste(page.locator('#tool-form [name="input"]'), input);
      const time = await processorTime(page, async () => {
        await page.locator('#tool-form #run').click();
        await page.waitForFunction(() => !document.querySelector('#tool-form').hasAttribute('aria-busy') && document.querySelector('#result .download-link'));
      });
      assert.ok(time < 6000, `The page was busy for ${Math.round(time)} ms`);
      const result = await readResult(page);
      assert.equal(poppler('pdftotext', ['-raw', '-y', '0', '-x', '0', '-W', '612', '-H', '745'], result.files[0].bytes).toString().replace(/\s/g, ''), input);
    },
  },
  ...['invoice-generator', 'odt-studio'].flatMap((tool) => ['logoImage', 'watermarkImage'].map((field) => ({
    tool,
    name: `LK-450 accepts WebP, GIF, BMP and SVG pictures as ${field === 'logoImage' ? 'logo' : 'watermark'}`,
    async run({ open, fixtures }) {
      const session = await open({ plainHttp: true });
      const values = tool === 'odt-studio' ? { files: join(await fixtures(), 'sample.odt'), mode: 'PDF' } : {};
      for (const file of await pictures(fixtures)) {
        const result = await session.runTool(tool, { ...values, [field]: file });
        assert.equal(result.error, undefined, file);
        assert.match(poppler('pdfimages', ['-list'], result.files[0].bytes, []).toString(), /\n +1 +0 image/, file);
      }
      if (field === 'logoImage') {
        const broken = await session.runTool(tool, { ...values, logoImage: { name: 'logo.webp', mimeType: 'image/webp', buffer: Buffer.from('not a picture') } });
        assert.match(broken.error, /The header logo could not be read\. Choose a PNG, JPEG, WebP, GIF, BMP or SVG picture\./);
        return;
      }
      for (const [name, buffer] of [['broken.png', logo.buffer.subarray(0, 60)], ['bad.jpg', Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...Buffer.from('junk')])]]) {
        const result = await session.runTool(tool, { ...values, watermarkImage: { name, mimeType: 'image/' + name.slice(-3), buffer } });
        assert.match(result.error, /The watermark image could not be read\. Choose a PNG, JPEG, WebP, GIF, BMP or SVG picture\./, name);
      }
    },
  }))),
  {
    tool: 'document-suite',
    name: 'LK-450 LK-451 Document Studio takes a WebP logo and keeps the title off it',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('document-suite');
      const webp = Buffer.from(await page.evaluate(async () => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 90 }), context = canvas.getContext('2d');
        context.fillStyle = '#ff00ff'; context.fillRect(0, 0, 300, 90);
        return Array.from(new Uint8Array(await (await new Promise((done) => canvas.toBlob(done, 'image/webp', 1))).arrayBuffer()));
      }));
      const { status, bytes } = await studio(session, { title: 'Invoice for consulting services', logoFile: { name: 'logo.webp', mimeType: 'image/webp', buffer: webp } });
      assert.match(status, /^Generated/);
      const box = painted(bytes, magenta);
      assert.ok(Math.abs(box.right - 564) < 2 && box.share > 0.98, JSON.stringify(box));
    },
  },
  {
    tool: 'invoice-generator',
    name: 'LK-451 keeps the footer off the page number, the watermark on the page and the title off the logo',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('invoice-generator', { docTitle: 'Invoice for consulting services', footerText: company, logoImage: logo });
      const words = wordsOf(result.files[0].bytes), number = words.filter((one) => one.word === '1' && one.top > 700).at(-1);
      const footer = words.filter((one) => one.top > 700 && one !== number);
      assert.equal(squeeze(footer.map((one) => one.word).join(' ')), company);
      for (const one of footer) assert.ok(one.right < number.left && one.bottom < 792, one.word);
      assert.ok(number.right <= 564.5);
      assert.ok(painted(result.files[0].bytes, magenta).share > 0.98);
      for (const watermarkText of ['CONFIDENTIAL DRAFT', 'CONFIDENTIAL DRAFT COPY - DO NOT DISTRIBUTE', 'Черновик']) {
        const marked = await session.runTool('html-to-pdf', { input: '<p>.</p>', watermarkText, watermarkOpacity: 100 });
        const box = painted(marked.files[0].bytes, (red, green, blue, y) => y > 60 && y < 740 && Math.abs(red - 128) < 9 && Math.abs(green - 135) < 9 && Math.abs(blue - 128) < 9);
        assert.ok(box.left > 12 && box.right < 600, `${watermarkText} ${JSON.stringify(box)}`);
        assert.ok(Math.abs((box.left + box.right) / 2 - 306) < 12 && Math.abs((box.top + box.bottom) / 2 - 396) < 12, `${watermarkText} ${JSON.stringify(box)}`);
      }
    },
  },
  {
    tool: 'text-to-pdf',
    name: 'LK-452 wraps the first lines beside the logo',
    async run({ open }) {
      const session = await open();
      const inputs = [['text-to-pdf', sentence.repeat(6)], ['markdown-to-pdf', '# ' + sentence + '\n\n' + sentence], ['text-to-pdf', 'x'.repeat(400)], ['markdown-to-pdf', '|a|b|c|\n|-|-|-|\n|1|2|3|'], ['text-to-pdf', '    code '.repeat(30)]];
      for (const [tool, input] of inputs) {
        const result = await session.runTool(tool, { input, logoImage: logo });
        const box = painted(result.files[0].bytes, magenta);
        assert.ok(box.share > 0.98 && box.right - box.left > 175, `${tool}: ${JSON.stringify(box)}`);
        assert.equal(textOf(result).replace(/\s/g, '').replace(/1$/, ''), input.replace(/[\s#|-]/g, ''));
      }
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'LK-453 keeps small pictures small and follows their width and height',
    async run({ open }) {
      const session = await open();
      const size = async (attributes, width, height) => {
        const result = await session.runTool('html-to-pdf', { input: `<p>Icon <img src="${picture(width, height)}" ${attributes}> text</p>` });
        assert.equal(linesOf(result)[0], 'Icon text');
        const box = painted(result.files[0].bytes, magenta, 4);
        return [box.right - box.left, box.bottom - box.top].map(Math.round);
      };
      assert.deepEqual(await size('', 24, 24), [18, 18]);
      assert.deepEqual(await size('width="48"', 24, 12), [36, 18]);
      assert.deepEqual(await size('style="width:96px;height:32px"', 24, 24), [72, 24]);
      assert.deepEqual(await size('', 2000, 1000), [516, 258]);
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'LK-450 LK-453 prints embedded WebP and SVG pictures and leaves out unreadable ones with a note',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#f0f"/></svg>').toString('base64');
      const result = await session.runTool('html-to-pdf', { input: `<p>Before</p><img src="${svg}"><img src="data:image/x-emf;base64,AAAA"><img src="data:image/png;base64,iVBORw0KGgo="><p>After</p>` });
      const box = painted(result.files[0].bytes, magenta, 4);
      assert.deepEqual([box.right - box.left, box.bottom - box.top].map(Math.round), [30, 15]);
      assert.deepEqual(linesOf(result).slice(0, 2), ['Before', 'After']);
      assert.match(result.content, /2 pictures are left out, because this browser cannot read them\./);
    },
  },
  {
    tool: 'invoice-generator',
    name: 'LK-450 turns a photo with a rotation tag upright',
    async run({ open }) {
      const session = await open(), page = await session.openTool('invoice-generator');
      const plain = Buffer.from(await page.evaluate(async () => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 300, height: 100 }), context = canvas.getContext('2d');
        context.fillStyle = '#f0f'; context.fillRect(0, 0, 300, 100);
        return Array.from(new Uint8Array(await (await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 1))).arrayBuffer()));
      }));
      const tag = Buffer.from([0xff, 0xe1, 0, 34, ...Buffer.from('Exif\0\0II*\0'), 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0]);
      const buffer = Buffer.concat([plain.subarray(0, 2), tag, plain.subarray(2)]);
      const result = await session.runTool('invoice-generator', { logoImage: { name: 'photo.jpg', mimeType: 'image/jpeg', buffer } });
      const box = painted(result.files[0].bytes, magenta, 2);
      assert.ok(Math.abs(box.right - box.left - 18) < 1.1 && Math.abs(box.bottom - box.top - 54) < 1.1, JSON.stringify(box));
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'LK-456 keeps a sentence with bold text and links in one paragraph',
    async run({ open }) {
      const session = await open();
      const input = '<div>Please <a href="#">click here</a> to <em>continue</em>\n now.<div>Next <b>block</b></div>Tail <code>x</code></div><blockquote><p>One</p><p>Two</p></blockquote>';
      assert.deepEqual(linesOf(await session.runTool('html-to-pdf', { input })).slice(0, 5).map(squeeze), ['Please click here to continue now.', 'Next block', 'Tail x', 'One', 'Two']);
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'LK-456 keeps buttons, fields, drawings and other boxes apart',
    async run({ open }) {
      const session = await open();
      for (const [input, expected] of [
        ['<svg viewBox="0 0 100 20"><style>text { fill: red }</style><text x="0">Jan</text><text x="30">Feb <tspan>28</tspan></text><text><tspan x="60">Mar</tspan><tspan x="60" dy="9">31</tspan></text></svg>', ['Jan', 'Feb 28', 'Mar', '31']],
        ['<div><button>Save</button><button>Cancel</button></div><p>Press <button>Save</button>, (<button>x</button>) or <button>Quit</button>.</p>', ['Save Cancel', 'Press Save, (x) or Quit.']],
        ['<textarea>line one\nline two</textarea><textarea>second</textarea>', ['line one', 'line two', 'second']],
        ['<video>fallback</video><main>Enable</main>', ['fallback', 'Enable']],
        // Pages show this only without JavaScript.
        ['<p>before</p><noscript>Enable</noscript><p>after</p>', ['before', 'after']],
        ['<label>Name</label><input><label>City</label><select><option>Oslo</option><option>Bern</option></select>', ['Name City', 'Oslo', 'Bern']],
        ['<span style="display:block">One</span><span style="display:block">Two</span><div style="display:flex"><span>Total</span><span>$5</span></div>', ['One', 'Two', 'Total $5']],
        ['<div>H<sub>2</sub>O, <b>bo</b>ld and <a href="#">link</a>s</div>', ['H2O, bold and links']],
        [`<div>Before<img style="display:block" src="${picture(9, 9)}">after</div>`, ['Before', 'after']],
        ['<ul><li><button>Go</button></li><li><textarea>note</textarea></li></ul>', ['• Go', '•', 'note']],
        ['<nav><a href="#a">Home</a><a href="#b">Prices</a></nav><div><a href="#a">Local</a><a href="#b">Kit</a></div>', ['Home Prices', 'Local Kit']],
        ['<p><span style="display:inline-block;width:200px">Name</span><span style="display:inline-block">Ann</span></p><p style="display:flex;justify-content:space-between"><span>Total</span><span>$5</span></p>', ['Name Ann', 'Total $5']],
      ]) assert.deepEqual(linesOf(await session.runTool('html-to-pdf', { input })).slice(0, -1).map(squeeze), expected, input);
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'LK-456 keeps words whole that are made of links, inline boxes or other elements without a gap',
    async run({ open }) {
      const session = await open();
      const letters = (start, end) => [...'Welcome'].map((letter) => start + letter + end).join('');
      const words = async (tool, values) => wordsOf((await session.runTool(tool, values)).files[0].bytes).map((one) => one.word).slice(0, -1);
      for (const [input, expected] of [
        ['<div>H<a href="#">2</a><a href="#">O</a></div><p>H<a href="#">2</a><a href="#">O</a></p>', ['H2O', 'H2O']],
        ['<div>Super<span style="display:inline-block">cali</span>fragilistic</div><p>Pay<label>ment</label></p>', ['Supercalifragilistic', 'Payment']],
        [`<h1>${letters('<span style="display:inline-block">', '</span>')}</h1><h2><split-text>${letters('<x-letter>', '</x-letter>')}</split-text></h2><h3 style="display:flex">${letters('<span>', '</span>')}</h3><div>.<b>.</b></div>`, ['Welcome', 'Welcome', 'Welcome', '..']],
        ['<ul><li><a href="#a">Local</a><a href="#b">Kit</a></li></ul><table><tr><td><a href="#a">Local</a><a href="#b">Kit</a></td></tr></table><div>.<b>.</b></div>', ['•', 'LocalKit', 'LocalKit', '..']],
      ]) assert.deepEqual(await words('html-to-pdf', { input }), expected, input);
      const links = '[Local](https://a.test/)[Kit](https://b.test/) and [un](x)[*do*](x)';
      assert.deepEqual(await words('markdown-to-pdf', { input: `${links}\n\n1. ${links}` }), ['LocalKit', 'and', 'undo', '1.', 'LocalKit', 'and', 'undo']);
      const link = (address, value) => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "${address}" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${value}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
      const row = `<w:p>${link('https://a.test/', 'Local')}${link('https://b.test/', 'Kit')}</w:p>`;
      // A tab before the last paragraph makes version 1.1.0 fail here too.
      assert.deepEqual(await words('docx-to-pdf', { files: await wordFile('links.docx', row + typed('a\tb')) }), ['LocalKit', 'a', 'b']);
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'LK-450 leaves out a picture that was cut off instead of stopping the page',
    async run({ open }) {
      const session = await open();
      const whole = await session.page.evaluate(() => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 200, height: 200 }), context = canvas.getContext('2d');
        for (let i = 0; i < 40000; i++) { context.fillStyle = `hsl(${i * 7919 % 360} 90% ${i * 31 % 100}%)`; context.fillRect(i % 200, i / 200 | 0, 1, 1); }
        return canvas.toDataURL('image/png').split(',')[1];
      });
      const bytes = Buffer.from(whole, 'base64'), cut = bytes.subarray(0, bytes.length >> 1).toString('base64');
      const result = await session.runTool('html-to-pdf', { input: `<p>Before</p><img src="data:image/png;base64,${cut}"><p>After</p>` });
      assert.deepEqual(linesOf(result).slice(0, 2), ['Before', 'After']);
      assert.match(result.content, /1 picture is left out, because this browser cannot read it\./);
    },
  },
  {
    tool: 'invoice-generator',
    name: 'LK-450 refuses a PNG logo of which the browser draws nothing, and leaves such a picture out of a document',
    async run({ open }) {
      const session = await open();
      // The header of the packed pixels is damaged, once the first and once the third byte.
      for (const at of [0, 2]) {
        const buffer = Buffer.from(logo.buffer);
        buffer[buffer.indexOf('IDAT') + 4 + at] ^= 255;
        for (const [field, name] of [['logoImage', 'header logo'], ['watermarkImage', 'watermark image']]) {
          const result = await session.runTool('invoice-generator', { [field]: { ...logo, buffer } });
          assert.match(result.error || '', new RegExp(`The ${name} could not be read\\. Choose a PNG`), `byte ${at}`);
        }
        const document = await session.runTool('html-to-pdf', { input: `<p>Before</p><img src="data:image/png;base64,${buffer.toString('base64')}"><p>After</p>` });
        assert.match(document.content, /1 picture is left out, because this browser cannot read it\./);
      }
      const spacer = await session.runTool('html-to-pdf', { input: '<p>Before</p><img src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"><p>After</p>' });
      assert.deepEqual(linesOf(spacer).slice(0, 2), ['Before', 'After']);
      assert.doesNotMatch(spacer.content, /left out/);
    },
  },
  {
    tool: 'pptx-to-pdf',
    name: 'LK-457 LK-861 keeps line breaks in titles and the slide order of the presentation',
    async run({ open }) {
      const session = await open();
      const shown = textOf(await session.runTool('pptx-to-pdf', { files: await slides() }));
      assert.deepEqual(shown.match(/file \w+/g), ['file three', 'file one', 'file two']);
      assert.match(shown, /Budget\n+Overview/);
      const unlisted = textOf(await session.runTool('pptx-to-pdf', { files: await slides(false) }));
      assert.deepEqual(unlisted.match(/file \w+/g), ['file one', 'file two', 'file three']);
    },
  },
  {
    tool: 'pptx-to-pdf',
    name: 'names the slides whose text is damaged in the file',
    async run({ open }) {
      const session = await open(), whole = slide('Whole', 'all of it'), broken = slide('Broken', 'a part').replace('a part', 'a part &');
      const convert = async (...texts) => session.runTool('pptx-to-pdf', { files: await zip('deck.pptx', Object.fromEntries(texts.map((text, i) => [`ppt/slides/slide${i + 1}.xml`, text]))) });
      assert.match((await convert(whole, broken)).content, / Slide 2 is damaged in the file, so a part of the text is missing\./);
      assert.match((await convert(broken, whole, broken)).content, / Slides 1, 3 are damaged in the file, so a part of the text is missing\./);
      assert.doesNotMatch((await convert(whole, whole)).content, /damaged/);
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'a link leads to a name behind the last paragraph, and one without a target looks like other text',
    async run({ open }) {
      const session = await open(), { PDFDocument } = await import('pdf-lib');
      const input = '<p>Go to the <a href="#end">end</a></p><p>Go <a href="#nowhere">nowhere</a></p><p>Text</p><a id="end"></a>';
      const { files: [{ bytes }], error, content } = await session.runTool('html-to-pdf', { input });
      assert.equal(error, undefined);
      assert.match(content, / 1 link leads to a place that was not found in the document and is ordinary text in the PDF\./);
      const [page] = (await PDFDocument.load(bytes)).getPages();
      assert.equal(page.node.Annots()?.size(), 1, 'the number of links');
      const words = wordsOf(bytes), isBlue = ({ top, bottom }) => painted(bytes, (red, green, blue, y) => y >= top && y <= bottom && blue > red + 40, 4).count > 0;
      assert.deepEqual(['end', 'nowhere'].map((name) => isBlue(words.find(({ word }) => word === name))), [true, false]);
      // #top is the beginning of the page. In Markdown the headings are the places.
      const linked = async (tool, text) => {
        const { files: [file], content: said } = await session.runTool(tool, { input: text });
        return [(await PDFDocument.load(file.bytes)).getPages().map((sheet) => sheet.node.Annots()?.size() || 0), /(\d+) links? leads? to/.exec(said)?.[1] || ''];
      };
      assert.deepEqual(await linked('html-to-pdf', '<p>Text</p><table><tr><td><a href="#Top">Back to top</a></td></tr></table>'), [[1], '']);
      assert.deepEqual(await linked('markdown-to-pdf', '# One two\n\n[one](#one-two) [two](#two) [three](#three) [top](#top)'), [[2], '2']);
    },
  },
  {
    tool: 'html-to-pdf',
    name: 'the text for browsers without scripts is left out, also from the head of a page',
    async run({ open }) {
      const session = await open(), note = 'Please turn on JavaScript.';
      const convert = async (input) => { const { files: [{ bytes }], content } = await session.runTool('html-to-pdf', { input }); return [poppler('pdftotext', [], bytes).toString().replace(/\s+1\s*$/, ''), /(\d+) parts? that the page hides/.exec(content)?.[1] || '']; };
      const page = (head, body = '<p>Text</p>') => `<!doctype html><html><head><title>Shop</title>${head}</head><body>${body}</body></html>`;
      assert.deepEqual(await convert(page(`<noscript>${note}</noscript>`)), ['Text', '1']);
      assert.deepEqual(await convert(page('', `<noscript>${note}</noscript><p>Text</p>`)), ['Text', '1']);
      assert.deepEqual(await convert(`<noscript><p>${note}</p></noscript><p>Text</p>`), ['Text', '1']);
      // Pictures of a counter, which nobody sees, are no part of the page, and words about the element stay.
      assert.deepEqual(await convert(page('<noscript><img src="https://example.com/a.gif" style="display:none"></noscript><script>const text = "<noscript>";</script>', '<p>&lt;noscript&gt; is an element.</p>')), ['<noscript> is an element.', '']);
    },
  },
  {
    tool: 'invoice-generator',
    name: 'LK-831 prints no watermark at opacity 0 and the default when none is given',
    async run({ open, fixtures }) {
      const session = await open();
      const rtf = join(await fixtures(), 'sample.rtf');
      for (const [tool, values] of [['html-to-pdf', { input: '<p>.</p>' }], ['rtf-converter', { files: rtf, mode: 'PDF' }]]) {
        const count = async (extra) => painted((await session.runTool(tool, { ...values, ...extra })).files[0].bytes, (red, green, blue) => red < 253 && red > 226 && Math.abs(red - blue) < 3).count;
        const none = await count({}), zero = await count({ watermarkText: 'DRAFT', watermarkOpacity: 0 });
        assert.ok(Math.abs(zero - none) < 30, `${tool}: ${zero} grey pixels at opacity 0, ${none} without a watermark`);
        assert.ok(await count({ watermarkText: 'DRAFT', watermarkOpacity: '' }) > none + 1000, `${tool}: default`);
        assert.ok(await count({ watermarkText: 'DRAFT', watermarkOpacity: 5 }) > none + 1000, `${tool}: 5%`);
      }
      const { bytes } = await studio(session, { watermark: 'DRAFT', opacity: '0' });
      assert.doesNotMatch(poppler('pdftotext', ['-raw'], bytes).toString().replace(/\s/g, ''), /DRAFT/);
    },
  },
  {
    tool: 'mnemonic-backup-sheet',
    name: 'LK-926 prints a title, footer and watermark in any script, and Spanish words',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('mnemonic-backup-sheet', { title: 'Резервная копия 🔑', footerText: 'Хранить в сейфе', watermarkText: 'Мой кошелёк' });
      const shown = squeeze(textOf(result, '-raw'));
      assert.match(shown, /Резервная копия 🔑/);
      assert.match(shown, /Хранить в сейфе/);
      assert.match(shown.replace(/\s/g, ''), /Мойкошелёк/);
      assert.match(result.content, /Characters that the bundled fonts do not have are in the file as pictures\./);
      const spanish = await session.runTool('mnemonic-backup-sheet', { input: 'ábaco '.repeat(11) + 'abierto' });
      assert.match(textOf(spanish), /11\. +ábaco +12\. +abierto/);
    },
  },
];
