// Reads what a PDF really holds, for the page and object checks.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFStream, PDFString, decodePDFRawStream,
} from 'pdf-lib';
import * as fixtures from './fixtures.mjs';

const name = (value) => PDFName.of(value);
const text = (value) => value?.decodeText?.() ?? '';

// `text` holds all strings, names and decoded streams of all objects, also of objects that no page uses. `loose` counts
// page objects that are not in the page tree, `pictures` the stored images. `form` is { field: value }, `bookmarks` a
// nested list of [title, page number or web address, children], `links` one list of targets for each page.
export async function readPdf(bytes) {
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  const { context, catalog } = document;
  const read = (dict, key) => context.lookup(dict?.get?.(name(key)));
  const list = (dict, key) => read(dict, key)?.asArray?.() || [];
  const parts = [];
  const visit = (item) => {
    if (item instanceof PDFStream) {
      visit(item.dict);
      let data = item.contents ?? new Uint8Array();
      try { data = decodePDFRawStream(item).decode(); } catch { /* A picture format. Its bytes will do. */ }
      parts.push(Buffer.from(data).toString('latin1'));
    } else if (item instanceof PDFDict) {
      for (const [key, value] of item.entries()) { parts.push('/' + key.decodeText()); visit(value); }
    } else if (item instanceof PDFArray) item.asArray().forEach(visit);
    else if (item instanceof PDFString || item instanceof PDFHexString || item instanceof PDFName) parts.push(text(item));
  };
  const pages = document.getPages();
  const nodes = new Set(pages.map((page) => page.node));
  let loose = 0, pictures = 0;
  for (const [, object] of context.enumerateIndirectObjects()) {
    visit(object);
    if (object instanceof PDFDict && object.get(name('Type')) === name('Page') && !nodes.has(object)) loose++;
    if (object instanceof PDFStream && object.dict.get(name('Subtype')) === name('Image')) pictures++;
  }
  Object.values(context.trailerInfo).forEach((item) => { if (item && !(item instanceof PDFRef)) visit(item); });

  const refs = pages.map((page) => page.ref);
  const target = (item) => {
    const action = read(item, 'A');
    const place = read(item, 'Dest') || read(action, 'D');
    return place instanceof PDFArray ? refs.indexOf(place.get(0)) + 1 : text(read(action, 'URI')) || text(place);
  };
  const bookmarksIn = (parent) => {
    const found = [];
    for (let item = read(parent, 'First'); item; item = read(item, 'Next')) found.push([text(read(item, 'Title')), target(item), bookmarksIn(item)]);
    return found;
  };
  const form = {};
  const fieldsIn = (dict, prefix, value) => {
    const own = [prefix, text(read(dict, 'T'))].filter(Boolean).join('.');
    const held = read(dict, 'V') ? text(read(dict, 'V')) : value;
    const kids = list(dict, 'Kids').map((kid) => context.lookup(kid)).filter((kid) => read(kid, 'T'));
    if (kids.length) kids.forEach((kid) => fieldsIn(kid, own, held)); else form[own] = held;
  };
  list(read(catalog, 'AcroForm'), 'Fields').forEach((ref) => fieldsIn(context.lookup(ref), '', ''));
  const links = pages.map((page) => list(page.node, 'Annots').map((ref) => context.lookup(ref)).filter((note) => read(note, 'Subtype') === name('Link')).map(target));
  return { document, text: parts.join('\n'), loose, pictures, form, bookmarks: bookmarksIn(read(catalog, 'Outlines')), links };
}

// Poppler takes the letters that a PDF does not hold from the fonts that fixtures.mjs names, whatever the computer has.
const ownFonts = (program) => fixtures.fontsFor?.(program) ?? {};

function withFile(bytes, work) {
  const folder = mkdtempSync(join(tmpdir(), 'localkit-pdf-'));
  try {
    writeFileSync(join(folder, 'file.pdf'), bytes);
    return work(join(folder, 'file.pdf'), folder);
  } finally { rmSync(folder, { recursive: true }); }
}
// Throws with QPDF's message if the file has an error or a warning.
export const qpdfCheck = (bytes) => withFile(bytes, (file) => execFileSync('qpdf', ['--check', file], { stdio: 'pipe' }).toString());
// The words that Poppler finds, form values included.
export const words = (bytes) => withFile(bytes, (file) => execFileSync('pdftotext', ['-layout', file, '-'], { stdio: 'pipe', ...ownFonts('pdftotext') }).toString());
function readPpm(image) {
  const [head, width, height] = image.subarray(0, 40).toString('latin1').match(/^P6\s+(\d+)\s+(\d+)\s+255\s/);
  return { width: Number(width), height: Number(height), pixels: image.subarray(head.length) };
}
// A picture file in the same form as render() returns it.
export const readPicture = (bytes) => readPpm(execFileSync('magick', ['-', '-background', 'white', '-flatten', '-depth', '8', 'ppm:-'], { input: bytes, maxBuffer: 1e8 }));
// The visible part of a page as Poppler shows it: { width, height, pixels } with three bytes per pixel.
export function render(bytes, page = 1, resolution = 72) {
  return withFile(bytes, (file, folder) => {
    execFileSync('pdftoppm', ['-r', String(resolution), '-cropbox', '-f', String(page), '-l', String(page), '-singlefile', file, join(folder, 'page')], { stdio: 'pipe', ...ownFonts('pdftoppm') });
    return readPpm(readFileSync(join(folder, 'page.ppm')));
  });
}
// How different two pictures are: pixels that clearly differ as a share of those that are not white. 0 is equal, 1 and
// more means that nothing lies in the same place or that the sizes differ.
export function difference(a, b) {
  if (a.width !== b.width || a.height !== b.height) return 1;
  let changed = 0, inked = 0;
  for (let i = 0; i < a.pixels.length; i += 3) {
    const channels = [0, 1, 2];
    if (channels.some((k) => Math.abs(a.pixels[i + k] - b.pixels[i + k]) > 25)) changed++;
    if (channels.some((k) => a.pixels[i + k] < 230 || b.pixels[i + k] < 230)) inked++;
  }
  return inked ? changed / inked : 0;
}
// Whether anything is inside the area [left, top, right, bottom].
export function hasInk(image, [left, top, right, bottom] = [0, 0, image.width, image.height]) {
  for (let y = top; y < bottom; y++) {
    for (let i = (y * image.width + left) * 3; i < (y * image.width + right) * 3; i++) if (image.pixels[i] < 230) return true;
  }
  return false;
}
