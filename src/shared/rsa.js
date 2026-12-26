// RSA keys and signatures for pages without Web Crypto, which browsers offer only on localhost and HTTPS. No page access.
// The numbers are BigInt. The browser calculates with these itself, so this is also fast where it does not compile scripts,
// as Safari on a page over plain HTTP: a key of 2048 bits takes a second or two. In JavaScript alone it took up to a minute.
import { sha256 } from '@noble/hashes/sha2.js';
import { derParts } from './certificates.js';

const EXPONENT = 65537n;
const toBytes = value => { const hex = value.toString(16), even = hex.padStart(hex.length + hex.length % 2, '0'); return Uint8Array.from(even.match(/../g), pair => parseInt(pair, 16)); };
/** The number that bytes are, the highest one first. */
export const numberOf = bytes => BigInt('0x0' + Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join(''));

// base ** power % modulus, five bits of the power at a time
function powerOf(base, power, modulus) {
  const small = [1n, base % modulus];
  while (small.length < 32) small.push(small.at(-1) * small[1] % modulus);
  let result = 1n;
  for (const digit of power.toString(32)) {
    for (let i = 0; i < 5; i++) result = result * result % modulus;
    const value = parseInt(digit, 32);
    if (value) result = result * small[value] % modulus;
  }
  return result;
}
// The number that gives 1 with `value`, by Euclid's method
function inverse(value, modulus) {
  let [a, b, x, y] = [modulus, value % modulus, 0n, 1n];
  while (b) { const times = a / b; [a, b, x, y] = [b, a - times * b, y, x - times * y]; }
  return (x + modulus) % modulus;
}
const commonFactor = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };

// ---- Primes
const small = [];
for (let n = 3; n < 2000; n += 2) if (!small.some(prime => n % prime === 0)) small.push(n);
const smallPrimes = small.map(BigInt);
function randomNumber(bits) {
  const bytes = crypto.getRandomValues(new Uint8Array(Math.ceil(bits / 8)));
  bytes[0] &= 255 >> (bytes.length * 8 - bits);
  return numberOf(bytes);
}
// The test of Miller and Rabin. A number that is no prime passes one round with a chance of less than 1 in 4, a random one
// of this size far more seldom. OpenSSL and NIST ask for 5 rounds or more for primes that were chosen at random.
function isPrime(value, times = 20) {
  const less = value - 1n;
  let odd = less, twos = 0;
  while (!(odd & 1n)) { odd >>= 1n; twos++; }
  rounds: for (let i = 0; i < times; i++) {
    // 2 is the first base, because it ends the test for nearly every number that is no prime.
    let rest = powerOf(i ? randomNumber(value.toString(2).length - 1) + 2n : 2n, odd, value);
    if (rest === 1n || rest === less) continue;
    for (let k = 1; k < twos; k++) {
      rest = rest * rest % value;
      if (rest === less) continue rounds;
    }
    return false;
  }
  return true;
}
// A prime whose two highest bits are set, so that two of them make a key of the full length
function randomPrime(bits) {
  for (;;) {
    const value = randomNumber(bits) | 3n << BigInt(bits - 2) | 1n;
    if (value % EXPONENT !== 1n && smallPrimes.every(prime => value % prime) && isPrime(value)) return value;
  }
}

// ---- The form in files
const join = lists => Uint8Array.from(lists.flatMap(list => [...list]));
function der(tag, ...parts) {
  const content = join(parts), length = content.length < 128 ? [content.length] : (bytes => [128 | bytes.length, ...bytes])(toBytes(BigInt(content.length)));
  return join([[tag], length, content]);
}
const integer = value => { const bytes = toBytes(value); return der(2, bytes[0] > 127 ? [0] : [], bytes); };
const sequence = (...parts) => der(0x30, ...parts);
// 1.2.840.113549.1.1.1 without parameters
const algorithm = sequence(der(6, [42, 134, 72, 134, 247, 13, 1, 1, 1]), der(5));
/** The bytes of a "PUBLIC KEY" file for the two numbers of an RSA key. */
export const rsaPublicKey = (modulus, exponent) => sequence(algorithm, der(3, [0], sequence(integer(modulus), integer(exponent))));

/** A new key: the bytes of the "PUBLIC KEY" and of the "PRIVATE KEY" file. */
export function newRsaKey(bits) {
  const half = bits / 2, first = randomPrime(half);
  let second;
  do second = randomPrime(half); while ((first > second ? first - second : second - first) >> BigInt(half - 100) === 0n);
  const [p, q] = first > second ? [first, second] : [second, first], modulus = p * q;
  const secret = inverse(EXPONENT, (p - 1n) * (q - 1n) / commonFactor(p - 1n, q - 1n));
  const numbers = [0n, modulus, EXPONENT, secret, p, q, secret % (p - 1n), secret % (q - 1n), inverse(q, p)];
  return { publicKey: rsaPublicKey(modulus, EXPONENT), privateKey: sequence(integer(0n), algorithm, der(4, sequence(...numbers.map(integer)))) };
}

// ---- Signatures: RSASSA-PKCS1-v1_5 with SHA-256
// What is signed: the hash behind its name and a filling, as long as the key
const sha256Name = [48, 49, 48, 13, 6, 9, 96, 134, 72, 1, 101, 3, 4, 2, 1, 5, 0, 4, 32];
function filled(message, length) {
  const hash = sha256(message), rest = length - 3 - sha256Name.length - hash.length;
  if (rest < 8) throw new Error('The RSA key is too short.');
  return join([[0, 1], new Uint8Array(rest).fill(255), [0], sha256Name, hash]);
}
const numbersOf = bytes => derParts(bytes).map(part => numberOf(part.content));
const publicNumbers = publicKey => numbersOf(derParts(publicKey)[1].content.subarray(1));
const lengthOf = modulus => toBytes(modulus).length;

export function rsaSign(privateKey, message) {
  const [, modulus, exponent, , p, q, forP, forQ, forBoth] = numbersOf(derParts(privateKey)[2].content);
  const length = lengthOf(modulus), value = numberOf(filled(message, length));
  const [a, b] = [powerOf(value, forP, p), powerOf(value, forQ, q)], signature = b + ((a - b) % p + p) * forBoth % p * q;
  // A mistake in one of the two halves would give the key away.
  if (powerOf(signature, exponent, modulus) !== value) throw new Error('The RSA key is damaged.');
  const bytes = toBytes(signature), result = new Uint8Array(length);
  result.set(bytes, length - bytes.length);
  return result;
}
export function rsaVerify(publicKey, signature, message) {
  const [modulus, exponent] = publicNumbers(publicKey), length = lengthOf(modulus), value = numberOf(signature);
  return signature.length === length && value < modulus && powerOf(value, exponent, modulus) === numberOf(filled(message, length));
}
