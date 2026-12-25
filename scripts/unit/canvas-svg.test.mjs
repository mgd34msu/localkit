// Pixel, CSS and metadata functions of src/shared/canvas.js, src/shared/svg.js and src/image-metadata.js.
import assert from 'node:assert/strict';
import test from 'node:test';
import { removeImageMetadata } from '../../src/image-metadata.js';

const load = path => import(path).catch(() => ({}));
const { filterPixels, flattenPixels, formatOf, isOpaque, parseFilter } = await load('../../src/shared/canvas.js');
const { cleanCSS, declarations, specificity, styleRules } = await load('../../src/shared/svg.js');
const { rememberRemoved, withRemovedNotes } = await load('../../src/shared/removed-notes.js');

const bytesOf = async result => Buffer.from(await result.blob.arrayBuffer());
const segment = (marker, data) => Buffer.concat([Buffer.from([255, marker, data.length + 2 >> 8, data.length + 2 & 255]), Buffer.from(data)]);
const chunk = (type, data) => { const head = Buffer.alloc(4); head.writeUInt32BE(data.length); return Buffer.concat([head, Buffer.from(type), Buffer.from(data), Buffer.alloc(4)]); };
const riff = (type, data) => { const head = Buffer.alloc(8); head.write(type); head.writeUInt32LE(data.length, 4); return Buffer.concat([head, Buffer.from(data), Buffer.alloc(data.length & 1)]); };
const webp = (...chunks) => { const body = Buffer.concat([Buffer.from('WEBP'), ...chunks]); const head = Buffer.alloc(8); head.write('RIFF'); head.writeUInt32LE(body.length, 4); return Buffer.concat([head, body]); };
const exif = (orientation, big) => Buffer.from(big
  ? [77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]
  : [73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0, 0, 0, 0, 0]);
const SOI = Buffer.from([255, 216]), EOI = Buffer.from([255, 217]);
const picture = Buffer.concat([segment(0xdb, Buffer.alloc(65)), segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 17, 0]), segment(0xda, [1, 1, 0, 0, 63, 0]), Buffer.from([1, 2, 255, 0, 3])]);
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const clean = async (bytes, type) => removeImageMetadata(new Blob([bytes], { type }));

test('LK-005 PNG, JPEG and WebP keep only the blocks that are needed to draw them', async () => {
  const png = Buffer.concat([signature, chunk('IHDR', Buffer.alloc(13)), chunk('caBX', 'SECRET'), chunk('prVW', 'SECRET'), chunk('pHYs', Buffer.alloc(9)), chunk('IDAT', 'data'), chunk('zxIf', 'SECRET'), chunk('IEND', '')]);
  const cleaned = await clean(png, 'image/png');
  assert.equal(cleaned.removed, 3);
  assert.deepEqual(await bytesOf(cleaned), Buffer.concat([signature, chunk('IHDR', Buffer.alloc(13)), chunk('pHYs', Buffer.alloc(9)), chunk('IDAT', 'data'), chunk('IEND', '')]));

  const profile = segment(0xe2, 'ICC_PROFILE\0\x01\x01data');
  const jpeg = Buffer.concat([SOI, segment(0xe0, 'JFXX\0SECRET'), segment(0xeb, 'SECRET'), segment(0xe2, 'MPF\0SECRET'), profile, segment(0xfe, 'SECRET'), picture, EOI, Buffer.from('SECRET')]);
  assert.deepEqual(await bytesOf(await clean(jpeg, 'image/jpeg')), Buffer.concat([SOI, profile, picture, EOI]));

  const result = await bytesOf(await clean(webp(riff('VP8X', [0x0c, 0, 0, 0, 0, 0, 0, 0, 0, 0]), riff('VP8L', 'pixels'), riff('EXIF', 'SECRET'), riff('C2PA', 'SECRET')), 'image/webp'));
  assert.deepEqual(result, webp(riff('VP8X', Buffer.alloc(10)), riff('VP8L', 'pixels')));
});

test('LK-038 the rotation stays, in a block that holds nothing else', async () => {
  for (const big of [false, true]) for (const orientation of [1, 3, 6, 8]) {
    const source = Buffer.concat([SOI, segment(0xe1, Buffer.concat([Buffer.from('Exif\0\0'), exif(orientation, big), Buffer.from('SECRET')])), picture, EOI]);
    const bytes = await bytesOf(await clean(source, 'image/jpeg'));
    assert.ok(!bytes.includes('SECRET'));
    assert.equal(bytes.includes('Exif'), orientation !== 1);
    if (orientation !== 1) {
      const again = await clean(bytes, 'image/jpeg');
      assert.equal(again.removed, 0);
      assert.deepEqual(await bytesOf(again), bytes);
    }
  }
});

test('LK-726 a JPEG without an end marker is cleaned and gets one', async () => {
  const result = await clean(Buffer.concat([SOI, segment(0xfe, 'SECRET'), picture]), 'image/jpeg');
  assert.deepEqual(await bytesOf(result), Buffer.concat([SOI, picture, EOI]));
  assert.equal(result.repaired, true);
  await assert.rejects(clean(Buffer.concat([SOI, segment(0xfe, 'SECRET')]), 'image/jpeg'));
});

test('LK-115 filters give the values that the CSS filter specification defines', () => {
  assert.deepEqual(parseFilter('brightness(150%) hue-rotate(90deg) blur(2px)').map(step => step.name), ['brightness', 'hue-rotate', 'blur']);
  const run = (filter, ...pixel) => [...filterPixels(Uint8ClampedArray.from(pixel), 1, 1, filter)];
  assert.deepEqual(run('brightness(150%)', 100, 200, 10, 255), [150, 255, 15, 255]);
  assert.deepEqual(run('invert(100%)', 100, 200, 10, 128), [155, 55, 245, 128]);
  assert.deepEqual(run('grayscale(100%)', 255, 0, 0, 255), [54, 54, 54, 255]);
  assert.deepEqual(run('contrast(0%)', 9, 99, 250, 255).map(value => Math.round(value / 2) * 2), [128, 128, 128, 256]);
});

test('LK-590 transparent pixels take the color of the background', () => {
  const data = Uint8ClampedArray.from([0, 0, 0, 0, 0, 0, 0, 255, 0, 0, 0, 0]);
  assert.equal(isOpaque(data), false);
  assert.deepEqual([...flattenPixels(data)], [255, 255, 255, 255, 0, 0, 0, 255, 255, 255, 255, 255]);
  assert.deepEqual([...flattenPixels(Uint8ClampedArray.from([255, 255, 255, 255, 0, 0, 0, 0]))], [255, 255, 255, 255, 0, 0, 0, 255]);
  assert.equal(isOpaque(data), true);
});

test('LK-725 the format of a picture is read from its first bytes', () => {
  assert.equal(formatOf(signature), 'PNG');
  assert.equal(formatOf(webp(riff('VP8L', 'pixels'))), 'WebP');
  assert.equal(formatOf(Buffer.concat([SOI, picture])), 'JPEG');
});

test('LK-114 CSS loses links that leave the file and keeps the rest', () => {
  assert.equal(cleanCSS('.a{fill:url(#g)} .b{fill:url( "http://x.test/a)b" )}').css, '.a{fill:url(#g)} .b{fill:none}');
  assert.equal(cleanCSS('.b::after{content:"url(http://x)"}').removed, 0);
  assert.doesNotMatch(cleanCSS('@im\\port "http://x.test";.a{fill:u\\72l(http://x.test)}').css, /x\.test/);
  assert.doesNotMatch(cleanCSS('.a{background:url(http://x.test/unclosed').css, /x\.test/);
  for (const css of ['image-set("https://x.test/a(b.png" 1x)', '-webkit-image-set(url("https://x.test/)(") 1x)', 'url("https://x.test/a)b")', 'src("https://x.test/)")', 'image-set("https://x.test/a(']) assert.deepEqual(cleanCSS('a:' + css), { css: 'a:none', removed: 1 });
  assert.equal(cleanCSS('@import url("https://x.test/a;b)c") screen;.a{}').css, '.a{}');
  assert.deepEqual(declarations('mask:url("a)(;b:c");fill:red'), [['mask', 'url("a)(;b:c")', false], ['fill', 'red', false]]);
  assert.deepEqual(styleRules('@namespace a url(x;y);linearGradient stop,c[d="{,"]{e:f}<!-- g{h:"}"'), [['@namespace a url(x;y)', ';'], ['linearGradient stop,c[d="{,"]', '{e:f}'], ['g', '{h:"}"']]);
  assert.deepEqual(declarations('fill:url(data:a;b);stroke:red !important'), [['fill', 'url(data:a;b)', false], ['stroke', 'red', true]]);
  for (const [selector, weight] of [['*', 0], ['rect', 1], ['g > .a', 101], ['#a .b[c]', 10200], [':not(#a,.b)', 10000], [':where(#a) b', 1], ['.a:nth-child(2n + 1)', 200], ['[a="]#x .y"] b', 101]]) assert.equal(specificity(selector), weight, selector);
});

test('LK-114 the note about left-out parts is added to any kind of result', async () => {
  const one = new File(['1'], 'one.svg'), two = new File(['2'], 'two.svg');
  const picker = [{ id: 'files', type: 'files' }];
  const tools = withRemovedNotes({
    text: { fields: picker, run: ({ files }) => { rememberRemoved(files[0], ['scripts']); return 'done'; } },
    noted: { fields: picker, run: async ({ files }) => { rememberRemoved(files[1], ['scripts']); return { note: 'Scaled.', stats: {} }; } },
    untouched: { fields: picker, run: () => 'same' },
    typed: { fields: [], run: () => 7 },
  });
  assert.deepEqual(await tools.text.run({ files: [one] }), { text: 'done', note: 'Left out of this SVG: scripts.' });
  assert.deepEqual(await tools.noted.run({ files: [one, two] }), { note: 'Scaled. Left out of two.svg: scripts.', stats: {} });
  assert.equal(await tools.untouched.run({ files: [one] }), 'same', 'an earlier run with the same file has no effect');
  assert.equal(tools.typed.run({}), 7);
});
