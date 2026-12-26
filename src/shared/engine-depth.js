// How deep the calls of a script can go in the JavaScript engine of the playground. No page access.
//
// The engine ends calls inside each other at a limit of its own, and a script can catch that. When the stack of the browser
// is full before, the browser ends the engine in the middle of a call, and the script cannot catch anything. How much of
// it one call takes depends on how the browser has compiled the engine:
// - Chromium compiles it once more after its first work, and in a way that suits this work. When that was a chain of calls
//   inside each other, a call takes 0.4 KB of about 490 KB from then on. After loops or many short calls it takes 0.6 KB,
//   and 900 calls do not fit any more.
// - Safari on Apple systems has less than 400 KB for a worker, and a call takes 1 to 2 KB until everything that it uses is
//   compiled completely. So the engine works for a moment before the script starts there. It compiles nothing on a page
//   that comes over plain HTTP from another computer, and a call takes 1 KB there, one of an async function 3 KB.
// The limit follows from what is measured then.

const MOST = 200 * 1024;
// What the engine counts for one call, in bytes: of the smallest function, of one with a value, and of an async one.
const SMALLEST = 176, USUAL = 195, ASYNC = 385;

// A call puts its values on the browser's stack, 8 bytes each. The answer comes from one of them, because the build leaves
// out a call whose result it can foresee.
const values = new Array(65000).fill(0), first = value => value === 0;
const fit = list => { try { return first(...list); } catch { return false; } };
// The free stack in bytes, up to 508 KB
const free = () => {
  let some = 0, many = values.length;
  while (many - some > 40) {
    const middle = (some + many) >> 1;
    if (fit(values.slice(0, middle))) some = middle; else many = middle;
  }
  return some * 8;
};
const reserve = values.slice(0, 7500);
/** Whether there is room for more calls of async functions. One takes up to 4 KB, and reports of failures need some too. */
export const hasRoom = () => fit(reserve);

const kinds = `
  function plain(n) { if (n) plain(n - 1); else end(); }
  async function later(n) { if (n) await later(n - 1); else end(); }`;
// Calls of many kinds, because the browser compiles each part of the engine only after it was used often.
const work = times => `(() => {
  const end = () => {};
  ${kinds}
  const made = n => new Promise((done, fail) => { if (n) made(n - 1).then(done, fail); else done(); });
  const listed = async n => { if (n) await Promise.all([1].map(async () => listed(n - 1))); };
  const mapped = n => { if (n) [1].map(() => mapped(n - 1)); };
  const sorted = n => { if (n) [1, 2].sort(() => { if (n) sorted(n - 1); n = 0; return 0; }); };
  const replaced = n => n ? 'a'.replace(/a/, () => replaced(n - 1)) : 'b';
  const read = { left: 0, get next() { return this.left-- > 0 ? this.next : 0; } };
  class Made { constructor(n) { this.inner = n ? new Made(n - 1) : null; } }
  for (let i = 0; i < ${times}; i++) {
    plain(8); later(8); made(4); listed(2); mapped(4); sorted(4); replaced(4); new Made(4);
    read.left = 8; read.next;
    JSON.stringify(JSON.parse('[[[[[[1]]]]]]'));
  }
})()`;

/**
 * Gets the engine ready for a script and returns { limit, plain, later }: the limit in bytes for setMaxStackSize(), and how
 * many calls of plain and of async functions fit into each other about.
 */
export async function prepareEngine(engine) {
  // Nothing in here is released, because the worker ends after one script.
  const runtime = engine.newRuntime(), vm = runtime.newContext(), seen = [];
  runtime.setMaxStackSize(MOST);
  let measuring = false;
  vm.setProp(vm.global, 'end', vm.newFunction('end', () => { if (measuring) seen.push(free()); }));
  const run = code => { vm.unwrapResult(vm.evalCode(code)).dispose(); do runtime.executePendingJobs(1000); while (runtime.hasPendingJob()); };
  run(kinds);
  // This has to be the first work of the engine.
  run('plain(100)');
  // The first call of a function needs more of the stack, because the browser compiles it then.
  fit([0]);
  const measure = () => {
    seen.length = 0;
    measuring = true;
    run('plain(0); plain(100); later(20)');
    measuring = false;
    const [all, plain, later] = seen;
    return { all, plain: Math.max(all - plain, 1) / 100, later: Math.max(all - later, 1) / 20 };
  };
  let now = measure();
  if (now.all / now.plain < 1000) {
    const begun = Date.now();
    // Works, and says whether a call takes less than before. The browser compiles beside this worker, so there are pauses.
    const round = async times => {
      run(work(times));
      await new Promise(done => setTimeout(done, 10));
      const before = now;
      now = measure();
      return now.plain < before.plain * .95 || now.later < before.later * .95;
    };
    // Where nothing gets better in this time, the browser does not compile.
    let better = false;
    while (!better && Date.now() - begun < 400) better = await round(25);
    // It is ready when two long rounds changed nothing.
    for (let same = 0; better && same < 2 && Date.now() - begun < 3000;) same = await round(400) ? 0 : same + 1;
  }
  const limit = Math.min(MOST, Math.floor(now.all / now.plain * .92 * SMALLEST));
  return { limit, plain: limit / USUAL, later: Math.min(limit / ASYNC, (now.all - reserve.length * 8) / now.later) * .9 };
}
