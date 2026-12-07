import createQpdf from '@neslinesli93/qpdf-wasm';
import wasmURL from '@neslinesli93/qpdf-wasm/dist/qpdf.wasm?url';

self.onmessage = async ({ data: { bytes, args } }) => {
  try {
    const logs = [];
    const module = await createQpdf({ locateFile: () => wasmURL, noInitialRun: true, printErr: line => logs.push(line), print: line => logs.push(line) });
    module.FS.writeFile('/input.pdf', bytes);
    const exit = module.callMain(args);
    if (![0, 3].includes(exit)) throw new Error(logs.join('\n') || 'QPDF exited with code ' + exit);
    const output = module.FS.readFile('/output.pdf');
    self.postMessage({ output, logs }, [output.buffer]);
  } catch (error) {
    self.postMessage({ error: error.message || String(error) });
  }
};
