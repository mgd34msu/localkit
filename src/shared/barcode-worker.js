// Runs readCodes() away from the page, which stays usable meanwhile. Takes { id, picture, thorough } and answers
// { id, codes }, or { id, error } with the message of an error, for example when the reader could not be loaded.
import { readCodes } from './barcodes.js';

self.onmessage = async ({ data: { id, picture, thorough } }) => {
  try { self.postMessage({ id, codes: await readCodes(picture, { thorough }) }); } catch (error) { self.postMessage({ id, error: String(error?.message || error) }); }
};
