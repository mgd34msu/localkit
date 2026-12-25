// The PII Scanner and the Secret Scanner over several thousand made-up lines, each with marks around what has to be hidden.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeCorpus, makeNumberLines, makeSecretLines, oldFinders, oldKinds, readMarks } from '../verification/scanner-corpus.mjs';
import { findCards, findPhones } from '../../src/shared/extract.js';
import { findPersonalData } from '../../src/shared/personal-data.js';
import { findSecrets } from '../../src/shared/secrets.js';

const finders = { pii: findPersonalData, secret: findSecrets };
const entries = makeCorpus(1).map((entry) => {
  const { plain, marks } = readMarks(entry.text), found = finders[entry.tool](plain).map(({ start, end }) => [start, end]);
  return { ...entry, plain, marks, found };
});
const cover = (length, ranges) => { const covered = new Uint8Array(length); for (const [start, end] of ranges) covered.fill(1, start, end); return covered; };
// The letters and digits of the ranges that are not covered, as pieces of text
function open(text, ranges, ...covers) {
  const pieces = [];
  for (const [start, end] of ranges) {
    let piece = '';
    for (let i = start; i <= end; i++) {
      if (i < end && covers.every((covered) => !covered[i])) piece += text[i];
      else { if (/[\p{L}\p{N}]/u.test(piece)) pieces.push(piece.trim()); piece = ''; }
    }
  }
  return pieces;
}
const lineOf = (text, index) => text.slice(text.lastIndexOf('\n', index - 1) + 1, `${text}\n`.indexOf('\n', index));

test('LK-229 LK-231 LK-232 every marked value of the corpus is hidden', () => {
  const lines = entries.reduce((sum, { plain }) => sum + plain.split('\n').length, 0), values = entries.reduce((sum, { marks }) => sum + marks.length, 0);
  assert.ok(lines >= 4000 && values >= 4000, `${lines} lines, ${values} values`);
  const missed = entries.flatMap(({ kind, plain, marks, found }) => marks.filter((mark) => open(plain, [mark], cover(plain.length, found)).length).map(([start, end]) => `${kind}: ${plain.slice(start, end)} in ${lineOf(plain, start)}`));
  assert.deepEqual(missed, []);
});

// What version 1.1.0 replaced although it is no personal data and no secret.
const named = {
  'a number behind a word such as order, IMEI or ts': ({ kind }, piece) => /^(?:IDs|ordinary text)$/.test(kind) && /^\d{13,19}$/.test(piece),
  'a part number written like a social security number': ({ plain }) => plain === 'part 555-12-3456-7',
  'a version': ({ kind, plain }, piece) => /^\d+(?:\.\d+){3}$/.test(piece) && (/^(?:versions|log)$/.test(kind) || /(?:version|firmware|chrome\/)/i.test(plain)),
  'the date and time in the name of a file': ({ kind }, piece) => /^(?:19|20)\d{6}-\d{6}$/.test(piece) && /^(?:dates|ordinary text)$/.test(kind),
  'the places of a fraction': ({ plain }, piece) => /^\d{13,}$/.test(piece) && new RegExp(`(?<![\\d.])\\d{1,3}\\.${piece}`).test(plain),
  'sizes, steps, hours or counts in a row, without the first digits and groups of a card': ({ kind }, piece) => kind === 'ordinary text' && /^\d+(?:[ -]\d+){3,}$/.test(piece) && !/^[2-6]\d{3}(?:(?:[ -]\d{4}){3}|[ -]\d{6}[ -]\d{4,5})$/.test(piece),
  'a row number or postcode next to a phone number': ({ kind }, piece) => kind === 'US phone between row number and postcode' && /^\d{1,5}$/.test(piece),
  'the word BIC behind an account number': (_, piece) => piece === 'BIC',
  'a picture for sharp screens': (_, piece) => piece === 'logo@2x.png',
  'the port of an address in quotation marks': ({ kind }, piece) => kind === 'port in front of a mail address' && /:\d+\\?["'][}\]]?,/.test(piece),
  'a variable or a placeholder': (_, piece) => /["'/:](?:\$\{?DB_PASSWORD\}?|\{\{ (?:db_)?password \}\}|\{password\}|<(?:your-)?password>|changeme|example|x{8}|\*{8})["'@]$/.test(piece),
};
test('LK-229 LK-231 LK-232 whatever version 1.1.0 hid in the corpus is still hidden, except for named false alarms', () => {
  const lost = [], seen = new Set();
  for (const entry of entries) {
    const { tool, plain, found, marks } = entry, now = cover(plain.length, found);
    for (const range of oldFinders[tool](plain)) {
      // Behind a name the old pattern took the name as well.
      const pieces = tool === 'pii' ? open(plain, [range], now) : found.some(([start, end]) => start < range[1] && end > range[0]) ? marks.some(([start, end]) => start < range[1] && end > range[0]) ? [] : ['(only a part of it)'] : [plain.slice(...range)];
      for (const piece of pieces) {
        const reason = Object.keys(named).find((name) => named[name](entry, piece));
        if (reason) seen.add(reason); else lost.push(`${entry.kind}: ${piece} in ${lineOf(plain, range[0])}`);
      }
    }
  }
  assert.deepEqual(lost, []);
  assert.deepEqual(Object.keys(named).filter((name) => !seen.has(name) && name !== 'the word BIC behind an account number'), [], 'every exception is needed');
});

test('LK-646 the scanners leave the other text of the corpus alone', () => {
  const harmless = new Set(['dates', 'sizes', 'amounts', 'IDs', 'fractions', 'versions', 'table with tabs', 'table with wide gaps', 'byte counts', 'ordinary text', 'log', 'variables in addresses', 'port in front of a mail address']);
  const alarms = [];
  let texts = 0;
  for (const { tool, kind, plain, marks, found } of entries) {
    texts += harmless.has(kind);
    if (harmless.has(kind)) { alarms.push(...found.map(([start, end]) => `${kind}: ${plain.slice(start, end)} in ${lineOf(plain, start)}`)); continue; }
    // Beside a marked value: the name of the user in an address, the rest of a shell line, and a 1 that may be the code of North America
    for (const piece of open(plain, found, cover(plain.length, marks))) {
      if (!(tool === 'secret' && /^[\w+]+:\/\/\w*:$|^\.\/run\.sh$/.test(piece) || piece === '1' && kind.startsWith('US phone'))) alarms.push(`${kind}: ${piece} in ${plain.slice(0, 200)}`);
    }
  }
  assert.ok(texts > 1500, `${texts} texts`);
  assert.deepEqual(alarms, []);
});

// ---- The floor: nothing that 1.1.0 hid becomes readable ----

const signs = /[\p{L}\p{N}]/u;
const isOpen = (line, [start, end], covered) => { for (let i = start; i < end; i++) if (!covered[i] && signs.test(line[i])) return true; return false; };
// The false alarms of the patterns of 1.1.0 that are left out, as the line, the match and what stands in front of it show them
const isBare = (value) => /^\d+$/.test(value);
const leftOut = {
  'a version': ({ kind, before }) => kind === 'IP' && /(?:version|ver|firmware)[ :="'.]{1,4}$|(?:version|chrome)\/$/i.test(before),
  'numbers that begin like no card': ({ kind, value }) => kind === 'card' && !/^(?:[456]|2[2-7]|3[04-9]|8[126]|9792|9860)/.test(value),
  'several numbers side by side': ({ kind, value }) => kind === 'card' && !isBare(value) && !/^(?:\d{4}[ -]){2,4}\d{1,5}$|^\d{4}[ -]\d{6}[ -]\d{4,5}$/.test(value) && (new Set(value.match(/\D/g)).size > 1 || /(?:^|\D)\d{1,3}\D/.test(value)),
  'an order or device number': ({ kind, value, before }) => kind === 'card' && isBare(value) && /(?:order|imei)[^\p{L}\d\n]{1,5}$/iu.test(before),
  'the number of an order in the layout of a social security number': ({ kind, before, after }) => kind === 'SSN' && /order[ :=#.]{1,4}$/i.test(before) && /^-\d/.test(after),
  'the places of a fraction': ({ kind, value, before }) => kind === 'card' && isBare(value) && value.length < 18 && /(?<![\w./]|\d[:-])(?:0|[1-9]\d{0,3})\.$/.test(before),
  // Its digits were hidden as a part of the account number, not as a card.
  'digits next to an account number': ({ kind, start, end, all }) => kind === 'card' && all.some(([from, to, other]) => other === 'IBAN' && from < end && to > start),
};
function compare(lines, find, kinds) {
  const lost = [], seen = new Map();
  let hits = 0;
  for (const { line, real } of lines) {
    const covered = cover(line.length, find(line)), all = oldKinds(line).map(([start, end, kind]) => [start, start + line.slice(start, end).replace(/[ -]+$/, '').length, kind]);
    for (const [start, end, kind] of all.filter(([, , kind]) => kinds.includes(kind))) {
      hits++;
      if (!isOpen(line, [start, end], covered)) continue;
      const match = { kind, value: line.slice(start, end), before: line.slice(Math.max(0, start - 30), start), after: line.slice(end), start, end, all };
      const reason = Object.keys(leftOut).find((name) => leftOut[name](match));
      // A real value next to other digits has to be hidden all the same.
      const open = real.find(([from, to, type]) => type === kind && from < end && to > start && isOpen(line, [Math.max(from, start), Math.min(to, end)], covered));
      if (!reason || open && ['several numbers side by side', 'numbers that begin like no card', 'digits next to an account number'].includes(reason)) lost.push(`${match.value} in ${JSON.stringify(line)}`);
      else seen.set(reason, (seen.get(reason) ?? 0) + 1);
    }
  }
  return { hits, lost, seen };
}
test('LK-231 LK-232 the PII Scanner hides whatever the patterns of 1.1.0 for cards, accounts, SSN and IP addresses match in 4,000 random lines', () => {
  const { hits, lost, seen } = compare(makeNumberLines(1, 4000), (line) => findPersonalData(line).map(({ start, end }) => [start, end]), ['IP', 'card', 'SSN', 'IBAN']);
  assert.deepEqual(lost, []);
  assert.ok(hits > 4000, `${hits} matches`);
  // Two of them are too rare for so few lines.
  assert.deepEqual(Object.keys(leftOut).filter((name) => !seen.has(name) && !/^(?:the number of an order in|digits next to)/.test(name)), [], 'every exception is needed');
  const chance = seen.get('several numbers side by side') + (seen.get('digits next to an account number') ?? 0);
  assert.ok(chance < hits * 0.01, `${chance} of ${hits} are right only by chance`);
});
test('LK-231 the Text Redactor hides the cards that the pattern of 1.1.0 for cards matches in 4,000 random lines', () => {
  // As the tool does it: what is no card may still be a phone number.
  const find = (line) => {
    const cards = findCards(line), rest = cards.reduce((text, { index, text: { length } }) => text.slice(0, index) + '\0'.repeat(length) + text.slice(index + length), line);
    return [...cards, ...findPhones(rest)].map(({ index, text }) => [index, index + text.length]);
  };
  const { hits, lost } = compare(makeNumberLines(2, 4000), find, ['card']);
  assert.deepEqual(lost, []);
  assert.ok(hits > 1000, `${hits} matches`);
});
test('LK-229 the Secret Scanner hides whatever the patterns of 1.1.0 match in 6,000 random lines', () => {
  const harmless = {
    'a variable or a placeholder': (value) => /^(?:\$[A-Z\d_]+|\{\p{L}*\}|<[\p{L} _.-]*>|%[A-Z_]+%|([#._?-])\1+)$/u.test(value),
    'the port of an address in quotation marks': (value) => /^\d{1,5}\\?["'][)\]}>]*[,;:]/.test(value),
    'program code between two texts': (value) => /^\s*[)\]}+,;:?&|.].*[+,;:?&|.=([{\s]$/.test(value) && !/[^\w$\-+,;:?&|=.(){}[\]\s]|[)\]{}][\w$]|[\w$][{}]/.test(value),
  };
  const lost = [];
  let hits = 0, left = 0;
  for (const { line } of makeSecretLines(1, 6000)) {
    const covered = cover(line.length, findSecrets(line).map(({ start, end }) => [start, end]));
    for (const [start, end] of oldFinders.secret(line)) {
      hits++;
      // The name in front of a value may stay.
      const match = line.slice(start, end), name = /^(?:[\w-]+\s*[:=]\s*['"]|\w[\w+]*:\/\/[^:]*:)/.exec(match)?.[0].length ?? 0, value = match.slice(name, name ? -1 : undefined);
      if (!isOpen(line, [start + name, start + name + value.length], covered)) continue;
      if (Object.values(harmless).some((isHarmless) => isHarmless(value))) left++; else lost.push(`${match} in ${JSON.stringify(line)}`);
    }
  }
  assert.deepEqual(lost, []);
  assert.ok(hits > 5000 && left < hits * 0.002, `${hits} matches, ${left} left out`);
});
