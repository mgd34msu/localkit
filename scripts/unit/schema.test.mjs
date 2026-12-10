import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  asHex,
  base64url,
  clamp,
  formatNumber,
  fromBase64,
  fromHex,
  parseList,
  precision,
  toBase64,
} from '../../src/tools/schema.js';

test('hex round trip', () => {
  assert.equal(asHex(fromHex('deadBEEF')), 'deadbeef');
  assert.equal(asHex(fromHex('01 02 ff')), '0102ff');
  assert.throws(() => fromHex('xyz'));
  assert.throws(() => fromHex('abc'));
});

test('base64 round trip including unicode', () => {
  const bytes = new TextEncoder().encode('Alpine 🔐 data');
  assert.deepEqual(fromBase64(toBase64(bytes)), bytes);
  assert.equal(new TextDecoder().decode(fromBase64(toBase64(bytes))), 'Alpine 🔐 data');
  assert.equal(toBase64(new Uint8Array([0xfb, 0xff, 0xfe])), '+//+');
});

test('base64url alphabet and padding', () => {
  assert.equal(base64url(new Uint8Array([0xfb, 0xff, 0xfe])), '-__-');
  assert.deepEqual(fromBase64('-__-'), new Uint8Array([0xfb, 0xff, 0xfe]));
  assert.deepEqual(fromBase64('-__-'), fromBase64('+//+'));
});

test('clamp bounds', () => {
  assert.equal(clamp(5, 0, 10), 5);
  assert.equal(clamp(-3, 0, 10), 0);
  assert.equal(clamp(99, 0, 10), 10);
});

test('precision rounds to 12 significant digits', () => {
  assert.equal(precision(1.2000), 1.2);
  assert.equal(precision(0.1 + 0.2), 0.3);
  assert.equal(precision(Infinity), Infinity);
  assert.equal(precision(NaN), NaN);
});

test('formatNumber groups thousands', () => {
  assert.equal(formatNumber(1234567), '1,234,567');
  assert.equal(formatNumber(-98765.5), '-98,765.5');
});

test('parseList parses numbers and rejects junk', () => {
  assert.deepEqual(parseList('1, 2.5 ,3'), [1, 2.5, 3]);
  assert.deepEqual(parseList('4\n5\n\n6'), [4, 5, 6]);
  assert.throws(() => parseList(''));
  assert.throws(() => parseList('a, b'));
});
