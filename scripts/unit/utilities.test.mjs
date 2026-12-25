// Calculators and everyday tools: typed expressions, relative times, contacts, bar codes, bank account numbers.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { readCodes } from '../../src/shared/barcodes.js';
import { calculate } from '../../src/shared/expressions.js';
import { IBAN_LENGTHS } from '../../src/shared/extract-phones.js';
import { currentZone, zoneNames } from '../../src/shared/time-zones.js';
import { tools as design } from '../../src/tools/design.js';
import { tools as devkit } from '../../src/tools/devkit.js';
import { tools as utilities } from '../../src/tools/utilities.js';

process.env.TZ = 'Europe/Berlin';
const tools = { ...design, ...devkit, ...utilities };
async function run(id, values = {}) {
  const defaults = Object.fromEntries(tools[id].fields.map((field) => [field.id, field.type === 'files' ? undefined : field.value]));
  const result = await tools[id].run({ ...defaults, ...values }, {});
  return typeof result === 'string' ? { text: result } : result;
}
const only = (input, options) => {
  const { results } = calculate(input, options);
  assert.equal(results.length, 1, input);
  return results[0].value;
};

// ---- Typed expressions ----

const calculators = ['math-evaluator', 'scientific-calculator', 'scientific-calculator-pro'];
test('all calculators read an expression in the same way, and log is base 10', async () => {
  for (const [input, expected] of [['log(100)', 2], ['log10(1000)', 3], ['ln(100)', 4.60517018598809], ['log(8, 2)', 3], ['log 1000', 3], ['sqrt(64) + sin(PI / 2)', 9], ['(1.25 + 2.75) * 3 ^ 2 - sqrt(16)', 32], ['0.1 + 0.2', 0.3], ['e ^ 0', 1], ['1e-7 * 3', 3e-7]]) {
    for (const id of calculators) assert.equal(Number((await run(id, { input })).stats.Result), expected, `${id}: ${input}`);
  }
  for (const id of calculators) {
    assert.match((await run(id, { input: 'log(100)' })).note, /log is base 10; ln is the natural logarithm/);
    assert.equal((await run(id, { input: 'ln(100)' })).note, undefined);
  }
});
test('a function refuses more or fewer values than it takes', async () => {
  for (const [input, message] of [
    ['sqrt(6,25)', /sqrt\(\) takes one value, not 2\. Write decimals with a point: 6\.25\./], ['round(2.567,2)', /round\(\) takes one value, not 2\. To round to decimals, use roundTo/],
    ['sqrt(16,9)', /takes one value/], ['atan2(1)', /atan2\(\) takes two values, not 1/], ['pow(1,2,3)', /takes two values, not 3/], ['max()', /at least one value/], ['log(1,2,3)', /one or two values/], ['if(1,2)', /three values/],
  ]) for (const id of calculators) await assert.rejects(run(id, { input }), message, `${id}: ${input}`);
  assert.equal(only('roundTo(2.567, 2)'), 2.57);
});
test('signs and functions of expressions', () => {
  for (const [input, expected] of [
    ['6×7÷2−1·3', 18], ['2² + 3³', 31], ['2⁻¹', 0.5], ['√16 + 9', 13], ['√(16) + ∛27', 7], ['π', 3.14159265358979], ['Pi - PI', 0], ['tau / pi', 2], ['-2^2', -4], ['(-2)^2', 4], ['2^3^2', 512], ['2^-1', 0.5], ['5!', 120], ['0.5!', 0.8862269254528], ['-7 % 3', -1],
    ['5%', 0.05], ['200 * 15%', 30], ['100 + (5%) + 3', 103.05], ['sum([1, 2, 3])', 6], ['max(1, [5, 2])', 5], ['sum(map(fac, [1, 2, 3]))', 9], ['fold(max, 0, [1, 5, 3])', 5], ['length(filter(not, [0, 1, 0]))', 2], ['indexOf(2, [1, 2])', 1], ['1 and 0 or 1', 1], ['0 ? 2 : 3', 3], ['if(1, 2, 3)', 2], ['0xff + 0b101', 260],
    ['hypot(3, 4) + pyt(3, 4)', 10], ['0 * -1', 0], ['2^60', 1152921504606846976], ['(1 +\n2) * 3', 9], ['1 +\n2', 3], ['1\n+ 2', 3],
  ]) assert.equal(only(input), expected, input);
  // Values of Python's math.gamma
  for (const [value, expected] of [[4.2, 7.756689535793181], [-2.3, -1.447107394255918], [0.001, 999.4237724845954], [100.5, 9.320963104082718e156]]) assert.ok(Math.abs(only(`gamma(${value})`) / expected - 1) < 1e-11, value);
});
test('results of expressions have no remains of binary numbers', () => {
  for (const [input, expected] of [['0.1 + 0.2 - 0.3', 0], ['1.1 * 1.1 - 1.21', 0], ['0.3 % 0.1', 0], ['sin(PI)', 0], ['cos(PI / 2)', 0], ['sin(1000 * PI)', 0], ['sin(355)', -0.0000301443533594885], ['9007199254740992 - 9007199254740991', 1], ['1.00000000000001 - 1', 1e-14], ['exp(7) % 0.1', 0.0331584284584]]) assert.equal(only(input), expected, input);
  assert.throws(() => only('tan(PI / 2)'), /not defined/);
  // Digits that were typed stay, and so do those of a result, up to 15.
  for (const [input, expected] of [
    ['0.1234567890123', 0.1234567890123], ['1.0000000000001*1', 1.0000000000001], ['9.87654321098761', 9.87654321098761], ['1000 + 0.12345678901', 1000.12345678901], ['1234567890123456.5', 1234567890123456.5], ['1/3', 0.333333333333333], ['6.02e23 * 1.1', 6.622e23],
    ['100.1 - 100', 0.1], ['0.9 - 0.8', 0.1], ['8.1 - 7.2', 0.9], ['1234.56 - 1234.5', 0.06], ['900719925474099.5 - 900719925474098', 1.5], ['1e6 * (100.1 - 100)', 100000], ['1 + (100.1 - 100)', 1.1], ['1.005 * 1000', 1005], ['sqrt(2)^2', 2], ['sum([0.1, 0.2, 0.3])', 0.6], ['2/3*3', 2], ['1.1^10', 2.5937424601],
  ]) assert.equal(only(input), expected, input);
});
test('a comma is a decimal comma only where it cannot separate two values', () => {
  const read = (input) => calculate(input);
  for (const [input, expected, note] of [['2,5 + 1', 3.5, /2,5 was read as 2\.5/], ['(6,25) * 2', 12.5, /6\.25/], ['0,125 * 8', 1, /0\.125/], ['1,234.5 + 1', 1235.5, /1234\.5/], ['1,234,567', 1234567, /1234567/], ['1.234,5', 1234.5, /1234\.5/], ['max(2,5; 3)', 3, /2\.5/], ['max(2,5, 3)', 5, /separates two values/]]) {
    const { results, notes } = read(input);
    assert.deepEqual([results.length, results[0].value], [1, expected], input);
    assert.match(notes.join(' '), note, input);
  }
  assert.throws(() => read('1,234 + 1'), /1,234 can mean 1234 or 1\.234/);
  assert.throws(() => read('3, 5'), /separates nothing/);
});
test('several expressions have a result each', async () => {
  for (const id of calculators) for (const input of ['1 + 1; log(1000)', '1 + 1\nlog(1000)\n', '1 + 1;\n\nlog(1000);', '1 + 1 \n\t\n log(1000) \r\n']) {
    const { text, table } = await run(id, { input });
    assert.equal(text, '1 + 1 = 2\nlog(1000) = 3', input);
    assert.deepEqual(table.rows, [['1 + 1', 2], ['log(1000)', 3]]);
  }
  assert.match(calculate('5\n-3').notes[0], /begins with - continues the one above/);
});
test('a % is a percentage at the end of a line and beside another percentage', async () => {
  for (const id of calculators) assert.deepEqual((await run(id, { input: '5%\n10%' })).table.rows, [['5%', 0.05], ['10%', 0.1]]);
  const values = (input) => calculate(input).results.map(({ value }) => value);
  for (const [input, expected] of [
    ['10%\n20%\n30%\n', [0.1, 0.2, 0.3]], ['5% \n\n 10%; 15%', [0.05, 0.1, 0.15]], ['200 * 5%\n(3)', [10, 3]], ['5%\n+ 10%', [0.15]], ['5%\n-3', [-2.95]], ['5%%\n3', [0.0005, 3]], ['(17 %\n5)', [2]],
    ['50% + 50%', [1]], ['50% + 50% + 50%', [1.5]], ['100 - 20% - 5%', [99.75]], ['sum(50% + 1, 5%)', [1.55]], ['50%-5%', [0.45]],
    // Nothing says that these are percentages, or the sign belongs to the second value.
    ['7 % -3', [1]], ['7 % -3 + 5%', [1.05]], ['10 % 3 + 5%', [1.05]], ['5% + 3', [2]],
  ]) assert.deepEqual(values(input), expected, input);
  assert.match(calculate('5% + 3').notes.join(' '), /remainder of a division\. For percent write \(5%\)/);
});
test('common ways to type an expression work in every calculator', async () => {
  for (const id of calculators) {
    for (const [input, expected] of [['pi*2', '6.28318530717959'], ['2 × 3', '6'], ['6 ÷ 3', '2'], ['3,5 + 1', '4.5'], ['50% * 200', '100'], ['0.1+0.2', '0.3'], ['cos(pi/2)', '0'], ['1e-20*3', '3e-20']]) {
      assert.equal(String((await run(id, { input })).stats.Result), expected, `${id}: ${input}`);
    }
    assert.equal((await run(id, { input: '2+2;3+3' })).text, '2+2 = 4\n3+3 = 6');
    await assert.rejects(run(id, { input: '2(3+4)' }), /Write a sign such as \* between "2" and "\("/);
  }
});
test('messages about expressions name the place in plain words', () => {
  for (const [input, message] of [
    ['2 + * 3', 'Character 5: A value is missing between "+" and "*".'], ['1 +', 'Character 4: A value is missing after "+".'], ['(1 + 2', 'Character 1: The ( is not closed. A ) is missing.'], ['1 + 2)', 'Character 6: There is no opening bracket for this ).'], ['2π', 'Character 2: Write a sign such as * between "2" and "π".'],
    ['foo(1)', 'Character 1: There is no function foo().'], ['foo', 'Character 1: "foo" is not known here.'], ['max', 'Character 1: max needs its values in brackets: max(…).'], ['1\n2 = 2', 'Line 2, character 3: "=" has no meaning in an expression.'], ['1.2.3', 'Character 1: "1.2.3" is not a number.'], ['0b12', 'Character 1: "0b12" is not a number.'], ['1 + 0xfg', 'Character 5: "0xfg" is not a number.'], ['1e5.5', 'Character 1: "1e5.5" is not a number.'],
    ['2+2\n1/0\n3', 'Line 2, character 1: This expression has no result, or it is too large to show.'], ['2+2; 1/0', 'Character 6: This expression has no result, or it is too large to show.'],
    ['map(1,2)', 'Character 1: map() needs the name of a function first: map(sqrt, [4, 9]).'], ['1 + filter(sqrt(4), [1])', 'Character 5: filter() needs the name of a function first: filter(not, [0, 1]).'], ['fold(2, 0, [1])', 'Character 1: fold() needs the name of a function first: fold(max, 0, [4, 9]).'],
    ['sum(fold(sin,2,[2,3]))', 'Character 10: sin() takes one value, not 2.'], ['max([])', 'Character 1: max() needs at least one value.'],
    ['', 'Enter an expression, such as sqrt(64) + 2.'], [';', 'Enter an expression, such as sqrt(64) + 2.'], ['1/0', 'This expression has no result, or it is too large to show.'],
  ]) assert.throws(() => calculate(input), { message }, input);
  for (const input of ['('.repeat(4900), '-'.repeat(4900) + '1', '2^'.repeat(2400) + '1']) assert.throws(() => calculate(input), /inside each other/);
  assert.equal(only('1+'.repeat(2400) + '1'), 2401);
  for (const [input, expected] of [['sum(map(sqrt, [4, 9]))', 5], ['length(filter(not, [0, 1]))', 1], ['fold(max, 0, [4, 9])', 9]]) assert.equal(only(input), expected, input);
});

// ---- Relative times ----

test('"yesterday" and "last year" follow the calendar of the time zone, not the hours that passed', async (t) => {
  for (const [now, date, expected] of [
    ['2026-12-25T05:10:00Z', '2026-12-23T18:30:00Z', '2 days ago'], ['2026-12-25T05:10:00Z', '2026-12-24T01:00:00Z', 'yesterday'], ['2026-12-25T22:50:00Z', '2026-12-23T23:05:00Z', 'yesterday'], ['2026-12-25T05:10:00Z', '2026-12-26T22:00:00Z', 'tomorrow'], ['2026-12-25T05:10:00Z', '2026-12-26T23:30:00Z', 'in 2 days'],
    ['2026-12-25T10:00:00Z', '2026-01-07T12:00:00Z', '12 months ago'], ['2026-01-02T10:00:00Z', '2026-12-20T12:00:00Z', 'in 12 months'], ['2026-06-15T10:00:00Z', '2025-06-10T12:00:00Z', 'last year'], ['2027-01-02T10:00:00Z', '2025-12-20T12:00:00Z', '1 year ago'],
    ['2026-03-03T10:00:00Z', '2026-01-31T10:00:00Z', '1 month ago'], ['2026-12-25T10:00:00Z', '2026-11-24T10:00:00Z', 'last month'], ['2026-12-25T10:00:00Z', '2020-12-25T10:00:00Z', '6 years ago'], ['2026-12-25T10:00:00Z', '2026-12-25T07:00:00Z', '3 hours ago'],
    // The day on which clocks go back has 25 hours.
    ['2026-10-25T22:45:00Z', '2026-10-24T22:10:00Z', '25 hours ago'],
  ]) {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(now) });
    assert.equal((await run('relative-time', { date })).text, expected, `${date} at ${now}`);
    t.mock.timers.reset();
  }
});

// ---- Contacts ----

// Reads the bars of an SVG file or the squares of a QR code into pixels and lets the reader of the app decode them.
async function readPicture(width, height, dark) {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (dark(x, y)) data.fill(0, (y * width + x) * 4, (y * width + x) * 4 + 3);
  return (await readCodes({ data, width, height }))[0]?.rawValue;
}
async function card(values) {
  const { files, note } = await run('vcard-qr', values), svg = await files[1].blob.text(), side = Number(/viewBox="0 0 (\d+)/.exec(svg)[1]);
  const squares = new Set([...svg.matchAll(/M(\d+) (\d+)h1/g)].map(([, x, y]) => `${x} ${y}`));
  const text = await readPicture(side * 5, side * 5, (x, y) => squares.has(`${Math.floor(x / 5)} ${Math.floor(y / 5)}`));
  assert.match(text ?? `no code for ${values.name}`, /^BEGIN:VCARD\r\nVERSION:3\.0\r\n[\s\S]*\r\nEND:VCARD\r\n$/);
  // A reader of its own: name, colon, parts at semicolons that have no backslash before them
  const lines = Object.fromEntries(text.split('\r\n').slice(1, -2).map((line) => [line.slice(0, line.indexOf(':')), line.slice(line.indexOf(':') + 1)]));
  const [family, given, more, prefix, suffix, ...rest] = lines.N.split(/(?<!\\);/);
  assert.equal(rest.length + (more ? 1 : 0), 0);
  return { lines, note, name: [given, family, prefix, suffix].join('|').replace(/\|+$/, '') };
}
test('the name of a contact has a first and a last name', async () => {
  for (const [name, expected] of [
    ['Ada Lovelace', 'Ada|Lovelace'], ['Madonna', 'Madonna'], ['Anna Maria Schmidt', 'Anna Maria|Schmidt'], ['Ludwig van Beethoven', 'Ludwig|van Beethoven'], ['Vincent Van Gogh', 'Vincent|Van Gogh'], ['Maria de la Cruz', 'Maria|de la Cruz'], ['Van Morrison', 'Van|Morrison'], ['José Ortega y Gasset', 'José|Ortega y Gasset'], ['Ursula von der Leyen', 'Ursula|von der Leyen'],
    ['Lovelace, Ada', 'Ada|Lovelace'], ['Dr. Ada Lovelace, PhD', 'Ada|Lovelace|Dr.|PhD'], ['Dr. Smith', '|Smith|Dr.'], ['Martin Luther King Jr.', 'Martin Luther|King||Jr.'], ['Jack Ma', 'Jack|Ma'], ['  Ada   Lovelace ', 'Ada|Lovelace'], ['Smith; Jones', 'Smith\\;|Jones'],
    // Short degrees that are first names as well
    ['Li, Ba', 'Ba|Li'], ['Nguyen, Ma', 'Ma|Nguyen'], ['Nguyen, MA', 'MA|Nguyen'], ['Rahman, Md.', 'Md.|Rahman'], ['Nguyen Thi, Ma', 'Ma|Nguyen Thi'], ['Dr. Li, Ba', 'Ba|Li|Dr.'], ['Li, Ba, PhD', 'Ba|Li||PhD'],
    ['Jack Ma, MA', 'Jack|Ma||MA'], ['john smith, ma', 'john|smith||ma'], ['Lovelace, Ada, MA', 'Ada|Lovelace||MA'], ['Dr. Smith, MA', '|Smith|Dr.|MA'], ['Smith, MD', 'Smith|||MD'], ['Smith, MA, PhD', 'Smith|||MA,PhD'], ['Jane Doe, B.A.', 'Jane|Doe||B.A.'],
  ]) assert.equal((await card({ name })).name, expected, name);
  const { lines, name, note } = await card({ name: 'Gabriel García Márquez', last: 'García Márquez' });
  assert.deepEqual([name, lines.FN, note], ['Gabriel|García Márquez', 'Gabriel García Márquez', 'The card is saved with the first name Gabriel and the last name García Márquez.']);
  assert.equal((await card({ name: 'Mao Zedong', last: 'Mao' })).name, 'Zedong|Mao');
  assert.equal((await card({ name: 'Ada Lovelace, MA, PhD' })).note, 'The card is saved with the first name Ada and the last name Lovelace. Behind the name: MA, PhD.');
  assert.match((await card({ name: 'Sammy Davis, Jr.' })).note, /Davis\. Behind the name: Jr\.$/);
  const parts = await card({ name: 'Ada', last: 'Lovelace' });
  assert.deepEqual([parts.name, parts.lines.FN], ['Ada|Lovelace', 'Ada Lovelace']);
});
test('a contact has no empty lines, and an organization no first and last name', async () => {
  assert.deepEqual(Object.keys((await card({ name: 'Ada Lovelace', email: 'ada@example.com' })).lines), ['VERSION', 'N', 'FN', 'EMAIL']);
  assert.deepEqual((await card({ name: 'Ada Lovelace', email: 'ada@example.com', phone: '+1 555', org: 'Acme, Inc.' })).lines, { VERSION: '3.0', N: 'Lovelace;Ada;;;', FN: 'Ada Lovelace', ORG: 'Acme\\, Inc.', TEL: '+1 555', EMAIL: 'ada@example.com' });
  for (const values of [{ name: 'Example Tools GmbH' }, { org: 'Example Tools GmbH' }, { name: 'Example Tools GmbH', org: 'example tools gmbh' }]) {
    const { lines } = await card(values);
    assert.deepEqual([lines.N, lines.FN, lines.ORG.toLowerCase()], [';;;;', 'Example Tools GmbH', 'example tools gmbh']);
  }
  for (const name of [' ', ',', ' , ,']) for (const last of ['', ',']) await assert.rejects(run('vcard-qr', { name, last }), { message: 'Enter a name for the card.' });
});
test('the field for the last name finds it in names of any script', async () => {
  for (const [name, last, N, FN = name] of [
    ['İpek Su Demir Kaya', 'Demir Kaya', 'Demir Kaya;İpek Su;;;'], ['İpek Demir', 'Demir', 'Demir;İpek;;;'], ['İPEK DEMİR', 'Demir', 'Demir;İPEK;;;'], ['Demir, İpek', 'demir', 'demir;İpek;;;', 'Demir\\, İpek'],
    ['Jose\u0301 Pe\u0301rez Gil', 'Pérez Gil', 'Pérez Gil;José;;;', 'José Pérez Gil'],
    ['毛泽东', '毛', '毛;泽东;;;'], ['山田太郎', '山田', '山田;太郎;;;'], ['김철수', '김', '김;철수;;;'], ['Dr. 山田太郎', '山田', '山田;太郎;;Dr.;'], ['ジョン・スミス', 'スミス', 'スミス;ジョン;;;'], ['卡尔·马克思', '马克思', '马克思;卡尔;;;'], ['毛', '毛', '毛;;;;'],
    ['泽东', '毛', '毛;泽东;;;', '毛泽东'], ['エミ', '山田', '山田;エミ;;;', '山田エミ'], ['ジョン', 'スミス', 'スミス;ジョン;;;', 'ジョン スミス'], ['Mao', '毛', '毛;Mao;;;', 'Mao 毛'],
    ['', 'Lovelace', 'Lovelace;;;;', 'Lovelace'], ['Lovelace', 'Lovelace', 'Lovelace;;;;'], [',', 'Dr. Smith', 'Dr. Smith;;;;', 'Dr. Smith'], ['Ada,', 'Lovelace', 'Lovelace;Ada;;;', 'Ada Lovelace'],
    ['Annabel Lee', 'Anna', 'Anna;Annabel Lee;;;', 'Annabel Lee Anna'], ['Jack, Ma', 'Ma', 'Ma;Jack;;;', 'Jack\\, Ma'], ['Ada Lovelace, PhD', 'Lovelace', 'Lovelace;Ada;;;PhD', 'Ada Lovelace\\, PhD'],
    ['Jack Ma, MA', 'Ma', 'Ma;Jack;;;MA', 'Jack Ma\\, MA'], ['Jack Ma, Ma', 'Ma', 'Ma;Jack;;;Ma', 'Jack Ma\\, Ma'], ['Ma, Jack, MA', 'Ma', 'Ma;Jack;;;MA', 'Ma\\, Jack\\, MA'], ['Ma, Ba', 'Ma', 'Ma;Ba;;;', 'Ma\\, Ba'], ['Ada, MA', 'Lovelace', 'Lovelace;Ada;;;MA', 'Ada\\, MA Lovelace'],
    // The last name has a dot itself.
    ['ガブリエル・ガルシア・マルケス', 'ガルシア・マルケス', 'ガルシア・マルケス;ガブリエル;;;'], ['加夫列尔·加西亚·马尔克斯', '加西亚·马尔克斯', '加西亚·马尔克斯;加夫列尔;;;'], ['加夫列尔・加西亚・马尔克斯', '加西亚·马尔克斯', '加西亚·马尔克斯;加夫列尔;;;'],
    ['加夫列尔', '加西亚·马尔克斯', '加西亚·马尔克斯;加夫列尔;;;', '加夫列尔 加西亚·马尔克斯'], ['加夫列尔·加西亚', '马尔克斯', '马尔克斯;加夫列尔·加西亚;;;', '加夫列尔·加西亚 马尔克斯'],
    // Letters that are stored in parts, on either side
    ['김철수'.normalize('NFD'), '김', '김;철수;;;', '김철수'], ['김철수', '김'.normalize('NFD'), '김;철수;;;'], ['山崎がく'.normalize('NFD'), 'がく', 'がく;山崎;;;', '山崎がく'],
    // Two code points for one character. The name keeps the one that was typed.
    ['\ufa19谷太郎', '\u795e谷', '\u795e谷;太郎;;;'],
  ]) {
    const { lines } = await card({ name, last });
    assert.deepEqual([lines.N, lines.FN], [N, FN], `${name} / ${last}`);
  }
});

// ---- Bar codes ----

test('a clean QR code is read also where the reader for photos fails', async () => {
  const { default: QRCode } = await import('qrcode');
  // The package @zxing/library finds the first one at none of these sizes without its hint for clean pictures.
  for (const text of ['BEGIN:VCARD\r\nVERSION:3.0\r\nN:van Beethoven;Ludwig;;;\r\nFN:Ludwig van Beethoven\r\nEND:VCARD\r\n', 'https://example.test/']) for (const scale of [3, 5, 8]) {
    const { size, data } = QRCode.create(text, { errorCorrectionLevel: 'M' }).modules, side = (size + 8) * scale;
    const dark = (x, y) => { const [column, row] = [x, y].map((at) => Math.floor(at / scale) - 4); return column >= 0 && row >= 0 && column < size && row < size && data[row * size + column]; };
    assert.equal(await readPicture(side, side, dark), text, `${text.slice(0, 20)} at ${scale}`);
  }
});

const barsOf = (svg) => [...svg.matchAll(/<path stroke="#000000" stroke-width="([\d.]+)" d="([^"]*)"/g)].flatMap(([, wide, lines]) => [...lines.matchAll(/M([\d.]+) /g)].map(([, x]) => [x - wide / 2, Number(x) + wide / 2]));
test('Code 128 holds Latin letters as readers expect them and refuses other text', async () => {
  for (const input of ['Grüße', 'HELLO-123', 'Ångström Ñandú 12345678', 'ÿ£½']) {
    const { files, note } = await run('barcode-generator', { input }), svg = await files[0].blob.text(), bars = barsOf(svg), width = Number(/viewBox="0 0 (\d+)/.exec(svg)[1]);
    assert.equal(await readPicture(width, 40, (x) => bars.some(([from, to]) => x >= from && x < to)), input);
    assert.equal(/Not every scanner/.test(note ?? ''), input !== 'HELLO-123');
    if (input !== 'HELLO-123') assert.match(svg, new RegExp(`<text xml:space="preserve"[^>]*>${input}</text>`), 'The text below the bars');
  }
  // u and two dots are one letter.
  assert.ok((await (await run('barcode-generator', { input: 'Gru\u0308n' })).files[0].blob.text()).includes('>Grün<'));
  assert.ok(!(await (await run('barcode-generator', { input: 'Grün', caption: false })).files[0].blob.text()).includes('<text'));
  await assert.rejects(run('barcode-generator', { input: 'a東京' }), /Code 128 has no sign for 東 京\. .*QR Code Generator/);
});
test('the digits of EAN and UPC codes stand clear of the bars, and those of an extra code above its own bars', async () => {
  for (const [type, input, extra] of [['ean13', '9783161484100 51234', 5], ['ean13', '9771234567003 05', 2], ['ean13', '5901234123457', 0], ['upca', '036000291452 51234', 5], ['upca', '036000291452', 0]]) {
    const svg = await (await run('barcode-generator', { type, input })).files[0].blob.text();
    const bars = [...svg.matchAll(/<path stroke="#000000" stroke-width="([\d.]+)" d="([^"]*)"/g)].flatMap(([, wide, lines]) => [...lines.matchAll(/M([\d.]+) ([\d.]+)L[\d.]+ ([\d.]+)/g)].map(([, x, y, end]) => [x - wide / 2, Number(x) + wide / 2, ...[y, end].map(Number).sort((a, b) => a - b)]));
    const digits = [...svg.matchAll(/<path d="([^"]*)" fill="#000000"/g)].map(([, d]) => { const at = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)], [x, y] = [1, 2].map((i) => at.map((pair) => Number(pair[i]))); return [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)]; });
    assert.ok(bars.length > 25, `${input}: ${bars.length} bars`);
    assert.equal(digits.length, input.replace(' ', '').length, input);
    for (const [left, right, top, bottom] of digits) for (const [from, to, high, low] of bars) assert.ok(right <= from || left >= to || bottom <= high || top >= low, `${input}: a digit from ${left} to ${right} lies on the bar at ${from}`);
    assert.equal(digits.filter(([, , , bottom]) => bottom < 80).length, extra, input);
  }
});
test('messages about bar codes are plain sentences', async () => {
  for (const [type, input, message] of [
    ['code39', 'abc', /^Error: Code 39 has no sign for a b c\. .*Write the letters as capitals, or use Code 128\.$/], ['code39', 'A*B', /no sign for \*\. .*Use Code 128\.$/], ['ean13', 'abc', /EAN-13 holds only digits/], ['ean13', '59012341234', /has 12 digits, or 13 with the check digit\. This value has 11/],
    ['ean13', '5901234123450', /for 590123412345 the check digit is 7, not 0/], ['upca', '036000291451', /UPC-A number is wrong: for 03600029145 the check digit is 2, not 1/],
  ]) await assert.rejects(run('barcode-generator', { type, input }), message);
  for (const [type, input] of [['ean13', '978-3-16-148410-0'], ['ean13', '978 3 16 148410 0'], ['ean13', '5901234123457 12'], ['ean13', '590123412345'], ['upca', '03600029145'], ['code39', 'A-1 $/+%.']]) assert.equal((await run('barcode-generator', { type, input })).files.length, 1, input);
});

// ---- Bank account numbers ----

// Check digits for a country and an account, calculated without the tool
const account = (country, rest) => country + String(98n - BigInt([...rest + country + '00'].map((sign) => parseInt(sign, 36)).join('')) % 97n).padStart(2, '0') + rest;
test('the IBAN validator says separately whether country, length, structure and check digits are right', async () => {
  const check = async (input) => { const { text, stats, note } = await run('iban-validator', { input }); return [stats.Valid, ...['Country', 'Length', 'Structure', 'Mod-97'].map((name) => new RegExp(`^${name}: (.*)$`, 'm').exec(text)[1]), note]; };
  assert.deepEqual(await check('DE89 3704 0044 0532 0130 00'), ['Yes', 'DE', '22 (expected 22 for DE)', 'valid', 'valid', undefined]);
  for (const [input, country] of [['ZZ22370400440532013000', 'ZZ'], ['US88370400440532013000', 'US']]) assert.deepEqual(await check(input), ['No', `${country} (not in the IBAN registry)`, '22', 'unknown', 'valid', `${country} is not in the IBAN registry, so there is no IBAN of that country.`]);
  for (const [input, length, wanted, end] of [['IQ46NBIQ8501234567890', 21, 23, '2 characters are missing.'], ['LY280210000000123456', 20, 25, '5 characters are missing.'], ['DE5137040044053201300', 21, 22, '1 character is missing.']]) {
    assert.deepEqual((await check(input)).filter((_, i) => i !== 1), ['No', `${length} (expected ${wanted} for ${input.slice(0, 2)})`, 'not checked, because the length is wrong', 'valid', `The length is wrong: ${length} characters instead of ${wanted}. ${end}`]);
  }
  assert.deepEqual((await check('DE89370400440532013001')).slice(3), ['valid', 'invalid', 'The check digits do not match the rest. Look for a mistyped character.']);
  const letter = await check(account('DE', '37O400440532013000'));
  assert.deepEqual([letter[0], letter[3], letter[4]], ['No', 'character 7 is O, but must be a digit', 'valid']);
  // 99 leaves the same remainder as 02.
  const base = Array.from({ length: 200 }, (_, i) => account('DE', String(370400440532013000n + BigInt(i)))).find((iban) => iban.slice(2, 4) === '02');
  assert.deepEqual([(await check(base))[0], (await check(base.replace('DE02', 'DE99')))[0]], ['Yes', 'No']);
});
test('every country of the IBAN registry has its example', async () => {
  // Examples of the registry of SWIFT
  for (const iban of `AD1200012030200359100100 AE070331234567890123456 AL47212110090000000235698741 AT611904300234573201 AZ21NABZ00000000137010001944 BA391290079401028494 BE68539007547034 BG80BNBG96611020345678 BH67BMAG00001299123456 BI4210000100010000332045181 BR1800360305000010009795493C1 BY13NBRB3600900000002Z00AB00 CH9300762011623852957 CR05015202001026284066 CY17002001280000001200527600 CZ6508000000192000145399
    DE89370400440532013000 DJ2100010000000154000100186 DK5000400440116243 DO28BAGR00000001212453611324 EE382200221020145685 EG380019000500000000263180002 ES9121000418450200051332 FI2112345600000785 FK88SC123456789012 FO6264600001631634 FR1420041010050500013M02606 GB29NWBK60161331926819 GE29NB0000000101904917 GI75NWBK000000007099453 GL8964710001000206 GR1601101250000000012300695 GT82TRAJ01020000001210029690
    HN88CABF00000000000250005469 HR1210010051863000160 HU42117730161111101800000000 IE29AIBK93115212345678 IL620108000000099999999 IQ98NBIQ850123456789012 IS140159260076545510730339 IT60X0542811101000000123456 JO94CBJO0010000000000131000302 KW81CBKU0000000000001234560101 KZ86125KZT5004100100 LB62099900000001001901229114 LC55HEMM000100010012001200023015 LI21088100002324013AA LT121000011101001000 LU280019400644750000 LV80BANK0000435195001
    LY83002048000020100120361 MC5811222000010123456789030 MD24AG000225100013104168 ME25505000012345678951 MK07250120000058984 MN121234123456789123 MR1300020001010000123456753 MT84MALT011000012345MTLCAST001S MU17BOMM0101101030300200000MUR NI45BAPR00000013000003558124 NL91ABNA0417164300 NO9386011117947 OM810180000001299123456 PK36SCBL0000001123456702 PL61109010140000071219812874 PS92PALS000000000400123456702 PT50000201231234567890154 QA58DOHB00001234567890ABCDEFG
    RO49AAAA1B31007593840000 RS35260005601001611379 RU0304452522540817810538091310419 SA0380000000608010167519 SC18SSCB11010000000000001497USD SD2129010501234001 SE4550000000058398257466 SI56263300012039086 SK3112000000198742637541 SM86U0322509800000000270100 SO211000001001000100141 ST23000100010051845310146 SV62CENR00000000000000700025 TL380080012345678910157 TN5910006035183598478831 TR330006100519786457841326 UA213223130000026007233566001 VA59001123000012345678 VG96VPVG0000012345678901 XK051212012345678906 YE15CBYE0001018861234567891234`.split(/\s+/)) {
    const { stats, note } = await run('iban-validator', { input: iban });
    assert.deepEqual([stats.Valid, note], ['Yes', undefined], iban);
    // What finds account numbers in texts has the same lengths.
    assert.equal(IBAN_LENGTHS[iban.slice(0, 2)], iban.length, iban);
  }
});

// ---- Colors ----

test('typing or picking a color belongs to its choice in the color picker', () => {
  assert.deepEqual(Object.fromEntries(design['color-tools'].fields.map((field) => [field.id, field.when?.source])), { value: 'CSS color field', picker: 'Picker', source: undefined });
});

// ---- Percentages, logarithms, dates, Wi-Fi codes ----

test('percentages have no useless zeros, and small ones are not shown as 0', async () => {
  for (const [of, part, expected] of [[50000000, 1, '0.000002%'], [0.3, 15, '5000%'], [250, 15, '6%'], [3, 1, '33.3333333333%'], [1, 0.07, '7%'], [-5, 0, '0%']]) {
    assert.equal((await run('percentage-calculator', { of, part })).stats['Part as a percentage'], expected);
  }
  await assert.rejects(run('percentage-calculator', { of: 1e-300, part: 1e300 }), /too large to show/);
  await assert.rejects(run('percentage-change', { from: 1e-300, to: 1e300 }), /too large to show/);
});
test('a 0 that nothing can be divided by is named by its field, and the other results are shown', async () => {
  for (const [id, values, stats, note] of [
    ['percentage-change', { from: 0, to: 5 }, { Change: 5 }, 'Original to see the percent change.'],
    ['percentage-calculator', { of: 0, part: 15 }, { 'Percentage of whole': 0 }, 'Whole to see the part as a percentage.'],
    ['ratio-calculator', { a: 5, b: 0 }, { Ratio: '1:0' }, 'Second part to see the decimal.'],
  ]) assert.deepEqual(await run(id, values), { stats, note: `Enter a number other than 0 for ${note}` });
  for (const [id, values, label] of [
    ['ratio-calculator', { a: 0, b: 0 }, 'Second part'], ['cagr-calculator', { first: 0 }, 'Starting value'], ['modulo-calculator', { b: 0 }, 'Divisor'], ['quadratic-solver', { a: 0 }, 'A'],
    ['proportion-calculator', { a: 0 }, 'A'], ['proportion-calculator', { b: 0 }, 'B'], ['proportion-calculator', { a: 0, b: 0 }, 'A and B'],
  ]) await assert.rejects(run(id, values), { message: `Enter a number other than 0 for ${label}.` });
  assert.deepEqual(await run('ratio-calculator', { a: 0, b: 5 }), { stats: { Ratio: '0:1', Decimal: 0 } });
  assert.deepEqual(await run('percentage-change', { from: -4, to: 5 }), { stats: { Change: 9, 'Percent change': '225%' } });
});
test('amounts with commas between thousands stay whole in the averages, and a note says so', async () => {
  const input = '1,234.50\n2,000.00\n875.25', read = 'Commas were read as thousands separators: 1,234.50 is 1234.50. Put a space after each comma if they separate the numbers.';
  assert.deepEqual(await run('average-calculator', { input }), { stats: { Count: 3, Mean: 1369.91666667, Median: 1234.5, Minimum: 875.25, Maximum: 2000 }, note: read });
  assert.deepEqual(await run('weighted-average', { input, weights: '1 1 2' }), { stats: { 'Weighted average': 1246.25 }, note: `Numbers: ${read}` });
  assert.deepEqual(await run('weighted-average', { input: '1 2', weights: '1,000 3,000' }), { stats: { 'Weighted average': 1.75 }, note: `Weights: ${read.replace('1,234.50 is 1234.50', '1,000 is 1000')}` });
  for (const list of ['10, 20, 30, 40', '10,20,30,40', '10;20\n30 40']) assert.deepEqual(await run('average-calculator', { input: list }), { stats: { Count: 4, Mean: 25, Median: 25, Minimum: 10, Maximum: 40 }, note: undefined });
  assert.deepEqual(await run('weighted-average', { input: '100,200,300', weights: '1,1,2' }), { stats: { 'Weighted average': 225 }, note: undefined });
  // Long whole numbers, which other calculators keep exactly
  assert.equal((await run('weighted-average', { input: '9007199254740993 9007199254740993', weights: '1 1' })).stats['Weighted average'], 9007199254740992);
  await assert.rejects(run('weighted-average', { input: '1,234.50', weights: '3' }), /^Error: Use the same number of values and weights\. Numbers: Commas were read as separators between numbers: 1,234\.50 is 1 and 234\.50\./);
});
test('keys that are whole numbers stay in their place in the YAML tools', async () => {
  assert.equal((await run('toml-to-yaml', { input: 'b = 1\n2024 = 1\n2023 = 2\n[t]\nz = 1\n7 = 1\n3 = 2' })).text, 'b: 1\n"2024": 1\n"2023": 2\nt:\n  z: 1\n  "7": 1\n  "3": 2\n');
  assert.equal((await run('yaml-outline', { input: '!!omap\n- b: 1\n- 2024: 1\n- 2023: 2' })).text, 'b: 1\n2024: 1\n2023: 2');
  assert.equal((await run('yaml-outline', { input: 'years: !!omap\n- b: 1\n- 2024: {z: 1, 5: 1, 4: 1}\n- 2023: 2' })).text, 'years\n  b: 1\n  2024:\n    z: 1\n    5: 1\n    4: 1\n  2023: 2');
});
test('reading calendar files loads the search for dates and not the one for mail addresses and phone numbers', async () => {
  const loaded = new Set(), follow = async (url) => {
    if (loaded.has(url.pathname)) return;
    loaded.add(url.pathname);
    for (const [, path] of (await readFile(url, 'utf8')).matchAll(/^(?:import|export)\b[^'"]*?from '(\.[^']+)'/gm)) await follow(new URL(path, url));
  };
  await follow(new URL('../../src/shared/ics.js', import.meta.url));
  const names = [...loaded].map((path) => path.split('/').at(-1));
  assert.ok(names.includes('extract-values.js'));
  assert.deepEqual(names.filter((name) => ['extract.js', 'extract-mail.js', 'extract-phones.js'].includes(name)), []);
});

test('the logarithm of every number above 0 is calculated, in every base above 0', async () => {
  for (const [value, base, expected] of [[1e-7, 10, -7], [10, 1e-7, -1 / 7], [5e-324, 2, -1074], [1000, 10, 3], [1e-300, 1e-300, 1]]) {
    const { Logarithm: result } = (await run('logarithm-calculator', { value, base })).stats;
    assert.ok(Math.abs(result - expected) < 1e-11, `${value} in base ${base}: ${result}`);
  }
  await assert.rejects(run('logarithm-calculator', { value: 0 }), /^Error: Number: enter a value above 0/);
  await assert.rejects(run('logarithm-calculator', { base: -1 }), /^Error: Base: enter a value above 0/);
  const { min } = utilities['logarithm-calculator'].fields[0];
  assert.equal(min, undefined);
});

test('holidays are read with commas, spaces and names, and a line that cannot be read is named', async () => {
  const days = async (holidays) => (await run('working-days', { start: '2026-12-21', end: '2027-01-03', holidays })).stats.Weekdays;
  assert.equal(await days(''), 10);
  for (const holidays of ['2026-12-25\n2027-01-01', '2026-12-25, 2027-01-01', '2026-12-25; 2027-1-1', '2026-12-25 2027-01-01', '2026-12-25 Christmas\r\n\r\nNew Year 2027: 2027-01-01', '2026-12-25 Christmas, 2027-01-01 New Year', '2026-12-25 - 1st day of Christmas\n2027-01-01',
    '1. 2026-12-25\n\n2. 2027-01-01', '1,2026-12-25,Christmas\n2,2027-01-01,New Year', 'Christmas - 2026-12-25, New Year - 2027-01-01', '2026-12-25T00:00:00+01:00 and 2027-01-01', '2026-12-25 December 25, 2027-01-01 (1er janvier)', '2026-12-25 (Fri), 2027-01-01 (Fri)', '- 2026-12-25 Covid-19 day\n- 2027-01-01 Day 2 of 3']) {
    assert.equal(await days(holidays), 8, holidays);
  }
  for (const [holidays, message] of [
    ['2026-12-25\nChristmas', /line 2: "Christmas" is not a date such as/], ['2026-12-25, 2026-02-30', /line 1: 2026-02-30 is not in the calendar/], ['2026-13-01', /2026-13-01 is not in the calendar/],
    ['2026-12-25, 01/01/2027', /line 1: "01\/01\/2027" is not a date/], ['2026-12-25, 1.1.2027', /"1\.1\.2027"/], ['2026-12-25, 1 January 2027', /"1 January 2027"/], ['2026-12-25, January 1, 2027', /"January 1, 2027"/],
    ['20261225', /"20261225"/], ['2026-12-24 - 2026-12-31', /each day of a range/], ['2026-12-24 to 2026-12-31', /each day of a range/],
    // A further day beside a full date
    ...[[', 28'], [' 28'], [', 28 December', '28 December'], [', Dec 28', 'Dec 28'], ['/28'], [' - 28'], ['-28'], [' -> 28'], [' Christmas, 28'], [' and 28'], [', Mon 28'], [', 28, 29'], [', the 28th', '28th'], [', 28. Dezember', '28. Dezember'], [', 28 décembre', '28 décembre'], [', 28 de diciembre', '28 de diciembre'], [', 28-Dec', '28-Dec'], [', 12月28日', '12月28']].map(([more, named = '28']) => ['2026-12-25' + more, new RegExp(`"${named}" is not a date`)]),
    ['24, 2026-12-25', /"24" is not a date/], ['2026-07-03 4th of July', /"4th of July" is not a date/],
    // Other ways to write a range
    ...['2026-12-24 -> 2026-12-28', '2026-12-24 → 2026-12-28', '2026-12-24 bis 2026-12-28', '2026-12-24 through to 2026-12-28', '2026-12-24 (Thu) - 2026-12-28 (Mon)', '2026-12-24, Thursday – 2026-12-28, Monday', '2026-12-24 Thu to Mon 2026-12-28', '2026-12-24 Break - 2026-12-28', '2026-12-24/2026-12-28', '2026-12-24T00:00 - 2026-12-28T00:00', 'between 2026-12-24 and 2026-12-28', '2026-12-24 until 28', '2026-12-24 until Monday', 'from 2026-12-24'].map(holidays => [holidays, /each day of a range/]),
  ]) await assert.rejects(days(holidays), (error) => message.test(error.message) && error.message.startsWith('Holiday dates, line '), holidays);
  // A number that stays in a name could be meant as a day, so a note shows it.
  const note = async (holidays) => (await run('working-days', { start: '2026-12-21', end: '2027-01-03', holidays })).note;
  assert.equal(await note('2026-12-25 Day 2 of 3\n2027-01-01 New Year 2027'), 'Read as names and not as further dates: "Day 2 of 3".');
  assert.equal(await note('2026-07-04 4th of July\n2026-12-25T00:00:00Z Christmas'), undefined);
  await assert.rejects(run('working-days', { start: '2026-02-30' }), /^Error: Start date: enter a valid calendar date/);
  await assert.rejects(run('date-difference', { end: '' }), /^Error: End date: enter a valid calendar date/);
});

test('lists of time zones have the present names, and older names of stored values are converted', async () => {
  const pairs = { 'Asia/Calcutta': 'Asia/Kolkata', 'Europe/Kiev': 'Europe/Kyiv', 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Asia/Rangoon': 'Asia/Yangon', 'Asia/Katmandu': 'Asia/Kathmandu', 'America/Godthab': 'America/Nuuk', 'America/Buenos_Aires': 'America/Argentina/Buenos_Aires', 'Pacific/Truk': 'Pacific/Chuuk' };
  for (const [id, field] of [['timezone-converter', 'zone'], ['meeting-window-finder', 'zoneA'], ['meeting-window-finder', 'zoneC']]) {
    const { options, value } = tools[id].fields.find((entry) => entry.id === field);
    assert.equal(options[0], 'UTC');
    assert.deepEqual(options.slice(1), [...new Set(options.slice(1))].sort());
    assert.ok(options.includes(value));
    for (const [old, present] of Object.entries(pairs)) {
      assert.ok(options.includes(present) && !options.includes(old), present);
      assert.equal(tools[id].upgrade({ [field]: old })[field], present);
    }
    assert.deepEqual(tools[id].upgrade({ input: 'x' }), { input: 'x' });
  }
  // Every zone that version 1.1.0 could store has a name in the list, with the same clock.
  const at = Date.UTC(2026, 6, 1);
  for (const old of Intl.supportedValuesOf('timeZone')) {
    const now = currentZone(old), clock = (timeZone) => new Date(at).toLocaleString('en', { timeZone });
    assert.ok(zoneNames().includes(now), old);
    if (now !== old) assert.equal(clock(now), clock(old), old);
  }
  assert.equal(currentZone('Etc/UTC'), 'UTC');
  assert.equal(currentZone('No/Where'), 'No/Where');
  assert.match((await run('timezone-converter', { input: '2026-01-01T12:00:00Z', zone: 'Asia/Kolkata' })).stats['Asia/Kolkata'], /17:30:00/);
});

test('second names of time zones are found in browsers that give them back as they are', { skip: typeof Temporal === 'undefined' && 'Those browsers have Temporal.' }, (t) => {
  const { DateTimeFormat } = Intl;
  t.mock.method(Intl, 'DateTimeFormat', function (locale, options) { return { resolvedOptions: () => ({ ...new DateTimeFormat(locale, options).resolvedOptions(), timeZone: options.timeZone }) }; });
  for (const [old, now] of [['US/Pacific', 'America/Los_Angeles'], ['GB', 'Europe/London'], ['NZ', 'Pacific/Auckland'], ['Brazil/East', 'America/Sao_Paulo'], ['Etc/UTC', 'UTC'], ['Asia/Calcutta', 'Asia/Kolkata'], ['No/Where', 'No/Where']]) assert.equal(currentZone(old), now);
});

test('a code for a network with a password needs the password', async () => {
  for (const auth of ['WPA', 'WEP']) await assert.rejects(run('wifi-qr', { ssid: 'Home', auth }), new RegExp(`Enter the network password. A ${auth} network has one`));
  assert.equal((await run('wifi-qr', { ssid: 'Home', auth: 'WPA', pass: 'long password' })).note, undefined);
  assert.equal((await run('wifi-qr', { ssid: 'Home', auth: 'nopass' })).files.length, 2);
  assert.match((await run('wifi-qr', { ssid: 'Home', auth: 'nopass', pass: 'secret' })).note, /password is not in the code/);
});

test('the banner draws common signs and letters with accents, and names what it cannot draw', async () => {
  const banner = (input) => run('ascii-art', { input, mode: 'Hashes' });
  const question = (await banner('?')).text;
  for (let code = 33; code < 127; code++) {
    const { text, note } = await banner(String.fromCharCode(code));
    assert.ok(text.trim() && note === undefined && (text !== question || code === 63), String.fromCharCode(code));
  }
  const accents = await banner('É');
  assert.equal(accents.text, (await banner('E')).text);
  assert.match(accents.note, /É as E\./);
  assert.equal((await banner('e\u0301')).text, accents.text);
  assert.equal((await banner('Straße “Ü”')).text, (await banner('STRASSE "Ü"')).text);
  assert.equal((await banner('Straße “Ü”')).note, undefined);
  assert.notEqual((await banner('Ü')).text, (await banner('U')).text);
  assert.equal((await banner('a\u00a0b\u00ad')).text, (await banner('A B')).text);
  const missing = await banner('A東👩‍👩‍👧東');
  assert.equal(missing.text, (await banner('A???')).text);
  assert.match(missing.note, /no drawing for 東, 👩‍👩‍👧\./);
  assert.deepEqual(await banner('ẞ'), await banner('ß'));
  assert.equal((await banner('1\ufe0f\u20e3')).text, (await banner('1')).text);
  for (const [written, plain] of [['#\ufe0f\u20e3 *\u20e3', '# *'], ['!\ufe0e', '!'], ['AUF\u200cLAGE', 'AUFLAGE']]) assert.deepEqual(await banner(written), await banner(plain));
  // Signs whose meaning depends on their mark, and characters that only some fonts have
  for (const [sign, name] of [['≠', '≠'], ['=\u0338', '=\u0338'], ['≮', '≮'], ['\uf8ff', '\uf8ff (U+F8FF)'], ['\u{f0001}', '\u{f0001} (U+F0001)'], ['\u0378', '\u0378 (U+0378)'], ['\ud83d', '\ud83d (U+D83D)']]) {
    const { text, note } = await banner(`A${sign}B`);
    assert.equal(text, (await banner('A?B')).text, name);
    assert.equal(note, `There is no drawing for ${name}. A question mark stands for each.`);
  }
  for (const hidden of ['\0', '\x07', '\u200b', '\ufeff', '\u202e']) assert.deepEqual(await banner(`A${hidden}B`), await banner('AB'));
});
