// Hands jobs to several copies of a script that work side by side. A job that gives no answer in time or needs too
// much memory is reported by name, its copy is stopped together with its browser, and a new copy goes on with the rest.
import { fork } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { stripVTControlCharacters } from 'node:util';
import { browserPath, notStarted } from './target.mjs';

// "2/6" in --part 2/6 means the second of six parts.
export function readPart(value) {
  const [part, parts] = (/^(\d{1,4})\/(\d{1,4})$/.exec(value ?? '') ?? []).slice(1).map(Number);
  if (!(part >= 1 && part <= parts)) throw new Error('--part needs the number of the part and how many there are, such as 2/6.');
  return { part, parts };
}

// The words after the name of a runner. `flags` stand alone, `numbers` need a whole number, all other words are names.
export function readOptions(words, { flags, numbers, hint }) {
  const options = { names: [] };
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const name = word.replace(/^--/, '');
    if (flags.includes(name) && name !== word) options[name] = true;
    else if (word === '--part') options.part = readPart(words[++i]);
    else if (numbers.includes(name) && name !== word) {
      options[name] = Number(words[++i]);
      if (!Number.isInteger(options[name]) || options[name] < 1) throw new Error(word + ' needs a whole number from 1.');
    } else if (word.startsWith('-')) throw new Error(`Unknown option ${word}. ${hint}`);
    else options.names.push(word);
  }
  return options;
}

// The jobs of one part, in their old order. Every computer works this out for itself from the complete list, so all parts
// together have each job once. The next job always goes to the part with the least to do, those with a high `cost` first.
export function takePart(jobs, { part, parts }, cost = () => 1) {
  const total = Array(parts).fill(0);
  const own = new Set();
  for (const [index, time] of jobs.map((job, index) => [index, cost(job)]).sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
    const next = total.indexOf(Math.min(...total));
    total[next] += time;
    if (next === part - 1) own.add(index);
  }
  return jobs.filter((_, index) => own.has(index));
}

const reasonOf = (error) => stripVTControlCharacters(String(error?.message ?? error));
// Failures of things that a job started and did not wait for. Node.js would end the copy for each of them, and the
// reason why the job itself failed would be lost.
const unseen = new Map();
// The first of them since the last call, or nothing.
export async function unseenFailure() {
  // Node.js reports them after everything that is ready to go on.
  await new Promise((resolve) => setImmediate(resolve));
  const [reason] = unseen.values();
  unseen.clear();
  return reason;
}

// The other side: call this in the copy. `setup` returns { run(job, tell), close() }. What `run` returns goes to
// `onResult`, and with `renew: true` in it a new copy does the next job. `undone: true` alone says that the browser ended
// before this job, which a new copy does then. `tell(note)` sends something to `onNote` at once.
export async function serveJobs(setup) {
  let run, close, closing;
  let busy = false;
  // process.exit also ends a browser that is still starting. Without these lines a signal would leave it behind.
  const end = async () => {
    closing ??= Promise.race([close?.().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3000))]);
    await closing;
    process.exit(143);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, end);
  process.on('disconnect', () => process.exit(1));
  process.on('unhandledRejection', (error, promise) => {
    if (busy) unseen.set(promise, reasonOf(error));
    else if (!closing) console.error('This failed after its job had ended:', error);
  });
  process.on('rejectionHandled', (promise) => unseen.delete(promise));
  process.on('uncaughtException', (error) => {
    if (closing) return;
    if (busy) return process.send({ problem: reasonOf(error) }, () => process.exit(1));
    console.error(error);
    process.exit(1);
  });
  try {
    ({ run, close } = await setup());
  } catch (error) {
    process.send({ problem: reasonOf(error).split('\n')[0] }, () => process.exit(1));
    return;
  }
  const work = async (job) => {
    let answer;
    try {
      answer = { result: await run(job, (note) => process.send({ note }, () => {})) };
    } catch (error) {
      answer = { problem: reasonOf(error) };
    }
    busy = false;
    // When the run is stopped, the browser closes in the middle of a job. Nobody waits for its result then.
    if (!closing) process.send(answer, () => {});
  };
  process.on('message', (job) => {
    busy = true;
    unseen.clear();
    process.send({ started: true }, () => work(job));
  });
  process.send({ ready: true });
}

const stopping = 3000;
function stop(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return Promise.resolve();
  return new Promise((resolve) => {
    // A copy closes its browser on SIGTERM. One that does not react is ended.
    const timer = setTimeout(() => child.kill('SIGKILL'), stopping);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill('SIGTERM');
  });
}

// The memory that a process uses, in bytes. Systems without /proc give 0, so there is no limit there.
async function memoryOf(pid) {
  const status = await readFile(`/proc/${pid}/status`, 'utf8').catch(() => '');
  return Number(status.match(/^VmRSS:\s*(\d+) kB/m)?.[1] ?? 0) * 1024;
}

// Starts a copy. answer(time) gives its next message, or { late } or { ended: how }.
function startCopy(script, args, env) {
  const child = fork(script, args, { env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const messages = [];
  let ended, look;
  const over = (how) => {
    ended ??= how;
    look?.();
  };
  child.on('message', (message) => {
    messages.push(message);
    look?.();
  });
  child.on('error', (error) => over(error.message));
  child.on('exit', (code, signal) => {
    const how = signal || `exit code ${code}`;
    if (!child.connected) return over(how);
    // The last messages of a copy can come after the news of its end.
    const timer = setTimeout(over, 2000, how);
    child.once('disconnect', () => {
      clearTimeout(timer);
      over(how);
    });
  });
  const answer = (time) =>
    new Promise((resolve) => {
      const finish = (value) => {
        clearTimeout(timer);
        look = undefined;
        resolve(value);
      };
      const timer = setTimeout(finish, time, { late: true });
      look = () => {
        if (messages.length) finish(messages.shift());
        else if (ended) finish({ ended });
      };
      look();
    });
  return { child, answer };
}

// Every copy gets `last` at the end, when it is given. `limit(job)` is in milliseconds. `lost(job, reason)` makes the result of a job without an answer.
// `onResult` returns 'again' to give a job back that shall run once more. `onNote` gets what a copy tells besides its results.
// A copy that ends between two jobs is replaced, and the next job is not blamed for it.
// `works` says that a browser has worked before this. `onFewer` gets the reason when the others go on without a browser.
export function schedule({ script, args, env, jobs, copies, limit, lost, onResult, onNote, onFewer, works = false, startLimit = 120000, last, memoryLimit = 4 * 2 ** 30 }) {
  const queue = [...jobs];
  const active = new Map();
  const children = new Set();
  const attempts = 3;
  const givenUp = [];
  let stopped = false;
  let workers = Math.min(copies, jobs.length);
  // Nothing is said before a browser works: the run may end with the same reason.
  const sayFewer = () => {
    if (works) for (const reason of givenUp.splice(0)) onFewer?.(reason);
  };
  async function work() {
    let child, answer, large;
    // How often in a row a copy did not start, or ended before it took a job
    let failedStarts = 0;
    let unused = 0;
    // A comparison can block its copy while it fills the memory, so this looks from outside.
    const watch = setInterval(async () => {
      const seen = child;
      if (!seen || (await memoryOf(seen.pid)) < memoryLimit) return;
      large = seen;
      seen.kill('SIGKILL');
    }, 500);
    const ask = async (job, time) => {
      let started = false;
      // Without a function here, a closed channel would be an error that ends the run.
      child.send(job, () => {});
      for (;;) {
        const message = await answer(time);
        if (message.started) started = true;
        else if (message.note) await onNote?.(message.note);
        else return { ...message, started };
      }
    };
    try {
      while (queue.length && !stopped) {
        ({ child, answer } = startCopy(script, args, env));
        children.add(child);
        const first = await answer(startLimit);
        if (stopped) return;
        works ||= !!first.ready;
        if (!first.ready) {
          await stop(child);
          // On a busy computer Chromium sometimes hangs at its start, although it works. Another start helps.
          if (works && ++failedStarts < attempts) continue;
          if (stopped) return;
          const problem = first.problem ?? (first.late ? notStarted(await browserPath(env), 'It gave no answer in time. The computer may be too busy') : `A part of the run stopped (${first.ended}).`);
          // The other copies do the rest, or have done it already.
          if (workers > 1 || !queue.length) {
            workers--;
            if (queue.length) givenUp.push(problem);
            sayFewer();
            return;
          }
          throw new Error(problem);
        }
        sayFewer();
        failedStarts = 0;
        while (queue.length && !stopped) {
          const job = queue.shift();
          const time = limit(job);
          active.set(child, job);
          const { result, problem, ended, started } = await ask(job, time);
          active.delete(child);
          if (stopped) return;
          const { undone } = result ?? { undone: !started };
          if (undone && ++unused < attempts) {
            queue.unshift(job);
            break;
          }
          unused = 0;
          const reason =
            large === child
              ? `Its process used more than ${(memoryLimit / 2 ** 30).toFixed(1)} GB of memory.`
              : problem ?? (result?.undone ? 'The browser ended again and again before this could begin.' : ended ? `Its process stopped (${ended}).` : `No answer after ${time / 1000} seconds.`);
          if ((await onResult((undone ? null : result) ?? lost(job, reason), job)) === 'again') queue.unshift(job);
          if (!result || undone || result.renew) break;
          // It may have to wait for a page that hangs.
          if (!queue.length && last !== undefined) await ask(last, 120000);
        }
        await stop(child);
      }
      workers--;
    } finally {
      clearInterval(watch);
      if (child) await stop(child);
    }
  }
  const done = Promise.all(Array.from({ length: workers }, work));
  return {
    done,
    running: () => [...active.values()],
    stop: () => {
      stopped = true;
      queue.length = 0;
      return Promise.all([...children].map(stop));
    },
  };
}
