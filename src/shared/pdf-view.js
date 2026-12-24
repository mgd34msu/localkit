// Shows pages of PDF files with pdf.js.
//
//   viewFiles              where pdf.js finds the files it needs for Asian text, fonts that are not embedded, JPEG 2000
//                          pictures and colour profiles. Without them it leaves such parts of a page out and says nothing.
//   viewPdf(data, password)   opens a file for display. Every open document has a worker of its own, which runs until
//                          document.loadingTask.destroy() is called. The bytes are handed over to it: pass a copy.
//                          A file with a password fails with an error named PasswordException.
export const viewFiles = {
  cMapUrl: '/pdf-assets/cmaps/', cMapPacked: true, standardFontDataUrl: '/pdf-assets/standard_fonts/',
  wasmUrl: '/pdf-assets/wasm/', iccUrl: '/pdf-assets/iccs/',
};

export async function viewPdf(data, password = '') {
  const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdfjs.getDocument({ data, password, isEvalSupported: false, enableXfa: false, ...viewFiles });
  try { return await task.promise; }
  catch (error) { await task.destroy().catch(() => {}); throw error; }
}
