// Vector Studio writes round corners of the svg element in a way that programs without a browser understand as well.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { different, inStudio, pngLink, round, shownInPage } from './browsers-pictures.mjs';

export const checks = [
  {
    tool: 'vector-suite', name: 'other programs show the round corners in an exported SVG as a web page shows those of the file', timeout: 60000,
    async run({ open }) {
      const session = await open(), page = await session.openTool('vector-suite'), beside = await page.context().newPage(), faults = [];
      // The lengths of dashes are those of Chromium in every browser.
      const isChromium = await page.evaluate(() => /Chrome/.test(navigator.userAgent));
      for (const name of ['a rectangle over everything', 'a line over the corners', 'corners of their own', 'border and padding', 'turned, with a border', 'transparent', ...isChromium ? ['dashes beside a solid side'] : []]) {
        const [markup] = round[name], { text } = await inStudio(page, markup), seen = execFileSync('rsvg-convert', [], { input: text, maxBuffer: 1e7 }).toString('base64');
        const count = await different(page, pngLink(await shownInPage(beside, markup)), pngLink(seen), { isExact: true });
        if (count > 60) faults.push(`${name}: ${count} pixels are different. ${text}`);
      }
      await beside.close();
      assert.deepEqual(faults, []);
    },
  },
];
