// Compares two texts for compareTexts().
import { compareNow } from './diff.js';

onmessage = async ({ data: { before, after, ...options } }) => {
  try { postMessage(await compareNow(before, after, options)); } catch (error) { postMessage({ error: error.message }); }
};
