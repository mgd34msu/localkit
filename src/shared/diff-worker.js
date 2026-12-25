// Compares two texts word by word for workerJob(). When the time is not enough, line by line, which is much faster.
import { diffWords } from 'diff';
import { diffTextLines } from './diff.js';

onmessage = async ({ data: { before, after, seconds } }) => {
  const limit = { timeout: seconds * 1000 }, words = diffWords(before, after, limit);
  const parts = words || await diffTextLines(before, after, limit) || [{ value: before, removed: true }, { value: after, added: true }];
  postMessage({ parts, byLine: !words });
};
