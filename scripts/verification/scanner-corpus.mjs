// Several thousand made-up lines for the PII Scanner and the Secret Scanner. What has to be hidden stands in «».
// The same seed gives the same lines. No real data: numbers are random, with a right check digit where the kind has one.
//
//   makeCorpus(seed)          [{ tool: 'pii' or 'secret', kind, text }], each text a line, a table or a piece of a file
//   readMarks(text)           { plain, marks: [[start, end], ...] }
//   oldFinders[tool](text)    [[start, end], ...], what version 1.1.0 found
//   makeNumberLines(seed, count), makeSecretLines(seed, count)
//                             [{ line, real: [[start, end, kind], ...] }], values and other things in a random order and with random signs
//                             between them, to compare the patterns of version 1.1.0 with the new rules
//   oldKinds(line)            [[start, end, kind], ...], what the patterns of 1.1.0 for cards, accounts, SSN and IP addresses match
import { logLines, notPersonal } from './scanner-samples.mjs';

export function readMarks(text) {
  const marks = [];
  let plain = '';
  for (const part of text.split(/([«»])/)) {
    if (part === '«') marks.push([plain.length]);
    else if (part === '»') marks.at(-1).push(plain.length);
    else plain += part;
  }
  return { plain, marks };
}

const luhn = (digits) => [...digits].reverse().reduce((sum, digit, i) => sum + (i % 2 ? digit * 2 - (digit > 4 ? 9 : 0) : Number(digit)), 0) % 10 === 0;
const mod97 = (value) => [...value.slice(4) + value.slice(0, 4)].reduce((rest, char) => Number(`${rest}${parseInt(char, 36)}`) % 97, 0);

// The patterns of version 1.1.0, copied from its src/tools/security.js.
const covers = (list, [start, end]) => list.some(([from, to]) => start < to && end > from);
export const oldFinders = {
  pii(text) {
    const found = [];
    const add = (pattern, valid = () => true) => { for (const match of text.matchAll(pattern)) if (valid(match[0])) found.push([match.index, match.index + match[0].length]); };
    add(/\b([A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?)\b/g, (value) => mod97(value.replaceAll(' ', '')) === 1);
    add(/\b((?:\d[ -]?){13,19})\b/g, (value) => luhn(value.replace(/[ -]/g, '')));
    add(/([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/g);
    add(/\b(\d{3}-\d{2}-\d{4})\b/g, (value) => { const [area, group, serial] = value.split('-'); return area !== '000' && area !== '666' && Number(area) < 900 && group !== '00' && serial !== '0000'; });
    add(/(\+\d{1,3}[\s-]?\(?\d{3}\)?[\s-]\d{3}[\s-]\d{4})/g);
    add(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/g, (value) => value.split('.').every((octet) => Number(octet) <= 255));
    return found.reduce((kept, range) => covers(kept, range) ? kept : [...kept, range], []).sort((a, b) => a[0] - b[0]);
  },
  secret: (text) => [
    /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY-----/g, /\bAKIA[0-9A-Z]{16}\b/g, /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/g, /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s:@/]+:[^\s@/]+@/gi, /\b(?:password|passwd|pwd|secret|api[_-]?key|token)\b\s*[:=]\s*['"][^'"]{4,}['"]/gi,
  ].flatMap((pattern) => Array.from(text.matchAll(pattern), ({ 0: { length }, index }) => [index, index + length])),
};

// # is a digit, N one from 2 to 9.
export const phoneShapes = {
  US: ['N## N## ####', 'N##-N##-####', '(N##) N##-####', 'N##.N##.####', '+1 N## N## ####', '+1 N##-N##-####', '1-N##-N##-####', '+1N##N######'],
  GB: ['020 7### ####', '07### ######', '07### ### ###', '+44 20 7### ####', '+44 7### ######', '0161 N## ####', '+44 (0)20 7### ####'],
  DE: ['030 N#######', '0171 N######', '0171-N######', '0171/N######', '089 N##### ##', '+49 171 N######', '+49 (0)30 N#######', '0171 N## ## ##', '+49 151 #### ####', '0049 151 #### ####'],
  FR: ['06 ## ## ## ##', '01.4#.##.##.##', '+33 6 ## ## ## ##', '07-##-##-##-##', '06########', '0033 6 ## ## ## ##', '00336########'],
  ES: ['6## ### ###', '6## ## ## ##', '9## ## ## ##', '+34 6## ### ###', '+34 6## ## ## ##'],
  IT: ['3N# ### ####', '3N# #######', '06 #### ####', '+39 3N# ### ####', '02 ########'],
  PL: ['50# ### ###', '22 ### ## ##', '+48 60# ### ###'],
  IN: ['98### #####', '7#### #####', '+91 98### #####', '+91-98###-#####'],
  BR: ['(11) 9####-####', '21 9####-####', '+55 11 9####-####', '11 9#### ####'],
  AU: ['0412 ### ###', '(02) 9### ####', '+61 4## ### ###', '1300 ### ###'],
  CH: ['079 ### ## ##', '79 ### ## ##', '+41 79 ### ## ##', '044 ### ## ##'],
  SE: ['070-### ## ##', '08-### ### ##', '+46 70 ### ## ##'],
  NL: ['06-########', '06 ########', '+31 6 ########', '020 ### ####', '0031 6 ########'],
  RU: ['8 (495) ###-##-##', '+7 495 ###-##-##', '8 916 ###-##-##', '495 ### ## ##'],
  CN: ['138 #### ####', '+86 139 #### ####'],
  DK: ['2N ## ## ##', '+45 2N ## ## ##'],
  NO: ['9## ## ###', '+47 9## ## ###'],
  EG: ['+20 150 #### ####', '0020 100 #### ####'],
  JP: ['090-####-####', '03-####-####', '+81 90-####-####'],
};
const cardKinds = [
  ['4###############', [4, 4, 4, 4]], ['5N##############', [4, 4, 4, 4]], ['51##############', [4, 4, 4, 4]], ['2720############', [4, 4, 4, 4]], ['2200############', [4, 4, 4, 4]], ['6011############', [4, 4, 4, 4]], ['65##############', [4, 4, 4, 4]],
  ['3530############', [4, 4, 4, 4]], ['62##############', [4, 4, 4, 4]], ['9792############', [4, 4, 4, 4]], ['34#############', [4, 6, 5]], ['37#############', [4, 6, 5]], ['36############', [4, 6, 4]], ['6759##############', [4, 4, 4, 4, 2]], ['62#################', [4, 4, 4, 4, 3]],
  // Written in groups of four although the company does it in another way, and cards of 13 and 17 digits
  ['36############', [4, 4, 4, 2]], ['37#############', [4, 4, 4, 3]], ['4############', [4, 4, 4, 1]], ['4############', [4, 3, 3, 3]], ['6304#########', [4, 4, 5]], ['6304#############', [4, 4, 4, 4, 1]], ['6304#############', [4, 4, 4, 5]],
];
const ibanKinds = { DE: '##################', GB: 'WEST##############', FR: '###########A###########', NL: 'ABNA##########', ES: '####################', IT: 'X######################', BE: '############', CH: '#################', PL: '########################', NO: '###########', AT: '################', SE: '####################' };

function randomFrom(seed) {
  let state = seed * 2654435761 >>> 0;
  const random = (max) => {
    state = state + 0x6d2b79f5 >>> 0;
    let mixed = Math.imul(state ^ state >>> 15, 1 | state);
    mixed = mixed + Math.imul(mixed ^ mixed >>> 7, 61 | mixed) ^ mixed;
    return ((mixed ^ mixed >>> 14) >>> 0) % max;
  };
  const pick = (list) => list[random(list.length)];
  const from = (low, high) => low + random(high - low);
  const times = (count, make) => Array.from({ length: count }, (_, i) => make(i));
  const two = (value) => String(value).padStart(2, '0');
  const fill = (shape) => shape.replace(/#/g, () => random(10)).replace(/N(?!L|O)/g, () => 2 + random(8));
  const letters = (count, set = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789') => times(count, () => pick(set)).join('');
  return { random, pick, from, times, two, fill, letters };
}

export function makeCorpus(seed = 1) {
  const { random, pick, from, times, two, fill, letters } = randomFrom(seed);
  const entries = [];
  const add = (tool, kind, text) => entries.push({ tool, kind, text });

  // ---- Values ----
  const names = ['Ada Lovelace', 'Bob', 'Çelik, Ömer', 'Eve Smith', 'Jean-Luc', 'Zoë', 'Sam O’Neil', '李雷'];
  const phone = (land = pick(Object.keys(phoneShapes)), form = random(20)) => fill(phoneShapes[land][form % phoneShapes[land].length]);
  const withCheck = (shape, groups, digit) => {
    for (;;) {
      // Every fourth card has only round numbers in its groups, as 4000 0200 0000 0000.
      const start = digit % 4 ? fill(shape) : fill(shape).match(/.{1,4}/g).map((group, i) => i ? String(Math.floor(group / 10) * 10).padStart(group.length, '0') : group).join('');
      const digits = times(10, (last) => start.slice(0, -1) + last).find(luhn);
      if (digits) { let at = 0; return groups.map((size) => digits.slice(at, at += size)); }
    }
  };
  const card = (i, gap = pick([' ', ' ', '-', ''])) => withCheck(...cardKinds[i % cardKinds.length], i).join(gap);
  const iban = (land, spaced = random(3), shape = ibanKinds[land]) => {
    const body = fill(shape).replace(/A(?=#|\d)/, 'M'), value = `${land}${two(98 - mod97(`${land}00${body}`))}${body}`;
    return spaced ? value.match(/.{1,4}/g).join(' ') : value;
  };
  const date = () => pick([`${from(1990, 2030)}-${two(from(1, 13))}-${two(from(1, 29))}`, `${two(from(1, 29))}.${two(from(1, 13))}.${from(1990, 2030)}`, `${from(1, 13)}/${from(1, 29)}/${from(1990, 2030)}`]);
  const time = () => `${two(random(24))}:${two(random(60))}`;
  const amount = () => pick([`$${from(1, 999)},${fill('###')}.${fill('##')}`, `${from(1, 99)}.${fill('###')},${fill('##')} €`, `${from(1, 9)} ${fill('###')} ${fill('###')} kr`, `USD ${from(1, 9999)}.50`]);
  const size = () => pick([`${from(1, 999)}.${random(10)} MB`, `${from(1, 9999)} KiB`, `${from(100, 4000)}x${from(100, 3000)}`, `${from(1, 9999)} bytes`]);
  const version = () => pick(['1.2.#', '10.0.#####', 'v#.##.#', '#.#.#-rc.#', 'v20##.1.#']).replace(/#/g, () => random(10));
  const bytes = () => String(from(1, 9)) + fill(pick(['#########', '##########'])); // 10 or 11 digits
  const hex = (count) => letters(count, '0123456789abcdef');

  // ---- Cards ----
  for (let i = 0; i < 480; i++) add('pii', 'card', pick([
    (value) => `Card «${value}»`, (value) => `Card: «${value}», exp ${two(from(1, 13))}/${from(25, 32)}`, (value) => `«${value}»`, (value) => `${pick(names)};«${value}»;${two(from(1, 13))}/27`, (value) => `{"pan":"«${value}»","exp":"0927"}`,
    (value) => `Please charge «${value}» cvc ${fill('###')} for ${amount()}`, (value) => `«${value}» ${two(from(1, 13))}/${from(25, 32)}`, (value) => `${pick(names)}\t«${value}»\t${amount()}`, (value) => `"${pick(names)}", «${value}», ${date()}`, (value) => `Zahlung mit Karte «${value}» am ${date()}`,
  ])(card(i)));
  for (let i = 0; i < 40; i++) add('pii', 'card list', times(from(3, 9), (row) => `${row + 101}\t${pick(names)}\t«${card(i * 9 + row, pick([' ', '-']))}»\t${from(10, 99)}/27`).join('\n'));
  // Rows of sizes around them, words such as "size" in front, and other numbers next to them
  for (let i = 0; i < 220; i++) add('pii', 'card among other numbers', pick([
    (value) => `1024 2048 4096 8192\n«${value}»\n256 512 1024 2048`, (value) => `${pick(['Total', 'size', 'Score', 'Pages'])} «${value}»`, (value) => `${times(3, () => fill('N### #### ##')).join('\n')}\n«${value}»\n${times(3, () => fill('N### #### ##')).join('\n')}`,
    (value) => `${fill('N###')}   «${value}»   ${fill('N###')}`, (value) => `19${fill('##')}  «${value}»  ${fill('N##.##')}`, (value) => `Total\t«${value}»`, (value) => `Name,Card,Total\nAda,«${value}»,${fill('N##.##')}`,
  ])(card(i, pick([' ', '-']))));
  for (let i = 0; i < 40; i++) add('pii', 'card with a mistyped digit', `${pick(['Card', 'Card number:', 'Visa', 'credit card', 'Kreditkarte'])} «${withCheck('4###############', [4, 4, 4, 4], 1).join(pick([' ', '-'])).replace(/\d$/, (digit) => (Number(digit) + 1) % 10)}»`);

  // ---- Phone numbers ----
  const lands = Object.keys(phoneShapes);
  for (const land of lands) for (let form = 0; form < phoneShapes[land].length; form++) for (let i = 0; i < 6; i++) add('pii', 'phone', pick([
    (value) => `«${value}»`, (value) => `Call me at «${value}» after six`, (value) => `${pick(names)} «${value}»`, (value) => `${pick(names)}, «${value}», ${date()}`, (value) => `Tel. «${value}»`, (value) => `${i + 1}. «${value}»`, (value) => `${pick(names)};«${value}»;${from(10000, 99999)}`,
    (value) => `| ${pick(names)} | «${value}» | ${from(1, 100)} |`, (value) => `{"name":"Ada","phone":"«${value}»","age":${from(18, 90)}}`, (value) => `Office: «${value}» (${pick(names)})`, (value) => `Order ${from(1000, 9999)}: ring «${value}», ${amount()}`,
  ])(phone(land, form)));
  // Lists in which all numbers are written alike, with ordinary numbers next to them
  const layouts = {
    'tab, ID and year': (value) => `${from(1, 900)}\t${value}\t${from(1900, 2020)}`, 'tab, ID': (value, i) => `${i + 101}\t${value}`, 'tab, postcode': (value) => `${value}\t${from(10000, 99999)}`, 'tab, name and age': (value) => `${pick(names)}\t${value}\t${from(18, 90)}\t${from(100, 999)}`,
    'two spaces': (value, i) => `${i + 1}  ${value}  ${from(10000, 99999)}`, 'wide gaps': (value, i) => `${i + 1}    ${pick(names).padEnd(14)}${value.padEnd(20)}   ${from(100, 9999)}`, 'numbered': (value, i) => `${i + 1}. ${value}`, 'semicolons': (value) => `${from(1, 900)};${value};${from(10000, 99999)};${from(1, 99)}`, 'commas': (value) => `${from(1, 900)},${value},${from(100, 999)}`,
  };
  for (const [layout, line] of Object.entries(layouts)) for (const land of lands) {
    const form = random(20), heading = pick(['', 'ID\tPhone\tYear\n', 'Contacts\n']);
    add('pii', `phones in a list: ${layout}`, heading + times(from(3, 9), (i) => line(`«${phone(land, form)}»`, i)).join('\n'));
  }
  // Rows with commas and no spaces, where the amount in the next cell has a comma or full stop as well
  for (let i = 0; i < 60; i++) add('pii', 'phone next to an amount', `Name,Total,Phone,Sum\n${times(from(1, 5), () => `Ada,$${from(1, 999)},«${pick([() => phone('US', random(4)), () => phone('FR', 0), () => phone('AU', 0), () => phone('DE', 7), () => phone('FR', 7), () => phone('CH', 0), () => phone('RU', 2), () => phone('JP', 0), () => phone('SE', 0), () => phone('NL', 0)])()}»,${from(100, 999)}.${fill('##')}`).join('\n')}`);
  for (let i = 0; i < 60; i++) add('pii', 'US phone between row number and postcode', times(from(1, 5), (row) => `${pick([row + 101, 5000 + row, row + 1])} «${phone('US', 0)}» ${from(10000, 99999)}`).join('\n'));
  // Numbers of ten or eleven digits without separators count only next to a word or below a heading that announces them.
  for (let i = 0; i < 60; i++) add('pii', 'plain phone with a word', pick([(value) => `phone: «${value}»`, (value) => `Tel «${value}»`, (value) => `call «${value}» now`, (value) => `"mobile": "«${value}»"`, (value) => `Fax «${value}»`, (value) => `phone_number=«${value}»`, (value) => `«${value}» (cell)`, (value) => `Phone: «${value}», «${fill('N##N######')}»`])(fill(pick(['N##N######', '1N##N######', '91########']))));
  for (let i = 0; i < 30; i++) {
    const [gap, end] = pick([['\t', ''], [',', ''], [';', ''], [' | ', ' |']]), row = (cells) => (end ? '| ' : '') + cells.join(gap) + end;
    add('pii', 'plain phones below a heading', [row(['ID', 'Name', pick(['Phone', 'Mobile', 'Tel.', 'Fax number', 'Telefon']), 'Bytes']), ...times(from(2, 7), (n) => row([n + 1, 'Ada', `«${fill('N##N######')}»`, bytes()]))].join('\n'));
  }

  // ---- Account numbers, addresses, social security numbers ----
  for (let i = 0; i < 240; i++) add('pii', 'IBAN', pick([(value) => `IBAN «${value}»`, (value) => `«${value}»`, (value) => `Transfer ${amount()} to «${value}» BIC ${letters(8, 'ABCDEFGHKLMNPRST')}`, (value) => `${from(1, 99)}\t«${value}»\t${from(1, 9999)}`, (value) => `${pick(names)};«${value}»;${date()}`, (value) => `iban: "«${value}»"`])(iban(pick(Object.keys(ibanKinds)))));
  // 1.1.0 did not look at the length, only at the check digits.
  for (let i = 0; i < 20; i++) add('pii', 'IBAN of another length', `Konto «${iban('FR', i % 2, '###########A#########')}»`);
  for (let i = 0; i < 100; i++) add('pii', 'mail', pick([(value) => `Write to «${value}».`, (value) => `<«${value}»>`, (value) => `${i}\t«${value}»\t${date()}`, (value) => `"mail":"«${value}»"`])(`${pick(['ada', 'bob.smith', 'e_v-e', 'sam+list', 'o.n'])}${random(99)}@${pick(['example.org', 'mail.example.co.uk', 'ex-ample.com', 'example.museum'])}`));
  for (let i = 0; i < 60; i++) add('pii', 'SSN', pick([(value) => `SSN «${value}»`, (value) => `${pick(names)}, «${value}», ${date()}`, (value) => `${i}\t«${value}»\t${from(18, 90)}`])(`${from(100, 600)}-${two(from(1, 99))}-${from(1000, 9999)}`));
  // Text in JSON, with its line breaks written as \n
  for (let i = 0; i < 60; i++) { const [heading, value] = pick([['Konto', iban(pick(Object.keys(ibanKinds)))], ['SSN', `${from(100, 600)}-${two(from(1, 99))}-${from(1000, 9999)}`], ['Phone', phone()], ['Card', card(i, ' ')], ['IP', times(4, () => from(1, 255)).join('.')]]); add('pii', 'written line breaks', `{"text":"${heading}\\n«${value}»\\nEnd"}`); }
  for (let i = 0; i < 30; i++) { const gap = pick(['\t', ',', ';']); add('pii', 'IP address next to a version', [['IP', pick(['Version', 'Driver', 'Release', 'Build'])].join(gap), ...times(from(1, 5), () => [`«${times(4, () => from(1, 255)).join('.')}»`, version()].join(gap))].join('\n')); }
  for (let i = 0; i < 60; i++) add('pii', 'IP address', pick([(value) => `from «${value}» port ${from(1024, 65535)}`, (value) => `server=«${value}»`, (value) => `«${value}» - - [${date()}] "GET / HTTP/1.1" 200 ${from(100, 99999)}`])(times(4, () => from(1, 255)).join('.')));

  // ---- Numbers that are no personal data ----
  const plain = (kind, count, ...forms) => { for (let i = 0; i < count; i++) add('pii', kind, forms[i % forms.length](i)); };
  plain('dates', 160, () => `Released on ${date()} at ${time()}`, () => `${date()}T${time()}:${two(random(60))}Z ${pick(['INFO', 'WARN'])} started`, () => `from ${date()} to ${date()}`, () => `${from(1990, 2030)}${two(from(1, 13))}${two(from(1, 29))}-${two(random(24))}${two(random(60))}00.log`, () => `due ${date()}, paid ${date()}`);
  plain('sizes', 160, () => `${size()} of ${size()}`, () => `file${random(99)}.bin ${size()} ${date()}`, () => `buffers ${pick(['1024 2048 4096 8192', '256 512 1024 2048', '16 32 64 128'])}`, () => `disk ${bytes()} bytes, free ${bytes()} bytes`, () => `total ${bytes()} used ${bytes()} avail ${bytes()}`);
  plain('amounts', 120, () => `Invoice total ${amount()}`, () => `${amount()} + ${amount()} = ${amount()}`, () => `costs ${amount()} per ${from(2, 40)} items`);
  plain('IDs', 200, () => `order ${from(1, 9)}${fill('#########')}`, () => `invoice 2024-${fill('######')}`, () => `ticket #${from(1000, 99999)}`, () => `tracking no 1${fill('############')}`, () => `order number ${withCheck('4###############', [16], 1)[0]}`, () => `SKU${fill('#########')}`, () => `id=${[8, 4, 4, 4, 12].map(hex).join('-')}`, () => `commit ${hex(40)}`, () => `IMEI ${withCheck('35#############', [15], 1)[0]}`, () => `ts=17${fill('###########')}`);
  plain('fractions', 60, () => `x = ${random(300)}.${fill('##############')} * y`, () => `{"lat":${random(90)}.${fill('###############')},"lon":-${random(180)}.${fill('##############')}}`, () => `[0.${fill('################')}, ${random(9)}.${fill('###############')}]`);
  plain('versions', 100, () => `upgrade to ${version()} from ${version()}`, () => `package@${version()}`, () => `version ${from(1, 20)}.${random(20)}.${random(9)}.${random(200)}`, () => `node ${from(16, 24)}.${random(20)}.${random(9)} on Linux ${from(5, 7)}.${random(20)}.${random(20)}-arch1`);
  // Tables of numbers with tabs and wide gaps, as from a spreadsheet, wc or df
  for (let i = 0; i < 50; i++) {
    const [columns, high] = pick([[3, 100], [4, 1000], [5, 10000], [6, 100000], [3, 1000000]]);
    add('pii', 'table with tabs', `${times(columns, (n) => `Col${n + 1}`).join('\t')}\n${times(from(4, 10), () => times(columns, () => random(high)).join('\t')).join('\n')}`);
  }
  for (let i = 0; i < 20; i++) add('pii', 'table with wide gaps', times(from(4, 10), (n) => `${String(from(1, 900)).padStart(7)}${String(from(1, 9000)).padStart(9)}${String(from(1, 99999)).padStart(10)} src/part${n}.js`).join('\n'));
  for (let i = 0; i < 20; i++) add('pii', 'byte counts', `Filesystem      1B-blocks        Used   Available Use% Mounted on\n${times(from(3, 7), (n) => `/dev/sda${n}  ${bytes()} ${bytes()} ${bytes()}  ${from(1, 99)}% /data${n}`).join('\n')}`);
  for (const text of notPersonal) add('pii', 'ordinary text', text);
  for (const text of logLines(400, seed + 1)) add('pii', 'log', text);

  // ---- Secrets ----
  const owners = ['DB', 'SMTP', 'ADMIN', 'REDIS', 'APP', 'MYSQL_ROOT'];
  const upper = () => pick([`${pick(owners)}_PASSWORD`, `${pick(owners)}_PASSWORD`, 'API_KEY', 'SECRET_KEY', 'AUTH_TOKEN', 'JWT_SECRET', 'PASSWORD']), lower = () => pick(['password', 'password', 'passwd', 'pwd', 'secret', 'token', 'api_key']), camel = () => pick(['password', 'dbPassword', 'apiKey', 'clientSecret', 'accessToken', 'secret', 'token']);
  const word = () => pick(['golden', 'river', 'monkey', 'winter', 'castle', 'tiger', 'summer', 'dragon', 'silver', 'harbor']), title = (value) => value[0].toUpperCase() + value.slice(1);
  const random16 = () => `${letters(6)}${random(10)}${pick(['', '-', '_', '!'])}${letters(from(5, 20))}`;
  // Passwords that may stand in quotation marks, and those that may stand alone
  const quotedSecret = () => pick([random16, random16, () => `${title(word())} ${title(word())}`, () => `${title(word())} Key`, () => `${word()}${from(10, 99)}`, () => `${word()}-${word()}-${word()}-${random(10)}`, () => `$${word()}${random(99)}!`, () => word(), () => `your${word()}`, () => `/${word()}${random(9)}`, () => fill('########'), () => pick(['required', 'My Key', 'No secrets', 'Enter your password', 'aaaa', 'test']), () => `${random16()}#${random(9)}, x`])();
  const bareSecret = () => pick([random16, random16, () => `${word()}${from(10, 99)}`, () => `${word()}-${word()}-${from(1, 99)}`, () => `${title(word())}${from(1000, 9999)}!`])();
  const mark = () => pick(['"', "'"]);
  const inQuotes = (value, quote = mark()) => `${quote}«${value}»${quote}`;
  const placeholder = () => pick(['${DB_PASSWORD}', '{{ db_password }}', '<your-password>', 'changeme', 'xxxxxxxx', '********', 'example']);
  const harmless = {
    env: () => pick([`PORT=${from(1024, 9999)}`, 'DEBUG=true', `HOST=db${random(9)}.example.org`, 'NODE_ENV=production', '# passwords are set by the operator', 'PASSWORD_FILE=/run/secrets/db', 'DB_PASSWORD=${DB_PASSWORD}', `MAX_TOKENS=${from(100, 9000)}`, 'LOG_LEVEL="info"']),
    yaml: () => pick([`port: ${from(1024, 9999)}`, `replicas: ${from(1, 9)}`, 'image: "redis:7"', 'secretName: app-tls', 'passwordFile: /run/secrets/db', 'user: ada', `password: "${placeholder()}"`, 'token_type: bearer', 'enabled: true']),
    js: () => pick(["import { readFile } from 'node:fs/promises';", 'const password = process.env.DB_PASSWORD;', 'const token = await getToken();', 'this.password = password;', "if (typeof password !== 'string') return;", 'function login(user, password) {', `const limit = ${from(10, 999)};`, 'return { token: newToken };', "const label = 'Settings';", `const password = '${placeholder()}';`, 'max_tokens: 4096,', '}']),
    shell: () => pick(['set -euo pipefail', 'cd /srv/app && git pull', 'mysql -u root -p app', 'read -s PASSWORD', 'echo "Done in $SECONDS s"', 'export PASSWORD="$DB_PASSWORD"', `sleep ${from(1, 60)}`, 'docker compose up -d']),
  };
  const mixed = (kind, count, name, forms) => { for (let i = 0; i < count; i++) add('secret', kind, times(from(3, 8), (n) => n && random(2) ? harmless[name]() : forms[random(forms.length)]()).join('\n')); };
  mixed('.env', 90, 'env', [() => `${upper()}=«${bareSecret()}»`, () => `${upper()}=${inQuotes(quotedSecret())}`, () => `export ${upper()}=${inQuotes(quotedSecret(), '"')}`, () => `${pick(owners)}_URL=${pick(['postgres', 'mysql', 'redis', 'amqp'])}://app:«${bareSecret()}»@db.local/app`]);
  mixed('YAML', 90, 'yaml', [() => `${lower()}: «${bareSecret()}»`, () => `${lower()}: ${inQuotes(quotedSecret())}`, () => `${lower()}:\n  ${inQuotes(quotedSecret())}`, () => `${lower()}:\n  "«${word()}-${letters(9)}»"\n  "«${letters(8)}${random(9)}»"`, () => `env:\n  - name: ${upper()}\n    value: ${inQuotes(quotedSecret())}`]);
  mixed('JavaScript', 110, 'js', [
    () => `const ${camel()} = ${inQuotes(quotedSecret())};`, () => `  ${camel()}: ${inQuotes(quotedSecret())},`, () => `const ${camel()} =\n  ${inQuotes(quotedSecret())};`, () => `config.${camel()} = ${inQuotes(quotedSecret())};`, () => `const ${camel()} =\n  '«${random16()}»' +\n  '«${random16()}»';`,
    () => `const ${camel()} = '«${random16()}»' + '«${random16()}»';`, () => `  ${camel()}:\n    ${inQuotes(quotedSecret())},`, () => `const db = '${pick(['postgres', 'mysql', 'mongodb+srv', 'redis'])}://ada:«${bareSecret()}»@db.example.org/x';`,
  ]);
  mixed('shell', 60, 'shell', [() => `export ${upper()}=${inQuotes(quotedSecret())}`, () => `curl -u admin:«${bareSecret()}» https://example.org`, () => `mysqldump --user=root --password=«${bareSecret()}» app`, () => `curl -H "Authorization: Bearer «${letters(32)}»" https://example.org`, () => `${upper()}=«${bareSecret()}» ./run.sh`]);
  for (let i = 0; i < 90; i++) {
    const fields = times(from(2, 6), (n) => n && random(2) ? pick([`"port": ${from(1, 9999)}`, '"user": "ada"', '"token_type": "bearer"', `"max_tokens": ${from(1, 9999)}`, `"password": "${placeholder()}"`]) : `"${pick([camel, lower])()}": "«${quotedSecret()}»"`);
    add('secret', 'JSON', i % 2 ? `{${fields.join(',').replace(/": /g, '":')}}` : `{\n  ${fields.join(',\n  ')}\n}`);
  }
  // Passwords in addresses may hold quotation marks, angle brackets and braces.
  for (let i = 0; i < 120; i++) {
    const value = `${letters(from(2, 6))}${pick(["'", '"', '<', '>', '{', '}', '<x>', '!', '$', '%40', "'x'"])}${letters(from(2, 6))}${random(10)}`;
    add('secret', 'connection string', pick([(secret) => `${secret}db/x`, (secret) => `url = ${secret}db.example.org:5432/app`, (secret) => `connect to ${secret}10.0.0.5/0 first`])(`${pick(['postgres', 'postgresql', 'mysql', 'mongodb', 'mongodb+srv', 'redis', 'amqp'])}://ada:«${pick([value, `{${letters(4)}${random(10)}}`, bareSecret()])}»@`));
  }
  // ---- Personal data next to numbers that make something else of a part of it ----
  const address = () => times(4, () => from(1, 255)).join('.');
  for (let i = 0; i < 240; i++) add('pii', 'IP address next to numbers', pick([
    (value) => `${value} ${pick([200, 301, 404, 500])} ${from(1000, 9999)}`, (value) => `${date()} ${time()}:00 ${value} ${from(1024, 9999)} ${from(1000, 9999)} GET /`, (value) => `client ${value} ${pick([200, 304])} ${from(1000, 9999)}`, (value) => `${value} 3600 7200`,
    (value) => `TCP ${value} ${from(1024, 9999)} ${from(1000, 9999)} ${pick(['ESTABLISHED', 'TIME_WAIT'])}`, (value) => `«0043 1 ${fill('N#####')}» ${value}`, (value) => `${value} ${from(1024, 9999)} «${address()}» ${from(100, 9999)}`,
  ])(`«${address()}»`));
  // Digits chosen so that a part of the value and what stands next to it have right check digits together, but not all of the line
  const digitsOf = (value) => value.replace(/\D/g, ''), chosen = (make, valid) => { for (;;) { const value = make(); if (valid(value)) return value; } };
  for (let i = 0; i < 60; i++) {
    const value = withCheck(...pick([['4############', [13]], ['4###############', [16]], ['37#############', [15]]]), 1)[0];
    add('pii', 'card behind another number', pick([
      () => `${chosen(() => fill('N#'.padEnd(19 - Math.max(13, value.length), '#')), (number) => luhn(number + value))} - «${value}»`, () => `«${value}» - ${chosen(() => fill('N##'), (number) => luhn(value + number))}`,
      () => { const [before, behind] = chosen(() => [1 + random(9), 1 + random(9)], ([a, b]) => luhn(`${a}${value}${b}`)); return `a1b2c${before} - «${value}» - ${behind}M02`; },
    ])());
  }
  const head = (digits) => { const land = pick(['LC', 'AB', 'HO', 'ZJ', 'XQ', 'TR']); return land + two(98 - mod97(`${land}00${digits}`)); };
  for (let i = 0; i < 60; i++) {
    const [code, groups] = chosen(() => { const card = withCheck('4###############', [4, 4, 4, 4], 1); return [head(card.slice(0, 3).join('')), card]; }, ([start, card]) => mod97(start + card.join('')) !== 1);
    add('pii', 'card behind a code', `${code} «${groups.join(pick([' ', '-']))}»`);
  }
  for (let i = 0; i < 40; i++) {
    const day = `${from(2000, 2030)}-${two(from(1, 13))}-${two(from(1, 29))}`;
    const [code, value] = chosen(() => { const number = `${from(200, 600)}-${two(from(1, 99))}-${from(1000, 9999)}`; return [head(digitsOf(day + number).slice(0, 13)), number]; }, ([start, number]) => !luhn(digitsOf(day + number)) && mod97(start + digitsOf(day + number)) !== 1);
    add('pii', 'SSN behind a code and a date', `${code} ${day} «${value}»`);
  }
  // Cards of 17 digits of which the first 16 are right as well, and cards of which the last 12 are right together with the month behind them
  for (let i = 0; i < 80; i++) {
    const gap = pick([' ', '-']), groups = chosen(() => withCheck('6304#############', [4, 4, 4, 4, 1], 1), (card) => luhn(card.slice(0, 4).join('')) && card[4] !== '0');
    add('pii', 'card of 17 digits in front of a number', `«${groups.join(gap)}»${pick([` - ${time()}`, ` - ${fill('N###')}`, '/14', `. ${from(10, 40)}`, `.${from(10, 40)}`])}`);
  }
  for (let i = 0; i < 60; i++) {
    const [groups, month] = chosen(() => [withCheck('4###############', [4, 4, 4, 4], 1), two(from(1, 13))], ([card, digits]) => /^[456]/.test(card[1]) && luhn(card.slice(1).join('') + digits));
    add('pii', 'card in front of an expiry date', `«${groups.join(pick([' ', '-']))}» ${month}${pick(['/', ' / '])}${pick(['', '20'])}${from(25, 40)}`);
  }
  for (let i = 0; i < 60; i++) add('pii', 'card behind a word and a hyphen', `${pick(['Maestro', 'Visa', 'No1', 'ref2', 'Karte'])}-«${withCheck(...pick([['6759##############', [4, 4, 4, 4, 2]], ['6759##############', [4, 4, 4, 4, 2]], ['4###############', [4, 4, 4, 4]], ['6759###############', [4, 4, 4, 4, 3]]]), 1).join(' ')}»`);
  for (let i = 0; i < 40; i++) { const groups = withCheck('4###############', [4, 4, 4, 4], 1); add('pii', 'card in front of an address', `«${groups.join(pick([' ', '-']))}» «${chosen(address, (value) => luhn(groups.join('') + value.split('.')[0]))}»`); }
  for (let i = 0; i < 40; i++) add('secret', 'variables in addresses', `${pick(['postgres', 'mysql'])}://app:${pick(['${DB_PASSWORD}', '{password}', '$DB_PASSWORD', '{{ password }}', '<password>', '********'])}@db/x`);
  for (let i = 0; i < 60; i++) add('secret', 'token', `${pick(['key', 'uses', 'header:', 'aws_key ='])} «${pick([() => `AKIA${letters(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')}`, () => `ghp_${letters(36)}`, () => `xoxb-${fill('############')}-${letters(24)}`, () => `eyJ${letters(20)}.eyJ${letters(30)}.${letters(43)}`])()}»`);
  for (const text of logLines(400, seed + 2)) add('secret', 'log', text);
  // Passwords that begin like a port, and real ports in front of a mail address or a name
  for (let i = 0; i < 120; i++) {
    const value = fill('N####').slice(0, 1 + i % 5) + pick(['#', '?', ',', ';', ':']) + letters(from(3, 12)), scheme = pick(['postgres', 'postgresql', 'mysql', 'mongodb', 'mongodb+srv', 'redis', 'amqp']);
    add('secret', 'password that begins like a port', pick([
      () => `DATABASE_URL=${scheme}://app:«${value}»@db.local/app`, () => `url = "${scheme}://ada:«${value}»@10.0.0.5:5432/x"`, () => `redis://:«${value}»@cache:6379/0`, () => `${pick(['rediss', 'amqps', 'mariadb', 'ftp'])}://app:«${letters(1)}${value}»@db`,
    ])());
  }
  for (let i = 0; i < 60; i++) {
    const host = `${pick(['cache', 'db', 'queue.local'])}:${from(1000, 65535)}`, mail = `${pick(['ada', 'bob'])}@example.org`, scheme = pick(['redis', 'postgres', 'amqp', 'http', 'mongodb']);
    add('secret', 'port in front of a mail address', pick([
      () => `{"url":"${scheme}://${host}","mail":"${mail}"}`, () => `{'a':{'url':'${scheme}://${host}'},'mail':'${mail}'}`, () => `"{\\"url\\":\\"${scheme}://${host}\\",\\"mail\\":\\"${mail}\\"}"`, () => `["--url=${scheme}://${host}","${mail}"]`,
      () => `http://${host}/@ada`, () => `http://${host}?mail=${mail}`, () => `Ada,http://${host},${mail}`, () => `jdbc:sqlserver://${host};database=x;user=ada@db`, () => `kafka://b1:9092,b2:9092/topic?x=${mail}`,
    ])());
  }
  return entries;
}

// ---- Random lines to compare with version 1.1.0 ----

export function oldKinds(line) {
  const found = [];
  const add = (kind, pattern, valid) => { for (const { 0: value, index } of line.matchAll(pattern)) if (valid(value)) found.push([index, index + value.length, kind]); };
  add('IBAN', /\b([A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]{4}){3,7}(?:[ ]?[A-Z0-9]{1,3})?)\b/g, (value) => mod97(value.replaceAll(' ', '')) === 1);
  add('card', /\b((?:\d[ -]?){13,19})\b/g, (value) => luhn(value.replace(/[ -]/g, '')));
  add('SSN', /\b(\d{3}-\d{2}-\d{4})\b/g, (value) => !/^(?:000|666|9)|-00-|-0000$/.test(value));
  add('IP', /\b(\d{1,3}(?:\.\d{1,3}){3})\b/g, (value) => value.split('.').every((octet) => Number(octet) <= 255));
  return found;
}
function makeLines(count, { random, pick, from }, values, others, gaps) {
  return Array.from({ length: count }, () => {
    const real = [];
    let line = '';
    for (let left = from(2, 7); left; left--) {
      if (random(5) < 2) { const kind = pick(Object.keys(values)), value = values[kind](); real.push([line.length, line.length + value.length, kind]); line += value; }
      else line += pick(others)();
      if (left > 1) line += pick(gaps);
    }
    return { line, real };
  });
}
export function makeNumberLines(seed, count) {
  const tools = randomFrom(seed), { random, pick, from, times, two, fill, letters } = tools;
  const date = () => pick([`${from(1990, 2030)}-${two(from(1, 13))}-${two(from(1, 29))}`, `${two(from(1, 29))}.${two(from(1, 13))}.${from(1990, 2030)}`, `${two(from(1, 13))}/${two(from(1, 29))}/${from(1990, 2030)}`, `${two(from(1, 13))}/${from(25, 33)}`]);
  const time = () => pick([`${two(random(24))}:${two(random(60))}`, `${two(random(24))}:${two(random(60))}:${two(random(60))}`, `${two(random(24))}:${two(random(60))}:${two(random(60))}.${fill('###')}`]);
  const values = {
    IP: () => times(4, () => from(1, 255)).join('.'),
    SSN: () => `${pick([two(from(1, 99)).padStart(3, '0'), from(100, 666), from(667, 900)])}-${two(from(1, 100))}-${fill('N###')}`,
    card: () => {
      const [shape, sizes] = pick(cardKinds), digits = times(10, (last) => fill(shape).slice(0, -1) + last).find(luhn);
      if (!digits) return values.card();
      let at = 0;
      return sizes.map((size) => digits.slice(at, at += size)).join(pick([' ', ' ', '-', '']));
    },
    IBAN: () => {
      const land = pick(Object.keys(ibanKinds)), body = fill(ibanKinds[land]).replace('A', 'M').replace(/X/, 'K'), value = `${land}${two(98 - mod97(`${land}00${body}`))}${body}`;
      return random(2) ? value : value.match(/.{1,4}/g).join(' ');
    },
  };
  const others = [date, date, time, time, () => String(from(1, 100)), () => String(from(100, 10000)), () => String(from(10000, 10000000)), () => pick(['1024', '2048', '4096', '512', '8080', '443']), () => `${from(1, 999)}.${random(10)} ${pick(['MB', 'KiB', 'kg'])}`, () => `$${from(1, 999)}.${fill('##')}`,
    () => pick(['AB', 'X', 'LC', 'DE', 'ORD', 'a1b2']) + fill(pick(['##', '####', '######'])), () => `${from(1, 10)}.${random(20)}.${random(100)}`,
    () => `${pick(['version ', 'Version: ', 'Firmware ', 'Chrome/'])}${times(4, () => random(130)).join('.')}`, () => `x = ${random(300)}.${fill('##############')}`, () => `0.${fill('################')}`, () => `${pick(['order ', 'IMEI: '])}${fill('4##############')}`,
    () => pick(['GET', 'from', 'Ada', 'exp', 'cvv', 'size', 'port', 'user', 'Visa', 'IBAN', 'SSN', 'client', 'total', 'id', 'ref', 'case', 'release', 'the driver', 'build', 'version', 'order', 'IMEI', '(', ')']), () => `:${from(1, 65536)}`, () => `/${pick([8, 16, 24])}`, () => `${letters(6, '0123456789abcdef')}`];
  return makeLines(count, tools, values, others, [' ', ' ', ' ', ' ', '  ', '   ', '\t', ', ', ',', ';', ' - ', '-', ' | ', '|', ': ', ':', '/', '.', '. ', '=', '_', '#', "'", '"', '\n', '\\n']);
}
export function makeSecretLines(seed, count) {
  const tools = randomFrom(seed), { random, pick, from, fill, letters } = tools, signs = '!#$%^&*()-_=+[]{};:,.<>?|~', plain = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ0123456789';
  const word = () => pick(['correct', 'horse', 'Golden', 'Key', 'summer', 'Ada', 'river', 'my', 'secret', 'token', 'value', 'admin', 'the']);
  const names = ['password', 'passwd', 'pwd', 'secret', 'api_key', 'api-key', 'apikey', 'token', 'Password', 'TOKEN', 'user.password', 'db-password', 'const token', '--password'];
  const anySigns = () => letters(from(4, 20), plain + signs), quoted = () => pick([anySigns, anySigns, () => pick([...signs]) + letters(from(4, 12), plain), () => letters(from(4, 20), `${plain + signs}/@ `), () => `${word()} ${word()}`, () => `${word()}-${word()}-${from(1, 99)}`, () => fill('########')])();
  const values = {
    login: () => `${pick(['postgres', 'postgresql', 'mysql', 'mongodb', 'mongodb+srv', 'redis', 'amqp'])}://${pick(['app', 'ada', 'root', 'u-1', 'a.b'])}:${pick([anySigns, () => letters(from(4, 18), `${plain + signs}'"`), () => fill('N####').slice(0, from(1, 6)) + pick([...signs]) + letters(from(2, 10), plain + signs)])()}@${pick(['db', 'cache', 'db.local', '10.0.0.5'])}:5432/app`,
    assignment: () => { const quote = pick(['"', "'"]); return `${pick(names)}${pick(['=', ' = ', ': ', ':', ' : '])}${quote}${quoted()}${quote}`; },
    token: () => pick([() => `AKIA${letters(16, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789')}`, () => `gh${pick([...'pousr'])}_${letters(from(30, 41))}`, () => `xox${pick([...'baprs'])}-${fill('###########')}-${letters(20)}`, () => `eyJ${letters(20)}.${letters(30)}.${letters(30)}`])(),
  };
  const others = [word, word, () => String(from(1, 99999)), () => "don't share", () => "it's", () => '5" disk', () => '# comment', () => 'export', () => 'user: ada', () => 'https://example.com/a?b=1', () => 'http://localhost:8080', () => 'ada@example.org', () => '2026-10-10', () => `if (x${random(9)})`];
  return makeLines(count, tools, values, others, [' ', ' ', '\n', ', ', ';', '; ', '\t', ' | ', '\\n', '{', '(', '"', "'", '&', ',']);
}
