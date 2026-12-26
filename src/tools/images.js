import { canvasOf, drawFiltered, drawSmooth, flattenCanvas, flattened, flattenPixels, imageBlob, sizeInFile } from '../shared/canvas.js';
import { nameCounter } from '../shared/file-names.js';
import { cornerMap, cornerSize, straighten } from '../shared/perspective.js';
import { readyImage, withAllShadows } from '../shared/ready-image.js';
import { rememberNote, rememberRemoved, removedNote } from '../shared/removed-notes.js';
import { text, field, files, lines, number, choice, color, toggle, tool, download, basename, bytesOf, requireFile, clamp, asHex, toBase64, asSecret, usedWith } from './schema.js';
import { checkStop, untilStopped } from '../shared/stop.js';
import { isMissingPart, needFiles, ofEngine } from '../shared/loading.js';
import { nextTurn } from '../shared/turns.js';

// These parts load with the first run that uses them, because every page loads this file.
let readImageMetadata, removeImageMetadata;
const needMetadata = async () => { ({ readImageMetadata, removeImageMetadata } = await import('../image-metadata.js')); };
let applyCube, parseCube;
const needCubeLut = async () => { ({ applyCube, parseCube } = await import('../shared/cube-lut.js')); };
let drawFrame, frameSize, isDevice;
const needFrames = async () => { ({ drawFrame, frameSize, isDevice } = await import('../shared/frames.js')); };
let isPartOnly, readSVG, svgText, withSize;
const needSvg = async () => { ({ isPartOnly, readSVG, svgText, withSize } = await import('../shared/svg.js')); };
let iconImages;
const needIcons = async () => { ({ iconImages } = await import('../shared/icons.js')); };
let contentFormat, isClear, pictureNote, pictureOf, tiffPage, tiffPages;
const needPictures = async () => { ({ contentFormat, isClear, pictureNote, pictureOf, tiffPage, tiffPages } = await import('../shared/pictures.js')); };
let compareContent, contentOnPlain;
const needLikeness = async () => { ({ compareContent, contentOnPlain } = await import('../shared/likeness.js')); };
let breather;
const needPdfText = async () => { ({ breather } = await import('../shared/pdf-text.js')); };
let flattenLayers, psdNotes, readPsdFile;
const needPsd = async () => { ({ flattenLayers, psdNotes, readPsdFile } = await import('../shared/psd.js')); };
let indexedPicture;
const needPng = async () => { ({ indexedPicture } = await import('../shared/png.js')); };
let linePieces, wrapLines;
const needTextLines = async () => { [{ linePieces }, { wrapLines }] = await Promise.all([import('../shared/social-text.js'), import('../shared/text-lines.js')]); };
let simulateVision, VISION;
const needVision = async () => { ({ simulateVision, VISION } = await import('../shared/color-vision.js')); };

export const tools = {};
const imageFiles = files('image/*,.heic,.heif,.avif,.svg,.ico');
const multiple = { ...imageFiles, multiple: true, label: 'Choose images' };
const formatField = choice('format', 'Output format', ['PNG', 'JPEG', 'WebP', 'AVIF']);
const qualityField = number('quality', 'Quality (%)', 82, { min: 1, max: 100 });
const tint = color('background', 'Background', '#ffffff');
// The largest side that canvasOf() allows.
const longestSide = 16384;
const dimensions = (width = 800, height = 600, limits = { min: 0, max: longestSide }) => [number('width', 'Width (px)', width, limits), number('height', 'Height (px)', height, limits)];
const filterChoices = ['None', 'Grayscale', 'Sepia', 'Invert', 'Duotone', 'Posterize', 'Threshold', 'Emboss', 'Edges', 'Sketch', 'Halftone', 'Pixelate', 'Colorize', 'Vignette', 'Grain', 'Blur', 'Sharpen', 'Gamma', 'Hue shift', 'Solarize', 'Protanopia', 'Deuteranopia', 'Tritanopia'];
const strength = number('amount', 'Strength (%)', 50, { min: 0, max: 100, step: 'any' });
const ink = color('ink', 'Color', '#7678ed');
const effects = [choice('filter', 'Filter', filterChoices), { ...strength, label: 'Strength (%, for Gamma 50 changes nothing)' }, { ...ink, label: 'Color (for Duotone and Colorize)' }, color('light', 'Highlight (for Duotone)', '#f8ecbe')];

export { canvasOf, imageBlob };
// Why something failed, for a sentence that names the file itself. Libraries can throw values that say nothing.
const reasonOf = error => error?.reason || error?.message || 'This file could not be read. It may be damaged.';
// Opens a picture by its content, whatever its name says. What is missing from it is remembered for the note of the tool.
export async function imageOf(file) {
  await needPictures();
  const failed = reason => Object.assign(new Error(`${file.name || 'This image'} could not be opened. ${reason}`), { reason });
  const content = await contentFormat(file);
  if (content === 'SVG' || !content && (/\.svg$/i.test(file.name || '') || file.type === 'image/svg+xml')) {
    await needSvg();
    const source = await svgText(file), clean = await readSVG(source, { still: true }), broken = isPartOnly(source);
    const { steadyDrawing } = await import('../shared/svg-frame.js'), url = URL.createObjectURL(new Blob([await steadyDrawing(withSize(clean.markup))], { type: 'image/svg+xml' }));
    try {
      const img = await readyImage(url).catch(() => { throw failed('The browser cannot draw this SVG file.'); });
      if (broken && isClear(img)) throw failed('This SVG file could not be read. It may be damaged.');
      if (broken) rememberNote(file, [removedNote(clean.removed), 'The SVG file is cut off or damaged, so a part of the picture can be missing.'].filter(Boolean).join(' '));
      else rememberRemoved(file, clean.removed);
      return await withAllShadows(img, source);
    } finally { URL.revokeObjectURL(url); }
  }
  const image = await pictureOf(file).catch(error => {
    throw isMissingPart(error) ? error : failed(reasonOf(error));
  });
  const note = pictureNote(image);
  if (note) rememberNote(file, note);
  return image;
}
// For a size that follows from the chosen pictures. `what` names the result, `advice` says how to make it smaller.
function sizedCanvas(width, height, what, advice) {
  if (shrinkToFit(width, height) < 1) throw new Error(`${what} ${Math.round(width)} × ${Math.round(height)} pixels. ${limitText}. ${advice}`);
  return canvasOf(width, height);
}
const resizeFirst = 'Make it smaller with Image Resizer first.';
export function imageCanvas(image) {
  const canvas = sizedCanvas(image.width, image.height, 'This picture has', resizeFirst);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas;
}
const ext = format => format === 'JPEG' ? 'jpg' : format.toLowerCase();
export async function imageResult(canvas, name, format = 'PNG', quality = 90, original) {
  const output = await imageBlob(canvas, format, quality);
  const { width, height } = sizeInFile(canvas.width, canvas.height, format);
  const stats = { Dimensions: `${width} × ${height}`, Bytes: output.size };
  if (original) {
    stats['Original bytes'] = original.size;
    stats['Size change'] = `${Math.round((output.size / original.size - 1) * 100)}%`;
  }
  return { stats, files: [download(`${name}.${ext(format)}`, output)], ...(width !== canvas.width || height !== canvas.height) && { note: `A WebP file can have at most 16,383 pixels per side, so the picture was saved with ${width} × ${height} instead of ${canvas.width} × ${canvas.height} pixels.` } };
}
function resize(image, { width, height, keep = true, resizeMode, scale }) {
  if (resizeMode === 'Percentage') {
    width = Math.max(1, Math.round(image.width * scale / 100));
    height = Math.max(1, Math.round(image.height * scale / 100));
    keep = false;
  }
  let w = width || (height ? Math.max(1, Math.round(image.width * height / image.height)) : image.width);
  let h = height || Math.max(1, Math.round(image.height * w / image.width));
  if (keep && width && height) {
    const scale = Math.min(w / image.width, h / image.height);
    w = Math.max(1, Math.round(image.width * scale));
    h = Math.max(1, Math.round(image.height * scale));
  }
  if (w > 16384 || h > 16384 || w * h > 64000000) throw new Error(`These settings would turn this ${image.width} × ${image.height} image into ${w} × ${h} pixels. Choose a smaller size, up to 16,384 pixels per side and 64 megapixels.`);
  const canvas = canvasOf(w, h);
  const ctx = canvas.getContext('2d');
  drawSmooth(ctx, image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
// How much a result of this size has to shrink to stay within the limits of canvasOf(). 1 when it fits.
const shrinkToFit = (width, height) => Math.min(1, 16384 / width, 16384 / height, Math.sqrt(64000000 / (width * height)));
const limitText = 'A picture can have at most 16,384 pixels per side and 64 megapixels';
// The part of the image that a crop keeps. Its preview uses this too.
// With a ratio such as '4:3' or `circle`, it is the largest part of that shape in the middle of the rectangle.
function cropArea(image, { x = 0, y = 0, width, height, circle, ratio }) {
  if (x >= image.width || y >= image.height) throw new Error('The crop starts outside the image.');
  const w = Math.min(width || image.width - x, image.width - x);
  const h = Math.min(height || image.height - y, image.height - y);
  const [across, down] = circle ? [1, 1] : String(ratio).split(':').map(Number);
  if (!(across > 0 && down > 0)) return { x, y, width: w, height: h };
  const wide = Math.max(1, Math.min(w, Math.round(h * across / down))), high = Math.max(1, Math.min(h, Math.round(w * down / across)));
  return { x: x + Math.floor((w - wide) / 2), y: y + Math.floor((h - high) / 2), width: wide, height: high };
}
function crop(image, options) {
  const { x, y, width, height } = cropArea(image, options), { circle } = options;
  const canvas = sizedCanvas(width, height, 'The cut-out part would have', 'Choose a smaller area, or make the picture smaller with Image Resizer first.');
  const ctx = canvas.getContext('2d');
  if (circle) {
    ctx.beginPath(); ctx.arc(canvas.width / 2, canvas.height / 2, canvas.width / 2, 0, Math.PI * 2); ctx.clip();
  }
  ctx.drawImage(image, x, y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
  return canvas;
}
function turn(image, { angle = 0, horizontal = false, vertical = false }) {
  const radians = angle * Math.PI / 180;
  const abs = x => Math.abs(x) < 1e-9 ? 0 : Math.abs(x);
  const canvas = sizedCanvas(Math.ceil(image.width * abs(Math.cos(radians)) + image.height * abs(Math.sin(radians))),
    Math.ceil(image.width * abs(Math.sin(radians)) + image.height * abs(Math.cos(radians))), 'The turned picture would have', resizeFirst);
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.scale(horizontal ? -1 : 1, vertical ? -1 : 1);
  ctx.drawImage(image, -image.width / 2, -image.height / 2);
  ctx.restore(); // Whatever is drawn next must not be turned.
  return canvas;
}
function framed(image, { padding, background, frame, radius, title, address }) {
  let factor = 1, width = image.width, height = image.height, size, outer;
  for (;;) {
    size = frameSize(frame, width, height);
    outer = [size.width + padding * 2, size.height + padding * 2];
    const shrink = shrinkToFit(...outer);
    if (shrink === 1) break;
    factor *= shrink * .999;
    width = Math.max(1, Math.floor(image.width * factor)); height = Math.max(1, Math.floor(image.height * factor));
  }
  const canvas = canvasOf(...outer);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.translate(padding, padding);
  drawFrame(ctx, size, factor < 1 ? resize(image, { width, height, keep: false }) : image, { radius, title, address });
  return { canvas, note: factor < 1 ? `The picture inside the frame was reduced from ${image.width} × ${image.height} to ${width} × ${height} pixels. ${limitText}.` : undefined };
}
// The same row of random numbers every time, so that a preview has the same grain as the file.
function steadyRandom(seed = 1) {
  return () => {
    seed = seed + 0x6d2b79f5 | 0;
    let value = Math.imul(seed ^ seed >>> 15, seed | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}
const rgb = value => value.match(/[a-f\d]{2}/gi).map(part => parseInt(part, 16));
function applyFilter(image, { filter, amount = 50, gamma, ink = '#7678ed', light = '#f8ecbe' }) {
  const canvas = imageCanvas(image);
  if (filter === 'None') return canvas;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const { width, height } = canvas;
  const strength = amount / 100;
  if (filter === 'Blur' || filter === 'Hue shift') {
    if (!amount) return canvas;
    ctx.clearRect(0, 0, width, height);
    drawFiltered(ctx, image, filter === 'Blur' ? `blur(${amount / 4}px)` : `hue-rotate(${Math.round(amount * 3.6)}deg)`, [0, 0], { repeatEdges: true });
    return canvas;
  }
  if (filter === 'Pixelate') {
    const small = resize(image, { width: Math.max(1, Math.round(width / Math.max(2, amount / 3))), keep: true });
    ctx.clearRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(small, 0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    return canvas;
  }
  if (filter === 'Vignette') {
    const gradient = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * .18, width / 2, height / 2, Math.hypot(width, height) * .5);
    gradient.addColorStop(0, 'transparent');
    gradient.addColorStop(1, `rgba(0,0,0,${strength})`);
    ctx.fillStyle = gradient;
    ctx.globalCompositeOperation = 'source-atop'; // Transparent parts stay transparent.
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'source-over';
    return canvas;
  }
  const pixels = ctx.getImageData(0, 0, width, height);
  const values = pixels.data;
  const original = new Uint8ClampedArray(values);
  // Outlines are found by comparing neighbours, so transparent pixels must not pass for black ones.
  if (['Emboss', 'Edges', 'Sketch'].includes(filter)) flattenPixels(original);
  const dark = rgb(ink), bright = rgb(light);
  const random = steadyRandom();
  for (let i = 0; i < values.length; i += 4) {
    const [r, g, b] = original.subarray(i, i + 3);
    const gray = r * .299 + g * .587 + b * .114;
    const step = Math.max(2, Math.round(2 + (1 - strength) * 18));
    let out;
    switch (filter) {
      case 'Grayscale': out = [gray, gray, gray]; break;
      case 'Sepia': out = [.393 * r + .769 * g + .189 * b, .349 * r + .686 * g + .168 * b, .272 * r + .534 * g + .131 * b]; break;
      case 'Invert': out = [255 - r, 255 - g, 255 - b]; break;
      case 'Colorize': case 'Duotone': out = dark.map((value, c) => value + ((filter === 'Duotone' ? bright[c] : 255) - value) * gray / 255); break;
      case 'Posterize': out = [r, g, b].map(value => Math.round(value * (step - 1) / 255) * 255 / (step - 1)); break;
      case 'Threshold': out = Array(3).fill(gray < 255 * strength ? 0 : 255); break;
      case 'Gamma': out = [r, g, b].map(value => 255 * (value / 255) ** (gamma ? 1 / gamma : 2 ** (1 - strength * 2))); break;
      case 'Solarize': out = [r, g, b].map(value => value > 255 * strength ? 255 - value : value); break;
      case 'Grain': {
        const delta = (random() - .5) * amount;
        out = [r + delta, g + delta, b + delta];
        break;
      }
      case 'Halftone': {
        const x = (i / 4) % width, y = Math.floor(i / 4 / width);
        const cell = Math.max(3, Math.round(amount / 6));
        const distance = Math.hypot((x % cell + .5) / cell - .5, (y % cell + .5) / cell - .5);
        out = Array(3).fill(distance < .72 * (1 - gray / 255) ** .7 ? 0 : 255);
        break;
      }
      case 'Emboss': case 'Sharpen': case 'Edges': case 'Sketch': {
        const x = i / 4 % width, y = Math.floor(i / 4 / width);
        const neighbor = (dx, dy, c) => {
          const at = (clamp(y + dy, 0, height - 1) * width + clamp(x + dx, 0, width - 1)) * 4;
          return original[(original[at + 3] ? at : i) + c];
        };
        out = [r, g, b].map((value, c) => {
          if (filter === 'Emboss') return 128 + neighbor(1, 1, c) - neighbor(-1, -1, c);
          const edge = value * 4 - neighbor(-1, 0, c) - neighbor(1, 0, c) - neighbor(0, -1, c) - neighbor(0, 1, c);
          return filter === 'Sharpen' ? value + strength * edge : filter === 'Edges' ? Math.abs(edge) : 255 - Math.abs(edge) * 1.8;
        });
        break;
      }
      default: out = [r, g, b];
    }
    for (let c = 0; c < 3; c++) values[i + c] = out[c];
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
// The same with the names of color vision forms as filters
async function filtered(image, values) {
  await needVision();
  if (!Object.hasOwn(VISION, values.filter)) return applyFilter(image, values);
  const canvas = imageCanvas(image), ctx = canvas.getContext('2d', { willReadFrequently: true });
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  simulateVision(pixels.data, values.filter);
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
// Runs `work` for every file and goes on when one fails. Returns [name, reason] rows for the failed files. Ends before
// the next file when `signal` is aborted.
async function eachImage(selected, progress, work, signal) {
  const failed = [];
  for (const [i, file] of selected.entries()) {
    checkStop(signal);
    progress?.(i);
    try { await work(file, i); }
    catch (error) {
      if (isMissingPart(error)) throw error;
      failed.push([file.name, reasonOf(error)]);
    }
  }
  checkStop(signal);
  if (failed.length === selected.length) throw new Error(failed.length === 1 ? failed[0].join(': ') : `None of the ${failed.length} images could be processed. ` + failed.map(row => row.join(': ')).join(' '));
  return failed;
}
const withFailures = (result, failed) => failed.length ? {
  ...result,
  stats: { ...result.stats, 'Not processed': failed.length },
  table: { headers: ['Not processed', 'Reason'], rows: failed },
  note: [`${failed.length} of the images could not be processed and ${failed.length === 1 ? 'is' : 'are'} missing from the result. The table names ${failed.length === 1 ? 'it' : 'them'}.`, result.note].filter(Boolean).join(' '),
} : result;
// For tools that need every file: the error says which one cannot be read.
async function namedImage(file, signal) {
  checkStop(signal);
  try { return await imageOf(file); }
  catch (error) { throw isMissingPart(error) ? error : new Error(`${file.name}: ${reasonOf(error)}`); }
}
// The `upgrade` option of a tool turns values that version 1.1.0 stored into today's. currentValues() in
// page-parts.js calls it for those only. Recipe steps hold only the fields that the user changed, all others hold every
// field. A value that is only the default of 1.1.0 becomes today's default, and fields that 1.1.0 did not have are filled in
// to give the same result.
const newDefaults = (values, pairs) => ({ ...values, ...Object.fromEntries(Object.entries(pairs).filter(([id, [before]]) => values[id] === before).map(([id, [, now]]) => [id, now])) });
// Version 1.1.0 had one form for all tools that join pictures.
const isWholeLayout = values => ['layout', 'columns', 'cell', 'gap'].every(id => id in values);
function imageTool(id, description, transform, fields = [], output = 'PNG', options = {}) {
  tools[id] = tool(description, [imageFiles, ...fields], async values => {
    const file = requireFile(values.files, 'source image');
    const image = await imageOf(file);
    try {
      const made = await transform(image, values);
      const result = await imageResult(made.canvas || made, basename(file.name) + '-localkit', values.format || output, values.quality ?? 90, file);
      return { ...result, note: [made.note, result.note].filter(Boolean).join(' ') || undefined };
    } finally { image.close?.(); }
  }, options);
}

imageTool('image-convert', 'Save an image, also an iPhone HEIC photo, as PNG, JPEG, WebP or AVIF.', imageCanvas, [formatField, qualityField]);
for (const [id, format, about] of [
  ['jpg-to-png', 'PNG', 'Turn a JPEG photo into a PNG file.'],
  ['png-to-jpg', 'JPEG', 'Turn a PNG image into a JPEG file with adjustable quality.'],
  ['jpg-to-webp', 'WebP', 'Turn a JPEG photo into a WebP file for web pages, which is usually smaller.'],
  ['png-to-webp', 'WebP', 'Turn a PNG image into a WebP file for web pages, which is usually smaller.'],
  ['webp-to-jpg', 'JPEG', 'Turn a WebP image into a JPEG file that every program opens.'],
  ['webp-to-png', 'PNG', 'Turn a WebP image into a PNG file.'],
  ['avif-to-jpg', 'JPEG', 'Turn an AVIF image into a JPEG file that every program opens.'],
  ['avif-to-png', 'PNG', 'Turn an AVIF image into a PNG file.'],
  ['bmp-to-png', 'PNG', 'Turn a Windows bitmap (BMP) into a smaller PNG file without loss.'],
  ['gif-to-png', 'PNG', 'Save the first frame of a GIF as a still PNG image.'],
  ['svg-to-png', 'PNG', 'Turn an SVG drawing into a PNG picture and keep transparent areas.'],
]) imageTool(id, about, imageCanvas, format === 'PNG' ? [] : [qualityField], format);
imageTool('image-compress', 'Make the file size of an image smaller by choosing its format and quality.', imageCanvas, [{ ...formatField, value: 'WebP' }, qualityField]);
imageTool('image-optimizer', 'Save a compact WebP optimized for the web.', imageCanvas, [qualityField], 'WebP');
for (const [id, about] of Object.entries({
  'remove-metadata': 'Delete EXIF, GPS place and other metadata from JPEG, PNG and WebP photos without loss of quality.',
  'exif-remover': 'Delete camera, date and GPS data from JPEG, PNG and WebP photos without losing quality.',
})) {
  tools[id] = tool(about, [
    files('image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp', true, 'Choose images'),
  ], async ({ files: selected }, { signal } = {}) => {
    await needMetadata();
    requireFile(selected, 'JPEG, PNG or WebP image');
    const cleaned = [], repaired = [];
    let removed = 0;
    const failed = await eachImage(selected, null, async file => {
      const result = await removeImageMetadata(file);
      removed += result.removed;
      if (result.repaired) repaired.push(file.name);
      const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[result.blob.type];
      cleaned.push(download(basename(file.name) + '-clean.' + extension, result.blob));
    }, signal);
    return withFailures({
      stats: { Images: cleaned.length, 'Metadata blocks removed': removed },
      files: cleaned,
      note: 'Image data and the rotation of photos are preserved.' + (repaired.length ? ` Cut-off end repaired: ${repaired.join(', ')}.` : ''),
    }, failed);
  });
}
const widthHeight = [...dimensions(800, 0), toggle('keep', 'Preserve aspect ratio', true)];
const resizeFields = [
  choice('resizeMode', 'Resize by', ['Pixels', 'Percentage']),
  ...widthHeight,
  number('scale', 'Scale (%) in percentage mode', 50, { min: .1, max: 1600, step: 'any' }),
];
const cropFields = [number('x', 'Left (px)', 0, { min: 0 }), number('y', 'Top (px)', 0, { min: 0 }), ...dimensions(0, 0, { min: 0 })]; // cropArea() and coveredArea() keep the area inside the picture.
const rotateFields = [number('angle', 'Rotation (degrees)', 90, { min: -360, max: 360, step: 'any' }), toggle('horizontal', 'Flip horizontally'), toggle('vertical', 'Flip vertically')];
imageTool('image-resize', 'Resize by pixels or percentage with optional aspect ratio lock.', resize, resizeFields);
imageTool('image-crop', 'Crop an image to a rectangular region in pixels.', crop, cropFields);
imageTool('circle-crop', 'Crop a circular avatar with transparent corners.', (image, options) => crop(image, { ...options, circle: true }), cropFields);
imageTool('image-rotate', 'Rotate an image and optionally mirror either axis.', turn, rotateFields);
imageTool('image-flip', 'Flip an image horizontally or vertically.', turn, [{ ...rotateFields[1], value: true }, rotateFields[2]]);
imageTool('image-transform', 'Rotate, flip and resize one image in one export.', (image, options) => resize(turn(image, options), options), [...rotateFields, ...widthHeight]);
const frameFields = [number('padding', 'Frame padding (px)', 32, { min: 0, max: 500 }), number('radius', 'Corner radius (px)', 16, { min: 0, max: 300 }), { ...tint, value: '#333e4b' }];
const deviceFields = [frameFields[0], { ...frameFields[1], label: 'Screen corner radius (px, 0 for the usual rounding)', value: 0 }, frameFields[2], field('title', 'Name on the device (optional)')];
const windowTitle = field('title', 'Window title', 'Preview'), address = field('address', 'Address', 'https://example.com');
// The defaults of version 1.1.0 were made for a window bar.
const deviceUpgrade = values => newDefaults(values, { radius: [16, 0], title: ['Preview', ''] });
for (const [id, frame, description, fields, options] of [
  ['browser-mockup', 'Browser', 'Show a screenshot in a browser window with a tab and an address bar.', [...frameFields, { ...windowTitle, label: 'Tab title' }, address]],
  ['macos-window-frame', 'macOS', 'Put a macOS title bar with its three round buttons on a screenshot.', [...frameFields, windowTitle]],
  ['windows-window-frame', 'Windows', 'Put a Windows title bar with its three buttons on a screenshot.', [...frameFields, windowTitle]],
  ['phone-mockup', 'Phone', 'Show a screenshot on the screen of a phone. Wide pictures turn the phone on its side.', deviceFields, { upgrade: deviceUpgrade }],
  ['laptop-mockup', 'Laptop', 'Show a screenshot on the screen of a laptop.', deviceFields, { upgrade: deviceUpgrade }],
  ['image-border', 'Image', 'Put a colored margin around an image and round its corners.', frameFields],
]) imageTool(id, description, async (image, values) => { await needFrames(); return framed(image, { ...values, frame }); }, fields, 'PNG', options);
imageTool('screenshot-studio', 'Put a screenshot in a browser, a window, a phone or a laptop on a colored backdrop.',
  async (image, values) => { await needFrames(); return framed(image, { ...values, radius: isDevice(values.frame) ? 0 : values.radius }); },
  [choice('frame', 'Frame', [['Browser', 'Browser'], ['macOS', 'macOS window'], ['Windows', 'Windows window'], ['Phone', 'Phone'], ['Laptop', 'Laptop'], ['Image', 'No frame']]),
    frameFields[0], { ...frameFields[1], label: 'Corner radius of windows (px)' }, frameFields[2], { ...windowTitle, label: 'Title' }, { ...address, label: 'Address (for Browser)' }]);
imageTool('rounded-corners', 'Round image corners and preserve transparent edges.', (image, { radius }) => {
  const canvas = sizedCanvas(image.width, image.height, 'This picture has', resizeFirst);
  const ctx = canvas.getContext('2d');
  ctx.beginPath(); ctx.roundRect(0, 0, canvas.width, canvas.height, radius); ctx.clip(); ctx.drawImage(image, 0, 0);
  return canvas;
}, [number('radius', 'Radius (px)', 20, { min: 0 })]);
for (const [id, about] of Object.entries({
  'image-filters': 'Choose one of 22 filters, from grayscale and blur to halftone, and set its strength.',
  'image-effects': 'Give an image an effect such as sketch, duotone, film grain, vignette or solarize.',
})) imageTool(id, about, filtered, effects);
for (const [id, filter, about] of [
  ['grayscale-image', 'Grayscale', 'Turn a color photo into a black and white one with all shades of gray.'],
  ['sepia-filter', 'Sepia', 'Give a photo the brown tones of an old print.'],
  ['invert-image', 'Invert', 'Turn an image into its negative: black becomes white and every color its opposite.'],
  ['duotone-generator', 'Duotone', 'Redraw a photo in two colors: one for the shadows and one for the highlights.'],
  ['posterize-image', 'Posterize', 'Reduce the shades of each color channel for flat areas like on a screen print.'],
  ['threshold-image', 'Threshold', 'Turn every pixel pure black or pure white, depending on an adjustable brightness limit.'],
  ['emboss-image', 'Emboss', 'Make an image look like a raised gray relief.'],
  ['edge-detection', 'Edges', 'Show the outlines of an image as bright lines on black.'],
  ['photo-to-sketch', 'Sketch', 'Turn a photo into a drawing with dark lines on white paper.'],
  ['halftone-generator', 'Halftone', 'Redraw an image with black dots of different size, like a newspaper print.'],
  ['colorize-image', 'Colorize', 'Tint a whole image in the shades of one color of your choice.'],
  ['vignette-effect', 'Vignette', 'Darken the corners and edges of a photo and leave its center bright.'],
  ['film-grain', 'Grain', 'Add fine random noise to a photo so that it looks like analog film.'],
  ['blur-image', 'Blur', 'Make a whole image soft and out of focus with adjustable strength.'],
  ['sharpen-image', 'Sharpen', 'Make the edges in a slightly blurry photo look crisper.'],
  ['hue-shift', 'Hue shift', 'Turn all colors of an image around the color wheel, such as red to green.'],
  ['solarize-image', 'Solarize', 'Turn only the bright parts of a photo into their negative, like a darkroom effect.'],
  ['pixel-art-maker', 'Pixelate', 'Turn a whole image into large blocks that look like pixel art.'],
]) imageTool(id, about, (image, values) => applyFilter(image, { ...values, filter }),
  ['Grayscale', 'Sepia', 'Invert', 'Emboss', 'Edges', 'Sketch'].includes(filter) ? [] : filter === 'Colorize' ? [ink] : filter === 'Duotone' ? [ink, { ...effects[3], label: 'Highlight' }] : [strength]);
imageTool('gamma-correction', 'Brighten or darken the middle tones of a photo. Black and white stay as they are.', (image, { gamma }) => applyFilter(image, { filter: 'Gamma', gamma }),
  [number('gamma', 'Gamma (1 changes nothing, more brightens, less darkens)', 1.5, { min: .1, max: 5, step: 'any' })], 'PNG', {
    // Version 1.1.0 had a strength from 0 to 100, with 50 for no change.
    upgrade: ({ amount, ...rest }) => amount == null || 'gamma' in rest ? rest : { ...rest, gamma: Math.round(2 ** (amount / 50 - 1) * 1000) / 1000 },
  });
for (const [id, about] of Object.entries({
  'image-color-blindness': 'Show how an image looks to people with protanopia, deuteranopia or tritanopia.',
  'color-blindness-simulator': 'Show a picture as people with red, green or blue color blindness see it.',
})) imageTool(id, about, filtered, [choice('filter', 'Simulation', ['Protanopia', 'Deuteranopia', 'Tritanopia'])]);
// Breaks a text into lines for a box, and makes the letters smaller until the lines fit into its height. A single word that is
// too wide makes them smaller too, down to half the size, before it is cut. Leaves the font set. `whole` is false when the text
// does not fit into the box even then. `lines` holds those that fit, or the first one, and `cut` is true when others are left
// out. `own` gives the height that the lines need besides the steps from one to the next.
export function fitText(ctx, fontOf, text, wanted, width, height, lineHeight = 1.22, own = size => size * lineHeight) {
  const words = linePieces(text).filter(piece => piece.trim());
  const at = (size, most) => {
    ctx.font = fontOf(size);
    const measure = part => ctx.measureText(part).width;
    const lines = wrapLines(text, Math.max(1, width), measure, most), high = own(size, lines), room = Math.floor((height - high) / (size * lineHeight) + 1 + 1e-6);
    return { size, lines, high, room, whole: lines.length <= room && (size <= wanted / 2 || words.every(word => measure(word) <= width)) };
  };
  // What does not fit in the smallest letters needs no other size.
  const smallest = text.length > 10000 && wanted > 4 ? at(4, Math.ceil(Math.max(0, height) / (4 * lineHeight)) + 4) : null;
  let found = smallest && !smallest.whole ? smallest : at(wanted), tooLarge = wanted;
  while (!found.whole && found.size > 4) {
    const { size, lines, high, room } = found;
    tooLarge = size;
    // Letters of half the size need a quarter of the room, so a long text comes close to its size at once.
    // Where not even one line fits, the height says how large it can be.
    found = at(Math.max(4, size * (room > 0 ? Math.min(.95, 1.05 * Math.sqrt(room / lines.length)) : Math.min(.99, height / high))));
  }
  // The last step can be too long, above all for a single word. The largest size that fits lies between the last two.
  while (found.whole && tooLarge - found.size > Math.max(.5, found.size / 50)) {
    const next = at((found.size + tooLarge) / 2);
    if (next.whole) found = next; else tooLarge = next.size;
  }
  const { size, lines, room, whole } = found, shown = whole ? lines : lines.slice(0, Math.max(1, room));
  ctx.font = fontOf(size);
  return { size, lines: shown, whole, cut: shown.length < lines.length };
}
async function caption(image, { caption, position = 'Bottom', ink: color = '#ffffff', fontSize = 42, opacity = 100 }) {
  const canvas = imageCanvas(image);
  const ctx = canvas.getContext('2d');
  await needTextLines();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  const step = 1.22, outline = px => Math.max(1, px / 15);
  // Where the ink of the lines begins and ends, seen from the upper edge of the first line. Dots and accents on capital
  // letters stand above that edge.
  const inkOf = (px, rows) => rows.reduce((ink, row, i) => {
    const { actualBoundingBoxAscent: up, actualBoundingBoxDescent: down } = ctx.measureText(row), at = i * px * step;
    return { from: Math.min(ink.from, at - up - outline(px) / 2), to: Math.max(ink.to, at + down + outline(px) / 2) };
  }, { from: rows.length ? Infinity : 0, to: 0 });
  const own = (px, rows) => { const { from, to } = inkOf(px, rows); return to - from - (rows.length - 1) * px * step; };
  // The space around the text gives way before the letters become smaller.
  const usual = Math.min(Math.max(10, fontSize / 3), canvas.width / 4, canvas.height / 4), least = Math.min(usual, Math.max(2, Math.min(canvas.width, canvas.height) * .04));
  const within = space => fitText(ctx, px => `bold ${px}px system-ui`, caption, fontSize, canvas.width - space * 2, canvas.height - space * 2, step, own);
  let inset = usual, fitted = within(inset);
  if (fitted.size < fontSize) fitted = within(inset = least);
  const { size, lines: rows, whole, cut } = fitted;
  const height = rows.length * size * step, ink = inkOf(size, rows), edge = Math.min(least, Math.max(2, size / 15));
  // On a low picture only the ink counts, and not the free room above and below the letters.
  const tight = height + usual * 2 > canvas.height, [from, to] = tight ? [ink.from, ink.to] : [0, height];
  if (tight) inset = least;
  const top = Math.max(edge - ink.from, Math.min(canvas.height - edge - ink.to,
    position === 'Top' ? inset - from : position === 'Center' ? (canvas.height - from - to) / 2 : canvas.height - inset - to));
  ctx.globalAlpha = opacity / 100;
  ctx.fillStyle = color;
  ctx.lineWidth = outline(size);
  ctx.strokeStyle = '#000';
  rows.forEach((row, i) => {
    ctx.strokeText(row, canvas.width / 2, top + i * size * step);
    ctx.fillText(row, canvas.width / 2, top + i * size * step);
  });
  const note = cut ? 'The text is too long for this picture, so its end is missing.' : !whole ? 'This picture is too low for a text that can be read.' : size < fontSize ? `The text was made smaller, from ${fontSize} to ${Math.max(1, Math.round(size))} px, so that it fits on the picture.` : undefined;
  return { canvas, note, smaller: size < fontSize, whole, cut };
}
// For tools that have nothing to do without a text
const needText = (text, message) => { if (!text?.trim()) throw new Error(message); };
const captionFields = [text('caption', 'Text'), choice('position', 'Position', ['Bottom', 'Top', 'Center']), color('ink', 'Text color', '#ffffff'), number('fontSize', 'Text size', 42, { min: 5, max: 512 }), number('opacity', 'Opacity (%)', 100, { min: 1, max: 100, step: 'any' })];
for (const [id, about] of Object.entries({
  'image-watermark': 'Print a copyright notice, a name or another text on an image, with adjustable opacity.',
  'meme-generator': 'Put white text with a black outline on a picture for a joke or reaction.',
  'add-caption': 'Write a line or a paragraph at the bottom, center or top of an image.',
  'add-text-to-image': 'Write your own text on an image and choose its color, size, position and opacity.',
})) imageTool(id, about, (image, values) => {
  needText(values.caption, id === 'image-watermark' ? 'Enter the watermark text.' : 'Enter the text for the image.');
  return caption(image, values);
}, captionFields);
const photoLayers = [
  { ...multiple, id: 'layers', label: 'Add overlay images (optional)' },
  number('layerX', 'Overlay left (px)', 20, { min: 0 }), number('layerY', 'Overlay top (px)', 20, { min: 0 }),
  number('layerWidth', 'Overlay width (px, 0 for original)', 0, { min: 0, max: longestSide }),
  number('layerOpacity', 'Overlay opacity (%)', 100, { min: 0, max: 100, step: 'any' }),
];
const photoAdjust = [
  number('brightness', 'Brightness (%)', 100, { min: 0, max: 250, step: 'any' }),
  number('contrast', 'Contrast (%)', 100, { min: 0, max: 250, step: 'any' }),
  number('saturation', 'Saturation (%)', 100, { min: 0, max: 300, step: 'any' }),
];
const photoShape = [
  choice('shape', 'Annotation shape', ['None', 'Rectangle', 'Ellipse', 'Line']),
  number('shapeX', 'Annotation left', 30, { min: 0 }), number('shapeY', 'Annotation top', 30, { min: 0 }),
  number('shapeWidth', 'Annotation width', 110, { min: 1 }), number('shapeHeight', 'Annotation height', 70, { min: 1 }),
  color('shapeInk', 'Annotation color', '#ef6f62'), number('stroke', 'Annotation line width', 4, { min: 1, max: 50 }),
];
async function editPhoto(image, values) {
  const { besideArea } = await import('../shared/place.js'), notes = [];
  let result = values.x || values.y || values.cropWidth || values.cropHeight ? crop(image, { x: values.x, y: values.y, width: values.cropWidth, height: values.cropHeight }) : imageCanvas(image);
  if (values.angle || values.horizontal || values.vertical) result = turn(result, values);
  if (values.width || values.height) result = resize(result, values);
  if ([values.brightness, values.contrast, values.saturation].some(value => value !== 100)) {
    const adjusted = canvasOf(result.width, result.height);
    const context = adjusted.getContext('2d');
    drawFiltered(context, result, `brightness(${values.brightness}%) contrast(${values.contrast}%) saturate(${values.saturation}%)`);
    result = adjusted;
  }
  if (values.filter !== 'None') result = await filtered(result, values);
  const ctx = result.getContext('2d');
  ctx.save();
  ctx.globalAlpha = values.layerOpacity / 100;
  for (const layer of values.layers) {
    const overlay = await imageOf(layer);
    try {
      const scale = values.layerWidth ? values.layerWidth / overlay.width : 1;
      const beside = besideArea({ x: values.layerX, y: values.layerY }, result, { area: 'the picture', unit: 'pixels', names: ['Overlay left', 'Overlay top'] });
      if (beside) { notes.push(`${beside} ${values.layers.length > 1 ? 'The overlays were' : 'The overlay was'} not added.`); break; }
      drawSmooth(ctx, overlay, values.layerX, values.layerY, overlay.width * scale, overlay.height * scale);
    } finally { overlay.close?.(); }
  }
  ctx.restore();
  if (values.shape !== 'None') {
    const { shape, shapeX: x, shapeY: y, shapeWidth: width, shapeHeight: height, shapeInk, stroke } = values;
    const beside = besideArea({ x, y }, result, { area: 'the picture', unit: 'pixels', names: ['Annotation left', 'Annotation top'], reach: stroke / 2 });
    if (beside) notes.push(`${beside} The annotation was not added.`);
    ctx.beginPath();
    ctx.strokeStyle = shapeInk;
    ctx.lineWidth = stroke;
    if (shape === 'Rectangle') ctx.rect(x, y, width, height);
    else if (shape === 'Ellipse') ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, 2 * Math.PI);
    else { ctx.moveTo(x, y); ctx.lineTo(x + width, y + height); }
    ctx.stroke();
  }
  if (values.caption) {
    const written = await caption(result, { ...values, ink: '#ffffff' });
    result = written.canvas;
    notes.push(written.note);
  }
  return { canvas: result, note: notes.filter(Boolean).join(' ') || undefined };
}
imageTool('photo-editor', 'Crop, rotate, flip, adjust colors, add layers and annotate an image before export.', editPhoto,
  [...rotateFields.map(field => ({ ...field, value: field.id === 'angle' ? 0 : field.value })), ...dimensions(0, 0), toggle('keep', 'Preserve aspect ratio', true),
    ...cropFields.slice(0, 2), number('cropWidth', 'Crop width (px)', 0, { min: 0 }), number('cropHeight', 'Crop height (px)', 0, { min: 0 }),
    ...photoAdjust, ...effects, ...photoLayers, ...photoShape, ...captionFields.filter(field => field.id !== 'ink'), formatField, qualityField]);
tools['photo-editor'].preview = async values => {
  const image = await imageOf(requireFile(values.files, 'source image'));
  try {
    const { canvas, note } = await editPhoto(image, values);
    // A JPEG has no transparent parts, so the preview shows the white that the file gets.
    return { canvas: values.format === 'JPEG' ? flattened(canvas) : canvas, note: [note, 'Preview only. Run the tool to download the image.'].filter(Boolean).join(' ') };
  }
  finally { image.close?.(); }
};
// The picture with everything outside the chosen area darkened. main.js calls paint() while the area is dragged.
const sourcePreview = (image, area, circle) => {
  const { width: srcW, height: srcH } = image; // The image is closed before paint() is called again.
  // Small pictures are enlarged, or the handles would cover them.
  const longest = Math.max(srcW, srcH);
  const scale = longest < 240 ? Math.floor(480 / longest) : Math.min(1, 900 / srcW, 16384 / srcH);
  const canvas = canvasOf(Math.max(1, Math.round(srcW * scale)), Math.max(1, Math.round(srcH * scale)));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = scale < 1;
  drawSmooth(ctx, image, 0, 0, canvas.width, canvas.height);
  const plain = imageCanvas(canvas);
  const paint = area => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(plain, 0, 0);
    const [x, y, width, height] = [area.x, area.y, area.width, area.height].map(value => value * scale);
    const kept = cropArea({ width: srcW, height: srcH }, { ...area, circle });
    ctx.fillStyle = 'rgba(8,10,8,0.55)';
    ctx.beginPath();
    ctx.rect(0, 0, canvas.width, canvas.height);
    if (circle) ctx.arc((kept.x + kept.width / 2) * scale, (kept.y + kept.height / 2) * scale, kept.width / 2 * scale, 0, Math.PI * 2);
    else ctx.rect(x, y, width, height);
    ctx.fill('evenodd');
    ctx.strokeStyle = ctx.fillStyle = '#d3f578';
    ctx.lineWidth = 2;
    if (circle) { ctx.beginPath(); ctx.arc((kept.x + kept.width / 2) * scale, (kept.y + kept.height / 2) * scale, kept.width / 2 * scale, 0, Math.PI * 2); ctx.stroke(); }
    ctx.lineWidth = circle ? 1 : 2;
    ctx.strokeRect(x, y, width, height);
    for (const [hx, hy] of [[0, 0], [.5, 0], [1, 0], [1, .5], [1, 1], [.5, 1], [0, 1], [0, .5]]) ctx.fillRect(x + width * hx - 4, y + height * hy - 4, 8, 8);
    ctx.font = '12px monospace';
    ctx.fillText(`${Math.round(kept.width)}×${Math.round(kept.height)}`, x + 6, Math.max(14, y - 6));
  };
  paint(area);
  return { canvas, visual: { kind: 'crop', scale, srcW, srcH, paint } };
};
const cropPreview = (areaOf, circle) => async values => {
  const image = await imageOf(requireFile(values.files, 'source image'));
  try { return sourcePreview(image, areaOf(image, values), circle); }
  finally { image.close?.(); }
};
tools['image-crop'].preview = cropPreview(cropArea);
tools['circle-crop'].preview = cropPreview(cropArea, true);
tools['image-resize'].preview = async values => {
  const image = await imageOf(requireFile(values.files, 'source image'));
  try {
    const full = resize(image, values);
    const outScale = Math.min(1, 1200 / full.width);
    if (outScale === 1) return { canvas: full, visual: { kind: 'resize', srcW: image.width, srcH: image.height, outScale: 1 } };
    const canvas = canvasOf(Math.max(1, Math.round(full.width * outScale)), Math.max(1, Math.round(full.height * outScale)));
    drawSmooth(canvas.getContext('2d'), full, 0, 0, canvas.width, canvas.height);
    return { canvas, visual: { kind: 'resize', srcW: image.width, srcH: image.height, outScale } };
  } finally { image.close?.(); }
};
tools['image-rotate'].preview = async values => {
  const image = await imageOf(requireFile(values.files, 'source image'));
  try { return { canvas: turn(image, values), visual: { kind: 'rotate', srcW: image.width, srcH: image.height } }; }
  finally { image.close?.(); }
};
tools['image-transform'].preview = async values => {
  const image = await imageOf(requireFile(values.files, 'source image'));
  try { return { canvas: resize(turn(image, values), values), visual: { kind: 'rotate', srcW: image.width, srcH: image.height } }; }
  finally { image.close?.(); }
};
function coveredArea(image, values) {
  if (values.x >= image.width || values.y >= image.height || values.width < 1 || values.height < 1) throw new Error('Choose a rectangle inside the image.');
  // Whole pixels only, so that nothing shows through at the borders.
  const x = Math.floor(values.x), y = Math.floor(values.y);
  return { x, y, width: Math.min(image.width, Math.ceil(values.x + values.width)) - x, height: Math.min(image.height, Math.ceil(values.y + values.height)) - y };
}
for (const [id, about] of Object.entries({
  'image-redact': 'Hide a rectangular region of an image with a solid fill, pixelation or a blur.',
  'image-pixelate': 'Turn a rectangular region of an image into large pixels, or cover it with a fill or a blur.',
})) imageTool(id, about, (image, values) => {
  const { x, y, width, height } = coveredArea(image, values);
  const canvas = imageCanvas(image);
  const ctx = canvas.getContext('2d');
  const { mode, fill } = values;
  if (mode === 'Pixelate') {
    const segment = crop(image, { x, y, width, height });
    const blurred = applyFilter(segment, { filter: 'Pixelate', amount: 50 });
    ctx.clearRect(x, y, width, height);
    ctx.drawImage(blurred, x, y);
  } else if (mode === 'Blur') {
    // Only pixels of the region go into the blur, and they replace what was there.
    const segment = crop(image, { x, y, width, height });
    ctx.clearRect(x, y, width, height);
    drawFiltered(ctx, segment, `blur(${Math.max(6, Math.round(Math.min(width, height) / 6))}px)`, [x, y], { repeatEdges: true });
    return { canvas, note: 'A blur can leave large letters and shapes recognisable. To remove what is there, use Solid.' };
  } else {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, width, height);
  }
  return canvas;
}, [...cropFields.map(field => ({ ...field, value: ['width', 'height'].includes(field.id) ? 150 : 0 })), choice('mode', 'Mask', ['Solid', 'Pixelate', 'Blur'], id === 'image-pixelate' ? 'Pixelate' : 'Solid'), color('fill', 'Fill', '#000000')]);
for (const id of ['image-redact', 'image-pixelate']) tools[id].preview = cropPreview(coveredArea);
for (const [id, about] of Object.entries({
  'remove-background': 'Make one background color of an image transparent, with adjustable tolerance.',
  'remove-white-background': 'Make the white background of a logo or drawing transparent.',
  'signature-extractor': 'Take a signature from a photo or scan by making the white paper transparent.',
  'green-screen-remover': 'Make the green (or blue) backdrop of a studio shot transparent.',
})) {
  const key = id === 'green-screen-remover' ? '#00ff00' : '#ffffff';
  imageTool(id, about, (image, { key, threshold }) => {
    const canvas = imageCanvas(image);
    const ctx = canvas.getContext('2d');
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const [r, g, b] = rgb(key);
    const limit = threshold * 4.42;
    for (let i = 0; i < pixels.data.length; i += 4) {
      const distance = Math.hypot(pixels.data[i] - r, pixels.data[i + 1] - g, pixels.data[i + 2] - b);
      pixels.data[i + 3] *= Math.min(1, Math.max(0, (distance - limit * .65) / Math.max(1, limit * .35)));
    }
    ctx.putImageData(pixels, 0, 0);
    return canvas;
  }, [color('key', 'Background color', key), number('threshold', 'Tolerance (%)', 22, { min: 0, max: 100, step: 'any' })]);
}
for (const [id, about] of Object.entries({
  'image-viewer': 'Open an image, also HEIC, AVIF or SVG, and see it with its size and type.',
  'image-dimensions': 'Show the width, height, aspect ratio, type and file size of an image.',
  'image-metadata': 'Read the EXIF data of an image, such as camera, date and place, together with its size.',
  'exif-viewer': 'Show the EXIF data of a photo: camera, lens, exposure, date and GPS position.',
})) {
  tools[id] = tool(about, [imageFiles], async ({ files }) => {
    await needMetadata();
    const file = requireFile(files, 'source image');
    const image = await imageOf(file);
    try {
      const scale = Math.min(1, 1024 / image.width, longestSide / image.height);
      const [width, height] = [image.width, image.height].map(side => Math.max(1, Math.round(side * scale)));
      const canvas = resize(image, { width, height, keep: false });
      const { metadata, note } = id.includes('metadata') || id.includes('exif') ? await readImageMetadata(file) : {};
      // The figures are the result, and the picture is only a smaller view of a file that the user has.
      return { canvas, isReduced: true, stats: { Width: image.width, Height: image.height, 'Aspect ratio': (image.width / image.height).toFixed(3), Bytes: file.size, Type: file.type || 'Unknown' }, ...(metadata ? { tree: metadata } : {}), ...(note ? { note } : {}) };
    } finally { image.close?.(); }
  }, { live: id === 'image-viewer' });
}
for (const [id, about] of Object.entries({
  'color-extractor': 'List the hex codes of the main colors of an image, the most frequent one first.',
  'image-palette': 'Build a palette of up to 32 swatches from the main colors of an image.',
})) tools[id] = tool(about, [imageFiles, number('count', 'Colors', 8, { min: 1, max: 32 })], async ({ files, count }) => {
  const image = await imageOf(requireFile(files, 'source image'));
  try {
    const canvas = resize(image, { width: 96, height: 96, keep: true });
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const bins = new Map();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const key = ((data[i] >> 5) << 6) | ((data[i + 1] >> 5) << 3) | (data[i + 2] >> 5);
      const bin = bins.get(key) || [0, 0, 0, 0];
      bin[0]++; bin[1] += data[i]; bin[2] += data[i + 1]; bin[3] += data[i + 2];
      bins.set(key, bin);
    }
    const swatches = [...bins.values()].sort((a, b) => b[0] - a[0]).slice(0, count).map(([count, ...values]) => '#' + asHex(values.map(value => Math.round(value / count))));
    return { swatches, text: swatches.join('\n') };
  } finally { image.close?.(); }
});
// The average brightness on white and the average opacity of equal cells, row by row, from 0 to 255.
// Reducing a picture to a few pixels with drawImage() skips most of it, so copies in another format or size would differ.
export function cellAverages({ data, width, height }, columns, rows) {
  const spans = (count, length) => Array.from({ length: count }, (_, i) => {
    const from = i * length / count, to = (i + 1) * length / count, parts = [];
    for (let at = Math.floor(from); at < Math.min(length, Math.ceil(to)); at++) parts.push([at, Math.min(to, at + 1) - Math.max(from, at)]);
    return parts;
  });
  const across = spans(columns, width), gray = [], opacity = [];
  for (const down of spans(rows, height)) for (const part of across) {
    let light = 0, solid = 0, area = 0;
    for (const [y, tall] of down) for (const [x, wide] of part) {
      const i = (y * width + x) * 4, weight = tall * wide, alpha = data[i + 3] / 255;
      light += weight * (alpha * (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) + 255 * (1 - alpha));
      solid += weight * data[i + 3];
      area += weight;
    }
    gray.push(light / area); opacity.push(solid / area);
  }
  return { gray, opacity };
}
// The pixels of a picture for cellAverages(). It is made smaller only as far as the speed needs it, because browsers round each step.
export function pixelsToCompare(image) {
  const scale = Math.min(1, 1024 / Math.max(image.width, image.height));
  const ctx = canvasOf(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale))).getContext('2d');
  drawSmooth(ctx, image, 0, 0, ctx.canvas.width, ctx.canvas.height);
  return ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height);
}
tools['phash-duplicates'] = tool('Find groups of photos that look nearly the same, even after resizing or saving again.', [multiple], async ({ files: list }, { signal, progress } = {}) => {
  await Promise.all([needLikeness(), needPdfText()]);
  requireFile(list, 'photo');
  const entries = [];
  const failed = await eachImage(list, i => progress?.(`Reading image ${i + 1} of ${list.length}…`), async file => {
    const bitmap = await imageOf(file);
    const pixels = pixelsToCompare(bitmap), { gray, opacity } = cellAverages(pixels, 9, 8);
    bitmap.close?.();
    // Differences of up to one level are noise from saving or resizing.
    const higher = (cells, from, to) => {
      let bits = 0n;
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (cells[y * 9 + x + from] - cells[y * 9 + x + to] > 1) bits |= 1n << BigInt(63 - (y * 8 + x));
      return bits;
    };
    // Pictures with transparent parts must also have a similar outline.
    entries.push({ name: file.name, hash: higher(gray, 0, 1), left: higher(opacity, 1, 0), right: higher(opacity, 0, 1), content: contentOnPlain(pixels) });
  }, signal);
  const distance = (a, b) => { let x = a ^ b, count = 0; while (x) { count += Number(x & 1n); x >>= 1n; } return count; };
  const close = (a, b) => {
    const apart = distance(a.hash, b.hash), solid = a.content?.solid && b.content?.solid;
    if (apart > (solid ? 12 : 16) || distance(a.left, b.left) + distance(a.right, b.right) > 6) return false;
    // A margin cut off or added moves the content across the cells of the hash. Content that is certainly the same may differ more.
    if (apart > 6) return Boolean(a.content && b.content) && compareContent(a.content, b.content, true) > 0;
    // Without a plain ground there is only the hash. A blank page is none of those pictures.
    if (!a.content || !b.content) return !a.content?.blank && !b.content?.blank;
    return solid || compareContent(a.content, b.content) === 0;
  };
  // The picture that is like the most others starts a group with them, whatever the order of the files is.
  const pause = breather(signal), alike = entries.map(() => new Set());
  for (const [i, entry] of entries.entries()) {
    progress?.(`Comparing image ${i + 1} of ${entries.length}…`);
    for (let j = i + 1; j < entries.length; j++) {
      await pause();
      if (close(entry, entries[j])) { alike[i].add(j); alike[j].add(i); }
    }
  }
  const first = (i, j) => alike[j].size - alike[i].size || (entries[i].hash === entries[j].hash ? entries[i].name.localeCompare(entries[j].name) : entries[i].hash < entries[j].hash ? -1 : 1) || i - j;
  const groups = [], open = new Set([...entries.keys()].filter(i => alike[i].size));
  while (open.size) {
    await pause();
    const [middle] = [...open].reduce((best, i) => first(i, best[0]) < 0 ? [i] : best, [open.values().next().value]);
    const group = [middle, ...alike[middle]].sort((i, j) => i - j);
    groups.push(group);
    for (const i of group) {
      open.delete(i);
      for (const j of alike[i]) { alike[j].delete(i); if (!alike[j].size) open.delete(j); }
    }
  }
  groups.sort((one, other) => one[0] - other[0]).forEach((group, i) => { groups[i] = group.map(j => entries[j]); });
  const rows = groups.flatMap((group, gi) => group.map(entry => [`Similar ${gi + 1}`, entry.name, entry.hash.toString(16).padStart(16, '0')]));
  return { stats: { Images: entries.length, ...failed.length && { 'Not read': failed.length }, Groups: groups.length, Duplicates: groups.reduce((sum, g) => sum + g.length - 1, 0) }, table: rows.length ? { headers: ['Group', 'File', 'dHash'], rows } : undefined, text: groups.length ? groups.map((group, i) => `Group ${i + 1}:\n` + group.map(entry => '  ' + entry.name).join('\n')).join('\n') : 'No near-duplicate images found.',
    ...failed.length && { note: `Not compared, because ${failed.length === 1 ? 'this file' : 'these files'} could not be read: ${failed.map(([name]) => name).join(', ')}.` } };
});
// Two pictures to compare. The first one is closed when the second one cannot be opened.
async function imagePair(first, second) {
  const image = await imageOf(first);
  try { return [image, await imageOf(second)]; }
  catch (error) { image.close?.(); throw error; }
}
tools['image-compare'] = tool('Mark every pixel that differs between two images and count the differing pixels.', [imageFiles, { ...imageFiles, id: 'other', label: 'Choose comparison image' }], async ({ files, other }) => {
  const [before, after] = await imagePair(requireFile(files, 'first image'), requireFile(other, 'second image'));
  try {
    const base = imageCanvas(before);
    const changed = resize(after, { width: base.width, height: base.height, keep: false });
    const ctx = base.getContext('2d');
    const first = ctx.getImageData(0, 0, base.width, base.height);
    const second = changed.getContext('2d').getImageData(0, 0, base.width, base.height);
    let different = 0;
    for (let i = 0; i < first.data.length; i += 4) {
      const delta = first.data.slice(i, i + 4).some((value, channel) => value !== second.data[i + channel]);
      if (delta) different++;
      first.data[i] = delta ? 255 : 20; first.data[i + 1] = delta ? 72 : 30; first.data[i + 2] = delta ? 95 : 20; first.data[i + 3] = 255;
    }
    ctx.putImageData(first, 0, 0);
    return { ...await imageResult(base, 'difference'), stats: { 'Different pixels': different, Total: base.width * base.height }, note: 'The comparison image is scaled to the dimensions of the first image.' };
  } finally { before.close?.(); after.close?.(); }
});

async function zipBlobs(items) {
  const { packageFiles } = await import('./files.js');
  return packageFiles(items, 'images');
}
for (const [id, op, about] of [
  ['batch-images', 'Resize and convert', 'Resize many images and change their format in one step, and download them in a ZIP archive.'],
  ['batch-resize', 'Resize', 'Resize many images at once by pixels or percentage and download them in a ZIP archive.'],
  ['batch-convert', 'Convert', 'Convert many images at once to PNG, JPEG, WebP or AVIF and download them in a ZIP archive.'],
  ['batch-compress', 'Compress', 'Make the files of many images smaller at once and download them in a ZIP archive.'],
  ['batch-rotate', 'Rotate', 'Rotate or mirror many images at once and download them in a ZIP archive.'],
  ['batch-crop', 'Crop', 'Crop a set of images to a rectangle or to an aspect ratio and download a ZIP archive.'],
]) {
  const fields = op.startsWith('Resize') ? resizeFields : op === 'Rotate' ? rotateFields : op === 'Crop' ? [choice('ratio', 'Aspect ratio', ['Any', '1:1', '4:3', '3:2', '16:9', '3:4', '2:3', '9:16']), ...cropFields] : [];
  tools[id] = tool(about, [multiple, ...fields, op === 'Compress' ? { ...formatField, value: 'WebP' } : formatField, qualityField], async (values, { signal, progress }) => {
    requireFile(values.files, 'source image');
    const items = [];
    let before = 0, after = 0;
    const failed = await eachImage(values.files, i => progress(`Processing image ${i + 1} of ${values.files.length}…`), async file => {
      const image = await imageOf(file);
      try {
        const output = op.startsWith('Resize') ? resize(image, values) : op === 'Rotate' ? turn(image, values) : op === 'Crop' ? crop(image, values) : imageCanvas(image);
        const result = await imageResult(output, basename(file.name), values.format, values.quality);
        items.push(result.files[0]);
        before += file.size;
        after += result.files[0].blob.size;
      } finally { image.close?.(); }
    }, signal);
    const sizes = op === 'Compress' ? { 'Original bytes': before, 'Compressed bytes': after, 'Size change': `${Math.round((after / before - 1) * 100)}%` } : {};
    return withFailures({ stats: { Images: items.length, ...sizes }, files: [await zipBlobs(items)] }, failed);
    // The default of Compress was PNG in version 1.1.0. Recipes do not store a default.
  }, op === 'Crop' ? { upgrade: values => ({ ratio: 'Any', ...values }) } : op === 'Compress' ? { upgrade: values => ({ format: 'PNG', ...values }) } : {});
}
const layoutField = (layouts, value = layouts[0]) => choice('layout', 'Layout', layouts, value);
const columnsField = number('columns', 'Grid columns', 3, { min: 1, max: 30 });
const cellField = number('cell', 'Cell size (px)', 360, { min: 16, max: 1500 });
const gapField = number('gap', 'Gap (px)', 10, { min: 0, max: 100 });
const columnsOf = (layout, columns, count) => layout === 'Vertical' ? 1 : layout === 'Horizontal' ? count : Math.min(count, columns);
// Every picture is fitted into a square cell of the same size.
async function inCells({ files, layout, columns, cell, gap, background }, { signal } = {}) {
  requireFile(files, 'source image');
  const cols = columnsOf(layout, columns, files.length);
  const rows = Math.ceil(files.length / cols);
  const canvas = sizedCanvas(cols * cell + (cols - 1) * gap, rows * cell + (rows - 1) * gap, 'The joined picture would have', 'Choose a smaller cell size, a grid or fewer pictures.');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const [i, file] of files.entries()) {
    const image = await namedImage(file, signal);
    try {
      const resized = resize(image, { width: cell, height: cell });
      ctx.drawImage(resized, (i % cols) * (cell + gap) + Math.floor((cell - resized.width) / 2), Math.floor(i / cols) * (cell + gap) + Math.floor((cell - resized.height) / 2));
    } finally { image.close?.(); }
  }
  return imageResult(canvas, 'combined');
}
for (const [id, about] of Object.entries({
  'image-combine': 'Put several images into one picture as a grid, a row or a column of equal cells.',
  'contact-sheet': 'Lay out thumbnails of many images on one overview sheet for proofs or prints.',
})) tools[id] = tool(about, [multiple, layoutField(['Grid', 'Vertical', 'Horizontal']), columnsField, cellField, gapField, tint], inCells);
// Pictures one below the other at a common width, or side by side at a common height.
async function stitched({ files, layout, size, gap, background }, { signal, progress } = {}) {
  requireFile(files, 'source image');
  const down = layout === 'Vertical';
  const open = [], sizes = [];
  try {
    let pixels = 0;
    for (const [i, file] of files.entries()) {
      progress?.(`Reading image ${i + 1} of ${files.length}…`);
      const image = await namedImage(file, signal);
      sizes.push([image.width, image.height]);
      pixels += image.width * image.height;
      // Pictures stay open for the second pass while they are small enough together.
      if (pixels > 100000000) image.close?.();
      else open[i] = image;
    }
    const wanted = size || Math.max(...sizes.map(([width, height]) => down ? width : height));
    let across = wanted, space = gap, lengths, total;
    for (;;) {
      lengths = sizes.map(([width, height]) => Math.max(1, Math.round(down ? height * across / width : width * across / height)));
      total = lengths.reduce((sum, length) => sum + length, 0) + space * (files.length - 1);
      const shrink = shrinkToFit(across, total);
      if (shrink === 1 || across === 1) break;
      across = Math.max(1, Math.floor(across * shrink));
      space = Math.round(gap * across / wanted);
    }
    const canvas = canvasOf(down ? across : total, down ? total : across);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height);
    let at = 0;
    for (const [i, file] of files.entries()) {
      const image = open[i] || await namedImage(file, signal);
      if (down) drawSmooth(ctx, image, 0, at, across, lengths[i]);
      else drawSmooth(ctx, image, at, 0, lengths[i], across);
      if (!open[i]) image.close?.();
      at += lengths[i] + space;
    }
    return { ...await imageResult(canvas, 'combined'), ...across < wanted && { note: `The images were joined at a common ${down ? 'width' : 'height'} of ${across} instead of ${wanted} pixels. ${limitText}.` } };
  } finally { for (const image of open) image?.close?.(); }
}
for (const [id, layout, description] of [
  ['screenshot-stitch-vertical', 'Vertical', 'Join screenshots one below the other at full size, without borders.'],
  ['screenshot-stitch-horizontal', 'Horizontal', 'Join images side by side at a common height, without borders.'],
]) tools[id] = tool(description, [multiple, layoutField(['Vertical', 'Horizontal', 'Grid'], layout), number('size', 'Common width or height (px, 0 for the largest image)', 0, { min: 0, max: 16384 }), { ...gapField, value: 0 }, tint, { ...columnsField, label: 'Columns (Grid only)' }, { ...cellField, label: 'Cell size (px, Grid only)' }],
  (values, context) => values.layout === 'Grid' ? inCells(values, context) : stitched(values, context),
  // A grid still looks as it did in 1.1.0, so it keeps the gap.
  { upgrade: values => values.layout === 'Grid' ? { size: 0, gap: 10, ...values } : isWholeLayout(values) ? newDefaults({ size: 0, ...values }, { gap: [10, 0] }) : values });
tools['image-split'] = tool('Split an image into a grid of tiles and download them as a ZIP.', [imageFiles, number('rows', 'Rows', 2, { min: 1, max: 32 }), number('columns', 'Columns', 2, { min: 1, max: 32 })], async ({ files, rows, columns }, { signal } = {}) => {
  const image = await imageOf(requireFile(files, 'source image'));
  try {
    if (rows > image.height || columns > image.width) throw new Error('The grid is larger than the image.');
    const outputs = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
      checkStop(signal);
      const left = Math.floor(image.width * x / columns), top = Math.floor(image.height * y / rows);
      const canvas = crop(image, { x: left, y: top, width: Math.floor(image.width * (x + 1) / columns) - left, height: Math.floor(image.height * (y + 1) / rows) - top });
      outputs.push(download(`tile-${y + 1}-${x + 1}.png`, await imageBlob(canvas)));
    }
    return { files: [await zipBlobs(outputs)] };
  } finally { image.close?.(); }
});
tools['image-to-base64'] = tool('Encode an image as a data URL.', [imageFiles], async ({ files }) => {
  const file = requireFile(files, 'source image');
  if (!file.size) throw new Error(`${file.name || 'This file'} is empty, so there is nothing to encode.`);
  const url = `data:${file.type || 'application/octet-stream'};base64,${toBase64(await bytesOf(file))}`;
  await needPictures();
  const isPicture = await contentFormat(file) || await pictureOf(file).then(image => { image.close(); return true; }, error => { if (isMissingPart(error)) throw error; });
  return isPicture ? url : { text: url, note: `No picture was recognized in ${file.name || 'this file'}. The data URL holds the file as it is.` };
});
// Rows for text pictures. A browser needs very long to show the text of an extremely tall image, so above `most`
// rows it is squeezed, and then to a quarter of that, because its proportions are lost anyway.
const wantedRows = (image, columns, perColumn) => Math.max(1, Math.round(image.height / image.width * columns * perColumn));
const textRows = (image, columns, perColumn, most = 16384) => {
  const rows = wantedRows(image, columns, perColumn);
  return rows > most ? Math.ceil(most / 4) : rows;
};
const squeezedNote = (image, columns, perColumn, most = 16384) => wantedRows(image, columns, perColumn) > most ? { note: 'This image is very tall, so the picture was squeezed to fit. Use fewer columns to keep its proportions.' } : {};
tools['image-to-ascii'] = tool('Turn an image into a picture made of keyboard characters.', [imageFiles, number('width', 'Columns', 80, { min: 4, max: 250 }), toggle('invert', 'Invert brightness')], async ({ files, width, invert }) => {
  const image = await imageOf(requireFile(files, 'source image'));
  try {
    const canvas = resize(image, { width, height: textRows(image, width, .5, 5000), keep: false });
    const data = flattenPixels(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data);
    const palette = invert ? '@%#*+=-:. ' : ' .:-=+*#%@';
    const text = Array.from({ length: canvas.height }, (_, y) => Array.from({ length: canvas.width }, (_, x) => {
      const i = (y * canvas.width + x) * 4;
      return palette[Math.round((data[i] * .299 + data[i + 1] * .587 + data[i + 2] * .114) / 255 * (palette.length - 1))];
    }).join('')).join('\n');
    return { text, ...squeezedNote(image, width, .5, 5000) };
  } finally { image.close?.(); }
});

async function placeholder({ width, height, label, background, foreground }) {
  const canvas = canvasOf(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = foreground; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  await needTextLines();
  const { size, lines } = fitText(ctx, px => `bold ${px}px system-ui`, label || `${width} × ${height}`, Math.max(10, Math.round(Math.min(width, height) * .21)), width * .88, height * .94);
  lines.forEach((line, i) => ctx.fillText(line, width / 2, height / 2 + (i - (lines.length - 1) / 2) * size * 1.22));
  return canvas;
}
tools['placeholder-image'] = tool('Generate a placeholder image with custom colors and a label.', [...dimensions(), field('label', 'Label'), tint, color('foreground', 'Text color', '#263229')], async values => imageResult(await placeholder(values), 'placeholder'));
async function iconSet(image, sizes, name, withIco) {
  const images = [];
  for (const dimension of sizes) {
    const canvas = canvasOf(dimension, dimension);
    const ctx = canvas.getContext('2d');
    const scaled = resize(image, { width: dimension, height: dimension });
    ctx.drawImage(scaled, Math.floor((dimension - scaled.width) / 2), Math.floor((dimension - scaled.height) / 2));
    images.push(download(`${name}-${dimension}.png`, await imageBlob(canvas)));
  }
  if (!withIco) return { files: [await zipBlobs(images)], stats: { Sizes: sizes.join(', ') } };
  const payloads = await Promise.all(images.map(async image => new Uint8Array(await image.blob.arrayBuffer())));
  const entry = new Uint8Array(6 + 16 * sizes.length);
  const view = new DataView(entry.buffer);
  view.setUint16(2, 1, true); view.setUint16(4, sizes.length, true);
  let offset = entry.length;
  for (const [i, dimension] of sizes.entries()) {
    const pos = 6 + i * 16;
    entry[pos] = entry[pos + 1] = dimension === 256 ? 0 : dimension;
    view.setUint16(pos + 4, 1, true); view.setUint16(pos + 6, 32, true);
    view.setUint32(pos + 8, payloads[i].length, true); view.setUint32(pos + 12, offset, true);
    offset += payloads[i].length;
  }
  return { files: [download(name + '.ico', new Blob([entry, ...payloads], { type: 'image/x-icon' })), ...images] };
}
// Letters or an emoji as large as possible on a square icon. What counts is the ink, not the line height.
function letterIcon({ label, background, foreground }, size = 256) {
  const text = label.trim();
  if (!text) throw new Error('Enter one or more letters or an emoji for the icon.');
  const canvas = canvasOf(size, size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = foreground;
  const nothing = 'This text cannot be drawn. Enter one or more letters or an emoji.', room = size * .86;
  const font = px => `bold ${px}px system-ui, sans-serif`;
  const said = px => {
    ctx.font = font(px);
    const box = ctx.measureText(text);
    return { left: box.actualBoundingBoxLeft, top: box.actualBoundingBoxAscent, width: box.actualBoundingBoxLeft + box.actualBoundingBoxRight, height: box.actualBoundingBoxAscent + box.actualBoundingBoxDescent };
  };
  const first = said(100);
  if (!(first.width > 0 && first.height > 0)) throw new Error(nothing);
  // Firefox and Safari know the size of the ink only roughly, so the letters are drawn once and their pixels looked for.
  const trial = canvasOf(size * 2, size * 2), pen = trial.getContext('2d', { willReadFrequently: true });
  const drawn = px => {
    const box = said(px), x = Math.round(size - box.width / 2 + box.left), y = Math.round(size - box.height / 2 + box.top);
    pen.clearRect(0, 0, size * 2, size * 2);
    pen.font = font(px);
    pen.fillText(text, x, y);
    const { data } = pen.getImageData(0, 0, size * 2, size * 2);
    let left = size * 2, right = 0, top = size * 2, bottom = 0;
    for (let i = 3, at = 0; i < data.length; i += 4, at++) if (data[i] > 20) {
      const column = at % (size * 2), row = Math.floor(at / size / 2);
      left = Math.min(left, column); right = Math.max(right, column + 1); top = Math.min(top, row); bottom = row + 1;
    }
    if (!right) throw new Error(nothing);
    return { width: right - left, height: bottom - top, x: x + Math.round((size - left - right) / 2), y: y + Math.round((size - top - bottom) / 2) };
  };
  let px = 100 * Math.min(room / first.width, room / first.height), place = drawn(px);
  px *= Math.min(room / place.width, room / place.height);
  place = drawn(px);
  ctx.fillText(text, place.x, place.y);
  return canvas;
}
for (const [id, about] of Object.entries({
  'favicon-generator': 'Make a favicon.ico and PNG icons from 16 to 256 px from an image.',
  'image-to-ico': 'Turn an image into an icon (ICO file) with sizes from 16 to 256 px, and the same sizes as PNG.',
  'png-to-ico': 'Turn a PNG or another image into an icon (ICO file) with sizes from 16 to 256 px, and the same sizes as PNG.',
  'app-icon-generator': 'Make PNG app icons from 48 to 512 px from an image, in a ZIP archive.',
  'text-favicon': 'Make a favicon.ico and PNG icons from letters or an emoji.',
})) tools[id] = tool(about, id === 'text-favicon' ? [field('label', 'Icon text', 'LK'), { ...tint, value: '#d3f578' }, color('foreground', 'Text color', '#222b19')] : [imageFiles], async values => {
  const image = id === 'text-favicon' ? letterIcon(values) : await imageOf(requireFile(values.files, 'source image'));
  try { return await iconSet(image, id === 'app-icon-generator' ? [48, 72, 96, 144, 192, 256, 512] : [16, 32, 48, 64, 128, 256], 'icon', id !== 'app-icon-generator'); }
  finally { image.close?.(); }
});

for (const [id, width, height, about] of [
  ['instagram-post-image', 1080, 1080, 'Fit an image to the square Instagram feed size, with an optional headline.'],
  ['instagram-story-image', 1080, 1920, 'Fit an image to the upright 9:16 size of Instagram Stories and Reels, with an optional headline.'],
  ['x-post-image', 1600, 900, 'Fit an image to the 16:9 size of a post on X (Twitter), with an optional headline.'],
  ['x-header-image', 1500, 500, 'Fit an image to the wide banner size of an X (Twitter) profile, with an optional headline.'],
  ['linkedin-post-image', 1200, 627, 'Fit an image to the size of a picture in a LinkedIn post, with an optional headline.'],
  ['linkedin-banner-image', 1584, 396, 'Fit an image to the wide background size of a LinkedIn profile, with an optional headline.'],
  ['youtube-thumbnail-image', 1280, 720, 'Fit an image to the YouTube thumbnail size, with an optional headline.'],
  ['youtube-banner-image', 2560, 1440, 'Fit an image to the YouTube channel banner size, with an optional headline.'],
  ['og-image-maker', 1200, 630, 'Fit an image to the preview size that websites use for shared links, with an optional headline.'],
  ['profile-picture-maker', 512, 512, 'Crop an image to a round avatar of 512 × 512 or any other size.'],
  ['social-image-maker', 1080, 1080, 'Make a post picture of any size from an image, a background color and an optional headline.'],
  ['social-image-resizer', 1080, 1080, 'Resize an image for a social network by filling the size or fitting inside it on a color.'],
]) {
  tools[id] = tool(about, [{ ...imageFiles, optional: true }, ...dimensions(width, height), choice('fit', 'Image fit', ['Cover', 'Contain']), { ...tint, value: '#26363a' }, text('caption', 'Headline (optional)'), toggle('circle', 'Round avatar', id === 'profile-picture-maker')], async ({ files, width, height, fit, background, caption: label, circle }) => {
    const canvas = canvasOf(width, height);
    const ctx = canvas.getContext('2d');
    if (circle) {
      ctx.beginPath(); ctx.ellipse(width / 2, height / 2, width / 2, height / 2, 0, 0, 2 * Math.PI); ctx.clip();
    }
    ctx.fillStyle = background; ctx.fillRect(0, 0, width, height);
    if (files.length) {
      const img = await imageOf(files[0]);
      try {
        const scale = (fit === 'Cover' ? Math.max : Math.min)(width / img.width, height / img.height);
        drawSmooth(ctx, img, (width - img.width * scale) / 2, (height - img.height * scale) / 2, img.width * scale, img.height * scale);
      } finally { img.close?.(); }
    }
    if (!label) return imageResult(canvas, id);
    const { canvas: output, note, whole } = await caption(canvas, { caption: label, fontSize: Math.round(Math.min(width, height) * .09), position: 'Center' });
    const result = await imageResult(output, id);
    return whole ? result : { ...result, note: [note, result.note].filter(Boolean).join(' ') };
  });
}
tools['code-to-image'] = tool('Turn source code into a PNG picture with your own colors and font size.', [text('source', 'Code'), color('background', 'Background', '#1f2529'), color('ink', 'Text color', '#d3f578'), number('fontSize', 'Font size', 20, { min: 8, max: 72 })], async ({ source, background, ink, fontSize }) => {
  // A canvas draws a tab as one space, so tabs become spaces up to the next multiple of 4 columns.
  const untabbed = row => row.split('\t').map((part, i, parts) => (i < parts.length - 1 ? part + ' '.repeat(4 - [...part].length % 4) : part)).join('');
  const rows = lines(source).map(untabbed);
  const first = Math.max(58, fontSize + 38), height = Math.ceil(rows.length * fontSize * 1.5 + first + 27); // The first line needs more room above it when it is large.
  if (height > 16384) throw new Error(`One picture has room for ${Math.floor((16384 - first - 27) / fontSize / 1.5)} lines at this font size, and this code has ${rows.length}. Choose a smaller font size or split the code.`);
  const font = `${fontSize}px monospace`;
  const measure = canvasOf(1, 1).getContext('2d');
  measure.font = font;
  const widths = rows.map(row => { const box = measure.measureText(row); return Math.max(box.width, box.actualBoundingBoxRight); });
  const widest = Math.floor(Math.min(16384, 64000000 / height));
  const width = clamp(Math.ceil(widths.reduce((max, row) => Math.max(max, row), 0)) + 72, 300, widest);
  const canvas = canvasOf(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = ink; ctx.font = font;
  rows.forEach((row, i) => ctx.fillText(row, 36, first + i * fontSize * 1.5));
  const long = widths.filter(row => row + 36 > width).length;
  return { ...await imageResult(canvas, 'code'), ...long && { note: `${long === 1 ? 'One line is' : `${long} lines are`} too long for one picture and cut off at the right edge. Choose a smaller font size or break long lines.` } };
});

tools['image-histogram'] = tool('Show RGB, luminance and alpha histograms for an image.', [imageFiles], async ({ files }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const bins = Array.from({ length: 5 }, () => new Float64Array(256));
    const [reds, greens, blues, lumas, alphas] = bins;
    // Every pixel counts. Reading parts keeps the memory small for large photos.
    const wide = Math.min(image.width, 8192), strip = canvasOf(wide, Math.min(image.height, Math.floor(4000000 / wide)));
    const sctx = strip.getContext('2d', { willReadFrequently: true });
    let lumaTotal = 0;
    for (let y = 0; y < image.height; y += strip.height) for (let x = 0; x < image.width; x += wide) {
      const rows = Math.min(strip.height, image.height - y), columns = Math.min(wide, image.width - x);
      sctx.clearRect(0, 0, strip.width, strip.height);
      sctx.drawImage(image, x, y, columns, rows, 0, 0, columns, rows);
      const pixels = sctx.getImageData(0, 0, columns, rows).data;
      for (let i = 0; i < pixels.length; i += 4) {
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2], a = pixels[i + 3];
        alphas[a]++;
        if (!a) continue; // Nothing to see, so no color to count.
        const luma = r * 0.299 + g * 0.587 + b * 0.114;
        reds[r]++; greens[g]++; blues[b]++; lumas[Math.round(luma)]++;
        lumaTotal += luma;
      }
    }
    const all = image.width * image.height, count = all - alphas[0];
    if (!count) throw new Error('This image is completely transparent, so there are no colors to count.');
    const mean = data => Math.round(data.reduce((sum, amount, value) => sum + amount * value, 0) / data.reduce((sum, amount) => sum + amount, 0));
    const transparent = alphas[255] < all;
    const canvas = canvasOf(720, 340);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const series = [
      ['Red', reds, '#f26d6d'], ['Green', greens, '#7ee787'], ['Blue', blues, '#79b8ff'], ['Luma', lumas, '#d3f578'], ...transparent ? [['Alpha', alphas, '#ffffff']] : [],
    ];
    const maxLog = Math.log10(Math.max(...series.flatMap(([, data]) => [...data])) + 1);
    for (const [label, data, color] of series) {
      ctx.fillStyle = color;
      ctx.globalAlpha = label === 'Luma' ? 0.95 : 0.5;
      for (let value = 0; value < 256; value++) {
        const height = Math.log10(data[value] + 1) / maxLog * (canvas.height - 70);
        const width = (canvas.width - 40) / 256;
        ctx.fillRect(20 + value * width, canvas.height - 36 - height, Math.max(0.6, width - 0.3), height);
      }
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(255,255,255,.85)';
    ctx.font = '13px sans-serif';
    ctx.fillText(series.map(([label]) => label).join(' · ') + ' (log scale)', 20, 20);
    ctx.fillText('0', 20, canvas.height - 16);
    ctx.fillText('255', canvas.width - 45, canvas.height - 16);
    const result = await imageResult(canvas, basename(file.name) + '-histogram');
    return { ...result, stats: {
      Dimensions: `${image.width} × ${image.height}`, Bytes: file.size, Pixels: all, ...alphas[0] && { 'Fully transparent pixels': alphas[0] },
      'Mean red': mean(reds), 'Mean green': mean(greens), 'Mean blue': mean(blues), 'Mean luma': Math.round(lumaTotal / count), ...transparent && { 'Mean alpha': mean(alphas) },
    } };
  } finally { image.close?.(); }
});
tools['color-inspector'] = tool('Read the color of one point in an image as HEX, RGB and HSL, and the average color of all pixels.', [imageFiles, number('x', 'X (0-1000)', 500, { min: 0, max: 1000 }), number('y', 'Y (0-1000)', 500, { min: 0, max: 1000 })], async ({ files, x, y }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const source = imageCanvas(image);
    const ctx = source.getContext('2d', { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, source.width, source.height).data;
    const px = Math.min(source.width - 1, Math.floor(Number(x) / 1000 * source.width));
    const py = Math.min(source.height - 1, Math.floor(Number(y) / 1000 * source.height));
    const at = (data[(py * source.width + px) * 4] << 16) | (data[(py * source.width + px) * 4 + 1] << 8) | data[(py * source.width + px) * 4 + 2];
    const alpha = data[(py * source.width + px) * 4 + 3];
    const hex = '#' + at.toString(16).padStart(6, '0');
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < data.length; i += 4) { const seen = data[i + 3]; r += data[i] * seen; g += data[i + 1] * seen; b += data[i + 2] * seen; n += seen; }
    n ||= 1;
    const avgHex = '#' + (((Math.round(r / n) << 16) | (Math.round(g / n) << 8)) | Math.round(b / n)).toString(16).padStart(6, '0');
    const [cr, cg, cb] = [data[(py * source.width + px) * 4], data[(py * source.width + px) * 4 + 1], data[(py * source.width + px) * 4 + 2]].map(v => v / 255);
    const max = Math.max(cr, cg, cb), min = Math.min(cr, cg, cb);
    const lightness = (max + min) / 2;
    const saturation = max === min ? 0 : lightness > 0.5 ? (max - min) / (2 - max - min) : (max - min) / (max + min);
    let hue = 0;
    if (max !== min) {
      if (max === cr) hue = ((cg - cb) / (max - min)) % 6;
      else if (max === cg) hue = (cb - cr) / (max - min) + 2;
      else hue = (cr - cg) / (max - min) + 4;
      hue = Math.round(hue * 60 + (hue < 0 ? 360 : 0)) % 360;
    }
    return { stats: { Pixel: `(${px}, ${py})`, HEX: hex, RGB: `${data[(py * source.width + px) * 4]}, ${data[(py * source.width + px) * 4 + 1]}, ${data[(py * source.width + px) * 4 + 2]}`, Alpha: alpha, HSL: `${hue}, ${Math.round(saturation * 100)}%, ${Math.round(lightness * 100)}%`, 'Average color': avgHex }, swatches: [hex, avgHex], text: `Point color ${hex} at pixel (${px}, ${py}).\nAverage color ${avgHex}.` };
  } finally { image.close?.(); }
});
tools['channel-mixer'] = tool('Remix RGB channels with a 3x3 matrix (isolate, swap, or blend channels).', [imageFiles, number('rr', 'R from R', 1, { min: -2, max: 2, step: 'any' }), number('rg', 'R from G', 0, { min: -2, max: 2, step: 'any' }), number('rb', 'R from B', 0, { min: -2, max: 2, step: 'any' }), number('gr', 'G from R', 0, { min: -2, max: 2, step: 'any' }), number('gg', 'G from G', 1, { min: -2, max: 2, step: 'any' }), number('gb', 'G from B', 0, { min: -2, max: 2, step: 'any' }), number('br', 'B from R', 0, { min: -2, max: 2, step: 'any' }), number('bg', 'B from G', 0, { min: -2, max: 2, step: 'any' }), number('bb', 'B from B', 1, { min: -2, max: 2, step: 'any' }), formatField, qualityField], async ({ files, rr, rg, rb, gr, gg, gb, br, bg, bb, format, quality }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const source = imageCanvas(image);
    const ctx = source.getContext('2d', { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, source.width, source.height).data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      data[i] = clamp(rr * r + rg * g + rb * b, 0, 255);
      data[i + 1] = clamp(gr * r + gg * g + gb * b, 0, 255);
      data[i + 2] = clamp(br * r + bg * g + bb * b, 0, 255);
    }
    ctx.putImageData(new ImageData(data, source.width, source.height), 0, 0);
    return imageResult(source, basename(file.name) + '-mixed', format, quality, file);
  } finally { image.close?.(); }
});
tools['scan-corrector'] = tool('Straighten a photographed document by warping four picked corners onto a rectangle.', [imageFiles,
  number('x1', 'Corner 1 X (%)', 5, { min: 0, max: 100, step: 'any' }), number('y1', 'Corner 1 Y (%)', 5, { min: 0, max: 100, step: 'any' }),
  number('x2', 'Corner 2 X (%)', 95, { min: 0, max: 100, step: 'any' }), number('y2', 'Corner 2 Y (%)', 5, { min: 0, max: 100, step: 'any' }),
  number('x3', 'Corner 3 X (%)', 95, { min: 0, max: 100, step: 'any' }), number('y3', 'Corner 3 Y (%)', 95, { min: 0, max: 100, step: 'any' }),
  number('x4', 'Corner 4 X (%)', 5, { min: 0, max: 100, step: 'any' }), number('y4', 'Corner 4 Y (%)', 95, { min: 0, max: 100, step: 'any' }),
  color('background', 'Background (behind transparent parts)', '#ffffff')], async ({ files, x1, y1, x2, y2, x3, y3, x4, y4, background }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const cornersIn = ({ width, height }) => [[x1, y1], [x2, y2], [x3, y3], [x4, y4]].map(([x, y]) => [Number(x) / 100 * width, Number(y) / 100 * height]);
    const { width, height, factor } = cornerSize(cornersIn(image), 2400);
    cornerMap(cornersIn(image), width, height); // Reports unusable corners before the slow part.
    // A result smaller than the page is made from a smoothly reduced photo, so that thin lines survive.
    const source = factor < 1 ? resize(image, { width: Math.max(1, Math.round(image.width * factor)), height: Math.max(1, Math.round(image.height * factor)), keep: false }) : imageCanvas(image);
    const pixels = source.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, source.width, source.height);
    const output = canvasOf(width, height);
    output.getContext('2d').putImageData(new ImageData(straighten(pixels, cornersIn(source), width, height), width, height), 0, 0);
    return imageResult(flattened(output, background), basename(file.name) + '-scan', 'PNG', 90, file);
  } finally { image.close?.(); }
});
tools['lut-applier'] = tool('Apply a .cube color lookup table (3D, 1D or both) to an image.', [imageFiles, files('.cube', false, 'Choose a .cube LUT file', 'lut')], async ({ files, lut }) => {
  await needCubeLut();
  const file = requireFile(files, 'image');
  const lutFile = requireFile(lut, 'LUT file');
  const { readFileText } = await import('../shared/decode.js');
  const table = parseCube((await readFileText(lutFile)).text);
  const image = await imageOf(file);
  try {
    const source = imageCanvas(image);
    const ctx = source.getContext('2d', { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, source.width, source.height).data;
    applyCube(data, table);
    ctx.putImageData(new ImageData(data, source.width, source.height), 0, 0);
    const result = await imageResult(source, basename(file.name) + '-graded', 'PNG', 90, file);
    return { ...result, ...table.ignored.length && { note: `Lines of the LUT file that this tool does not know were left out: ${[...new Set(table.ignored)].slice(0, 5).join(', ')}.` } };
  } finally { image.close?.(); }
});
tools['batch-watermark'] = tool('Print the same watermark text on many images at once and download them in a ZIP archive.', [multiple, text('caption', 'Watermark text', 'LOCALKIT'), choice('position', 'Position', ['Bottom', 'Top', 'Center']), number('size', 'Font size (px)', 42, { min: 8, max: 400 }), number('opacity', 'Opacity (%)', 70, { min: 1, max: 100, step: 'any' }), formatField, qualityField], async ({ files, caption: watermark, position, size, opacity, format, quality }, { signal, progress }) => {
  requireFile(files, 'image');
  needText(watermark, 'Enter the watermark text.');
  const { packageFiles } = await import('./files.js');
  const items = [];
  let smaller = 0, short = 0, low = 0;
  const failed = await eachImage(files, index => progress?.(`Watermarking ${index + 1} of ${files.length}…`), async file => {
    const image = await imageOf(file);
    try {
      const marked = await caption(image, { caption: watermark, position, fontSize: size, opacity });
      if (marked.cut) short++; else if (!marked.whole) low++; else if (marked.smaller) smaller++;
      items.push((await imageResult(marked.canvas, basename(file.name) + '-watermarked', format, quality)).files[0]);
    } finally { image.close?.(); }
  }, signal);
  const on = count => count === 1 ? 'one picture' : `${count} pictures`;
  const note = [smaller && `The text was made smaller on ${on(smaller)} so that it fits.`, short && `The text is too long for ${on(short)}, so its end is missing there.`, low && `${low === 1 ? 'One picture is' : `${low} pictures are`} too low for a text that can be read.`].filter(Boolean).join(' ');
  return withFailures({ stats: { Files: items.length }, files: [await packageFiles(items, 'watermarked')], ...note && { note } }, failed);
});
tools['alpha-flattener'] = tool('Fill the transparent parts of an image with a background color of your choice.', [imageFiles, color('background', 'Background', '#ffffff'), formatField, qualityField], async ({ files, background, format, quality }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const canvas = imageCanvas(image);
    const ctx = canvas.getContext('2d');
    const base = canvasOf(canvas.width, canvas.height);
    const bctx = base.getContext('2d');
    bctx.fillStyle = background;
    bctx.fillRect(0, 0, base.width, base.height);
    bctx.drawImage(canvas, 0, 0);
    return imageResult(base, basename(file.name) + '-flat', format, quality, file);
  } finally { image.close?.(); }
});
tools['image-diff-heatmap'] = tool('Highlight pixel differences between two images as a heat map.', [imageFiles, { ...imageFiles, id: 'other', label: 'Choose second image' }, number('amplification', 'Amplification', 3, { min: 1, max: 20, step: 'any' })], async ({ files, other, amplification }) => {
  const file = requireFile(files, 'first image');
  const second = requireFile(other, 'second image');
  const [firstImage, secondImage] = await imagePair(file, second);
  try {
    const first = imageCanvas(firstImage);
    const otherCanvas = canvasOf(first.width, first.height);
    drawSmooth(otherCanvas.getContext('2d'), secondImage, 0, 0, first.width, first.height);
    const fctx = first.getContext('2d', { willReadFrequently: true });
    const octx = otherCanvas.getContext('2d', { willReadFrequently: true });
    const fdata = fctx.getImageData(0, 0, first.width, first.height).data;
    const odata = octx.getImageData(0, 0, first.width, first.height).data;
    const out = fctx.getImageData(0, 0, first.width, first.height);
    let changed = 0, totalDiff = 0;
    for (let i = 0; i < fdata.length; i += 4) {
      // Colors count as much as they are visible. A difference in opacity counts for all three channels.
      const [dr, dg, db] = [0, 1, 2].map(c => Math.max(Math.abs(fdata[i + c] * fdata[i + 3] - odata[i + c] * odata[i + 3]) / 255, Math.abs(fdata[i + 3] - odata[i + 3])));
      const magnitude = Math.max(dr, dg, db);
      totalDiff += magnitude;
      if (magnitude > 8) changed++;
      out.data[i] = clamp(dr * Number(amplification), 0, 255);
      out.data[i + 1] = clamp(dg * Number(amplification), 0, 255);
      out.data[i + 2] = clamp(db * Number(amplification), 0, 255);
      out.data[i + 3] = 255;
    }
    fctx.putImageData(out, 0, 0);
    const result = await imageResult(first, 'image-diff-heatmap');
    return { ...result, stats: { ...(result.stats || {}), 'Changed pixels (%)': Math.round(changed / (fdata.length / 4) * 1000) / 10, 'Mean max-channel diff': Math.round(totalDiff / (fdata.length / 4) * 10) / 10 } };
  } finally { firstImage.close?.(); secondImage.close?.(); }
});

tools['tiff-converter'] = tool('Convert TIFF pages to PNG images.', [files('.tiff,.tif', false, 'Choose a TIFF file')], async ({ files }, { signal, progress } = {}) => {
  await needPictures();
  const file = requireFile(files, 'TIFF file');
  const UTIFModule = await import('utif');
  const UTIF = UTIFModule.default || UTIFModule;
  const buffer = await file.arrayBuffer();
  const unread = ({ detail, refused, message }, damaged) => detail ? `${detail} cannot be read here. Save the picture in another program as an ordinary TIFF or as PNG.` : refused ? message : damaged;
  let pages;
  try { pages = tiffPages(UTIF, buffer); } catch (error) { throw new Error(unread(error, 'This TIFF file could not be decoded.')); }
  if (!pages.length) throw new Error('This TIFF file holds no picture.');
  const outputs = [], failed = [], cut = [];
  let firstCanvas = null;
  for (const [index, page] of pages.entries()) {
    checkStop(signal);
    progress?.(`Converting page ${index + 1} of ${pages.length}…`);
    let canvas;
    try {
      if (shrinkToFit(page.t256[0], page.t257[0]) < 1) { failed.push([`Page ${index + 1}`, `The picture has ${page.t256[0]} × ${page.t257[0]} pixels. ${limitText}.`]); continue; }
      const { width, height, data, incomplete } = tiffPage(UTIF, buffer, page);
      canvas = canvasOf(width, height);
      canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
      if (incomplete) cut.push(index + 1);
    } catch (error) { failed.push([`Page ${index + 1}`, unread(error, 'This page is damaged and could not be read.')]); continue; }
    if (!firstCanvas) firstCanvas = canvas;
    outputs.push(download(basename(file.name) + '-page-' + (index + 1) + '.png', await imageBlob(canvas, 'PNG', 100), 'image/png'));
  }
  if (!outputs.length) throw new Error(failed.length === 1 ? failed[0][1] : 'None of the pages could be converted. ' + failed.map(row => row.join(': ')).join(' '));
  return {
    canvas: firstCanvas, stats: { Pages: pages.length, ...failed.length && { 'Not converted': failed.length } }, files: outputs,
    ...failed.length && { table: { headers: ['Not converted', 'Reason'], rows: failed } },
    ...cut.length && { note: `The file is cut off or damaged, so a part of the picture is missing on page ${cut.join(', ')}.` },
  };
});
tools['ico-extractor'] = tool('Extract every image stored inside an .ico file as a PNG.', [files('.ico,.cur', false, 'Choose an ICO file')], async ({ files }) => {
  await needIcons();
  const icons = iconImages(await bytesOf(requireFile(files, 'ICO file')));
  if (!icons.length) throw new Error('This file holds no icons.');
  const outputs = [], rows = [], names = new Set(), freeName = nameCounter({ write: (name, number) => `${name}-${number}` });
  for (const { width, height, size, png, depth, data, problem } of icons) {
    const shape = width ? `${width}x${height}` : '—';
    rows.push([shape, problem || (png ? 'PNG' : `Bitmap, ${depth}-bit`), size]);
    if (problem) continue;
    let blob = png;
    if (!png) {
      const canvas = canvasOf(width, height);
      canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
      blob = await imageBlob(canvas);
    }
    // Older files hold the same size several times, with 16, 256 and more colors.
    const plain = `icon-${shape}`, name = names.has(plain) ? `${plain}-${png ? 'png' : `${depth}-bit`}` : plain;
    const unique = freeName(name, other => names.has(other));
    names.add(unique);
    outputs.push(download(`${unique}.png`, blob, 'image/png'));
  }
  const damaged = icons.length - outputs.length;
  if (!outputs.length) throw new Error('None of the icons in this file could be read. ' + icons[0].problem);
  const { packageFiles } = await import('./files.js');
  return {
    stats: { Icons: icons.length, ...damaged && { 'Not extracted': damaged } }, table: { headers: ['Size', 'Encoding', 'Bytes'], rows }, files: outputs.length > 1 ? [await packageFiles(outputs, 'icons')] : outputs,
    ...damaged && { note: `${damaged} of the ${icons.length} icons could not be read. The table shows ${damaged === 1 ? 'which one' : 'which ones'}.` },
  };
});
tools['id-photo-sheet'] = tool('Print several passport or visa photos (35x45 mm, 2x2 inch or 40x40 mm) of a portrait on an A4 sheet.', [imageFiles, choice('preset', 'Photo size', ['Passport 35x45 mm', 'US 2x2 inch', 'Square 40x40 mm']), number('copies', 'Copies', 6, { min: 1, max: 32 })], async ({ files, preset, copies }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const [presetWidth, presetHeight] = { 'Passport 35x45 mm': [35, 45], 'US 2x2 inch': [50.8, 50.8], 'Square 40x40 mm': [40, 40] }[preset];
    const aspect = presetWidth / presetHeight;
    const sourceAspect = image.width / image.height;
    let cropWidth = image.width, cropHeight = image.height;
    if (sourceAspect > aspect) cropWidth = Math.round(image.height * aspect);
    else cropHeight = Math.round(image.width / aspect);
    const cropped = crop(image, { x: Math.round((image.width - cropWidth) / 2), y: Math.round((image.height - cropHeight) / 2), width: cropWidth, height: cropHeight });
    const dpi = 300;
    const pxWidth = Math.round(presetWidth / 25.4 * dpi), pxHeight = Math.round(presetHeight / 25.4 * dpi);
    const sheet = canvasOf(2480, 3508);
    const ctx = sheet.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, sheet.width, sheet.height);
    const gap = 60, margin = 60;
    // There are gaps only between the photos, one fewer than photos.
    const [perRow, rows] = [[sheet.width, pxWidth], [sheet.height, pxHeight]].map(([side, photo]) => Math.floor((side - 2 * margin + gap) / (photo + gap)));
    const placed = Math.min(Number(copies), perRow * rows);
    for (let index = 0; index < placed; index++) {
      const col = index % perRow, row = Math.floor(index / perRow);
      const x = margin + col * (pxWidth + gap), y = margin + row * (pxHeight + gap);
      drawSmooth(ctx, cropped, x, y, pxWidth, pxHeight);
      ctx.strokeStyle = '#999999'; ctx.lineWidth = 3;
      ctx.strokeRect(x, y, pxWidth, pxHeight);
    }
    const png = await imageBlob(sheet, 'PNG', 100);
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const embedded = await doc.embedPng(new Uint8Array(await png.arrayBuffer()));
    const page = doc.addPage([595.28, 841.89]);
    page.drawImage(embedded, { x: 0, y: 0, width: 595.28, height: 841.89 });
    return { canvas: sheet, stats: { Preset: preset, Placed: placed, 'Photo px': `${pxWidth}x${pxHeight}` }, files: [download('id-photo-sheet.pdf', await doc.save(), 'application/pdf'), download('id-photo-sheet.png', png, 'image/png')],
      ...placed < copies && { note: `The sheet has room for ${placed} photos of this size, so ${copies - placed} of the ${copies} copies ${copies - placed === 1 ? 'is' : 'are'} missing. Print the sheet more than once for the rest.` } };
  } finally { image.close?.(); }
});
// Whether the built-in scanner reads the text back from a drawn code. It misses some codes at one size and reads
// them at another. Every reading takes a while, so there is a pause before each in which Stop works.
async function scans(canvas, input, signal) {
  const { BrowserQRCodeReader } = await import('@zxing/browser');
  let found = 'No';
  for (const scale of [1, .5, .75, .3]) {
    await nextTurn();
    checkStop(signal);
    const copy = canvasOf(Math.max(1, canvas.width * scale), Math.max(1, canvas.height * scale));
    drawSmooth(copy.getContext('2d'), canvas, 0, 0, copy.width, copy.height);
    try {
      if (new BrowserQRCodeReader().decodeFromCanvas(copy).getText() === input) return 'Yes';
      found = 'Decoded to different text';
    } catch { /* Tried at the next size. */ }
  }
  return found;
}
// The scanner does not find the grid of many codes with a lot of text, although other scanners do. This reads such a code
// where it was drawn, which tells whether all of its text is there, also behind a logo.
async function readsInPlace(canvas, input, signal) {
  const [{ BrowserQRCodeReader }, { DecodeHintType }] = await Promise.all([import('@zxing/browser'), import('@zxing/library')]);
  await nextTurn();
  checkStop(signal);
  try { return new BrowserQRCodeReader(new Map([[DecodeHintType.PURE_BARCODE, true]])).decodeFromCanvas(canvas).getText() === input ? 'Yes' : 'Decoded to different text'; }
  catch { return 'No'; }
}
const denseNote = 'All of the text can be read from this code, but it is so dense that some scanners will not find it. Try it with your phone before you print it, or shorten the content.';
tools['logo-qr-generator'] = tool('Place a logo in the center of a QR code and verify it still scans.', [text('input', 'QR content', 'https://example.local'), files('image/*', false, 'Center logo (optional)'), choice('correction', 'Error correction', [['Automatic', 'Automatic (H with a logo, M without)'], 'M', 'Q', 'H'])], async ({ input, files, correction }, { signal, progress } = {}) => {
  if (!input) throw new Error('Enter the content of the QR code.');
  const { default: QRCode } = await import('qrcode');
  const logo = files?.[0];
  const levels = ['M', 'Q', 'H'].includes(correction) ? [correction] : logo ? ['H', 'Q', 'M', 'L'] : ['M', 'L'];
  let code, level;
  for (level of levels) {
    try { code = QRCode.create(input, { errorCorrectionLevel: level }); break; }
    catch { if (level === levels.at(-1)) throw new Error('This content is too long for a QR code. Shorten it' + (levels.length > 1 ? '.' : ' or choose automatic error correction.')); }
  }
  const modulePx = 14, margin = 4;
  let canvas, ctx, size;
  const drawCode = () => {
    const { modules } = code;
    size = (modules.size + margin * 2) * modulePx;
    canvas = canvasOf(size, size);
    ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = '#111111';
    for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) {
      if (modules.data[y * modules.size + x]) ctx.fillRect((x + margin) * modulePx, (y + margin) * modulePx, modulePx, modulePx);
    }
  };
  let verified, note;
  progress?.('Checking that the code can be scanned…');
  if (logo) {
    const image = await imageOf(logo);
    try {
      // The logo covers modules that the error correction has to restore. It shrinks until the code can be read even
      // with a larger logo, which leaves something in reserve for dirt, folds and stricter scanners. The smallest
      // codes can restore very little, so they get more modules before the logo becomes tiny. Version 1 is not used at all.
      const drawWith = (share, read) => {
        drawCode();
        const scale = size * share / Math.max(image.width, image.height), width = image.width * scale, height = image.height * scale;
        const x = (size - width) / 2, y = (size - height) / 2;
        // White around the logo, up to the edge of a module: scanners take cut modules for a part of the pattern.
        const [left, top, right, bottom] = [x - 5, y - 5, x + width + 5, y + height + 5].map((edge, i) => (i < 2 ? Math.floor : Math.ceil)(edge / modulePx) * modulePx);
        ctx.fillStyle = '#ffffff'; ctx.fillRect(left, top, right - left, bottom - top);
        drawSmooth(ctx, image, x, y, width, height);
        return read(canvas, input, signal);
      };
      let share;
      if (code.version === 1) code = QRCode.create(input, { errorCorrectionLevel: level, version: 2 });
      const first = code, last = first.version < 10 ? first.version + 3 : first.version;
      // Where the scanner does not even read the code with the smallest logo, other sizes would not help.
      for (const read of [scans, readsInPlace]) {
        for (code = first; ; code = QRCode.create(input, { errorCorrectionLevel: level, version: code.version + 1 })) {
          share = .1;
          if (await drawWith(.12, read) === 'Yes') for (share = .22; share > .11; share -= .02) {
            if (await drawWith(share + .04, read) === 'Yes' && await drawWith(share, read) === 'Yes') break;
          }
          if (share > .11 || code.version >= last) break;
        }
        verified = await drawWith(share, read);
        if (verified === 'Yes') { if (read !== scans) note = denseNote; break; }
      }
      if (share < .21) note = (note ? note + ' ' : '') + `The logo was made smaller so that the code can be scanned.${level === 'H' ? '' : ' Error correction H leaves more room for it.'}`;
    } finally { image.close?.(); }
    if (verified !== 'Yes') note = `The code could not be read back, even with a small logo. ${level === 'H' ? 'Shorten the content' : 'Choose error correction H, shorten the content'} or leave out the logo.`;
  } else {
    drawCode();
    verified = await scans(canvas, input, signal);
    if (verified === 'No') { verified = await readsInPlace(canvas, input, signal); if (verified === 'Yes') note = denseNote; }
  }
  const result = await imageResult(canvas, 'qr-logo');
  return { ...result, stats: { ...result.stats, Verified: verified, 'Error correction': level }, note };
});
tools['qr-art'] = tool('Generate a styled QR code: custom colors, a gradient across the modules, and square, rounded, or dot modules.', [text('input', 'Text or URL', 'https://example.local'), color('fg', 'Module color', '#5335e8'), color('fg2', 'Gradient end color', '#d6336c'), color('bg', 'Background', '#ffffff'), choice('style', 'Module style', ['Squares', 'Rounded', 'Dots']), choice('correction', 'Error correction', ['M', 'Q', 'H'])], async ({ input, fg, fg2, bg, style, correction }, { signal } = {}) => {
  if (!input.trim()) throw new Error('Enter text or a URL.');
  const { default: QRCode } = await import('qrcode');
  const qr = QRCode.create(input, { errorCorrectionLevel: correction });
  const modules = qr.modules, margin = 4, size = 512;
  const modulePx = size / (modules.size + margin * 2);
  const canvas = canvasOf(size, size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);
  const gradient = ctx.createLinearGradient(0, 0, size, size);
  gradient.addColorStop(0, fg);
  gradient.addColorStop(1, fg2);
  ctx.fillStyle = gradient;
  // Scanners look for the three large corner squares, so these stay in one piece, with round corners.
  const far = modules.size - 7, corners = style === 'Squares' ? [] : [[0, 0], [far, 0], [0, far]];
  for (const [left, top] of corners) {
    ctx.beginPath();
    for (const [inset, radius] of style === 'Dots' ? [[0, 2], [1, 1.4], [2, 1.5]] : [[0, 1.2], [1, .7], [2, .6]]) ctx.roundRect((left + margin + inset) * modulePx, (top + margin + inset) * modulePx, (7 - inset * 2) * modulePx, (7 - inset * 2) * modulePx, radius * modulePx);
    ctx.fill('evenodd');
  }
  for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) {
    if (!modules.data[y * modules.size + x] || corners.some(([left, top]) => x >= left && x < left + 7 && y >= top && y < top + 7)) continue;
    const px = (x + margin) * modulePx, py = (y + margin) * modulePx;
    if (style === 'Dots') { ctx.beginPath(); ctx.arc(px + modulePx / 2, py + modulePx / 2, modulePx * 0.42, 0, Math.PI * 2); ctx.fill(); }
    else if (style === 'Rounded') { ctx.beginPath(); ctx.roundRect(px + modulePx * 0.08, py + modulePx * 0.08, modulePx * 0.84, modulePx * 0.84, modulePx * 0.28); ctx.fill(); }
    else ctx.fillRect(px, py, modulePx + 0.5, modulePx + 0.5);
  }
  let verified = await scans(canvas, input, signal), note;
  if (verified === 'No' && style === 'Squares' && await readsInPlace(canvas, input, signal) === 'Yes') { verified = 'Yes'; note = denseNote; }
  if (verified !== 'Yes') note = `The code could not be read back, so scanners may not read it either. Use dark modules on a light background${style === 'Squares' ? '' : ', the style Squares'} or a shorter text.`;
  const result = await imageResult(canvas, 'qr-art');
  return { ...result, stats: { ...(result.stats || {}), Verified: verified, Modules: modules.size }, note };
});
const blurAlphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~';
const encode83 = (value, length) => {
  let out = '';
  for (let i = 0; i < length; i++) { out = blurAlphabet[value % 83] + out; value = Math.floor(value / 83); }
  return out;
};
const decode83 = value => {
  let result = 0;
  for (const char of value) { const index = blurAlphabet.indexOf(char); if (index < 0) throw new Error('Invalid BlurHash character: ' + char); result = result * 83 + index; }
  return result;
};
const srgbToLinear = v => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const linearToSrgb = v => { const c = clamp(v, 0, 1); return Math.floor((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255 + 0.5); };
const signedPower = (value, power) => Math.sign(value) * Math.abs(value) ** power;
tools['blurhash'] = tool('Encode an image to a BlurHash string, or decode a BlurHash string to a placeholder image.', [choice('mode', 'Mode', ['Encode image', 'Decode BlurHash']), usedWith({ mode: 'Encode image' }, files('image/*', false, 'Choose an image')), usedWith({ mode: 'Decode BlurHash' }, text('hash', 'BlurHash string', 'LEHV6nWB2yk8pyo0adR*.7kCMdnj')), number('componentsX', 'Components X (encode)', 4, { min: 1, max: 9 }), number('componentsY', 'Components Y (encode)', 3, { min: 1, max: 9 }), number('width', 'Width (decode)', 128, { min: 4, max: 4096 }), number('height', 'Height (decode)', 96, { min: 4, max: 4096 })], async ({ mode, files: chosen, hash, componentsX, componentsY, width, height }) => {
  if (mode === 'Decode BlurHash') {
    const value = hash.trim();
    if (value.length < 6) throw new Error('BlurHash string is too short.');
    const sizeFlag = decode83(value[0]);
    const compX = (sizeFlag % 9) + 1, compY = Math.floor(sizeFlag / 9) + 1, needed = 4 + 2 * compX * compY;
    if (compY > 9) throw new Error('This is not a BlurHash string.');
    if (value.length !== needed) throw new Error(`This BlurHash string should have ${needed} characters but has ${value.length}. Copy the whole string.`);
    const maxAC = (decode83(value[1]) + 1) / 166;
    const dc = decode83(value.slice(2, 6));
    const dcRgb = [srgbToLinear((dc >> 16) & 255), srgbToLinear((dc >> 8) & 255), srgbToLinear(dc & 255)];
    const acValues = [];
    let at = 6;
    for (let cy = 0; cy < compY; cy++) for (let cx = 0; cx < compX; cx++) {
      if (cx === 0 && cy === 0) continue;
      const n = decode83(value.slice(at, at + 2)); at += 2;
      acValues.push([cx, cy, [Math.floor(n / 361), Math.floor(n / 19) % 19, n % 19].map(level => signedPower((level - 9) / 9, 2) * maxAC)]);
    }
    const basis = (c, coord, length) => Math.cos(Math.PI * c * coord / length);
    const canvas = canvasOf(width, height);
    const ctx = canvas.getContext('2d');
    const image = ctx.createImageData(width, height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      let r = dcRgb[0], g = dcRgb[1], b = dcRgb[2];
      for (const [cx, cy, rgb] of acValues) {
        const factor = basis(cx, x, width) * basis(cy, y, height);
        r += rgb[0] * factor; g += rgb[1] * factor; b += rgb[2] * factor;
      }
      const out = (y * width + x) * 4;
      image.data[out] = linearToSrgb(r); image.data[out + 1] = linearToSrgb(g); image.data[out + 2] = linearToSrgb(b); image.data[out + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    return imageResult(canvas, 'blurhash');
  }
  const file = requireFile(chosen, 'image');
  const source = await imageOf(file);
  try {
    const scale = Math.min(1, 128 / Math.max(source.width, source.height));
    const w = Math.max(1, Math.round(source.width * scale)), h = Math.max(1, Math.round(source.height * scale));
    const canvas = canvasOf(w, h);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    drawSmooth(ctx, source, 0, 0, w, h);
    const data = flattenPixels(ctx.getImageData(0, 0, w, h).data);
    const pixels = [];
    for (let i = 0; i < w * h; i++) pixels.push([srgbToLinear(data[i * 4]), srgbToLinear(data[i * 4 + 1]), srgbToLinear(data[i * 4 + 2])]);
    const components = [];
    let maximumAC = 0;
    for (let cy = 0; cy < componentsY; cy++) for (let cx = 0; cx < componentsX; cx++) {
      const rgb = [0, 0, 0];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const basis = Math.cos(Math.PI * cx * x / w) * Math.cos(Math.PI * cy * y / h);
        const pixel = pixels[y * w + x];
        rgb[0] += basis * pixel[0]; rgb[1] += basis * pixel[1]; rgb[2] += basis * pixel[2];
      }
      const factor = (cx || cy ? 2 : 1) / (w * h);
      const value = rgb.map(v => v * factor);
      components.push(value);
      if (!(cx === 0 && cy === 0)) maximumAC = Math.max(maximumAC, ...value.map(Math.abs));
    }
    const dc = components[0];
    let out = encode83((componentsX - 1) + (componentsY - 1) * 9, 1);
    const levelAC = clamp(Math.floor(maximumAC * 166 - 0.5), 0, 82), scaleAC = (levelAC + 1) / 166;
    out += encode83(levelAC, 1);
    out += encode83(linearToSrgb(dc[0]) * 65536 + linearToSrgb(dc[1]) * 256 + linearToSrgb(dc[2]), 4);
    for (const value of components.slice(1)) {
      const quant = channel => clamp(Math.floor(signedPower(channel / scaleAC, 0.5) * 9 + 9.5), 0, 18);
      out += encode83(quant(value[0]) * 361 + quant(value[1]) * 19 + quant(value[2]), 2);
    }
    return { stats: { Hash: out, Length: out.length }, text: out };
  } finally { source.close?.(); }
});
// Hidden messages: four length bytes and the text, one bit in the lowest bit of each color value. Only opaque
// pixels carry bits, because a canvas changes the colors of the others. Version 1.1.0 used every pixel, so
// reading tries that as well.
function carrierBits(data, everyPixel) {
  let at = -1;
  return () => {
    do at += (at & 3) === 2 ? 2 : 1; while (!everyPixel && at < data.length && data[at | 3] !== 255);
    return at;
  };
}
function hideMessage(data, message) {
  const text = new TextEncoder().encode(message);
  if (!text.length) throw new Error('Enter a message to hide.');
  let opaque = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] === 255) opaque++;
  const room = Math.max(0, Math.floor(opaque * 3 / 8) - 4);
  if (text.length > room) throw new Error(`The message needs ${text.length} bytes, but the opaque pixels of this image hold ${room}. Use a larger image or one with fewer transparent parts.`);
  const bytes = new Uint8Array(4 + text.length);
  new DataView(bytes.buffer).setUint32(0, text.length);
  bytes.set(text, 4);
  const next = carrierBits(data);
  for (const byte of bytes) for (let shift = 7; shift >= 0; shift--) { const at = next(); data[at] = data[at] & 0xfe | byte >> shift & 1; }
  return text.length;
}
function findMessage(data) {
  const read = (everyPixel, options) => {
    const next = carrierBits(data, everyPixel);
    const byte = () => { let value = 0; for (let i = 0; i < 8; i++) value = value * 2 + (data[next()] & 1); return value; };
    let size = 0;
    for (let i = 0; i < 4; i++) size = size * 256 + byte();
    if (!size || size > data.length / 4 * 3 / 8 - 4) return null;
    const bytes = new Uint8Array(size);
    for (let i = 0; i < size; i++) bytes[i] = byte();
    try { return { text: new TextDecoder('utf-8', options).decode(bytes), size }; } catch { return null; }
  };
  return read(false, { fatal: true, ignoreBOM: true }) || read(true, { fatal: true, ignoreBOM: true }) || read(false) || read(true);
}
async function checkHidden(blob, message) {
  const image = await createImageBitmap(blob);
  try {
    const canvas = imageCanvas(image);
    const found = findMessage(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data);
    if (found?.text !== message.toWellFormed?.() && found?.text !== message) throw new Error('The message could not be read back from this image, so no file was made. Try another image.');
  } finally { image.close?.(); }
}
tools['stego-tool'] = tool('Hide a message in an image using LSB encoding, or reveal a message hidden with this tool.', [files('image/*', false, 'Choose an image (PNG works best)'), choice('mode', 'Mode', ['Hide message', 'Reveal message']), asSecret(text('message', 'Message to hide', 'Secret message'))], async ({ files: chosen, mode, message }) => {
  const file = requireFile(chosen, 'image');
  const source = await imageOf(file);
  try {
    const canvas = imageCanvas(source), ctx = canvas.getContext('2d', { willReadFrequently: true });
    const image = ctx.getImageData(0, 0, source.width, source.height);
    if (mode === 'Hide message') {
      const size = hideMessage(image.data, message);
      ctx.putImageData(image, 0, 0);
      const result = await imageResult(canvas, 'stego');
      await checkHidden(result.files[0].blob, message);
      return { ...result, stats: { ...(result.stats || {}), Bytes: size } };
    }
    const found = findMessage(image.data);
    if (!found) throw new Error('No hidden message found in this image.');
    return { text: found.text, stats: { Bytes: found.size } };
  } finally { source.close?.(); }
}, { secret: true });
// Packs pictures into equal cells, by default as large as the largest one, and lists where each one is.
async function packSprites(files, { columns, padding, cell = 0, background }, { signal } = {}) {
  requireFile(files, 'source image');
  const loaded = [], names = new Set();
  try {
    for (const file of files) {
      const img = await namedImage(file, signal);
      loaded.push({ img: cell && Math.max(img.width, img.height) > cell ? resize(img, { width: cell, height: cell }) : img });
      if (loaded.at(-1).img !== img) img.close?.();
      // The map needs one name per picture. walk.png and walk.gif keep their endings, two walk.png get a number.
      const plain = basename(file.name), twin = files.some(other => other !== file && basename(other.name) === plain);
      let name = twin ? file.name : plain;
      for (let count = 2; names.has(name); count++) name = `${file.name} (${count})`;
      names.add(name);
      loaded.at(-1).name = name;
    }
    const cols = columns > 0 ? Math.min(columns, loaded.length) : Math.ceil(Math.sqrt(loaded.length));
    const cellW = cell || Math.max(...loaded.map(entry => entry.img.width)), cellH = cell || Math.max(...loaded.map(entry => entry.img.height));
    const rows = Math.ceil(loaded.length / cols);
    const canvas = sizedCanvas(cols * cellW + padding * (cols + 1), rows * cellH + padding * (rows + 1), 'The sheet would have', 'Choose another number of columns, or fewer or smaller pictures.');
    const ctx = canvas.getContext('2d');
    if (background) { ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height); }
    const frames = [];
    loaded.forEach((entry, i) => {
      const x = padding + (i % cols) * (cellW + padding), y = padding + Math.floor(i / cols) * (cellH + padding);
      ctx.drawImage(entry.img, x, y);
      frames.push([entry.name, { x, y, w: entry.img.width, h: entry.img.height }]);
    });
    const result = await imageResult(canvas, 'sprite-sheet');
    return { ...result, stats: { ...result.stats, Frames: loaded.length, Columns: cols, Rows: rows }, text: JSON.stringify(Object.fromEntries(frames), null, 2) };
  } finally { for (const entry of loaded) entry.img.close?.(); }
}
tools['sprite-sheet'] = tool('Pack images into a sprite sheet grid with padding and give the frame positions as JSON.', [files('image/*', true, 'Choose images'), number('columns', 'Columns (0 = automatic)', 0, { min: 0, max: 64 }), number('padding', 'Padding (px)', 0, { min: 0, max: 256 })],
  ({ files, columns, padding }, context) => packSprites(files, { columns, padding }, context));
tools['sprite-sheet-generator'] = tool('Pack sprites into one transparent sheet at their own size and list the position of every frame.', [multiple, layoutField(['Grid', 'Vertical', 'Horizontal']), columnsField, { ...cellField, label: 'Cell size (px, 0 for the largest sprite)', value: 0, min: 0 }, { ...gapField, value: 0 }, toggle('fill', 'Fill the background'), tint],
  ({ files, layout, columns, cell, gap, fill, background }, context) => packSprites(files, { columns: columnsOf(layout, columns, files.length), padding: gap, cell, background: fill && background }, context),
  { upgrade: values => ({ ...isWholeLayout(values) ? newDefaults(values, { cell: [360, 0], gap: [10, 0] }) : values, ...values.background && { fill: values.background !== '#ffffff' } }) });
tools['barcode-preparer'] = tool('Enlarge a barcode photo and turn it pure black and white so scanners can read it.', [imageFiles, choice('scale', 'Scale', ['2x', '3x', '4x']), toggle('invert', 'Invert (white on black)')], async ({ files, scale, invert }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const wanted = Number(scale[0]);
    const factor = wanted * shrinkToFit(image.width * wanted, image.height * wanted);
    const canvas = canvasOf(Math.max(1, Math.floor(image.width * factor)), Math.max(1, Math.floor(image.height * factor)));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = flattenPixels(imageData.data);
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) {
      const luma = data[i] * 0.299 + data[i + 1] * 0.587 + data[i + 2] * 0.114;
      const value = luma < 128 ? 0 : 255;
      const applied = invert ? 255 - value : value;
      if (applied === 0) dark++;
      data[i] = data[i + 1] = data[i + 2] = applied;
    }
    ctx.putImageData(imageData, 0, 0);
    const result = await imageResult(canvas, basename(file.name) + '-barcode-ready');
    return { ...result, stats: { ...(result.stats || {}), 'Dark pixels (%)': Math.round(dark / (data.length / 4) * 1000) / 10 }, ...factor < wanted && { note: `The image was enlarged ${factor.toFixed(2)} times instead of ${wanted} times. ${limitText}.` } };
  } finally { image.close?.(); }
});
tools['steganography-tool'] = tool('Hide text in image pixels (LSB), or extract hidden text. Not encryption.', [choice('mode', 'Mode', ['Embed text', 'Extract text']), imageFiles, asSecret(text('secret', 'Secret text (embed mode)', 'Meet at the lab at noon'))], async ({ mode, files, secret }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const canvas = imageCanvas(image);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (mode === 'Embed text') {
      hideMessage(imageData.data, secret);
      ctx.putImageData(imageData, 0, 0);
      const result = await imageResult(canvas, basename(file.name) + '-with-secret');
      await checkHidden(result.files[0].blob, secret);
      return { ...result, note: 'Anyone can extract this text with the Extract mode. Use encryption first for real secrecy.' };
    }
    const found = findMessage(imageData.data);
    if (!found) throw new Error('No valid hidden message header was found in this image (or it was recompressed, which destroys the data).');
    return { text: found.text, stats: { 'Message bytes': found.size } };
  } finally { image.close?.(); }
}, { secret: true });
async function sampledImage(file, columns) {
  const image = await imageOf(file);
  try {
    const cols = Math.max(8, Math.min(300, Math.round(Number(columns))));
    const rowsFor = (cellHeight, most) => textRows(image, cols, cellHeight, most);
    return { image, cols, rowsFor };
  } catch (error) { image.close?.(); throw error; }
}
tools['ansi-art-converter'] = tool('Convert an image to colored half-block ANSI art with a live preview.', [imageFiles, number('columns', 'Columns', 100, { min: 20, max: 240 })], async ({ files, columns }) => {
  const file = requireFile(files, 'image');
  const { image, cols, rowsFor } = await sampledImage(file, columns);
  const most = Math.floor(200000 / cols);
  try {
    // A half block is as high as it is wide. A line of text shows two rows of them.
    const rows = Math.ceil(rowsFor(1, most) / 2) * 2;
    const small = canvasOf(cols, rows);
    drawSmooth(small.getContext('2d'), image, 0, 0, cols, rows);
    const data = flattenPixels(small.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cols, rows).data);
    const pixel = (x, y) => { const at = (y * cols + x) * 4; return [data[at], data[at + 1], data[at + 2]]; };
    const ansiLines = [], htmlLines = [];
    for (let y = 0; y < rows; y += 2) {
      let ansi = '', html = '', style = '';
      for (let x = 0; x < cols; x++) {
        const top = pixel(x, y);
        const bottom = pixel(x, y + 1);
        ansi += `\x1b[38;2;${top[0]};${top[1]};${top[2]}m\x1b[48;2;${bottom[0]};${bottom[1]};${bottom[2]}m▀`;
        const colors = `color:rgb(${top});background:rgb(${bottom})`;
        html += colors === style ? '▀' : `${style && '</span>'}<span style="${colors}">▀`;
        style = colors;
      }
      ansiLines.push(ansi + '\x1b[0m');
      htmlLines.push(html + '</span>');
    }
    const ansiText = ansiLines.join('\n') + '\n';
    return { html: `<pre style="font-family:monospace;font-size:10px;line-height:1;white-space:pre">${htmlLines.join('\n')}</pre>`, text: ansiText, files: [download(basename(file.name) + '.ans.txt', ansiText, 'text/plain')], stats: { Columns: cols, Rows: ansiLines.length }, ...squeezedNote(image, cols, 1, most) };
  } finally { image.close?.(); }
});
tools['braille-art-converter'] = tool('Convert an image to Unicode Braille art.', [imageFiles, number('columns', 'Columns', 100, { min: 20, max: 300 })], async ({ files, columns }) => {
  const file = requireFile(files, 'image');
  const { image, cols, rowsFor } = await sampledImage(file, columns);
  try {
    const cellRows = Math.max(1, Math.round(rowsFor(2) / 4));
    const pixelRows = cellRows * 4;
    const small = canvasOf(cols * 2, pixelRows);
    drawSmooth(small.getContext('2d'), image, 0, 0, cols * 2, pixelRows);
    const data = flattenPixels(small.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cols * 2, pixelRows).data);
    const dark = (x, y) => {
      const at = (y * cols * 2 + x) * 4;
      return data[at] * 0.299 + data[at + 1] * 0.587 + data[at + 2] * 0.114 < 140;
    };
    const bits = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];
    const linesOut = [];
    for (let row = 0; row < cellRows; row++) {
      let line = '';
      for (let col = 0; col < cols; col++) {
        let value = 0;
        for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 2; dx++) {
          if (dark(col * 2 + dx, row * 4 + dy)) value |= bits[dy][dx];
        }
        line += String.fromCodePoint(0x2800 + value);
      }
      linesOut.push(line.trimEnd());
    }
    const text = linesOut.join('\n') + '\n';
    return { text, files: [download(basename(file.name) + '.braille.txt', text, 'text/plain')], stats: { Columns: cols, Rows: cellRows }, ...squeezedNote(image, cols, 2) };
  } finally { image.close?.(); }
});
const safeZones = {
  'TikTok (9:16)': { w: 9, h: 16, zones: [['Top bar / tabs', 0, 0, 1, 0.09], ['Like, comment and share', 0.82, 0.3, 0.18, 0.48], ['Caption and buttons', 0, 0.78, 1, 0.22]] },
  'Reels (9:16)': { w: 9, h: 16, zones: [['Top bar / tabs', 0, 0, 1, 0.08], ['Like, comment and share', 0.84, 0.44, 0.16, 0.38], ['Caption and audio row', 0, 0.82, 1, 0.18]] },
  'Shorts (9:16)': { w: 9, h: 16, zones: [['Top bar / tabs', 0, 0, 1, 0.07], ['Like, comment and share', 0.84, 0.4, 0.16, 0.4], ['Title and channel', 0, 0.8, 1, 0.2]] },
  'Feed post (4:5)': { w: 4, h: 5, zones: [['Header row', 0, 0, 1, 0.1], ['Caption area', 0, 0.9, 1, 0.1]] },
};
tools['social-safe-zone-checker'] = tool('Show which parts of an image TikTok, Reels, Shorts or a feed post cover with their own buttons.', [imageFiles, choice('platform', 'Platform', Object.keys(safeZones))], async ({ files, platform }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    await needTextLines();
    const zoneSet = safeZones[platform];
    const height = 900, width = Math.round(height * zoneSet.w / zoneSet.h);
    const canvas = canvasOf(width, height);
    const ctx = canvas.getContext('2d');
    const sourceAspect = image.width / image.height, targetAspect = width / height;
    let sx = 0, sy = 0, sw = image.width, sh = image.height;
    if (sourceAspect > targetAspect) { sw = Math.round(image.height * targetAspect); sx = Math.round((image.width - sw) / 2); }
    else { sh = Math.round(image.width / targetAspect); sy = Math.round((image.height - sh) / 2); }
    drawSmooth(ctx, image, sx, sy, sw, sh, 0, 0, width, height);
    for (const [label, zx, zy, zw, zh] of zoneSet.zones) {
      ctx.fillStyle = 'rgba(214, 40, 57, 0.42)';
      ctx.fillRect(zx * width, zy * height, zw * width, zh * height);
      ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = 2;
      ctx.strokeRect(zx * width, zy * height, zw * width, zh * height);
      ctx.fillStyle = '#ffffff';
      fitText(ctx, px => `bold ${px}px sans-serif`, label, 17, zw * width - 20, zh * height - 26).lines.forEach((line, i) => ctx.fillText(line, zx * width + 10, zy * height + 26 + i * 21));
    }
    const result = await imageResult(canvas, 'safe-zones-' + platform.toLowerCase().match(/[a-z0-9]+/g).join('-'));
    return { ...result, note: 'Red areas are where the app draws its own interface. Keep faces and text out of them.', stats: { Platform: platform, Zones: zoneSet.zones.length } };
  } finally { image.close?.(); }
});
tools['thumbnail-ab-sheet'] = tool('Lay thumbnail variants A, B, C… on one comparison sheet.', [multiple, toggle('labels', 'Letter badges')], async ({ files, labels }, { signal } = {}) => {
  requireFile(files, 'image');
  const cellW = 640, cellH = 360, cols = 2;
  const rows = Math.ceil(files.length / cols);
  const canvas = sizedCanvas(cols * cellW + 24, Math.max(rows * cellH + 24, rows * (cellH + 8) + 8), 'The sheet would have', 'Choose fewer pictures.');
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const [index, file] of files.entries()) {
    const image = await namedImage(file, signal);
    try {
      const col = index % cols, row = Math.floor(index / cols);
      const x = 8 + col * (cellW + 8), y = 8 + row * (cellH + 8);
      const sourceAspect = image.width / image.height, targetAspect = cellW / cellH;
      let sx = 0, sy = 0, sw = image.width, sh = image.height;
      if (sourceAspect > targetAspect) { sw = Math.round(image.height * targetAspect); sx = Math.round((image.width - sw) / 2); }
      else { sh = Math.round(image.width / targetAspect); sy = Math.round((image.height - sh) / 2); }
      drawSmooth(ctx, image, sx, sy, sw, sh, x, y, cellW, cellH);
      if (labels) {
        ctx.fillStyle = '#d3f578';
        ctx.beginPath(); ctx.arc(x + 34, y + 34, 24, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#101512'; ctx.font = 'bold 30px sans-serif'; ctx.textAlign = 'center';
        ctx.fillText(letters[index] || String(index + 1), x + 34, y + 44);
        ctx.textAlign = 'left';
      }
    } finally { image.close?.(); }
  }
  return imageResult(canvas, 'thumbnail-ab-sheet');
});

// The text of a page that the OCR engine has read. Fewer than 100 words that the engine does not trust itself are specks and
// shadows on a page without text. A page full of doubtful words keeps them, and so do several lines of five words, which only
// blurred or written text has.
const isWord = word => /[\p{L}\p{N}]/u.test(word.text), isSure = word => word.confidence > 75 && /[\p{L}\p{N}]{2}/u.test(word.text);
const linesOf = ({ blocks }) => (blocks || []).flatMap(block => block.paragraphs.flatMap(({ lines }) => lines.map(({ words }) => words)));
export function pageText(page) {
  const lines = linesOf(page), words = lines.flat();
  // Specks can look exactly like a dash or an equals sign, so only words with letters or digits count.
  const real = words.filter(isWord), trust = real.reduce((sum, word) => sum + word.confidence, 0) / real.length;
  const doubtful = words.length < 100 && lines.filter(line => line.filter(isWord).length >= 5).length < 2 && real.filter(isSure).length * 10 < words.length && !(trust >= 60);
  return doubtful ? '' : page.text.trim();
}
const pagesNamed = pages => `page${pages.length === 1 ? '' : 's'} ${pages.join(', ')}`;
// What to say about the pages, given as { text, confidence }
export function pageNotes(pages) {
  const those = wanted => pages.flatMap((page, i) => wanted(page) ? [i + 1] : []), named = list => pages.length === 1 ? 'this page' : pagesNamed(list);
  const empty = those(({ text }) => !text), poor = those(({ text, confidence }) => text && confidence < 60);
  return [empty.length && empty.length < pages.length && `No text was found on ${named(empty)}.`,
    poor.length && `The text on ${named(poor)} is hard to read, so many of its words are probably wrong. A sharper scan helps.`].filter(Boolean);
}
tools['ocr-studio'] = tool('Read the English text out of an image or a scanned PDF (OCR) without uploading it.', [choice('mode', 'Mode', ['Image', 'Scanned PDF']), usedWith({ mode: 'Image' }, imageFiles), usedWith({ mode: 'Scanned PDF' }, files('application/pdf,.pdf', false, 'Or choose a scanned PDF', 'pdfFile')), field('password', 'PDF password (if required)', '', 'password', { optional: true }), toggle('upscale', 'Upscale small images 2x for accuracy', true)], async ({ mode, files, pdfFile, password, upscale }, { signal, progress }) => {
  const { default: Tesseract } = await ofEngine('OCR', import('tesseract.js'));
  await needFiles('OCR', ['/ocr/worker.min.js', '/ocr/eng.traineddata.gz']);
  const starting = ofEngine('OCR', Tesseract.createWorker('eng', 1, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr',
    langPath: '/ocr',
    gzip: true,
    cacheMethod: 'none',
    logger: message => { if (message.status) progress?.(`OCR: ${message.status} (${Math.round((message.progress || 0) * 100)}%)`); },
  }));
  // Recognition cannot be interrupted. Ending the engine is what stops it.
  const read = work => untilStopped(work, signal);
  try {
    const worker = await read(starting);
    // Without a resolution the engine expects 70 dots per inch and takes the lines of a table for letters.
    await read(worker.setParameters({ user_defined_dpi: '300' }));
    // The pages to read, and `small`, the picture in its own size when it was enlarged.
    const pages = [];
    let small = null;
    if (mode === 'Scanned PDF') {
      const file = requireFile(pdfFile, 'scanned PDF');
      const { pdfView, renderPage } = await import('./pdf.js');
      const view = await pdfView(file, password);
      if ((await import('../shared/pdf-open.js')).isCutOff(file)) rememberNote(file, 'The end of this PDF is missing. Every page that could be found was read, but pages or parts of them can be missing.');
      try {
        for (let index = 0; index < view.numPages; index++) {
          progress?.(`Rendering page ${index + 1} of ${view.numPages}…`);
          const { canvas } = await read(renderPage(view, index, 2.5));
          pages.push(canvas);
        }
      } finally { await view.loadingTask.destroy().catch(() => {}); }
    } else {
      const file = requireFile(files, 'image');
      const image = await imageOf(file);
      try {
        const source = flattenCanvas(imageCanvas(image));
        // Long screenshots are enlarged as far as a canvas allows.
        const factor = upscale && source.width < 1600 ? 2 * shrinkToFit(source.width * 2, source.height * 2) : 1;
        if (factor > 1) {
          const scaled = canvasOf(Math.floor(source.width * factor), Math.floor(source.height * factor));
          drawSmooth(scaled.getContext('2d'), source, 0, 0, scaled.width, scaled.height);
          pages.push(scaled);
          small = source;
        } else pages.push(source);
      } finally { image.close?.(); }
    }
    // The engine first looks where on a page there is text, and straightens it. Its own default takes a whole page for one
    // block of text, which reads words into the noise of a blank page. Looking for columns too would tear rows apart.
    const recognize = async (canvas, mode) => {
      await read(worker.setParameters({ tessedit_pageseg_mode: mode }));
      const { data } = await read(worker.recognize(canvas, { rotateAuto: mode === Tesseract.PSM.SINGLE_COLUMN }, { text: true, blocks: true }));
      return { text: pageText(data), confidence: data.confidence, sure: linesOf(data).flat().filter(isSure).length };
    };
    const found = [];
    for (const [index, canvas] of pages.entries()) {
      progress?.(`Reading page ${index + 1} of ${pages.length}…`);
      let page = await recognize(canvas, Tesseract.PSM.SINGLE_COLUMN);
      // It overlooks single characters and strongly tilted text. A confidence of 0 means that it saw no place with text.
      if (!page.text && !page.confidence) {
        const block = await recognize(canvas, Tesseract.PSM.SINGLE_BLOCK);
        if (block.text && block.confidence >= 60) page = block;
      }
      // Thick lines of a table become too thick when a picture is enlarged.
      if (small && page.sure < 10) {
        const own = await recognize(small, Tesseract.PSM.SINGLE_COLUMN);
        if (own.text && own.sure > page.sure) page = own;
      }
      found.push(page);
    }
    const texts = found.map(page => page.text).filter(Boolean);
    const text = texts.join('\n\n') + '\n';
    const confidences = found.filter(page => page.text).map(page => page.confidence);
    const average = confidences.length ? Math.round(confidences.reduce((sum, value) => sum + value, 0) / confidences.length) : 0;
    return { stats: { Pages: pages.length, 'Mean confidence (%)': average }, text: texts.length ? text : '', files: texts.length ? [download(((mode === 'Scanned PDF' ? pdfFile?.[0]?.name : files?.[0]?.name) || 'ocr-result').replace(/\.[^.]+$/, '') + '-ocr.txt', text, 'text/plain')] : [], note: [!texts.length && 'No text was recognized. Try a sharper scan or upscale.', ...pageNotes(found), 'English only. Language data and engines are served locally from /ocr.'].filter(Boolean).join(' ') };
  } finally { void starting.then(worker => worker.terminate()).catch(() => {}); }
});
const pngCrcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();
const pngCrc = bytes => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = pngCrcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};
function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, pngCrc(out.subarray(4, 8 + data.length)));
  return out;
}
tools['png-quantize'] = tool('Quantize an image to a PNG-8 indexed palette (at most 256 colors) for smaller files.', [imageFiles, choice('colors', 'Maximum colors', ['256', '128', '64', '32']), toggle('dither', 'Bayer dithering', true)], async ({ files, colors, dither }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  let canvas;
  try { canvas = imageCanvas(image); } finally { image.close?.(); }
  const { width, height } = canvas;
  const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  await needPng();
  const { palette, indexes } = indexedPicture(pixels, width, Number(colors), dither);
  const alphas = palette.map(color => color[3]);
  // Few colors need only 1, 2 or 4 bits for each pixel. A row begins with a byte that names its filter, here none.
  const depth = [1, 2, 4].find(bits => palette.length <= 2 ** bits) || 8, each = 8 / depth, row = 1 + Math.ceil(width / each);
  const raw = new Uint8Array(height * row);
  for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) raw[y * row + 1 + Math.floor(x / each)] |= indexes[i] << 8 - depth * (x % each + 1);
  const compressed = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr = new DataView(new ArrayBuffer(13));
  ihdr.setUint32(0, width);
  ihdr.setUint32(4, height);
  ihdr.setUint8(8, depth);
  ihdr.setUint8(9, 3);
  const plte = new Uint8Array(palette.length * 3);
  palette.forEach((color, index) => plte.set(color.slice(0, 3), index * 3));
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', new Uint8Array(ihdr.buffer)), pngChunk('PLTE', plte)];
  if (alphas.some(alpha => alpha < 255)) {
    let lastAlpha = alphas.length - 1;
    while (lastAlpha > 0 && alphas[lastAlpha] === 255) lastAlpha--;
    parts.push(pngChunk('tRNS', new Uint8Array(alphas.slice(0, lastAlpha + 1))));
  }
  parts.push(pngChunk('IDAT', compressed), pngChunk('IEND', new Uint8Array(0)));
  const blob = new Blob(parts, { type: 'image/png' });
  return { stats: { 'Colors used': palette.length, 'Input bytes': file.size, 'Output bytes': blob.size, 'Saved (%)': file.size ? Math.round((1 - blob.size / file.size) * 100) : 0, Dimensions: width + ' × ' + height }, files: [download(basename(file.name) + '-png8.png', blob, 'image/png')] };
});
const psdField = files('.psd', false, 'Choose a PSD file');
tools['psd-info'] = tool('Inspect a Photoshop PSD: dimensions, layer stack from bottom to top, groups, opacity, blend modes, masks, and visibility.', [
  psdField,
], async ({ files: chosen }) => {
  await needPsd();
  const { width, height, depth, entries, merged, cut, notes } = await readPsdFile(await bytesOf(requireFile(chosen)), { need: 'list' });
  const layers = entries.filter(entry => !entry.group).length, groups = entries.length - layers, stored = cut ? 'Incomplete' : merged ? 'Yes' : 'No';
  const lines = [
    `Document: ${width} × ${height}px, ${depth} bits per channel`,
    `Layers: ${layers}${groups ? ` in ${groups} group${groups === 1 ? '' : 's'}` : ''}`,
    `Stored composite: ${stored.toLowerCase()}`,
    '',
    ...entries.map(entry => [
      '  '.repeat(entry.depth + 1) + entry.name + (entry.group ? ' (group)' : ` — ${entry.width}×${entry.height} at ${entry.left},${entry.top}`),
      `opacity ${Math.round(entry.opacity * 100)}%`, entry.blend, entry.clipped && 'clipped to the layer below', entry.masked && 'mask', entry.hidden && 'hidden', !entry.group && !entry.pixels && 'no raster data',
    ].filter(Boolean).join(' · ')),
  ];
  return {
    text: lines.join('\n'),
    stats: { Width: width, Height: height, Layers: layers, Groups: groups, 'Stored composite': stored },
    note: psdNotes({ notes: notes.nothing ? notes : { reversed: notes.reversed } }).join(' ') || undefined,
  };
});
tools['psd-to-png'] = tool('Flatten a Photoshop PSD to a PNG using its stored composite when present, otherwise compositing the visible layers in order.', [
  psdField,
], async ({ files: chosen }) => {
  await needPsd();
  const file = requireFile(chosen), psd = await readPsdFile(await bytesOf(file), { need: 'picture' });
  if (psd.notes.nothing) throw new Error(psdNotes(psd).join(' '));
  const { width, height } = psd, { data } = psd.merged || flattenLayers(psd.layers, width, height);
  const canvas = canvasOf(width, height);
  canvas.getContext('2d').putImageData(new ImageData(data, width, height), 0, 0);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not render the PSD composite.');
  return {
    files: [download(basename(file.name) + '-flattened.png', blob, 'image/png')],
    stats: { Layers: psd.entries.filter(entry => !entry.group).length, Width: width, Height: height, 'Stored composite': psd.cut ? 'Incomplete' : psd.merged ? 'Yes' : 'No' },
    note: [
      !psd.merged && `${psd.cut ? 'The merged picture in this file is cut off' : 'This file holds no merged picture'}, so its visible layers were drawn over each other.`,
      ...psdNotes({ depth: psd.depth, notes: psd.merged ? { incomplete: psd.notes.incomplete } : { ...psd.notes, merged: [] } }),
    ].filter(Boolean).join(' ') || undefined,
  };
});
