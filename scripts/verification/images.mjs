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
const generated = [900, 550];
const rasterSizes = {
  'gif-maker-media': [480, 320],
  ...socialSizes,
  'pdf-contact-sheet': [708, 168],
  'dicom-viewer': [128, 128],
  'psd-to-png': [40, 40],
  'word-cloud-generator': [760, 440],
  'video-to-webp': [480, 270],
  'sticker-maker': [512, 512],
  'filmstrip-sheet': [1296, 556],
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
const same = new Set(['png-to-png', 'remove-metadata', 'exif-remover']);
export const imageInputs = {
  'green-screen-remover': { files: 'green.png' },
  ...Object.fromEntries(
    ['remove-background', 'remove-white-background', 'signature-extractor'].map((id) => [id, { files: 'cutout.png' }]),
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
    maxBuffer: 256 * 1024 * 1024,
    stderr: 'pipe',
  });
}
export function imageDimensions(data) {
  const output = magick(['identify', '-quiet', '-format', '%w %h\n', '-'], data).toString().trim();
  return output.split('\n').map((dimensions) => dimensions.split(' ').map(Number));
}
export function pixelData(data) {
  return magick(['-quiet', '-', '-alpha', 'on', '-colorspace', 'sRGB', '-depth', '8', 'rgba:-'], data);
}
// Compares decoded pixels. `average` is the allowed mean difference per channel, from 0 to 255.
export function samePixels(actual, wanted, average = 0, label = 'Picture') {
  const [a, b] = [actual, wanted].map((data) => (data instanceof Uint8Array && isPicture(data) ? pixelData(data) : data));
  assert.equal(a.length, b.length, label + ': number of pixels');
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  const difference = sum / a.length;
  assert.ok(difference <= average, `${label}: mean difference ${difference.toFixed(3)}, allowed ${average}`);
}
const isPicture = (data) =>
  /^(?:\x89PNG|\xff\xd8\xff|RIFF....WEBP|GIF8|BM|....ftypavi|\0\0\x01\0)/s.test(Buffer.from(data.subarray(0, 12)).toString('latin1'));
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
  if (['image-split', 'batch-images', 'gif-frames'].includes(id)) {
    const pictures = [...(await readEntries(bytes)).values()];
    const check = (expected) => assert.deepEqual(pictures.map((entry) => imageDimensions(entry)[0]), expected);
    if (id === 'image-split') {
      check(Array.from({ length: 4 }, () => [192, 128]));
      const original = await readFile(join(fixture, 'chart.png'));
      closeColor(sampleImage(pictures[0], 20, 20), sampleImage(original, 20, 20));
      closeColor(sampleImage(pictures[3], 20, 20), sampleImage(original, 212, 148));
    } else if (id === 'gif-frames') {
      check([size, size]);
      assert.notDeepEqual(sampleImage(pictures[0], 120, 20), sampleImage(pictures[1], 120, 20));
    } else check([[800, 533], [800, 533]]);
    return true;
  }
  if (!imageExtensions.test(name)) return false;
  if (id === 'qr-generator' || id === 'wifi-qr' || id === 'vcard-qr') return false;
  const expected = rasterSizes[id] || (id === 'webcam-photo' ? null : size);
  assert.ok(expected, id + ' has no specified raster dimensions');
  const frames = imageDimensions(bytes);
  if (name.endsWith('.gif')) assert.ok(frames.length >= 2);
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
  if (id === 'profile-picture-maker') {
    assert.equal(sampleImage(bytes, 0, 0)[3], 0);
    assert.equal(sampleImage(bytes, Math.floor(expected[0] / 2), Math.floor(expected[1] / 2))[3], 255);
  }
  if (id === 'video-frames') {
    assert.equal(exports.length, 2);
  }
  return true;
}
