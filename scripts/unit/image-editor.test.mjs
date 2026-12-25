// The icons of the tools in the Image Editor.
import assert from 'node:assert/strict';
import test from 'node:test';
import { icon } from '../../src/icons.js';

test('every tool of the Image Editor has an icon of its own', () => {
  const names = ['move', 'transform', 'hand', 'brush', 'eraser', 'stamp', 'heal', 'bucket', 'gradient', 'picker', 'rect', 'ellipse', 'line', 'text', 'crop', 'selrect', 'selellipse', 'lasso', 'wand'];
  const drawings = names.map((name) => icon(name));
  assert.deepEqual(names.filter((name, i) => drawings.indexOf(drawings[i]) !== i), [], 'icons that another tool has already');
  assert.ok(!drawings.includes(icon('no such icon')), 'none is the picture for a missing icon');
});
