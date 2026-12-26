// Several tabs that change the same stored value in the same moment: src/storage.js in tabs that this file imitates, with a
// clock of its own, so that nothing depends on the speed of the computer.
// LOCALKIT_TEST_ROUNDS sets how often each case runs, each time with other delays, and LOCALKIT_TEST_FIRST the first round.
import assert from 'node:assert/strict';
import { test } from 'node:test';

const ROUNDS = Number(process.env.LOCALKIT_TEST_ROUNDS) || 10, FIRST = Number(process.env.LOCALKIT_TEST_FIRST) || 1;
let seed = 1, now = 0, copies = 0;
const random = (low, high) => { seed = (seed * 16807) % 2147483647; return low + (seed / 2147483647) * (high - low); };
const KEY = 'localkit:list';
Date.now = () => 1.7e12 + now;

// The browser process and every tab have queues whose events stay in their order. Which queue comes next is random. A tab
// does one thing after the other, and nothing while it is busy.
class Actor {
  queues = new Map();
  busyUntil = 0;
  add(queue, delay, run) {
    const events = this.queues.get(queue) || [], at = now + delay;
    // Timers are taken by their time, everything else as it was sent.
    if (queue !== 'timers') events.push({ at: Math.max(at, events.at(-1)?.at || 0), run });
    else events.splice(events.findLastIndex((event) => event.at <= at) + 1, 0, { at, run });
    this.queues.set(queue, events);
    return events.find((event) => event.run === run);
  }
  get next() { return Math.max(this.busyUntil, Math.min(...[...this.queues.values()].map(([event]) => event?.at ?? Infinity))); }
  take() {
    const ready = [...this.queues.values()].filter(([event]) => event?.at <= now);
    ready[Math.floor(random(0, ready.length))].shift().run();
  }
}
const realTimers = { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout };

// As in Chromium: what a tab stores reaches the browser process and from there the other tabs. A tab whose own text is still
// on its way keeps it, because that one arrives last, and only hears of the other.
async function browser(count) {
  const disk = new Map(), main = new Actor(), tabs = [];
  now = 0;
  for (let i = 0; i < count; i++) {
    const tab = Object.assign(new Actor(), { name: 'ABC'[i], view: new Map(), waiting: 0, channels: [], heard: { storage: [], pagehide: [] } });
    const store = (key, value) => {
      const oldValue = tab.view.get(key) ?? null;
      if (value === null) tab.view.delete(key); else tab.view.set(key, value);
      tab.waiting++;
      main.add('from ' + tab.name, random(0.1, 30), () => {
        if (value === null) disk.delete(key); else disk.set(key, value);
        for (const other of tabs) if (!other.closed) other.add('storage', random(0.1, 30), () => {
          if (other === tab) { tab.waiting--; return; }
          if (!other.waiting) { if (value === null) other.view.delete(key); else other.view.set(key, value); }
          other.add('events', 0, () => other.heard.storage.forEach((listener) => listener({ key, newValue: value, oldValue })));
        });
      });
    };
    tab.globals = {
      localStorage: new Proxy({ getItem: (key) => tab.view.get(key) ?? null, setItem: (key, value) => store(key, String(value)), removeItem: (key) => store(key, null) }, {
        ownKeys: () => [...tab.view.keys()],
        getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
      }),
      BroadcastChannel: class {
        constructor() { tab.channels.push(this); }
        addEventListener(type, listener) { this.listener = listener; }
        postMessage(data) {
          for (const other of tabs) for (const channel of other.channels) {
            if (channel !== this && !other.closed) other.add('from ' + tab.name, random(0.1, 30), () => channel.listener({ data }));
          }
        }
      },
      addEventListener: (type, listener) => tab.heard[type]?.push(listener),
      setTimeout: (run, time = 0) => tab.add('timers', time, () => run()),
      clearTimeout: (timer) => { const timers = tab.queues.get('timers') || []; if (timers.includes(timer)) timers.splice(timers.indexOf(timer), 1); },
    };
    tabs.push(tab);
    Object.assign(globalThis, tab.globals);
    tab.storage = await import(`../../src/storage.js?copy=${++copies}`);
    tab.run = (action) => { Object.assign(globalThis, tab.globals); return action(); };
    tab.at = (delay, action) => tab.add('user ' + random(0, 1), delay, () => action(tab.storage));
    tab.close = () => { tab.heard.pagehide.forEach((listener) => listener()); tab.closed = true; };
  }
  return {
    disk, tabs,
    read: () => JSON.parse(disk.get(KEY) ?? 'null'),
    async wait(time) {
      const end = now + time;
      for (;;) {
        const [first] = [main, ...tabs.filter((tab) => !tab.closed)].sort((a, b) => a.next - b.next);
        if (!(first.next <= end)) break;
        now = Math.max(now, first.next);
        if (first === main) main.take(); else first.run(() => first.take());
        // What an encrypting change does next belongs to this tab as well.
        if (first.slow) await new Promise(setImmediate);
      }
      now = end;
      Object.assign(globalThis, realTimers);
    },
  };
}
const add = (name) => (list) => [...list, name];
// `count` changes in each tab, up to `gap` milliseconds apart. Returns their names.
function burst(tabs, count, gap, change = add) {
  const names = [];
  for (const tab of tabs) {
    let at = random(0, 3);
    for (let i = 1; i <= count; i++) {
      const name = tab.name + i + (tab.round = (tab.round || 0) + 1);
      names.push(name);
      tab.at(at, (storage) => storage.changeStored('list', [], change(name)));
      at += random(0, gap);
    }
    tab.last = at;
  }
  return names;
}
async function rounds(act, count = ROUNDS) {
  for (let round = FIRST; round < FIRST + count; round++) {
    seed = round * 7919;
    random(0, 1);
    await act(round);
  }
}
const complete = (all, wanted, round) => {
  assert.deepEqual((all.read() || []).toSorted(), wanted.toSorted(), `round ${round}`);
  for (const tab of all.tabs) if (!tab.closed) assert.deepEqual(JSON.parse(tab.view.get(KEY) ?? 'null'), all.read(), `tab ${tab.name}, round ${round}`);
};

for (const count of [2, 3]) {
  for (const gap of [0, 10, 200]) test(`three changes in each of ${count} tabs, up to ${gap} ms apart, are all stored once`, () => rounds(async (round) => {
    const all = await browser(count), wanted = burst(all.tabs, 3, gap);
    await all.wait(9000);
    complete(all, wanted, round);
  }));

  test(`a change of a tab that stands still for longer than changes are kept is stored, with ${count} tabs`, () => rounds(async (round) => {
    const all = await browser(count), wanted = burst(all.tabs, 1 + round % 3, 10), [first] = all.tabs;
    first.at(first.last, () => { first.busyUntil = now + random(5000, 9000); });
    await all.wait(20000);
    complete(all, wanted, round);
  }));

  test(`a change of a tab that is closed right after it is stored, with ${count} tabs`, () => rounds(async (round) => {
    const all = await browser(count), [first, ...others] = all.tabs, wanted = [...burst([first], count === 2 ? 1 + round % 3 : 1, 10), ...burst(others, 1 + round % 3, 10)];
    first.at(first.last, () => first.close());
    await all.wait(12000);
    complete(all, wanted, round);
  }));

  test(`what was erased or imported meanwhile counts, with ${count} tabs`, () => rounds(async (round) => {
    const all = await browser(count), user = all.tabs[round % count];
    const old = burst(all.tabs, 2, 10);
    // Every tab has heard of the changes, but not every one has applied its own again.
    await all.wait(round % 2 ? random(90, round % 4 === 1 ? 400 : 3000) : random(0, 40));
    // The last one is a text that was there before.
    const isErased = round % 3 === 0, imported = round % 3 === 1 || round % 2 === 0 ? ['imported'] : [old[0]];
    let gone;
    user.at(0, ({ announceChange, storeImported, withMark }) => {
      gone = JSON.parse(localStorage.getItem(KEY) || '[]').filter((name) => isErased || !imported.includes(name));
      if (isErased) { localStorage.removeItem(KEY); announceChange(); } else storeImported(KEY, withMark(KEY, JSON.stringify(imported)));
      // The page is loaded again after an import.
      if (round % 5 === 0) user.close();
    });
    // The other tabs hear of it.
    await all.wait(300);
    const before = isErased ? [] : imported, isKnown = (list) => (list || []).every((name) => before.includes(name));
    // Only a change of the same moment can have been stored after it.
    if (round % 2) { assert.ok(isKnown(all.read()), `round ${round}: ${all.disk.get(KEY)}`); }
    const counts = (list) => { for (const name of before) assert.ok(list.includes(name), `round ${round}: ${name} is missing in ${list}`); for (const name of gone) assert.ok(!list.includes(name), `round ${round}: ${name} is back in ${list}`); };
    counts(all.read() || []);
    const kept = all.read() || [], next = burst(all.tabs.filter((tab) => !tab.closed), 2, 10);
    await all.wait(9000);
    if (round % 2) complete(all, [...before, ...next], round);
    else for (const name of [...kept, ...next]) assert.equal(all.read().filter((item) => item === name).length, 1, `round ${round}: ${name} in ${all.read()}`);
    counts(all.read());
  }, ROUNDS * 4));
}

const erase = ({ announceChange }) => { localStorage.removeItem(KEY); announceChange(); };
test('what was added between two erasures or two imports of the same backup does not come back', () => rounds(async (round) => {
  const all = await browser(3), [one, two, three] = all.tabs, isErased = round % 2 === 0, first = isErased ? [] : ['imported'];
  const reset = isErased ? erase : ({ storeImported, withMark }) => storeImported(KEY, withMark(KEY, '["imported"]'));
  burst([two], 2, 10);
  await all.wait(300);
  one.at(0, reset);
  await all.wait(random(100, 900));
  burst([two, three], 1, 10);
  await all.wait(random(300, 900));
  one.at(0, reset);
  await all.wait(300);
  const last = burst([[one, three], [two], [three]][round % 3], 1, 10);
  await all.wait(9000);
  complete(all, [...first, ...last], round);
}, ROUNDS * 4));

test('an import that failed and was taken back leaves what other tabs have changed right before it, and what they add afterwards', () => rounds(async (round) => {
  const all = await browser(2 + round % 2), [one, ...others] = all.tabs, wanted = burst(others, 2, 10);
  await all.wait(random(700, 3000));
  one.at(0, ({ storeImported, withMark }) => { const old = localStorage.getItem(KEY); for (const text of ['["imported"]', old]) storeImported(KEY, withMark(KEY, text)); });
  if (round % 4 === 1) {
    // In the same moment only what was there before the import is sure to stay.
    burst(others.slice(0, 1), 2, 10);
    await all.wait(9000);
    assert.deepEqual([wanted.filter((name) => !all.read().includes(name)), all.read().includes('imported')], [[], false], `round ${round}`);
    return;
  }
  await all.wait(random(100, 1500));
  if (round % 4) wanted.push(...burst(others.slice(0, 1), 2, 10));
  await all.wait(9000);
  complete(all, wanted, round);
}, ROUNDS * 4));

test('an entry that is added again after erasing is there once after an import in the same moment', () => rounds(async (round) => {
  const all = await browser(2), [one, two] = all.tabs, again = (storage) => storage.changeStored('list', [], add('same'));
  two.at(0, again);
  await all.wait(300);
  one.at(0, erase);
  await all.wait(300);
  two.at(random(0, 30), again);
  one.at(random(0, 30), ({ storeImported, withMark }) => storeImported(KEY, withMark(KEY, '["imported"]')));
  await all.wait(9000);
  assert.deepEqual(all.read().slice(0, 1), ['imported'], `round ${round}`);
  assert.ok(all.read().length <= 2, `round ${round}: ${all.read()}`);
}, ROUNDS * 4));

test('changes that follow each other without a pause do not keep a lost one from coming back', () => rounds(async (round) => {
  const all = await browser(2), [, two] = all.tabs, wanted = burst(all.tabs, 1, 0);
  for (let i = 0; i < 80; i++) { const name = `more ${i}`; wanted.push(name); two.at(20 + i * 100, (storage) => storage.changeStored('list', [], add(name))); }
  await all.wait(15000);
  complete(all, wanted, round);
}));

test('a change that takes time, as encrypting does, is applied once too', () => rounds(async (round) => {
  const all = await browser(2 + round % 2), longest = [0, 100, 1500][round % 3];
  for (const tab of all.tabs) tab.slow = true;
  const slowly = (name) => async (list) => { await new Promise((done) => setTimeout(done, random(0, longest))); return [...list, name]; };
  const wanted = burst(all.tabs, longest > 1000 ? 1 : 2, 200, slowly);
  await all.wait(15000);
  complete(all, wanted, round);
}));

test('changes in an order that matters, such as adding and deleting, keep it', () => rounds(async (round) => {
  const all = await browser(2 + round % 2), wanted = [];
  for (const { at, name } of all.tabs) {
    const start = random(0, 3), change = (delay, edit) => at.call(all.tabs.find((tab) => tab.name === name), start + delay, (storage) => storage.changeStored('list', [], edit));
    change(0, add(name + ' stays'));
    change(1, add(name + ' goes'));
    change(2, (list) => list.filter((item) => item !== name + ' goes'));
    // On, off and on again gives a text that was there before.
    for (const delay of [3, 5]) change(delay, (list) => (list.includes(name) ? undefined : [...list, name]));
    change(4, (list) => list.filter((item) => item !== name));
    wanted.push(name, name + ' stays');
  }
  await all.wait(12000);
  complete(all, wanted, round);
}));

test('what a tab of version 1.1.0 deletes stays deleted, also when the list looks as it did a moment ago', () => rounds(async (round) => {
  const all = await browser(2 + round % 2), [one, old] = all.tabs;
  let channel;
  old.at(0, () => { channel = new BroadcastChannel('localkit-state'); channel.addEventListener('message', () => {}); });
  one.at(1, (storage) => storage.changeStored('list', [], add('a')));
  one.at(2, (storage) => storage.changeStored('list', [], (list) => list.filter((name) => name !== 'a')));
  one.at(3, (storage) => storage.changeStored('list', [], add('b')));
  await all.wait(random(120, 3000));
  assert.deepEqual(all.read(), ['b'], `round ${round}`);
  old.at(0, () => { localStorage.setItem(KEY, '[]'); channel.postMessage({ key: 'list', profile: 'main' }); });
  await all.wait(400);
  const later = burst([one], round % 2, 0);
  await all.wait(9000);
  complete(all, later, round);
}));
