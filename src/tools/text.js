import { text, field, number, choice, toggle, files, tool, lines, utf8, download, basename } from './schema.js';

export const tools = {};
const input = text();
const words = input => input.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) || [];
const tokens = input => words(input.replace(/([a-z\d])([A-Z])/g, '$1 $2').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2'));
const cap = word => word.charAt(0).toLocaleUpperCase() + word.slice(1);
const sentence = input => input.toLocaleLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_, separator, char) => separator + char.toLocaleUpperCase());
const styles = {
  'camel-case': input => tokens(input).map((word, i) => i ? cap(word.toLowerCase()) : word.toLowerCase()).join(''),
  'pascal-case': input => tokens(input).map(word => cap(word.toLowerCase())).join(''),
  'snake-case': input => tokens(input).join('_').toLowerCase(),
  'kebab-case': input => tokens(input).join('-').toLowerCase(),
  'constant-case': input => tokens(input).join('_').toUpperCase(),
  'dot-case': input => tokens(input).join('.').toLowerCase(),
  'path-case': input => tokens(input).join('/').toLowerCase(),
  lowercase: input => input.toLocaleLowerCase(),
  uppercase: input => input.toLocaleUpperCase(),
  'title-case': input => input.toLocaleLowerCase().replace(/\p{L}[\p{L}\p{M}]*/gu, cap),
  'sentence-case': sentence,
  'slug-generator': input => input.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+/gu)?.join('-') || '',
};
for (const [id, run] of Object.entries(styles)) {
  tools[id] = tool(`Convert text to ${id.replaceAll('-', ' ')}.`, [input], ({ input }) => run(input), { live: true });
}
tools['case-converter'] = tool('Switch between common writing and identifier cases.', [input, choice('style', 'Case', Object.keys(styles))], ({ input, style }) => styles[style](input), { live: true });

function count(value) {
  const n = words(value).length;
  return {
    Words: n, Characters: [...value].length, 'Without spaces': [...value.replace(/\s/g, '')].length,
    Sentences: value.trim().split(/(?<=[.!?])\s+/).filter(Boolean).length,
    Paragraphs: value.trim().split(/\n\s*\n/).filter(Boolean).length,
    Lines: value ? lines(value).length : 0, Bytes: utf8(value).length,
    'Reading time': `${Math.ceil(n / 230)} min`, 'Speaking time': `${Math.ceil(n / 135)} min`,
  };
}
for (const [id, keys] of Object.entries({
  'word-counter': ['Words', 'Characters', 'Sentences', 'Reading time'],
  'character-counter': ['Characters', 'Without spaces', 'Bytes'],
  'reading-time': ['Words', 'Reading time', 'Speaking time'],
  'sentence-counter': ['Sentences', 'Words'],
  'paragraph-counter': ['Paragraphs', 'Sentences', 'Words'],
  'line-counter': ['Lines', 'Words'],
  'text-analyzer': Object.keys(count('')),
})) {
  tools[id] = tool(`Measure ${keys.map(key => key.toLowerCase()).join(', ')}.`, [input], ({ input }) => {
    const stats = count(input);
    return { stats: Object.fromEntries(keys.map(key => [key, stats[key]])) };
  }, { live: true });
}

const transforms = {
  'remove-duplicate-lines': ['Keep one copy of each line.', value => [...new Set(lines(value))].join('\n')],
  'reverse-lines': ['Reverse the order of lines.', value => lines(value).reverse().join('\n')],
  'remove-empty-lines': ['Remove blank and whitespace-only lines.', value => lines(value).filter(line => line.trim()).join('\n')],
  'trim-whitespace': ['Trim whitespace from the edges of each line.', value => lines(value).map(line => line.trim()).join('\n')],
  'remove-extra-spaces': ['Collapse repeated horizontal whitespace.', value => value.replace(/[\t ]+/g, ' ')],
  'strip-html-tags': ['Extract readable text from HTML markup.', value => new DOMParser().parseFromString(value, 'text/html').body.textContent],
  'line-numbers': ['Prefix every line with its line number.', value => lines(value).map((line, i) => `${i + 1}  ${line}`).join('\n')],
  'whitespace-visualizer': ['Reveal spaces, tabs, and line endings.', value => value.replaceAll(' ', '·').replaceAll('\t', '⇥').replaceAll('\r', '␍').replaceAll('\n', '↵\n')],
  'smart-quotes': ['Replace typographic quotes and apostrophes with straight ones.', value => value.replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"')],
  'shuffle-lines': ['Randomize the order of lines.', value => {
    const result = lines(value);
    for (let i = result.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result.join('\n');
  }],
  'extract-urls': ['Collect web links from text.', value => [...new Set(value.match(/https?:\/\/[^\s<>"']+/gi) || [])].map(url => url.replace(/[.,;!?)]*$/, '')).join('\n')],
  'extract-emails': ['Collect email addresses from text.', value => [...new Set(value.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || [])].join('\n')],
  'extract-hashtags': ['Collect hashtags from text.', value => [...new Set(value.match(/#[\p{L}\p{N}_]+/gu) || [])].join('\n')],
  'extract-mentions': ['Collect usernames marked with @.', value => [...new Set((value.match(/(?:^|\s)@[\p{L}\p{N}_.]+/gu) || []).map(value => value.trim()))].join('\n')],
  'extract-numbers': ['Collect signed numbers and decimals.', value => (value.match(/[+-]?(?:\d+(?:\.\d+)?|\.\d+)/g) || []).join('\n')],
  'extract-phone-numbers': ['Collect phone-like strings from text.', value => (value.match(/(?:\+?\d[\d(). -]{6,}\d)/g) || []).filter(value => value.replace(/\D/g, '').length >= 7).join('\n')],
  'markdown-link-extractor': ['Collect link text and destinations from Markdown.', value => Array.from(value.matchAll(/(?<!!)\[([^\]]+)\]\(([^)]+)\)/g), match => `${match[1]}\t${match[2]}`).join('\n')],
};
for (const [id, [description, run]] of Object.entries(transforms)) tools[id] = tool(description, [input], ({ input }) => run(input), { live: id !== 'shuffle-lines' });
tools['sort-lines'] = tool('Sort lines alphabetically, numerically or by length.', [input, choice('sort', 'Sort by', ['Natural', 'Alphabetical', 'Length']), toggle('reverse', 'Descending')], ({ input, sort, reverse }) => {
  const result = lines(input).sort((a, b) => sort === 'Length' ? a.length - b.length : a.localeCompare(b, undefined, { numeric: sort === 'Natural' }));
  return (reverse ? result.reverse() : result).join('\n');
}, { live: true });
tools['text-cleaner'] = tool('Trim, deduplicate, remove blanks and sort lines.', [input, toggle('trim', 'Trim lines', true), toggle('blank', 'Remove blank lines', true), toggle('unique', 'Remove duplicates'), toggle('sort', 'Sort lines')], ({ input, trim, blank, unique, sort }) => {
  let result = lines(input);
  if (trim) result = result.map(line => line.trim());
  if (blank) result = result.filter(line => line.trim());
  if (unique) result = [...new Set(result)];
  if (sort) result.sort((a, b) => a.localeCompare(b));
  return result.join('\n');
}, { live: true });
tools['find-replace'] = tool('Find literal text and replace every occurrence.', [input, field('find', 'Find'), field('replace', 'Replace with')], ({ input, find, replace }) => find ? input.replaceAll(find, () => replace) : input, { live: true });
tools['duplicate-word-finder'] = tool('Count repeated words without regard to case.', [input], ({ input }) => repetitions(words(input.toLocaleLowerCase()), 1), { live: true });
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
tools['lorem-ipsum'] = tool('Generate placeholder paragraphs for a layout.', [number('count', 'Paragraphs', 3, { min: 1, max: 100 })], ({ count }) => Array.from({ length: count }, () => lorem).join('\n\n'));
const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const mapAlphabet = (value, alphabet) => {
  const chars = [...alphabet];
  return Array.from(value, char => chars[abc.indexOf(char)] || char).join('');
};
const range = (first, count) => Array.from({ length: count }, (_, i) => String.fromCodePoint(first + i)).join('');
const fancy = {
  'Bold': value => mapAlphabet(value, range(0x1d400, 52) + range(0x1d7ce, 10)),
  'Italic': value => mapAlphabet(value, range(0x1d434, 52)).replaceAll(String.fromCodePoint(0x1d455), 'ℎ'),
  'Cursive': value => mapAlphabet(value, range(0x1d4d0, 52)),
  'Strikethrough': value => Array.from(value, char => /\s/.test(char) ? char : char + '\u0336').join(''),
  'Upside down': value => [...mapAlphabet(value.toLowerCase(), 'ABCDEFGHIJKLMNOPQRSTUVWXYZɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz0ƖᄅƐㄣϛ9ㄥ86')].reverse().join(''),
  'Small caps': value => mapAlphabet(value.toLowerCase(), 'ABCDEFGHIJKLMNOPQRSTUVWXYZᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'),
  'Bubble': value => mapAlphabet(value, range(0x24b6, 52) + '⓪' + range(0x2460, 9)),
};
for (const [id, style] of Object.entries({
  'bold-text-generator': 'Bold', 'italic-text-generator': 'Italic', 'cursive-text-generator': 'Cursive',
  'strikethrough-text': 'Strikethrough', 'upside-down-text': 'Upside down', 'small-caps-text': 'Small caps', 'bubble-text': 'Bubble',
})) tools[id] = tool(`Apply ${style.toLowerCase()} Unicode lettering.`, [input], ({ input }) => fancy[style](input), { live: true });
tools['fancy-text-generator'] = tool('Convert letters into alternate Unicode styles.', [input, choice('style', 'Style', Object.keys(fancy))], ({ input, style }) => fancy[style](input), { live: true });
tools['fancy-to-plain-text'] = tool('Normalize styled Unicode letters and remove strike marks.', [input], ({ input }) => input.normalize('NFKC').replaceAll('\u0336', ''), { live: true });

export async function renderMarkdown(source, { links = false } = {}) {
  const [{ marked }, { default: purifier }] = await Promise.all([import('marked'), import('dompurify')]);
  return purifier.sanitize(await marked.parse(source), { FORBID_TAGS: ['style', 'img', 'iframe', 'form', 'svg', 'math'], FORBID_ATTR: [...(links ? [] : ['href']), 'src', 'srcset', 'style'] });
}
const markdownFields = [text('input', 'Markdown', '# Hello\n\nWrite **Markdown** here.'), files('.md,.markdown,.txt', false, 'Open Markdown file')];
for (const id of ['markdown-editor', 'markdown-preview', 'markdown-to-html']) {
  tools[id] = tool('Render Markdown and export a standalone HTML document.', markdownFields, async ({ input, files }) => {
    const source = files.length ? await files[0].text() : input;
    const exported = await renderMarkdown(source, { links: true });
    const html = await renderMarkdown(source);
    const titleText = (source.match(/^#\s+(.+)$/m)?.[1] || '').trim() || (files.length ? basename(files[0].name).replace(/\.[^.]+$/, '') : 'LocalKit document');
    const standalone = '<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>' + xmlEscape(titleText) + '</title>\n<style>body{font-family:system-ui,sans-serif;max-width:760px;margin:40px auto;padding:0 20px;line-height:1.6;color:#17201a;background:#fdfefb}h1,h2,h3{line-height:1.25}code{background:#eef1ea;padding:.15em .35em;border-radius:4px}pre{background:#101512;color:#e8f2e4;padding:14px 16px;border-radius:8px;overflow:auto}pre code{background:none;padding:0;color:inherit}table{border-collapse:collapse}td,th{border:1px solid #ccd4c6;padding:6px 10px}blockquote{border-left:4px solid #b9c9ae;margin-left:0;padding-left:14px;color:#43503f}img{max-width:100%}a{color:#2f5d3a}</style>\n</head>\n<body>\n' + exported + '\n</body>\n</html>\n';
    return { html, ...(id === 'markdown-to-html' ? { text: exported } : {}), files: [download(files.length ? basename(files[0].name).replace(/\.[^.]+$/, '') + '.html' : 'document.html', standalone, 'text/html')] };
  }, { live: true });
}
tools['html-to-markdown'] = tool('Convert headings, lists, links and tables into Markdown.', [input], async ({ input }) => {
  const { default: Turndown } = await import('turndown');
  return new Turndown({ headingStyle: 'atx', codeBlockStyle: 'fenced' }).turndown(input);
});
tools['markdown-formatter'] = tool('Format Markdown consistently using Prettier.', [input], async ({ input }) => {
  const [prettier, markdown] = await Promise.all([import('prettier/standalone'), import('prettier/plugins/markdown')]);
  return prettier.format(input, { parser: 'markdown', plugins: [markdown] });
});
tools['markdown-toc'] = tool('Build a linked table of contents from Markdown headings.', [input], ({ input }) => {
  const counts = new Map();
  return lines(input).filter(line => /^#{1,6}\s/.test(line)).map(line => {
    const [, hashes, title] = line.match(/^(#+)\s+(.*?)\s*#*$/);
    const slug = styles['slug-generator'](title);
    const count = counts.get(slug) || 0;
    counts.set(slug, count + 1);
    return '  '.repeat(hashes.length - 1) + `- [${title}](#${slug}${count ? '-' + count : ''})`;
  }).join('\n');
});
export const diffTool = tool('Compare two versions and see additions and removals.', [text('before', 'Original'), text('after', 'Changed'), choice('mode', 'Compare by', ['Lines', 'Words', 'Characters'])], async ({ before, after, mode }) => {
  const diff = await import('diff');
  const parts = ({ Lines: diff.diffLines, Words: diff.diffWordsWithSpace, Characters: diff.diffChars })[mode](before, after);
  return { diff: parts, stats: { Added: parts.filter(part => part.added).reduce((sum, part) => sum + part.count, 0), Removed: parts.filter(part => part.removed).reduce((sum, part) => sum + part.count, 0) } };
});
for (const id of ['text-diff', 'diff-checker', 'markdown-diff']) tools[id] = diffTool;

tools['text-redactor'] = tool('Replace common identifiers and specified names with redaction markers.', [input, field('names', 'Names to remove (comma-separated)'), toggle('emails', 'Email addresses', true), toggle('phones', 'Phone numbers', true), toggle('cards', 'Card number patterns', true)], ({ input, names, emails, phones, cards }) => {
  let output = input;
  for (const name of names.split(',').map(name => name.trim()).filter(Boolean)) output = output.replaceAll(name, '[redacted]');
  if (emails) output = output.replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[email]');
  if (cards) output = output.replace(/\b(?:\d[ -]?){12,18}\d\b/g, '[card]');
  if (phones) output = output.replace(/\+?\b\d[\d(). -]{7,}\d\b/g, '[phone]');
  return output;
}, { live: true });

tools['character-metrics'] = tool('Count graphemes, code points, UTF-16 units, and UTF-8 bytes.', [input], ({ input: value }) => {
  const graphemes = typeof Intl !== 'undefined' && Intl.Segmenter ? [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(value)].length : [...value].length;
  const codePoints = [...value].length;
  const utf8Bytes = utf8(value).length;
  return { stats: { Graphemes: graphemes, 'Code points': codePoints, 'UTF-16 units': value.length, 'UTF-8 bytes': utf8Bytes, Words: words(value).length, Lines: value ? value.split('\n').length : 0, 'Surrogate pairs': codePoints < value.length ? (value.length - codePoints) : 0 } };
}, { live: true });
const invisibleRanges = [
  [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x2064], [0xfeff, 0xfeff], [0x00ad, 0x00ad], [0x180e, 0x180e], [0xfff9, 0xfffb],
];
const invisibleName = code => ({
  0x200b: 'Zero width space', 0x200c: 'Zero width non-joiner', 0x200d: 'Zero width joiner (ZWJ)', 0x200e: 'Left-to-right mark', 0x200f: 'Right-to-left mark',
  0x202a: 'LRE bidi control', 0x202b: 'RLE bidi control', 0x202c: 'PDF bidi control', 0x202d: 'LRO bidi control', 0x202e: 'RLO bidi control (Trojan Source)',
  0x2060: 'Word joiner', 0xfeff: 'Byte order mark', 0x00ad: 'Soft hyphen',
}[code] || ('Format character (category Cf)'));
tools['invisible-char-inspector'] = tool('Find invisible and format characters, and download a cleaned copy.', [input], ({ input: value }) => {
  const rows = [];
  [...value].forEach((char, index) => {
    const code = char.codePointAt(0);
    const invisible = invisibleRanges.some(([lo, hi]) => code >= lo && code <= hi) || (code < 32 && !['\n', '\r', '\t'].includes(char));
    if (invisible) rows.push([index, 'U+' + code.toString(16).toUpperCase().padStart(4, '0'), invisibleName(code), code < 32 ? 'Control' : 'Format/Other']);
  });
  const cleaned = [...value].filter(char => {
    const code = char.codePointAt(0);
    return !(invisibleRanges.some(([lo, hi]) => code >= lo && code <= hi));
  }).join('');
  return { stats: { Characters: [...value].length, Invisible: rows.length }, table: rows.length ? { headers: ['Position', 'Code point', 'Name', 'Kind'], rows } : undefined, text: cleaned, files: rows.length ? [download('cleaned.txt', cleaned, 'text/plain')] : [] };
}, { live: true });
tools['unicode-normalizer'] = tool('Compare NFC, NFD, NFKC, and NFKD forms of text.', [input], ({ input: value }) => {
  const forms = ['NFC', 'NFD', 'NFKC', 'NFKD'].map(form => [form, value.normalize(form)]);
  const rows = forms.map(([form, text]) => [form, [...text].length, text === value ? 'Same as input' : 'Different']);
  return { stats: { Input: [...value].length }, table: { headers: ['Form', 'Code points', 'Result'], rows }, text: forms.map(([form, text]) => form + ':\n' + text).join('\n\n') };
}, { live: true });
function countSyllables(word) {
  const cleaned = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!cleaned) return 0;
  if (cleaned.length <= 3) return 1;
  const groups = cleaned.replace(/(?:[^aeiouy]e|e)$/, '').match(/[aeiouy]+/g);
  return Math.max(1, groups ? groups.length : 1);
}
tools['readability-scorer'] = tool('Estimate Flesch reading ease, grade level, and sentence stats (heuristic syllables).', [input], ({ input: value }) => {
  const wordList = words(value);
  const sentences = (value.match(/[.!?]+/g) || []).length || (wordList.length ? 1 : 0);
  const syllables = wordList.reduce((sum, word) => sum + countSyllables(word), 0);
  const wordsPerSentence = sentences ? wordList.length / sentences : 0;
  const syllablesPerWord = wordList.length ? syllables / wordList.length : 0;
  const ease = 206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord;
  const grade = 0.39 * wordsPerSentence + 11.8 * syllablesPerWord - 15.59;
  const complex = wordList.filter(word => countSyllables(word) >= 3).length;
  const fog = sentences ? 0.4 * (wordsPerSentence + (wordList.length ? complex / sentences * 100 : 0)) : 0;
  return { stats: { Words: wordList.length, Sentences: sentences, Syllables: syllables, 'Words per sentence': Math.round(wordsPerSentence * 10) / 10, 'Syllables per word': Math.round(syllablesPerWord * 100) / 100, 'Flesch reading ease': Math.round(ease * 10) / 10, 'Flesch-Kincaid grade': Math.round(grade * 10) / 10, 'Gunning fog': Math.round(fog * 10) / 10 } };
}, { live: true });
const stopwords = new Set('the be to of and a in that it was for on are as with his they i at be this have from or one had by but not what all were we when your can said there use an each which she do how their if will up other about out many then them these so some her would make like into time has look two more go see no way could people my than first water been call who oil its now find long down day did get come made may part is am are was were been being have has had will would shall should can could may might must do does did done i you he she it we they me him her us them my your his its our their mine yours hers ours theirs this that these those am is are was were not no nor but and or for so yet'.split(' '));
tools['text-summarizer'] = tool('Extract the most important sentences by word frequency (offline, no AI).', [input, number('count', 'Sentences to keep', 3, { min: 1, max: 50 })], ({ input: value, count }) => {
  const sentences = value.match(/[^.!?\n]+[.!?]+|[^.!?\n]+$/gm)?.map(sentence => sentence.trim()).filter(Boolean) || [];
  if (!sentences.length) throw new Error('No sentences were found.');
  const frequencies = new Map();
  for (const word of words(value.toLowerCase())) if (!stopwords.has(word) && word.length > 2) frequencies.set(word, (frequencies.get(word) || 0) + 1);
  const scored = sentences.map((sentence, index) => {
    const tokens = words(sentence.toLowerCase()).filter(word => !stopwords.has(word));
    const score = tokens.reduce((sum, word) => sum + (frequencies.get(word) || 0), 0) / Math.max(1, tokens.length);
    return { sentence, index, score };
  });
  const chosen = [...scored].sort((a, b) => b.score - a.score).slice(0, Number(count)).sort((a, b) => a.index - b.index);
  const keywords = [...frequencies.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([word]) => word);
  return { stats: { Sentences: sentences.length, Kept: chosen.length }, text: chosen.map(item => item.sentence).join(' '), note: 'Keywords: ' + (keywords.join(', ') || 'none') };
});
tools['keyword-extractor'] = tool('Rank keywords by TF in one text, or TF-IDF across documents separated by ---DOC---.', [choice('mode', 'Mode', ['Single text (TF)', 'Multiple documents (TF-IDF)']), input, number('count', 'Keywords', 15, { min: 1, max: 100 })], ({ mode, input: value, count }) => {
  const termsOf = text => words(text.toLowerCase()).filter(word => !stopwords.has(word) && word.length > 2);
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
const extractorSpecs = [
  ['extract-dates', 'Find dates (ISO and common written forms) in text.', /(?:\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?)?\b|\b\d{1,2}[\/-]\d{1,2}[\/-]\d{2,4}\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b|\b\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+\d{4}\b)/gi, 'Date'],
  ['extract-ips', 'Extract IPv4 and IPv6 addresses from text.', /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b|\b(?:[0-9a-fA-F]{1,4}:){2,7}[0-9a-fA-F]{1,4}(?::[0-9a-fA-F]{1,4})*\b|\b::1\b|\bfe80:[^\s]*/gi, 'Address'],
  ['extract-mac-addresses', 'Extract MAC addresses from text.', /\b(?:[0-9A-Fa-f]{2}[:.-]){5}[0-9A-Fa-f]{2}\b/g, 'MAC address'],
  ['extract-uuids', 'Extract UUIDs from text.', /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, 'UUID'],
  ['extract-hex-colors', 'Extract hex color codes (#RGB, #RRGGBB, #RGBA, #RRGGBBAA) from text.', /#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b/gi, 'Color'],
];
for (const [id, description, pattern, label] of extractorSpecs) {
  tools[id] = tool(description, [input], ({ input: value }) => {
    const found = [...new Set(value.match(pattern) || [])];
    return { stats: { [label + 's found']: found.length }, table: found.length ? { headers: [label, 'Count'], rows: found.map(item => [item, value.split(item).length - 1]) } : undefined, text: found.length ? found.join('\n') : `No ${label.toLowerCase()}s were found.` };
  }, { live: true });
}
tools['bulk-replace-csv'] = tool('Apply many find-and-replace pairs (one "find => replacement" per line, or CSV pairs).', [input, text('pairs', 'Pairs, one per line', 'LocalKit => LocalKit Pro\nfast => rapid')], ({ input: value, pairs }) => {
  let output = value;
  const rows = [];
  for (const raw of lines(pairs)) {
    const line = raw.trim();
    if (!line) continue;
    const arrow = line.indexOf('=>');
    const [find, replacement] = arrow >= 0 ? [line.slice(0, arrow).trim(), line.slice(arrow + 2).trim()] : line.split(',').map(part => part.trim());
    if (!find) continue;
    const before = output;
    output = output.split(find).join(replacement ?? '');
    const count = (before.length - output.length) / Math.max(1, find.length - (replacement ?? '').length) || (before.split(find).length - 1);
    rows.push([find, replacement ?? '', Math.max(0, before.split(find).length - 1) || count]);
  }
  return { stats: { Pairs: rows.length }, table: { headers: ['Find', 'Replacement', 'Replacements'], rows }, text: output };
});
const brailleLetters = { a: '⠁', b: '⠃', c: '⠉', d: '⠙', e: '⠑', f: '⠋', g: '⠛', h: '⠓', i: '⠊', j: '⠚', k: '⠅', l: '⠇', m: '⠍', n: '⠝', o: '⠕', p: '⠏', q: '⠟', r: '⠗', s: '⠎', t: '⠞', u: '⠥', v: '⠧', w: '⠺', x: '⠭', y: '⠽', z: '⠵' };
const brailleToLetter = Object.fromEntries(Object.entries(brailleLetters).map(([letter, braille]) => [braille, letter]));
const braillePunctuation = { '.': '⠲', ',': '⠂', '?': '⠦', '!': '⠖', ':': '⠒', ';': '⠆', '-': '⠤', '(': '⠐', ')': '⠐' };
tools['braille-translator'] = tool('Translate Grade 1 English Braille (letters, digits, basic punctuation).', [choice('mode', 'Direction', ['Text to Braille', 'Braille to Text']), input], ({ mode, input: value }) => {
  if (mode === 'Braille to Text') {
    let output = '', numberMode = false;
    for (const char of value) {
      if (char === ' ') { output += ' '; numberMode = false; continue; }
      if (char === '⠼') { numberMode = true; continue; }
      const letter = brailleToLetter[char];
      if (letter) { output += numberMode && 'abcdefghij'.includes(letter) ? String('abcdefghij'.indexOf(letter) + 1) : letter; continue; }
      const punct = Object.entries(braillePunctuation).find(([, braille]) => braille === char && char !== '⠐');
      output += punct ? punct[0] : char;
    }
    return output;
  }
  let output = '', numberMode = false;
  for (const char of value.toLowerCase()) {
    if (/[0-9]/.test(char)) {
      if (!numberMode) { output += '⠼'; numberMode = true; }
      output += brailleLetters['abcdefghij'[Number(char) % 10]];
      continue;
    }
    numberMode = false;
    if (char === ' ') output += ' ';
    else if (brailleLetters[char]) output += brailleLetters[char];
    else if (braillePunctuation[char]) output += braillePunctuation[char];
    else output += '⍰';
  }
  return output;
});
const natoWords = { a: 'Alpha', b: 'Bravo', c: 'Charlie', d: 'Delta', e: 'Echo', f: 'Foxtrot', g: 'Golf', h: 'Hotel', i: 'India', j: 'Juliett', k: 'Kilo', l: 'Lima', m: 'Mike', n: 'November', o: 'Oscar', p: 'Papa', q: 'Quebec', r: 'Romeo', s: 'Sierra', t: 'Tango', u: 'Uniform', v: 'Victor', w: 'Whiskey', x: 'Xray', y: 'Yankee', z: 'Zulu' };
const natoReverse = Object.fromEntries(Object.entries(natoWords).map(([letter, word]) => [word.toLowerCase(), letter]));
tools['nato-phonetic'] = tool('Spell text with the NATO phonetic alphabet, or decode it back.', [choice('mode', 'Direction', ['Text to NATO', 'NATO to text']), input], ({ mode, input: value }) => {
  if (mode === 'NATO to text') {
    return value.toLowerCase().split(/\s+/).map(word => natoReverse[word] || word).join('');
  }
  return value.toLowerCase().split('').map(char => char === ' ' ? '/' : natoWords[char] || char).join(' ');
});
tools['markdown-table-generator'] = tool('Turn CSV or TSV into an aligned Markdown table.', [text('input', 'CSV or TSV', 'Name,City,Score\nAda,London,8\nLin,Oslo,12'), choice('delimiter', 'Delimiter', ['Auto', 'Comma', 'Tab']), toggle('header', 'First row is a header', true)], ({ input, delimiter, header }) => {
  const delimiterChar = delimiter === 'Comma' ? ',' : delimiter === 'Tab' ? '\t' : (input.split('\n')[0]?.includes('\t') ? '\t' : ',');
  const rows = lines(input).filter(line => line.trim()).map(line => line.split(delimiterChar).map(cell => cell.trim().replaceAll('|', '\\|')));
  if (!rows.length) throw new Error('Enter at least one row.');
  const width = Math.max(...rows.map(row => row.length));
  const padded = rows.map(row => [...row, ...Array(width - row.length).fill('')]);
  const widths = Array.from({ length: width }, (_, column) => Math.max(3, ...padded.map(row => row[column].length)));
  const render = row => '| ' + row.map((cell, column) => cell.padEnd(widths[column])).join(' | ') + ' |';
  const out = [render(padded[0]), '| ' + widths.map(w => '-'.repeat(w)).join(' | ') + ' |', ...padded.slice(1).map(render)];
  const text = out.join('\n') + '\n';
  return { text, files: [download('table.md', text, 'text/markdown')], stats: { Rows: rows.length - (header ? 1 : 0), Columns: width } };
});
tools['markdown-frontmatter'] = tool('Add, replace, or remove YAML frontmatter in Markdown.', [text('input', 'Markdown', '# Notes\n\nHello world.'), choice('mode', 'Mode', ['Set frontmatter', 'Remove frontmatter']), field('title', 'Title (set mode)'), field('author', 'Author (set mode)'), field('tags', 'Tags comma-separated (set mode)')], async ({ input, mode, title, author, tags }) => {
  const body = input.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  if (mode === 'Remove frontmatter') return body;
  const yaml = await import('yaml');
  const data = {};
  if (title.trim()) data.title = title.trim();
  if (author.trim()) data.author = author.trim();
  const tagList = tags.split(',').map(tag => tag.trim()).filter(Boolean);
  if (tagList.length) data.tags = tagList;
  data.date = new Date().toISOString().slice(0, 10);
  return `---\n${yaml.stringify(data)}---\n${body}`;
});
tools['html-article-extractor'] = tool('Extract the main article from a saved HTML page as Markdown.', [text('input', 'HTML', '<article><h1>Lab notes</h1><p>LocalKit runs offline.</p><p>Files stay on the device.</p></article><footer>Copyright</footer>'), files('.html,.htm', false, 'Open saved HTML file')], async ({ input, files: chosen }) => {
  const source = chosen?.[0] ? await chosen[0].text() : input;
  const doc = new DOMParser().parseFromString(source, 'text/html');
  doc.querySelectorAll('script, style, nav, footer, header, aside, form, iframe, noscript, svg, button').forEach(node => node.remove());
  const candidates = [...doc.querySelectorAll('article, main, section, div')].map(node => ({
    node,
    score: [...node.querySelectorAll('p')].reduce((sum, p) => sum + p.textContent.trim().length, 0),
  })).sort((a, b) => b.score - a.score);
  const article = candidates[0]?.score > 0 ? candidates[0].node : doc.body;
  if (!article) throw new Error('No article content was found in this HTML.');
  const TurndownService = (await import('turndown')).default;
  const { default: purifier } = await import('dompurify');
  const clean = purifier.sanitize(article.innerHTML, { USE_PROFILES: { html: true } });
  const markdown = new TurndownService({ headingStyle: 'atx' }).turndown(clean).trim() + '\n';
  return { text: markdown, files: [download('article.md', markdown, 'text/markdown')], stats: { 'Article words': words(markdown).length } };
});
tools['html-table-extractor'] = tool('Extract every table from a saved HTML page as CSV files.', [text('input', 'HTML', '<table><tr><th>Name</th><th>Score</th></tr><tr><td>Ada</td><td>8</td></tr></table>'), files('.html,.htm', false, 'Open saved HTML file')], async ({ input, files: chosen }) => {
  const source = chosen?.[0] ? await chosen[0].text() : input;
  const doc = new DOMParser().parseFromString(source, 'text/html');
  const tables = [...doc.querySelectorAll('table')];
  if (!tables.length) throw new Error('No tables were found in this HTML.');
  const escapeCell = cell => /[",\n]/.test(cell) ? '"' + cell.replaceAll('"', '""') + '"' : cell;
  const outputs = tables.map((table, index) => {
    const rows = [...table.rows].map(row => [...row.cells].map(cell => cell.textContent.replace(/\s+/g, ' ').trim()));
    const csv = rows.map(row => row.map(escapeCell).join(',')).join('\n') + '\n';
    return download(`table-${index + 1}.csv`, csv, 'text/csv');
  });
  const { packageFiles } = await import('./files.js');
  return { stats: { Tables: tables.length }, table: { headers: ['Table', 'Rows', 'Columns'], rows: tables.map((table, index) => [index + 1, table.rows.length, table.rows[0]?.cells.length || 0]) }, files: outputs.length > 1 ? [await packageFiles(outputs, 'tables')] : outputs };
});
tools['text-pagination'] = tool('Lay long text out as numbered pages in a printable PDF.', [text('input', 'Text to paginate', 'LocalKit prints this page.\n\nSecond paragraph stays together where possible.\n\n' + 'Pack my box with five dozen liquor jugs. '.repeat(4)), field('title', 'Title', 'Notes'), text('headerText', 'Header text (shown under the title)'), field('watermarkText', 'Watermark text (optional)'), field('footerText', 'Footer text (every page)'), number('lines', 'Lines per page', 45, { min: 10, max: 120 })], async ({ input, title, headerText, watermarkText, footerText, lines: linesPerPage }) => {
  const { PDFDocument, StandardFonts, degrees, rgb } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Courier);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const [width, height] = [595, 842];
  const margin = 56;
  const charsPerLine = Math.floor((width - margin * 2) / 6.6);
  const wrapped = [];
  for (const paragraph of input.split(/\n{2,}/)) {
    const wordsInParagraph = paragraph.replace(/\n/g, ' ').split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of wordsInParagraph) {
      if ((line + ' ' + word).trim().length > charsPerLine) { wrapped.push(line.trim()); line = word; }
      else line += ' ' + word;
    }
    if (line.trim()) wrapped.push(line.trim());
    wrapped.push('');
  }
  const perPage = Math.max(5, Math.floor(Number(linesPerPage)) - 2);
  let page = null, y = 0, pageNumber = 0;
  const newPage = () => {
    page = doc.addPage([width, height]);
    pageNumber++;
    y = height - margin;
    if (watermarkText?.trim()) {
      const size = 54;
      const textWidth = bold.widthOfTextAtSize(watermarkText.trim(), size);
      page.drawText(watermarkText.trim(), { x: (width - textWidth) / 2, y: height / 2, size, font: bold, color: rgb(0.5, 0.53, 0.5), opacity: 0.08, rotate: degrees(35) });
    }
    page.drawText(title || 'Notes', { x: margin, y: y - 4, size: 14, font: bold, color: rgb(0.1, 0.1, 0.1) });
    y -= 26;
    if (headerText?.trim()) {
      page.drawText(headerText.trim(), { x: margin, y: y - 4, size: 10, font, color: rgb(0.35, 0.4, 0.35) });
      y -= 16;
    }
  };
  const finishPage = () => {
    if (footerText?.trim()) page.drawText(footerText.trim(), { x: margin, y: 32, size: 9, font, color: rgb(0.4, 0.4, 0.4) });
    page.drawText(String(pageNumber), { x: width - margin, y: 32, size: 9, font, color: rgb(0.4, 0.4, 0.4) });
  };
  newPage();
  let used = 0;
  for (const line of wrapped) {
    if (used >= perPage) { finishPage(); newPage(); used = 0; }
    if (line) page.drawText(line, { x: margin, y, size: 11, font, color: rgb(0, 0, 0) });
    y -= 16; used++;
  }
  finishPage();
  return { stats: { Pages: pageNumber, Lines: wrapped.filter(Boolean).length }, files: [download('paginated.pdf', await doc.save(), 'application/pdf')] };
});
tools['markdown-slides'] = tool('Turn Markdown sections into a self-contained HTML slide deck.', [text('input', 'Markdown (# headings start slides)', '# Title slide\n\nWelcome.\n\n---\n\n## Agenda\n\n- One\n- Two'), field('accent', 'Accent color', '#7c5cff', 'color'), field('footerText', 'Footer text (optional)')], async ({ input, accent, footerText }) => {
  const accentValue = /^#[0-9a-f]{6}$/i.test(accent || '') ? accent : '#7c5cff';
  const sections = input.split(/^---\s*$/m).map(part => part.trim()).filter(Boolean);
  const { default: markedModule } = await import('marked').catch(() => ({}));
  const marked = markedModule?.marked || markedModule;
  const slides = [];
  for (const section of sections) {
    slides.push(marked ? marked.parse(section) : '<pre>' + section.replaceAll('<', '&lt;') + '</pre>');
  }
  const escapeTitle = (slides[0]?.match(/<h1[^>]*>([^<]+)/) || [])[1] || 'Slides';
  const footerNote = (footerText || '').trim() ? `<div class="footer">${xmlEscape(footerText.trim())}</div>` : '';
  const deck = `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeTitle}</title><style>body{font-family:system-ui,sans-serif;margin:0;background:#101512;background:linear-gradient(135deg,#101512 55%,${accentValue}38);color:#eef2e9;min-height:100vh}.slide{display:none;min-height:100vh;box-sizing:border-box;padding:10vh 10vw}.slide.active{display:block}.inner{max-width:920px;margin:0 auto}h1{font-size:3.2rem;line-height:1.1;margin:.2em 0 .5em}h2{color:${accentValue};font-size:2.2rem}p,li{font-size:1.25rem;line-height:1.6}code{background:#232a24;padding:.15em .35em;border-radius:4px}pre{background:#0a0d0a;padding:16px 18px;border-radius:10px;overflow:auto}pre code{background:none;padding:0}table{border-collapse:collapse;font-size:1.05rem}td,th{border:1px solid #3a443a;padding:8px 12px}blockquote{border-left:4px solid ${accentValue};margin-left:0;padding-left:16px;color:#c8d4bd}img{max-width:100%}a{color:${accentValue}}nav{position:fixed;bottom:16px;right:20px;display:flex;gap:.4em;align-items:center}button{font-size:1rem;padding:.5em 1em;border-radius:8px;border:1px solid #3a443a;background:#1d2320;color:#fff;cursor:pointer}button:hover{background:${accentValue}}#counter{opacity:.75;font-size:.95rem;margin-right:.4em}#progress{position:fixed;top:0;left:0;height:4px;background:${accentValue};width:0}.footer{position:fixed;left:20px;bottom:20px;opacity:.65;font-size:.9rem}</style></head><body><div id="progress"></div>\n${slides.map((slide, i) => `<section class="slide${i === 0 ? ' active' : ''}"><div class="inner">${slide}</div></section>`).join('\n')}\n${footerNote}<nav><span id="counter"></span><button onclick="step(-1)">Prev</button><button onclick="step(1)">Next</button></nav><script>let current=0;const all=[...document.querySelectorAll('.slide')];const counter=document.getElementById('counter'),bar=document.getElementById('progress');function show(){counter.textContent=(current+1)+' / '+all.length;bar.style.width=((current+1)/all.length*100)+'%'}function step(d){all[current].classList.remove('active');current=Math.max(0,Math.min(all.length-1,current+d));all[current].classList.add('active');show()}show();addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key===' ')step(1);if(e.key==='ArrowLeft')step(-1)})</script></body></html>\n`;
  return { text: deck, files: [download('slides.html', deck, 'text/html')], stats: { Slides: slides.length } };
});

const xmlEscape = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function docxRun(text, { bold = false, code = false, size } = {}) {
  const props = [bold ? '<w:b/>' : '', code ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New"/>' : '', size ? `<w:sz w:val="${size}"/>` : ''].filter(Boolean).join('');
  return `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
}
function docxParagraph(text, style = '', size) {
  const clean = text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
  const stylePart = style ? `<w:pStyle w:val="${style}"/>` : '';
  return `<w:p>${stylePart ? `<w:pPr>${stylePart}</w:pPr>` : ''}${docxRun(clean, { bold: style.startsWith('Heading'), size })}</w:p>`;
}
tools['markdown-to-docx'] = tool('Convert Markdown to a basic DOCX document with heading styles.', [text('input', 'Markdown', '# Project notes\n\nLocalKit runs **offline**.\n\n- Fast\n- Private\n\n## Code\n\n```\nconst local = true;\n```')], async ({ input }) => {
  const paragraphs = [];
  let inCode = false;
  for (const rawLine of input.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    if (line.trim().startsWith('```')) { inCode = !inCode; continue; }
    if (inCode) { paragraphs.push(`<w:p>${docxRun(line || ' ', { code: true })}</w:p>`); continue; }
    const heading = line.match(/^(#{1,6})\s+(.+)$/);
    if (heading) { const level = heading[1].length; paragraphs.push(docxParagraph(heading[2], 'Heading' + level, Math.max(22, 40 - level * 4))); continue; }
    if (/^---+$/.test(line.trim())) continue;
    if (/^\s*[-*]\s+/.test(line)) { paragraphs.push(docxParagraph('• ' + line.trim().replace(/^\s*[-*]\s+/, ''))); continue; }
    if (/^\s*\d+\.\s+/.test(line)) { paragraphs.push(docxParagraph(line.trim())); continue; }
    if (line.trim().startsWith('|')) { paragraphs.push(docxParagraph(line.trim().replaceAll('|', ' ').replace(/\s+/g, ' '))); continue; }
    if (!line.trim()) { paragraphs.push('<w:p/>'); continue; }
    paragraphs.push(docxParagraph(line.trim()));
  }
  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paragraphs.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr></w:body></w:document>`;
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${[1, 2, 3, 4, 5, 6].map(level => `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr></w:style>`).join('')}</w:styles>`;
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
  const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
  const { ZipWriter, BlobWriter, TextReader } = await import('@zip.js/zip.js');
  const writer = new ZipWriter(new BlobWriter('application/vnd.openxmlformats-officedocument.wordprocessingml.document'));
  await writer.add('[Content_Types].xml', new TextReader(contentTypes));
  await writer.add('_rels/.rels', new TextReader(rels));
  await writer.add('word/document.xml', new TextReader(documentXml));
  await writer.add('word/styles.xml', new TextReader(stylesXml));
  await writer.add('word/_rels/document.xml.rels', new TextReader(documentRels));
  const bytes = await writer.close();
  return { stats: { Paragraphs: paragraphs.length }, files: [download('document.docx', bytes, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')], note: 'Basic structure only: headings, paragraphs, lists, and code are preserved; rich styling is not.' };
});
tools['read-aloud'] = tool('Read text aloud with the browser speech engine (system voices stay on device).', [], null, { widget: 'speech' });
tools['recipe-scaler'] = tool('Scale ingredient quantities in a recipe by a factor, keeping fractions exact.', [text('recipe', 'Ingredients, one per line', '3/4 cup sugar\n1 1/2 cups flour\n2 eggs\n½ tsp salt'), number('factor', 'Scale factor', 2, { min: 0.01, max: 100, step: 'any' })], ({ recipe, factor }) => {
  const unicode = { '½': 1 / 2, '¼': 1 / 4, '¾': 3 / 4, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 1 / 8, '⅜': 3 / 8, '⅝': 5 / 8, '⅞': 7 / 8, '⅕': 1 / 5, '⅖': 2 / 5, '⅗': 3 / 5, '⅘': 4 / 5, '⅙': 1 / 6, '⅚': 5 / 6 };
  const parseQty = token => {
    if (token in unicode) return unicode[token];
    if (/^\d+$/.test(token)) return Number(token);
    const frac = token.match(/^(\d+)\/(\d+)$/);
    if (frac && Number(frac[2]) !== 0) return Number(frac[1]) / Number(frac[2]);
    if (/^\d+\.\d+$/.test(token)) return Number(token);
    return null;
  };
  const formatQty = value => {
    const whole = Math.floor(value);
    const frac = value - whole;
    const candidates = [[0, 1], [1, 8], [1, 4], [1, 3], [3, 8], [1, 2], [5, 8], [2, 3], [3, 4], [7, 8], [1, 1]];
    let best = candidates[0], bestErr = Infinity;
    for (const [n, d] of candidates) { const err = Math.abs(frac - n / d); if (err < bestErr) { bestErr = err; best = [n, d]; } }
    if (bestErr > 0.03) return String(Math.round(value * 100) / 100);
    const [n, d] = best;
    if (n === d) return String(whole + 1);
    if (n === 0) return String(whole);
    return whole > 0 ? `${whole} ${n}/${d}` : `${n}/${d}`;
  };
  const quantity = '(\\d+\\s+\\d+/\\d+|\\d+/\\d+|\\d+\\.\\d+|\\d+|[½¼¾⅓⅔⅛⅜⅝⅞⅕⅖⅗⅘⅙⅚])';
  const pattern = new RegExp(`^${quantity}(\\s*-\\s*${quantity})?\\s+(.+)$`);
  const scaleOne = token => {
    const parts = token.trim().split(/\s+/);
    const value = parts.length === 2 ? (parseQty(parts[0]) ?? NaN) + (parseQty(parts[1]) ?? NaN) : parseQty(parts[0]);
    return value === null || Number.isNaN(value) ? null : formatQty(value * factor);
  };
  let scaled = 0;
  const out = lines(recipe).map(line => {
    const m = line.trim().match(pattern);
    if (!m) return line;
    const first = scaleOne(m[1]);
    if (first === null) return line;
    scaled++;
    if (m[3] !== undefined) {
      const second = scaleOne(m[3]);
      if (second !== null) return `${first}-${second} ${m[4]}`;
    }
    return `${first} ${m[4]}`;
  });
  return { stats: { Scaled: scaled }, text: out.join('\n') };
});
