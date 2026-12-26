import assert from 'node:assert/strict';
import { test } from 'node:test';
import utif from 'utif';
import { COPY_FAILED, NEEDS_SECURE, SOUNDS, VIDEOS, createHistory, esc, fileLinks, fileOpener, matchesKeys, sameState, undoKeys, whyUnavailable } from '../../src/shared/studio.js';
import { PICTURES, beginsWithPreview, contentFormat, drawingSize, formatOfBytes, isPicture, pictureFormat, tiffPixels } from '../../src/shared/pictures.js';

test('LK-091 LK-292: esc keeps names and typed text as text in markup and in quoted attributes', () => {
  assert.equal(esc('a&amp;b'), 'a&amp;amp;b');
  assert.equal(esc('https://x/?a=1&copy=2'), 'https://x/?a=1&amp;copy=2');
  assert.equal(esc(`<b title="x" class='y'>`), '&lt;b title=&quot;x&quot; class=&#39;y&#39;&gt;');
  assert.equal(esc(0), '0');
  assert.equal(esc(null) + esc(undefined), '');
});

const press = (key, options = {}) => ({ key, code: '', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...options });

test('LK-096: a key press matches only the shortcut it stands for', () => {
  assert.ok(matchesKeys(press('v'), 'V'));
  assert.ok(matchesKeys(press('V', { shiftKey: true }), 'V'));
  assert.ok(!matchesKeys(press('v', { ctrlKey: true }), 'V'), 'Ctrl+V pastes');
  assert.ok(!matchesKeys(press('v', { altKey: true }), 'V'));
  assert.ok(matchesKeys(press('z', { ctrlKey: true }), 'Ctrl+Z'));
  assert.ok(matchesKeys(press('z', { metaKey: true }), 'Ctrl+Z'), 'Cmd on a Mac');
  assert.ok(!matchesKeys(press('Z', { ctrlKey: true, shiftKey: true }), 'Ctrl+Z'));
  assert.ok(matchesKeys(press('Z', { ctrlKey: true, shiftKey: true }), 'Ctrl+Shift+Z'));
  assert.ok(matchesKeys(press(' '), 'Space'));
  assert.ok(matchesKeys(press('ArrowLeft'), 'Left'));
  assert.ok(matchesKeys(press('Backspace'), 'Backspace'));
  assert.ok(matchesKeys(press('м', { code: 'KeyV' }), 'V'), 'a Russian layout');
  assert.ok(!matchesKeys(press('w', { code: 'KeyZ' }), 'Z'), 'a French layout has W on that key');
  const altGr = { ctrlKey: true, altKey: true, getModifierState: name => name === 'AltGraph' };
  assert.ok(matchesKeys(press('[', altGr), '['), 'typed with AltGr on a German layout');
  assert.ok(!matchesKeys(press('z', altGr), 'Ctrl+Z'));
});

test('LK-489: a missing feature names the reason', () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'isSecureContext');
  try {
    Object.defineProperty(globalThis, 'isSecureContext', { value: false, configurable: true });
    assert.equal(whyUnavailable('Denied.'), NEEDS_SECURE);
    assert.equal(NEEDS_SECURE, 'This needs localhost or HTTPS.');
    Object.defineProperty(globalThis, 'isSecureContext', { value: true, configurable: true });
    assert.equal(whyUnavailable('Denied.'), 'Denied.');
  } finally {
    if (before) Object.defineProperty(globalThis, 'isSecureContext', before); else delete globalThis.isSecureContext;
  }
  assert.match(COPY_FAILED, /^Could not copy\./);
});

test('LK-724: picture formats have the names people know, by file name or by type', () => {
  assert.equal(pictureFormat({ name: 'plan.SVG', type: '' }), 'SVG');
  assert.equal(pictureFormat({ name: 'scan.tif', type: '' }), 'TIFF');
  assert.equal(pictureFormat({ name: 'photo', type: 'image/jpeg' }), 'JPEG');
  assert.equal(pictureFormat({ name: 'icon', type: 'image/x-icon' }), 'ICO');
  assert.equal(pictureFormat({ name: 'drawing', type: 'image/svg+xml' }), 'SVG');
  assert.equal(pictureFormat({ name: 'layers.psd', type: '' }), 'PSD');
  assert.ok(isPicture({ name: 'a.tiff', type: '' }) && isPicture({ name: 'a', type: 'image/png' }) && !isPicture({ name: 'a.txt', type: 'text/plain' }));
  assert.ok(!/image\/\*|psd|raw/i.test(PICTURES), 'the picker offers only what opens');
  for (const [name, format] of [['a.jpe', 'JPEG'], ['a.PJPEG', 'JPEG'], ['a.apng', 'PNG'], ['a.dib', 'BMP'], ['a.cur', 'ICO'], ['IMG_1.HIF', 'HEIC'], ['a.avifs', 'AVIF'], ['a.jxl', 'JXL']]) {
    assert.equal(pictureFormat({ name, type: '' }), format);
    assert.ok(isPicture({ name, type: '' }), name);
  }
  assert.equal(pictureFormat({ name: 'pointer', type: 'image/x-win-bitmap' }), 'ICO');
});

test('LK-724: the file pickers offer every ending of the formats that open', () => {
  const offers = (accept, endings) => assert.deepEqual(endings.filter(ending => !accept.split(',').includes('.' + ending)), []);
  offers(SOUNDS, ['mp3', 'mpga', 'mpa', 'wav', 'wave', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'm4b', 'm4r', 'aac', 'adts', 'weba', 'mka', '3gp', '3ga', '3g2']);
  offers(VIDEOS, ['mp4', 'mp4v', 'mpg4', 'm4v', 'f4v', 'webm', 'ogv', 'mov', 'qt', 'mkv', 'mk3d', '3gp', '3g2']);
  offers(PICTURES, ['png', 'apng', 'jpg', 'jpeg', 'jpe', 'jif', 'jfi', 'jfif', 'pjpeg', 'pjp', 'webp', 'avif', 'avifs', 'gif', 'bmp', 'dib', 'svg', 'tif', 'tiff', 'heic', 'heif', 'heics', 'heifs', 'hif', 'jxl', 'ico', 'cur']);
  // These do not open, so the pickers must not offer them.
  for (const ending of ['wma', 'aiff', 'amr', 'ac3', 'avi', 'wmv', 'mpg', 'flv', 'jp2', 'svgz', 'dng', 'nef', 'psd']) assert.ok(![SOUNDS, VIDEOS, PICTURES].join().split(',').includes('.' + ending), ending);
});

test('LK-724: when several files are opened one after the other, only the last one counts', async () => {
  const said = [];
  const ends = {};
  let closed = 0;
  const open = fileOpener(file => new Promise((resolve, reject) => { ends[file.name] = { done: () => resolve({ name: file.name, close: () => closed++ }), fail: () => reject(new Error(file.name + ' is broken')) }; }), text => said.push(text));
  const first = open({ name: 'a' }), second = open({ name: 'b' }), third = open({ name: 'c' });
  assert.deepEqual(said, ['Opening a…', 'Opening b…', 'Opening c…'], 'said at once');
  ends.c.done();
  assert.equal((await third).name, 'c');
  ends.a.done(); ends.b.fail();
  assert.deepEqual([await first, await second], [null, null]);
  assert.equal(closed, 1, 'the picture that came late is freed');
  const broken = open({ name: 'd' });
  ends.d.fail();
  assert.equal(await broken, null);
  assert.deepEqual(said.slice(3), ['Opening d…', 'd is broken'], 'the late error of b is not shown');
  const late = open({ name: 'e' });
  open.close();
  ends.e.done();
  assert.equal(await late, null, 'the page was left');
  assert.equal(await open({ name: 'f' }), null);
  assert.equal(said.at(-1), 'Opening e…');
});

test('LK-724: the content of a file tells its format, whatever its name says', async () => {
  const bytes = (...parts) => Uint8Array.from(parts.flatMap(part => typeof part === 'string' ? [...part].map(char => char.charCodeAt(0)) : part));
  const box = brands => bytes([0, 0, 0, 8 + brands.length], 'ftyp', brands, 'mdatavif');
  assert.equal(formatOfBytes(bytes([0x89], 'PNG\r\n', [26], '\n')), 'PNG');
  assert.equal(formatOfBytes(bytes([0xff, 0xd8, 0xff, 0xe1])), 'JPEG');
  assert.equal(formatOfBytes(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 ')), 'WebP');
  assert.equal(formatOfBytes(bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt ')), '');
  assert.equal(formatOfBytes(bytes('II', [42, 0])), 'TIFF');
  assert.equal(formatOfBytes(bytes('MM', [0, 42])), 'TIFF');
  assert.equal(formatOfBytes(box('heic\0\0\0\0mif1heic')), 'HEIC');
  assert.equal(formatOfBytes(box('mif1\0\0\0\0mif1avif')), 'AVIF');
  assert.equal(formatOfBytes(box('isom\0\0\0\0isommp42')), '', 'a video');
  assert.equal(formatOfBytes(bytes('<?xml version="1.0"?>\n<!-- a -->\n<svg xmlns="http://www.w3.org/2000/svg">')), 'SVG');
  assert.equal(formatOfBytes(bytes([0xef, 0xbb, 0xbf], '  <svg>')), 'SVG');
  assert.equal(formatOfBytes(bytes('<html><body>an svg</body></html>')), '');
  assert.equal(formatOfBytes(bytes([])), '');
  assert.equal(await contentFormat(new File([bytes('GIF89a')], 'photo.png', { type: 'image/png' })), 'GIF');
});

// An uncompressed TIFF: `pixels` holds the numbers of all samples, `tags` the entries that describe them.
function tiffFile({ width, height, pixels, big = false, bits = [8, 8, 8], ...tags }) {
  const wide = bits[0] === 16 ? 2 : 1;
  const entries = Object.entries({ 256: [width], 257: [height], 258: bits, 259: [1], 262: [2], 273: [8], 277: [bits.length], 278: [height], 279: [pixels.length * wide], ...tags });
  const start = 8 + pixels.length * wide + (pixels.length * wide) % 2;
  const view = new DataView(new ArrayBuffer(start + 6 + entries.length * 12 + entries.reduce((sum, [, values]) => sum + (values.length > 2 ? values.length * 2 : 0), 0)));
  const put = (at, value) => view.setUint16(at, value, !big);
  view.setUint16(0, big ? 0x4d4d : 0x4949);
  put(2, 42);
  view.setUint32(4, start, !big);
  pixels.forEach((value, i) => wide === 2 ? put(8 + i * 2, value) : view.setUint8(8 + i, value));
  put(start, entries.length);
  let extra = start + 6 + entries.length * 12;
  entries.forEach(([tag, values], i) => {
    const at = start + 2 + i * 12;
    put(at, Number(tag)); put(at + 2, 3); view.setUint32(at + 4, values.length, !big);
    if (values.length > 2) { view.setUint32(at + 8, extra, !big); values.forEach((value, k) => put(extra + k * 2, value)); extra += values.length * 2; }
    else values.forEach((value, k) => put(at + 8 + k * 2, value));
  });
  return view.buffer;
}
const tiffOf = options => tiffPixels(utif, tiffFile(options));

test('LK-724: TIFF colours in 8 and 16 bits, CMYK, gray, palette, opacity and orientation', () => {
  const inks = [0, 0, 0, 0, 65535, 0, 0, 0, 0, 65535, 65535, 0, 0, 0, 0, 65535, 13107, 26214, 39321, 13107];
  const colours = [255, 255, 255, 255, 0, 255, 255, 255, 255, 0, 0, 255, 0, 0, 0, 255, 163, 122, 82, 255];
  for (const big of [false, true]) assert.deepEqual([...tiffOf({ width: 5, height: 1, pixels: inks, bits: [16, 16, 16, 16], big, 262: [5] }).data], colours, 'CMYK, 16 bits');
  assert.deepEqual([...tiffOf({ width: 5, height: 1, pixels: inks.map(value => value / 257), bits: [8, 8, 8, 8], 262: [5] }).data], colours, 'CMYK, 8 bits');
  assert.deepEqual([...tiffOf({ width: 1, height: 1, pixels: [65535, 25700, 0], bits: [16, 16, 16], big: true }).data], [255, 100, 0, 255]);
  assert.deepEqual([...tiffOf({ width: 2, height: 1, pixels: [0, 65535], bits: [16], 262: [0] }).data], [255, 255, 255, 255, 0, 0, 0, 255], 'white is 0');
  assert.deepEqual([...tiffOf({ width: 2, height: 1, pixels: [200, 128, 7, 0], bits: [8, 8], 262: [1], 338: [2] }).data], [200, 200, 200, 128, 7, 7, 7, 0], 'gray with opacity');
  assert.deepEqual([...tiffOf({ width: 1, height: 1, pixels: [100, 50, 0, 128], bits: [8, 8, 8, 8], 338: [1] }).data], [199, 100, 0, 128], 'colours multiplied by the opacity');
  const palette = Array(48).fill(0);
  palette[3] = 65535; palette[16 + 12] = 32896;
  assert.deepEqual([...tiffOf({ width: 3, height: 1, pixels: [0x3c, 0x30], bits: [4], 262: [3], 320: palette }).data], [255, 0, 0, 255, 0, 128, 0, 255, 255, 0, 0, 255], 'palette with 4 bits');
  const turned = tiffOf({ width: 2, height: 1, pixels: [10, 10, 10, 20, 20, 20], 274: [6] });
  assert.deepEqual([turned.width, turned.height, turned.data[0], turned.data[4]], [1, 2, 10, 20]);
});

test('LK-724: kinds of TIFF that would open with wrong colours are refused', () => {
  const plain = { width: 1, height: 1, pixels: [1, 2, 3] };
  assert.equal(tiffOf(plain).data[0], 1);
  for (const tags of [{ 262: [8] }, { 262: [6] }, { 259: [50000] }, { 259: [7], 284: [2] }, { 339: [3, 3, 3] }, { 317: [3] }, { 262: [32803] }, { 262: [3] }]) {
    assert.throws(() => tiffOf({ ...plain, ...tags }), /This kind of TIFF file cannot be opened here/, JSON.stringify(tags));
  }
  for (const start of [[0x49, 0x49, 43, 0, 8, 0, 0, 0], [0x4d, 0x4d, 0, 43, 0, 8, 0, 0]]) {
    const bigTiff = Uint8Array.from([...start, 16, ...Array(64).fill(0)]);
    assert.equal(formatOfBytes(bigTiff), 'TIFF');
    assert.throws(() => tiffPixels(utif, bigTiff.buffer), /This kind of TIFF file cannot be opened here/, 'BigTIFF');
  }
});

test('LK-724: a small preview in a TIFF file is not taken for the picture', () => {
  const file = tiffFile({ width: 1, height: 1, pixels: [1, 2, 3] });
  const pages = change => ({ ...utif, decode: buffer => change(utif.decode(buffer)[0]) });
  const preview = { t254: [1], t256: [99] };
  const both = tiffPixels(pages(page => [{ ...page, ...preview }, page]), file);
  assert.deepEqual([both.width, ...both.data], [1, 1, 2, 3, 255], 'the full page is shown');
  assert.equal(tiffPixels(pages(page => [{ ...page, t254: [1] }]), file).width, 1, 'the only page is shown');
  assert.throws(() => tiffPixels(pages(page => [{ ...page, ...preview, t330: [8] }]), file), /This kind of TIFF file cannot be opened here/, 'the picture is in a part that cannot be read');
  // Safari on a Mac opens the first picture of a file, so it is not asked when that is only a preview.
  for (const big of [false, true]) {
    const begins = tags => beginsWithPreview(tiffFile({ width: 1, height: 1, pixels: [1, 2, 3], big, ...tags }));
    assert.deepEqual([begins({}), begins({ 254: [1] }), begins({ 330: [8] }), begins({ 254: [4], 330: [8] }), begins({ 254: [1], 330: [8] })], [false, false, false, false, true]);
    const two = tiffFile({ width: 1, height: 1, pixels: [1, 2, 3], big, 254: [1] });
    new DataView(two).setUint32(two.byteLength - 10, 8, !big); // behind the list, before the three depths
    assert.equal(beginsWithPreview(two), true, 'another page follows');
    assert.equal(beginsWithPreview(two.slice(0, 40)), false, 'cut off');
  }
  const bigTiff = new DataView(new ArrayBuffer(72));
  [0x4949, 0x2b00, 0x0800].forEach((value, i) => bigTiff.setUint16(i * 2, value));
  for (const [at, value] of [[8, 16], [16, 2], [28, 1], [36, 1], [48, 1], [56, 64]]) bigTiff.setUint32(at, value, true);
  for (const [at, tag] of [[24, 254], [44, 330]]) { bigTiff.setUint16(at, tag, true); bigTiff.setUint16(at + 2, 4, true); }
  assert.equal(beginsWithPreview(bigTiff.buffer), true, 'BigTIFF');
});

test('LK-724: the size of a drawing comes from its width, height and viewBox', () => {
  const size = (width, height, viewBox) => { const s = drawingSize({ width, height, viewBox }); return [s.width, s.height].map(n => Math.round(n * 100) / 100); };
  assert.deepEqual(size('120', '50', null), [120, 50]);
  assert.deepEqual(size('1in', '25.4mm', null), [96, 96]);
  assert.deepEqual(size(null, null, '0 0 40 20'), [40, 20]);
  assert.deepEqual(size(null, null, '-5,-5,40,20'), [40, 20]);
  assert.deepEqual(size('100%', '100%', '0 0 40 20'), [40, 20]);
  assert.deepEqual(size('200', null, '0 0 40 20'), [200, 100]);
  assert.deepEqual(size(null, '10', '0 0 40 20'), [20, 10]);
  assert.deepEqual(size(null, null, null), [300, 150]);
});

test('LK-778: links are freed when a page is left, also those made by work that ends later', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const live = new Set();
  let count = 0;
  t.mock.method(URL, 'createObjectURL', () => { const url = 'blob:' + ++count; live.add(url); return url; });
  t.mock.method(URL, 'revokeObjectURL', url => live.delete(url));
  const links = fileLinks();
  links.url('a'); links.url('b'); links.url('c', 'zip');
  assert.deepEqual([...live], ['blob:2', 'blob:3'], 'a new file takes the place of the last one');
  links.clear();
  assert.equal(live.size, 0);
  assert.equal(links.url('d'), 'blob:4');
  links.url('e');
  assert.equal(live.size, 2, 'a download that starts now still works');
  t.mock.timers.tick(60000);
  assert.equal(live.size, 0);
});

test('LK-096: undo and redo work in dialogs, and in text fields only where a Studio asks for it', () => {
  const rows = undoKeys(() => 'undo', () => 'redo');
  assert.deepEqual(rows.map(row => [row.label, row.over, row.run()]), [['Undo', true, 'undo'], ['Redo', true, 'redo']]);
  assert.ok(rows.every(row => !row.typing));
  assert.deepEqual(undoKeys(() => {}, () => {}, { inFields: true }).map(row => row.typing), ['undo', 'redo']);
});

test('sameState compares plain data by value and pictures by identity', () => {
  assert.ok(sameState({ a: [1, { b: NaN }], m: new Map([['x', 1]]), s: new Set([1]) }, { a: [1, { b: NaN }], m: new Map([['x', 1]]), s: new Set([1]) }));
  assert.ok(!sameState({ a: 1 }, { a: 1, b: undefined }));
  assert.ok(!sameState({ a: undefined }, { b: 1 }));
  assert.ok(!sameState([], {}));
  assert.ok(sameState(new Uint8Array([1, 2]), new Uint8Array([1, 2])));
  assert.ok(!sameState(new Uint8Array([1, 2]), new Uint8Array([1, 3])));
  assert.ok(sameState(new Date(5), new Date(5)) && !sameState(new Date(5), new Date(6)));
  const canvas = () => ({ width: 2, height: 2, getContext() {} });
  const one = canvas();
  assert.ok(sameState({ layer: one }, { layer: one }));
  assert.ok(!sameState({ layer: one }, { layer: canvas() }));
  assert.ok(!sameState(new Blob(['a']), new Blob(['a'])));
});

// A small document with an undo history, used the way a Studio does.
function studio(options = {}) {
  const it = { doc: { text: '', opacity: 1, layers: [] }, changes: 0 };
  it.history = createHistory({
    capture: () => structuredClone(it.doc),
    restore: state => { it.doc = structuredClone(state); },
    onChange: () => { it.changes++; },
    ...options,
  });
  it.history.reset();
  it.set = (values, label = 'Edit', merge) => { Object.assign(it.doc, values); return it.history.commit(label, { merge }); };
  return it;
}

test('undo history: returns to the state before and after each finished action', () => {
  const it = studio();
  assert.deepEqual([it.history.canUndo, it.history.canRedo], [false, false]);
  it.set({ text: 'a' }, 'Type a');
  it.set({ text: 'ab' }, 'Type b');
  assert.deepEqual(it.history.steps, ['Open', 'Type a', 'Type b']);
  assert.ok(it.history.undo());
  assert.equal(it.doc.text, 'a');
  assert.deepEqual([it.history.canUndo, it.history.canRedo], [true, true]);
  it.history.undo();
  assert.equal(it.doc.text, '');
  assert.equal(it.history.undo(), false);
  it.history.redo();
  it.history.redo();
  assert.equal(it.doc.text, 'ab');
  assert.equal(it.history.redo(), false);
  it.history.goTo(0);
  assert.equal(it.doc.text, '');
  it.set({ text: 'new' }, 'Type new');
  assert.deepEqual(it.history.steps, ['Open', 'Type new'], 'a new action replaces what could be redone');
  assert.equal(it.history.canRedo, false);
});

test('undo history: skips actions that changed nothing', () => {
  const it = studio();
  const before = it.changes;
  assert.equal(it.set({ text: '' }), false);
  assert.deepEqual([it.history.canUndo, it.changes], [false, before]);
  it.set({ text: 'a' });
  it.history.undo();
  assert.equal(it.set({ text: '' }), false);
  assert.equal(it.history.canRedo, true, 'a click that changed nothing keeps redo');
});

test('undo history: one drag of a slider is one step', () => {
  const it = studio();
  for (const opacity of [0.9, 0.7, 0.5]) it.set({ opacity }, 'Opacity', 'opacity:1');
  assert.deepEqual(it.history.steps, ['Open', 'Opacity']);
  it.history.seal();
  it.set({ opacity: 0.2 }, 'Opacity', 'opacity:1');
  assert.equal(it.history.steps.length, 3, 'the next drag is a new step');
  it.set({ opacity: 0.1 }, 'Opacity', 'opacity:2');
  assert.equal(it.history.steps.length, 4, 'another control is a new step');
  it.history.undo(); it.history.undo();
  assert.equal(it.doc.opacity, 0.5);
  it.history.undo();
  assert.equal(it.doc.opacity, 1);
  it.set({ opacity: 0.4 }, 'Opacity', 'opacity:3');
  assert.equal(it.set({ opacity: 1 }, 'Opacity', 'opacity:3'), true);
  assert.equal(it.history.canUndo, false, 'back where it began');
});

test('undo history: limits itself by number and by memory', () => {
  const byNumber = studio({ limit: 3 });
  for (const text of ['a', 'b', 'c', 'd', 'e']) byNumber.set({ text });
  assert.equal(byNumber.history.steps.length, 4);
  while (byNumber.history.undo());
  assert.equal(byNumber.doc.text, 'b');

  const picture = () => new Uint8ClampedArray(1000);
  const shared = picture();
  const it = { doc: { picture: shared, x: 0 } };
  const history = createHistory({ capture: () => ({ ...it.doc }), restore: state => { it.doc = { ...state }; }, maxBytes: 3500 });
  history.reset();
  for (let x = 1; x <= 20; x++) { it.doc.x = x; history.commit('Move'); }
  assert.equal(history.steps.length, 21, 'a picture that did not change counts once');
  for (let i = 0; i < 10; i++) { it.doc.picture = picture().fill(i + 1); history.commit('Paint'); }
  assert.ok(history.bytes <= 3500, String(history.bytes));
  assert.ok(history.steps.length >= 3 && history.steps.length <= 5, String(history.steps.length));
  const huge = createHistory({ capture: () => ({ ...it.doc }), restore: state => { it.doc = { ...state }; }, maxBytes: 10 });
  huge.reset();
  it.doc.picture = picture().fill(99); huge.commit('Paint');
  assert.equal(huge.canUndo, true, 'the last action can always be undone');
});

test('undo history: the last of several quick undo steps wins when restoring is slow', async () => {
  const it = { doc: { n: 0 } };
  const history = createHistory({
    capture: () => ({ ...it.doc }),
    restore: async state => { await new Promise(resolve => setTimeout(resolve, 5)); it.doc = { ...state }; },
  });
  history.reset();
  for (const n of [1, 2, 3]) { it.doc.n = n; history.commit('Set ' + n); }
  const first = history.undo();
  history.undo();
  assert.equal(history.commit('During'), false, 'a half-restored state is not stored');
  await history.undo();
  await first;
  assert.equal(it.doc.n, 0);
  assert.deepEqual([history.canUndo, history.canRedo, history.index], [false, true, 0]);
});
