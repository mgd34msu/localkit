import { text, field, number, choice, toggle, files, tool, lines, utf8, download, basename, localDate, uncertainField } from './schema.js';
import { withFileText } from '../shared/decode.js';
import { frontmatterNote, splitFrontmatter } from '../shared/frontmatter.js';
import { longWork } from '../shared/long-work.js';
import { checkMarkup } from '../shared/markup-depth.js';
import { characters, countCharacters, words, countWords, READING_RATE, readingMinutes, isKeyword, sentences, capitalize, titleCase, sentenceCase, stripAccents, nameParts, slug } from '../shared/words.js';
import { once } from '../shared/once.js';

// These parts load with the first run that uses them, because every page loads this file.
let compareTexts;
const needCompare = async () => { ({ compareTexts } = await import('../shared/compare.js')); };
let exportMarkdown, exportMarkdownParts, htmlToMarkdown, markdownHeadings, markdownTable, readPage, readableText, sanitize, showMarkdown, tableGrid;
const needRender = async () => { ({ exportMarkdown, exportMarkdownParts, htmlToMarkdown, markdownHeadings, markdownTable, readPage, readableText, sanitize, showMarkdown, tableGrid } = await import('../shared/render.js')); };
let xmlText;
const needDocx = async () => { ({ xmlText } = await import('../shared/docx.js')); };
let beginning, breather, pdfText;
const needPdfText = async () => { ({ beginning, breather, pdfText } = await import('../shared/pdf-text.js')); };
let findHashtags;
const needSocialText = async () => { ({ findHashtags } = await import('../shared/social-text.js')); };
let findHexColors;
const needColors = async () => { ({ findHexColors } = await import('../shared/hex-colors.js')); };
let findEmails, findLinks, findNumbers, findIPs, findMACs, findDates, findPhones, hidePersonal;
const needExtract = async () => { ({ findEmails, findLinks, findNumbers, findIPs, findMACs, findDates, findPhones, hidePersonal } = await import('../shared/extract.js')); };

export const tools = {};
const input = text();
const styles = {
  'camel-case': input => nameParts(input).map((word, i) => i ? capitalize(word.toLowerCase()) : word.toLowerCase()).join(''),
  'pascal-case': input => nameParts(input).map(word => capitalize(word.toLowerCase())).join(''),
  'snake-case': input => nameParts(input).join('_').toLowerCase(),
  'kebab-case': input => nameParts(input).join('-').toLowerCase(),
  'constant-case': input => nameParts(input).join('_').toUpperCase(),
  'dot-case': input => nameParts(input).join('.').toLowerCase(),
  'path-case': input => nameParts(input).join('/').toLowerCase(),
  lowercase: input => input.toLocaleLowerCase(),
  uppercase: input => input.toLocaleUpperCase(),
  'title-case': titleCase,
  'sentence-case': sentenceCase,
  'slug-generator': input => slug(input),
};
for (const [id, about] of Object.entries({
  'camel-case': 'Convert text to camelCase, as in userName.',
  'pascal-case': 'Convert text to PascalCase, as in UserName.',
  'snake-case': 'Convert text to snake_case, as in user_name.',
  'kebab-case': 'Convert text to kebab-case, as in user-name.',
  'constant-case': 'Convert text to CONSTANT_CASE, as in USER_NAME.',
  'dot-case': 'Convert text to dot.case, as in user.name.',
  'path-case': 'Convert text to path/case, as in user/name.',
  'lowercase': 'Convert all letters to small letters.',
  'uppercase': 'Convert all letters to capital letters.',
  'title-case': 'Capitalize the words of a title or headline.',
  'sentence-case': 'Capitalize only the first letter of each sentence.',
  'slug-generator': 'Turn text into a slug for a web address.',
})) {
  tools[id] = tool(about, [input], ({ input }) => styles[id](input), { live: true });
}
tools['case-converter'] = tool('Change text to upper, lower, title or sentence case, or to camelCase, snake_case, kebab-case and more.', [input, choice('style', 'Case', Object.keys(styles))], ({ input, style }) => styles[style](input), { live: true });

// The line break at the end of a text ends its last line. It does not begin one more, empty line.
function textLines(value) {
  const list = lines(value), ended = list.length > 1 && !list.at(-1);
  if (ended) list.pop();
  return { list, end: ended ? '\n' : '' };
}
const byLine = work => value => { const { list, end } = textLines(value); return work(list).join('\n') + end; };
const countLines = value => value ? textLines(value).list.length : 0;

const measures = {
  Words: countWords, Characters: countCharacters, 'Without spaces': value => countCharacters(value.replace(/\s/g, '')),
  Sentences: value => sentences(value).length,
  Paragraphs: value => value.trim().split(/\n\s*\n/).filter(Boolean).length,
  Lines: countLines, Bytes: value => utf8(value).length,
  'Reading time': value => `${readingMinutes(countWords(value))} min`, 'Speaking time': value => `${Math.ceil(countWords(value) / 135)} min`,
};
for (const [id, [about, keys]] of Object.entries({
  'word-counter': ['Count words, characters and sentences, and estimate the reading time.', ['Words', 'Characters', 'Sentences', 'Reading time']],
  'character-counter': ['Count characters with and without spaces, and bytes.', ['Characters', 'Without spaces', 'Bytes']],
  'reading-time': [`Estimate how long a text takes to read (${READING_RATE} words a minute) and to say aloud (135 words a minute).`, ['Words', 'Reading time', 'Speaking time']],
  'sentence-counter': ['Count sentences and words.', ['Sentences', 'Words']],
  'paragraph-counter': ['Count paragraphs, sentences and words.', ['Paragraphs', 'Sentences', 'Words']],
  'line-counter': ['Count lines and words.', ['Lines', 'Words']],
  'text-analyzer': ['Count words, characters, sentences, paragraphs, lines and bytes, and estimate reading and speaking time.', Object.keys(measures)],
})) {
  tools[id] = tool(about, [input], ({ input }) => ({ stats: Object.fromEntries(keys.map(key => [key, measures[key](input)])) }), { live: true });
}

// An address with written signs, as in j\u00fcrgen@example.com, has its readable form in `address`.
const values = found => found.map(item => item.address ?? item.text);
const unique = found => [...new Set(values(found))].join('\n');
const transforms = {
  'remove-duplicate-lines': ['Keep one copy of each line.', byLine(list => [...new Set(list)])],
  'reverse-lines': ['Reverse the order of lines.', byLine(list => list.reverse())],
  'remove-empty-lines': ['Remove blank and whitespace-only lines.', value => lines(value).filter(line => line.trim()).join('\n')],
  'trim-whitespace': ['Remove spaces and tabs from the start and end of each line.', value => lines(value).map(line => line.trim()).join('\n')],
  'remove-extra-spaces': ['Turn double and multiple spaces or tabs into a single space.', value => value.replace(/[\t ]+/g, ' ')],
  'strip-html-tags': ['Remove HTML tags and keep the readable plain text.', async value => { await needRender(); return readableText(value); }],
  'line-numbers': ['Add line numbers in front of every line.', byLine(list => list.map((line, i) => `${i + 1}  ${line}`))],
  'whitespace-visualizer': ['Reveal spaces, tabs, and line endings.', value => value.replaceAll(' ', '·').replaceAll('\t', '⇥').replaceAll('\r', '␍').replaceAll('\n', '↵\n')],
  'smart-quotes': ['Replace curly quotation marks and apostrophes with straight ones.', value => value.replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"')],
  'shuffle-lines': ['Randomize the order of lines.', byLine(result => {
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  })],
  'extract-urls': ['Collect web links from text.', async value => { await needExtract(); return unique(findLinks(value)); }, 'Links'],
  'extract-emails': ['Collect email addresses from text.', async value => { await needExtract(); return unique(findEmails(value)); }, 'Email addresses'],
  'extract-hashtags': ['Collect hashtags from text.', async value => { await needSocialText(); return unique(findHashtags(value.normalize('NFC'))); }, 'Hashtags'],
  'extract-mentions': ['Collect usernames marked with @.', value => [...new Set(value.normalize('NFC').match(/(?<![^\s([{"'“‘«,;:])@[\p{L}\p{N}_][\p{L}\p{N}\p{M}_]*(?:\.[\p{L}\p{N}\p{M}_]+)*/gu) || [])].join('\n'), 'Mentions'],
  'extract-numbers': ['Collect signed numbers and decimals.', async value => { await needExtract(); return values(findNumbers(value)).join('\n'); }, 'Numbers'],
  'extract-phone-numbers': ['Collect phone numbers from text.', async value => { await needExtract(); return values(findPhones(value)).join('\n'); }, 'Phone numbers'],
  'markdown-link-extractor': ['Collect link text and destinations from Markdown.', async (value, context) => {
    const [, body] = await splitFrontmatter(value, context);
    return withSettingsNote(value, (await longWork('markdownLinks', [body], context)).map(({ label, url }) => `${label}\t${url}`).join('\n') || nothingFound('Links'), context);
  }, 'Links'],
};
// What a tool that looks for something shows when there is none of it. `plural` names it, as in "Email addresses". The
// sentence is a note, because the text goes on to the next step of a recipe.
const nothingFound = plural => ({ stats: { [plural + ' found']: 0 }, text: '', note: `No ${/^[A-Z]{2}/.test(plural) ? plural : plural.toLowerCase()} were found.` });
for (const [id, [description, run, plural]] of Object.entries(transforms)) {
  tools[id] = tool(description, [input], plural ? async ({ input }, context) => await run(input, context) || nothingFound(plural) : ({ input }) => run(input), { live: id !== 'shuffle-lines' });
}
// The number a line starts with, or nothing. Accepts thousands separators and a currency sign.
function leadingNumber(line) {
  const match = line.match(/^\s*([+\-−]?)\s*[$€£¥]?((?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.\d+)?(?:e[+-]?\d+)?)\s*/i);
  const value = Number(match[2].replaceAll(',', ''));
  if (!/\d/.test(match[2]) || Number.isNaN(value)) return null;
  return { value: match[1] && match[1] !== '+' ? -value : value, whole: match.index + match[0].length === line.length, raw: match[2], sign: match[1] };
}
// True when every line is a plain number. A list such as 1.9, 1.10 looks like version numbers and stays in natural order.
function onlyNumbers(list) {
  const numbers = list.filter(line => line.trim()).map(leadingNumber);
  if (!numbers.length || !numbers.every(item => item?.whole)) return false;
  const decimals = numbers.map(item => item.raw.split('.')[1] ?? '');
  return numbers.some(item => item.sign) || new Set(decimals.map(value => value.length)).size < 2 || !decimals.some(value => value.endsWith('0'));
}
tools['sort-lines'] = tool('Sort lines alphabetically, numerically or by length.', [input, choice('sort', 'Sort by', ['Natural', 'Alphabetical', 'Numeric', 'Length']), toggle('reverse', 'Descending')], ({ input, sort, reverse }) => {
  const { list, end } = textLines(input), direction = reverse ? -1 : 1;
  const collator = new Intl.Collator(undefined, { numeric: sort !== 'Alphabetical' });
  if (sort === 'Numeric' || sort === 'Natural' && onlyNumbers(list)) {
    // Lines without a number follow in natural order.
    const keyed = list.map(line => ({ line, value: leadingNumber(line)?.value }));
    return [...keyed.filter(item => item.value !== undefined).sort((a, b) => (a.value - b.value || collator.compare(a.line, b.line)) * direction),
      ...keyed.filter(item => item.value === undefined).sort((a, b) => collator.compare(a.line, b.line) * direction)].map(item => item.line).join('\n') + end;
  }
  const result = list.sort((a, b) => sort === 'Length' ? a.length - b.length : collator.compare(a, b));
  return (reverse ? result.reverse() : result).join('\n') + end;
}, { live: true });
tools['text-cleaner'] = tool('Trim, deduplicate, remove blanks and sort lines.', [input, toggle('trim', 'Trim lines', true), toggle('blank', 'Remove blank lines', true), toggle('unique', 'Remove duplicates'), toggle('sort', 'Sort lines')], ({ input, trim, blank, unique, sort }) => {
  let { list: result, end } = textLines(input);
  if (trim) result = result.map(line => line.trim());
  if (blank) result = result.filter(line => line.trim());
  if (unique) result = [...new Set(result)];
  if (sort) result.sort((a, b) => a.localeCompare(b));
  return result.join('\n') + (blank ? '' : end);
}, { live: true });
tools['find-replace'] = tool('Find literal text and replace every occurrence.', [input, field('find', 'Find'), field('replace', 'Replace with')], ({ input, find, replace }) => find ? input.replaceAll(find, () => replace) : input, { live: true });
tools['duplicate-word-finder'] = tool('List the words that occur more than once, with how often each is used.', [input], ({ input }) => repetitions(words(input.toLocaleLowerCase()), 1), { live: true });
tools['repeated-phrase-finder'] = tool('Find repeated phrases of a chosen length.', [input, number('length', 'Words per phrase', 3, { min: 2, max: 10 })], ({ input, length }) => repetitions(words(input.toLocaleLowerCase()), length));
function repetitions(parts, length) {
  const counts = new Map();
  for (let i = 0; i <= parts.length - length; i++) {
    const key = parts.slice(i, i + length).join(' ');
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  return { table: { headers: ['Text', 'Occurrences'], rows: [...counts].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]) } };
}

const lorem = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Integer bibendum justo vel magna vehicula, quis blandit nunc fermentum. Vivamus laoreet dui sit amet velit feugiat, vitae interdum eros malesuada. Suspendisse potenti. Mauris sollicitudin nisi sed nisl tincidunt, in placerat orci dictum.';
tools['lorem-ipsum'] = tool('Generate paragraphs of dummy placeholder text for a layout.', [number('count', 'Paragraphs', 3, { min: 1, max: 100 })], ({ count }) => Array.from({ length: count }, () => lorem).join('\n\n'));
const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const mapAlphabet = (value, alphabet) => {
  const chars = [...alphabet];
  // Keycap emoji such as 1️⃣ contain a plain digit that has to stay.
  return characters(value).map(char => char.length === 1 ? chars[abc.indexOf(char)] || char : char.includes('\u20e3') ? char : Array.from(char, part => chars[abc.indexOf(part)] || part).join('')).join('');
};
const range = (first, count) => Array.from({ length: count }, (_, i) => String.fromCodePoint(first + i)).join('');
const upsideDown = 'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz0ƖᄅƐㄣϛ9ㄥ86', smallCaps = 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ';
const fancy = {
  'Bold': value => mapAlphabet(value, range(0x1d400, 52) + range(0x1d7ce, 10)),
  'Italic': value => mapAlphabet(value, range(0x1d434, 52)).replaceAll(String.fromCodePoint(0x1d455), 'ℎ'),
  'Cursive': value => mapAlphabet(value, range(0x1d4d0, 52)),
  'Strikethrough': value => characters(value).map(char => /^\s+$/.test(char) ? char : char + '\u0336').join(''),
  'Upside down': value => characters(mapAlphabet(value.toLowerCase(), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' + upsideDown)).reverse().join(''),
  'Small caps': value => mapAlphabet(value.toLowerCase(), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' + smallCaps),
  'Bubble': value => mapAlphabet(value, range(0x24b6, 52) + '⓪' + range(0x2460, 9)),
};
for (const [id, style, about] of [
  ['bold-text-generator', 'Bold', 'Turn text into bold Unicode letters to paste where formatting is not possible.'],
  ['italic-text-generator', 'Italic', 'Turn text into italic Unicode letters to paste where formatting is not possible.'],
  ['cursive-text-generator', 'Cursive', 'Turn text into cursive script letters in Unicode to copy and paste.'],
  ['strikethrough-text', 'Strikethrough', 'Draw a line through text with Unicode characters, to copy and paste.'],
  ['upside-down-text', 'Upside down', 'Turn text upside down with Unicode letters.'],
  ['small-caps-text', 'Small caps', 'Turn text into small capital letters in Unicode to copy and paste.'],
  ['bubble-text', 'Bubble', 'Put every letter and digit in a circle with Unicode characters.'],
]) tools[id] = tool(about, [input], ({ input }) => fancy[style](input), { live: true });
tools['fancy-text-generator'] = tool('Turn text into bold, cursive, bubble, upside-down and other Unicode lettering to copy and paste.', [input, choice('style', 'Style', Object.keys(fancy))], ({ input, style }) => fancy[style](input), { live: true });
const reverseLetters = letters => new Map([...letters].map((char, i) => [char, abc[26 + i]]));
const plainSmallCaps = reverseLetters(smallCaps).set('ғ', 'f'), plainUpsideDown = reverseLetters(upsideDown);
// Styled letters and digits, also in circles and brackets, and joined letters such as ﬁ. Superscripts, fractions and signs keep their meaning and stay.
const styledLetters = /[\u{1d400}-\u{1d7ff}\u{1ee00}-\u{1eeff}\u{1f130}-\u{1f149}\u{1ccd6}-\u{1ccf9}\u{1fbf0}-\u{1fbf9}\u2460-\u24ea\u2102\u210a-\u2113\u2115\u2119-\u211d\u2124\u2128\u212c\u212d\u212f-\u2134\u213c-\u213f\u2145-\u2149\ufb00-\ufb06\ufb20-\ufb28]/gu;
const wideText = /[\uff01-\uff5e\u3000]+/g, wideLetter = /[\uff10-\uff19\uff21-\uff3a\uff41-\uff5a]/;
const raisedWord = /[\u02b0-\u02b8\u02e0-\u02e4\u1d2c-\u1d6a\u1d78\u1d9b-\u1dbf\u2071\u207f\u2090-\u209c]{2,}/g;
const smallCapsWord = once(() => new RegExp(`(?<![\\p{L}\\p{M}])[A-Zsxq${smallCaps}ғ]+(?![\\p{L}\\p{M}])`, 'gu'));
function plainLetters(value) {
  const compatible = found => found.normalize('NFKC');
  return value.replace(/[\u0335\u0336]/g, '')
    .replace(styledLetters, compatible).replace(wideText, found => wideLetter.test(found) ? compatible(found) : found).replace(raisedWord, compatible)
    // White letters in dark circles and squares. With U+FE0F they are emoji such as 🅰️.
    .replace(/[\u{1f150}-\u{1f169}\u{1f170}-\u{1f189}](?!\ufe0f)/gu, char => abc[(char.codePointAt(0) - 0x1f150) % 32])
    .replace(smallCapsWord(), found => /[ᴀʙᴄᴅᴇꜰғɢʜɪᴊᴋʟᴍɴᴏᴘʀꜱᴛᴜᴠᴡʏᴢ]/.test(found) ? Array.from(found, char => plainSmallCaps.get(char) ?? char).join('') : found);
}
tools['fancy-to-plain-text'] = tool('Turn styled Unicode letters back into plain ones and remove strike marks.', [input, toggle('upsideDown', 'Turn upside-down text back')], ({ input, upsideDown: flip }) => {
  const plain = plainLetters(input);
  return flip ? characters(plain).reverse().map(char => char.includes('\u20e3') ? char : Array.from(char, part => plainUpsideDown.get(part) ?? part).join('')).join('') : plain;
}, { live: true });

// The result with a word about settings at the start that could not be read.
const withSettingsNote = async (source, result, context) => {
  const note = await frontmatterNote(source, context);
  return note ? { ...(typeof result === 'string' ? { text: result } : result), note: [note, result.note].filter(Boolean).join(' ') } : result;
};
// The text of the main heading of a page, without the signs of Markdown. Only a page without <h1> uses another heading, and
// only one without any heading of its own uses those in quotes and lists.
function headingText(html) {
  checkMarkup(html, { lines: false });
  const page = new DOMParser().parseFromString(html, 'text/html');
  page.querySelectorAll('br').forEach(node => node.replaceWith(' '));
  const headings = [...page.querySelectorAll('h1, h2, h3, h4, h5, h6')].map(node => ({ main: node.localName === 'h1', inside: Boolean(node.closest('blockquote, li')), text: node.textContent.replace(/\s+/g, ' ').trim() })).filter(({ text }) => text);
  const own = headings.filter(({ inside }) => !inside), usable = own.length ? own : headings;
  return (usable.find(({ main }) => main) ?? usable[0])?.text ?? '';
}
const settingsTitle = data => typeof data?.title === 'string' ? data.title.trim() : '';
const markdownFields = [text('input', 'Markdown', '# Hello\n\nWrite **Markdown** here.'), files('.md,.markdown,.txt', false, 'Open Markdown file')];
for (const [id, about] of Object.entries({
  'markdown-editor': 'Write Markdown or open an .md file, see it rendered while you type, and save it as an HTML page.',
  'markdown-preview': 'View an .md file or pasted Markdown as a formatted page.',
  'markdown-to-html': 'Convert Markdown to HTML code to copy, and to a standalone web page to download.',
})) {
  tools[id] = tool(about, markdownFields, withFileText(async ({ input: source, files }, context) => {
    await Promise.all([needRender(), needDocx()]);
    const [exported, html] = await Promise.all([exportMarkdown(source, context), showMarkdown(source, context)]);
    const [data] = await splitFrontmatter(source, context);
    const titleText = settingsTitle(data) || headingText(exported) || (files.length ? basename(files[0].name) : 'LocalKit document');
    const standalone = '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + xmlText(titleText) + '</title>\n<style>body{font-family:system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.6;color:#17201a;background:#fdfefb}h1,h2,h3{line-height:1.25}code{background:#eef1ea;padding:.15em .35em;border-radius:4px}pre{background:#101512;color:#e8f2e4;padding:14px 16px;border-radius:8px;overflow:auto}pre code{background:none;padding:0;color:inherit}table{border-collapse:collapse}td,th{border:1px solid #ccd4c6;padding:6px 10px}blockquote{border-left:4px solid #b9c9ae;margin-left:0;padding-left:14px;color:#43503f}img{max-width:100%}a{color:#2f5d3a}</style>\n</head>\n<body>\n' + exported + '\n</body>\n</html>\n';
    return withSettingsNote(source, { html, ...(id === 'markdown-to-html' ? { text: exported } : {}), files: [download(files.length ? basename(files[0].name) + '.html' : 'document.html', standalone, 'text/html')] }, context);
  }), { live: true });
}
tools['html-to-markdown'] = tool('Convert HTML code with headings, lists, links and tables into Markdown.', [input], async ({ input }) => { await needRender(); return htmlToMarkdown(input); });
tools['markdown-formatter'] = tool('Format Markdown consistently using Prettier.', [input], async ({ input }) => {
  const [prettier, markdown, { shortenLong }] = await Promise.all([import('prettier/standalone'), import('prettier/plugins/markdown'), import('../shared/long-words.js')]);
  // A table with a long address in a cell is aligned as if the cell were short, not with millions of spaces in every row.
  const short = shortenLong(input);
  return short.restore(await prettier.format(short.text, { parser: 'markdown', plugins: [markdown] }));
});
tools['markdown-toc'] = tool('Build a linked table of contents from Markdown headings.', [input], async ({ input }, context) => {
  await needRender();
  const open = [];
  const [, body] = await splitFrontmatter(input, context);
  return withSettingsNote(input, (await markdownHeadings(body, context)).map(({ level, id, label }) => {
    while (open.length && open.at(-1) >= level) open.pop();
    open.push(level);
    return '  '.repeat(open.length - 1) + `- [${label}](#${id})`;
  }).join('\n'), context);
}, { live: true });
export const diffTool = tool('Compare two texts by line, word or character and highlight what was added and removed.', [text('before', 'Original'), text('after', 'Changed'), choice('mode', 'Compare by', ['Lines', 'Words', 'Characters'])], async ({ before, after, mode }, { signal } = {}) => {
  await needCompare();
  const { parts, stats, note } = await compareTexts(before, after, { mode, signal });
  return { diff: parts, stats, ...note && { note } };
});
for (const [id, description] of Object.entries({
  'text-diff': 'Compare two texts by line, word or character and highlight what was added and removed.',
  'diff-checker': 'Compare two pieces of code or text and mark what was added and removed, by line, word or character.',
  'markdown-diff': 'Compare the source of two Markdown documents and highlight what was added and removed.',
})) tools[id] = { ...diffTool, description };

tools['text-redactor'] = tool('Replace names you list, emails, phone, card and bank account numbers in text with markers. Names match as whole words, in any letter case.', [input, field('names', 'Names to remove (comma-separated)'), toggle('emails', 'Email addresses', true), toggle('phones', 'Phone numbers', true), toggle('cards', 'Card and bank account numbers', true), uncertainField], async ({ input, names, emails, phones, cards, uncertain }) => {
  await needExtract();
  const { findPossible, hiddenNote, openNote, openOffer } = await import('../shared/possible-numbers.js');
  const { text, possible } = hidePersonal(input, { names: names.split(/[,，、\n]/).map(name => name.trim()).filter(Boolean), emails, phones, cards, findPossible, onlyCount: !uncertain });
  if (uncertain) return { text, stats: { 'Uncertain numbers': possible }, note: hiddenNote(possible, '[number]') };
  // Who keeps phone numbers or cards knows that numbers stay.
  return possible && phones && cards ? { text, note: openNote(possible), offer: openOffer(possible, { uncertain: true }) } : text;
}, { live: true });

tools['character-metrics'] = tool('Count graphemes, code points, UTF-16 units, and UTF-8 bytes.', [input], ({ input: value }) => {
  const codePoints = [...value].length;
  const utf8Bytes = utf8(value).length;
  return { stats: { Graphemes: countCharacters(value), 'Code points': codePoints, 'UTF-16 units': value.length, 'UTF-8 bytes': utf8Bytes, Words: countWords(value), Lines: countLines(value), 'Surrogate pairs': codePoints < value.length ? (value.length - codePoints) : 0 } };
}, { live: true });
// Everything without a visible shape: format characters, line and paragraph separators, fillers, variation selectors
// and control characters. The Arabic and Syriac number signs are format characters too, but they are visible.
const invisible = /(?![\u0600-\u0605\u06dd\u070f\u0890\u0891\u08e2\u{110bd}\u{110cd}\n\r\t])[\p{Cf}\p{Cc}\p{Default_Ignorable_Code_Point}\u2028\u2029]/gu;
const invisibleNames = {
  0x200b: 'Zero width space', 0x200c: 'Zero width non-joiner', 0x200d: 'Zero width joiner (ZWJ)', 0x200e: 'Left-to-right mark', 0x200f: 'Right-to-left mark', 0x061c: 'Arabic letter mark',
  0x202a: 'LRE bidi control', 0x202b: 'RLE bidi control', 0x202c: 'PDF bidi control', 0x202d: 'LRO bidi control', 0x202e: 'RLO bidi control (Trojan Source)',
  0x2066: 'LRI bidi isolate (Trojan Source)', 0x2067: 'RLI bidi isolate (Trojan Source)', 0x2068: 'FSI bidi isolate', 0x2069: 'PDI bidi isolate',
  0x2028: 'Line separator', 0x2029: 'Paragraph separator', 0x2060: 'Word joiner', 0x2061: 'Function application', 0x2062: 'Invisible times', 0x2063: 'Invisible separator', 0x2064: 'Invisible plus',
  0xfeff: 'Byte order mark', 0x00ad: 'Soft hyphen', 0x034f: 'Combining grapheme joiner', 0x115f: 'Hangul filler', 0x1160: 'Hangul filler', 0x3164: 'Hangul filler', 0xffa0: 'Hangul filler',
  0x180e: 'Mongolian vowel separator', 0xe0001: 'Language tag', 0xe007f: 'Cancel tag',
};
const invisibleName = code => invisibleNames[code] || (code < 32 || code >= 0x7f && code < 0xa0 ? 'Control character'
  : code >= 0xe0020 && code < 0xe007f ? `Hidden tag character "${String.fromCharCode(code - 0xe0000)}"`
  : code >= 0xfe00 && code <= 0xfe0f || code >= 0xe0100 && code <= 0xe01ef ? 'Variation selector' : 'Format character (category Cf)');
// Joiners that belong to the text: inside joined emoji, and between letters of scripts whose spelling needs them.
const JOINING = '[\\p{Script=Arabic}\\p{Script=Syriac}\\p{Script=Mongolian}\\p{Script=Nko}\\p{Script=Devanagari}\\p{Script=Bengali}\\p{Script=Gurmukhi}\\p{Script=Gujarati}\\p{Script=Oriya}\\p{Script=Tamil}\\p{Script=Telugu}\\p{Script=Kannada}\\p{Script=Malayalam}\\p{Script=Sinhala}\\p{Script=Khmer}\\p{Script=Myanmar}\\p{Script=Tibetan}]';
const VIRAMA = '[\\u094d\\u09cd\\u0a4d\\u0acd\\u0b4d\\u0bcd\\u0c4d\\u0ccd\\u0d4d\\u0dca]';
const joiner = once(() => new RegExp(`(?<=[\\p{Extended_Pictographic}\\p{Emoji_Modifier}]\\ufe0f?)\\u200d(?=\\p{Extended_Pictographic})|[\\u200c\\u200d](?<=${JOINING}\\p{M}*.)(?=${JOINING})|(?<=${VIRAMA})\\u200d`, 'gu'));
// One variation selector after a character chooses how it looks, and the flags of England, Scotland and Wales are spelled with tags.
const wanted = /(?<=[\p{Extended_Pictographic}\p{Emoji_Modifier}])[\ufe0e\ufe0f]|(?<=[\d#*])\ufe0f(?=\u20e3)|(?<=[\p{Script=Han}\p{Sm}])[\ufe00-\ufe0f]|(?<=\p{Script=Han})[\u{e0100}-\u{e01ef}]|(?<=\p{Script=Mongolian})[\u180b-\u180d\u180f]|(?<=\u{1f3f4})\u{e0067}\u{e0062}(?:\u{e0065}\u{e006e}\u{e0067}|\u{e0073}\u{e0063}\u{e0074}|\u{e0077}\u{e006c}\u{e0073})\u{e007f}/gu;
tools['invisible-char-inspector'] = tool('Find invisible and format characters, and download a cleaned copy.', [input], ({ input: value }) => {
  const joiners = new Set(Array.from(value.matchAll(joiner()), match => match.index));
  const hidden = new Set();
  for (const match of value.matchAll(wanted)) for (let i = 0; i < match[0].length; i++) hidden.add(match.index + i);
  const rows = [];
  let cleaned = '', last = 0, position = 0, kept = 0;
  for (const { 0: char, index } of value.matchAll(invisible)) {
    if (hidden.has(index)) continue;
    const code = char.codePointAt(0), keep = joiners.has(index);
    position += [...value.slice(last, index)].length;
    rows.push([position, 'U+' + code.toString(16).toUpperCase().padStart(4, '0'), invisibleName(code), keep ? 'Joiner, kept' : code < 32 || code >= 0x7f && code < 0xa0 ? 'Control' : 'Format/Other']);
    if (keep) kept++;
    // Line and paragraph separators, vertical tabs and form feeds become ordinary line breaks.
    cleaned += value.slice(last, index) + (keep ? char : /[\v\f\x85\u2028\u2029]/.test(char) ? '\n' : '');
    last = index + char.length;
    position++;
  }
  cleaned += value.slice(last);
  return {
    stats: { Characters: position + [...value.slice(last)].length, Invisible: rows.length },
    ...(kept ? { note: `${kept === 1 ? 'One joiner stays' : kept + ' joiners stay'} in the cleaned copy, because an emoji or a word would change without ${kept === 1 ? 'it' : 'them'}.` } : {}),
    table: rows.length ? { headers: ['Position', 'Code point', 'Name', 'Kind'], rows } : undefined, text: cleaned, files: cleaned !== value ? [download('cleaned.txt', cleaned, 'text/plain')] : [],
  };
}, { live: true });
tools['unicode-normalizer'] = tool('Compare NFC, NFD, NFKC, and NFKD forms of text.', [input], ({ input: value }) => {
  const forms = ['NFC', 'NFD', 'NFKC', 'NFKD'].map(form => [form, value.normalize(form)]);
  const rows = forms.map(([form, text]) => [form, [...text].length, text === value ? 'Same as input' : 'Different']);
  return { stats: { Input: [...value].length }, table: { headers: ['Form', 'Code points', 'Result'], rows }, text: forms.map(([form, text]) => form + ':\n' + text).join('\n\n') };
}, { live: true });
const hyphens = /[-\u2010\u2011]/;
// Words whose last syllable is spoken although they end like walked and called.
const spokenEd = /^(?:hundred|sacred|hatred|kindred|infrared|naked|wicked|crooked|wretched|rugged|ragged|jagged|dogged|cragged|beloved|accursed|misled|moped|biped|ahmed|mohamm?ed|(?:al|wil|wini|man)fred|mildred|(?:in|cross|thorough|half)bred|(?:un|newly)wed|(?:em|im|death|feather|flat|hot|river|road|seed|sick|sun|test|water)bed|(?:blood|water|wood|cow)shed|bobsled)$/;
function countSyllables(word) {
  if (hyphens.test(word)) return word.split(hyphens).reduce((sum, part) => sum + countSyllables(part), 0);
  // U.S.A. is spelled out, one syllable for each letter.
  if (/^\p{L}(?:\.\p{L})+\.?$/u.test(word)) return word.match(/\p{L}/gu).length;
  const cleaned = stripAccents(word.normalize('NFC').replace(/[éèêë]$/i, 'a')).toLowerCase().replace(/[^a-z]/g, '');
  // A final e is silent, except after a consonant and l as in table and handled. So is the e in walked and makes, but not in wanted and boxes.
  const spoken = /[^aeiouylrw]le[sd]?$/.test(cleaned) || spokenEd.test(cleaned) ? cleaned : cleaned.replace(/(?<=[^dt])ed$|(?<![sxzcg]|[cs]h)es$|e$/, '');
  return Math.max(1, spoken.match(/[aeiouy]+/g)?.length ?? 0);
}
tools['readability-scorer'] = tool('Score how easy English text is to read: Flesch reading ease, grade level and Gunning fog index.', [input], ({ input: value }) => {
  const wordList = words(value).filter(word => /^[\p{Script=Latin}\p{M}\p{N}\p{P}\p{S}]+$/u.test(word));
  if (!wordList.some(word => /\p{Script=Latin}/u.test(word))) return { note: value.trim() ? 'No words in Latin letters were found. The scores work for English text.' : 'Enter some English text to score it.' };
  const sentenceCount = sentences(value).filter(sentence => /\p{Script=Latin}|\p{N}/u.test(sentence)).length || 1;
  const syllables = wordList.reduce((sum, word) => sum + countSyllables(word), 0);
  const wordsPerSentence = wordList.length / sentenceCount;
  const syllablesPerWord = syllables / wordList.length;
  const ease = 206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord;
  const grade = 0.39 * wordsPerSentence + 11.8 * syllablesPerWord - 15.59;
  // A word joined from short ones, such as state-of-the-art, is not a hard one.
  const complex = wordList.filter(word => word.split(hyphens).some(part => countSyllables(part) >= 3)).length;
  const fog = 0.4 * (wordsPerSentence + complex / wordList.length * 100);
  return { stats: { Words: wordList.length, Sentences: sentenceCount, Syllables: syllables, 'Words per sentence': Math.round(wordsPerSentence * 10) / 10, 'Syllables per word': Math.round(syllablesPerWord * 100) / 100, 'Flesch reading ease': Math.round(ease * 10) / 10, 'Flesch-Kincaid grade': Math.round(grade * 10) / 10, 'Gunning fog': Math.round(fog * 10) / 10 } };
}, { live: true });
const stopwords = new Set('the be to of and a in that it was for on are as with his they i at be this have from or one had by but not what all were we when your can said there use an each which she do how their if will up other about out many then them these so some her would make like into time has look two more go see no way could people my than first water been call who oil its now find long down day did get come made may part is am are was were been being have has had will would shall should can could may might must do does did done i you he she it we they me him her us them my your his its our their mine yours hers ours theirs this that these those am is are was were not no nor but and or for so yet'.split(' '));
tools['text-summarizer'] = tool('Extract the most important sentences by word frequency (offline, no AI).', [input, number('count', 'Sentences to keep', 3, { min: 1, max: 50 })], ({ input: value, count }) => {
  const found = sentences(value).map(sentence => sentence.replace(/\s+/g, ' '));
  if (!found.length) throw new Error('No sentences were found.');
  const frequencies = new Map();
  for (const word of words(value.toLowerCase())) if (!stopwords.has(word) && isKeyword(word)) frequencies.set(word, (frequencies.get(word) || 0) + 1);
  const scored = found.map((sentence, index) => {
    const tokens = words(sentence.toLowerCase()).filter(word => !stopwords.has(word));
    const score = tokens.reduce((sum, word) => sum + (frequencies.get(word) || 0), 0) / Math.max(1, tokens.length);
    return { sentence, index, score };
  });
  const chosen = [...scored].sort((a, b) => b.score - a.score).slice(0, Number(count)).sort((a, b) => a.index - b.index);
  const keywords = [...frequencies.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([word]) => word);
  return { stats: { Sentences: found.length, Kept: chosen.length }, text: chosen.map(item => item.sentence).join(' ').replace(/ (?<=[。！？][」』”’）]* )/g, ''), note: 'Keywords: ' + (keywords.join(', ') || 'none') };
});
tools['keyword-extractor'] = tool('Rank keywords by TF in one text, or TF-IDF across documents separated by ---DOC---.', [choice('mode', 'Mode', ['Single text (TF)', 'Multiple documents (TF-IDF)']), input, number('count', 'Keywords', 15, { min: 1, max: 100 })], ({ mode, input: value, count }) => {
  const termsOf = text => words(text.toLowerCase()).filter(word => !stopwords.has(word) && isKeyword(word));
  if (mode === 'Single text (TF)') {
    const frequencies = new Map();
    for (const word of termsOf(value)) frequencies.set(word, (frequencies.get(word) || 0) + 1);
    const rows = [...frequencies.entries()].sort((a, b) => b[1] - a[1]).slice(0, Number(count)).map(([word, n]) => [word, n]);
    if (!rows.length) throw new Error('No keywords were found. Try longer text.');
    return { stats: { Terms: frequencies.size }, table: { headers: ['Keyword', 'Count'], rows } };
  }
  const documents = value.split(/---DOC---/i).map(part => termsOf(part)).filter(terms => terms.length);
  if (documents.length < 2) throw new Error('Separate at least two documents with a ---DOC--- line.');
  const documentFrequency = new Map();
  for (const terms of documents) for (const word of new Set(terms)) documentFrequency.set(word, (documentFrequency.get(word) || 0) + 1);
  const rows = [];
  documents.forEach((terms, docIndex) => {
    const frequencies = new Map();
    for (const word of terms) frequencies.set(word, (frequencies.get(word) || 0) + 1);
    const scored = [...frequencies.entries()].map(([word, n]) => [word, Math.round((n / terms.length) * Math.log(documents.length / (documentFrequency.get(word) || 1) + 1) * 1000) / 1000, docIndex + 1])
      .sort((a, b) => b[1] - a[1]).slice(0, Number(count));
    rows.push(...scored);
  });
  return { stats: { Documents: documents.length }, table: { headers: ['Keyword', 'TF-IDF score', 'Document'], rows } };
});
const matching = pattern => value => value.match(pattern) || [];
// Hex digits mean the same in capital and in small letters. The name of a network card behind % does not.
const anyCase = value => value.replace(/^[^%]+/, digits => digits.toLowerCase());
const extractorSpecs = [
  ['extract-dates', 'Find dates (ISO and common written forms) in text.', async value => { await needExtract(); return values(findDates(value)); }, 'Date', 'Dates'],
  ['extract-ips', 'Extract IPv4 and IPv6 addresses from text.', async value => { await needExtract(); return values(findIPs(value)); }, 'Address', 'Addresses', anyCase],
  ['extract-mac-addresses', 'Extract MAC addresses from text.', async value => { await needExtract(); return values(findMACs(value)); }, 'MAC address', 'MAC addresses', anyCase],
  ['extract-uuids', 'Extract UUIDs from text.', matching(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi), 'UUID', 'UUIDs', anyCase],
  ['extract-hex-colors', 'Extract hex color codes (#RGB, #RRGGBB, #RGBA, #RRGGBBAA) from text.', async value => { await needColors(); return values(findHexColors(value)); }, 'Color', 'Colors', anyCase],
];
for (const [id, description, find, label, plural, same = value => value] of extractorSpecs) {
  tools[id] = tool(description, [input], async ({ input: value }) => {
    // Rows of a value as it is written first and how often it is there.
    const found = new Map();
    for (const item of await find(value)) {
      const key = same(item), row = found.get(key);
      if (row) row[1]++; else found.set(key, [item, 1]);
    }
    const rows = [...found.values()];
    return rows.length ? { stats: { [plural + ' found']: rows.length }, table: { headers: [label, 'Count'], rows }, text: rows.map(([item]) => item).join('\n') } : nothingFound(plural);
  }, { live: true });
}
// The fields of one CSV line, or nothing when a quoted field is not closed or is followed by other text.
function csvFields(line) {
  const field = /\s*(?:"((?:[^"]|"")*)"\s*|((?:[^,"\s][^,]*)?))(,|$)/y;
  const fields = [];
  for (;;) {
    const match = field.exec(line);
    if (!match) return null;
    fields.push(match[1] !== undefined ? match[1].replaceAll('""', '"') : match[2].trim());
    if (!match[3]) return fields;
  }
}
// What one line asks to find and replace: "find => replacement", or two CSV fields. Nothing when it asks neither.
function replacePair(line) {
  const arrow = line.indexOf('=>');
  const fields = line.startsWith('"') || arrow < 0 ? csvFields(line) : null;
  const pair = fields ? fields.length === 2 && fields : arrow >= 0 && [line.slice(0, arrow).trim(), line.slice(arrow + 2).trim()];
  return pair && pair[0] ? pair : null;
}
tools['bulk-replace-csv'] = tool('Replace many words at once: one "find => replacement" pair per line, or CSV pairs.', [input, text('pairs', 'Pairs, one per line', 'LocalKit => LocalKit Pro\nfast => rapid')], async ({ input: value, pairs }) => {
  await needPdfText();
  let output = value;
  const rows = [], unused = [];
  for (const [index, raw] of lines(pairs).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const pair = replacePair(line);
    if (!pair) { unused.push(`${index + 1} (${line.length > 40 ? beginning(line, 40) + '…' : line})`); continue; }
    const [find, replacement] = pair, parts = output.split(find);
    output = parts.join(replacement);
    rows.push([find, replacement, parts.length - 1]);
  }
  const note = unused.length ? `Not used: ${unused.length === 1 ? 'line' : 'lines'} ${unused.slice(0, 5).join(', ')}${unused.length > 5 ? ` and ${unused.length - 5} more` : ''}. Write "find => replacement" or "find,replacement" with quotes around text that contains a comma. To delete text, write "find =>".` : undefined;
  return { stats: { Pairs: rows.length }, table: { headers: ['Find', 'Replacement', 'Replacements'], rows }, text: output, note };
});

// Braille: letters, digits and the signs of Unified English Braille, grade 1. Signs of two or three cells begin with a
// cell that is no letter.
const brailleLetters = { a: '⠁', b: '⠃', c: '⠉', d: '⠙', e: '⠑', f: '⠋', g: '⠛', h: '⠓', i: '⠊', j: '⠚', k: '⠅', l: '⠇', m: '⠍', n: '⠝', o: '⠕', p: '⠏', q: '⠟', r: '⠗', s: '⠎', t: '⠞', u: '⠥', v: '⠧', w: '⠺', x: '⠭', y: '⠽', z: '⠵' };
const brailleToLetter = new Map(Object.entries(brailleLetters).map(([letter, braille]) => [braille, letter]));
const brailleSigns = new Map(Object.entries({
  '.': '⠲', ',': '⠂', '?': '⠦', '!': '⠖', ':': '⠒', ';': '⠆', '-': '⠤', "'": '⠄', '"': '⠠⠶', '“': '⠘⠦', '”': '⠘⠴', '‘': '⠠⠦', '’': '⠠⠴',
  '(': '⠐⠣', ')': '⠐⠜', '[': '⠨⠣', ']': '⠨⠜', '{': '⠸⠣', '}': '⠸⠜', '<': '⠈⠣', '>': '⠈⠜', '/': '⠸⠌', '\\': '⠸⠡', '|': '⠸⠳',
  '&': '⠈⠯', '*': '⠐⠔', '@': '⠈⠁', '#': '⠸⠹', '$': '⠈⠎', '%': '⠨⠴', '+': '⠐⠖', '=': '⠐⠶', '_': '⠨⠤', '^': '⠈⠢', '~': '⠈⠔',
  '€': '⠈⠑', '£': '⠈⠇', '¥': '⠈⠽', '¢': '⠈⠉', '°': '⠘⠚', '×': '⠐⠦', '÷': '⠐⠌', '−': '⠐⠤', '–': '⠠⠤', '—': '⠐⠠⠤', '©': '⠘⠉', '®': '⠘⠗', '™': '⠘⠞',
}));
const signsByLength = [...brailleSigns].sort(([, a], [, b]) => b.length - a.length);
// A digit is written as one of the letters a to j after the number sign, where j stands for 0.
const digitLetters = 'jabcdefghi';
function toBraille(value) {
  let output = '', numberMode = false;
  const unknown = new Set();
  for (const [token] of value.matchAll(/[A-Za-z]+|[\s\S]/gu)) {
    if (/^[0-9]$/.test(token)) {
      if (!numberMode) { output += '⠼'; numberMode = true; }
      output += brailleLetters[digitLetters[token]];
      continue;
    }
    if (/^[A-Za-z]/.test(token)) {
      // Without the letter sign, a letter from a to j would be read as one more digit.
      if (numberMode && /^[a-j]/.test(token)) output += '⠰';
      numberMode = false;
      const word = token.length > 1 && token === token.toUpperCase();
      if (word) output += '⠠⠠';
      for (const letter of token) output += (!word && letter !== letter.toLowerCase() ? '⠠' : '') + brailleLetters[letter.toLowerCase()];
      continue;
    }
    // A full stop or comma does not end a number: 3.14 and 1,000 have one number sign.
    if (token !== '.' && token !== ',') numberMode = false;
    const sign = brailleSigns.get(token);
    if (!sign && !/\s/.test(token)) unknown.add(token);
    output += sign ?? token;
  }
  return { output, unknown: [...unknown] };
}
function fromBraille(value) {
  let output = '', numberMode = false, capitals = false;
  for (let i = 0; i < value.length;) {
    const rest = value.slice(i, i + 3);
    const sign = signsByLength.find(([, cells]) => rest.startsWith(cells));
    if (sign) {
      output += sign[0];
      i += sign[1].length;
      if (sign[0] !== '.' && sign[0] !== ',') numberMode = false;
      capitals = false;
      continue;
    }
    const cell = value[i++], next = value[i] ?? '';
    if (cell === '⠼') { numberMode = true; capitals = false; continue; }
    if (cell === '⠰' && brailleToLetter.has(next)) { numberMode = false; continue; }
    if (cell === '⠠') {
      // ⠠⠠ is a whole word in capitals, ⠠⠄ ends it.
      if (next === '⠠') { capitals = true; numberMode = false; i++; continue; }
      if (next === '⠄') { capitals = false; i++; continue; }
      if (brailleToLetter.has(next)) { output += brailleToLetter.get(next).toUpperCase(); numberMode = false; i++; continue; }
    }
    const letter = brailleToLetter.get(cell);
    if (letter && numberMode && digitLetters.includes(letter)) { output += digitLetters.indexOf(letter); continue; }
    numberMode = false;
    if (letter) { output += capitals ? letter.toUpperCase() : letter; continue; }
    capitals = false;
    output += cell === '⠀' ? ' ' : cell;
  }
  return output;
}
tools['braille-translator'] = tool('Translate Grade 1 English Braille (letters, capitals, digits, punctuation).', [choice('mode', 'Direction', ['Text to Braille', 'Braille to Text']), input], ({ mode, input: value }) => {
  if (mode === 'Braille to Text') return fromBraille(value);
  const { output, unknown } = toBraille(value);
  return unknown.length ? { text: output, note: `Left as written, because this Braille table has no cells for them: ${unknown.slice(0, 20).join(' ')}${unknown.length > 20 ? ' …' : ''}` } : output;
});
const natoWords = { a: 'Alpha', b: 'Bravo', c: 'Charlie', d: 'Delta', e: 'Echo', f: 'Foxtrot', g: 'Golf', h: 'Hotel', i: 'India', j: 'Juliett', k: 'Kilo', l: 'Lima', m: 'Mike', n: 'November', o: 'Oscar', p: 'Papa', q: 'Quebec', r: 'Romeo', s: 'Sierra', t: 'Tango', u: 'Uniform', v: 'Victor', w: 'Whiskey', x: 'Xray', y: 'Yankee', z: 'Zulu' };
// "/" stands for a space, so a slash in the text is spelled out. Other common spellings are read as well.
const natoReverse = new Map([...Object.entries(natoWords).map(([letter, word]) => [word.toLowerCase(), letter]),
  ['/', ' '], ['slash', '/'], ['alfa', 'a'], ['juliet', 'j'], ['whisky', 'w']]);
// Digits as they are spoken on the radio. A list, because "one" and "wun" are the same digit.
[['zero'], ['one', 'wun'], ['two', 'too'], ['three', 'tree'], ['four', 'fower'], ['five', 'fife'], ['six'], ['seven'], ['eight', 'ait'], ['nine', 'niner']].forEach((names, digit) => names.forEach(name => natoReverse.set(name, String(digit))));
const xRay = /(?<![\p{L}\p{M}\p{N}])x[-\u2010\u2011 ]ray(?![\p{L}\p{M}\p{N}])/gu;
// One piece of the spelling between two spaces. A sign alone is part of the text, but between and behind code words
// signs only keep them apart: "Alpha-Bravo", "Alpha, Bravo".
function fromNato(piece, unknown) {
  const whole = natoReverse.get(piece);
  if (whole !== undefined) return whole;
  const names = piece.match(/[\p{L}\p{M}]+|\p{N}+/gu) ?? [];
  const read = names.map(name => natoReverse.get(name));
  names.forEach((name, i) => { if (read[i] === undefined && /\p{L}/u.test(name) && characters(name).length > 1) unknown.add(name); });
  return read.some(letter => letter !== undefined) ? names.map((name, i) => read[i] ?? name).join('') : piece.replace(/(?<=[\p{L}\p{M}\p{N}])[,;，；、]$/u, '');
}
tools['nato-phonetic'] = tool('Spell text with the NATO phonetic alphabet, or decode it back.', [choice('mode', 'Direction', ['Text to NATO', 'NATO to text']), input], async ({ mode, input: value }) => {
  if (mode === 'NATO to text') {
    const unknown = new Set();
    const text = lines(value.toLowerCase()).map(line => line.replace(xRay, 'xray').split(/\s+/).filter(Boolean).map(piece => fromNato(piece, unknown)).join('')).join('\n');
    if (!unknown.size) return text;
    await needPdfText();
    const names = [...unknown];
    return { text, note: `Left as written, because they are not code words: ${names.slice(0, 5).map(name => name.length > 40 ? beginning(name, 40) + '…' : name).join(', ')}${names.length > 5 ? ` and ${names.length - 5} more` : ''}.` };
  }
  return lines(value.toLowerCase()).map(line => characters(line).map(char => /^(?!\ufeff)\s$/.test(char) ? '/' : char === '/' ? 'Slash' : Object.hasOwn(natoWords, char) ? natoWords[char] : char).join(' ')).join(' \n ').replace(/\n  /g, '\n ');
});
tools['markdown-table-generator'] = tool('Turn CSV or TSV into an aligned Markdown table.', [text('input', 'CSV or TSV', 'Name,City,Score\nAda,London,8\nLin,Oslo,12'), choice('delimiter', 'Delimiter', ['Auto', 'Comma', 'Tab', 'Semicolon', 'Pipe']), toggle('header', 'First row is a header', true)], async ({ input, delimiter, header }) => {
  await needRender();
  const [{ default: Papa }, { findSeparator, namedSeparator }] = await Promise.all([import('papaparse'), import('../shared/delimited.js')]);
  const { separator, text: source } = namedSeparator(input.replace(/^\uFEFF/, ''));
  const delimiterChar = { Comma: ',', Tab: '\t', Semicolon: ';', Pipe: '|' }[delimiter] ?? (separator || findSeparator(source));
  const { data, errors } = Papa.parse(source, { delimiter: delimiterChar });
  const open = errors.find(error => error.code === 'MissingQuotes');
  if (open) throw new Error(`Row ${open.row + 1} has an opening quote without a closing quote.`);
  const rows = data.filter(row => row.length > 1 || row[0].trim());
  if (!rows.length) throw new Error('Enter at least one row.');
  const width = rows.reduce((most, row) => Math.max(most, row.length), 0);
  const text = markdownTable(rows, { header }) + '\n';
  return { text, files: [download('table.md', text, 'text/markdown')], stats: { Rows: rows.length - (header ? 1 : 0), Columns: width } };
});
tools['markdown-frontmatter'] = tool('Add, replace, or remove YAML frontmatter in Markdown.', [text('input', 'Markdown', '# Notes\n\nHello world.'), choice('mode', 'Mode', ['Set frontmatter', 'Remove frontmatter']), field('title', 'Title (set mode)'), field('author', 'Author (set mode)'), field('tags', 'Tags comma-separated (set mode)')], async ({ input, mode, title, author, tags }) => {
  if (mode === 'Remove frontmatter') return (await splitFrontmatter(input))[1];
  const { YAMLText } = await import('../shared/config-text.js');
  const { setFrontmatter } = await import('../shared/set-frontmatter.js');
  const data = {};
  if (title.trim()) data.title = title.trim();
  if (author.trim()) data.author = author.trim();
  const tagList = tags.split(',').map(tag => tag.trim()).filter(Boolean);
  if (tagList.length) data.tags = tagList;
  // An empty field changes nothing, and neither does this tool change settings without a field, such as draft or a date.
  const { text: result, left } = await setFrontmatter(input, data, { date: new YAMLText(localDate()) });
  return left ? { text: result, note: `These settings are not valid YAML and were left out: ${left}.` } : result;
});
const hiddenStyle = /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i;
tools['html-article-extractor'] = tool('Extract the main article from a saved HTML page as Markdown.', [text('input', 'HTML', '<article><h1>Lab notes</h1><p>LocalKit runs offline.</p><p>Files stay on the device.</p></article><footer>Copyright</footer>'), files('.html,.htm', false, 'Open saved HTML file')], withFileText(async ({ input }) => {
  await needRender();
  const { ownerDocument: doc } = readPage(input);
  // The checkboxes of a list say which of its tasks are done. Hidden ones only open and close a part of the page.
  doc.querySelectorAll('script, style, nav, footer, aside, iframe, noscript, svg, button, input:not(li input[type=checkbox i]), select, textarea, datalist').forEach(node => node.remove());
  doc.querySelectorAll('input').forEach(node => { if (node.hasAttribute('hidden') || hiddenStyle.test(node.getAttribute('style'))) node.remove(); });
  // Some sites wrap the whole page in one form. Search, comment and sign-up forms are not part of the article.
  const length = node => node.textContent.trim().length;
  for (const form of doc.querySelectorAll('form')) {
    if (form.querySelector('article, main, h1') || length(form) * 2 > length(doc.body)) form.replaceWith(...form.childNodes);
    else form.remove();
  }
  const siteHeader = node => !node.closest('article, main') && node.closest('header');
  // The letters in the paragraphs of every element. Each paragraph is looked at once.
  const letters = new Map();
  for (const p of doc.querySelectorAll('p')) {
    const own = siteHeader(p) ? 0 : p.textContent.trim().length;
    if (own) for (let node = p.parentElement; node; node = node.parentElement) letters.set(node, (letters.get(node) || 0) + own);
  }
  const candidates = [...doc.querySelectorAll('article, main, section, div')].map(node => ({ node, score: letters.get(node) || 0 })).sort((a, b) => b.score - a.score);
  const article = candidates[0]?.score > 0 ? candidates[0].node : doc.body;
  // A header outside article and main holds the headline if the text follows it without another headline of that rank.
  // Otherwise it is the banner of the site.
  const landmarks = [...article.querySelectorAll('header, h1, h2, h3, h4, h5, h6, p')];
  const rank = node => length(node) ? Number(node.localName.match(/^h([1-6])$/)?.[1] || 9) : 9;
  landmarks.forEach((header, i) => {
    if (header.localName !== 'header' || !siteHeader(header)) return;
    let own = 9, next = i + 1;
    for (; header.contains(landmarks[next] ?? null); next++) own = Math.min(own, rank(landmarks[next]));
    while (next < landmarks.length && !(landmarks[next].localName === 'p' ? length(landmarks[next]) : rank(landmarks[next]) <= own)) next++;
    const after = landmarks[next];
    if (own === 9 || after?.localName !== 'p' || after.closest('article, main')) header.remove();
  });
  const { default: purifier } = await import('dompurify');
  const clean = sanitize(purifier, article.innerHTML, { USE_PROFILES: { html: true } });
  const markdown = (await htmlToMarkdown(clean, { codeBlockStyle: 'indented' })).trim() + '\n';
  if (!markdown.trim()) throw new Error('No article content was found in this HTML.');
  return { text: markdown, files: [download('article.md', markdown, 'text/markdown')], stats: { 'Article words': countWords(markdown) } };
}));
tools['html-table-extractor'] = tool('Extract every table from a saved HTML page as CSV files.', [text('input', 'HTML', '<table><tr><th>Name</th><th>Score</th></tr><tr><td>Ada</td><td>8</td></tr></table>'), files('.html,.htm', false, 'Open saved HTML file')], withFileText(async ({ input }) => {
  await needRender();
  checkMarkup(input);
  const doc = new DOMParser().parseFromString(input, 'text/html');
  const tables = [...doc.querySelectorAll('table')];
  if (!tables.length) throw new Error('No tables were found in this HTML.');
  const escapeCell = cell => /[",\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell;
  const grids = tables.map(tableGrid);
  const outputs = tables.map((table, index) => {
    const rows = grids[index].map(row => row.map(cell => cell ? readableText(cell).replace(/\s+/g, ' ').trim() : ''));
    const csv = rows.map(row => row.map(escapeCell).join(',')).join('\n') + '\n';
    return download(`table-${index + 1}.csv`, csv, 'text/csv');
  });
  const { packageFiles } = await import('./files.js');
  return { stats: { Tables: tables.length }, table: { headers: ['Table', 'Rows', 'Columns'], rows: tables.map((table, index) => [index + 1, table.rows.length, grids[index][0]?.length || 0]) }, files: outputs.length > 1 ? [await packageFiles(outputs, 'tables')] : outputs };
}));
tools['text-pagination'] = tool('Lay long text out as numbered pages in a printable PDF.', [text('input', 'Text to paginate', 'LocalKit prints this page.\n\nSecond paragraph stays together where possible.\n\n' + 'Pack my box with five dozen liquor jugs. '.repeat(4)), field('title', 'Title', 'Notes'), text('headerText', 'Header text (shown under the title)'), field('watermarkText', 'Watermark text (optional)'), field('footerText', 'Footer text (every page)'), number('lines', 'Lines per page', 45, { min: 10, max: 120 }), toggle('join', 'Join wrapped lines into paragraphs')], async ({ input, title, headerText, watermarkText, footerText, lines: linesPerPage, join }, { signal } = {}) => {
  await needPdfText();
  const { PDFDocument, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const heading = title || 'Notes', watermark = watermarkText?.trim() || '', footer = footerText?.trim() || '';
  // With joining, only a blank line starts a new paragraph.
  const source = join ? input.replace(/\r\n?/g, '\n').split(/\n[\t ]*\n\s*/).map(paragraph => paragraph.replace(/(?<!\s)\s*\n\s*/g, ' ')).join('\n\n') : input;
  const type = await pdfText(doc, { bold: [heading, watermark], mono: [source, headerText || '', footer, '0123456789'] });
  const [width, height] = [595, 842];
  const margin = 56, room = width - margin * 2, size = 11, pause = breather(signal);
  const header = headerText?.trim() ? type.mono.wrap(headerText.trim(), room, 10) : [];
  // The room below the title and the header. When the asked number of lines needs more, lines and letters get smaller.
  const top = height - margin - 26 - header.length * 14 - (header.length ? 2 : 0);
  if (top < 200) throw new Error('The header text fills the page. Make it shorter.');
  const count = Math.min(120, Math.max(1, Math.floor(Number(linesPerPage)) || 45));
  const step = Math.min(16, (top - 50) / Math.max(1, count - 1));
  const letters = Math.min(size, step / 1.25);
  // Smaller letters leave room for more of them in a line, so the text is wrapped at the size it is drawn in.
  const body = [];
  for (const line of type.mono.lines(source.trimEnd(), room, letters)) { body.push(line.trimEnd()); await pause(); }
  let page = null, y = 0, pageNumber = 0;
  const newPage = () => {
    page = doc.addPage([width, height]);
    pageNumber++;
    if (watermark) type.bold.drawCentred(page, watermark, { width, height, size: 54, angle: 35, color: rgb(0.5, 0.53, 0.5), opacity: 0.08 });
    type.bold.draw(page, heading, { x: margin, y: height - margin - 4, size: type.bold.shrink(heading, room, 14, 4), color: rgb(0.1, 0.1, 0.1), room });
    header.forEach((line, i) => type.mono.draw(page, line, { x: margin, y: height - margin - 30 - i * 14, size: 10, color: rgb(0.35, 0.4, 0.35), room }));
    y = top;
  };
  const finishPage = () => {
    const grey = rgb(0.4, 0.4, 0.4);
    if (footer) type.mono.draw(page, footer, { x: margin, y: 32, size: type.mono.shrink(footer, room - 40, 9, 2), color: grey, room: room - 40 });
    type.mono.draw(page, String(pageNumber), { x: width - margin, y: 32, size: 9, color: grey });
  };
  newPage();
  let used = 0;
  for (const line of body) {
    if (used >= count) { finishPage(); newPage(); used = 0; }
    if (line) type.mono.draw(page, line, { x: margin, y, size: letters, color: rgb(0, 0, 0), room });
    y -= step; used++;
    await pause();
  }
  finishPage();
  const note = [type.note(), letters < size && `To fit ${count} lines on a page, the letters are ${Math.round(letters * 10) / 10} points high.`].filter(Boolean).join(' ');
  return { stats: { Pages: pageNumber, Lines: body.filter(Boolean).length }, note: note || undefined, files: [download('paginated.pdf', await doc.save(), 'application/pdf')] };
});
// A line of dashes or a first-level heading starts a slide, except inside a code block.
function slideSections(source) {
  const sections = [[]];
  let fence = null;
  for (const line of lines(source)) {
    const mark = line.match(/^ {0,3}(`{3,}(?!`)|~{3,}(?!~))(.*)$/);
    if (fence) { if (mark && mark[1][0] === fence[0] && mark[1].length >= fence.length && !mark[2].trim()) fence = null; }
    else if (mark && !(mark[1][0] === '`' && mark[2].includes('`'))) fence = mark[1];
    else if (/^---\s*$/.test(line)) { sections.push([]); continue; }
    else if (/^#\s/.test(line) && sections.at(-1).some(row => row.trim())) sections.push([]);
    sections.at(-1).push(line);
  }
  return sections.map(rows => rows.join('\n').trim()).filter(Boolean);
}
tools['markdown-slides'] = tool('Turn Markdown sections into a self-contained HTML slide deck.', [text('input', 'Markdown (# headings start slides)', '# Title slide\n\nWelcome.\n\n---\n\n## Agenda\n\n- One\n- Two'), field('accent', 'Accent color', '#7c5cff', 'color'), field('footerText', 'Footer text (optional)')], async ({ input, accent, footerText }, context) => {
  await Promise.all([needRender(), needDocx()]);
  const accentValue = /^#[0-9a-f]{6}$/i.test(accent || '') ? accent : '#7c5cff';
  const [data, body] = await splitFrontmatter(input, context);
  const slides = await exportMarkdownParts(slideSections(body), context);
  if (!slides.length) throw new Error('Enter some Markdown for the slides.');
  const title = settingsTitle(data) || headingText(slides.join('\n')) || 'Slides';
  const footerNote = (footerText || '').trim() ? `<div class="footer">${xmlText(footerText.trim())}</div>` : '';
  const deck = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${xmlText(title)}</title><style>body{font-family:system-ui,sans-serif;margin:0;background:#101512;background:linear-gradient(135deg,#101512 55%,${accentValue}38);color:#eef2e9;min-height:100vh}body>.slide{display:none;min-height:100vh;box-sizing:border-box;padding:10vh 10vw}body>.slide.active{display:block}.inner{max-width:920px;margin:0 auto}h1{font-size:3.2rem;line-height:1.1;margin:.2em 0 .5em}h2{color:${accentValue};font-size:2.2rem}p,li{font-size:1.25rem;line-height:1.6}code{background:#232a24;padding:.15em .35em;border-radius:4px}pre{background:#0a0d0a;padding:16px 18px;border-radius:10px;overflow:auto}pre code{background:none;padding:0}table{border-collapse:collapse;font-size:1.05rem}td,th{border:1px solid #3a443a;padding:8px 12px}blockquote{border-left:4px solid ${accentValue};margin-left:0;padding-left:16px;color:#c8d4bd}img{max-width:100%}a{color:${accentValue}}body>nav{position:fixed;bottom:16px;right:20px;display:flex;gap:.4em;align-items:center}button{font-size:1rem;padding:.5em 1em;border-radius:8px;border:1px solid #3a443a;background:#1d2320;color:#fff;cursor:pointer}button:hover{background:${accentValue}}body>nav>span{opacity:.75;font-size:.95rem;margin-right:.4em}body>.progress{position:fixed;top:0;left:0;height:4px;background:${accentValue};width:0}body>.footer{position:fixed;left:20px;bottom:20px;opacity:.65;font-size:.9rem}</style></head><body><div class="progress"></div>\n${slides.map((slide, i) => `<section class="slide${i === 0 ? ' active' : ''}"><div class="inner">${slide}</div></section>`).join('\n')}\n${footerNote}<nav><span></span><button onclick="step(-1)">Prev</button><button onclick="step(1)">Next</button></nav><script>let current=0;const all=[...document.querySelectorAll('body>.slide')];const counter=document.querySelector('body>nav>span'),bar=document.querySelector('body>.progress');function show(){counter.textContent=(current+1)+' / '+all.length;bar.style.width=((current+1)/all.length*100)+'%'}function step(d){all[current].classList.remove('active');current=Math.max(0,Math.min(all.length-1,current+d));all[current].classList.add('active');show()}show();addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key===' '&&!e.target.closest('button,a,summary'))step(1);if(e.key==='ArrowLeft')step(-1)});function find(){const id=decodeURIComponent(location.hash.slice(1)),to=id?document.getElementById(id):null,i=all.findIndex(s=>s.contains(to));if(i>=0){step(i-current);to.scrollIntoView()}}addEventListener('hashchange',find);find()</script></body></html>\n`;
  return withSettingsNote(input, { text: deck, files: [download('slides.html', deck, 'text/html')], stats: { Slides: slides.length } }, context);
});

tools['markdown-to-docx'] = tool('Convert Markdown to a Word document (DOCX) with headings, lists, tables and links.', [text('input', 'Markdown', '# Project notes\n\nLocalKit runs **offline**.\n\n- Fast\n- Private\n\n## Code\n\n```\nconst local = true;\n```')], async ({ input }, context) => {
  const [, body] = await splitFrontmatter(input, context), { files: parts, paragraphs } = await longWork('markdownDocx', [body.replace(/^\uFEFF/, '')], context);
  const { ZipWriter, BlobWriter, TextReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
  for (const [path, xml] of Object.entries(parts)) await writer.add(path, new TextReader(xml));
  const bytes = await writer.close();
  return withSettingsNote(input, { stats: { Paragraphs: paragraphs }, files: [download('document.docx', bytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')], note: 'Keeps the structure: headings, paragraphs, lists, tables, links, bold, italic and code. Pictures are written as their description and address.' }, context);
});
tools['read-aloud'] = tool('Read text aloud with the browser speech engine (system voices stay on device).', [], null, { widget: 'speech' });
// ---- Recipe amounts ----

const fractionSigns = { '½': 1 / 2, '⅓': 1 / 3, '⅔': 2 / 3, '¼': 1 / 4, '¾': 3 / 4, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6, '⅐': 1 / 7, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅑': 1 / 9, '⅒': 1 / 10 };
const sign = `[${Object.keys(fractionSigns).join('')}]`;
// What stands between a whole number and its fraction, as in "1 and 1/2".
const fractionJoint = '\\s*[&+]\\s*|\\s+(?:and|und|et|y|e)\\s+';
// "1 and a half"
const andPart = '\\s+and\\s+a\\s+(?:half|third|quarter)(?!\\p{L})', spokenParts = { half: 1 / 2, third: 1 / 3, quarter: 1 / 4 };
// "1 1/2", "1-1/2", "1 & 1/2", "1½", "3/4", "½", "1,000", "1.5", "1,5", ".5" and "12".
const amount = `(?:\\d+${andPart}|\\d+(?:${fractionJoint}|\\s+|-)\\d+[/⁄]\\d+|\\d+(?:${fractionJoint}|\\s*)${sign}|\\d+[/⁄]\\d+|${sign}|[1-9]\\d{0,2}(?:(?:,\\d{3})+(?:\\.\\d+)?|(?:[\\u00a0\\u2009\\u202f]\\d{3}| 000)+(?![\\d]))|\\d*\\.\\d+|\\d+,\\d+|\\d+)`;
// Units that may follow without a space, as in "200g". Temperatures, percentages and sizes of pans are not amounts.
const unitWord = '(?:kg|kilos?|kilograms?|mg|milligrams?|g|gr|grams?|lbs?|pounds?|oz|ounces?|fl\\.? ?oz|ml|millilit(?:er|re)s?|cl|centilit(?:er|re)s?|dl|decilit(?:er|re)s?|l|lit(?:er|re)s?|tsps?|teaspoons?|tbsps?|tbs|tablespoons?|cups?|c|pts?|pints?|qts?|quarts?|gal|gallons?|sticks?|el|tl|г|гр|кг|мг|мл|л|шт)(?![\\p{L}\\p{N}])';
// Times, temperatures and sizes, which stay the same when more is cooked. "2 minute steaks" and "2 day-old rolls" are amounts, and so is "20 dag".
const timeWord = 'mins?|minut(?:e|es|en|os?|i)(?!\\s+steaks?(?!\\p{L}))|h(?:\\d{1,2})?|hrs?|hours?|std|stunden?|heures?|horas?|or[ae]|uur|uren|secs?|seconds?|sek|sekunden?|secondes?|segundos?|second[oi]|days?|nights?|weeks?|tagen?|wochen?|jours?|semaines?|d[ií]as?|semanas?|giorn[oi]|dagen|months?|years?|monat(?:en?)?|jahren?|mois|mes(?:es|[ei])?|maand(?:en)?|мин|минут[аы]?|час(?:а|ов)?|сек|секунд[аы]?|день|дн(?:я|ей)|месяц(?:а|ев)?';
// "350 F", but not "2 c", which are cups
const degrees = '(?:deg(?:rees?|\\.)?|grad|degr[ée]s|graden|grados?|gradi|graus?|градус(?:а|ов)?|(?<=(?<![\\d.,/⁄])[1-9]\\d{1,2}\\s?)f|(?<=(?<![\\d.,/⁄])(?:[6-9]\\d|[1-3]\\d\\d)\\s?)c)';
const pan = '(?:(?:sauce|frying )?pan|tin|tray|skillet|mou?ld|casserole|ramekin|(?:baking|cookie) sheet|dish(?=es)|(?:baker|pyrex)(?=s?\\s*(?:$|[,;(])))(?:e?s)?|dish';
// Other things that have two sides. "30 x 40 cm sheet of foil" is the size of one.
const flat = '(?:sheet|rectangle|oblong)s?|piece|strip|slab|length|square(?=\\s+of\\s)|(?:\\p{L}*(?:backpapier|folie|rechteck)|paper|foil|parchment|pastry|dough)(?=\\s*(?:$|[,;(]))';
const sizeWord = `inch(?:es)?|in\\.|in(?=\\s+(?:round|square|deep|cake|pie|tart|loaf|baking|spring|pan|tin|dish|skillet|piece)|(?:\\s+[\\p{L}-]+){0,2}\\s+(?:${pan}|${flat})(?!\\p{L})|\\s*(?:[x×-]|(?:by|to|or)\\s)\\s*\\d|\\s*\\(\\s*\\d)|cm|mm|(?:centi|milli)met(?:er|re)s?|zoll|pouces?|pulgadas?|pollic[ei]|см|мм`;
const wordEnd = '(?![\\p{L}\\p{M}\\p{N}]|[- ]old(?!\\p{L}))';
// An inch sign, and not the start of a quoted word as in 2 "large" eggs
const quoted = '(?!(?:x|by|to|or)\\s?\\d)[\\p{L}\\p{N}].*';
const inchSign = `["″”](?!${quoted}["″”])|''(?!${quoted}'')`;
const wideTime = '分(?:钟|鐘|間)?(?!の)|小时|小時|時間|秒|[个個か]月|ヶ月|분(?!의)|시간|개월|นาที|ชั่วโมง|[°º℃℉度도]|องศา', wideSize = '厘米|公分|センチ';
const size = `(?:-?(?:${sizeWord})${wordEnd}|${inchSign}|${wideSize})`;
// In "2x eggs" the x belongs to the number, in "9x13" it does not.
const unit = `(?:${unitWord}|x(?![\\p{L}\\p{N}]| ?\\d)|(?=[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Hangul}\\p{Script=Thai}]))`;
// The x in "2x400g cans" and "2x20cm tins"
const piecesOf = `x(?=\\s?${amount}(?:[\\s-]?${unitWord}|\\s?${size}))`;
// What stands between the two amounts of a range.
const rangeJoint = '\\s*(?:[-‒–—―~〜]|(?:to|or|oder|ou|o|bis|à|a\\u0300)(?![\\p{L}]))\\s*|\\s+a\\s+';
const lineStart = '^(\\s*(?:[-*•‣▪◦]\\s+)?)';
// Also a range: "10 to 12 minutes"
const timeOrSizeLine = once(() => new RegExp(`${lineStart}${amount}(?:(?:(?:${rangeJoint}|\\s?[x×]\\s?)${amount}){0,4}\\s?(?:-?(?:${timeWord}|${degrees})${wordEnd}|${wideTime})|(?:(?:${rangeJoint})${amount}){0,4}\\s?${size})`, 'iu'));
// The sides of a pan, as in "20 x 30 cm dish", or a number of pieces and their size, as in "4 x 25 cm tortillas"
const sideJoint = '\\s?[x×]\\s?|[\\s-]+by[\\s-]+';
const sidesLine = once(() => new RegExp(`${lineStart}(${amount})(?:(?:${rangeJoint})${amount}){0,4}(?:${sideJoint})(${amount})(?:(?:${rangeJoint}|${sideJoint})${amount}){0,4}(?:\\s?(${size}))?(.*)$`, 'iu'));
const panName = once(() => new RegExp(`(?<![\\p{L}-])(?:(${pan})|(\\p{L}*(?:form|blech|vorm)(?:en?|er)?|(?:moule|plat|plaque|molde|bandeja|fuente)s?|tegli[ae]|stamp[oi]|форм[аыу]|противень)|(?:cake|loaf|rectangle|square)(?=\\P{L}*$))(?![\\p{L}-])`, 'iu'));
const flatName = once(() => new RegExp(`(?<![\\p{L}-])(?:${flat})(?![\\p{L}-])`, 'iu'));
// What follows such a word is no part of the name: "tortillas for the pan", "skewers in a dish"
const nameEnd = once(() => new RegExp(`[,;]|(?<![\\p{L}\\p{M}-])(?:for|in(?:to|side|s)?|on(?:to)?|to|from|with|per|under|over|around|an?|the|this|that|your|each|its|für|im|auf|zum|zur|pour|dans|sur|para|en)(?![\\p{L}\\p{M}-])`, 'iu'));
const unitStart = once(() => new RegExp(`^[\\s-]?${unitWord}`, 'iu'));
function panSides(line) {
  const [, , first, second, unit = '', rest] = line.match(sidesLine()) ?? [];
  if (!first || !unit && unitStart().test(rest)) return false;
  const whole = rest.replace(/\([^()]*\)/g, ' '), end = whole.search(nameEnd()), name = end < 0 ? whole : whole.slice(0, end);
  const known = name.match(panName()), other = known ? null : name.match(flatName());
  if (!known && !other && /[\p{L}\p{N}]/u.test(unit ? name : whole)) return false;
  // Ramekins have one measure, and so have balls of dough. The first number says how many there are.
  const several = other ? /[^\Ws]s(?!\p{L})/iu.test(name.split(/\sof\s/i)[0]) : /s$/i.test(known?.[1] ?? '');
  const twoSided = /(?:sheet|rectangle|oblong|piece|strip|slab|length)s/i.test(name) || first === second && /squares/i.test(name);
  if (/^ramekins/i.test(known?.[1] ?? '') || other && several && !twoSided) return false;
  const inches = unit ? /in|["″”']|zoll|pouce|pulg|poll/i.test(unit) : parseAmount(second) < 20;
  const [side, next] = [first, second].map(token => parseAmount(token) * (inches ? 2.54 : /^-?(?:mm|milli|мм)/i.test(unit) ? .1 : 1));
  // Nobody bakes in a pan with a side below 10 cm. "6 x 15 cm tins" and "12 x 8 cm tins" are numbers of small ones.
  return side >= 20 || side >= 10 && (!several || !inches && next >= side);
}
const amountLine = once(() => new RegExp(`${lineStart}(${amount})(?:(${rangeJoint})(${amount}))?(?=$|\\s(?!\\s*[%°])|\\(|;|\\+(?=\\s|$)|,(?!\\d)|${unit}|${piecesOf})(.*)$`, 'iu'));
// A range that repeats the unit, as in "200 g to 250 g". The first unit is part of what stands between the amounts.
const unitRangeLine = once(() => new RegExp(`${lineStart}(${amount})(\\s?${unitWord}\\.?(?:${rangeJoint}))(${amount})(?=\\s?${unitWord})(.*)$`, 'iu'));
// A range with the unit behind its first number only, as in "1 cup to 2", or with a thing behind both, as in "1 egg to 2 eggs".
// A word behind the second number may say something else: "1 cup to 4 people", "10 g to 12 minutes".
const spokenJoint = rangeJoint.replace('[-‒–—―~〜]|', '').replace('^\\s*', '');
const openRangeLine = new RegExp(`${lineStart}(${amount})(\\s?${unitWord}\\.?(?:${spokenJoint}))(${amount})(?=\\s*(?:$|[(;]|[,.](?!\\d)))(.*)$`, 'iu');
const word = "\\p{L}[\\p{L}\\p{M}'’-]*";
const thingRangeLine = new RegExp(`${lineStart}(${amount})(\\s+(${word}(?:\\s+${word}){0,2}?)(?:${spokenJoint}|\\s+[-‒–—―]\\s+))(${amount})(?=\\s+${word})(.*)$`, 'iu');
const laterRange = new RegExp(`[\\p{L}\\p{M}).](?:${spokenJoint}|\\s+[-‒–—―]\\s+)(?:${amount})(?![\\p{L}\\p{N}]|\\s*[%°])`, 'iu');
// "egg" and "eggs", "large clove" and "large cloves", "Ei" and "Eier" are the same thing.
function sameThing(before, after) {
  const names = before.toLowerCase().split(/\s+/), next = after.trim().toLowerCase().split(/[\s,;(]+/);
  return names.every((name, i) => {
    const other = next[i] ?? '', shorter = Math.min(name.length, other.length);
    return name === other || i === names.length - 1 && shorter > 1 && Math.abs(name.length - other.length) < 4 && name.slice(0, Math.max(2, shorter - 1)) === other.slice(0, Math.max(2, shorter - 1));
  });
}
// What follows shows that only a part of an amount was read: a fraction, as in "1 1/2-pound", or the end of a range.
const cutShort = once(() => new RegExp(`^(?:\\s*[/⁄]\\s*\\d|\\s*(?:(?:${fractionJoint})\\s*|-\\s*)?(?:\\d+\\s*[/⁄]\\s*\\d|${sign})|${andPart}|(?:${rangeJoint})[\\s-]*(?:\\d|${sign}))`, 'iu'));
const laterAmount = once(() => new RegExp(`(?<![\\p{L}\\p{N}])(?:${amount})\\s?${unit}`, 'iu'));
function parseAmount(token) {
  let match = token.match(new RegExp(`^(\\d+)${andPart}$`, 'iu'));
  if (match) return Number(match[1]) + spokenParts[token.match(/(?<!\p{L})\p{L}+$/u)[0].toLowerCase()];
  match = token.match(new RegExp(`^(\\d*)(?:${fractionJoint}|\\s*)(${sign})$`, 'iu'));
  if (match) return Number(match[1]) + fractionSigns[match[2]];
  match = token.match(new RegExp(`^(?:(\\d+)(${fractionJoint}|\\s+|-))?(\\d+)[/⁄](\\d+)$`, 'iu'));
  if (match) {
    const [, whole = '0', joint, top, bottom] = match;
    // "1-1/2" and "1 and 1/2" are one and a half. A larger fraction behind such a joint is something else.
    return !Number(bottom) || joint?.trim() && Number(top) >= Number(bottom) ? null : Number(whole) + top / bottom;
  }
  return Number(/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(token) || /\s/.test(token) ? token.replace(/[,\s]/g, '') : token.replace(',', '.'));
}
const kitchenFractions = [[0, 1], [1, 8], [1, 4], [1, 3], [3, 8], [1, 2], [5, 8], [2, 3], [3, 4], [7, 8], [1, 1]];
const mixed = (whole, top, bottom) => !top ? String(whole) : whole ? `${whole} ${top}/${bottom}` : `${top}/${bottom}`;
// Writes a scaled amount in the style of the original: decimals stay decimals, and a fraction stays exact while the number
// below its line is at most 16. Everything else becomes a kitchen fraction when one is within 1.5 percent. An amount
// above zero is never written as 0.
function formatAmount(value, original) {
  if (!(value > 0)) return '0';
  if (/[/⁄]/.test(original) || new RegExp(sign, 'u').test(original)) for (let bottom = 1; bottom <= 16; bottom++) {
    const top = Math.round(value * bottom);
    if (top && Math.abs(value * bottom - top) < 1e-9 * top) return mixed(Math.floor(top / bottom), top % bottom, bottom);
  }
  const grouped = original.match(/^[1-9]\d{0,2}([,\u00a0\u2009\u202f ])\d{3}/)?.[1];
  const comma = !grouped && /^\d*,\d+$/.test(original);
  const decimal = comma || /\.\d/.test(original);
  if (!decimal) {
    const whole = Math.floor(value), rest = value - whole;
    const [top, bottom] = kitchenFractions.reduce((best, next) => Math.abs(rest - next[0] / next[1]) < Math.abs(rest - best[0] / best[1]) ? next : best);
    if (Math.abs(rest - top / bottom) <= Math.min(.03, value * .015)) {
      const number = top === bottom ? whole + 1 : whole;
      const written = grouped ? number.toLocaleString('en-US').replaceAll(',', grouped) : number;
      return mixed(written, top === bottom ? 0 : top, bottom);
    }
  }
  const places = decimal ? 1000 : 100;
  const rounded = value >= 1 ? Math.round(value * places) / places : Number(value.toPrecision(decimal ? 3 : 2));
  if (grouped) return rounded.toLocaleString('en-US').replaceAll(',', grouped);
  return comma ? String(rounded).replace('.', ',') : String(rounded);
}
tools['recipe-scaler'] = tool('Scale ingredient quantities in a recipe by a factor, keeping fractions exact.', [text('recipe', 'Ingredients, one per line', '3/4 cup sugar\n1 1/2 cups flour\n2 eggs\n½ tsp salt'), number('factor', 'Scale factor', 2, { min: 0.01, max: 100, step: 'any' })], async ({ recipe, factor }) => {
  await needPdfText();
  const scale = token => {
    const value = parseAmount(token);
    return value === null || !Number.isFinite(value) ? null : formatAmount(value * factor, token);
  };
  let scaled = 0;
  const skipped = [], fixed = [], partly = [], tooLong = [];
  const out = lines(recipe).map(typed => {
    // Names in a column can stand far behind their amounts. Such spaces are read as 29 of them and written as they were.
    const wide = [], line = typed.trimEnd().replace(/(?<!\s)\s{29,}/g, spaces => { wide.push(spaces); return spaces.slice(0, 29); });
    const asTyped = part => part.replace(/\s{29}/g, () => wide.shift());
    if (line.length > 2000) { tooLong.push(line.trim()); return typed; }
    if (timeOrSizeLine().test(line) || panSides(line)) { fixed.push(line.trim()); return typed; }
    let match = line.match(unitRangeLine()) ?? line.match(openRangeLine);
    if (!match) {
      const [, start, first, joint, thing, second, rest] = line.match(thingRangeLine) ?? [];
      match = thing && sameThing(thing, rest) ? [line, start, first, joint, second, rest] : line.match(amountLine());
    }
    const [, start, first, joint, second, rest] = match ?? [];
    const one = match && scale(first), two = match && second && scale(second);
    // "1 - 1/2 cups" is one and a half written with spaces, and no range.
    const backwards = second && /^\s*[-‒–—―]\s*$/.test(joint) && parseAmount(second) < 1 && parseAmount(first) >= 1;
    if (!match || one === null || second && two === null || backwards || cutShort().test(rest)) {
      // Numbered steps of the method are not named.
      if (new RegExp(`\\d|${sign}`, 'u').test(line) && !/^\s*\d+[.)]\s/.test(typed)) skipped.push(line.trim());
      return typed;
    }
    scaled++;
    if (laterAmount().test(rest) || laterRange.test(rest)) partly.push(line.trim());
    const [begin, , between, , end] = [start, first, joint ?? '', second ?? '', rest].map(asTyped);
    return begin + one + (second ? between + two : '') + end + typed.slice(typed.trimEnd().length);
  });
  const list = found => found.slice(0, 3).map(line => `“${line.length > 40 ? beginning(line, 40) + '…' : line}”`).join(', ') + (found.length > 3 ? ` and ${found.length - 3} more` : '');
  const unscaled = skipped.length + fixed.length + tooLong.length;
  const note = [
    fixed.length && `Not scaled, because a time, a temperature or a size stays the same: ${list(fixed)}.`,
    skipped.length && `Not scaled, because no amount at the start of the line was recognised: ${list(skipped)}.`,
    tooLong.length && `Not scaled, because a line can have at most 2,000 characters: ${list(tooLong)}.`,
    partly.length && `Only the first amount was scaled in ${list(partly)}. Check the others.`,
  ].filter(Boolean).join(' ');
  return { stats: { Scaled: scaled, ...(unscaled ? { 'Not scaled': unscaled } : {}) }, text: out.join('\n'), note: note || undefined };
});
