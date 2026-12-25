// The sample files of a run, made by the first process that needs them. Others wait for it.
import { readFileSync } from 'node:fs';
import { cp, link, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const make = async (folder) => (await import('./fixtures.mjs')).makeFixtures(folder);
// Whether a process is still at work. One that has ended keeps its number until its parent asks for its result (state Z),
// and in a container often nobody does.
export function runs(pid) {
  try {
    process.kill(pid, 0);
  } catch {
    return false;
  }
  if (process.platform !== 'linux') return true;
  try {
    return !/\) [ZX] [^)]*$/.test(readFileSync(`/proc/${pid}/stat`, 'latin1'));
  } catch {
    return false;
  }
}

// A copy of the samples for one check, inside `folder`. Checks write files of their own beside them, and two checks that run
// at the same time often choose the same names.
export async function ownSamples(samples, folder) {
  const own = await mkdtemp(join(folder, 'check-'));
  await cp(samples, own, { recursive: true, preserveTimestamps: true });
  return own;
}

// Why samples could not be made, in one line: what the program said, or that it is missing or gave no answer.
export function sampleProblem(error) {
  const [line] = (String(error?.stderr ?? '').trim() || String(error?.message ?? error).trim()).split('\n');
  return 'The sample files could not be made: ' + line;
}

// The folder with the samples inside `folder`. When their maker was stopped in the middle, another process starts again
// in a new folder. A maker becomes known by a link to a file with its number, because a link is there all at once.
export async function sharedSamples(folder, makeSamples = make) {
  const own = join(folder, `process-${process.pid}`);
  await writeFile(own, String(process.pid));
  for (let round = 1; ; round++) {
    const [samples, maker, ready] = ['samples', 'maker', 'ready'].map((name) => join(folder, `${name}-${round}`));
    if (await link(own, maker).then(() => true, (error) => (error.code === 'EEXIST' ? false : Promise.reject(error)))) {
      await mkdir(samples);
      const problem = await makeSamples(samples).then(() => '', sampleProblem);
      await writeFile(ready + '.part', JSON.stringify({ problem }));
      await link(ready + '.part', ready);
    }
    const answer = () => readFile(ready, 'utf8').then(JSON.parse, () => null);
    const pid = Number(await readFile(maker, 'utf8'));
    let done;
    // Asks once more after the end of the maker, because it may have finished just before.
    while (!(done = await answer()) && runs(pid)) await new Promise((resolve) => setTimeout(resolve, 100));
    done ??= await answer();
    if (!done) continue;
    if (done.problem) throw new Error(done.problem);
    return samples;
  }
}
