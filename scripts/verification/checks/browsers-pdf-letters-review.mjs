// Letters that the device draws for a PDF are whole in the file in every browser. WebKit gives some of them no width.
import assert from 'node:assert/strict';
import { qpdfCheck, render } from '../pdf-read.mjs';

// The last column with ink between two heights in points
function lastInk({ width, pixels }, top, bottom) {
  let last = -1;
  for (let y = top; y < bottom; y++) for (let x = width - 1; x > last; x--) if (pixels[(y * width + x) * 3 + 1] < 128) last = x;
  return last;
}
export const checks = [{
  tool: 'text-to-pdf', name: 'words in Tifinagh and Runic, and the words behind them, are not cut off', timeout: 60000,
  async run({ open }) {
    const session = await open(), widths = [];
    for (const input of ['ⴰⵣⵓⵍ ᚠᚢᚦ ꦗꦮ', 'ꦗꦮ ⴰⵣⵓⵍ ᚠᚢᚦ', 'ⴰⵣⵓⵍ', 'ⴰⵣⵓⵍⴰⵣⵓⵍ']) {
      const { error, files } = await session.runTool('text-to-pdf', { input });
      assert.equal(error, undefined);
      qpdfCheck(files[0].bytes);
      widths.push(lastInk(render(files[0].bytes), 30, 130));
    }
    const [first, last, one, two] = widths, left = 48;
    // The same words in another order take the same room, and a word written twice takes twice of it.
    assert.ok(Math.abs(first - last) <= 4, widths.join());
    assert.ok(Math.abs(two - left - 2 * (one - left)) <= 4, widths.join());
  },
}];
