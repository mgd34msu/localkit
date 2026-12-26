// Keys from passwords, PBKDF2 with SHA-256 and scrypt, as WebAssembly. No page access.
//
// Browsers offer Web Crypto only on localhost and HTTPS, and never scrypt. Safari also compiles no script of a page that
// comes over plain HTTP from another computer. One key of the vault takes 14 seconds in JavaScript there and 1.4 seconds
// this way, because WebAssembly turns bits with one instruction and needs no checks of types. Elsewhere it is a bit faster, too.
// Only the rounds are WebAssembly, and it is put together here from its instructions, so that every one of them can be read.
// Where the browser has none, as Safari in its lockdown mode, these functions fail and crypto.js uses JavaScript.
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { pbkdf2 as pbkdf2Once } from '@noble/hashes/pbkdf2.js';
import { nextTurn } from './turns.js';

// ---- Instructions. Everything is a 32-bit number, and a function is a list of bytes.
const unsigned = value => { const bytes = []; do { bytes.push(value & 127 | (value > 127 ? 128 : 0)); value >>>= 7; } while (value); return bytes; };
const signed = value => {
  const bytes = [];
  for (;; value >>= 7) {
    const last = value >= -64 && value < 64;
    bytes.push(value & 127 | (last ? 0 : 128));
    if (last) return bytes;
  }
};
const get = local => [0x20, ...unsigned(local)], set = local => [0x21, ...unsigned(local)], tee = local => [0x22, ...unsigned(local)];
const number = value => [0x41, ...signed(value | 0)];
const ADD = 0x6a, TAKE = 0x6b, AND = 0x71, XOR = 0x73, SHIFT_LEFT = 0x74, SHIFT_RIGHT = 0x76, TURN_LEFT = 0x77, TURN_RIGHT = 0x78;
// Memory at the address in a local, plus a fixed distance
const load = (local, distance) => [...get(local), 0x28, 2, ...unsigned(distance)];
const store = (local, distance, value) => [...get(local), ...value, 0x36, 2, ...unsigned(distance)];
// Repeats `body` until the local `count` has gone down to 0.
const repeat = (count, body) => [0x03, 0x40, ...body, ...get(count), ...number(1), TAKE, ...tee(count), 0x0d, 0, 0x0b];
const each = (count, make) => Array.from({ length: count }, (_, i) => make(i)).flat();

const sized = list => [...unsigned(list.length), ...list], section = (id, list) => [id, ...sized(list)];
const text = value => sized([...value].map(letter => letter.charCodeAt(0)));
// A module with one function run(...) of `given` numbers, which uses `locals` more, and `pages` of 64 KB of memory.
function build({ given, locals, pages, body }) {
  const code = [1, ...unsigned(locals), 0x7f, ...body, 0x0b];
  const bytes = Uint8Array.from([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, [1, 0x60, given, ...Array(given).fill(0x7f), 0]), ...section(3, [1, 0]), ...section(5, [1, 0, ...unsigned(pages)]),
    ...section(7, [2, ...text('memory'), 2, 0, ...text('run'), 0, 0]), ...section(10, [1, ...sized(code)]),
  ]);
  return WebAssembly.instantiate(bytes).then(({ instance }) => instance.exports);
}

// ---- SHA-256
// The numbers of the standard: 32 bits of the fractions of the square and cube roots of the first primes.
const primes = [];
for (let n = 2; primes.length < 64; n++) if (!primes.some(prime => n % prime === 0)) primes.push(n);
function rootBits(prime, power) {
  const wanted = BigInt(prime) << BigInt(32 * power);
  let low = 0n, high = 1n << 40n;
  while (high - low > 1n) { const middle = (low + high) / 2n; if (middle ** BigInt(power) <= wanted) low = middle; else high = middle; }
  return Number(BigInt.asIntN(32, low));
}
const START = primes.slice(0, 8).map(prime => rootBits(prime, 2)), ROUNDS = primes.map(prime => rootBits(prime, 3));

// Adds one block to a state. The 16 words of the block are in the locals from `words`, the eight of the state from `state`.
// The new state is left in the eight locals from `work`, in the order that `names` tells. `help` is a free local.
function shaBlock({ state, words, work, help }) {
  const word = i => words + (i & 15), turn = (local, by) => [...get(local), ...number(by), TURN_RIGHT], shift = (local, by) => [...get(local), ...number(by), SHIFT_RIGHT];
  const code = each(8, i => [...get(state + i), ...set(work + i)]);
  let names = Array.from({ length: 8 }, (_, i) => work + i);
  for (let i = 0; i < 64; i++) {
    const [a, b, c, d, e, f, g, h] = names;
    if (i > 15) {
      const early = word(i + 1), late = word(i + 14);
      code.push(...get(word(i)), ...turn(early, 7), ...turn(early, 18), XOR, ...shift(early, 3), XOR, ADD, ...get(word(i + 9)), ADD,
        ...turn(late, 17), ...turn(late, 19), XOR, ...shift(late, 10), XOR, ADD, ...set(word(i)));
    }
    code.push(...get(h), ...turn(e, 6), ...turn(e, 11), XOR, ...turn(e, 25), XOR, ADD, ...get(f), ...get(g), XOR, ...get(e), AND, ...get(g), XOR, ADD,
      ...number(ROUNDS[i]), ADD, ...get(word(i)), ADD, ...tee(help), ...get(d), ADD, ...set(d));
    code.push(...get(help), ...turn(a, 2), ...turn(a, 13), XOR, ...turn(a, 22), XOR, ADD, ...get(a), ...get(b), XOR, ...get(c), AND, ...get(a), ...get(b), AND, XOR, ADD, ...set(h));
    names = [h, a, b, c, d, e, f, g];
  }
  code.push(...each(8, i => [...get(names[i]), ...get(state + i), ADD, ...set(names[i])]));
  return { code, names };
}

// Memory of the rounds of PBKDF2, in words: 0 to 7 the state after the inner key, 8 to 15 after the outer key, 16 to 23 the
// last result, 24 to 31 all results of the key so far, mixed. run(rounds) goes on from there.
// run(0) adds the block in the words 32 to 47 to the state in 0 to 7.
let rounds;
function shaRounds() {
  const ROUNDS_LEFT = 0, ZERO = 1, INNER = 2, OUTER = 10, KEY = 18, WORDS = 26, WORK = 42, HELP = 50;
  // Both blocks hold 32 bytes and the padding of the standard. 64 bytes of the key came before, so the length is 768 bits.
  const padding = [...number(1 << 31), ...set(WORDS + 8), ...each(6, i => [...number(0), ...set(WORDS + 9 + i)]), ...number(768), ...set(WORDS + 15)];
  const inner = shaBlock({ state: INNER, words: WORDS, work: WORK, help: HELP }), outer = shaBlock({ state: OUTER, words: WORDS, work: WORK, help: HELP });
  const oneRound = [
    ...padding, ...inner.code, ...each(8, i => [...get(inner.names[i]), ...set(WORDS + i)]),
    ...padding, ...outer.code, ...each(8, i => [...get(outer.names[i]), ...tee(WORDS + i), ...get(KEY + i), XOR, ...set(KEY + i)]),
  ];
  return build({
    given: 1, locals: 50, pages: 1,
    body: [
      ...each(8, i => [...load(ZERO, i * 4), ...set(INNER + i), ...load(ZERO, 32 + i * 4), ...set(OUTER + i), ...load(ZERO, 64 + i * 4), ...set(WORDS + i), ...load(ZERO, 96 + i * 4), ...set(KEY + i)]),
      ...get(ROUNDS_LEFT), 0x04, 0x40,
      ...repeat(ROUNDS_LEFT, oneRound),
      ...each(8, i => [...store(ZERO, 64 + i * 4, get(WORDS + i)), ...store(ZERO, 96 + i * 4, get(KEY + i))]),
      0x05,
      ...each(16, i => [...load(ZERO, 128 + i * 4), ...set(WORDS + i)]), ...inner.code,
      ...each(8, i => store(ZERO, i * 4, get(inner.names[i]))),
      0x0b,
    ],
  });
}
const wordsOf = bytes => { const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length); return Array.from({ length: bytes.length / 4 }, (_, i) => view.getInt32(i * 4)); };

// Works off `total` steps in pieces, so that the page can respond in between. Safari takes ten times as long for a step as
// others do, so the time decides how long a piece is.
async function inPieces(total, work) {
  for (let done = 0, piece = 500; done < total;) {
    const now = Math.min(piece, total - done), begun = performance.now();
    work(now, done);
    done += now;
    if (performance.now() - begun < 15) piece *= 2;
    await nextTurn();
  }
}

/** PBKDF2 with SHA-256 and a key of 32 bytes. */
export async function pbkdf2Rounds(password, salt, iterations) {
  const { memory, run } = await (rounds ??= shaRounds()), words = new Int32Array(memory.buffer), secret = new Uint8Array(64);
  secret.set(password.length > 64 ? sha256(password) : password);
  const [inner, outer] = [0x36, 0x5c].map(mask => {
    words.set(START);
    words.set(wordsOf(secret.map(byte => byte ^ mask)), 32);
    run(0);
    return words.slice(0, 8);
  });
  const block = new Uint8Array(salt.length + 4);
  block.set(salt);
  block[salt.length + 3] = 1;
  const first = wordsOf(hmac(sha256, secret, block));
  // Another key may be made in the pauses, so every piece brings its state along. Nothing of a key stays in the memory.
  let state = [...inner, ...outer, ...first, ...first];
  await inPieces(iterations - 1, count => {
    words.set(state);
    run(count);
    state = words.slice(0, 32);
    words.fill(0, 0, 48);
  });
  const key = new Uint8Array(32), view = new DataView(key.buffer);
  for (let i = 0; i < 8; i++) view.setInt32(i * 4, state[24 + i]);
  return key;
}

// ---- scrypt
// run(work, table, count, again) does `count` steps. The memory holds the table of `size` parts, then the part at work and
// a free one. The first time every step stores the part in the table, at `table`. With `again`, the last block of the part
// names the entry that is mixed into it.
function mixing({ blockSize, size }) {
  const PART = 0, TABLE = 1, COUNT = 2, AGAIN = 3, BLOCKS = 4, FROM = 5, EVEN = 6, ODD = 7, OTHER = 8, X = 9, BEFORE = 25;
  const length = blockSize * 128, step = (local, by) => [...get(local), ...number(by), ADD, ...set(local)];
  // Salsa20 with 8 rounds, over the 16 words from X
  const quarter = (to, one, two, by) => [...get(X + to), ...get(X + one), ...get(X + two), ADD, ...number(by), TURN_LEFT, XOR, ...set(X + to)];
  const line = ([a, b, c, d]) => [...quarter(b, a, d, 7), ...quarter(c, b, a, 9), ...quarter(d, c, b, 13), ...quarter(a, d, c, 18)];
  const salsa = [
    ...each(16, i => [...get(X + i), ...set(BEFORE + i)]),
    ...each(4, () => [[0, 4, 8, 12], [5, 9, 13, 1], [10, 14, 2, 6], [15, 3, 7, 11], [0, 1, 2, 3], [5, 6, 7, 4], [10, 11, 8, 9], [15, 12, 13, 14]].flatMap(line)),
    ...each(16, i => [...get(X + i), ...get(BEFORE + i), ADD, ...set(X + i)]),
  ];
  // Mixes the part in PART and writes it behind it: the blocks with even numbers first, then the others.
  const pair = to => [...each(16, i => [...get(X + i), ...load(FROM, i * 4), XOR, ...set(X + i)]), ...salsa, ...each(16, i => store(to, i * 4, get(X + i))), ...step(FROM, 64), ...step(to, 64)];
  const mix = [
    ...get(PART), ...set(FROM), ...get(PART), ...number(length), ADD, ...tee(EVEN), ...number(length / 2), ADD, ...set(ODD),
    ...each(16, i => [...load(PART, length - 64 + i * 4), ...set(X + i)]),
    ...number(blockSize), ...set(BLOCKS), ...repeat(BLOCKS, [...pair(EVEN), ...pair(ODD)]),
  ];
  // Copies the new part over the old one, 16 bytes at a time, and stores or mixes in an entry of the table on the way.
  const over = (value, before = () => []) => [
    ...get(PART), ...set(FROM), ...number(length / 16), ...set(BLOCKS),
    ...repeat(BLOCKS, [...each(4, i => [...before(i), ...store(FROM, i * 4, value(i))]), ...step(FROM, 16), ...step(OTHER, 16)]),
  ];
  const mixed = i => load(FROM, length + i * 4), end = size * length, pages = Math.ceil((end + 2 * length) / 65536);
  return build({
    given: 4, locals: 37, pages,
    body: [
      ...get(AGAIN), 0x04, 0x40,
      ...repeat(COUNT, [
        // The entry: the first word of the last block, as far as the table goes
        ...load(PART, length - 64), ...number(size - 1), AND, ...number(Math.log2(length)), SHIFT_LEFT, ...set(OTHER),
        ...get(PART), ...set(FROM), ...number(length / 16), ...set(BLOCKS),
        ...repeat(BLOCKS, [...each(4, i => store(FROM, i * 4, [...load(FROM, i * 4), ...load(OTHER, i * 4), XOR])), ...step(FROM, 16), ...step(OTHER, 16)]),
        ...mix, ...over(mixed),
      ]),
      0x05,
      ...repeat(COUNT, [...get(TABLE), ...set(OTHER), ...step(TABLE, length), ...mix, ...over(mixed, i => store(OTHER, i * 4, load(FROM, i * 4)))]),
      0x0b,
    ],
  }).then(exports => ({ ...exports, part: end, length }));
}

/** scrypt with a key of 32 bytes. `cost` has to be a power of two. */
export async function scryptRounds(password, salt, { cost, blockSize, parallel }) {
  const { memory, run, part, length } = await mixing({ blockSize, size: cost });
  const parts = pbkdf2Once(sha256, password, salt, { c: 1, dkLen: parallel * length });
  const place = new Uint8Array(memory.buffer, part, length);
  for (let i = 0; i < parallel; i++) {
    place.set(parts.subarray(i * length, (i + 1) * length));
    await inPieces(cost, (count, done) => run(part, done * length, count, 0));
    await inPieces(cost, count => run(part, 0, count, 1));
    parts.set(place, i * length);
  }
  return pbkdf2Once(sha256, password, parts, { c: 1, dkLen: 32 });
}
