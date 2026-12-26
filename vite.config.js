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

// The worker of src/shared/long-work.js runs the same tools as the page. As a second entry of the build it shares their files with
// the page. A worker that Vite builds on its own would bring a copy of everything that a tool can load, about 10 MB.
// `import address from 'virtual:tool-worker'` gives its address.
const WORKER = '/src/tool-worker.js', toolWorker = {
  name: 'tool-worker',
  configResolved({ command }) { this.isServed = command === 'serve'; },
  resolveId: id => id === 'virtual:tool-worker' ? '\0tool-worker' : null,
  load(id) {
    if (id !== '\0tool-worker') return null;
    return `export default ${this.isServed ? JSON.stringify(WORKER) : 'import.meta.ROLLUP_FILE_URL_' + this.emitFile({ type: 'chunk', id: WORKER, name: 'tool-worker' })};`;
  },
  // What Vite puts around every import() asks the page for its <link> elements first, and a worker has no page.
  renderChunk(code) {
    if (!code.includes('vite/preload-helper')) return null;
    const changes = [['deps && deps.length > 0', "typeof document === 'object' && deps && deps.length > 0"], ['window.dispatchEvent(e)', 'globalThis.dispatchEvent(e)']];
    for (const [from, to] of changes) {
      if (code.split(from).length !== 2) throw new Error('Vite has another way to load files in advance. Adapt toolWorker in vite.config.js to it.');
      code = code.replace(from, () => to);
    }
    return { code, map: null };
  },
};

export default defineConfig({
  plugins: [pdfBarcodes, toolWorker],
  // The development server packs packages in advance, past the plugins.
  optimizeDeps: { exclude: ['pdfjs-dist/legacy/build/pdf.worker.min.mjs'] },
  // Keep previous builds' hashed chunks: already-open tabs import by old hash after a redeploy.
  build: { target: 'es2022', assetsInlineLimit: 0, chunkSizeWarningLimit: 650, emptyOutDir: false },
  worker: { format: 'es', plugins: () => [pdfBarcodes] },
});
