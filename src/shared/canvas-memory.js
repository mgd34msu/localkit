// Keeps what is drawn on a canvas in the memory of the page. By default Chromium and Safari keep it in the memory of the
// graphics card, and all of it is gone when the driver or the browser's process for graphics starts again: a drawing was
// blank, and a tool that was running gave an empty picture without a word. main.js loads this before everything that draws.
// The live picture of a film asks for the graphics card with `willReadFrequently: false`, because it is drawn
// again all the time.
const canvas = globalThis.HTMLCanvasElement?.prototype;
if (canvas && ('oncontextlost' in canvas || 'GestureEvent' in globalThis)) { // Safari has no such event.
  const { getContext } = canvas;
  canvas.getContext = function (kind, options) {
    return getContext.call(this, kind, kind === '2d' ? { willReadFrequently: true, ...options } : options);
  };
}
if (canvas && 'GestureEvent' in globalThis) import('./canvas-brackets.js');
