// Shows pages of PDF files with pdf.js.
//
//   loadPdfjs              the library itself, for tools that need more of it than a shown file.
//   viewFiles              where pdf.js finds the files it needs for Asian text, fonts that are not embedded, JPEG 2000
//                          pictures and colour profiles. Without them it leaves such parts of a page out and says nothing.
//   viewPdf(data, password)   opens a file for display. Every open document has a worker of its own, which runs until
//                          document.loadingTask.destroy() is called. The bytes are handed over to it: pass a copy.
//                          A file with a password fails with an error named PasswordException.
//   undrawnBarcodes(document, indices)   the numbers of these pages that have a barcode which nothing in the file draws.
//                          All others are drawn: see pdfBarcodes in vite.config.js.
//   barcodeNote(pages, where)   tells the reader about them, '' if there are none
export const viewFiles = {
  cMapUrl: '/pdf-assets/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdf-assets/standard_fonts/',
  wasmUrl: '/pdf-assets/wasm/', iccUrl: '/pdf-assets/iccs/',
};

// The usual build of the library calls functions that only the newest browsers have. This one brings its own.
export async function loadPdfjs() {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), import('./pdf-worker.js?worker&url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

export async function viewPdf(data, password = '') {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data, password, isEvalSupported: false, enableXfa: false, ...viewFiles });
  try { return await task.promise; }
  catch (error) { await task.destroy().catch(() => {}); throw error; }
}

export async function undrawnBarcodes(document, indices) {
  const found = [];
  for (const index of indices) {
    // Drawing a page is what tells of damage in it.
    const notes = await document.getPage(index + 1).then(page => page.getAnnotations()).catch(() => []);
    // A field without data has no bars in any program, and a hidden one is not meant to be seen.
    if (notes.some(note => note.barcode === 'missing' && !note.hidden && note.fieldValue?.trim?.())) found.push(index + 1);
  }
  return found;
}

export function barcodeNote(pages, where = '') {
  if (!pages.length) return '';
  const place = `on page${pages.length === 1 ? '' : 's'} ${pages.join(', ')}${where ? ' of ' + where : ''}`;
  return `A barcode ${place} is missing, because the file holds only its data and no picture of it. To see it, open the form in the program that it was made for, and print it to a PDF file there.`;
}
