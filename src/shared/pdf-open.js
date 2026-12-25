// Opens PDF files for the PDF tools and runs QPDF on them, with one set of messages for passwords and damaged files.
//
//   openFile(file, password, signal)   a pdf-lib document, also from files with a password or with editing restrictions
//   runQpdf(file, args, options)       runs QPDF in a worker that ends with the run. This build of QPDF stops at the first
//                                      fault in a file. pdf-lib and pdf.js open many damaged files that it does not.
//   needsPassword(file, signal)        whether readers ask for a password before they show the file
//   protectionOf(file)                 what openFile() had to take off: 'password', 'restrictions' or undefined
//   checkEnd(file, bytes)              notes if the end of the file is missing. openFile() does it itself.
//   isCutOff(file)                     whether it is, so that parts of the file can be lost
//
// Every error that a password can solve has `password: true`. Every error that says something about the file has
// `unreadable: true`, and `foreign: true` if only the program that protected the file can open it. The others, such as a
// part of LocalKit that could not be loaded, say nothing about it.
import { holdsPdf } from './file-routing.js';
import { workerProblem } from './loading.js';
import { encryptionOf, openPdf } from './pdf-pages.js';

const nameOf = file => file?.name || 'This PDF';
const fileError = (message, more) => Object.assign(new Error(message), { unreadable: true, ...more });
// `given`: the user typed a password. `field`: the tool has a password field. `unlock`: Unlock PDF can help, because it is
// not the tool that is open.
export function passwordError(file, given, { field = true, unlock = true } = {}) {
  const ways = field ? `Enter it in the password field${unlock ? ', or remove it with Unlock PDF first' : ''}.` : 'Remove it with Unlock PDF first.';
  return fileError(given ? `The password is not correct for ${nameOf(file)}. Check it and try again.` : `${nameOf(file)} needs a password. ${ways}`, { password: true });
}
export const foreignError = file => fileError(`${nameOf(file)} is protected in a way that needs the program it was made for, for example with a certificate.`, { foreign: true });
export const damagedError = (file, detail) => fileError(`${nameOf(file)} could not be opened. It is damaged or not a PDF.${detail ? ' QPDF says: ' + detail : ''}`);

// What QPDF says, without the names of the program and of its files.
export const qpdfMessages = lines => lines.map(line => line.replace(/^(?:WARNING|ERROR): /, '').replace(/^(?=[^\s:]*(?:program:|qpdf))[^\s:]*: /, '').replace(/^\/(?:input|output)\.pdf(?: \(([^()]*)\))?: /, (all, place) => (place ? place + ': ' : '')).trim()).filter(Boolean);
const isForeign = lines => lines.some(line => /encryption filter|unsupported(?<!unsupported.*?unsupported).*encryption/i.test(line));
export function qpdfError(file, lines, given, options) {
  if (lines.some(line => /invalid password/i.test(line))) return passwordError(file, given, options);
  return isForeign(lines) ? foreignError(file) : damagedError(file, qpdfMessages(lines).at(-1));
}

// Returns { output, exit, lines, problems }: the made file, the number QPDF ends with, what it said and what it complained
// about. The arguments read /input.pdf and write /output.pdf. With output: false nothing is written, and damage in the
// file is no error. `unlock` is the one of passwordError().
export async function runQpdf(file, args, { signal, output = true, unlock } = {}) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (holdsPdf(bytes)) throw damagedError(file);
  const given = args.some(arg => /^--password=./.test(arg));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../tools/qpdf-worker.js', import.meta.url), { type: 'module' });
    const cancel = () => finish(new Error('PDF task cancelled.'));
    function finish(error, result) {
      worker.terminate();
      signal?.removeEventListener('abort', cancel);
      if (error) reject(error); else resolve(result);
    }
    if (signal?.aborted) { cancel(); return; }
    signal?.addEventListener('abort', cancel, { once: true });
    const missing = () => finish(workerProblem({}, 'The PDF engine'));
    worker.onmessage = ({ data: { error, started, ...result } }) => {
      if (error && !started) missing();
      else if (error) finish(fileError(`The PDF engine stopped, perhaps because the file is too large for it: ${error}`));
      else if (result.problems.some(line => /invalid password/i.test(line)) || isForeign(result.problems) || (output && !result.output)) finish(qpdfError(file, result.problems, given, { unlock }));
      else finish(null, result);
    };
    worker.onerror = missing;
    worker.postMessage({ bytes, args, output }, [bytes.buffer]);
  });
}

// Runs an action with the password and, because it may belong to another of several files, also without one.
export async function withPassword(password, action) {
  try { return await action(password); }
  catch (error) {
    if (!error.password || !password) throw error;
    return action('').catch(other => { throw other.password ? error : other; });
  }
}

// The end of every whole PDF says with this word where its table of contents is. Other bytes can follow, such as a page that a
// server has added. When objects follow, it is the end of an earlier part: of the first page in a file for fast web view,
// where the number is 0, or of the file as it was before a later change.
const lastWord = [...'startxref'].map(char => char.charCodeAt(0));
const cutOff = new WeakSet();
export const isCutOff = file => cutOff.has(file);
export function checkEnd(file, bytes) {
  let at = bytes.length;
  do at = at > 0 ? bytes.lastIndexOf(lastWord[0], at - 1) : -1; while (at >= 0 && !lastWord.every((code, i) => bytes[at + i] === code));
  const plain = (from, to) => String.fromCharCode(...bytes.subarray(from, to));
  const end = at < 0 ? null : /^startxref[\s\0]*(\d+)[\s\0]*%%EOF([^]*)/.exec(plain(at, at + 4096));
  if (!end || /\d\s+\d+\s+obj\b/.test(end[2]) || (!Number(end[1]) && /\/Linearized\b/.test(plain(0, 1024)))) cutOff.add(file);
}
const takenOff = new WeakMap();
export const protectionOf = file => takenOff.get(file);
export async function openFile(file, password = '', signal) {
  // Loaded first, so that a missing part of LocalKit is not taken for a fault in the file.
  await import('pdf-lib');
  const original = new Uint8Array(await file.arrayBuffer());
  const read = async bytes => {
    const document = await openPdf(bytes);
    if (!document.getPageCount()) throw damagedError(file);
    checkEnd(file, original);
    return document;
  };
  if (holdsPdf(original)) throw damagedError(file);
  try { return await read(original); } catch { /* Encrypted, or written in a way that pdf-lib does not know. */ }
  return withPassword(password, async key => {
    const { output } = await runQpdf(file, [...(key ? [`--password=${key}`] : []), '--decrypt', '/input.pdf', '/output.pdf'], { signal });
    let document;
    try { document = await read(output); } catch { throw damagedError(file); }
    if (await encryptionOf(original) !== null) takenOff.set(file, key ? 'password' : 'restrictions');
    return document;
  });
}

export async function needsPassword(file, signal) {
  try { await runQpdf(file, ['--show-encryption', '/input.pdf'], { signal, output: false }); return false; }
  catch (error) { if (error.password) return true; throw error; }
}
