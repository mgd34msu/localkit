// Hands jobs to several copies of a script that work side by side. A job that gives no answer in time or needs too
// much memory is reported by name, its copy is stopped together with its browser, and a new copy goes on with the rest.
import { fork } from 'node:child_process';
import { readFile } from 'node:fs/promises';

// "2/6" in --part 2/6 means the second of six parts.
export function readPart(value) {
  const [part, parts] = (/^(\d{1,4})\/(\d{1,4})$/.exec(value ?? '') ?? []).slice(1).map(Number);
  if (!(part >= 1 && part <= parts)) throw new Error('--part needs the number of the part and how many there are, such as 2/6.');
  return { part, parts };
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

// The other side: call this in the copy. `setup` returns { run(job), close() }.
export async function serveJobs(setup) {
  let run, close, closing;
  // process.exit also ends a browser that is still starting. Without these lines a signal would leave it behind.
  const end = async () => {
    closing ??= Promise.race([close?.().catch(() => {}), new Promise((resolve) => setTimeout(resolve, 3000))]);
    await closing;
    process.exit(143);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, end);
  process.on('disconnect', () => process.exit(1));
  try {
    ({ run, close } = await setup());
  } catch (error) {
    process.send({ problem: String(error.message).split('\n')[0] }, () => process.exit(1));
    return;
  }
  // When the run is stopped, the browser closes in the middle of a job. Nobody waits for its result then.
  process.on('message', async (job) => {
    const result = await run(job).catch((error) => {
      if (!closing) throw error;
    });
    if (!closing) process.send({ result }, () => {});
  });
  process.send({ ready: true });
}

const stopping = 3000;
function stop(child) {
  if (child.exitCode !== null || child.signalCode) return Promise.resolve();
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

// Every copy gets `last` at the end, when it is given. `limit(job)` is in milliseconds. `lost(job, reason)` makes the result of a job without an answer.
// `onResult` returns 'again' to give a job back that shall run once more.
export function schedule({ script, args, env, jobs, copies, limit, lost, onResult, startLimit = 120000, last, memoryLimit = 4 * 2 ** 30 }) {
  const queue = [...jobs];
  const active = new Map();
  const children = new Set();
  let stopped = false;
  let works = false;
  async function work() {
    let child, large;
    let late = 0;
    // A comparison can block its copy while it fills the memory, so this looks from outside.
    const watch = setInterval(async () => {
      const seen = child;
      if (!seen || (await memoryOf(seen.pid)) < memoryLimit) return;
      large = seen;
      seen.kill('SIGKILL');
    }, 500);
    try {
      while (queue.length && !stopped) {
        child = fork(script, args, { env, stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
        children.add(child);
        const answer = (time) =>
          new Promise((resolve) => {
            const timer = setTimeout(() => finish({ late: true }), time);
            const ended = (code, signal) => finish({ ended: signal || `exit code ${code}` });
            const finish = (value) => {
              clearTimeout(timer);
              child.off('message', finish).off('exit', ended);
              resolve(value);
            };
            child.on('message', finish).on('exit', ended);
          });
        const started = await answer(startLimit);
        if (stopped) return;
        works ||= !!started.ready;
        // On a busy computer Chromium sometimes hangs at its start, although it works. Another start helps.
        if (started.late && works && ++late < 3) {
          await stop(child);
          continue;
        }
        if (!started.ready)
          throw new Error(started.problem ?? (started.late ? 'The browser did not start in time.' : `A part of the run stopped (${started.ended}).`));
        late = 0;
        while (queue.length && !stopped) {
          const job = queue.shift();
          const time = limit(job);
          active.set(child, job);
          child.send(job);
          const { result, ended } = await answer(time);
          active.delete(child);
          if (stopped) return;
          const reason =
            large === child
              ? `Its process used more than ${(memoryLimit / 2 ** 30).toFixed(1)} GB of memory.`
              : ended
                ? `Its process stopped (${ended}).`
                : `No answer after ${time / 1000} seconds.`;
          if ((await onResult(result ?? lost(job, reason), job)) === 'again') queue.unshift(job);
          if (!result) break;
          if (!queue.length && last !== undefined) {
            child.send(last);
            const end = await answer(5000);
            if (end.result) await onResult(end.result, last);
          }
        }
        await stop(child);
      }
    } finally {
      clearInterval(watch);
      if (child) await stop(child);
    }
  }
  const done = Promise.all(Array.from({ length: Math.min(copies, jobs.length) }, work));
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
