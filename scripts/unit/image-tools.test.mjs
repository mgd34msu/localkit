// Picture tools: color tables, straightening, frames, metadata of WebP and HEIC files, values stored by version 1.1.0.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readImageMetadata } from '../../src/image-metadata.js';
import { applyCube, parseCube } from '../../src/shared/cube-lut.js';
import { drawFrame, frameSize } from '../../src/shared/frames.js';
import { cornerMap, cornerSize, straighten } from '../../src/shared/perspective.js';
import { tools } from '../../src/tools/images.js';
import { avifSample, heicSample } from '../verification/heif-samples.mjs';
import { processorTime } from './processor-time.mjs';

const colors = Uint8ClampedArray.from({ length: 256 * 4 }, (_, i) => i % 4 === 3 ? 255 : i % 4 === 0 ? i >> 2 : i % 4 === 1 ? 255 - (i >> 2) : (i >> 2) * 7 % 256);
// A table over the range `min` to `max` whose colors are its own positions, passed through `change`.
function cubeFile(head, { size = 5, min = 0, max = 1, change = value => value } = {}) {
  const at = i => change(min + (max - min) * i / (size - 1)), rows = [];
  for (let b = 0; b < size; b++) for (let g = 0; g < size; g++) for (let r = 0; r < size; r++) rows.push([at(r), at(g), at(b)].join(' '));
  return `TITLE "test"\n${head}\nLUT_3D_SIZE ${size}\n${rows.join('\n')}\n`;
}
const graded = file => applyCube(Uint8ClampedArray.from(colors), parseCube(file));

test('LK-594 an identity table keeps its colors for every way to state the range', () => {
  assert.deepEqual(graded(cubeFile('')), colors);
  assert.deepEqual(graded(cubeFile('DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2', { max: 2 })), colors);
  assert.deepEqual(graded(cubeFile('LUT_3D_INPUT_RANGE 0.0 2.0', { max: 2 })), colors);
  assert.deepEqual(graded(cubeFile('DOMAIN_MIN -1 -1 -1\nDOMAIN_MAX 3 3 3', { min: -1, max: 3 })), colors);
});
test('LK-594 each channel has its own range', () => {
  const out = graded(cubeFile('DOMAIN_MAX 1 2 1'));
  assert.deepEqual([...out.subarray(0, 4)], [0, 128, 0, 255]);
});
test('LK-594 curves alone, and curves followed by a cube, are applied in this order', () => {
  const curves = 'LUT_1D_SIZE 2\nLUT_1D_INPUT_RANGE 0 1\n1 1 1\n0 0 0\n';
  assert.deepEqual([...graded(curves).subarray(40 * 4, 40 * 4 + 3)], [215, 40, 255 - 280 % 256]);
  const cube = cubeFile('LUT_3D_INPUT_RANGE 0 1', { size: 2, change: value => value / 2 }).split('\n');
  const both = ['LUT_1D_SIZE 2', cube[2], '1 1 1', '0 0 0', ...cube.slice(3)].join('\n');
  assert.deepEqual([...graded(both).subarray(0, 4)], [128, 0, 128, 255]);
});
test('LK-594 unusable tables are refused, unknown lines are named', () => {
  assert.throws(() => parseCube('LUT_3D_SIZE 3\n0 0 0\n'), /incomplete.*1 of 27/);
  assert.throws(() => parseCube('0 0 0\n1 1 1\n'), /does not state the size/);
  assert.throws(() => parseCube(cubeFile('DOMAIN_MAX 0 0 0')), /input range/);
  assert.deepEqual(parseCube(cubeFile('LUT_IN_VIDEO_RANGE')).ignored, ['LUT_IN_VIDEO_RANGE']);
});

const full = (width, height) => [[0, 0], [width, 0], [width, height], [0, height]];
test('LK-199 the straightened page keeps its proportions', () => {
  const page = [[.05, .05], [.95, .05], [.95, .95], [.05, .95]].map(([x, y]) => [x * 4032, y * 3024]);
  assert.deepEqual([cornerSize(page, 2400).width, cornerSize(page, 2400).height], [2400, 1800]);
  assert.deepEqual([cornerSize(page).width, cornerSize(page).height], [3629, 2722]);
});
test('LK-904 the full picture comes back unchanged, up to the last row and column', () => {
  const width = 64, height = 4, data = Uint8ClampedArray.from({ length: width * height * 4 }, (_, i) => i % 4 === 3 ? 255 : i * 31 % 256);
  assert.deepEqual(straighten({ data, width, height }, full(width, height), width, height), data);
});
test('LK-904 corners in a wrong order are explained', () => {
  assert.throws(() => cornerMap([[0, 0], [9, 9], [9, 0], [0, 9]], 9, 9), /top left, top right, bottom right, bottom left/);
  const map = cornerMap([[10, 20], [90, 5], [80, 95], [0, 70]], 50, 40);
  const at = (x, y) => [map[0] * x + map[1] * y + map[2], map[3] * x + map[4] * y + map[5]].map(value => Math.round(value / (map[6] * x + map[7] * y + 1) * 1e6) / 1e6);
  assert.deepEqual([at(0, 0), at(50, 0), at(50, 40), at(0, 40)], [[10, 20], [90, 5], [80, 95], [0, 70]]);
});

test('LK-117 frames keep the size of the picture and give devices the shape of a device', () => {
  for (const kind of ['Image', 'Browser', 'macOS', 'Windows', 'Phone', 'Laptop']) for (const [width, height] of [[1, 1], [16, 16], [384, 256], [1080, 2400], [2400, 1080], [5000, 40], [40, 5000]]) {
    const size = frameSize(kind, width, height);
    assert.ok([size.x, size.y, size.width, size.height].every(Number.isInteger), `${kind} ${width} × ${height}`);
    assert.ok(size.x >= 0 && size.y >= 0 && size.x + width <= size.width && size.y + height <= size.height, `${kind} ${width} × ${height}`);
    if (kind === 'Phone' && width > 1) { const [short, long] = size.screen; assert.ok(long / short > 1.7 && long / short < 2.45); assert.equal(size.width > size.height, width > height); }
    if (kind === 'Laptop' && width > 1) assert.ok(size.width > size.height * 1.2 && size.width < size.height * 2);
  }
});
test('LK-117 every frame can be drawn around pictures of any size, down to one pixel', () => {
  const styles = {}, note = (name, values) => {
    assert.ok(values.flat().every(value => typeof value !== 'number' || Number.isFinite(value)), `${name} ${values}`);
    if (name === 'roundRect') assert.ok([values[4]].flat().every(radius => radius >= 0), `radius ${values[4]}`);
    if (name === 'arc') assert.ok(values[2] >= 0, `radius ${values[2]}`);
    return name === 'measureText' ? { width: values[0].length * 7 } : {};
  };
  const ctx = new Proxy(styles, { get: (_, name) => styles[name] ?? ((...values) => note(name, values)) });
  const sides = [1, 2, 3, 5, 16, 40, 60, 390, 5000];
  for (const kind of ['Image', 'Browser', 'macOS', 'Windows', 'Phone', 'Laptop']) for (const width of sides) for (const height of sides) for (const radius of [0, 1, 300]) drawFrame(ctx, frameSize(kind, width, height), { width, height }, { radius, title: 'Preview', address: 'https://example.com' });
});

// A TIFF header with one text entry (camera model) and, in WebP, one block per kind.
const tiff = Buffer.concat([Buffer.from([73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 0x10, 1, 2, 0, 8, 0, 0, 0, 26, 0, 0, 0, 0, 0, 0, 0]), Buffer.from('TestCam\0')]);
const xmp = Buffer.from('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:photoshop="http://ns.adobe.com/photoshop/1.0/" photoshop:City="Bogotá"/></rdf:RDF></x:xmpmeta>' + ' '.repeat(70000));
const block = (type, data) => { const head = Buffer.alloc(8); head.write(type); head.writeUInt32LE(data.length, 4); return Buffer.concat([head, data, Buffer.alloc(data.length & 1)]); };
const webp = (...blocks) => { const body = Buffer.concat([Buffer.from('WEBP'), block('VP8 ', Buffer.alloc(11)), ...blocks]); const head = Buffer.alloc(8); head.write('RIFF'); head.writeUInt32LE(body.length, 4); return new Blob([head, body]); };
test('LK-464 reads the EXIF and XMP blocks of WebP and HEIC files', async () => {
  assert.equal((await readImageMetadata(webp(block('EXIF', tiff)))).metadata.Model, 'TestCam');
  const both = await readImageMetadata(webp(block('XMP ', xmp), block('EXIF', Buffer.concat([Buffer.from('Exif\0\0'), tiff]))));
  assert.deepEqual([both.metadata.City, both.metadata.Model, both.note], ['Bogotá', 'TestCam', undefined]);
  const heic = new Blob([Buffer.from('\0\0\0\x1cftypheic\0\0\0\0mif1heicmiafinfeExif\0\0\0\0'), Buffer.from('\0\0\0\x06Exif\0\0'), tiff]);
  assert.equal((await readImageMetadata(heic)).metadata.Model, 'TestCam');
});
test('LK-464 finds the blocks of HEIC and AVIF files through their list of contents', async () => {
  const read = async bytes => { const { metadata, note } = await readImageMetadata(new Blob([bytes])); return [metadata?.Model, metadata?.latitude, metadata?.City, note]; };
  assert.deepEqual(await read(avifSample), ['TestCam', 51.5, 'Bogota', undefined]);
  assert.deepEqual(await read(heicSample), ['TestCam', 51.5, undefined, undefined]);
  // Neither a cut-off file nor a block that cannot be read may pass for a file without metadata.
  assert.match((await read(heicSample.subarray(0, heicSample.length - 20)))[3], /could not be read/);
  assert.match((await read(avifSample.subarray(0, 100)))[3], /cannot be read here/);
  const locked = Buffer.from(heicSample), at = locked.indexOf('Exif');
  locked[at - 1] = 1;
  assert.match((await read(locked))[3], /could not be read/);
  // With another item in the place of the EXIF block there is nothing to find, and large picture data is not searched.
  const none = Buffer.concat([heicSample, Buffer.alloc(20000000, 'E')]);
  none.write('hvc1', at);
  const begin = processorTime();
  assert.match((await read(none))[3], /No EXIF, GPS, XMP or IPTC data was found/);
  assert.ok(processorTime() - begin < 2000);
});
test('LK-464 says when nothing was found, when a block is damaged and when a format cannot be read', async () => {
  const none = await readImageMetadata(webp());
  assert.equal(none.metadata, null);
  assert.match(none.note, /No EXIF, GPS, XMP or IPTC data was found/);
  assert.match((await readImageMetadata(webp(block('EXIF', Buffer.alloc(30, 255))))).note, /could not be read/);
  assert.match((await readImageMetadata(new Blob([Buffer.from('GIF89a..............')]))).note, /cannot be read here/);
});

test('values stored by version 1.1.0 still fit the changed tools', () => {
  const upgrade = (id, values) => tools[id].upgrade(values);
  assert.deepEqual(upgrade('gamma-correction', { amount: 100 }), { gamma: 2 });
  assert.deepEqual(upgrade('gamma-correction', { amount: 0 }), { gamma: .5 });
  assert.deepEqual(upgrade('gamma-correction', { amount: 50 }), { gamma: 1 });
  assert.deepEqual(upgrade('gamma-correction', { gamma: 3 }), { gamma: 3 });
  const old = { layout: 'Vertical', columns: 3, cell: 360, gap: 10, background: '#ffffff' };
  // The new defaults are named, so that a preset always sets these fields.
  assert.deepEqual(upgrade('screenshot-stitch-vertical', old), { ...old, size: 0, gap: 0 });
  assert.deepEqual(upgrade('screenshot-stitch-vertical', { ...old, gap: 24 }), { ...old, size: 0, gap: 24 });
  assert.deepEqual(upgrade('screenshot-stitch-horizontal', { ...old, layout: 'Grid' }), { ...old, layout: 'Grid', size: 0 });
  assert.deepEqual(upgrade('sprite-sheet-generator', old), { ...old, cell: 0, gap: 0, fill: false });
  assert.deepEqual(upgrade('sprite-sheet-generator', { ...old, cell: 64, gap: 4, background: '#ff0000' }), { ...old, cell: 64, gap: 4, background: '#ff0000', fill: true });
  assert.deepEqual(upgrade('phone-mockup', { padding: 40, radius: 16, title: 'Preview' }), { padding: 40, radius: 0, title: '' });
  assert.deepEqual(upgrade('laptop-mockup', { padding: 40, radius: 30, title: 'Mine' }), { padding: 40, radius: 30, title: 'Mine' });
  // Steps of a recipe hold only what the user changed.
  for (const id of ['gamma-correction', 'screenshot-stitch-vertical', 'sprite-sheet-generator', 'phone-mockup']) assert.deepEqual(upgrade(id, {}), {});
  assert.deepEqual(upgrade('screenshot-stitch-vertical', { gap: 10 }), { gap: 10 });
  assert.deepEqual(upgrade('screenshot-stitch-vertical', { layout: 'Grid' }), { layout: 'Grid', size: 0, gap: 10 });
  assert.deepEqual(upgrade('sprite-sheet-generator', { background: '#ff0000' }), { background: '#ff0000', fill: true });
});
