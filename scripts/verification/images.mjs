import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';

const size = [384, 256];
const socialSizes = {
  'instagram-post-image': [1080, 1080],
  'instagram-story-image': [1080, 1920],
  'linkedin-banner-image': [1584, 396],
  'linkedin-post-image': [1200, 627],
  'og-image-maker': [1200, 630],
  'profile-picture-maker': [512, 512],
  'social-image-maker': [1080, 1080],
  'social-image-resizer': [1080, 1080],
  'x-header-image': [1500, 500],
  'x-post-image': [1600, 900],
  'youtube-banner-image': [2560, 1440],
  'youtube-thumbnail-image': [1280, 720],
};
const frame = [448, 359];
const browser = [448, 400];
const cells = [730, 360];
const generated = [900, 550];
const rasterSizes = {
  ...socialSizes,
  'browser-mockup': browser,
  'macos-window-frame': frame,
  'windows-window-frame': frame,
  'laptop-mockup': [520, 359],
  'screenshot-studio': browser,
  'pdf-contact-sheet': [708, 168],
  'dicom-viewer': [128, 128],
  'psd-to-png': [40, 40],
  'qr-art': [512, 512],
  'sprite-sheet': [768, 256],
  'word-cloud-generator': [760, 440],
  'image-histogram': [720, 340],
  'scan-corrector': [346, 230],
  'social-safe-zone-checker': [506, 900],
  'barcode-preparer': [768, 512],
  'logo-qr-generator': [518, 518],
  'thumbnail-ab-sheet': [1304, 384],
  'video-to-webp': [480, 270],
  'sticker-maker': [512, 512],
  'filmstrip-sheet': [1296, 556],
  'phone-mockup': [546, 342],
  'image-border': [448, 320],
  'circle-crop': [90, 90],
  'image-resize': [192, 128],
  'image-crop': [180, 80],
  'image-rotate': [256, 384],
  'image-transform': [800, 1200],
  'placeholder-image': [800, 600],
  'image-combine': cells,
  'contact-sheet': cells,
  'sprite-sheet-generator': [768, 256],
  'screenshot-stitch-horizontal': [768, 256],
  'screenshot-stitch-vertical': [384, 512],
  'background-generator': generated,
  'gradient-generator': generated,
  'mesh-gradient-generator': generated,
  'css-noise-generator': generated,
  'css-pattern-generator': generated,
  'noise-texture-generator': generated,
  'pattern-generator': generated,
  'svg-to-png': [120, 50],
  'audio-waveform': [1100, 280],
  'audio-spectrogram': [640, 256],
  'video-frames': [640, 360],
  'video-thumbnails': [640, 180],
  'video-to-gif': [160, 90],
  'pdf-images': size,
  'pdf-screenshot': [450, 338],
  'pdf-to-images': [450, 338],
  'pdf-to-jpg': [450, 338],
  'pdf-to-png': [450, 338],
  'pdf-to-webp': [450, 338],
};
const imageExtensions = /\.(?:png|webp|jpe?g|gif|avif|ico)$/i;
const same = new Set([
  'image-convert',
  'png-to-png',
  'gif-to-png',
  'bmp-to-png',
  'jpg-to-png',
  'webp-to-png',
  'avif-to-png',
  'remove-metadata',
  'exif-remover',
]);
const decor = new Set([
  'add-caption',
  'add-text-to-image',
  'meme-generator',
  'image-watermark',
  'photo-editor',
]);
const filters = new Set([
  'blur-image',
  'colorize-image',
  'duotone-generator',
  'edge-detection',
  'emboss-image',
  'film-grain',
  'gamma-correction',
  'halftone-generator',
  'hue-shift',
  'image-color-blindness',
  'color-blindness-simulator',
  'photo-to-sketch',
  'pixel-art-maker',
  'posterize-image',
  'sepia-filter',
  'sharpen-image',
  'solarize-image',
  'threshold-image',
  'vignette-effect',
  'image-effects',
  'image-filters',
]);
const layeredFrames = new Set([
  'browser-mockup',
  'macos-window-frame',
  'windows-window-frame',
  'laptop-mockup',
  'screenshot-studio',
  'phone-mockup',
  'image-border',
]);
const removeBackground = new Set([
  'remove-background',
  'remove-white-background',
  'signature-extractor',
  'green-screen-remover',
]);
export const imageInputs = {
  ...Object.fromEntries(
    [...removeBackground].map((id) => [
      id,
      { files: id === 'green-screen-remover' ? 'green.png' : 'cutout.png' },
    ]),
  ),
  'image-crop': { x: 30, y: 50, width: 180, height: 80 },
  'image-flip': { horizontal: false, vertical: true },
  'image-pixelate': { x: 8, y: 8, width: 96, height: 96 },
  'image-effects': { filter: 'Grayscale' },
  'image-filters': { filter: 'Invert' },
  'pixel-art-maker': { amount: 80 },
  'posterize-image': { amount: 65 },
  'threshold-image': { amount: 45 },
  'video-to-gif': { duration: 1, width: 160 },
  'video-crop': { w: 320, h: 200, x: 50, y: 40 },
};

function magick(args, bytes) {
  return execFileSync('magick', args, {
    input: bytes,
    timeout: 20000,
    maxBuffer: 24 * 1024 * 1024,
    stderr: 'pipe',
  });
}
export function imageDimensions(data) {
  const output = magick(['identify', '-quiet', '-format', '%w %h\n', '-'], data).toString().trim();
  return output.split('\n').map((dimensions) => dimensions.split(' ').map(Number));
}
function pixelData(data) {
  return magick(['-quiet', '-', '-alpha', 'on', '-colorspace', 'sRGB', '-depth', '8', 'rgba:-'], data);
}
export function pixelOf(pixels, width, x, y) {
  return [...pixels.subarray(4 * (y * width + x), 4 * (y * width + x) + 4)];
}
function sampleImage(data, x, y) {
  return [
    ...magick(
      [
        '-quiet',
        '-',
        '-crop',
        `1x1+${x}+${y}`,
        '+repage',
        '-alpha',
        'on',
        '-colorspace',
        'sRGB',
        '-depth',
        '8',
        'rgba:-',
      ],
      data,
    ).subarray(0, 4),
  ];
}
function closeColor(actual, expected, threshold = 2) {
  assert.ok(
    actual.length === 4 && actual.every((value, index) => Math.abs(value - expected[index]) <= threshold),
    'Expected color ' + expected.join(', ') + ' but saw ' + actual.join(', '),
  );
}
export async function readEntries(bytes) {
  const archive = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  try {
    const results = new Map();
    for (const entry of await archive.getEntries()) {
      if (!entry.directory)
        results.set(entry.filename, Buffer.from(await entry.getData(new Uint8ArrayWriter())));
    }
    return results;
  } finally {
    await archive.close();
  }
}
function checkIco(bytes, sizes) {
  assert.equal(bytes.readUInt16LE(2), 1);
  assert.equal(bytes.readUInt16LE(4), sizes.length);
  for (const [index, dimension] of sizes.entries()) {
    const entry = 6 + index * 16;
    const length = bytes.readUInt32LE(entry + 8);
    const offset = bytes.readUInt32LE(entry + 12);
    assert.ok(length > 0 && offset + length <= bytes.length);
    assert.deepEqual(imageDimensions(bytes.subarray(offset, offset + length)), [[dimension, dimension]]);
  }
}
export async function verifyImages(id, exports, values, fixture, origin) {
  if (!exports.length) return false;
  const { name, bytes } = exports[0];
  if (name.endsWith('.ico')) {
    const sizes = [16, 32, 48, 64, 128, 256];
    checkIco(bytes, sizes);
    assert.deepEqual(
      exports.slice(1).map((file) => imageDimensions(file.bytes)[0]),
      sizes.map((width) => [width, width]),
    );
    return true;
  }
  if (
    [
      'app-icon-generator',
      'image-split',
      'batch-images',
      'batch-resize',
      'batch-crop',
      'batch-rotate',
      'batch-convert',
      'batch-compress',
      'gif-frames',
    ].includes(id)
  ) {
    const entries = await readEntries(bytes);
    const check = (expected) => {
      assert.equal(entries.size, expected.length);
      assert.deepEqual(
        [...entries.values()].map((entry) => imageDimensions(entry)[0]),
        expected,
      );
    };
    if (id === 'app-icon-generator') check([48, 72, 96, 144, 192, 256, 512].map((width) => [width, width]));
    else if (id === 'image-split') {
      check(Array.from({ length: 4 }, () => [192, 128]));
      const original = await readFile(join(fixture, 'chart.png'));
      const tiles = [...entries.values()];
      closeColor(sampleImage(tiles[0], 20, 20), sampleImage(original, 20, 20));
      closeColor(sampleImage(tiles[3], 20, 20), sampleImage(original, 212, 148));
    } else if (id === 'gif-frames') {
      check([size, size]);
      const [first, second] = [...entries.values()];
      assert.notDeepEqual(sampleImage(first, 120, 20), sampleImage(second, 120, 20));
    } else {
      const dimensions = ['batch-images', 'batch-resize'].includes(id)
        ? [800, 533]
        : id === 'batch-rotate'
          ? [256, 384]
          : size;
      check([dimensions, dimensions]);
      assert.equal(
        [...entries.keys()].every((file) => /chart2?\./.test(file)),
        true,
      );
    }
    return true;
  }
  if (!imageExtensions.test(name)) return false;
  if (id === 'qr-generator' || id === 'wifi-qr' || id === 'vcard-qr') return false;
  const frames = imageDimensions(bytes);
  if (id === 'code-to-image') {
    // The width follows the text, so it depends on the installed font.
    assert.equal(frames[0][1], 115);
    assert.ok(frames[0][0] >= 300 && frames[0][0] <= 330, 'width ' + frames[0][0]);
    return true;
  }
  const expected = rasterSizes[id] || (id === 'webcam-photo' ? null : size);
  assert.ok(expected, id + ' has no specified raster dimensions');
  if (name.endsWith('.gif')) {
    assert.ok(frames.length >= 2);
    if (id === 'gif-maker' || id === 'gif-maker-media') {
      assert.equal(frames.length, 2);
      assert.deepEqual(frames[0], [480, 320]);
      return true;
    }
  }
  assert.deepEqual(frames[0], expected, id + ' decoded dimensions');
  for (const result of exports.slice(1)) assert.deepEqual(imageDimensions(result.bytes)[0], expected);
  if (id.startsWith('pdf-to-')) {
    assert.equal(exports.length, 3);
    const blank = pixelData(exports[1].bytes);
    assert.ok(blank.every((value) => value === 255));
    assert.notDeepEqual(pixelData(bytes), blank);
  }
  const filename = Array.isArray(values.files) ? values.files[0] : values.files;
  const source =
    filename && /\.(png|jpg|webp|bmp|avif|gif)$/i.test(filename)
      ? await readFile(join(fixture, filename))
      : null;
  if (same.has(id) && source && !['gif-to-png', 'avif-to-png'].includes(id)) {
    closeColor(sampleImage(bytes, 120, 100), sampleImage(source, 120, 100), id === 'webp-to-png' ? 8 : 2);
  }
  if (id === 'psd-to-png') {
    closeColor(sampleImage(bytes, 5, 5), [255, 0, 0, 255]);
    closeColor(sampleImage(bytes, 20, 20), [127, 0, 128, 255]);
  }
  if (id === 'image-crop') closeColor(sampleImage(bytes, 5, 5), sampleImage(source, 35, 55));
  if (id === 'image-rotate') closeColor(sampleImage(bytes, 220, 25), sampleImage(source, 25, 35));
  if (id === 'image-flip') closeColor(sampleImage(bytes, 25, 25), sampleImage(source, 25, 230));
  if (id === 'grayscale-image' || id === 'image-effects') {
    const [r, g, b] = sampleImage(bytes, 60, 80);
    assert.ok(r === g && g === b);
    const [rr, gg, bb] = sampleImage(source, 60, 80);
    assert.ok(Math.abs(r - (0.299 * rr + 0.587 * gg + 0.114 * bb)) < 3);
  }
  if (id === 'invert-image' || id === 'image-filters') {
    const expected = sampleImage(source, 80, 60).map((value, index) => (index === 3 ? 255 : 255 - value));
    closeColor(sampleImage(bytes, 80, 60), expected);
  }
  if (id === 'image-redact') {
    closeColor(sampleImage(bytes, 12, 15), [0, 0, 0, 255]);
    closeColor(sampleImage(bytes, 55, 55), sampleImage(source, 55, 55));
  }
  if (id === 'image-pixelate') {
    assert.notDeepEqual(pixelData(bytes), pixelData(source));
    closeColor(sampleImage(bytes, 190, 170), sampleImage(source, 190, 170));
  }
  if (id === 'rounded-corners' || id === 'circle-crop' || id === 'profile-picture-maker') {
    assert.equal(sampleImage(bytes, 0, 0)[3], 0);
    assert.equal(sampleImage(bytes, Math.floor(expected[0] / 2), Math.floor(expected[1] / 2))[3], 255);
  }
  if (removeBackground.has(id)) {
    assert.equal(sampleImage(bytes, 10, 10)[3], 0);
    closeColor(sampleImage(bytes, 180, 125), [0, 0, 0, 255]);
  }
  if (filters.has(id) && source)
    assert.notDeepEqual(pixelData(bytes), pixelData(source), id + ' must alter the fixture pixels');
  if (decor.has(id) && source)
    assert.notDeepEqual(pixelData(bytes), pixelData(source), id + ' must draw new pixels');
  if (layeredFrames.has(id)) assert.notDeepEqual(sampleImage(bytes, 1, 1), sampleImage(bytes, 150, 150));
  if (id === 'image-compare') closeColor(sampleImage(bytes, 40, 40), [255, 72, 95, 255]);
  if (id === 'video-frames') {
    assert.equal(exports.length, 2);
    closeColor(sampleImage(bytes, 100, 100), [0, 255, 0, 255], 8);
  }
  return true;
}
