// How long the search for phone numbers takes in tables of plain numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import './asset-urls.mjs';
import { redact } from '../../src/shared/extract.js';
import { processorTime } from './processor-time.mjs';

let seed = 1;
const random = (below) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % below; };
const written = (layout) => layout.replace(/[NX]/g, (sign) => (sign === 'N' ? 2 + random(8) : random(10)));
function measure() {
  const text = (line) => { let all = ''; while (all.length < 60000) all += `${line()}\n`; return all; };
  const contacts = text(() => written('Anna Berg, +49 171 NXXXXXXX, (NXX) NXX-XXXX, Hauptstr. 12, NXXXX Berlin'));
  const table = text(() => Array.from({ length: 20 }, () => String(random(100))).join(' '));
  const time = (value) => { const start = processorTime(); redact(value, {}); return processorTime() - start; };
  // In turns, so that a busy computer slows both down.
  const times = Array.from({ length: 5 }, () => [time(contacts), time(table)]);
  return [0, 1].map((at) => Math.min(...times.map((pair) => pair[at])));
}

// This file starts itself again to measure. In one process of ten Node runs the search in the table at half the speed until the end, so up to three
// processes are asked.
if (process.env.LOCALKIT_MEASURE_PHONES) console.log(JSON.stringify(measure()));
else
  test('a table of plain numbers does not take many times as long as a list of contacts', () => {
    const { NODE_TEST_CONTEXT: _, ...env } = process.env, seen = [];
    for (let tries = 0; tries < 3; tries++) {
      const [usual, needed] = JSON.parse(execFileSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...env, LOCALKIT_MEASURE_PHONES: '1' }, encoding: 'utf8' }));
      // It was 18 to 25 times as long before, and is 3 to 6 times now.
      if (needed < usual * 12) return;
      seen.push(`${Math.round(needed)} ms, contacts ${Math.round(usual)} ms`);
    }
    assert.fail(seen.join('; '));
  });
