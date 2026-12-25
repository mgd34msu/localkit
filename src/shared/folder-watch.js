// Watches a folder that was opened with showDirectoryPicker() and hands over new and changed files.
//
//   open(files)     gets every file that waits, and returns a promise for { done, failed } with those that it has dealt
//                   with and those that it could not finish. All others are offered again, failed ones up to three times.
//   mayOpen()       false while the page is needed for something else. The files wait.
//   onWait(files)   is told which files wait
//   onSkip(names)   files that could not be finished three times
//   onEnd()         no file waits any more: a batch of files has ended, or there was none
//   onLost(error)   the folder cannot be read any more; watching has ended
// After stop() none of them is called again.
import { watchFiles } from './changed-files.js';

const TRIES = 3;
export async function watchFolder(folder, { open, mayOpen = () => true, onWait = () => {}, onSkip = () => {}, onEnd = () => {}, onLost = () => {}, every = 4000 }) {
  const done = new Map(), arriving = new Map(), waiting = new Map(), tries = new Map();
  let active = true, reading = false, working = false;
  const sign = file => `${file.size}~${file.lastModified}`;
  const files = async () => {
    const entries = [];
    for await (const entry of folder.values()) if (entry.kind === 'file') entries.push(entry);
    const files = (await Promise.all(entries.map(entry => entry.getFile().catch(() => null)))).filter(Boolean);
    watchFiles(files);
    return files;
  };
  // Files that are there already are not new.
  for (const file of await files()) done.set(file.name, sign(file));
  async function look() {
    const present = await files(), names = new Set(present.map(file => file.name));
    for (const name of [...waiting.keys()]) if (!names.has(name)) waiting.delete(name);
    for (const file of present) {
      const { name } = file, now = sign(file);
      if (done.get(name) === now) { arriving.delete(name); continue; }
      // A file that has not changed since the last look has been written completely.
      if (arriving.get(name) !== now) { arriving.set(name, now); waiting.delete(name); }
      else waiting.set(name, { file, sign: now });
    }
  }
  async function work() {
    working = true;
    try {
      while (active && waiting.size) {
        if (!mayOpen()) { onWait([...waiting.values()].map(entry => entry.file)); return; }
        const offered = [...waiting].map(([name, entry]) => ({ name, ...entry }));
        const { done: handled, failed = [] } = await open(offered.map(({ file }) => file));
        if (!active) return;
        const finish = ({ name, sign: version }) => {
          done.set(name, version);
          tries.delete(name);
          // A newer version may have come in the meantime.
          if (waiting.get(name)?.sign === version) waiting.delete(name);
        };
        offered.filter(({ file }) => handled.includes(file)).forEach(finish);
        const count = ({ name }) => { tries.set(name, (tries.get(name) || 0) + 1); return tries.get(name) >= TRIES; };
        const skipped = offered.filter(({ file }) => failed.includes(file)).filter(count);
        skipped.forEach(finish);
        if (skipped.length) onSkip(skipped.map(({ name }) => name));
        if (!handled.length) break;
      }
      if (active && !waiting.size) onEnd();
    } finally { working = false; }
  }
  async function tick() {
    if (reading || !active) return;
    reading = true;
    try { await look(); }
    catch (error) {
      // Anything else, such as a network drive that is busy, may work at the next look.
      if (active && ['NotFoundError', 'NotAllowedError'].includes(error?.name)) { stop(); onLost(error); }
      return;
    }
    finally { reading = false; }
    if (!working) await work();
  }
  const timer = setInterval(() => { void tick(); }, every);
  function stop() { active = false; clearInterval(timer); }
  return { stop, get waiting() { return waiting.size; } };
}
