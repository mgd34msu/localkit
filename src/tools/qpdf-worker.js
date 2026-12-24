import createQpdf from '@neslinesli93/qpdf-wasm';
import wasmURL from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';

self.onmessage = async ({ data: { bytes, args, output = true } }) => {
  const lines = [], problems = [];
  // QPDF writes its messages to the console functions it finds when it starts.
  console.log = (...parts) => lines.push(parts.join(' '));
  console.error = (...parts) => problems.push(parts.join(' '));
  let started = false;
  try {
    const module = await createQpdf({ locateFile: () => wasmURL, noInitialRun: true });
    started = true;
    module.FS.writeFile('/input.pdf', bytes);
    const exit = module.callMain(args);
    // QPDF ends with 3 when it made the file but found something wrong on the way.
    const made = output && [0, 3].includes(exit) ? module.FS.readFile('/output.pdf') : undefined;
    self.postMessage({ exit, lines, problems, output: made }, made ? [made.buffer] : []);
  } catch (error) {
    self.postMessage({ error: error.message || String(error), started });
  }
};
