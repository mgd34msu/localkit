// Image tools. ImageMagick or a formula written here makes the expected picture from the same sample. The formulas are
// the ones of the W3C Filter Effects specification, ITU-R BT.601 for brightness, and the usual 3 × 3 kernels.
import assert from 'node:assert/strict';
import { areas, json, near, sameBytes, sameWords } from '../compare.mjs';
import { BarcodeFormat, decodeCode } from '../downloads.mjs';
import { imageDimensions, pixelData, pixelOf, readEntries, samePixels } from '../images.mjs';
import { roundedColors } from '../other-browsers.mjs';

const photo = 'photo.png';
const luma = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
const clamp = (value) => Math.max(0, Math.min(255, value));
const mean = (a, b) => a.reduce((sum, value, i) => sum + Math.abs(value - b[i]), 0) / a.length;

// ImageMagick makes the expected picture.
const drawn = (args, tolerance = 0, input = {}, file = 0) => ({
  input: { files: photo, ...input },
  async check({ files }, { run, sample, values }) {
    const source = await sample([values.files].flat()[0]);
    const wanted = run('magick', ['-', ...args, 'png:-'], source);
    assert.deepEqual(imageDimensions(files[file].bytes)[0], imageDimensions(wanted)[0], 'Size');
    samePixels(files[file].bytes, wanted, tolerance);
  },
});
// A formula for each pixel. `colour(x, y)` gives any pixel of the sample, the edge repeats.
const formula = (change, input = {}, tolerance = 1.01) => ({
  input: { files: photo, ...input },
  async check({ files }, { sample }) {
    const source = await sample(photo);
    const [[width, height]] = imageDimensions(source);
    const [before, after] = [source, files[0].bytes].map(pixelData);
    const colour = (x, y) => pixelOf(before, width, Math.max(0, Math.min(width - 1, x)), Math.max(0, Math.min(height - 1, y))).slice(0, 3);
    for (let y = 0; y < height; y += 3)
      for (let x = 0; x < width; x += 5) {
        const shown = pixelOf(after, width, x, y);
        const wanted = [...change(colour(x, y), x, y, colour).map(clamp), 255];
        assert.ok(shown.every((value, i) => Math.abs(value - wanted[i]) <= tolerance), `Pixel ${x}, ${y} is ${shown}, not ${wanted.map((value) => Math.round(value))}`);
      }
  },
});
const matrix = (...rows) => (rgb) => rows.map((row) => row.reduce((sum, factor, i) => sum + factor * rgb[i], 0));
const grey = formula((rgb) => Array(3).fill(luma(rgb)));
const invert = formula((rgb) => rgb.map((value) => 255 - value));
// Machado, Oliveira and Fernandes 2009, severity 1.0, which counts in linear light
const linear = (value) => (value <= 10.31475 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
const encoded = (value) => 255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);
const machado = matrix([0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]);
export const seenWithProtanopia = (rgb) => machado(rgb.map(linear)).map(encoded);
const protanopia = formula(seenWithProtanopia);
const edge = (value, i, x, y, colour) => value * 4 - colour(x - 1, y)[i] - colour(x + 1, y)[i] - colour(x, y - 1)[i] - colour(x, y + 1)[i];
const between = (from, to) => (rgb) => from.map((value, i) => value + ((to[i] - value) * luma(rgb)) / 255);

const viewer = {
  input: { files: photo },
  stats: { Width: '384', Height: '256', 'Aspect ratio': '1.500', Type: 'image/png' },
  async check({ stats, pictures, tree }, { sample }) {
    const source = await sample(photo);
    assert.equal(stats.Bytes, String(source.length));
    if (tree !== undefined) assert.match(tree, /ImageWidth 384\s*ImageHeight 256\s*BitDepth 8/);
    samePixels(pictures[0].bytes, source, 1);
  },
};
const batch = (args, tolerance = 0, input = {}) => ({
  input: { files: [photo, 'sunset.png'], ...input },
  stats: { Images: '2' },
  async check({ files }, { run, sample }) {
    const pictures = [...(await readEntries(files[0].bytes)).entries()];
    for (const [i, source] of [photo, 'sunset.png'].entries()) {
      const [name, bytes] = pictures[i];
      assert.ok(name.startsWith(source.slice(0, -4)), `${name} instead of ${source}`);
      samePixels(bytes, run('magick', ['-', ...args, 'png:-'], await sample(source)), tolerance, name);
    }
  },
});
// The picture appears unchanged inside a larger one, in the middle between left and right. Around the frame there are 32
// pixels of the backdrop. `frame` is what the frame adds to the picture at least and at most: [columns, rows].
const framed = (least, most) => ({
  input: { files: photo },
  async check({ files, stats }, { run, sample }) {
    const shown = files[0].bytes;
    const [size] = imageDimensions(shown);
    assert.equal(stats.Dimensions, size.join(' × '));
    const pixels = pixelData(shown);
    const isBackdrop = (x, y) => pixelOf(pixels, size[0], x, y).slice(0, 3).join() === '51,62,75';
    // The box of everything that is not backdrop
    const box = [size[0], size[1], -1, -1];
    for (let y = 0; y < size[1]; y++)
      for (let x = 0; x < size[0]; x++)
        if (!isBackdrop(x, y)) [box[0], box[1], box[2], box[3]] = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
    [box[0], box[1], size[0] - 1 - box[2], size[1] - 1 - box[3]].forEach((edge) => near(edge, 32, 1, 'Width of the backdrop'));
    [0, 1].forEach((side) => {
      const added = size[side] - 64 - [384, 256][side];
      assert.ok(added >= least[side] && added <= most[side], `The frame adds ${added} pixels`);
    });
    // The yellow rectangle of the sample starts at 30, 24.
    const mark = areas({ size, bytes: shown }, '#ffe14d', 4, 4000)[0];
    const [left, top] = [mark.left - 30, mark.top - 24];
    near(left, (size[0] - 384) / 2, 1, 'Place of the picture');
    const inner = ['-shave', '16x16', '+repage', 'png:-'];
    samePixels(run('magick', ['-', '-crop', `384x256+${left}+${top}`, '+repage', ...inner], shown), run('magick', ['-', ...inner], await sample(photo)), 1);
  },
});
// White words with a dark edge in the lower part, nothing changed above
const captioned = {
  input: { files: photo, caption: 'Hello world' },
  async check({ files }, tools) {
    const { run, sample } = tools;
    const upper = ['-crop', '384x150+0+0', '+repage', 'png:-'];
    samePixels(run('magick', ['-', ...upper], files[0].bytes), run('magick', ['-', ...upper], await sample(photo)), 1, 'Above the text');
    const [left, , right] = await sameWords(files[0].bytes, 'Hello world', tools, { area: '384x64+0+192' });
    near((left + right) / 2, 192, 4, 'Middle of the text');
  },
};
const cutOut = {
  async check({ files }, { sample, values }) {
    const [before, after] = [await sample(values.files), files[0].bytes].map(pixelData);
    const key = values.files === 'green.png' ? [0, 255, 0] : [255, 255, 255];
    let kept = 0;
    for (let i = 0; i < before.length; i += 4) {
      const background = key.every((value, channel) => before[i + channel] === value);
      const black = [0, 1, 2].every((channel) => before[i + channel] === 0);
      if (background) assert.equal(after[i + 3], 0, 'The background is still there');
      if (black) {
        assert.equal(after[i + 3], 255, 'A part of the drawing is gone');
        assert.ok([0, 1, 2].every((channel) => after[i + channel] <= roundedColors), `Black has become ${after.subarray(i, i + 3).join(', ')}`);
        kept++;
      }
    }
    assert.ok(kept > 1000);
  },
};
// Both pictures at full size, side by side or above each other
const joined = (size, places) => ({
  input: { files: [photo, 'sunset.png'] },
  async check({ files }, { run, sample }) {
    const [shown] = imageDimensions(files[0].bytes);
    assert.ok(size.includes(shown.join('x')), `Sheet of ${shown.join(' × ')}`);
    const spots = places(shown);
    for (const [i, name] of [photo, 'sunset.png'].entries()) {
      const [width, height, left, top] = spots[i];
      const cell = run('magick', ['-', '-crop', `${width}x${height}+${left}+${top}`, '+repage', 'png:-'], files[0].bytes);
      samePixels(cell, run('magick', ['-', '-resize', `${width}x${height}!`, 'png:-'], await sample(name)), 4, name);
    }
  },
});
const row = joined(['730x360', '768x256'], ([width]) => (width === 730 ? [[360, 240, 0, 60], [360, 240, 370, 60]] : [[384, 256, 0, 0], [384, 256, 384, 0]]));
const column = joined(['384x512'], () => [[384, 256, 0, 0], [384, 256, 0, 256]]);
const hexOf = (rgb) => '#' + rgb.map((value) => Math.round(value).toString(16).padStart(2, '0')).join('');
const palette = [
  {
    input: { files: 'cutout.png', count: 4 },
    check({ text, swatches }) {
      assert.deepEqual(swatches, text.split('\n').map((line) => line.match(/#[0-9a-f]{6}/i)[0]));
      assert.ok(swatches.includes('#ffffff') && swatches.includes('#000000'), 'The two colours of the sample');
    },
  },
  {
    input: { files: 'chart.png', count: 4 },
    text(text) {
      // Four different colours of the gradient from #ec3d25 to #297cfc
      const colours = text.split('\n').map((hex) => hex.match(/\w\w/g).map((part) => Number.parseInt(part, 16)));
      assert.equal(new Set(text.split('\n')).size, 4);
      for (const [r, g, b] of colours) {
        const place = (0xec - r) / (0xec - 0x29);
        assert.ok(place > -0.05 && place < 1.05, `${r}, ${g}, ${b}`);
        near(g, 0x3d + place * (0x7c - 0x3d), 16, 'Green');
        near(b, 0x25 + place * (0xfc - 0x25), 16, 'Blue');
      }
    },
  },
];

// The PNG files of an icon set, and the same pictures inside the ICO file
const iconSizes = [16, 32, 48, 64, 128, 256];
function sameIcons([ico, ...pictures], run, wanted) {
  assert.deepEqual([ico.name, ...pictures.map((file) => file.name)], ['icon.ico', ...iconSizes.map((size) => `icon-${size}.png`)]);
  const onWhite = (picture) => run('magick', ['-', '-background', 'white', '-alpha', 'remove', '-blur', '0x1', 'png:-'], picture);
  for (const [i, size] of iconSizes.entries()) {
    assert.deepEqual(imageDimensions(pictures[i].bytes), [[size, size]]);
    samePixels(onWhite(pictures[i].bytes), onWhite(wanted(size)), 5, `Icon of ${size} px`);
    const [length, start] = [8, 12].map((at) => ico.bytes.readUInt32LE(6 + i * 16 + at));
    sameBytes(ico.bytes.subarray(start, start + length), pictures[i].bytes, `Picture of ${size} px in the ICO file`);
  }
}

export const exact = {
  'photo-editor': [
    formula((rgb) => rgb.map((value) => value * 1.1), { brightness: 110, layers: undefined, caption: '', shape: 'None' }, 1.5),
    drawn(['-fill', 'none', '-stroke', '#ef6f62', '-strokewidth', '4', '-draw', 'rectangle 30,30 140,100'], 0.7, { brightness: 100, layers: undefined, caption: '', shape: 'Rectangle' }),
    {
      input: { files: photo, brightness: 100, layers: ['cutout.png'], layerX: 200, layerY: 100, layerWidth: 96, layerOpacity: 100, caption: '', shape: 'None' },
      async check({ files }, { run, sample, samplePath }) {
        const wanted = run('magick', ['-', '(', samplePath('cutout.png'), '-resize', '96x64!', ')', '-geometry', '+200+100', '-composite', 'png:-'], await sample(photo));
        samePixels(files[0].bytes, wanted, 0.6, 'Picture with an overlay');
      },
    },
    drawn(['-crop', '100x80+20+30', '+repage'], 0, { x: 20, y: 30, cropWidth: 100, cropHeight: 80, brightness: 100, layers: undefined, caption: '', shape: 'None' }),
  ],
  'image-convert': drawn([]),
  'image-compress': drawn([], 3),
  'image-optimizer': drawn([], 3),
  'image-resize': drawn(['-resize', '192x128!'], 3),
  'image-crop': drawn(['-crop', '180x80+30+50', '+repage']),
  'image-rotate': drawn(['-rotate', '90']),
  'image-flip': [drawn(['-flip']), drawn(['-flop'], 0, { horizontal: true, vertical: false })],
  'image-transform': drawn(['-rotate', '90', '-resize', '800x1200!'], 3),
  'png-to-jpg': drawn([], 3),
  'png-to-webp': drawn([], 3),
  'jpg-to-png': drawn([], 1.5, { files: 'chart.jpg' }),
  'jpg-to-webp': drawn([], 3, { files: 'chart.jpg' }),
  'webp-to-jpg': drawn([], 3, { files: 'chart.webp' }),
  'webp-to-png': drawn([], 2, { files: 'chart.webp' }),
  'avif-to-jpg': drawn([], 4, { files: 'chart.avif' }),
  'avif-to-png': drawn([], 3, { files: 'chart.avif' }),
  'bmp-to-png': drawn([], 0, { files: 'chart.bmp' }),
  'gif-to-png': drawn(['-delete', '1--1'], 0, { files: 'animation.gif' }),
  'batch-convert': batch([]),
  'batch-compress': {
    ...batch([], 3),
    async check(shown, tools) {
      await batch([], 3).check(shown, tools);
      const size = (list) => list.reduce((sum, bytes) => sum + bytes.length, 0);
      const [before, after] = [size(await Promise.all([photo, 'sunset.png'].map(tools.sample))), size([...(await readEntries(shown.files[0].bytes)).values()])];
      assert.ok(after < before, 'The pictures have not become smaller');
      const { 'Original bytes': original, 'Compressed bytes': compressed, 'Size change': change } = shown.stats;
      assert.deepEqual([original, compressed, change], [String(before), String(after), `${Math.round((after / before - 1) * 100)}%`]);
    },
  },
  'batch-crop': batch(['-crop', '90x70+25+20', '+repage'], 0, { x: 25, y: 20, width: 90, height: 70 }),
  'batch-rotate': batch(['-rotate', '90']),
  'batch-resize': batch(['-resize', '800x533!'], 3),
  'image-metadata': viewer,
  'exif-viewer': viewer,
  'image-dimensions': viewer,
  'image-viewer': viewer,
  'image-redact': drawn(['-fill', 'black', '-draw', 'rectangle 8,10 37,39']),
  'image-pixelate': {
    input: { files: photo, x: 20, y: 20, width: 96, height: 96 },
    async check({ files }, { run, sample }) {
      const cover = ['-fill', 'black', '-draw', 'rectangle 20,20 115,115', 'png:-'];
      const source = await sample(photo);
      samePixels(run('magick', ['-', ...cover], files[0].bytes), run('magick', ['-', ...cover], source), 0, 'Outside the area');
      const [hidden, before] = [files[0].bytes, source].map((bytes) => run('magick', ['-', '-crop', '96x96+20+20', '+repage', 'png:-'], bytes));
      const colours = (bytes) => new Set(pixelData(bytes).toString('hex').match(/.{8}/g)).size;
      assert.ok(colours(hidden) < colours(before) / 1.5, `${colours(hidden)} colours are left of ${colours(before)}`);
      const small = ['-scale', '2x2!', 'png:-'];
      samePixels(run('magick', ['-', ...small], hidden), run('magick', ['-', ...small], before), 12, 'Average colours');
    },
  },
  'image-watermark': captioned,
  'meme-generator': captioned,
  'add-caption': captioned,
  'add-text-to-image': captioned,
  'batch-watermark': {
    input: { files: ['gradient.png', 'sunset.png'], caption: 'Hello world', opacity: 70 },
    stats: { Files: '2' },
    async check({ files }, tools) {
      const { run, sample } = tools;
      const entries = [...(await readEntries(files[0].bytes)).entries()];
      assert.deepEqual(entries.map(([name]) => name), ['gradient-watermarked.png', 'sunset-watermarked.png']);
      for (const [i, name] of ['gradient.png', 'sunset.png'].entries()) {
        const [shown, source] = [entries[i][1], await sample(name)];
        const upper = ['-crop', '384x150+0+0', '+repage', 'png:-'];
        samePixels(run('magick', ['-', ...upper], shown), run('magick', ['-', ...upper], source), 1, 'Above the text');
        // The letters are 70 % white. Below their edge lies a line of 70 % black, so 30 or 9 % of the picture are left.
        const [after, before] = [shown, source].map((bytes) => pixelData(run('magick', ['-', '-crop', '384x64+0+192', '+repage', 'png:-'], bytes)));
        const letters = Buffer.alloc(384 * 64);
        for (let k = 0; k < letters.length; k++)
          letters[k] = [0, 1, 2].every((channel) => {
            const [now, then] = [after, before].map((pixels) => pixels[k * 4 + channel]);
            return now > 0.7 * 255 + 0.09 * then - 20 && now < 0.7 * 255 + 0.3 * then + 4;
          }) ? 255 : 0;
        const picture = run('magick', ['-size', '384x64', '-depth', '8', 'gray:-', '-type', 'TrueColor', 'png:-'], letters);
        const [left, , right] = await sameWords(picture, 'Hello world', tools);
        near((left + right) / 2, 192, 4, 'Middle of the text');
      }
    },
  },
  'image-filters': invert,
  'invert-image': invert,
  'image-effects': grey,
  'grayscale-image': grey,
  'sepia-filter': formula(matrix([0.393, 0.769, 0.189], [0.349, 0.686, 0.168], [0.272, 0.534, 0.131])),
  'duotone-generator': formula(between([0x76, 0x78, 0xed], [0xf8, 0xec, 0xbe])),
  'colorize-image': formula(between([0x76, 0x78, 0xed], [255, 255, 255])),
  'posterize-image': formula((rgb) => rgb.map((value) => (Math.round((value * 7) / 255) * 255) / 7)),
  'threshold-image': formula((rgb) => Array(3).fill(luma(rgb) < 255 * 0.45 ? 0 : 255)),
  'solarize-image': formula((rgb) => rgb.map((value) => (value > 127.5 ? 255 - value : value))),
  'gamma-correction': formula((rgb) => rgb.map((value) => 255 * (value / 255) ** (1 / 2)), { gamma: 2 }),
  // hue-rotate(180deg)
  'hue-shift': formula(matrix([-0.574, 1.43, 0.144], [0.426, 0.43, 0.144], [0.426, 1.43, -0.856]), { amount: 50 }, 3),
  'emboss-image': formula((rgb, x, y, colour) => rgb.map((_, i) => 128 + colour(x + 1, y + 1)[i] - colour(x - 1, y - 1)[i])),
  'edge-detection': formula((rgb, x, y, colour) => rgb.map((value, i) => Math.abs(edge(value, i, x, y, colour)))),
  'sharpen-image': formula((rgb, x, y, colour) => rgb.map((value, i) => value + 0.5 * edge(value, i, x, y, colour))),
  // Paper stays white, contours become dark.
  'photo-to-sketch': formula((rgb, x, y, colour) => rgb.map((value, i) => 255 - 1.8 * Math.abs(edge(value, i, x, y, colour)))),
  'image-color-blindness': protanopia,
  'color-blindness-simulator': protanopia,
  'blur-image': {
    input: { files: photo, amount: 20 },
    async check({ files }, { run, sample }) {
      const inner = ['-shave', '20x20', '+repage', 'png:-'];
      const source = await sample(photo);
      const [shown, wanted, plain] = [run('magick', ['-', ...inner], files[0].bytes), run('magick', ['-', '-blur', '0x5', ...inner], source), run('magick', ['-', ...inner], source)];
      samePixels(shown, wanted, 2, 'Blur of 5 px');
      assert.ok(mean(pixelData(shown), pixelData(plain)) > 3, 'Nothing is blurred');
    },
  },
  'vignette-effect': {
    input: { files: photo, amount: 50 },
    async check({ files }, { sample }) {
      const [before, after] = [await sample(photo), files[0].bytes].map(pixelData);
      const share = (x, y) => luma(pixelOf(after, 384, x, y)) / luma(pixelOf(before, 384, x, y));
      near(share(192, 128), 1, 0.01, 'Middle');
      near(share(0, 0), 0.5, 0.02, 'Corner');
      near(share(383, 255), 0.5, 0.02, 'Corner');
      assert.ok(share(20, 128) < share(100, 128) && share(20, 128) > 0.5, 'Darker towards the edge');
    },
  },
  'film-grain': {
    input: { files: photo, amount: 50 },
    async check({ files }, { sample }) {
      const [before, after] = [await sample(photo), files[0].bytes].map(pixelData);
      let [sum, all, count] = [0, 0, 0];
      for (let i = 0; i < before.length; i += 4)
        if (before[i + 1] > 30 && before[i + 1] < 225) {
          const change = after[i + 1] - before[i + 1];
          sum += change;
          all += Math.abs(change);
          count++;
        }
      near(sum / count, 0, 0.6, 'Average brightness');
      assert.ok(all / count > 4 && all / count < 30, `Mean noise ${all / count}`);
    },
  },
  'halftone-generator': {
    input: { files: photo, amount: 50 },
    async check({ files }, { run, sample }) {
      const pixels = pixelData(files[0].bytes);
      for (let i = 0; i < pixels.length; i += 4) assert.ok([0, 255].includes(pixels[i]) && pixels[i] === pixels[i + 1] && pixels[i] === pixels[i + 2], 'Only black and white');
      const small = async (bytes) => pixelData(run('magick', ['-', '-colorspace', 'gray', '-scale', '8x6!', '-colorspace', 'sRGB', 'png:-'], bytes));
      const [shown, source] = [await small(files[0].bytes), await small(await sample(photo))];
      // Bright areas get small dots, dark areas large ones.
      const order = Array.from({ length: 48 }, (_, i) => i).sort((a, b) => source[a * 4] - source[b * 4]);
      const half = (list) => list.reduce((sum, i) => sum + shown[i * 4], 0) / list.length;
      assert.ok(half(order.slice(24)) > half(order.slice(0, 24)) + 15, 'Dots do not follow the brightness');
    },
  },
  'pixel-art-maker': {
    input: { files: photo, amount: 80 },
    async check({ files }, { run, sample }) {
      const pixels = pixelData(files[0].bytes);
      const line = Array.from({ length: 384 }, (_, x) => pixelOf(pixels, 384, x, 60).join());
      const steps = line.filter((value, x) => x && value !== line[x - 1]).length;
      assert.ok(steps > 2 && steps < 20, `${steps} blocks in a row`);
      const small = ['-scale', '4x3!', 'png:-'];
      samePixels(run('magick', ['-', ...small], files[0].bytes), run('magick', ['-', ...small], await sample(photo)), 14, 'Average colours');
    },
  },
  'image-border': framed([0, 0], [0, 0]),
  // A tab and an address bar
  'screenshot-studio': framed([0, 50], [4, 120]),
  'browser-mockup': framed([0, 50], [4, 120]),
  // A title bar
  'macos-window-frame': framed([0, 24], [4, 60]),
  'windows-window-frame': framed([0, 24], [4, 60]),
  // The edge of a phone on its side, and a laptop with the part below its screen
  'phone-mockup': framed([20, 8], [160, 60]),
  'laptop-mockup': framed([20, 20], [160, 120]),
  'rounded-corners': {
    input: { files: photo, radius: 40 },
    async check({ files }, { sample }) {
      const [before, after] = [await sample(photo), files[0].bytes].map(pixelData);
      for (const [x, y, seen] of [[2, 2, false], [381, 253, false], [15, 15, true], [40, 1, true], [192, 128, true], [8, 8, false]]) {
        const pixel = pixelOf(after, 384, x, y);
        assert.equal(pixel[3], seen ? 255 : 0, `Pixel ${x}, ${y}`);
        if (seen) assert.deepEqual(pixel, pixelOf(before, 384, x, y));
      }
    },
  },
  'circle-crop': {
    input: { files: photo, x: 100, y: 100, width: 90, height: 90 },
    stats: { Dimensions: '90 × 90' },
    async check({ files }, { sample }) {
      const [before, after] = [await sample(photo), files[0].bytes].map(pixelData);
      for (const [x, y, seen] of [[2, 2, false], [87, 87, false], [45, 2, true], [45, 45, true], [15, 20, true]]) {
        const pixel = pixelOf(after, 90, x, y);
        assert.equal(pixel[3], seen ? 255 : 0, `Pixel ${x}, ${y}`);
        if (seen) assert.deepEqual(pixel, pixelOf(before, 384, 100 + x, 100 + y));
      }
    },
  },
  'remove-background': cutOut,
  'remove-white-background': cutOut,
  'signature-extractor': cutOut,
  'green-screen-remover': cutOut,
  'image-combine': row,
  'contact-sheet': row,
  'sprite-sheet-generator': {
    ...row,
    stats: { ...row.stats, Frames: '2', Columns: '2', Rows: '1' },
    text: json({ photo: { x: 0, y: 0, w: 384, h: 256 }, sunset: { x: 384, y: 0, w: 384, h: 256 } }),
  },
  'screenshot-stitch-horizontal': row,
  'screenshot-stitch-vertical': column,
  'sprite-sheet': {
    stats: { Dimensions: '768 × 256', Frames: '2', Columns: '2', Rows: '1' },
    text: (text) => assert.deepEqual(JSON.parse(text), { chart: { x: 0, y: 0, w: 384, h: 256 }, chart2: { x: 384, y: 0, w: 384, h: 256 } }),
    async check({ files }, { run, sample }) {
      for (const [i, name] of ['chart.png', 'chart2.png'].entries())
        samePixels(run('magick', ['-', '-crop', `384x256+${i * 384}+0`, '+repage', 'png:-'], files[0].bytes), await sample(name), 1, name);
    },
  },
  'color-extractor': palette,
  'image-palette': palette,
  'gif-maker': {
    async check({ files }, { run, sample }) {
      assert.equal(run('magick', ['identify', '-format', '%T ', '-'], files[0].bytes).toString().trim(), '27 27');
      for (const [i, name] of ['chart.png', 'chart2.png'].entries())
        samePixels(run('magick', [`gif:-[${i}]`, 'png:-'], files[0].bytes), run('magick', ['-', '-resize', '480x320!', 'png:-'], await sample(name)), 6, name);
    },
  },
  'app-icon-generator': {
    input: { files: 'chart2.png' },
    stats: { Sizes: '48, 72, 96, 144, 192, 256, 512' },
    async check({ files }, { run }) {
      // Every icon shows green at the top and orange at the bottom.
      const entries = [...(await readEntries(files[0].bytes)).entries()];
      assert.deepEqual(entries.map(([, bytes]) => imageDimensions(bytes)[0]), [48, 72, 96, 144, 192, 256, 512].map((size) => [size, size]));
      for (const [name, bytes] of entries) {
        const [[size]] = imageDimensions(bytes);
        const pixels = pixelData(run('magick', ['-', '-scale', '1x8!', 'png:-'], bytes));
        const colours = Array.from({ length: 8 }, (_, y) => pixelOf(pixels, 1, 0, y)).filter((pixel) => pixel[3] > 200);
        assert.ok(colours.length > 3 && colours[0][0] < 100 && colours[0][1] > 90 && colours.at(-1)[0] > 200, `${name} (${size} px)`);
      }
    },
  },
  'image-compare': {
    input: { files: photo, other: 'gradient.png' },
    async check({ stats, files }, { sample, run }) {
      const [a, b] = [await sample(photo), await sample('gradient.png')].map(pixelData);
      let different = 0;
      for (let i = 0; i < a.length; i += 4) if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) different++;
      assert.equal(stats.Total, '98304');
      near(stats['Different pixels'], different, 40, 'Different pixels');
      const marked = areas({ size: [384, 256], bytes: files[0].bytes }, '#ff485f', 60, 500);
      const box = marked.find((area) => area.top < 40);
      assert.deepEqual([box.left, box.top, box.right, box.bottom], [30, 24, 130, 84], 'The added rectangle');
    },
  },
  'image-diff-heatmap': [
    { stats: { 'Changed pixels (%)': '0', 'Mean max-channel diff': '0' } },
    {
      input: { files: photo, other: 'gradient.png' },
      async check({ stats, files }, { sample }) {
        const [a, b, heat] = [await sample(photo), await sample('gradient.png'), files[0].bytes].map(pixelData);
        let [different, sum] = [0, 0];
        for (let i = 0; i < a.length; i += 4) {
          const change = Math.max(...[0, 1, 2].map((channel) => Math.abs(a[i + channel] - b[i + channel])));
          sum += change;
          if (change) different++;
        }
        near(stats['Changed pixels (%)'], (different / 98304) * 100, 0.6, 'Changed pixels');
        near(stats['Mean max-channel diff'], sum / 98304, 0.6, 'Mean difference');
        const at = (x, y) => pixelOf(heat, 384, x, y).slice(0, 3);
        assert.notDeepEqual(at(80, 50), at(220, 50), 'The added rectangle does not stand out');
        assert.deepEqual(at(200, 20), at(220, 120), 'Equal places have one colour');
      },
    },
  ],
  // The row comes first in the name of a tile. No two tiles of the photo look alike.
  'image-split': {
    input: { files: photo, rows: 2, columns: 3 },
    async check({ files }, { run, sample }) {
      const source = await sample(photo);
      const tiles = await readEntries(files[0].bytes);
      const names = [1, 2].flatMap((row) => [1, 2, 3].map((column) => `tile-${row}-${column}.png`));
      assert.deepEqual([...tiles.keys()], names);
      for (const [i, name] of names.entries())
        samePixels(tiles.get(name), run('magick', ['-', '-crop', `128x128+${(i % 3) * 128}+${Math.floor(i / 3) * 128}`, '+repage', 'png:-'], source), 0, name);
    },
  },
  'placeholder-image': {
    stats: { Dimensions: '800 × 600' },
    async check({ files }, tools) {
      const picture = { size: [800, 600], bytes: files[0].bytes };
      // The words may take up 88 % of the width.
      const [left, top, right, bottom] = await sameWords(files[0].bytes, '800 × 600', tools, { colour: '#263229', room: 704 });
      near((left + right) / 2, 400, 4, 'Middle');
      near((top + bottom) / 2, 300, 12, 'Middle');
      assert.ok(areas(picture, '#ffffff', 2)[0].pixels > 400000);
    },
  },
  'code-to-image': {
    input: { source: 'l l l\nl' },
    check({ stats, files }) {
      const size = stats.Dimensions.split(' × ').map(Number);
      const letters = areas({ size, bytes: files[0].bytes }, '#d3f578', 90, 4);
      const rows = [...new Set(letters.map((letter) => Math.round(letter.bottom / 10)))].sort((a, b) => a - b);
      assert.deepEqual(rows.map((line) => letters.filter((letter) => Math.round(letter.bottom / 10) === line).length), [3, 1], 'Letters in both lines');
      assert.deepEqual(hexOf(pixelOf(pixelData(files[0].bytes), size[0], 2, size[1] - 3).slice(0, 3)), '#1f2529');
    },
  },
  'image-histogram': {
    input: { files: photo },
    stats: { Dimensions: '384 × 256' },
    async check({ stats, files }, { sample }) {
      const source = await sample(photo);
      assert.equal(stats.Bytes, String(source.length));
      const pixels = pixelData(source);
      const sums = [0, 0, 0];
      for (let i = 0; i < pixels.length; i += 4) for (const channel of [0, 1, 2]) sums[channel] += pixels[i + channel];
      const averages = sums.map((sum) => sum / 98304);
      ['Mean red', 'Mean green', 'Mean blue'].forEach((label, i) => near(stats[label], averages[i], 0.6, label));
      assert.equal(stats.Pixels.replaceAll(/\D/g, ''), '98304');
      // Weights of BT.601
      near(stats['Mean luma'], luma(averages), 0.6, 'Mean luma');
      // Each value from 0 to 255 has a column, and its height follows the logarithm of the largest of the four counts.
      const counts = Array.from({ length: 4 }, () => Array(256).fill(0));
      for (let i = 0; i < pixels.length; i += 4) {
        for (const channel of [0, 1, 2]) counts[channel][pixels[i + channel]]++;
        counts[3][Math.round(luma(pixels.subarray(i, i + 3)))]++;
      }
      const wanted = Array.from({ length: 256 }, (_, value) => Math.log10(Math.max(...counts.map((all) => all[value])) + 1));
      const chart = pixelData(files[0].bytes);
      const heights = wanted.map((_, value) => {
        const x = Math.floor(20 + ((value + 0.4) * 680) / 256);
        let height = 0;
        while (height < 270 && pixelOf(chart, 720, x, 303 - height).slice(0, 3).join() !== '16,21,18') height++;
        return height;
      });
      wanted.forEach((height, value) => near(heights[value], (height / Math.max(...wanted)) * 270, 2, `Column of the value ${value}`));
    },
  },
  'color-inspector': {
    input: { files: photo, x: 200, y: 200 },
    async check({ stats, text, swatches }, { sample }) {
      const pixels = pixelData(await sample(photo));
      // 200 of 1000 in both directions
      const [, x, y] = stats.Pixel.match(/(\d+), (\d+)/).map(Number);
      near(x, 76.8, 1, 'Column');
      near(y, 51.2, 1, 'Row');
      // By hand: lightness (255 + 77) / 510, full saturation, hue 60 × (225 - 77) / 178
      assert.deepEqual([stats.HEX, stats.RGB, stats.Alpha, stats.HSL], ['#ffe14d', '255, 225, 77', '255', '50, 100%, 65%']);
      const average = [0, 0, 0];
      for (let i = 0; i < pixels.length; i += 4) for (const channel of [0, 1, 2]) average[channel] += pixels[i + channel] / 98304;
      const shown = stats['Average color'].match(/[0-9a-f]{2}/g).map((part) => Number.parseInt(part, 16));
      shown.forEach((value, i) => near(value, average[i], 1.5, 'Average colour'));
      assert.deepEqual(swatches, ['#ffe14d', stats['Average color']]);
      assert.equal(text, `Point color #ffe14d at pixel (${x}, ${y}).\nAverage color ${stats['Average color']}.`);
    },
  },
  'channel-mixer': formula(([r, g, b]) => [g, r, b], { rr: 0, rg: 1, gr: 1, gg: 0 }, 0),
  'scan-corrector': drawn(['-crop', '346x230+19+13', '+repage'], 3),
  'lut-applier': {
    input: { files: photo, lut: 'negative.cube' },
    check: formula((rgb) => rgb.map((value) => 255 - value)).check,
  },
  'alpha-flattener': drawn(['-background', '#d02040', '-alpha', 'remove', '-alpha', 'off'], 0.5, { files: 'clear.png', background: '#d02040' }),
  'tiff-converter': {
    stats: { Pages: '1' },
    async check({ files, pictures }, { sample, run }) {
      const wanted = run('magick', ['tiff:-', 'png:-'], await sample('sample.tiff'));
      samePixels(files[0].bytes, wanted, 0.6);
      samePixels(pictures[0].bytes, wanted, 0.6);
    },
  },
  'ico-extractor': {
    stats: { Icons: '1' },
    async check({ files, table }, { sample, run }) {
      // A header of 40 bytes, 32 bits for each dot, and a mask of one bit each with lines of 8 bytes
      assert.deepEqual(table, [['48x32', 'Bitmap, 32-bit', String(40 + 48 * 32 * 4 + 8 * 32)]]);
      const flat = ['-background', 'white', '-alpha', 'remove', 'png:-'];
      samePixels(run('magick', ['-', ...flat], files[0].bytes), run('magick', ['-', '-resize', '48x32!', ...flat], await sample(photo)), 1);
    },
  },
  'id-photo-sheet': {
    input: { files: photo },
    // 35 × 45 mm and A4 at 300 dots per inch
    stats: { Preset: 'Passport 35x45 mm', Placed: '6', 'Photo px': '413x531' },
    async check({ files, pictures }, { sample, run, save }) {
      const paper = files.find((file) => file.name.endsWith('.png')).bytes;
      assert.deepEqual(imageDimensions(paper)[0], [2480, 3508]);
      samePixels(paper, pictures[0].bytes);
      const wanted = run('magick', ['-', '-resize', '413x531^', '-gravity', 'center', '-extent', '413x531', '-shave', '6x6', '+repage', '-scale', '20x26!', 'png:-'], await sample(photo));
      const outlines = areas({ size: [620, 877], bytes: run('magick', ['-', '-scale', '25%', '-threshold', '99%', 'png:-'], paper) }, '#000000', 90, 4000);
      assert.equal(outlines.length, 6, 'Photos on the sheet');
      for (const { left, top } of outlines) {
        const photoAt = run('magick', ['-', '-crop', `401x519+${left * 4 + 6}+${top * 4 + 6}`, '+repage', '-scale', '20x26!', 'png:-'], paper);
        samePixels(photoAt, wanted, 9, 'Photo');
      }
      const page = run('pdftoppm', ['-r', '75', '-png', await save('sheet.pdf', files.find((file) => file.name.endsWith('.pdf')).bytes)]);
      const fit = ['-scale', '62x88!', 'png:-'];
      samePixels(run('magick', ['-', ...fit], page), run('magick', ['-', ...fit], paper), 6, 'PDF page');
    },
  },
  'logo-qr-generator': {
    input: { input: 'https://example.local/a-longer-address/with/several/parts', correction: 'H' },
    stats: { Verified: 'Yes', 'Error correction': 'H' },
    check: ({ files }) => assert.equal(decodeCode(files[0].bytes, BarcodeFormat.QR_CODE), 'https://example.local/a-longer-address/with/several/parts'),
  },
  'qr-art': {
    stats: { Dimensions: '512 × 512', Verified: 'Yes', Modules: '25' },
    check({ files }) {
      assert.equal(decodeCode(files[0].bytes, BarcodeFormat.QR_CODE), 'https://example.local');
      const colours = pixelData(files[0].bytes);
      const seen = new Set();
      for (let i = 0; i < colours.length; i += 4) seen.add(colours.readUInt32BE(i));
      assert.ok(seen.size > 20, 'The code has a colour gradient');
    },
  },
  'barcode-preparer': {
    input: { files: 'qrcode.png' },
    check({ stats, files }) {
      const pixels = pixelData(files[0].bytes);
      let dark = 0;
      for (let i = 0; i < pixels.length; i += 4) {
        assert.ok(pixels[i] === 0 || pixels[i] === 255, 'Only black and white');
        if (!pixels[i]) dark++;
      }
      near(stats['Dark pixels (%)'], (dark * 400) / pixels.length, 1, 'Dark pixels');
      assert.equal(decodeCode(files[0].bytes, BarcodeFormat.QR_CODE), 'https://example.test');
    },
  },
  'ansi-art-converter': {
    input: { files: photo, columns: 40 },
    // 26.7 half blocks from top to bottom need 14 lines.
    stats: { Columns: '40', Rows: '14' },
    async check({ text, html }, { run, sample }) {
      const cells = text.split('\n').filter(Boolean).map((line) => [...line.matchAll(/38;2;(\d+);(\d+);(\d+)m(?:\x1b\[)?;?48;2;(\d+);(\d+);(\d+)m▀/g)].map((match) => match.slice(1).map(Number)));
      assert.ok(cells.every((line) => line.length === 40), 'Forty cells in every line');
      // The preview shows the same colours. A span holds all neighbours of one colour.
      const drawn = html.replace(/<\/?pre[^>]*>/g, '').split('\n').map((line) =>
        [...line.matchAll(/<span style="([^"]*)">(▀+)<\/span>/g)].flatMap(([, style, blocks]) => [...blocks].map(() => style.match(/\d+/g).map(Number))),
      );
      assert.deepEqual(drawn, cells, 'Preview');
      const [upper, lower] = [0, 3].map((from) => cells.map((line) => line.map((cell) => cell.slice(from, from + 3))));
      const shown = upper.flatMap((line, i) => [line, lower[i]]);
      const wanted = pixelData(run('magick', ['-', '-scale', `40x${shown.length}!`, 'png:-'], await sample(photo)));
      const error = shown.flat().reduce((sum, rgb, i) => sum + mean(rgb, [...wanted.subarray(i * 4, i * 4 + 3)]), 0) / shown.flat().length;
      assert.ok(error < 12, `Colours differ by ${error.toFixed(1)} on average`);
      // A half block is as wide as it is high: 40 columns of a 384 × 256 picture need 26 or 28 of them.
      near(shown.length, 26.7, 2, 'Half blocks from top to bottom');
    },
  },
  'braille-art-converter': {
    input: { files: 'cutout.png', columns: 60 },
    async check({ stats, text }, { run, sample }) {
      const lines = text.split('\n').filter(Boolean);
      assert.deepEqual([stats.Columns, stats.Rows], ['60', String(lines.length)]);
      assert.ok(lines.every((line) => [...line].length === 60 && /^[\u2800-\u28ff]+$/.test(line)));
      const wanted = pixelData(run('magick', ['-', '-scale', `60x${lines.length}!`, 'png:-'], await sample('cutout.png')));
      const dots = lines.flatMap((line) => [...line].map((sign) => (sign.codePointAt(0) - 0x2800).toString(2).replaceAll('0', '').length));
      const [black, white] = [[], []];
      dots.forEach((count, i) => (wanted[i * 4] < 5 ? black : wanted[i * 4] > 250 ? white : []).push(count));
      const average = (list) => list.reduce((sum, value) => sum + value, 0) / list.length;
      assert.ok(Math.abs(average(black) - average(white)) > 7, 'Dots do not follow the picture');
    },
  },
  'social-safe-zone-checker': {
    input: { files: photo },
    stats: { Platform: 'TikTok (9:16)', Zones: '3' },
    async check({ files }, { run, sample }) {
      const source = await sample(photo);
      const [[width, height]] = imageDimensions(files[0].bytes);
      near(width / height, 9 / 16, 0.01, 'Proportions');
      const filled = ['-', '-resize', `${width}x${height}^`, '-gravity', 'center', '-extent', `${width}x${height}`, '-gravity', 'northwest'];
      const part = (top) => ['-crop', `${Math.floor(width * 0.7)}x${Math.floor(height * 0.08)}+0+${Math.floor(height * top)}`, '+repage', '-scale', '40x10!', 'png:-'];
      const [plain, covered] = [0.4, 0.88].map((top) => [run('magick', ['-', ...part(top)], files[0].bytes), run('magick', [...filled, ...part(top)], source)]);
      samePixels(...plain, 5, 'Free part');
      assert.ok(mean(...covered.map(pixelData)) > 12, 'The caption zone is not marked');
    },
  },
  'thumbnail-ab-sheet': {
    input: { files: [photo, 'sunset.png'] },
    stats: { Dimensions: '1304 × 384' },
    async check({ files }, { run, sample }) {
      for (const [i, name] of [photo, 'sunset.png'].entries()) {
        const place = `600x300+${28 + i * 648}+38`;
        const cell = run('magick', ['-', '-crop', place, '+repage', '-scale', '60x30!', 'png:-'], files[0].bytes);
        const wanted = run('magick', ['-', '-resize', '640x360^', '-gravity', 'center', '-extent', '640x360', '-crop', '600x300+0+0', '+repage', '-scale', '60x30!', 'png:-'], await sample(name));
        samePixels(cell, wanted, 9, name);
      }
    },
  },
  'ocr-studio': {
    // A chosen PDF would switch the mode.
    input: { files: 'words.png', pdfFile: undefined },
    stats: { Pages: '1' },
    check({ stats, text }) {
      assert.equal(text.trim(), 'Keep your data at home');
      const sure = Number(stats['Mean confidence (%)']);
      assert.ok(sure > 70 && sure <= 100, `Confidence of ${sure} %`);
    },
    varies: ['Mean confidence (%)'],
  },
  'png-quantize': [
    drawn([], 4),
    {
      input: { files: photo, colors: '32' },
      async check({ stats, files }, { run, sample }) {
        assert.ok(Number(stats['Colors used']) <= 32);
        // Colour type 3 in the PNG header: a palette
        assert.equal(files[0].bytes[25], 3);
        const used = Number(run('magick', ['-', '-format', '%k', 'info:'], files[0].bytes));
        assert.ok(used > 8 && used <= 32, `${used} colours`);
        const before = (await sample(photo)).length;
        const after = files[0].bytes.length;
        assert.deepEqual([stats['Input bytes'], stats['Output bytes'], stats['Saved (%)']], [before, after, Math.round((1 - after / before) * 100)].map(String));
      },
    },
  ],
  'phash-duplicates': {
    input: { files: [photo, 'cutout.png', 'photo.jpg'] },
    stats: { Images: '3', Groups: '1', Duplicates: '1' },
    // Another program scales the picture a little differently, so only neighbours with a clear difference are compared.
    varies: [/dHash/],
    async check({ table, text }, { run, sample }) {
      assert.deepEqual(table.map((line) => line.slice(0, 2)), [['Similar 1', photo], ['Similar 1', 'photo.jpg']]);
      const grey = run('magick', ['-', '-colorspace', 'gray', '-filter', 'Triangle', '-resize', '9x8!', '-depth', '8', 'gray:-'], await sample(photo));
      // One bit for each pair of neighbours in the 8 rows. It is set where the left one is brighter.
      const steps = Array.from({ length: 64 }, (_, i) => grey[i + (i >> 3)] - grey[i + (i >> 3) + 1]);
      for (const [, , hash] of table) {
        assert.match(hash, /^[0-9a-f]{16}$/);
        const bits = [...hash].flatMap((digit) => [...Number.parseInt(digit, 16).toString(2).padStart(4, '0')]);
        for (const [i, step] of steps.entries()) if (Math.abs(step) > 15) assert.equal(bits[i], step > 0 ? '1' : '0', `Bit ${i} of ${hash}`);
      }
      assert.equal(text, 'Group 1:\n  photo.png\n  photo.jpg');
    },
  },
  blurhash: [
    {
      input: { files: photo },
      stats: { Length: '28' },
      async check({ text, stats }, { run, sample }) {
        assert.equal(text, stats.Hash);
        const wanted = pixelData(run('magick', ['-', '-scale', '12x8!', 'png:-'], await sample(photo)));
        const drawnFrom = (hash) => decodeHash(hash, 12, 8).reduce((sum, rgb, i) => sum + mean(rgb, [...wanted.subarray(i * 4, i * 4 + 3)]), 0) / 96;
        assert.ok(drawnFrom(text) < 30, `The hash describes another picture: ${drawnFrom(text).toFixed(1)}`);
      },
    },
    {
      // The published example string and what the reference implementation draws from it
      input: { mode: 'Decode BlurHash', hash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj' },
      async check({ files, pictures }) {
        const bytes = files[0]?.bytes ?? pictures[0].bytes;
        const shown = pixelData(bytes);
        const [[width, height]] = imageDimensions(bytes);
        const wanted = decodeHash('LEHV6nWB2yk8pyo0adR*.7kCMdnj', width, height);
        const error = wanted.reduce((sum, rgb, i) => sum + mean(rgb, [...shown.subarray(i * 4, i * 4 + 3)]), 0) / wanted.length;
        assert.ok(error < 3, `BlurHash colours differ by ${error.toFixed(1)}`);
      },
    },
  ],
  // The picture fits into each square, in the middle.
  ...Object.fromEntries(['favicon-generator', 'image-to-ico', 'png-to-ico'].map((id) => [id, {
    async check({ files }, { run, sample }) {
      const chart = await sample('chart.png');
      sameIcons(files, run, (size) => run('magick', ['-', '-background', 'none', '-resize', `${size}x${size}`, '-gravity', 'center', '-extent', `${size}x${size}`, 'png:-'], chart));
    },
  }])),
  'text-favicon': {
    async check({ files }, tools) {
      const { run } = tools;
      const large = files.at(-1).bytes;
      const [left, top, right, bottom] = await sameWords(large, 'LK', tools, { colour: '#26363a', fuzz: 30, font: 'bold 96px system-ui, sans-serif' });
      near((left + right) / 2, 128, 2, 'Middle of the letters, across');
      near((top + bottom) / 2, 128, 2, 'Middle of the letters, down');
      sameIcons(files, run, (size) => run('magick', ['-', '-resize', `${size}x${size}`, 'png:-'], large));
    },
  },
  // Red all over, and blue at half strength in the middle
  'psd-to-png': {
    stats: { Layers: '2', Width: '40', Height: '40', 'Stored composite': 'No' },
    check({ files }) {
      assert.deepEqual(imageDimensions(files[0].bytes), [[40, 40]]);
      const pixels = pixelData(files[0].bytes);
      for (let y = 0; y < 40; y++)
        for (let x = 0; x < 40; x++) {
          const wanted = Math.min(x, y) >= 10 && Math.max(x, y) < 30 ? [127.5, 0, 127.5, 255] : [255, 0, 0, 255];
          pixelOf(pixels, 40, x, y).forEach((value, i) => near(value, wanted[i], 1, `Dot at ${x}, ${y}`));
        }
    },
    varies: ['place'],
  },
  // The hidden text is found again, and nobody sees it in the picture.
  'stego-tool': {
    stats: { Dimensions: '384 × 256', Bytes: String('Secret message'.length) },
    async check({ files }, { sample }) {
      const [shown, source] = [files[0].bytes, await sample('chart.png')].map(pixelData);
      assert.equal(shown.length, source.length);
      const hidden = [];
      for (let i = 0; i < shown.length; i++) {
        assert.ok(Math.abs(shown[i] - source[i]) <= 1 + roundedColors, 'The picture has visibly changed');
        if (i % 4 < 3 && hidden.length < 400) hidden.push(shown[i] & 1);
      }
      // One bit in the lowest bit of each colour value: the length in four bytes, then the text
      const bytes = Buffer.from(hidden.join('').match(/.{8}/g).map((bits) => Number.parseInt(bits, 2)));
      assert.equal(bytes.subarray(4, 4 + bytes.readUInt32BE()).toString(), 'Secret message');
    },
  },
};
// The decoder of the BlurHash specification (github.com/woltapp/blurhash, Algorithm.md)
function decodeHash(hash, width, height) {
  const digits = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
  const number = (from, to) => [...hash.slice(from, to)].reduce((sum, digit) => sum * 83 + digits.indexOf(digit), 0);
  const [columns, rows] = [(number(0, 1) % 9) + 1, Math.floor(number(0, 1) / 9) + 1];
  const largest = (number(1, 2) + 1) / 166;
  const linear = (value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
  const signed = (value) => Math.sign(value) * value ** 2;
  const colours = [[number(2, 6) >> 16, (number(2, 6) >> 8) & 255, number(2, 6) & 255].map(linear)];
  for (let i = 1; i < columns * rows; i++) {
    const value = number(4 + i * 2, 6 + i * 2);
    colours.push([Math.floor(value / 361), Math.floor(value / 19) % 19, value % 19].map((part) => signed((part - 9) / 9) * largest));
  }
  const pixels = [];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const rgb = [0, 0, 0];
      colours.forEach((colour, i) => {
        const basis = Math.cos((Math.PI * x * (i % columns)) / width) * Math.cos((Math.PI * y * Math.floor(i / columns)) / height);
        colour.forEach((part, channel) => (rgb[channel] += part * basis));
      });
      pixels.push(rgb.map((value) => {
        const limited = Math.max(0, Math.min(1, value));
        return Math.round((limited <= 0.0031308 ? limited * 12.92 : 1.055 * limited ** (1 / 2.4) - 0.055) * 255);
      }));
    }
  return pixels;
}
