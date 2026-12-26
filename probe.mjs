// How far is a color picture that LocalKit made smaller from the exact average of all pixels? mean = brightness, most = one pixel
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { launchBrowser, openSession } from './scripts/verification/browser.mjs';
const [wide, high] = [1248, 832], random = (() => { let seed = 7; return () => (seed = (seed * 16807) % 2147483647) / 2147483647; })();
const photo = Buffer.alloc(wide * high * 3);
for (let y = 0; y < high; y++) for (let x = 0; x < wide; x++) for (let c = 0; c < 3; c++) photo[(y * wide + x) * 3 + c] = Math.max(0, Math.min(255, 128 + 70 * Math.sin(x / (40 + 9 * c)) + 40 * Math.cos(y / 31) + 60 * (random() - .5)));
const white = Buffer.from(photo.map(() => 254 + (random() < .75)));
const browser = await launchBrowser({ origin: process.env.LOCALKIT_TEST_ORIGIN });
const session = await openSession(browser, process.env.LOCALKIT_TEST_ORIGIN);
for (const [name, bytes] of [['photo', photo], ['white', white]]) {
  writeFileSync('/tmp/bright.rgb', bytes);
  execFileSync('magick', ['-size', `${wide}x${high}`, '-depth', '8', 'rgb:/tmp/bright.rgb', `/tmp/bright-${name}.png`]);
  for (const width of [832, 624, 416, 312, 208, 156, 104, 48, 26]) {
    const height = width * 2 / 3;
    if (!Number.isInteger(height)) continue;
    const { files, error } = await session.runTool('image-resize', { files: `/tmp/bright-${name}.png`, width, height }, { timeout: 60000 });
    if (error) { console.log(name, width, error); continue; }
    writeFileSync('/tmp/bright-made.png', files[0].bytes);
    const made = execFileSync('magick', ['/tmp/bright-made.png', '-depth', '8', 'rgb:-'], { maxBuffer: 1e9 });
    // The exact average: each pixel of the result is a rectangle of the picture, with parts of pixels at its edges.
    let sum = 0, most = 0, all = 0;
    const [sx, sy] = [wide / width, high / height];
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) for (let c = 0; c < 3; c++) {
      let total = 0;
      for (let v = Math.floor(y * sy); v < Math.ceil((y + 1) * sy - 1e-9); v++) for (let u = Math.floor(x * sx); u < Math.ceil((x + 1) * sx - 1e-9); u++)
        total += bytes[(v * wide + u) * 3 + c] * (Math.min(u + 1, (x + 1) * sx) - Math.max(u, x * sx)) * (Math.min(v + 1, (y + 1) * sy) - Math.max(v, y * sy));
      const off = made[(y * width + x) * 3 + c] - total / sx / sy;
      sum += off; most = Math.max(most, Math.abs(off)); all++;
    }
    console.log(`${name} ${wide} -> ${width} (${sx.toFixed(2)}x) mean ${(sum / all).toFixed(2)} most ${most.toFixed(1)}`);
  }
}
await browser.close();
process.exit(0);
