// A screen that sends no picture, or begins only at the second try, and names in a chart that stay while the page scrolls.
import assert from 'node:assert/strict';

export const checks = [];
const screen = () => {
  // The first tries never begin, as it happens now and then in WebKit.
  const { play } = HTMLMediaElement.prototype;
  window.tries = 0;
  window.idle = 1;
  HTMLMediaElement.prototype.play = function () { return ++window.tries <= window.idle ? new Promise(() => {}) : play.call(this); };
  // Safari forgets what a page adds to navigator.mediaDevices.
  MediaDevices.prototype.getDisplayMedia = async () => {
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
checks.push({ tool: 'csv-chart', name: 'the name that an arrow key shows stays when the page scrolls to it', async run({ open }) {
  const session = await open({ viewport: { width: 1200, height: 500 }, plainHttp: true });
  await session.runTool('csv-chart', { input: 'name,value\nNorth,1\nSouth,2\nEast,3', mode: 'Bar' });
  const page = session.page, tip = page.locator('.chart-tip');
  await page.locator('canvas.chart').focus();
  for (const [key, text, to] of [['Home', 'North: 1', 'scrollHeight'], ['ArrowRight', 'South: 2', 'clientTop'], ['End', 'East: 3', 'scrollHeight']]) {
    await page.evaluate((end) => new Promise((done) => { scrollTo(0, document.documentElement[end]); setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), 100); }), to);
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise((done) => { setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(done)), 100); }));
    assert.equal(await tip.isVisible(), true, `${key}: nothing is shown`);
    assert.equal(await tip.textContent(), text);
    const box = await tip.boundingBox();
    assert.ok(box.y >= 0 && box.y + box.height <= 500, `${key}: ${box.y}`);
  }
  // Scrolled away, it goes.
  await page.evaluate(() => scrollTo(0, 0));
  await page.evaluate(() => { document.querySelector('#result').style.marginTop = '3000px'; dispatchEvent(new Event('scroll')); });
  await tip.waitFor({ state: 'hidden' });
} });
