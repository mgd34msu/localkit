// How long the search for phone numbers takes in tables of plain numbers. In a file and so in a process of its own: behind the many other rows of
// phones.test.mjs the same code runs at half the speed or at the full one, depending on what came before.
import test from 'node:test';
import assert from 'node:assert/strict';
import './asset-urls.mjs';
import { redact } from '../../src/shared/extract.js';
import { processorTime } from './processor-time.mjs';

let seed = 1;
const random = (below) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % below; };
const written = (layout) => layout.replace(/[NX]/g, (sign) => (sign === 'N' ? 2 + random(8) : random(10)));

test('a table of plain numbers does not take many times as long as a list of contacts', () => {
  const text = (line) => { let all = ''; while (all.length < 60000) all += `${line()}\n`; return all; };
  const contacts = text(() => written('Anna Berg, +49 171 NXXXXXXX, (NXX) NXX-XXXX, Hauptstr. 12, NXXXX Berlin'));
  const table = text(() => Array.from({ length: 20 }, () => String(random(100))).join(' '));
  const time = (value) => { const start = processorTime(); redact(value, {}); return processorTime() - start; };
  // In turns, so that a busy computer slows both down. It was 18 to 25 times as long before, and is 3 to 10 times now.
  const times = Array.from({ length: 5 }, () => [time(contacts), time(table)]);
  const [usual, needed] = [0, 1].map((at) => Math.min(...times.map((pair) => pair[at])));
  assert.ok(needed < usual * 14, `${Math.round(needed)} ms, contacts ${Math.round(usual)} ms`);
});
