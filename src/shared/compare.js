// Comparison of two texts that does not block the page. diff.js has the comparison itself.
import { compareNow } from './diff.js';
import { workerJob } from './worker-job.js';

const names = { Characters: 'character by character', Words: 'word by word', 'Loose words': 'word by word', Lines: 'line by line' };
/**
 * Compares two texts by 'Lines', 'Words', 'Characters' or 'Loose words' and resolves with { parts, note, stats }.
 * `note` says when the texts had to be compared in larger units. Short texts are compared at once.
 */
export async function compareTexts(before, after, { mode = 'Lines', seconds, signal } = {}) {
  const message = { before, after, mode, seconds };
  const found = before.length + after.length < 2000 || typeof Worker === 'undefined' ? await compareNow(before, after, message)
    : await workerJob(new Worker(new URL('./diff-worker.js', import.meta.url), { type: 'module' }), message, { signal, failed: 'The comparison could not start.' });
  const lines = kind => found.parts.reduce((sum, part) => sum + (part[kind] ? part.count : 0), 0);
  return {
    parts: found.parts, stats: { Added: lines('added'), Removed: lines('removed') },
    note: [found.mode === mode ? '' : `These texts have little in common, so they were compared ${names[found.mode]} and not ${names[mode]}.`,
      found.rough ? 'The order of many lines is different, so more lines can be marked as removed and added than necessary.' : ''].filter(Boolean).join(' ') || undefined,
  };
}
