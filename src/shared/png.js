// Stores a large canvas as a PNG file without holding up the page. canvas.toBlob() does the work on the page's own
// thread when the user keeps it busy, which takes seconds for a photo.

const inWorker = bitmap => new Promise((resolve, reject) => {
  const worker = new Worker(new URL('./png-worker.js', import.meta.url), { type: 'module' });
  const done = act => value => { worker.terminate(); act(value); };
  worker.onmessage = done(({ data }) => resolve(data));
  worker.onerror = done(event => { event.preventDefault(); reject(new Error(event.message)); });
  worker.postMessage(bitmap, [bitmap]);
});
// The canvas as it is at the moment of the call. Later changes of the canvas do not matter, except in older browsers that
// need a second attempt: `isSame` tells whether the canvas still shows the same. The result is null without a file.
export async function pngOf(canvas, isSame = () => true) {
  if (typeof OffscreenCanvas === 'function') {
    try { return await inWorker(await createImageBitmap(canvas)); } catch { /* This browser cannot do it in a worker. */ }
  }
  return isSame() ? new Promise(resolve => canvas.toBlob(resolve, 'image/png')) : null;
}
