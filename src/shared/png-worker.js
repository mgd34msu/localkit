// Turns an ImageBitmap into a PNG file, for pngOf().
self.onmessage = async ({ data: bitmap }) => {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  canvas.getContext('bitmaprenderer').transferFromImageBitmap(bitmap);
  self.postMessage(await canvas.convertToBlob({ type: 'image/png' }));
};
// Without this a failure would not reach the page.
self.onunhandledrejection = event => { throw event.reason; };
