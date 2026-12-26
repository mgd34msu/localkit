// What the review of the later changes for 1.2.1 has found, for the parts that need no browser
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHolidays } from '../../src/shared/holidays.js';

test('Working Days: ranges in further languages are refused, and what could be one in any other language is told', () => {
  const [a, b] = ['2026-12-24', '2026-12-28'];
  const ranges = [`${a}から${b}まで`, `${a}（木）から${b}（月）まで`, `${a}至${b}`, `从 ${a} 到 ${b}`, `${a}부터 ${b}까지`, `من ${a} إلى ${b}`, `من ${a} حتى ${b}`, `από ${a} έως ${b}`, `${a} μέχρι ${b}`, `${a} עד ${b}`, `từ ${a} đến ${b}`,
    `dari ${a} sampai ${b}`, `${a} hingga ${b}`, `${a} s/d ${b}`, `${a} ถึง ${b}`, `${a} से ${b} तक`, `nuo ${a} iki ${b}`, `no ${a} līdz ${b}`, `${a} kuni ${b}`];
  for (const text of ranges) assert.throws(() => readHolidays(text), /line 1: write each day of a range as a date of its own/, text);
  for (const text of [`${a} deri më ${b}`, `${a} go dtí ${b}`]) assert.deepEqual(readHolidays(text), { times: [a, b].map(Date.parse), note: `Read as single days: ${a} and ${b}. If the days between are free as well, write each of them as a date of its own.` });
  // Lists stay lists, without a note.
  for (const text of [`クリスマスイブ ${a}、仕事納め ${b}`, `${a} クリスマスイブ、${b} 仕事納め`, `${a} Παραμονή ${b} Κλειστά`, `Heiligabend ${a} Inventur ${b}`, `${a} Do ${b} Mo`, `${a} και ${b}`, `${a} Heiligabend, ${b}`, `${a} deri 2026-12-25`, `${a} ${b}`]) assert.equal(readHolidays(text).note, undefined, text);
  // Names of people that are such words when their accents or their capital letters are left out
  for (const text of [`Birthday of Fran ${a}`, `${a} Kádár János`, `Fran 40 ${a}`]) assert.deepEqual(readHolidays(text).times, [Date.parse(a)], text);
  assert.equal(readHolidays(`Fran 40 ${a}`).note, 'Read as names and not as further dates: "Fran 40".');
  for (const text of [`från ${a}`, `fran ${a}`, `${a}'ten ${b}'e kadar`]) assert.throws(() => readHolidays(text), /each day of a range/, text);
});
