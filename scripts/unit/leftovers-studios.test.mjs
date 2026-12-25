// Parts of the Studios that work without a page.
import assert from 'node:assert/strict';
import test from 'node:test';
import { edgeFades } from '../../src/shared/sound.js';

test('a clip gets a short fade only where trimming cut into its sound', () => {
  assert.deepEqual(edgeFades({ from: 0, to: 3, length: 3 }), [0, 0]);
  assert.deepEqual(edgeFades({ from: 1, to: 3, length: 3 }), [0.003, 0]);
  assert.deepEqual(edgeFades({ from: 0, to: 2, length: 3 }), [0, 0.003]);
  assert.deepEqual(edgeFades({ from: 1, to: 2, length: 3 }), [0.003, 0.003]);
  assert.deepEqual(edgeFades({ from: 1, to: 3, length: 3, reverse: true }), [0, 0.003]);
  // Rounding of a length is no cut.
  assert.deepEqual(edgeFades({ from: 0, to: 2.99999, length: 3 }), [0, 0]);
});
