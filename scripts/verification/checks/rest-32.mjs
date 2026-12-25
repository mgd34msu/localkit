// Checks of tools that share their code with Data Studio.
import assert from 'node:assert/strict';

export const checks = [
  {
    tool: 'gpx-analyzer',
    name: 'the elevation picture of a long track is drawn from the points that show',
    async run({ open }) {
      const session = await open({ plainHttp: true });
      const { page } = session;
      await page.addInitScript(() => {
        const { lineTo } = CanvasRenderingContext2D.prototype;
        window.lines = 0;
        CanvasRenderingContext2D.prototype.lineTo = function (...point) { window.lines++; return lineTo.apply(this, point); };
      });
      // The height jumps up and down between 0 and 99 metres, which is the slowest case for a browser.
      const points = Array.from({ length: 12000 }, (_, i) => `<trkpt lat="${50 + i / 1e4}" lon="8"><ele>${i * 37 % 100}</ele></trkpt>`);
      const { stats, error } = await session.runTool('gpx-analyzer', { input: `<gpx><trk><trkseg>\n${points.join('\n')}\n</trkseg></trk></gpx>` });
      assert.deepEqual([error, stats?.Points], [undefined, '12000']);
      const { lines, rows } = await page.evaluate(() => {
        const canvas = document.querySelector('#result canvas'), { data } = canvas.getContext('2d').getImageData(400, 0, 1, canvas.height), rows = [];
        for (let y = 0; y < canvas.height; y++) if (data[y * 4] > 150) rows.push(y);
        return { lines: window.lines, rows: [rows[0], rows.at(-1)] };
      });
      // At most four points for each of the 700 pixels, for the line and for the area below it. With every point there are 12,002 lines.
      assert.ok(lines > 1000 && lines < 8000, `${lines} lines`);
      // The highest and the lowest point are still there.
      assert.ok(rows[0] <= 45 && rows[1] >= 260, rows.join());
    },
  },
];
