// Which regular expressions of LocalKit need time in step with the length of the text. To measure all of them takes about a minute, so
// the names of those that were measured are kept, and the unit test only measures expressions that are new or changed.
// `node scripts/unit/pattern-list.mjs` measures all of them again and writes the names. Do so after a change of pattern-growth.mjs or
// pattern-steps.mjs, or when the unit test has become slow because many expressions are new.
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { growth } from './pattern-growth.mjs';
import { collectPatterns } from './pattern-sources.mjs';
import { makeMatcher, parsePattern } from './pattern-steps.mjs';

// The expressions whose time grows with the square of the length or faster: the file, how the expression begins, how long the text can
// be that it reads, and what sees to that. null: what would take the time cannot be in the text.
const left = [
  ['result-view.js', '\\p{Lo}|\\p{L}\\S', 30, 'cells of at most 30 characters'],
  ['shared/code-format.js', '<!--[^]*?-->|<', null, 'only XML that the parser accepted'],
  ['shared/config-text.js', '("""(?:[^\\\\]|\\\\', null, 'only TOML that the parser accepted'],
  ['shared/config-text.js', '"[^"\\\\]*(?:\\\\[', null, 'only JSON that the parser accepted'],
  ['shared/decode.js', '<meta\\s[^>]*?c', 1024, 'the start of a file'],
  ['shared/docker.js', '^(?:\\([^)\\n]*\\)', 301, 'the start of a line'],
  ['shared/dockerfile.js', '(?:^|[\\s(])\\w+', 300, 'the last 300 characters'],
  ['shared/docx.js', '<!--[\\s\\S]*?(?', null, 'withoutOpenTags() takes out what has no end'],
  ['shared/extract-mail.js', '(?<![^\\s"\'(<=]', 201, 'the last 200 characters'],
  ['shared/extract-mail.js', '(?:[([{=+?|&]|', 500, 'the last 500 characters'],
  ['shared/extract-mail.js', '([^\\s([{]*[\\p{', 500, 'the last 500 characters'],
  ['shared/extract-mail.js', '(?:^|\\n)[ \\t]*', 500, 'the last 500 characters'],
  ['shared/extract-mail.js', '\\b(?:NS|UI)[A-', 500, 'the last 500 characters'],
  ['shared/extract-mail.js', '[$@]*$', 9, 'the last 9 characters'],
  ['shared/extract-mail.js', '(?:(?<![^\\s"\'(', 200, 'the last 200 characters'],
  ['shared/extract-phones.js', '(?:\\(?\\+|\\()?\\d', 30, 'the text in front of a number'],
  ['shared/extract-phones.js', '(?:^|[^\\p{L}])', 60, 'the text in front of a number'],
  ['shared/extract-phones.js', '^ +(?:(?!\\S*@|', 300, 'the text behind a number'],
  ['shared/extract-phones.js', '(?:(?<!(?<!\\p{', 60, 'the text in front of a number'],
  ['shared/extract-phones.js', '(?:(?:phone|t[', 60, 'the text in front of a number'],
  ['shared/extract-phones.js', '^[^\\p{L}\\d]*(?', 200, 'a heading of at most 200 characters'],
  ['shared/extract-phones.js', '(?<!\\p{L})(?:s', 60, 'the text in front of a number'],
  ['shared/extract-phones.js', '\\D+(?=\\d)', 40, 'the text behind a number'],
  ['shared/extract-phones.js', '(?<![\\d.])(?:[', 24, 'the text in front of a number'],
  ['shared/extract-values.js', '(?<![^\\s([])(?', 200, 'the last 200 characters'],
  ['shared/extract-values.js', '^[\\d\\s:.-]*(?:', 200, 'the last 200 characters'],
  ['shared/extract-values.js', '[0-9a-f:]*$', 30, 'the last 30 characters'],
  ['shared/extract-values.js', '(?:^|[\\n\\r\\t,;', 200, 'the text beside a date'],
  ['shared/extract-values.js', '(?:(?<![\\p{L}\\p', 200, 'the text beside a date'],
  ['shared/hex-colors.js', '^\\/$|[./?].*\\/', 100, 'the last 100 characters'],
  ['shared/holidays.js', '(?:(?<![\\p{L}\\p{N}])(?:to', 1000, 'longer lines are refused'],
  ['shared/holidays.js', '(?<!\\p{L})()(?', 1000, 'longer lines are refused'],
  ['shared/holidays.js', '(?:[-=~]+>|(?<', 1000, 'longer lines are refused'],
  ['shared/holidays.js', '[,;|+&]|(?<!\\p', 1000, 'longer lines are refused'],
  ['shared/holidays.js', '\\d+[-/.]\\d+(?:', 1000, 'longer lines are refused'],
  ['shared/holidays.js', '^\\s*\\(?(\\d{1,4', 1000, 'longer lines are refused'],
  ['shared/holidays.js', '\\p{L}.*[-–—]\\s', 1000, 'longer lines are refused'],
  ['shared/holidays.js', '^\\s*[,;|].*\\p{', 1000, 'longer lines are refused'],
  ['shared/mail.js', '<meta[^>]+char', 2048, 'the start of a part'],
  ['shared/personal-data.js', '^(?:\\\\{0,3}["\'', 60, 'the text between two numbers'],
  ['shared/personal-data.js', '\\([^()]*\\)?|(?', 39, 'headings of at most 39 characters'],
  ['shared/personal-data.js', '(?:phone|t[ée]', 40, 'the text in front of a number'],
  ['shared/personal-data.js', '^[ \\t]*(?:[-*•', 1000, 'the first 1,000 characters of a line'],
  ['shared/personal-data.js', '\\d[\\d ()./-]*\\s', 1000, 'the first 1,000 characters of a line'],
  ['shared/personal-data.js', '(?:[\\0\\t|;,"\']', 4, 'the text in front of a number'],
  ['shared/personal-data.js', '[\\t|;,"\'][^\\S\\n', 80, 'the text in front of a number'],
  ['shared/personal-data.js', '(?<![\\d.,:/-])', 80, 'the text in front of a number'],
  ['shared/personal-data.js', '(?<=^[1-9]\\d{0', 60, 'a number of at most 20 digits'],
  ['shared/personal-data.js', '^(?:0[ (]{0,2}', 60, 'a number of at most 20 digits'],
  ['shared/personal-data.js', ' (\\([1-9][1-9]', 60, 'a phone number'],
  ['shared/personal-data.js', '(?<!\\d)\\d{1,3}', 16, 'the text in front of a number'],
  ['shared/personal-data.js', '(?<![\\d.,:/])[', 40, 'the text in front of a number'],
  ['shared/personal-data.js', '\\d+$', 90, 'a dialled number'],
  ['shared/personal-data.js', '\\D+$', 90, 'a dialled number'],
  ['shared/personal-data.js', ' [-–] .*$', 90, 'a dialled number'],
  ['shared/personal-data.js', '(?<=^(?:\\D*\\d)', 90, 'a dialled number'],
  ['shared/personal-data.js', '[+\\d][\\d .()/–', 24, 'the text in front of a number'],
  ['shared/personal-data.js', '\\n[-*•·\\s]*$', 40, 'the text in front of a number'],
  ['shared/personal-data.js', '^\\d+(?: - |\\D)', 60, 'a phone number'],
  ['shared/personal-data.js', '[\\d ()+./\\u00a', 40, 'the text in front of a number'],
  ['shared/personal-data.js', '\\d\\.\\d.*[ \\u00', 80, 'a phone number or card'],
  ['shared/pictures.js', '<!--[\\s\\S]*?--', null, 'withoutOpenTags() takes out what has no end'],
  ['shared/pieces.js', '\\\\[^]|\\[(?:\\\\[', null, 'reads the patterns of LocalKit'],
  ['shared/quote.js', '^((?:[\\s()]*"(', null, 'only text that is quoted strings from start to end'],
  ['shared/quote.js', '"(?:[^"\\\\]|\\\\[', null, 'only text that is quoted strings from start to end'],
  ['shared/sheets.js', '"([^"]*)"|\\\\(.', null, 'the reading ends at the first bracket without an end'],
  ['shared/sheets.js', '\\B(?=(?:\\d{3})', 21, 'the digits of a Number'],
  ['shared/sheets.js', '(?:"[^"]*"|\\\\.', null, 'withoutOpen() takes out what has no end'],
  ['shared/svg.js', '\\\\[\\s\\S]|"[^"]', null, 'withoutOpen() takes out what has no end'],
  ['shared/text-kind.js', '^[^\\s@]+@[^\\s@', 254, 'longer texts are no address'],
  ['shared/text-statistics.js', '\\p{L}|\\p{N}(?=', 6, 'up to 6 signs that repeat'],
  ['shared/words.js', '(?<=[.!?…。！？][', 40, 'the last 40 characters'],
  ['tools/text.js', '^(\\s*(?:[-*•‣▪', 2000, 'longer lines are not scaled'],
  ['tools/text.js', '^(?:\\s*[/⁄]\\s*', 29, 'longer lines are not scaled, and longer runs of spaces are read as 29 of them'],
];

/** Growth above this counts: 12,000 characters then take more than 430,000 steps, and 48,000 characters 16 times as many. */
export const EVEN = 0.003;
const MOST = 15e6; // steps for a text of the greatest length, about 50 ms
const list = new URL('checked-patterns.txt', import.meta.url);
const isRepeated = ({ flags, use }) => flags.includes('g') || use === 'split';
export const nameOf = pattern => createHash('sha256').update(`/${pattern.source}/${pattern.flags} ${isRepeated(pattern)}`).digest('base64url').slice(0, 8);
export const checkedPatterns = () => new Set(readFileSync(list, 'utf8').split(/\s+/));
export const measure = pattern => growth(pattern.source, pattern.flags, { every: isRepeated(pattern), enough: 1 });
/** What is wrong with an expression, or undefined */
export function problemOf(pattern) {
  const known = left.find(([file, begin]) => pattern.file.endsWith('src/' + file) && pattern.source.startsWith(begin));
  if (known?.[2] === null) return;
  const { rate, text } = measure(pattern);
  if (!(rate > EVEN)) return;
  const place = `${pattern.file}:${pattern.line} /${pattern.source.slice(0, 80)}/ with ${JSON.stringify(text[1])} again and again`;
  if (!known) return place;
  const [before, repeated, behind] = text, size = Math.max(1, known[2] - before.length - behind.length), long = before + repeated.repeat(Math.ceil(size / repeated.length)).slice(0, size) + behind;
  if (!(makeMatcher(parsePattern(pattern.source, pattern.flags), 60).steps(long, { every: isRepeated(pattern) }, MOST) < MOST)) return `${place}, too much also for ${known[2]} characters`;
}

if (!isMainThread) parentPort.postMessage(workerData.map(pattern => [nameOf(pattern), problemOf(pattern)]));
else if (process.argv[1] === import.meta.filename) {
  const all = [...new Map(collectPatterns().found.map(pattern => [pattern.file + nameOf(pattern), pattern])).values()], count = Math.min(16, availableParallelism());
  const parts = Array.from({ length: count }, (_, i) => all.filter((_, k) => k % count === i));
  const checked = (await Promise.all(parts.map(workerData => new Promise((done, fail) => new Worker(import.meta.filename, { workerData }).on('message', done).on('error', fail))))).flat();
  const wrong = checked.filter(([, problem]) => problem), names = [...new Set(checked.map(([name]) => name))].filter(name => !wrong.some(([other]) => other === name)).sort();
  writeFileSync(list, names.map((name, i) => name + (i % 16 === 15 ? '\n' : ' ')).join('').trimEnd() + '\n');
  for (const [, problem] of wrong) console.log(problem);
}
