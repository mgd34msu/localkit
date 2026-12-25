import { defineConfig } from 'vite';

// pdf.js leaves out every barcode of a form, although the file mostly has a drawing of it. This lets its worker draw that,
// and never the data that the bars stand for. `barcode` in the data of the field tells whether there is a drawing:
// 'drawn' or 'missing'. See undrawnBarcodes() in src/shared/pdf-view.js.
const pdfBarcodes = {
  name: 'pdf-barcodes',
  transform(code, id) {
    if (!/pdfjs-dist\/.*pdf\.worker(?:\.min)?\.mjs/.test(id)) return null;
    const left = /if\s*\((\w+)\.has\("PMD"\)\)\s*\{[^{}]*"Barcodes are not supported"\);?\s*\}/g;
    if (code.match(left)?.length !== 1 || !code.includes('function getInheritableProperty(')) throw new Error('pdf.js has another way to leave out barcodes. Adapt pdfBarcodes in vite.config.js to it.');
    return {
      code: code.replace(left, (all, dict) => `if (getInheritableProperty({ dict: ${dict}, key: "PMD" }) !== undefined) {
        this._needAppearances = false;
        let marks = "";
        try { marks = this.appearance?.getString() ?? ""; this.appearance?.reset(); } catch { /* A damaged drawing. */ }
        this.data.hasAppearance = Boolean(this.appearance);
        this.data.barcode = /(?:^|[\\s\\])}>])(?:[fFsS]|[fbB]\\*|[bB]|sh|BI|Do|T[jJ]|['"])(?=\\s|$)/.test(marks) ? "drawn" : "missing";
      }`),
      map: null,
    };
  },
};

export default defineConfig({
  plugins: [pdfBarcodes],
  // The development server packs packages in advance, past the plugins.
  optimizeDeps: { exclude: ['pdfjs-dist/legacy/build/pdf.worker.min.mjs'] },
  // Keep previous builds' hashed chunks: already-open tabs import by old hash after a redeploy.
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 650, emptyOutDir: false },
  worker: { format: 'es', plugins: () => [pdfBarcodes] },
});
