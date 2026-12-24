import { removeImageMetadata } from '../image-metadata.js';
import { canvasOf, drawFiltered, flattenCanvas, flattenPixels, imageBlob } from '../shared/canvas.js';
import { readSVG, rememberRemoved, svgText } from '../shared/svg.js';
import { text, field, files, number, choice, color, toggle, tool, download, basename, bytesOf, requireFile, clamp, asHex, toBase64 } from './schema.js';

export const tools = {};
const imageFiles = files('image/*,.heic,.heif,.avif,.svg,.ico');
const multiple = { ...imageFiles, multiple: true, label: 'Choose images' };
const formatField = choice('format', 'Output format', ['PNG', 'JPEG', 'WebP', 'AVIF']);
const qualityField = number('quality', 'Quality (%)', 82, { min: 1, max: 100 });
const tint = color('background', 'Background', '#ffffff');
const dimensions = (width = 800, height = 600) => [number('width', 'Width (px)', width, { min: 0, max: 10000 }), number('height', 'Height (px)', height, { min: 0, max: 10000 })];
const filterChoices = ['None', 'Grayscale', 'Sepia', 'Invert', 'Duotone', 'Posterize', 'Threshold', 'Emboss', 'Edges', 'Sketch', 'Halftone', 'Pixelate', 'Colorize', 'Vignette', 'Grain', 'Blur', 'Sharpen', 'Gamma', 'Hue shift', 'Solarize', 'Protanopia', 'Deuteranopia', 'Tritanopia'];
const effects = [choice('filter', 'Filter', filterChoices), number('amount', 'Strength (%)', 50, { min: 0, max: 100 }), color('ink', 'Color', '#7678ed'), color('light', 'Highlight', '#f8ecbe')];

export { canvasOf, imageBlob };
export async function imageOf(file) {
  let payload = file;
  if (/\.svg$/i.test(file.name || '') || file.type === 'image/svg+xml') {
    const clean = await readSVG(await svgText(file), { still: true });
    payload = new Blob([clean.markup], { type: 'image/svg+xml' });
    rememberRemoved(file, clean.removed);
  }
  if (/\.hei[cf]$/i.test(file.name || '') || /^image\/hei[cf]$/.test(file.type)) {
    const { heicTo } = await import('heic-to/csp');
    payload = await heicTo({ blob: file, type: 'image/png' });
  }
  try { return await createImageBitmap(payload); }
  catch {
    const url = URL.createObjectURL(payload);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } catch { throw new Error('The browser could not decode this image.'); }
    finally { URL.revokeObjectURL(url); }
  }
}
export function imageCanvas(image) {
  const canvas = canvasOf(image.width, image.height);
  canvas.getContext('2d').drawImage(image, 0, 0);
  return canvas;
}
const ext = format => format === 'JPEG' ? 'jpg' : format.toLowerCase();
export async function imageResult(canvas, name, format = 'PNG', quality = 90, original) {
  const output = await imageBlob(canvas, format, quality);
  const stats = { Dimensions: `${canvas.width} × ${canvas.height}`, Bytes: output.size };
  if (original) {
    stats['Original bytes'] = original.size;
    stats['Size change'] = `${Math.round((output.size / original.size - 1) * 100)}%`;
  }
  return { stats, files: [download(`${name}.${ext(format)}`, output)] };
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
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}
function crop(image, { x = 0, y = 0, width, height, circle }) {
  if (x >= image.width || y >= image.height) throw new Error('The crop starts outside the image.');
  const w = Math.min(width || image.width - x, image.width - x);
  const h = Math.min(height || image.height - y, image.height - y);
  const canvas = canvasOf(circle ? Math.min(w, h) : w, circle ? Math.min(w, h) : h);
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
  const canvas = canvasOf(Math.ceil(image.width * abs(Math.cos(radians)) + image.height * abs(Math.sin(radians))),
    Math.ceil(image.width * abs(Math.sin(radians)) + image.height * abs(Math.cos(radians))));
  const ctx = canvas.getContext('2d');
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.scale(horizontal ? -1 : 1, vertical ? -1 : 1);
  ctx.drawImage(image, -image.width / 2, -image.height / 2);
  return canvas;
}
function decorated(image, { padding = 28, radius = 15, background = '#d9ddd5', frame = 'Image', title = 'Preview' }) {
  const top = frame === 'Image' ? 0 : frame === 'Phone' ? 34 : 39;
  const canvas = canvasOf(image.width + padding * 2, image.height + padding * 2 + top);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(padding, padding, image.width, image.height + top, radius);
  ctx.clip();
  if (top) {
    ctx.fillStyle = frame === 'Phone' ? '#161819' : '#202522';
    ctx.fillRect(padding, padding, image.width, top);
    if (frame === 'Windows') {
      ctx.fillStyle = '#eee'; ctx.font = '15px sans-serif'; ctx.fillText('—   □   ×', padding + image.width - 70, padding + 23);
    } else if (frame !== 'Phone') {
      ['#ff726a', '#f4c04b', '#9bd874'].forEach((value, i) => {
        ctx.fillStyle = value; ctx.beginPath(); ctx.arc(padding + 16 + i * 16, padding + 19, 4, 0, 2 * Math.PI); ctx.fill();
      });
    }
    ctx.fillStyle = '#e9ecea'; ctx.font = '14px system-ui'; ctx.textAlign = 'center';
    ctx.fillText(title, canvas.width / 2, padding + 24, Math.max(1, image.width - 100));
  }
  ctx.drawImage(image, padding, padding + top);
  ctx.restore();
  return canvas;
}
const rgb = value => value.match(/[a-f\d]{2}/gi).map(part => parseInt(part, 16));
function applyFilter(image, { filter, amount = 50, ink = '#7678ed', light = '#f8ecbe' }) {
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
    return canvas;
  }
  if (filter === 'Vignette') {
    const gradient = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * .18, width / 2, height / 2, Math.hypot(width, height) * .5);
    gradient.addColorStop(0, 'transparent');
    gradient.addColorStop(1, `rgba(0,0,0,${strength})`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    return canvas;
  }
  const pixels = ctx.getImageData(0, 0, width, height);
  const values = pixels.data;
  const original = new Uint8ClampedArray(values);
  // Outlines are found by comparing neighbours, so transparent pixels must not pass for black ones.
  if (['Emboss', 'Edges', 'Sketch'].includes(filter)) flattenPixels(original);
  const dark = rgb(ink), bright = rgb(light);
  const matrix = {
    Protanopia: [.567, .433, 0, .558, .442, 0, 0, .242, .758],
    Deuteranopia: [.625, .375, 0, .7, .3, 0, 0, .3, .7],
    Tritanopia: [.95, .05, 0, 0, .433, .567, 0, .475, .525],
  }[filter];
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
      case 'Gamma': out = [r, g, b].map(value => 255 * (value / 255) ** (2 ** (1 - strength * 2))); break;
      case 'Solarize': out = [r, g, b].map(value => value > 255 * strength ? 255 - value : value); break;
      case 'Grain': {
        const delta = (Math.random() - .5) * amount;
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
      default: out = matrix ? Array.from({ length: 3 }, (_, c) => matrix[c * 3] * r + matrix[c * 3 + 1] * g + matrix[c * 3 + 2] * b) : [r, g, b];
    }
    for (let c = 0; c < 3; c++) values[i + c] = out[c];
  }
  ctx.putImageData(pixels, 0, 0);
  return canvas;
}
// Runs `work` for every file and goes on when one fails. Returns [name, reason] rows for the failed files.
async function eachImage(selected, progress, work) {
  const failed = [];
  for (const [i, file] of selected.entries()) {
    progress?.(i);
    try { await work(file, i); }
    catch (error) { failed.push([file.name, error.message]); }
  }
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
async function namedImage(file) {
  try { return await imageOf(file); }
  catch (error) { throw new Error(`${file.name}: ${error.message}`); }
}
function imageTool(id, description, transform, fields = [], output = 'PNG', options = {}) {
  tools[id] = tool(description, [imageFiles, ...fields], async values => {
    const file = requireFile(values.files, 'source image');
    const image = await imageOf(file);
    try {
      const canvas = await transform(image, values);
      return await imageResult(canvas, basename(file.name) + '-localkit', values.format || output, values.quality ?? 90, file);
    } finally { image.close?.(); }
  }, options);
}

imageTool('image-convert', 'Convert a photo or graphic to a different image format.', imageCanvas, [formatField, qualityField]);
for (const [id, format] of Object.entries({
  'jpg-to-png': 'PNG', 'png-to-jpg': 'JPEG', 'jpg-to-webp': 'WebP', 'png-to-webp': 'WebP', 'webp-to-jpg': 'JPEG',
  'webp-to-png': 'PNG', 'avif-to-jpg': 'JPEG', 'avif-to-png': 'PNG', 'bmp-to-png': 'PNG', 'gif-to-png': 'PNG', 'svg-to-png': 'PNG',
})) imageTool(id, `Decode an image and save it as ${format}.`, imageCanvas, format === 'PNG' ? [] : [qualityField], format);
imageTool('image-compress', 'Reduce image size by tuning format and quality.', imageCanvas, [{ ...formatField, value: 'WebP' }, qualityField]);
imageTool('image-optimizer', 'Save a compact WebP optimized for the web.', imageCanvas, [qualityField], 'WebP');
for (const id of ['remove-metadata', 'exif-remover']) {
  tools[id] = tool('Remove EXIF and other metadata from JPEG, PNG and WebP without re-encoding image data.', [
    files('image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp', true, 'Choose images'),
  ], async ({ files: selected }) => {
    requireFile(selected, 'JPEG, PNG or WebP image');
    const cleaned = [], repaired = [];
    let removed = 0;
    const failed = await eachImage(selected, null, async file => {
      const result = await removeImageMetadata(file);
      removed += result.removed;
      if (result.repaired) repaired.push(file.name);
      const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[result.blob.type];
      cleaned.push(download(basename(file.name) + '-clean.' + extension, result.blob));
    });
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
const cropFields = [number('x', 'Left (px)', 0, { min: 0 }), number('y', 'Top (px)', 0, { min: 0 }), ...dimensions(0, 0)];
const rotateFields = [number('angle', 'Rotation (degrees)', 90, { min: -360, max: 360, step: 'any' }), toggle('horizontal', 'Flip horizontally'), toggle('vertical', 'Flip vertically')];
imageTool('image-resize', 'Resize by pixels or percentage with optional aspect ratio lock.', resize, resizeFields);
imageTool('image-crop', 'Crop an image to a rectangular region in pixels.', crop, cropFields);
imageTool('circle-crop', 'Crop a circular avatar with transparent corners.', (image, options) => crop(image, { ...options, circle: true }), cropFields);
imageTool('image-rotate', 'Rotate an image and optionally mirror either axis.', turn, rotateFields);
imageTool('image-flip', 'Flip an image horizontally or vertically.', turn, [{ ...rotateFields[1], value: true }, rotateFields[2]]);
imageTool('image-transform', 'Rotate, flip and scale an image in one export.', (image, options) => resize(turn(image, options), options), [...rotateFields, ...widthHeight]);
const frameFields = [number('padding', 'Frame padding (px)', 32, { min: 0, max: 500 }), number('radius', 'Corner radius (px)', 16, { min: 0, max: 300 }), { ...tint, value: '#333e4b' }, field('title', 'Window title', 'Preview')];
for (const [id, frame] of Object.entries({
  'screenshot-studio': 'Browser', 'browser-mockup': 'Browser', 'macos-window-frame': 'macOS',
  'windows-window-frame': 'Windows', 'phone-mockup': 'Phone', 'laptop-mockup': 'Laptop', 'image-border': 'Image',
})) {
  imageTool(id, 'Frame a screenshot or image on a colored backdrop.', (image, options) => decorated(image, { ...options, frame }), frame === 'Image' ? frameFields.slice(0, 3) : frameFields);
}
imageTool('rounded-corners', 'Round image corners and preserve transparent edges.', (image, { radius }) => {
  const canvas = canvasOf(image.width, image.height);
  const ctx = canvas.getContext('2d');
  ctx.beginPath(); ctx.roundRect(0, 0, canvas.width, canvas.height, radius); ctx.clip(); ctx.drawImage(image, 0, 0);
  return canvas;
}, [number('radius', 'Radius (px)', 20, { min: 0 })]);
for (const id of ['image-filters', 'image-effects']) imageTool(id, 'Apply filters and export a new image.', applyFilter, effects);
for (const [id, filter] of Object.entries({
  'grayscale-image': 'Grayscale', 'sepia-filter': 'Sepia', 'invert-image': 'Invert',
  'duotone-generator': 'Duotone', 'posterize-image': 'Posterize', 'threshold-image': 'Threshold',
  'emboss-image': 'Emboss', 'edge-detection': 'Edges', 'photo-to-sketch': 'Sketch',
  'halftone-generator': 'Halftone', 'colorize-image': 'Colorize', 'vignette-effect': 'Vignette',
  'film-grain': 'Grain', 'blur-image': 'Blur', 'sharpen-image': 'Sharpen', 'gamma-correction': 'Gamma',
  'hue-shift': 'Hue shift', 'solarize-image': 'Solarize', 'pixel-art-maker': 'Pixelate',
})) imageTool(id, `Apply the ${filter.toLowerCase()} effect to a local image.`, (image, values) => applyFilter(image, { ...values, filter }),
  ['Grayscale', 'Sepia', 'Invert', 'Emboss', 'Edges', 'Sketch'].includes(filter) ? [] : filter === 'Duotone' || filter === 'Colorize' ? effects.slice(2) : [effects[1]]);
for (const id of ['image-color-blindness', 'color-blindness-simulator']) imageTool(id, 'Approximate how a photo looks with different kinds of color vision.', applyFilter, [choice('filter', 'Simulation', ['Protanopia', 'Deuteranopia', 'Tritanopia'])]);
function caption(image, { caption, position = 'Bottom', ink = '#ffffff', fontSize = 42, opacity = 100, background }) {
  const canvas = imageCanvas(image);
  const ctx = canvas.getContext('2d');
  const inset = Math.max(10, fontSize / 3);
  const rows = caption.split('\n');
  const blockHeight = rows.length * (fontSize * 1.22) + inset * 2;
  const top = position === 'Top' ? 0 : position === 'Center' ? (canvas.height - blockHeight) / 2 : canvas.height - blockHeight;
  ctx.globalAlpha = opacity / 100;
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, top, canvas.width, blockHeight);
  }
  ctx.font = `bold ${fontSize}px system-ui`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = ink;
  ctx.lineWidth = Math.max(1, fontSize / 15);
  ctx.strokeStyle = '#000';
  rows.forEach((row, i) => {
    ctx.strokeText(row, canvas.width / 2, top + inset + i * fontSize * 1.22, Math.max(1, canvas.width - inset * 2));
    ctx.fillText(row, canvas.width / 2, top + inset + i * fontSize * 1.22, Math.max(1, canvas.width - inset * 2));
  });
  return canvas;
}
const captionFields = [text('caption', 'Text'), choice('position', 'Position', ['Bottom', 'Top', 'Center']), color('ink', 'Text color', '#ffffff'), number('fontSize', 'Text size', 42, { min: 5, max: 512 }), number('opacity', 'Opacity (%)', 100, { min: 1, max: 100 })];
for (const id of ['image-watermark', 'meme-generator', 'add-caption', 'add-text-to-image']) imageTool(id, 'Add a text overlay, caption or watermark to an image.', caption, captionFields);
const photoLayers = [
  { ...multiple, id: 'layers', label: 'Add overlay images (optional)' },
  number('layerX', 'Overlay left (px)', 20, { min: 0 }), number('layerY', 'Overlay top (px)', 20, { min: 0 }),
  number('layerWidth', 'Overlay width (px, 0 for original)', 0, { min: 0, max: 10000 }),
  number('layerOpacity', 'Overlay opacity (%)', 100, { min: 0, max: 100 }),
];
const photoAdjust = [
  number('brightness', 'Brightness (%)', 100, { min: 0, max: 250 }),
  number('contrast', 'Contrast (%)', 100, { min: 0, max: 250 }),
  number('saturation', 'Saturation (%)', 100, { min: 0, max: 300 }),
];
const photoShape = [
  choice('shape', 'Annotation shape', ['None', 'Rectangle', 'Ellipse', 'Line']),
  number('shapeX', 'Annotation left', 30, { min: 0 }), number('shapeY', 'Annotation top', 30, { min: 0 }),
  number('shapeWidth', 'Annotation width', 110, { min: 1 }), number('shapeHeight', 'Annotation height', 70, { min: 1 }),
  color('shapeInk', 'Annotation color', '#ef6f62'), number('stroke', 'Annotation line width', 4, { min: 1, max: 50 }),
];
async function editPhoto(image, values) {
  let result = values.x || values.y || values.cropWidth || values.cropHeight ? crop(image, { x: values.x, y: values.y, width: values.cropWidth, height: values.cropHeight }) : imageCanvas(image);
  if (values.angle || values.horizontal || values.vertical) result = turn(result, values);
  if (values.width || values.height) result = resize(result, values);
  if ([values.brightness, values.contrast, values.saturation].some(value => value !== 100)) {
    const adjusted = canvasOf(result.width, result.height);
    const context = adjusted.getContext('2d');
    drawFiltered(context, result, `brightness(${values.brightness}%) contrast(${values.contrast}%) saturate(${values.saturation}%)`);
    result = adjusted;
  }
  if (values.filter !== 'None') result = applyFilter(result, values);
  const ctx = result.getContext('2d');
  ctx.save();
  ctx.globalAlpha = values.layerOpacity / 100;
  for (const layer of values.layers) {
    const overlay = await imageOf(layer);
    try {
      const scale = values.layerWidth ? values.layerWidth / overlay.width : 1;
      ctx.drawImage(overlay, values.layerX, values.layerY, overlay.width * scale, overlay.height * scale);
    } finally { overlay.close?.(); }
  }
  ctx.restore();
  if (values.shape !== 'None') {
    const { shape, shapeX: x, shapeY: y, shapeWidth: width, shapeHeight: height, shapeInk, stroke } = values;
    ctx.beginPath();
    ctx.strokeStyle = shapeInk;
    ctx.lineWidth = stroke;
    if (shape === 'Rectangle') ctx.rect(x, y, width, height);
    else if (shape === 'Ellipse') ctx.ellipse(x + width / 2, y + height / 2, width / 2, height / 2, 0, 0, 2 * Math.PI);
    else { ctx.moveTo(x, y); ctx.lineTo(x + width, y + height); }
    ctx.stroke();
  }
  if (values.caption) result = caption(result, { ...values, ink: '#ffffff' });
  return result;
}
imageTool('photo-editor', 'Crop, rotate, adjust colors, add layers and annotate an image before export.', editPhoto,
  [...rotateFields.map(field => ({ ...field, value: field.id === 'angle' ? 0 : field.value })), ...dimensions(0, 0), toggle('keep', 'Preserve aspect ratio', true),
    ...cropFields.slice(0, 2), number('cropWidth', 'Crop width (px)', 0, { min: 0 }), number('cropHeight', 'Crop height (px)', 0, { min: 0 }),
    ...photoAdjust, ...effects, ...photoLayers, ...photoShape, ...captionFields.filter(field => field.id !== 'ink'), formatField, qualityField]);
tools['photo-editor'].preview = async values => {
  const image = await imageOf(requireFile(values.files, 'source image'));
  try { return { canvas: await editPhoto(image, values), note: 'Preview only. Run the tool to download the image.' }; }
  finally { image.close?.(); }
};
const resolveCropRect = (image, values) => {
  const x = Math.min(Math.max(0, Number(values.x) || 0), Math.max(0, image.width - 1));
  const y = Math.min(Math.max(0, Number(values.y) || 0), Math.max(0, image.height - 1));
  return { x, y, width: Math.min(Number(values.width) || image.width - x, image.width - x), height: Math.min(Number(values.height) || image.height - y, image.height - y) };
};
const sourcePreview = (image, rect) => {
  const scale = Math.min(1, 900 / image.width);
  const canvas = canvasOf(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  const rx = rect.x * scale, ry = rect.y * scale, rw = rect.width * scale, rh = rect.height * scale;
  ctx.fillStyle = 'rgba(8,10,8,0.55)';
  ctx.fillRect(0, 0, canvas.width, ry);
  ctx.fillRect(0, ry + rh, canvas.width, canvas.height - ry - rh);
  ctx.fillRect(0, ry, rx, rh);
  ctx.fillRect(rx + rw, ry, canvas.width - rx - rw, rh);
  ctx.strokeStyle = '#d3f578';
  ctx.lineWidth = 2;
  ctx.strokeRect(rx, ry, rw, rh);
  ctx.fillStyle = '#d3f578';
  for (const [hx, hy] of [[rx, ry], [rx + rw / 2, ry], [rx + rw, ry], [rx + rw, ry + rh / 2], [rx + rw, ry + rh], [rx + rw / 2, ry + rh], [rx, ry + rh], [rx, ry + rh / 2]]) ctx.fillRect(hx - 4, hy - 4, 8, 8);
  ctx.fillStyle = '#d3f578';
  ctx.font = '12px monospace';
  ctx.fillText(`${Math.round(rect.width)}×${Math.round(rect.height)}`, rx + 6, Math.max(14, ry - 6));
  return { canvas, visual: { kind: 'crop', scale, srcW: image.width, srcH: image.height } };
};
const cropToolPreview = async values => {
  const image = await imageOf(requireFile(values.files, 'source image'));
  try { return sourcePreview(image, resolveCropRect(image, values)); }
  finally { image.close?.(); }
};
tools['image-crop'].preview = cropToolPreview;
tools['circle-crop'].preview = cropToolPreview;
tools['image-resize'].preview = async values => {
  const image = await imageOf(requireFile(values.files, 'source image'));
  try {
    const full = resize(image, values);
    const outScale = Math.min(1, 1200 / full.width);
    if (outScale === 1) return { canvas: full, visual: { kind: 'resize', srcW: image.width, srcH: image.height, outScale: 1 } };
    const canvas = canvasOf(Math.max(1, Math.round(full.width * outScale)), Math.max(1, Math.round(full.height * outScale)));
    canvas.getContext('2d').drawImage(full, 0, 0, canvas.width, canvas.height);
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
for (const id of ['image-redact', 'image-pixelate']) imageTool(id, 'Cover a rectangular image region with a fill or pixelation.', (image, values) => {
  const canvas = imageCanvas(image);
  const ctx = canvas.getContext('2d');
  const { mode, fill } = values;
  if (values.x >= canvas.width || values.y >= canvas.height || values.width < 1 || values.height < 1) throw new Error('Choose a rectangle inside the image.');
  // Whole pixels only, so that nothing shows through at the borders.
  const x = Math.floor(values.x), y = Math.floor(values.y);
  const width = Math.min(canvas.width, Math.ceil(values.x + values.width)) - x, height = Math.min(canvas.height, Math.ceil(values.y + values.height)) - y;
  if (mode === 'Pixelate') {
    const segment = crop(image, { x, y, width, height });
    const blurred = applyFilter(segment, { filter: 'Pixelate', amount: 50 });
    ctx.clearRect(x, y, width, height);
    ctx.drawImage(blurred, x, y);
  } else {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, width, height);
  }
  return canvas;
}, [...cropFields.map(field => ({ ...field, value: ['width', 'height'].includes(field.id) ? 150 : 0 })), choice('mode', 'Mask', ['Solid', 'Pixelate'], id === 'image-pixelate' ? 'Pixelate' : 'Solid'), color('fill', 'Fill', '#000000')]);
tools['image-redact'].preview = cropToolPreview;
tools['image-pixelate'].preview = cropToolPreview;
for (const id of ['remove-background', 'remove-white-background', 'signature-extractor', 'green-screen-remover']) {
  const key = id === 'green-screen-remover' ? '#00ff00' : '#ffffff';
  imageTool(id, 'Make pixels near a chosen background color transparent.', (image, { key, threshold }) => {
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
  }, [color('key', 'Background color', key), number('threshold', 'Tolerance (%)', 22, { min: 0, max: 100 })]);
}
for (const id of ['image-viewer', 'image-dimensions', 'image-metadata', 'exif-viewer']) {
  tools[id] = tool(id.includes('metadata') || id.includes('exif') ? 'Read image dimensions and available EXIF metadata.' : 'Inspect local image dimensions and a preview.', [imageFiles], async ({ files }) => {
    const file = requireFile(files, 'source image');
    const image = await imageOf(file);
    try {
      const canvas = resize(image, { width: Math.min(1024, image.width), keep: true });
      let metadata;
      if (id.includes('metadata') || id.includes('exif')) {
        const exifr = await import('exifr');
        metadata = await exifr.parse(file, { tiff: true, exif: true, gps: true, xmp: true, iptc: true }).catch(() => null);
      }
      return { canvas, stats: { Width: image.width, Height: image.height, 'Aspect ratio': (image.width / image.height).toFixed(3), Bytes: file.size, Type: file.type || 'Unknown' }, ...(metadata ? { tree: metadata } : {}) };
    } finally { image.close?.(); }
  }, { live: id === 'image-viewer' });
}
for (const id of ['color-extractor', 'image-palette']) tools[id] = tool('Extract dominant colors from a photo by grouping similar pixels.', [imageFiles, number('count', 'Colors', 8, { min: 1, max: 32 })], async ({ files, count }) => {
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
tools['phash-duplicates'] = tool('Find near-duplicate photos by perceptual hash across a set of images.', [files('image/*', true, 'Choose images')], async ({ files: chosen }) => {
  const list = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
  if (!list.length) throw new Error('Choose at least one image.');
  const entries = [];
  for (const file of list) {
    try {
      const bitmap = await createImageBitmap(file);
      const canvas = canvasOf(9, 8);
      canvas.getContext('2d').drawImage(bitmap, 0, 0, 9, 8);
      bitmap.close?.();
      const source = canvas.getContext('2d').getImageData(0, 0, 9, 8).data;
      const brighter = (data, from, to) => {
        const gray = i => 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        let bits = 0n;
        for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (gray((y * 9 + x + from) * 4) > gray((y * 9 + x + to) * 4)) bits |= 1n << BigInt(63 - (y * 8 + x));
        return bits;
      };
      // Pictures with transparent parts must also have a similar outline.
      const outline = source.map((_, i) => source[i | 3]);
      entries.push({ name: basename(file.name), hash: brighter(flattenPixels(source, 255), 0, 1), left: brighter(outline, 1, 0), right: brighter(outline, 0, 1) });
    } catch { /* skip unreadable images */ }
  }
  const distance = (a, b) => { let x = a ^ b, count = 0; while (x) { count += Number(x & 1n); x >>= 1n; } return count; };
  const used = new Set();
  const groups = [];
  entries.forEach((entry, i) => {
    if (used.has(i)) return;
    used.add(i);
    const group = [entry];
    entries.forEach((other, j) => { if (j > i && !used.has(j) && distance(entry.hash, other.hash) <= 6 && distance(entry.left, other.left) + distance(entry.right, other.right) <= 6) { group.push(other); used.add(j); } });
    if (group.length > 1) groups.push(group);
  });
  const rows = groups.flatMap((group, gi) => group.map(entry => [`Similar ${gi + 1}`, entry.name, entry.hash.toString(16).padStart(16, '0')]));
  return { stats: { Images: entries.length, Groups: groups.length, Duplicates: groups.reduce((sum, g) => sum + g.length - 1, 0) }, table: rows.length ? { headers: ['Group', 'File', 'dHash'], rows } : undefined, text: groups.length ? groups.map((group, i) => `Group ${i + 1}:\n` + group.map(entry => '  ' + entry.name).join('\n')).join('\n') : 'No near-duplicate images found.' };
});
tools['image-compare'] = tool('Compare two images and generate a pixel difference map.', [imageFiles, { ...imageFiles, id: 'other', label: 'Choose comparison image' }], async ({ files, other }) => {
  const before = await imageOf(requireFile(files, 'first image'));
  const after = await imageOf(requireFile(other, 'second image'));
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
for (const [id, op] of Object.entries({
  'batch-images': 'Resize and convert', 'batch-resize': 'Resize', 'batch-convert': 'Convert',
  'batch-compress': 'Compress', 'batch-rotate': 'Rotate', 'batch-crop': 'Crop',
})) {
  const fields = op.startsWith('Resize') ? resizeFields : op === 'Rotate' ? rotateFields : op === 'Crop' ? cropFields : [];
  tools[id] = tool(`${op} a set of images and download a ZIP archive.`, [multiple, ...fields, op === 'Compress' ? { ...formatField, value: 'WebP' } : formatField, qualityField], async (values, { progress }) => {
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
    });
    const sizes = op === 'Compress' ? { 'Original bytes': before, 'Compressed bytes': after, 'Size change': `${Math.round((after / before - 1) * 100)}%` } : {};
    return withFailures({ stats: { Images: items.length, ...sizes }, files: [await zipBlobs(items)] }, failed);
  });
}
for (const [id, defaultLayout] of Object.entries({
  'image-combine': 'Grid', 'contact-sheet': 'Grid', 'screenshot-stitch-vertical': 'Vertical',
  'screenshot-stitch-horizontal': 'Horizontal', 'sprite-sheet-generator': 'Grid',
})) tools[id] = tool('Combine multiple images into a horizontal, vertical or grid layout.', [multiple, choice('layout', 'Layout', ['Grid', 'Vertical', 'Horizontal'], defaultLayout), number('columns', 'Grid columns', 3, { min: 1, max: 30 }), number('cell', 'Cell size (px)', 360, { min: 16, max: 1500 }), number('gap', 'Gap (px)', 10, { min: 0, max: 100 }), tint], async ({ files, layout, columns, cell, gap, background }) => {
  requireFile(files, 'source image');
  const cols = layout === 'Vertical' ? 1 : layout === 'Horizontal' ? files.length : Math.min(files.length, columns);
  const rows = Math.ceil(files.length / cols);
  const canvas = canvasOf(cols * cell + (cols - 1) * gap, rows * cell + (rows - 1) * gap);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const [i, file] of files.entries()) {
    const image = await namedImage(file);
    try {
      const resized = resize(image, { width: cell, height: cell });
      ctx.drawImage(resized, (i % cols) * (cell + gap) + (cell - resized.width) / 2, Math.floor(i / cols) * (cell + gap) + (cell - resized.height) / 2);
    } finally { image.close?.(); }
  }
  return imageResult(canvas, 'combined');
});
tools['image-split'] = tool('Split an image into a grid of tiles and download them as a ZIP.', [imageFiles, number('rows', 'Rows', 2, { min: 1, max: 32 }), number('columns', 'Columns', 2, { min: 1, max: 32 })], async ({ files, rows, columns }) => {
  const image = await imageOf(requireFile(files, 'source image'));
  try {
    if (rows > image.height || columns > image.width) throw new Error('The grid is larger than the image.');
    const outputs = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
      const left = Math.floor(image.width * x / columns), top = Math.floor(image.height * y / rows);
      const canvas = crop(image, { x: left, y: top, width: Math.floor(image.width * (x + 1) / columns) - left, height: Math.floor(image.height * (y + 1) / rows) - top });
      outputs.push(download(`tile-${y + 1}-${x + 1}.png`, await imageBlob(canvas)));
    }
    return { files: [await zipBlobs(outputs)] };
  } finally { image.close?.(); }
});
tools['image-to-base64'] = tool('Encode an image as a data URL.', [imageFiles], async ({ files }) => {
  const file = requireFile(files, 'source image');
  return `data:${file.type || 'application/octet-stream'};base64,${toBase64(await bytesOf(file))}`;
});
// Rows for text pictures. A browser needs very long to show the text of an extremely tall image, so above `most`
// rows it is squeezed, and then to a quarter of that, because its proportions are lost anyway.
const wantedRows = (image, columns, perColumn) => Math.max(1, Math.round(image.height / image.width * columns * perColumn));
const textRows = (image, columns, perColumn, most = 16384) => {
  const rows = wantedRows(image, columns, perColumn);
  return rows > most ? Math.ceil(most / 4) : rows;
};
const squeezedNote = (image, columns, perColumn, most = 16384) => wantedRows(image, columns, perColumn) > most ? { note: 'This image is very tall, so the picture was squeezed to fit. Use fewer columns to keep its proportions.' } : {};
tools['image-to-ascii'] = tool('Render a low-resolution text approximation of an image.', [imageFiles, number('width', 'Columns', 80, { min: 4, max: 250 }), toggle('invert', 'Invert brightness')], async ({ files, width, invert }) => {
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

function placeholder({ width, height, label, background, foreground }) {
  const canvas = canvasOf(width, height);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background; ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = foreground; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.font = `bold ${Math.max(10, Math.round(Math.min(width, height) * .21))}px system-ui`;
  ctx.fillText(label || `${width} × ${height}`, width / 2, height / 2, width * .88);
  return canvas;
}
tools['placeholder-image'] = tool('Generate a placeholder image with custom colors and a label.', [...dimensions(), field('label', 'Label'), tint, color('foreground', 'Text color', '#263229')], async values => imageResult(placeholder(values), 'placeholder'));
async function iconSet(image, sizes, name, withIco) {
  const images = [];
  for (const dimension of sizes) {
    const canvas = canvasOf(dimension, dimension);
    const ctx = canvas.getContext('2d');
    const scaled = resize(image, { width: dimension, height: dimension });
    ctx.drawImage(scaled, (dimension - scaled.width) / 2, (dimension - scaled.height) / 2);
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
for (const id of ['favicon-generator', 'image-to-ico', 'png-to-ico', 'app-icon-generator', 'text-favicon']) tools[id] = tool('Create icon files in standard sizes from an image or short text.', id === 'text-favicon' ? [field('label', 'Icon text', 'LK'), { ...tint, value: '#d3f578' }, color('foreground', 'Text color', '#222b19')] : [imageFiles], async values => {
  const image = id === 'text-favicon' ? placeholder({ width: 256, height: 256, ...values }) : await imageOf(requireFile(values.files, 'source image'));
  try { return await iconSet(image, id === 'app-icon-generator' ? [48, 72, 96, 144, 192, 256, 512] : [16, 32, 48, 64, 128, 256], 'icon', id !== 'app-icon-generator'); }
  finally { image.close?.(); }
});

const socialSizes = {
  'instagram-post-image': [1080, 1080], 'instagram-story-image': [1080, 1920], 'x-post-image': [1600, 900],
  'x-header-image': [1500, 500], 'linkedin-post-image': [1200, 627], 'linkedin-banner-image': [1584, 396],
  'youtube-thumbnail-image': [1280, 720], 'youtube-banner-image': [2560, 1440], 'og-image-maker': [1200, 630],
  'profile-picture-maker': [512, 512], 'social-image-maker': [1080, 1080], 'social-image-resizer': [1080, 1080],
};
for (const [id, [width, height]] of Object.entries(socialSizes)) {
  tools[id] = tool('Fit an image and optional headline to the selected social dimensions.', [imageFiles, ...dimensions(width, height), choice('fit', 'Image fit', ['Cover', 'Contain']), { ...tint, value: '#26363a' }, text('caption', 'Headline (optional)'), toggle('circle', 'Round avatar', id === 'profile-picture-maker')], async ({ files, width, height, fit, background, caption: label, circle }) => {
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
        ctx.drawImage(img, (width - img.width * scale) / 2, (height - img.height * scale) / 2, img.width * scale, img.height * scale);
      } finally { img.close?.(); }
    }
    const output = label ? caption(canvas, { caption: label, fontSize: Math.round(Math.min(width, height) * .09), position: 'Center' }) : canvas;
    return imageResult(output, id);
  });
}
tools['code-to-image'] = tool('Turn a code sample into a downloadable screenshot.', [text('source', 'Code'), color('background', 'Background', '#1f2529'), color('ink', 'Text color', '#d3f578'), number('fontSize', 'Font size', 20, { min: 8, max: 72 })], async ({ source, background, ink, fontSize }) => {
  const rows = source.split('\n');
  const width = Math.max(300, Math.min(8192, rows.reduce((max, row) => Math.max(max, row.length), 0) * fontSize * .64 + 70));
  const canvas = canvasOf(width, rows.length * fontSize * 1.5 + 85);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = background; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = ink; ctx.font = `${fontSize}px monospace`;
  rows.forEach((row, i) => ctx.fillText(row, 36, 58 + i * fontSize * 1.5));
  return imageResult(canvas, 'code');
});

tools['image-histogram'] = tool('Show RGB, luminance and alpha histograms for an image.', [imageFiles], async ({ files }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const scale = Math.min(1, 512 / image.width, 512 / image.height);
    const small = canvasOf(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    const sctx = small.getContext('2d', { willReadFrequently: true });
    sctx.drawImage(image, 0, 0, small.width, small.height);
    const pixels = sctx.getImageData(0, 0, small.width, small.height).data;
    const bins = [new Float64Array(256), new Float64Array(256), new Float64Array(256), new Float64Array(256)];
    const totals = [0, 0, 0, 0];
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (!pixels[i + 3]) continue; // Nothing to see, so no color to count.
      count++;
      for (let c = 0; c < 4; c++) { bins[c][pixels[i + c]]++; totals[c] += pixels[i + c]; }
      const luma = Math.round(pixels[i] * 0.299 + pixels[i + 1] * 0.587 + pixels[i + 2] * 0.114);
      bins[3][luma]++; totals[3] += luma;
    }
    if (!count) throw new Error('This image is completely transparent, so there are no colors to count.');
    const canvas = canvasOf(720, 340);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    const series = [
      ['Red', bins[0], '#f26d6d'], ['Green', bins[1], '#7ee787'], ['Blue', bins[2], '#79b8ff'], ['Luma', bins[3], '#d3f578'],
    ];
    const maxLog = Math.log10(Math.max(1, ...series.flatMap(([, b]) => [...b])));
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
    ctx.fillText('Red · Green · Blue · Luma (log scale)', 20, 20);
    ctx.fillText('0', 20, canvas.height - 16);
    ctx.fillText('255', canvas.width - 45, canvas.height - 16);
    const result = await imageResult(canvas, basename(file.name) + '-histogram');
    return { ...result, stats: { ...(result.stats || {}), 'Mean red': Math.round(totals[0] / count), 'Mean green': Math.round(totals[1] / count), 'Mean blue': Math.round(totals[2] / count), 'Mean luma': Math.round(totals[3] / count), Pixels: count } };
  } finally { image.close?.(); }
});
tools['color-inspector'] = tool('Inspect the color at a position (per-mille coordinates) and the image average.', [imageFiles, number('x', 'X (0-1000)', 500, { min: 0, max: 1000 }), number('y', 'Y (0-1000)', 500, { min: 0, max: 1000 })], async ({ files, x, y }) => {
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
    for (let i = 0; i < data.length; i += 16) { const seen = data[i + 3]; r += data[i] * seen; g += data[i + 1] * seen; b += data[i + 2] * seen; n += seen; }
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
      hue = Math.round(hue * 60 + (hue < 0 ? 360 : 0));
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
function solveLinear(matrix, vector) {
  const size = vector.length;
  const rows = matrix.map((row, i) => [...row, vector[i]]);
  for (let col = 0; col < size; col++) {
    let pivot = col;
    for (let r = col + 1; r < size; r++) if (Math.abs(rows[r][col]) > Math.abs(rows[pivot][col])) pivot = r;
    if (Math.abs(rows[pivot][col]) < 1e-12) throw new Error('The four corners do not form a usable quadrilateral.');
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    for (let r = 0; r < size; r++) {
      if (r === col) continue;
      const factor = rows[r][col] / rows[col][col];
      for (let c = col; c <= size; c++) rows[r][c] -= factor * rows[col][c];
    }
  }
  return rows.map((row, i) => row[size] / row[i]);
}
tools['scan-corrector'] = tool('Straighten a photographed document by warping four picked corners onto a rectangle.', [imageFiles,
  number('x1', 'Corner 1 X (%)', 5, { min: 0, max: 100 }), number('y1', 'Corner 1 Y (%)', 5, { min: 0, max: 100 }),
  number('x2', 'Corner 2 X (%)', 95, { min: 0, max: 100 }), number('y2', 'Corner 2 Y (%)', 5, { min: 0, max: 100 }),
  number('x3', 'Corner 3 X (%)', 95, { min: 0, max: 100 }), number('y3', 'Corner 3 Y (%)', 95, { min: 0, max: 100 }),
  number('x4', 'Corner 4 X (%)', 5, { min: 0, max: 100 }), number('y4', 'Corner 4 Y (%)', 95, { min: 0, max: 100 }),
  color('background', 'Background', '#ffffff')], async ({ files, x1, y1, x2, y2, x3, y3, x4, y4, background }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const source = imageCanvas(image);
    const points = [[x1, y1], [x2, y2], [x3, y3], [x4, y4]].map(([x, y]) => [Number(x) / 100 * source.width, Number(y) / 100 * source.height]);
    const edge = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const outWidth = Math.min(2400, Math.max(1, Math.round((edge(points[0], points[1]) + edge(points[3], points[2])) / 2)));
    const outHeight = Math.min(2400, Math.max(1, Math.round((edge(points[0], points[3]) + edge(points[1], points[2])) / 2)));
    const dest = [[0, 0], [outWidth - 1, 0], [outWidth - 1, outHeight - 1], [0, outHeight - 1]];
    const matrix = [], vector = [];
    dest.forEach(([dx, dy], i) => {
      const [sx, sy] = points[i];
      matrix.push([dx, dy, 1, 0, 0, 0, -sx * dx, -sx * dy]); vector.push(sx);
      matrix.push([0, 0, 0, dx, dy, 1, -sy * dx, -sy * dy]); vector.push(sy);
    });
    const h = solveLinear(matrix, vector);
    const sourceData = source.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, source.width, source.height).data;
    const output = canvasOf(outWidth, outHeight);
    const octx = output.getContext('2d');
    octx.fillStyle = background; octx.fillRect(0, 0, outWidth, outHeight);
    const outImage = octx.getImageData(0, 0, outWidth, outHeight);
    for (let y = 0; y < outHeight; y++) {
      for (let x = 0; x < outWidth; x++) {
        const denom = h[6] * x + h[7] * y + 1;
        const sx = Math.round((h[0] * x + h[1] * y + h[2]) / denom);
        const sy = Math.round((h[3] * x + h[4] * y + h[5]) / denom);
        if (sx < 0 || sy < 0 || sx >= source.width || sy >= source.height) continue;
        const from = (sy * source.width + sx) * 4, to = (y * outWidth + x) * 4;
        outImage.data[to] = sourceData[from]; outImage.data[to + 1] = sourceData[from + 1]; outImage.data[to + 2] = sourceData[from + 2]; outImage.data[to + 3] = sourceData[from + 3];
      }
    }
    octx.putImageData(outImage, 0, 0);
    return imageResult(output, basename(file.name) + '-scan', 'PNG', 90, file);
  } finally { image.close?.(); }
});
tools['lut-applier'] = tool('Apply a .cube 3D color lookup table to an image.', [imageFiles, files('.cube', false, 'Choose a .cube LUT file', 'lut')], async ({ files, lut }) => {
  const file = requireFile(files, 'image');
  const lutFile = requireFile(lut, 'LUT file');
  const lutText = await lutFile.text();
  let size = 0;
  const values = [];
  for (const raw of lutText.split(/\r?\n/)) {
    const line = raw.trim();
    const sizeMatch = line.match(/^LUT_3D_SIZE\s+(\d+)/i);
    if (sizeMatch) { size = Number(sizeMatch[1]); continue; }
    if (!line || line.startsWith('#') || /^(TITLE|DOMAIN_|LUT_)/i.test(line)) continue;
    const parts = line.split(/\s+/).map(Number);
    if (parts.length === 3 && parts.every(Number.isFinite)) values.push(parts);
  }
  if (!size || values.length < size ** 3) throw new Error('The LUT file is incomplete or is not a 3D LUT.');
  const sample = (r, g, b) => {
    const scale = size - 1;
    const axis = value => {
      const scaled = clamp(value, 0, 1) * scale;
      const low = Math.floor(scaled);
      return [Math.min(low, scale - 1), Math.min(1, scaled - Math.min(low, scale - 1))];
    };
    const [r0, fr] = axis(r / 255), [g0, fg] = axis(g / 255), [b0, fb] = axis(b / 255);
    const at = (ri, gi, bi) => values[(bi * size + gi) * size + ri] || [0, 0, 0];
    const mix = (a, b, t) => a + (b - a) * t;
    const c000 = at(r0, g0, b0), c100 = at(r0 + 1, g0, b0), c010 = at(r0, g0 + 1, b0), c110 = at(r0 + 1, g0 + 1, b0);
    const c001 = at(r0, g0, b0 + 1), c101 = at(r0 + 1, g0, b0 + 1), c011 = at(r0, g0 + 1, b0 + 1), c111 = at(r0 + 1, g0 + 1, b0 + 1);
    return [0, 1, 2].map(channel => clamp(255 * mix(
      mix(mix(c000[channel], c100[channel], fr), mix(c010[channel], c110[channel], fr), fg),
      mix(mix(c001[channel], c101[channel], fr), mix(c011[channel], c111[channel], fr), fg), fb), 0, 255));
  };
  const image = await imageOf(file);
  try {
    const source = imageCanvas(image);
    const ctx = source.getContext('2d', { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, source.width, source.height).data;
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = sample(data[i], data[i + 1], data[i + 2]);
      data[i] = r; data[i + 1] = g; data[i + 2] = b;
    }
    ctx.putImageData(new ImageData(data, source.width, source.height), 0, 0);
    return imageResult(source, basename(file.name) + '-graded', 'PNG', 90, file);
  } finally { image.close?.(); }
});
tools['batch-watermark'] = tool('Watermark a whole folder of images in one pass.', [multiple, text('caption', 'Watermark text', 'LOCALKIT'), choice('position', 'Position', ['Bottom', 'Top', 'Center']), number('size', 'Font size (px)', 42, { min: 8, max: 400 }), number('opacity', 'Opacity (%)', 70, { min: 1, max: 100 }), formatField, qualityField], async ({ files, caption: watermark, position, size, opacity, format, quality }, { progress }) => {
  requireFile(files, 'image');
  const { packageFiles } = await import('./files.js');
  const items = [];
  const failed = await eachImage(files, index => progress?.(`Watermarking ${index + 1} of ${files.length}…`), async file => {
    const image = await imageOf(file);
    try {
      const marked = caption(image, { caption: watermark, position, fontSize: size, opacity });
      items.push((await imageResult(marked, basename(file.name) + '-watermarked', format, quality)).files[0]);
    } finally { image.close?.(); }
  });
  return withFailures({ stats: { Files: items.length }, files: [await packageFiles(items, 'watermarked')] }, failed);
});
tools['alpha-flattener'] = tool('Composite transparency onto a chosen background color before export.', [imageFiles, color('background', 'Background', '#ffffff'), formatField, qualityField], async ({ files, background, format, quality }) => {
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
  const [firstImage, secondImage] = await Promise.all([imageOf(file), imageOf(second)]);
  try {
    const first = imageCanvas(firstImage);
    const otherCanvas = canvasOf(first.width, first.height);
    otherCanvas.getContext('2d').drawImage(secondImage, 0, 0, first.width, first.height);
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

tools['tiff-converter'] = tool('Convert TIFF pages to PNG images.', [files('.tiff,.tif', false, 'Choose a TIFF file')], async ({ files }) => {
  const file = requireFile(files, 'TIFF file');
  const UTIFModule = await import('utif');
  const UTIF = UTIFModule.default || UTIFModule;
  const buffer = await file.arrayBuffer();
  let pages;
  try { pages = UTIF.decode(buffer); } catch { throw new Error('This TIFF file could not be decoded.'); }
  const outputs = [];
  let firstCanvas = null;
  for (const [index, page] of pages.entries()) {
    UTIF.decodeImage(buffer, page);
    const rgba = UTIF.toRGBA8(page);
    const canvas = canvasOf(page.width, page.height);
    const ctx = canvas.getContext('2d');
    ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), page.width, page.height), 0, 0);
    if (!firstCanvas) firstCanvas = canvas;
    outputs.push(download(basename(file.name) + '-page-' + (index + 1) + '.png', await imageBlob(canvas, 'PNG', 100), 'image/png'));
  }
  return { canvas: firstCanvas, stats: { Pages: pages.length }, files: outputs };
});
tools['ico-extractor'] = tool('Extract every image stored inside an .ico file.', [files('.ico', false, 'Choose an ICO file')], async ({ files }) => {
  const file = requireFile(files, 'ICO file');
  const bytes = await bytesOf(file);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 6 || view.getUint16(0, true) !== 0 || ![1, 2].includes(view.getUint16(2, true))) throw new Error('This is not a valid ICO or CUR file.');
  const count = view.getUint16(4, true);
  const outputs = [], rows = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + i * 16;
    const width = bytes[at] || 256, height = bytes[at + 1] || 256;
    const size = view.getUint32(at + 8, true);
    const offset = view.getUint32(at + 12, true);
    const data = bytes.subarray(offset, offset + size);
    const isPng = data[0] === 0x89 && data[1] === 0x50;
    if (isPng) {
      outputs.push(download(`icon-${width}x${height}.png`, data, 'image/png'));
      rows.push([`${width}x${height}`, 'PNG', size]);
    } else {
      const bmpHeader = new Uint8Array(14);
      const bmpView = new DataView(bmpHeader.buffer);
      const dibSize = new DataView(data.buffer, data.byteOffset, Math.min(16, data.length)).getUint32(0, true);
      bmpHeader[0] = 66; bmpHeader[1] = 77;
      bmpView.setUint32(2, 14 + data.length, true);
      bmpView.setUint32(10, 14 + dibSize, true);
      const dib = Uint8Array.from(data);
      if (dib.length >= 12) {
        const dibView = new DataView(dib.buffer, dib.byteOffset, dib.length);
        dibView.setInt32(8, Math.floor(dibView.getInt32(8, true) / 2), true);
      }
      outputs.push(download(`icon-${width}x${height}.bmp`, Uint8Array.from([...bmpHeader, ...dib])));
      rows.push([`${width}x${height}`, 'BMP', size]);
    }
  }
  const { packageFiles } = await import('./files.js');
  return { stats: { Icons: count }, table: { headers: ['Size', 'Encoding', 'Bytes'], rows }, files: outputs.length > 1 ? [await packageFiles(outputs, 'icons')] : outputs };
});
tools['id-photo-sheet'] = tool('Tile passport-style copies of a portrait on a printable A4 sheet.', [imageFiles, choice('preset', 'Photo size', ['Passport 35x45 mm', 'US 2x2 inch', 'Square 40x40 mm']), number('copies', 'Copies', 6, { min: 1, max: 32 })], async ({ files, preset, copies }) => {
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
    const gap = 60;
    const perRow = Math.max(1, Math.floor((sheet.width - 120) / (pxWidth + gap)));
    let placed = 0;
    for (let index = 0; index < Number(copies); index++) {
      const col = index % perRow, row = Math.floor(index / perRow);
      const x = 60 + col * (pxWidth + gap), y = 60 + row * (pxHeight + gap);
      if (y + pxHeight > sheet.height - 60) break;
      ctx.drawImage(cropped, x, y, pxWidth, pxHeight);
      ctx.strokeStyle = '#999999'; ctx.lineWidth = 3;
      ctx.strokeRect(x, y, pxWidth, pxHeight);
      placed++;
    }
    const png = await imageBlob(sheet, 'PNG', 100);
    const { PDFDocument } = await import('pdf-lib');
    const doc = await PDFDocument.create();
    const embedded = await doc.embedPng(new Uint8Array(await png.arrayBuffer()));
    const page = doc.addPage([595.28, 841.89]);
    page.drawImage(embedded, { x: 0, y: 0, width: 595.28, height: 841.89 });
    return { canvas: sheet, stats: { Preset: preset, Placed: placed, 'Photo px': `${pxWidth}x${pxHeight}` }, files: [download('id-photo-sheet.pdf', await doc.save(), 'application/pdf'), download('id-photo-sheet.png', png, 'image/png')] };
  } finally { image.close?.(); }
});
tools['logo-qr-generator'] = tool('Place a logo in the center of a QR code and verify it still scans.', [text('input', 'QR content', 'https://example.local'), files('image/*', false, 'Center logo (optional)'), choice('correction', 'Error correction', ['M', 'Q', 'H'])], async ({ input, files, correction }) => {
  const { default: QRCode } = await import('qrcode');
  const qr = QRCode.create(input, { errorCorrectionLevel: correction });
  const modules = qr.modules;
  const modulePx = 14, margin = 4;
  const size = (modules.size + margin * 2) * modulePx;
  const canvas = canvasOf(size, size);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, size, size);
  ctx.fillStyle = '#111111';
  for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) {
    if (modules.data[y * modules.size + x]) ctx.fillRect((x + margin) * modulePx, (y + margin) * modulePx, modulePx, modulePx);
  }
  const logo = files?.[0];
  if (logo) {
    const logoImage = await imageOf(logo);
    try {
      const logoSize = size * 0.22;
      const at = (size - logoSize) / 2;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(at - 8, at - 8, logoSize + 16, logoSize + 16);
      ctx.drawImage(logoImage, at, at, logoSize, logoSize);
    } finally { logoImage.close?.(); }
  }
  let verified = 'Not checked';
  try {
    const { BrowserQRCodeReader } = await import('@zxing/browser');
    const reader = new BrowserQRCodeReader();
    const result = await reader.decodeFromCanvas(canvas);
    verified = result.getText() === input ? 'Yes' : 'Decoded to different text';
  } catch { verified = logo ? 'No — the logo may be obscuring too much. Use a smaller logo or level H.' : 'No'; }
  const result = await imageResult(canvas, 'qr-logo');
  return { ...result, stats: { ...(result.stats || {}), Verified: verified } };
});
tools['qr-art'] = tool('Generate a styled QR code: custom colors, a gradient across the modules, and square, rounded, or dot modules.', [text('input', 'Text or URL', 'https://example.local'), color('fg', 'Module color', '#5335e8'), color('fg2', 'Gradient end color', '#d6336c'), color('bg', 'Background', '#ffffff'), choice('style', 'Module style', ['Squares', 'Rounded', 'Dots']), choice('correction', 'Error correction', ['M', 'Q', 'H'])], async ({ input, fg, fg2, bg, style, correction }) => {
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
  for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) {
    if (!modules.data[y * modules.size + x]) continue;
    const px = (x + margin) * modulePx, py = (y + margin) * modulePx;
    if (style === 'Dots') { ctx.beginPath(); ctx.arc(px + modulePx / 2, py + modulePx / 2, modulePx * 0.42, 0, Math.PI * 2); ctx.fill(); }
    else if (style === 'Rounded') { ctx.beginPath(); ctx.roundRect(px + modulePx * 0.08, py + modulePx * 0.08, modulePx * 0.84, modulePx * 0.84, modulePx * 0.28); ctx.fill(); }
    else ctx.fillRect(px, py, modulePx + 0.5, modulePx + 0.5);
  }
  let verified = 'Not checked';
  try {
    const { BrowserQRCodeReader } = await import('@zxing/browser');
    const reader = new BrowserQRCodeReader();
    const result = await reader.decodeFromCanvas(canvas);
    verified = result.getText() === input ? 'Yes' : 'Decoded to different text';
  } catch { verified = 'No'; }
  const result = await imageResult(canvas, 'qr-art');
  return { ...result, stats: { ...(result.stats || {}), Verified: verified, Modules: modules.size } };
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
const linearToSrgb = v => { const c = clamp(v, 0, 1); return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255); };
tools['blurhash'] = tool('Encode an image to a BlurHash string, or decode a BlurHash string to a placeholder image.', [choice('mode', 'Mode', ['Encode image', 'Decode BlurHash']), files('image/*', false, 'Choose an image'), text('hash', 'BlurHash string', 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'), number('componentsX', 'Components X (encode)', 4, { min: 1, max: 9 }), number('componentsY', 'Components Y (encode)', 3, { min: 1, max: 9 }), number('width', 'Width (decode)', 128, { min: 4, max: 4096 }), number('height', 'Height (decode)', 96, { min: 4, max: 4096 })], async ({ mode, files: chosen, hash, componentsX, componentsY, width, height }) => {
  if (mode === 'Decode BlurHash') {
    const value = hash.trim();
    if (value.length < 6) throw new Error('BlurHash string is too short.');
    const sizeFlag = decode83(value[0]);
    const compX = (sizeFlag % 9) + 1, compY = Math.floor(sizeFlag / 9) + 1;
    const maxAC = (decode83(value[1]) + 1) / 166;
    const dc = decode83(value.slice(2, 6));
    const dcRgb = [srgbToLinear((dc >> 16) & 255), srgbToLinear((dc >> 8) & 255), srgbToLinear(dc & 255)];
    const acValues = [];
    let at = 6;
    for (let cy = 0; cy < compY; cy++) for (let cx = 0; cx < compX; cx++) {
      if (cx === 0 && cy === 0) continue;
      const n = decode83(value.slice(at, at + 2)); at += 2;
      acValues.push([cx, cy, [(Math.floor(n / 361) - 9) / 9 * maxAC, (Math.floor(n / 19) % 19 - 9) / 9 * maxAC, (n % 19 - 9) / 9 * maxAC]]);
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
    ctx.drawImage(source, 0, 0, w, h);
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
      const factor = (cx === 0 ? 1 : 2) * (cy === 0 ? 1 : 2) / (w * h);
      const value = rgb.map(v => v * factor);
      components.push(value);
      if (!(cx === 0 && cy === 0)) maximumAC = Math.max(maximumAC, ...value.map(Math.abs));
    }
    const dc = components[0];
    let out = encode83((componentsX - 1) + (componentsY - 1) * 9, 1);
    out += encode83(clamp(Math.floor(maximumAC * 166 - 0.5), 0, 82), 1);
    out += encode83(linearToSrgb(dc[0]) * 65536 + linearToSrgb(dc[1]) * 256 + linearToSrgb(dc[2]), 4);
    for (const value of components.slice(1)) {
      const quant = channel => clamp(Math.floor((channel / (maximumAC || 1) + 1) * 9), 0, 18);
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
tools['stego-tool'] = tool('Hide a message in an image using LSB encoding, or reveal a message hidden with this tool.', [files('image/*', false, 'Choose an image (PNG works best)'), choice('mode', 'Mode', ['Hide message', 'Reveal message']), text('message', 'Message to hide', 'Secret message')], async ({ files: chosen, mode, message }) => {
  const file = requireFile(chosen, 'image');
  const source = await imageOf(file);
  try {
    const canvas = canvasOf(source.width, source.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0);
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
});
tools['sprite-sheet'] = tool('Pack images into a sprite sheet grid. The frame map JSON is shown in the result text.', [files('image/*', true, 'Choose images'), number('columns', 'Columns (0 = automatic)', 0, { min: 0, max: 64 }), number('padding', 'Padding (px)', 0, { min: 0, max: 256 })], async ({ files: chosen, columns, padding }) => {
  const list = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
  if (!list.length) throw new Error('Choose at least one image.');
  const loaded = [];
  try {
    for (const file of list) loaded.push({ name: basename(file.name), img: await namedImage(file) });
    const cols = columns > 0 ? Math.min(columns, loaded.length) : Math.ceil(Math.sqrt(loaded.length));
    const cellW = Math.max(...loaded.map(entry => entry.img.width)), cellH = Math.max(...loaded.map(entry => entry.img.height));
    const rows = Math.ceil(loaded.length / cols);
    const canvas = canvasOf(cols * cellW + padding * (cols + 1), rows * cellH + padding * (rows + 1));
    const ctx = canvas.getContext('2d');
    const frames = {};
    loaded.forEach((entry, i) => {
      const x = padding + (i % cols) * (cellW + padding), y = padding + Math.floor(i / cols) * (cellH + padding);
      ctx.drawImage(entry.img, x, y);
      frames[entry.name] = { x, y, w: entry.img.width, h: entry.img.height };
    });
    const result = await imageResult(canvas, 'sprite-sheet');
    return { ...result, stats: { ...(result.stats || {}), Frames: loaded.length, Columns: cols, Rows: rows }, text: JSON.stringify(frames, null, 2) };
  } finally { for (const entry of loaded) entry.img.close?.(); }
});
tools['barcode-preparer'] = tool('Upscale and threshold a barcode photo so scanners can read it.', [imageFiles, choice('scale', 'Scale', ['2x', '3x', '4x']), toggle('invert', 'Invert (white on black)')], async ({ files, scale, invert }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const factor = Number(scale[0]);
    const canvas = canvasOf(Math.min(16384, image.width * factor), Math.min(16384, image.height * factor));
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
    return { ...result, stats: { ...(result.stats || {}), 'Dark pixels (%)': Math.round(dark / (data.length / 4) * 1000) / 10 } };
  } finally { image.close?.(); }
});
tools['steganography-tool'] = tool('Hide text in image pixels (LSB), or extract hidden text. Not encryption.', [choice('mode', 'Mode', ['Embed text', 'Extract text']), imageFiles, text('secret', 'Secret text (embed mode)', 'Meet at the lab at noon')], async ({ mode, files, secret }) => {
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
});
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
  try {
    const rows = rowsFor(2, Math.floor(200000 / cols));
    const small = canvasOf(cols, rows);
    small.getContext('2d').drawImage(image, 0, 0, cols, rows);
    const data = flattenPixels(small.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, cols, rows).data);
    const pixel = (x, y) => { const at = (y * cols + x) * 4; return [data[at], data[at + 1], data[at + 2]]; };
    const ansiLines = [], htmlLines = [];
    for (let y = 0; y < rows; y += 2) {
      let ansi = '', html = '', style = '';
      for (let x = 0; x < cols; x++) {
        const top = pixel(x, y);
        const bottom = y + 1 < rows ? pixel(x, y + 1) : top;
        ansi += `\x1b[38;2;${top[0]};${top[1]};${top[2]}m\x1b[48;2;${bottom[0]};${bottom[1]};${bottom[2]}m▀`;
        const colors = `color:rgb(${top});background:rgb(${bottom})`;
        html += colors === style ? '▀' : `${style && '</span>'}<span style="${colors}">▀`;
        style = colors;
      }
      ansiLines.push(ansi + '\x1b[0m');
      htmlLines.push(html + '</span>');
    }
    const ansiText = ansiLines.join('\n') + '\n';
    return { html: `<pre style="font-family:monospace;font-size:10px;line-height:1;white-space:pre">${htmlLines.join('')}</pre>`, text: ansiText, files: [download(basename(file.name) + '.ans.txt', ansiText, 'text/plain')], stats: { Columns: cols, Rows: rows }, ...squeezedNote(image, cols, 2, Math.floor(200000 / cols)) };
  } finally { image.close?.(); }
});
tools['braille-art-converter'] = tool('Convert an image to Unicode Braille art.', [imageFiles, number('columns', 'Columns', 100, { min: 20, max: 300 })], async ({ files, columns }) => {
  const file = requireFile(files, 'image');
  const { image, cols, rowsFor } = await sampledImage(file, columns);
  try {
    const cellRows = Math.max(1, Math.round(rowsFor(2) / 4));
    const pixelRows = cellRows * 4;
    const small = canvasOf(cols * 2, pixelRows);
    small.getContext('2d').drawImage(image, 0, 0, cols * 2, pixelRows);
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
      linesOut.push(line.replace(/\s+$/, ''));
    }
    const text = linesOut.join('\n') + '\n';
    return { text, files: [download(basename(file.name) + '.braille.txt', text, 'text/plain')], stats: { Columns: cols, Rows: cellRows }, ...squeezedNote(image, cols, 2) };
  } finally { image.close?.(); }
});
const safeZones = {
  'TikTok (9:16)': { w: 9, h: 16, zones: [['Top bar / tabs', 0, 0, 1, 0.09], ['Right action rail', 0.82, 0.3, 0.18, 0.45], ['Caption and buttons', 0, 0.78, 1, 0.22]] },
  'Reels (9:16)': { w: 9, h: 16, zones: [['Top bar / tabs', 0, 0, 1, 0.08], ['Caption and audio row', 0, 0.82, 0.85, 0.18]] },
  'Shorts (9:16)': { w: 9, h: 16, zones: [['Top bar / tabs', 0, 0, 1, 0.07], ['Title and actions', 0, 0.8, 1, 0.2]] },
  'Feed post (4:5)': { w: 4, h: 5, zones: [['Header row', 0, 0, 1, 0.1], ['Caption area', 0, 0.9, 1, 0.1]] },
};
tools['social-safe-zone-checker'] = tool('Preview where platform UI will cover your image, per platform.', [imageFiles, choice('platform', 'Platform', Object.keys(safeZones))], async ({ files, platform }) => {
  const file = requireFile(files, 'image');
  const image = await imageOf(file);
  try {
    const zoneSet = safeZones[platform];
    const height = 900, width = Math.round(height * zoneSet.w / zoneSet.h);
    const canvas = canvasOf(width, height);
    const ctx = canvas.getContext('2d');
    const sourceAspect = image.width / image.height, targetAspect = width / height;
    let sx = 0, sy = 0, sw = image.width, sh = image.height;
    if (sourceAspect > targetAspect) { sw = Math.round(image.height * targetAspect); sx = Math.round((image.width - sw) / 2); }
    else { sh = Math.round(image.width / targetAspect); sy = Math.round((image.height - sh) / 2); }
    ctx.drawImage(image, sx, sy, sw, sh, 0, 0, width, height);
    ctx.font = 'bold 17px sans-serif';
    for (const [label, zx, zy, zw, zh] of zoneSet.zones) {
      ctx.fillStyle = 'rgba(214, 40, 57, 0.42)';
      ctx.fillRect(zx * width, zy * height, zw * width, zh * height);
      ctx.strokeStyle = '#ff5a5a'; ctx.lineWidth = 2;
      ctx.strokeRect(zx * width, zy * height, zw * width, zh * height);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, zx * width + 10, zy * height + 26);
    }
    const result = await imageResult(canvas, 'safe-zones-' + platform.toLowerCase().replaceAll(/[^a-z0-9]+/g, '-'));
    return { ...result, note: 'Red areas are where the app draws its own interface. Keep faces and text out of them.', stats: { Platform: platform, Zones: zoneSet.zones.length } };
  } finally { image.close?.(); }
});
tools['thumbnail-ab-sheet'] = tool('Lay thumbnail variants A, B, C… on one comparison sheet.', [multiple, toggle('labels', 'Letter badges')], async ({ files, labels }) => {
  requireFile(files, 'image');
  const cellW = 640, cellH = 360, cols = 2;
  const rows = Math.ceil(files.length / cols);
  const canvas = canvasOf(cols * cellW + 24, rows * cellH + 24);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101512'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  for (const [index, file] of files.entries()) {
    const image = await namedImage(file);
    try {
      const col = index % cols, row = Math.floor(index / cols);
      const x = 8 + col * (cellW + 8), y = 8 + row * (cellH + 8);
      const sourceAspect = image.width / image.height, targetAspect = cellW / cellH;
      let sx = 0, sy = 0, sw = image.width, sh = image.height;
      if (sourceAspect > targetAspect) { sw = Math.round(image.height * targetAspect); sx = Math.round((image.width - sw) / 2); }
      else { sh = Math.round(image.width / targetAspect); sy = Math.round((image.height - sh) / 2); }
      ctx.drawImage(image, sx, sy, sw, sh, x, y, cellW, cellH);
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

tools['ocr-studio'] = tool('OCR images or scanned PDFs to text with a local English engine (no uploads).', [choice('mode', 'Mode', ['Image', 'Scanned PDF']), imageFiles, files('application/pdf,.pdf', false, 'Or choose a scanned PDF', 'pdfFile'), toggle('upscale', 'Upscale small images 2x for accuracy', true)], async ({ mode, files, pdfFile, upscale }, { progress }) => {
  const { default: Tesseract } = await import('tesseract.js');
  const worker = await Tesseract.createWorker('eng', 1, {
    workerPath: '/ocr/worker.min.js',
    corePath: '/ocr',
    langPath: '/ocr',
    gzip: true,
    cacheMethod: 'none',
    logger: message => { if (message.status) progress?.(`OCR: ${message.status} (${Math.round((message.progress || 0) * 100)}%)`); },
  });
  try {
    const pages = [];
    if (mode === 'Scanned PDF') {
      const file = requireFile(pdfFile, 'scanned PDF');
      const { pdfView, renderPage } = await import('./pdf.js');
      const view = await pdfView(file, '');
      try {
        for (let index = 0; index < view.numPages; index++) {
          progress?.(`Rendering page ${index + 1} of ${view.numPages}…`);
          const { canvas } = await renderPage(view, index, 2.5);
          pages.push(canvas);
        }
      } finally { await view.loadingTask.destroy().catch(() => {}); }
    } else {
      const file = requireFile(files, 'image');
      const image = await imageOf(file);
      try {
        const source = flattenCanvas(imageCanvas(image));
        if (upscale && source.width < 1600) {
          const scaled = canvasOf(source.width * 2, source.height * 2);
          scaled.getContext('2d').drawImage(source, 0, 0, scaled.width, scaled.height);
          pages.push(scaled);
        } else pages.push(source);
      } finally { image.close?.(); }
    }
    const texts = [];
    const confidences = [];
    for (const [index, canvas] of pages.entries()) {
      progress?.(`Reading page ${index + 1} of ${pages.length}…`);
      const { data } = await worker.recognize(canvas);
      texts.push(data.text.trim());
      confidences.push(data.confidence);
    }
    const text = texts.join('\n\n') + '\n';
    const average = confidences.length ? Math.round(confidences.reduce((sum, value) => sum + value, 0) / confidences.length) : 0;
    return { stats: { Pages: pages.length, 'Mean confidence (%)': average }, text: text.trim() ? text : '(No text was recognized. Try a sharper scan or upscale.)', files: [download(((mode === 'Scanned PDF' ? pdfFile?.[0]?.name : files?.[0]?.name) || 'ocr-result').replace(/\.[^.]+$/, '') + '-ocr.txt', text.trim() ? text : '(No text was recognized. Try a sharper scan or upscale.)\n', 'text/plain')], note: 'English only. Language data and engines are served locally from /ocr.' };
  } finally { await worker.terminate().catch(() => {}); }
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
  const total = width * height;
  const stride = Math.max(1, Math.floor(total / 120000));
  // Opaque, half-transparent and fully transparent pixels get separate palette entries, so that opaque ones stay opaque.
  const solid = [], sheer = [];
  let clear = false, firstSolid = -1, firstSheer = -1;
  for (let i = 0; i < total; i++) {
    const alpha = pixels[i * 4 + 3];
    if (!alpha) { clear = true; continue; }
    if (alpha === 255) { if (firstSolid < 0) firstSolid = i; } else if (firstSheer < 0) firstSheer = i;
    if (i % stride === 0) (alpha === 255 ? solid : sheer).push([pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2], alpha]);
  }
  for (const [list, first] of [[solid, firstSolid], [sheer, firstSheer]]) if (!list.length && first >= 0) list.push([...pixels.subarray(first * 4, first * 4 + 4)]);
  let boxes = [solid, sheer].filter(box => box.length);
  while (boxes.length && boxes.length < Number(colors) - Number(clear)) {
    let best = -1, bestRange = -1, bestChannel = 0;
    boxes.forEach((box, index) => {
      if (box.length < 2) return;
      for (let channel = 0; channel < 4; channel++) {
        let min = 255, max = 0;
        for (const point of box) { if (point[channel] < min) min = point[channel]; if (point[channel] > max) max = point[channel]; }
        if (max - min > bestRange) { bestRange = max - min; best = index; bestChannel = channel; }
      }
    });
    if (best < 0 || bestRange === 0) break;
    const box = boxes.splice(best, 1)[0].sort((a, b) => a[bestChannel] - b[bestChannel]);
    const middle = Math.floor(box.length / 2);
    boxes.push(box.slice(0, middle), box.slice(middle));
  }
  const palette = boxes.map(box => [0, 1, 2, 3].map(channel => Math.round(box.reduce((sum, point) => sum + point[channel], 0) / box.length)));
  if (clear) palette.push([0, 0, 0, 0]);
  const solidEntries = [], sheerEntries = [];
  palette.forEach((color, index) => { if (color[3] === 255) solidEntries.push(index); else if (color[3]) sheerEntries.push(index); });
  const bayer = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];
  const indexes = new Uint8Array(total);
  const nearestCache = new Map();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = y * width + x;
      const offset = index * 4;
      let r = pixels[offset], g = pixels[offset + 1], b = pixels[offset + 2];
      const alpha = pixels[offset + 3];
      if (!alpha) { indexes[index] = palette.length - 1; continue; }
      if (dither) {
        const shift = (bayer[y % 4][x % 4] - 7.5) * 3;
        r = clamp(Math.round(r + shift), 0, 255);
        g = clamp(Math.round(g + shift), 0, 255);
        b = clamp(Math.round(b + shift), 0, 255);
      }
      const key = alpha * 0x1000000 + (r << 16 | g << 8 | b);
      let nearest = nearestCache.get(key);
      if (nearest === undefined) {
        let bestDistance = Infinity;
        for (const candidate of alpha === 255 ? solidEntries : sheerEntries) {
          const color = palette[candidate];
          const dr = r - color[0], dg = g - color[1], db = b - color[2], da = alpha - color[3];
          const distance = dr * dr + dg * dg + db * db + da * da;
          if (distance < bestDistance) { bestDistance = distance; nearest = candidate; }
        }
        nearestCache.set(key, nearest);
      }
      indexes[index] = nearest;
    }
  }
  const alphas = palette.map(color => color[3]);
  const raw = new Uint8Array(height * (width + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0;
    raw.set(indexes.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  }
  const compressed = new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer());
  const ihdr = new DataView(new ArrayBuffer(13));
  ihdr.setUint32(0, width);
  ihdr.setUint32(4, height);
  ihdr.setUint8(8, 8);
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
const psdLeaves = psd => {
  const leaves = [];
  const walk = (nodes, depth) => { for (const node of nodes || []) { if (node.children) walk(node.children, depth + 1); else leaves.push({ node, depth }); } };
  walk(psd.children, 0);
  return leaves;
};
const psdLayerSize = node => [node.width ?? ((node.right ?? 0) - (node.left || 0)), node.height ?? ((node.bottom ?? 0) - (node.top || 0))];
tools['psd-info'] = tool('Inspect a Photoshop PSD: dimensions, layer stack, opacity, blend modes, and visibility. Groups are listed by their member layers.', [
  psdField,
], async ({ files: chosen }) => {
  const file = requireFile(chosen);
  const { readPsd } = await import('ag-psd');
  let psd;
  try { psd = readPsd(await bytesOf(file), { useImageData: true }); }
  catch { throw new Error('Could not read that PSD file.'); }
  const leaves = psdLeaves(psd);
  const groupCount = (psd.children || []).filter(node => node.children).length;
  const lines = [
    `Document: ${psd.width} × ${psd.height}px`,
    `Layers: ${leaves.length}${groupCount ? ` (${groupCount} top-level group${groupCount === 1 ? '' : 's'} flattened in this list)` : ''}`,
    `Stored composite: ${psd.imageData ? 'yes' : 'no'}`,
    '',
    ...leaves.map(({ node, depth }) => {
      const [w, h] = psdLayerSize(node);
      const opacity = node.opacity == null ? 1 : Math.max(0, Math.min(1, node.opacity > 1 ? node.opacity / 255 : node.opacity));
      return `${'  '.repeat(depth + 1)}${node.name || 'Layer'} — ${w}×${h} at ${node.left || 0},${node.top || 0} · opacity ${Math.round(opacity * 100)}% · ${node.blendMode || 'normal'}${node.hidden ? ' · hidden' : ''}${node.imageData ? '' : ' · no raster data'}`;
    }),
  ];
  return {
    text: lines.join('\n'),
    stats: { Width: psd.width, Height: psd.height, Layers: leaves.length, Groups: groupCount, 'Stored composite': psd.imageData ? 'Yes' : 'No' },
  };
});
const PSD_FLATTEN_BLEND = { normal: 'source-over', 'pass through': 'source-over', 'color dodge': 'color-dodge', 'linear dodge': 'color-dodge', 'color burn': 'color-burn', 'linear burn': 'color-burn', 'hard light': 'hard-light', 'soft light': 'soft-light', 'vivid light': 'hard-light', 'pin light': 'hard-light', 'linear light': 'hard-light', 'hard mix': 'hard-light' };
tools['psd-to-png'] = tool('Flatten a Photoshop PSD to a PNG using its stored composite when present, otherwise compositing the layers in order.', [
  psdField,
], async ({ files: chosen }) => {
  const file = requireFile(chosen);
  const { readPsd } = await import('ag-psd');
  let psd;
  try { psd = readPsd(await bytesOf(file), { useImageData: true }); }
  catch { throw new Error('Could not read that PSD file.'); }
  const canvas = canvasOf(psd.width, psd.height);
  const ctx = canvas.getContext('2d');
  if (psd.imageData) {
    ctx.putImageData(psd.imageData, 0, 0);
  } else {
    const leaves = psdLeaves(psd).reverse(); // stored top-to-bottom; draw bottom first.
    for (const { node } of leaves) {
      if (!node.imageData) continue;
      const [w, h] = psdLayerSize(node);
      if (!w || !h) continue;
      const layerCanvas = canvasOf(w, h);
      layerCanvas.getContext('2d').putImageData(node.imageData, 0, 0);
      ctx.save();
      ctx.globalAlpha = node.opacity == null ? 1 : Math.max(0, Math.min(1, node.opacity > 1 ? node.opacity / 255 : node.opacity));
      ctx.globalCompositeOperation = PSD_FLATTEN_BLEND[String(node.blendMode || 'normal').toLowerCase()] || node.blendMode || 'source-over';
      if (!['source-over', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'].includes(ctx.globalCompositeOperation)) ctx.globalCompositeOperation = 'source-over';
      ctx.drawImage(layerCanvas, node.left || 0, node.top || 0);
      ctx.restore();
    }
  }
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not render the PSD composite.');
  const leaves = psdLeaves(psd);
  return {
    files: [download(basename(file.name) + '-flattened.png', blob, 'image/png')],
    stats: { Layers: leaves.length, Width: psd.width, Height: psd.height, 'Stored composite': psd.imageData ? 'Yes' : 'No' },
  };
});
