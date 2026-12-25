// Dates and ranges in the words of more languages. What happens with files that change on disk is in browsers-files.mjs.
import assert from 'node:assert/strict';

export const checks = [
  {
    tool: 'working-days',
    name: 'a range in the words of ten languages is refused, and lists of single days in them are counted',
    async run({ open }) {
      const session = await open({ plainHttp: true }), dates = { start: '2026-12-21', end: '2027-01-03' };
      for (const holidays of ['с понедельника 2026-12-21 по пятницу 2026-12-25', 'із 2026-12-24 до 2026-12-28', '2026-12-24-étől 2026-12-28-áig', 'începând cu 2026-12-24', "2026-12-24'ten 2026-12-28'e kadar", 'f.o.m. 2026-12-24', 'frå 2026-12-24', 'mån 2026-12-21 - fre 2026-12-25', '2026-12-24 alkaen', 'milli 2026-12-24 og 2026-12-28']) {
        assert.match((await session.runTool('working-days', { ...dates, holidays })).error || '', /line 1: write each day of a range as a date of its own/, holidays);
      }
      for (const holidays of ['2026-12-24 и 2026-12-25', '2026-12-24 to, 2026-12-25 pe', '2026-12-24. csütörtök, 2026-12-25. péntek', '2026-12-24 ve 2026-12-25']) {
        assert.equal((await session.runTool('working-days', { ...dates, holidays })).stats.Weekdays, '8', holidays);
      }
    },
  },
];
