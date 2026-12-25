// Makes passwords and rates them. No page access.
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { randomInt, randomText } from '../tools/schema.js';
import { guessPassword, OLD_WORDS } from './password-guesses.js';

const LETTERS = 'abcdefghijklmnopqrstuvwxyz', KINDS = [LETTERS, LETTERS.toUpperCase(), '0123456789'], SYMBOLS = '!@#$%^&*()-_=+[]{};:,.<>?';
const PHRASE_WORDS = 6;

// Both return { password, bits }. `bits` comes from how the password is made: it is the base-2 logarithm of how many
// different passwords the same settings can give.
// A password has at least one small letter, one capital, one digit and, if they are wanted, one symbol. Many sites ask for that.
export function makePassword({ length = 20, symbols = true } = {}) {
  const kinds = [...KINDS, ...(symbols ? [SYMBOLS] : [])], size = kinds.join('').length;
  // The share of all texts that has every kind: all, less those without one kind, plus those without two of them, and so on.
  let share = 0;
  for (let left = 0; left < 2 ** kinds.length; left++) {
    const missing = kinds.filter((kind, at) => left >> at & 1);
    share += (-1) ** missing.length * ((size - missing.join('').length) / size) ** length;
  }
  return { password: randomText(kinds, length), bits: length * Math.log2(size) + Math.log2(share) };
}
const phraseBits = (words, list) => words * Math.log2(list.length) + Math.log2(90);
export function makePhrase() {
  const words = Array.from({ length: PHRASE_WORDS }, () => wordlist[randomInt(wordlist.length)]);
  return { password: [...words.map((word, i) => i ? word[0].toUpperCase() + word.slice(1) : word), 10 + randomInt(90)].join('-'), bits: phraseBits(PHRASE_WORDS, wordlist) };
}

// The same limits as in Password Strength.
export const rate = bits => ({ bits: Math.round(bits), label: bits < 28 ? 'Very weak' : bits < 45 ? 'Weak' : bits < 65 ? 'Fair' : bits < 90 ? 'Strong' : 'Excellent' });
// For a password that somebody has typed: by the number of guesses that its pieces take. Phrases in the form of
// makePhrase() count by their words.
export async function rateTyped(password) {
  const words = /^[a-z]+(?:-[A-Z][a-z]+)+-[1-9]\d$/.test(password) ? password.toLowerCase().split('-').slice(0, -1) : [];
  const list = words.length ? [OLD_WORDS, wordlist].find(known => words.every(word => known.includes(word))) : null;
  return rate(Math.min((await guessPassword(password)).bits, list ? phraseBits(words.length, list) : Infinity));
}
