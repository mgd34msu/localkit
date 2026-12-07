import { text, field, number, choice, toggle, files, tool, lines, utf8, download } from './schema.js';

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
    return { html, ...(id === 'markdown-to-html' ? { text: exported } : {}), files: [download('document.html', '<!doctype html><meta charset="utf-8"><title>LocalKit document</title>' + exported, 'text/html')] };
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
