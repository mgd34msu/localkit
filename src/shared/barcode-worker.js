// Runs readCodes() away from the page, which stays usable meanwhile. Takes { id, picture, thorough } and answers
// { id, codes } or, when the reader could not be loaded, { id, failed: true }.
import { readCodes } from './barcodes.js';

self.onmessage = async ({ data: { id, picture, thorough } }) => {
  try { self.postMessage({ id, codes: await readCodes(picture, { thorough }) }); } catch { self.postMessage({ id, failed: true }); }
};
