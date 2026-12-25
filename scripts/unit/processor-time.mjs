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
