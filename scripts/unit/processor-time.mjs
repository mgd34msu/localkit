// Milliseconds of processor time that this test file has used so far. Unlike the clock it does not count the time in which
// other programs work. A slow or busy computer still needs more of it for the same work. So a fixed piece of work is measured
// as well, and the time is given as on the computer on which the limits were set, a fast desktop (Ryzen 9 5900X). A faster
// computer than that changes nothing.
// `LOCALKIT_TEST_SLOWER=4 npm run test:unit` gives four times the real time and so finds limits that are too close.
const used = () => { const { user, system } = process.cpuUsage(); return (user + system) / 1000; };

const text = Array.from({ length: 500 }, (_, i) => `row ${i * 7919 % 1000}: ada.${i}@example.org +44 20 7946 ${1000 + i} 2026-01-05`).join('\n');
function fixedWork() {
  const words = new Map();
  for (const [word] of text.matchAll(/(?<![\w.])[a-z\d.]+(?:@[a-z.]+)?/g)) words.set(word, (words.get(word) || 0) + 1);
  const numbers = Float64Array.from({ length: 20000 }, (_, i) => i * 7919 % 20011).sort();
  return words.size + numbers[100] + text.split('\n').sort().join(' ').length;
}
const FIXED = 3.5; // milliseconds on that computer
function slowness() {
  let least = Infinity;
  for (let i = 0; i < 4; i++) { const start = used(); fixedWork(); least = Math.min(least, used() - start); }
  return Math.max(1, least / FIXED);
}

const more = Number(process.env.LOCALKIT_TEST_SLOWER) || 1;
slowness(); // The first runs also compile the code.
let time = 0, factor = slowness(), last = used();
export const processorTime = () => {
  const passed = used() - last, before = factor;
  // After a longer piece of work, how busy the computer is may have changed.
  if (passed > 200) factor = slowness();
  time += passed * more / Math.max(before, factor);
  last = used();
  return time;
};

const timeOf = async (work) => { const before = processorTime(); await work(); return processorTime() - before; };

// The least time of each piece of work, as a list. They are measured in turns, so that a busy computer slows down all of them. It
// ends as soon as isEnough(times) is true.
export async function leastTimes(works, isEnough = () => false, turns = 5) {
  const least = works.map(() => Infinity);
  for (let turn = 0; turn < turns && !(turn && isEnough(least)); turn++) for (const [at, work] of works.entries()) least[at] = Math.min(least[at], await timeOf(work));
  return least;
}

// Fails when work(input) takes much longer than the input grows. make(count) gives the input, and its time is not counted.
// Longer inputs also need more memory: eight times the length takes up to 14 times the time on a quiet computer and up to 30
// times on a busy one. When the time grows with the square of the length, it takes 64 times.
const MOST = 40;
export async function assertEven(make, work, count, name = '', { doublings = 6 } = {}) {
  let small = await make(count);
  // The first run also compiles the code, and a time of a few milliseconds says nothing.
  await work(small);
  // For one word of more than about 16 million characters, the expressions of Chromium and Node run out of memory.
  const fits = () => typeof small !== 'string' || small.length * 16 <= 12e6;
  for (let i = 0; i < doublings && fits() && await timeOf(() => work(small)) < 20; i++) small = await make(count *= 2);
  const large = await make(count * 8), [short] = await leastTimes([() => work(small)], undefined, 3), limit = MOST * Math.max(short, 5);
  const [long] = await leastTimes([() => work(large)], ([time]) => time < limit, 4);
  if (long >= limit) throw new Error(`${name}: ${Math.round(long)} ms, and ${Math.round(short)} ms for an eighth`);
}
