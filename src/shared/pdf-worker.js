// The worker of pdf.js, with a function that it calls and that Firefox before 122 and Safari before 17.4 do not have.
import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs';

ArrayBuffer.prototype.transferToFixedLength ??= function (length = this.byteLength) {
  const copy = new ArrayBuffer(length);
  new Uint8Array(copy).set(new Uint8Array(this, 0, Math.min(length, this.byteLength)));
  return copy;
};
