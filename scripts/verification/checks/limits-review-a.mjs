// A screen that sends no picture, or begins only at the second try.
import assert from 'node:assert/strict';

export const checks = [];
const screen = () => {
  // The first tries never begin, as it happens now and then in WebKit.
  const { play } = HTMLMediaElement.prototype;
  window.tries = 0;
  window.idle = 1;
  HTMLMediaElement.prototype.play = function () { return ++window.tries <= window.idle ? new Promise(() => {}) : play.call(this); };
  navigator.mediaDevices.getDisplayMedia = async () => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 640, height: 200 }), context = canvas.getContext('2d');
    const paint = () => { context.fillStyle = '#fff'; context.fillRect(0, 0, 640, 200); context.fillStyle = '#000'; context.font = '64px sans-serif'; context.fillText('Lighthouse', 60, 120); };
    if (!window.silent) setInterval(paint, 50);
    return window.shared = window.silent ? new MediaStream() : canvas.captureStream(20);
  };
};
checks.push({ tool: 'word-counter', name: 'Screen OCR goes on when the screen begins to play only at the second try, and says when no picture arrives', async run({ open }) {
  const session = await open({ init: screen }), page = await session.openTool('word-counter');
  await page.click('[data-action="screen-ocr"]');
  await page.waitForFunction(() => /Lighthouse/.test(document.querySelector('#result').innerText));
  assert.equal(await page.evaluate(() => window.shared.getTracks()[0].readyState), 'ended');
  await page.evaluate(() => { window.silent = true; window.idle = 1000; });
  await page.click('[data-action="screen-ocr"]');
  await page.waitForFunction(() => document.body.innerText.includes('Screen OCR failed: No picture of the screen arrived. Try again, or choose another window.'));
} });
