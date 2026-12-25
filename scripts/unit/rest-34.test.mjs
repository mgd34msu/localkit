// What the media tools offer to other files.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('the media tools export nothing but the tools, because their helpers are in the shared files', async () => {
  const source = await readFile(new URL('../../src/tools/media.js', import.meta.url), 'utf8');
  assert.deepEqual(source.match(/^export\b.*/gm), ['export const tools = {};']);
});
