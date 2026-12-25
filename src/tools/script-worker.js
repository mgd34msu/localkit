import { getQuickJS } from 'quickjs-emscripten';
import { createConsole, createLines, createTimers } from '../shared/console-text.js';
import { editScript, typedCode } from '../shared/script-guard.js';

// The script may calculate for 5 seconds and wait for timers for 15.
const BUSY = 5000, WAITING = 15000;
const deep = 'The script calls functions inside each other too deeply and was stopped. Look for a function that calls itself without an end. Async functions can go about 300 calls deep here, plain functions about 1,000.';
const late = `The script was still running after ${BUSY / 1000} seconds and was stopped. Look for a loop that never ends.`;

self.onmessage = async ({ data: { code } }) => {
  const lines = createLines();
  let vm, used = 0, startedAt = 0, stopped = false;
  // Answers with everything that was printed, also when the script failed. The page then ends this worker,
  // so nothing in the engine has to be released.
  const answer = parts => self.postMessage({ logs: lines.list(), ...parts });
  // The engine only asks for an interruption after many rounds, and a round of built-in functions may take long. So the
  // page hears when a piece of work starts and ends, and gets the lines along the way. After many lines it gets them in
  // groups, because so many messages would keep the page busy.
  let printed = 0, group = [], sentAt = 0;
  const send = () => { if (group.length) self.postMessage({ part: { lines: group, some: printed > 1000 } }); group = []; sentAt = Date.now(); };
  const print = text => { lines.add(text); group.push(text); if (++printed <= 1000 || Date.now() - sentAt > 50) send(); };
  try {
    if (code.length > 100000) throw new Error('The script must be below 100,000 characters.');
    const runtime = (await getQuickJS()).newRuntime();
    runtime.setMemoryLimit(128 * 1024 * 1024);
    // Up to here the engine reports a full stack itself, and the script can catch that. Some calls, such as those of
    // async functions, fill the browser's own stack first. A smaller limit would stop plain functions below 1,000 calls,
    // so enter() asks the browser.
    runtime.setMaxStackSize(200 * 1024);
    runtime.setInterruptHandler(() => { send(); return stopped ||= startedAt > 0 && used + Date.now() - startedAt > BUSY; });
    vm = runtime.newContext();
    // Runs one piece of work on the script's time.
    const timed = work => {
      startedAt = Date.now();
      self.postMessage({ part: { left: BUSY - used, late } });
      try { return work(); } finally { used += Date.now() - startedAt; startedAt = 0; self.postMessage({ part: { left: null } }); }
    };
    const evaluate = (source, options) => vm.evalCode(source, 'script.js', options);
    // Under a name of its own, so that line() finds the lines of the typed script only.
    const own = source => vm.unwrapResult(vm.evalCode(source, 'playground.js'));

    vm.setProp(vm.global, '__print', vm.newFunction('print', text => { print(vm.getString(text)); }));
    // Whether the browser's stack has room for these arguments, 8 bytes each. How much a call of the script takes depends on
    // how far the browser has compiled the engine. One level of async functions takes up to 8 KB, and reports need some too.
    const filling = new Array(12500).fill(0), take = () => true;
    vm.setProp(vm.global, '__room', vm.newFunction('room', () => { try { return take(...filling) ? vm.true : vm.false; } catch { return vm.false; } }));
    const parts = own(`(() => {
      const { console, inspect } = (${createConsole})(__print);
      const timers = (${createTimers})();
      const room = __room;
      delete globalThis.__print;
      delete globalThis.__room;
      const hidden = (name, value) => Object.defineProperty(globalThis, name, { value, writable: true, configurable: true, enumerable: false });
      const apply = Reflect.apply, { getPrototypeOf, defineProperty } = Object;
      // Functions show the code that was typed, and these ones show none, as those of the engine do.
      const own = new WeakSet(), typedCode = ${typedCode};
      const replace = (owner, name, make) => {
        const native = owner[name];
        if (!native) return;
        const value = { [name](...args) { return make(apply(native, this, args), this, args); } }[name];
        defineProperty(value, 'length', { value: native.length, configurable: true });
        own.add(value);
        defineProperty(owner, name, { value, writable: true, configurable: true, enumerable: false });
      };
      replace(Function.prototype, 'toString', (text, made) => own.has(made) ? 'function ' + made.name + '() {\\n    [native code]\\n}' : typedCode(text));
      hidden('console', console);
      for (const [name, value] of Object.entries(timers.functions)) hidden(name, value);
      hidden('queueMicrotask', run => { Promise.resolve().then(run); });
      for (const value of [...Object.values(console), ...Object.values(timers.functions), queueMicrotask]) own.add(value);
      // Promises that failed and that nothing waits for. The engine does not tell. Those that the script makes are
      // watched. The one of an async function is not within reach until the script uses it, so such a function reports
      // what it throws, and when something handles a promise that failed with this, the report is taken back.
      const failures = new Set(), reports = new Map(), watched = new WeakMap(), awaited = new WeakSet(), then = Promise.prototype.then;
      // Where the stack is full, nothing can take a report back, so only the last one of such a chain counts.
      let full = null;
      const failed = error => {
        const report = { error };
        if (error instanceof InternalError && error.message === 'stack overflow') { failures.delete(full); full = report; }
        failures.add(report);
        if (reports.has(error)) reports.get(error).push(report); else reports.set(error, [report]);
        return error;
      };
      const takeBack = error => {
        const list = reports.get(error);
        if (!list) return;
        failures.delete(list.pop());
        if (!list.length) reports.delete(error);
      };
      // For a class made from Promise, then() would make another one of that class, which the script could notice.
      const onFailure = (promise, run) => {
        const other = getPrototypeOf(promise) !== Promise.prototype;
        try {
          if (other) defineProperty(promise, 'constructor', { value: undefined, configurable: true });
          try { apply(then, promise, [undefined, run]); } finally { if (other) delete promise.constructor; }
        } catch { /* not a promise */ }
      };
      // For what fills the browser's stack before the engine's. Asking at every fourth call is quicker and soon enough.
      let calls = 0;
      const enter = () => { if (++calls % 4 === 0 && !room()) throw new InternalError('stack overflow'); };
      const watch = (value, other) => {
        if (!(value instanceof Promise) || watched.has(value) || other && getPrototypeOf(value) === Promise.prototype) return value;
        const report = {};
        watched.set(value, report);
        onFailure(value, error => { if (!awaited.has(value)) { report.error = error; failures.add(report); } });
        return value;
      };
      const handled = value => {
        if (value instanceof Promise && !awaited.has(value)) {
          awaited.add(value);
          if (watched.has(value)) failures.delete(watched.get(value)); else onFailure(value, takeBack);
        }
        return value;
      };
      // An async function that returns a promise fails when that one does.
      const result = value => {
        const next = value !== null && /^(?:object|function)$/.test(typeof value) ? value.then : undefined;
        return typeof next === 'function' ? { then(done, fail) { return apply(next, value, [value => done(result(value)), error => fail(failed(error))]); } } : value;
      };
      const each = list => {
        const own = list?.[Symbol.asyncIterator], start = own ?? list?.[Symbol.iterator];
        if (typeof start !== 'function') return list;
        const from = apply(start, list, []), next = from.next;
        const seen = own ? handled : step => { handled(step?.value); return step; };
        const method = name => { const run = from[name]; return run === undefined || run === null ? undefined : (...args) => seen(apply(run, from, args)); };
        return {
          [own ? Symbol.asyncIterator : Symbol.iterator]() { return this; },
          next: (...args) => seen(apply(next, from, args)), get return() { return method('return'); }, get throw() { return method('throw'); },
        };
      };
      replace(Promise.prototype, 'then', (made, promise) => { handled(promise); return watch(made); });
      for (const name of ['resolve', 'reject', 'all', 'allSettled', 'any', 'race', 'try']) replace(Promise, name, (made, _, args) => name === 'resolve' && made === args[0] ? made : watch(made));
      replace(Promise, 'withResolvers', made => { watch(made.promise); return made; });
      for (const [name, value] of Object.entries({ watch, handled, each, failed, result, enter })) hidden('__' + name, value);
      const line = error => { const [, at] = /script\\.js:(\\d+)/.exec(error?.stack) || []; return at ? \` (line \${at})\` : ''; };
      return {
        inspect: value => inspect(value, true),
        problem: error => error instanceof Error ? inspect(error) + line(error) : inspect(error),
        due: timers.due, fire: timers.fire,
        failures: () => [...failures].map(({ error }) => error),
        open: (promise, error) => !awaited.has(promise) && !watched.has(promise) && !reports.has(error),
      };
    })()`);
    const part = Object.fromEntries(['inspect', 'problem', 'due', 'fire', 'failures', 'open'].map(name => [name, vm.getProp(parts, name)]));
    const call = (name, ...args) => vm.callFunction(part[name], vm.undefined, ...args);
    const write = (name, value) => timed(() => {
      const written = call(name, value);
      return written.error ? 'The value could not be shown.' : vm.getString(written.value);
    });
    // The engine goes on after an interrupted promise callback, so the interruption is remembered here.
    const checkTime = () => { if (stopped) throw new Error(late); };
    const failure = error => {
      const { name, message } = Object(vm.dump(error));
      if (name === 'InternalError' && message === 'out of memory') return new Error('The script used more than 128 MB of memory and was stopped.');
      return new Error('Uncaught ' + write('problem', error) + (name === 'InternalError' && message === 'stack overflow' ? '. ' + deep : ''));
    };
    const check = result => { checkTime(); if (result.error) throw failure(result.error); return result.value; };
    // In parts, because the callbacks of a chain without an end follow each other also after the interruption.
    const jobs = () => { do check(timed(() => runtime.executePendingJobs(1000))); while (runtime.hasPendingJob()); };

    // Scripts with await outside of a function run as the engine's asynchronous kind. Where await (x) could also be a
    // call of a function named await, it is not.
    const parses = (maker, text = code) => { const made = evaluate(`(${maker})(${JSON.stringify(text)})`); made.dispose(); return !made.error; };
    const asyncMaker = '(async () => {}).constructor';
    const awaits = /\bawait\b/.test(code) && (/\bawait\s*[(\[+\-/`]/.test(code) || !parses('Function')) && parses(asyncMaker);
    let edited = /\basync\b|\bawait\b|Promise/.test(code) ? await editScript(code, { watch: '__watch', handled: '__handled', each: '__each', failed: '__failed', result: '__result', enter: '__enter', module: awaits }) : null;
    // Better without the additions than not at all.
    if (edited && !parses(awaits ? asyncMaker : 'Function', edited)) edited = null;
    let last = check(timed(() => evaluate(edited ?? code, awaits ? 1 << 7 : undefined)));
    jobs();
    const until = Date.now() + WAITING;
    let note;
    for (;;) {
      const wait = vm.getNumber(check(call('due')));
      if (wait < 0) break;
      if (Date.now() + wait > until) { note = `The script was still waiting for a timer after ${WAITING / 1000} seconds and was stopped.`; break; }
      if (wait) await new Promise(done => setTimeout(done, wait));
      check(timed(() => call('fire')));
      jobs();
    }
    let state = vm.getPromiseState(last);
    if (awaits && state.type === 'rejected') throw failure(state.error);
    if (awaits && state.type === 'fulfilled') state = vm.getPromiseState(last = vm.getProp(state.value, 'value'));
    const failures = check(call('failures')), problems = Array.from({ length: vm.getNumber(vm.getProp(failures, 'length')) }, (_, i) => vm.getProp(failures, i));
    if (state.type === 'rejected' && vm.dump(check(call('open', last, state.error)))) problems.push(state.error);
    // All of them are shown, the last one as the error of the run.
    const final = problems.pop();
    for (const error of problems) lines.add(failure(error).message);
    if (final) throw failure(final);
    if (state.type === 'pending') note ??= 'The last value is a promise that is still waiting.';
    else if (state.type === 'fulfilled') last = state.value;
    answer({ value: state.type === 'pending' || vm.typeof(last) === 'undefined' ? undefined : write('inspect', last), note });
  } catch (error) {
    // Chromium and Safari name the full stack in a RangeError, Firefox speaks of too much recursion.
    answer({ error: /^(?:Maximum call stack size exceeded|too much recursion)/.test(error.message) ? deep : error.message });
  }
};
