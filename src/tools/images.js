import { removeImageMetadata } from '../image-metadata.js';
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

export function canvasOf(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1 || width * height > 64000000 || width > 16384 || height > 16384) throw new Error('Choose image dimensions between 1 and 16,384 pixels, up to 64 megapixels.');
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width);
  canvas.height = Math.round(height);
  return canvas;
}
export async function cleanSVG(source) {
  const { default: purifier } = await import('dompurify');
  const markup = purifier.sanitize(source, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['style', 'foreignObject', 'a', 'script', 'animate', 'animateMotion', 'animateTransform', 'set'],
    FORBID_ATTR: ['style', 'src', 'srcset', 'xml:base'],
  });
  const document = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = document.documentElement;
  if (root.localName !== 'svg') throw new Error('Enter a valid SVG document.');
  for (const element of [root, ...root.querySelectorAll('*')]) {
    for (const attribute of [...element.attributes]) {
      if ((attribute.localName === 'href' && !attribute.value.startsWith('#')) ||
        [...attribute.value.matchAll(/url\(\s*['"]?([^)'"]+)/gi)].some(match => !match[1].trim().startsWith('#'))) element.removeAttributeNode(attribute);
    }
  }
  if (!root.hasAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  return new XMLSerializer().serializeToString(root);
}
export async function imageOf(file) {
  let payload = file;
  if (/\.svg$/i.test(file.name || '') || file.type === 'image/svg+xml') payload = new Blob([await cleanSVG(await file.text())], { type: 'image/svg+xml' });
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
export async function imageBlob(canvas, format = 'PNG', quality = 90) {
  const mime = 'image/' + format.toLowerCase();
  let output = await new Promise(resolve => canvas.toBlob(resolve, mime, quality / 100));
  if (!output) throw new Error('Could not encode the canvas.');
  if (output.type !== mime && ['AVIF', 'WebP'].includes(format)) {
    const { default: encode } = format === 'AVIF' ? await import('@jsquash/avif/encode.js') : await import('@jsquash/webp/encode.js');
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    output = new Blob([await encode(pixels, { quality })], { type: mime });
  }
  if (output.type !== mime) throw new Error('This browser does not support ' + format + ' export.');
  return output;
}
const ext = format => format === 'JPEG' ? 'jpg' : format.toLowerCase();
export async function imageResult(canvas, name, format = 'PNG', quality = 90, original) {
  let source = canvas;
  if (format === 'JPEG') {
    source = canvasOf(canvas.width, canvas.height);
    const ctx = source.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, source.width, source.height);
    ctx.drawImage(canvas, 0, 0);
  }
  const output = await imageBlob(source, format, quality);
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
  let w = width || (height ? Math.round(image.width * height / image.height) : image.width);
  let h = height || Math.round(image.height * w / image.width);
  if (keep && width && height) {
    const scale = Math.min(w / image.width, h / image.height);
    w = Math.max(1, Math.round(image.width * scale));
    h = Math.max(1, Math.round(image.height * scale));
  }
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
    ctx.clearRect(0, 0, width, height);
    ctx.filter = filter === 'Blur' ? `blur(${Math.max(1, amount / 4)}px)` : `hue-rotate(${Math.round(amount * 3.6)}deg)`;
    ctx.drawImage(image, 0, 0);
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
        const neighbor = (dx, dy, c) => original[(clamp(y + dy, 0, height - 1) * width + clamp(x + dx, 0, width - 1)) * 4 + c];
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
function imageTool(id, description, transform, fields = [], output = 'PNG', options = {}) {
  tools[id] = tool(description, [imageFiles, ...fields], async values => {
    const file = requireFile(values.files, 'source image');
    const image = await imageOf(file);
    try {
      const canvas = await transform(image, values);
      return imageResult(canvas, basename(file.name) + '-localkit', values.format || output, values.quality ?? 90, file);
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
    const cleaned = [];
    let removed = 0;
    for (const file of selected) {
      const result = await removeImageMetadata(file);
      removed += result.removed;
      const extension = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }[result.blob.type];
      cleaned.push(download(basename(file.name) + '-clean.' + extension, result.blob));
    }
    return {
      stats: { Images: cleaned.length, 'Metadata blocks removed': removed },
      files: cleaned,
      note: 'Image data is preserved. Photos that rely on an EXIF orientation tag may display in their stored orientation.',
    };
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
    context.filter = `brightness(${values.brightness}%) contrast(${values.contrast}%) saturate(${values.saturation}%)`;
    context.drawImage(result, 0, 0);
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
for (const id of ['image-redact', 'image-pixelate']) imageTool(id, 'Cover a rectangular image region with a fill or pixelation.', (image, values) => {
  const canvas = imageCanvas(image);
  const ctx = canvas.getContext('2d');
  const { x, y, width, height, mode, fill } = values;
  if (x >= canvas.width || y >= canvas.height || width < 1 || height < 1) throw new Error('Choose a rectangle inside the image.');
  if (mode === 'Pixelate') {
    const segment = crop(image, values);
    const blurred = applyFilter(segment, { filter: 'Pixelate', amount: 50 });
    ctx.drawImage(blurred, x, y);
  } else {
    ctx.fillStyle = fill;
    ctx.fillRect(x, y, width, height);
  }
  return canvas;
}, [...cropFields.map(field => ({ ...field, value: ['width', 'height'].includes(field.id) ? 150 : 0 })), choice('mode', 'Mask', ['Solid', 'Pixelate'], id === 'image-pixelate' ? 'Pixelate' : 'Solid'), color('fill', 'Fill', '#000000')]);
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
  const { ZipWriter, BlobWriter, BlobReader } = await import('@zip.js/zip.js');
  const zip = new ZipWriter(new BlobWriter('application/zip'));
  const names = new Set();
  for (const [i, item] of items.entries()) {
    const name = names.has(item.name) ? `${i + 1}-${item.name}` : item.name;
    names.add(name);
    await zip.add(name, new BlobReader(item.blob), { useWebWorkers: false });
  }
  return download('images.zip', await zip.close());
}
for (const [id, op] of Object.entries({
  'batch-images': 'Resize and convert', 'batch-resize': 'Resize', 'batch-convert': 'Convert',
  'batch-compress': 'Compress', 'batch-rotate': 'Rotate', 'batch-crop': 'Crop',
})) {
  const fields = op.startsWith('Resize') ? resizeFields : op === 'Rotate' ? rotateFields : op === 'Crop' ? cropFields : [];
  tools[id] = tool(`${op} a set of images and download a ZIP archive.`, [multiple, ...fields, formatField, qualityField], async (values, { progress }) => {
    requireFile(values.files, 'source image');
    const items = [];
    for (const [i, file] of values.files.entries()) {
      progress(`Processing image ${i + 1} of ${values.files.length}…`);
      const image = await imageOf(file);
      try {
        const output = op.startsWith('Resize') ? resize(image, values) : op === 'Rotate' ? turn(image, values) : op === 'Crop' ? crop(image, values) : imageCanvas(image);
        const result = await imageResult(output, basename(file.name), values.format, values.quality);
        items.push(result.files[0]);
      } finally { image.close?.(); }
    }
    return { stats: { Images: items.length }, files: [await zipBlobs(items)] };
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
    const image = await imageOf(file);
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
tools['image-to-ascii'] = tool('Render a low-resolution text approximation of an image.', [imageFiles, number('width', 'Columns', 80, { min: 4, max: 250 }), toggle('invert', 'Invert brightness')], async ({ files, width, invert }) => {
  const image = await imageOf(requireFile(files, 'source image'));
  try {
    const canvas = resize(image, { width, height: Math.max(1, Math.round(image.height / image.width * width / 2)), keep: false });
    const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
    const palette = invert ? '@%#*+=-:. ' : ' .:-=+*#%@';
    return Array.from({ length: canvas.height }, (_, y) => Array.from({ length: canvas.width }, (_, x) => {
      const i = (y * canvas.width + x) * 4;
      return palette[Math.round((data[i] * .299 + data[i + 1] * .587 + data[i + 2] * .114) / 255 * (palette.length - 1))];
    }).join('')).join('\n');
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
