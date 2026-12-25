// The contents of a word processor file as a list of blocks, and what the ODT and RTF tools make of it.
//
//   { text, heading, marker, level, indent }   a paragraph. heading is 1 to 9, marker the number or bullet of a list item,
//                                              level its depth from 0, indent the distance from the left edge in points
//   { rows: [[{ text, span }]] }               a table. span is the number of columns a cell covers
//
// Both can have `ids`, the names that links inside the document use for them. Only blocksForPDF() keeps the formatting of
// texts that textStyles() of text-styles.js has marked. No page access.
import { withoutMarks } from './text-styles.js';
import { countWords } from './words.js';

const isText = block => !block.rows;
const oneLine = text => text.split('\n').map(line => line.trim()).filter(Boolean).join(' ');
// Without the first condition, a long run of spaces takes time that grows with the square of its length.
export const trimmed = text => text.replace(/(?<![^\S\n])[^\S\n]+(?=\n|$)/g, '');
// The rows of a table as text, one per line, with tabs between the cells.
export const tableText = rows => rows.map(cells => cells.map(({ text }) => oneLine(text).replace(/\t/g, ' ')).join('\t').trimEnd()).filter(Boolean).join('\n');
// What a table cell shows of the blocks inside it.
export const cellText = blocks => blocks.map(block => (isText(block) ? [block.marker, block.text].filter(Boolean).join(' ') : tableText(block.rows))).join('\n').trim();

// Paragraphs are separated by an empty line. The items of a list and the rows of a table follow each other directly.
export function blocksText(blocks) {
  let out = '', before = null;
  // The room that the marker of each level takes. A level without one, as in a list that is indented as a whole, counts 3.
  let hanging = [];
  for (const block of blocks) {
    const listed = isText(block) && block.level !== undefined;
    let text;
    if (!isText(block)) text = tableText(block.rows);
    else if (!listed) text = trimmed([block.marker, block.text].filter(Boolean).join(' '));
    else {
      if (before?.level === undefined) hanging = [];
      if (block.marker) hanging[block.level] = block.marker.length + 1;
      const pad = ' '.repeat(Array.from({ length: block.level }, (_, i) => hanging[i] || 3).reduce((sum, wide) => sum + wide, 0));
      const rest = pad + ' '.repeat(hanging[block.level] || 0);
      text = (block.marker ? pad + block.marker + ' ' : rest) + trimmed(block.text).replace(/\n/g, '\n' + rest);
    }
    if (!text.trim()) continue;
    if (before) out += listed && before.level !== undefined ? '\n' : '\n\n';
    out += text;
    before = block;
  }
  return withoutMarks(out).replace(/^\n+/, '') + '\n';
}
// The words themselves, without list numbers, for counting.
export const blocksWords = blocks => countWords(withoutMarks(blocks.map(block => (isText(block) ? block.text : block.rows.flat().map(({ text }) => text).join(' '))).join(' ')));

// How far the items of every list are indented so that the longest marker fits, in points.
function listIndents(blocks) {
  const indents = new Map();
  for (let i = 0; i < blocks.length; i++) {
    let end = i;
    const rooms = [];
    for (; blocks[end]?.level !== undefined; end++) {
      const { level, marker = '' } = blocks[end];
      rooms[level] = Math.max(rooms[level] || 18, marker.length * 6.5 + 8);
    }
    for (; i < end; i++) indents.set(blocks[i], Array.from(rooms.slice(0, blocks[i].level + 1), room => room || 18).reduce((sum, room) => sum + room, 0));
  }
  return indents;
}
const headingSize = level => Math.max(12, 20 - level * 2);
// Blocks for documentPDF() of src/tools/business.js.
export function blocksForPDF(blocks) {
  const indents = listIndents(blocks);
  return blocks.map(block => {
    const ids = block.ids ? { ids: block.ids } : {};
    if (!isText(block)) return { type: 'table', headers: block.rows[0], rows: block.rows.slice(1), ...ids };
    if (block.heading) return { type: 'heading', ...ids, size: headingSize(block.heading), text: [block.marker, block.text.trim()].filter(Boolean).join(' ') };
    const indent = Math.max(indents.get(block) || 0, block.indent || 0), text = trimmed(block.text);
    return { text, ...(text.includes('\t') ? { tabs: true } : {}), ...(indent ? { indent } : {}), ...(block.marker ? { marker: block.marker } : {}), ...ids };
  });
}

const escaped = text => withoutMarks(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
// A simple page for the preview.
export function blocksMarkup(blocks) {
  const indents = listIndents(blocks);
  return blocks.map(block => {
    if (!isText(block)) {
      return `<table><tbody>${block.rows.map(cells => `<tr>${cells.map(({ text, span = 1 }) => `<td${span > 1 ? ` colspan="${span}"` : ''}>${escaped(text).replaceAll('\n', '<br>')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    }
    const text = escaped([block.marker, trimmed(block.text)].filter(Boolean).join(' '));
    if (block.heading) { const tag = 'h' + Math.min(6, block.heading + 1); return `<${tag}>${text.trim()}</${tag}>`; }
    const indent = Math.max(indents.get(block) || 0, block.indent || 0);
    return `<p style="white-space:pre-wrap${indent ? `;padding-left:${Math.round(Math.min(indent, 240))}pt` : ''}">${text}</p>`;
  }).join('\n');
}

// A sentence about the parts of a file that are not shown, or ''. counts: { pictures, comments, deleted, hidden }
export function leftOutNote({ pictures = 0, comments = 0, deleted = 0, hidden = 0 }) {
  const parts = [
    pictures && (pictures === 1 ? '1 picture or drawing' : pictures + ' pictures or drawings'), comments && (comments === 1 ? '1 comment' : comments + ' comments'),
    deleted && 'text that was deleted while changes were recorded', hidden && 'hidden text',
  ].filter(Boolean);
  return parts.length ? `Left out: ${parts.join(', ')}.` : '';
}

// ---- Symbol fonts ----

// Characters of the fonts Symbol and Wingdings by their code. Only Symbol is complete.
const symbols = [
  ' !∀#∃%&∋()∗+,−./0123456789:;<=>?', '≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_', '‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼',
  '', '€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…⏐⎯↵', 'ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓', '◊〈®©™∑⎛⎜⎝⎡⎢⎣⎧⎨⎩⎪ 〉∫⌠⎮⌡⎞⎟⎠⎤⎥⎦⎫⎬⎭',
];
const wingdings = new Map(Object.entries({
  0x22: '✂✁', 0x28: '☎✆✉', 0x36: '⌛⌨', 0x3e: '✇✍', 0x41: '✌', 0x45: '☜☞☝☟', 0x4a: '☺', 0x4c: '☹', 0x4e: '☠', 0x51: '✈☼', 0x54: '❄', 0x56: '✞', 0x58: '✠✡☪☯', 0x5e: '♈♉♊♋♌♍♎♏♐♑♒♓',
  0x6c: '●❍■□', 0x71: '❑❒⬧⧫◆❖⬥⌧', 0x7a: '⌘❀✿❝❞', 0x80: '⓪①②③④⑤⑥⑦⑧⑨⑩⓿❶❷❸❹❺❻❼❽❾❿', 0x9e: '·•', 0xa1: '○', 0xa4: '◉', 0xa7: '▪◻', 0xab: '★✶', 0xd8: '➢', 0xdf: '←→↑↓', 0xe8: '➔', 0xef: '⇦⇨⇧⇩⬄',
  0xfb: '✗✓☒☑',
}).flatMap(([code, chars]) => Array.from(chars, (char, i) => [Number(code) + i, char])));
// The font a symbol code belongs to, by the name of the font: 'symbol', 'wingdings', 'other' for more fonts of that kind, or ''.
export const symbolFont = name => (/^\W*symbol\b/i.test(name) ? 'symbol' : /^\W*wingdings\W*$/i.test(name) ? 'wingdings' : /wingdings|webdings|zapf ?dingbats|marlett/i.test(name) ? 'other' : '');
// The character with this code (0 to 255) in a symbol font, or '' if it has no counterpart.
export function symbolChar(font, code) {
  if (font === 'wingdings') return code === 32 ? ' ' : wingdings.get(code) || '';
  // Code 240 stands for the sign of a computer maker, which has no character.
  return font === 'symbol' && code !== 240 ? symbols[(code >> 5) - 1]?.[code & 31] || '' : '';
}
// A bullet that the usual fonts can show. Without the name of its font it is most likely one of Wingdings.
export function bulletChar(char, font = '') {
  const code = char ? char.codePointAt(0) : 0;
  if (code < 0xe000 || code > 0xf8ff) return char;
  const kind = symbolFont(font) || (code === 0xf0b7 ? 'symbol' : 'wingdings');
  return (code >= 0xf000 && code < 0xf100 && symbolChar(kind, code - 0xf000)) || '•';
}
