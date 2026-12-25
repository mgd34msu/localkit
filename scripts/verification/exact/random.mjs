// Tools that draw random values. No check can name the values, so each tool draws so many that everything it may give
// turns up, and it runs twice, because the second draw has to be another one. A right tool fails less than once in a
// billion runs.
import assert from 'node:assert/strict';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { readResult } from '../browser.mjs';
import { madeInRun } from '../compare.mjs';

const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
// Presses the button again and waits until the page has replaced the result.
async function again(page) {
  await page.evaluate(() => (document.querySelector('#result').firstElementChild.dataset.before = ''));
  await page.locator('#tool-form #run').click();
  await page.waitForFunction(() => !document.querySelector('#result [data-before]') && document.querySelector('#result').firstElementChild && !document.querySelector('#tool-form[aria-busy]'), null, { timeout: 200000 });
  return readResult(page);
}
// `both` gets the lines of the two draws together, for what one draw alone would miss too often.
const random = (input, check, { both, ...more } = {}) => ({
  input,
  varies: ['text'],
  ...more,
  async check(shown, tools) {
    await check(shown.text, shown, tools.values, tools);
    const other = await again(tools.page);
    assert.equal(other.error, undefined);
    assert.notEqual(other.text, shown.text, 'The second run gives the same values');
    both?.(shown.text + '\n' + other.text);
  },
});
const linesOf = (text, count) => {
  const lines = text.split('\n');
  assert.equal(lines.length, count, 'Number of lines');
  return lines;
};
// All of the wanted values occur, and nothing else.
const allOf = (drawn, wanted) => assert.deepEqual([...new Set(drawn)].sort(), [...new Set(wanted)].sort());
const unique = (lines, pattern) => {
  assert.equal(new Set(lines).size, lines.length, 'A value occurs twice');
  for (const line of lines) assert.match(line, pattern);
};
// About 256 / e^16 of the 256 values of a byte are missing among 4096 random bytes.
const bytes = (encoding, pattern) =>
  random({ count: 4096 }, (text) => {
    assert.match(text, pattern);
    const all = Buffer.from(text, encoding);
    assert.equal(all.length, 4096);
    assert.ok(new Set(all).size > 245, `Only ${new Set(all).size} different bytes`);
  }, { stats: { Bytes: '4096', 'Random bits': '32768' } });

export const exact = {
  'random-hex': bytes('hex', /^[a-f0-9]{8192}$/),
  'random-base64': bytes('base64', /^[A-Za-z0-9+/]{5462}==$/),
  'secret-generator': bytes('base64url', /^[A-Za-z0-9_-]{5462}$/),
  'random-number': random({ min: -3, max: 16, count: 1000 }, (text) => allOf(linesOf(text, 1000).map(Number), Array.from({ length: 20 }, (_, i) => i - 3))),
  'random-color': random({ count: 100 }, (text, { swatches }) => {
    const colours = linesOf(text, 100);
    assert.deepEqual(swatches, colours);
    for (const colour of colours) assert.match(colour, /^#[0-9a-f]{6}$/);
    assert.ok(new Set(colours).size > 95);
    allOf(colours.join('').replaceAll('#', ''), '0123456789abcdef');
  }),
  'random-name': random({ input: 'Ada\nBo\nCy\nDee', count: 300 }, (text) => allOf(linesOf(text, 300), ['Ada', 'Bo', 'Cy', 'Dee'])),
  'random-picker': [
    random({ input: 'Ada\nBo\nCy\nDee', count: 300, unique: false }, (text) => allOf(linesOf(text, 300), ['Ada', 'Bo', 'Cy', 'Dee'])),
    // Without replacement every item comes once, in another order.
    random({ input: letters.split('').join('\n'), count: 62, unique: true }, (text, _, { input }) => {
      assert.notEqual(text, input);
      assert.deepEqual(linesOf(text, 62).sort(), input.split('\n').sort());
    }),
  ],
  'random-string': random({ count: 100, length: 40 }, (text) => {
    unique(linesOf(text, 100), /^.{40}$/);
    allOf(text.replaceAll('\n', ''), letters);
  }),
  'nanoid-generator': random({ count: 100, size: 40 }, (text) => {
    unique(linesOf(text, 100), /^.{40}$/);
    allOf(text.replaceAll('\n', ''), letters + '-_');
  }),
  'pin-generator': random({ count: 100, length: 16 }, (text) => {
    unique(linesOf(text, 100), /^\d{16}$/);
    allOf(text.replaceAll('\n', ''), '0123456789');
  }, { both: (text) => assert.match(text, /^0/m, 'No PIN starts with 0') }),
  'token-generator': random({ count: 10 }, (text) => unique(linesOf(text, 10), /^[0-9a-f]{32}$/), { stats: { Tokens: '10', 'Characters each': '32' } }),
  'passphrase-generator': random({ count: 30 }, (text) => {
    const words = text.split('-');
    assert.equal(words.length, 30);
    assert.ok(words.every((word) => wordlist.includes(word)), 'A word that is not in the list of BIP-39');
    assert.ok(new Set(words).size > 20);
  }, { stats: { Words: '30', 'Random bits': '330' } }),
  // RFC 9562: the version and the variant are fixed, 122 bits are random.
  'uuid-generator': [
    random({ count: 1000 }, (text) => unique(linesOf(text, 1000), /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/)),
    random({ version: 'v7', count: 5 }, (text, shown, values, tools) => {
      const lines = linesOf(text, 5);
      unique(lines, /^[a-f0-9]{8}-[a-f0-9]{4}-7[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/);
      for (const line of lines) madeInRun(Number.parseInt(line.replace('-', '').slice(0, 12), 16), tools);
    }),
  ],
  'dice-roller': random({ count: 1000 }, (text, { stats }) => {
    const faces = text.split(', ').map(Number);
    assert.equal(faces.length, 1000);
    allOf(faces, [1, 2, 3, 4, 5, 6]);
    assert.deepEqual([stats.Total, stats.Rolls], [String(faces.reduce((sum, face) => sum + face, 0)), '1000']);
  }),
  'shuffle-lines': random({ input: letters.split('').join('\n') + '\n Beta \n' }, (text, _, { input }) => {
    assert.notEqual(text, input);
    assert.deepEqual(text.split('\n').sort(), input.split('\n').sort());
  }),
};
