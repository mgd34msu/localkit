import { text, field, number, files, choice, color, toggle, tool, download, asHex, clamp, precision, toBase64, requireFile, usedWith } from './schema.js';
import { canvasOf, imageResult } from './images.js';
import { drawSmooth } from '../shared/canvas.js';
import { removedNote } from '../shared/removed-notes.js';

// These parts load with the first run that uses them, because every page loads this file.
let parseDrawing, readSVG, shrinkSVG, svgText;
const needSvg = async () => {
  ({ readSVG, shrinkSVG, svgText } = await import('../shared/svg.js'));
  ({ parseDrawing } = await import('../shared/pictures.js'));
};

export const tools = {};
const num = (key, label, value, min = 0, max = 10000) => number(key, label, value, { min, max, step: 'any' });
const palette = [color('first', 'First color', '#d3f578'), color('second', 'Second color', '#6268d4'), color('third', 'Third color', '#ff8c85')];
const cssSize = [num('width', 'Width (px)', 900, 1, 4000), num('height', 'Height (px)', 550, 1, 4000)];
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
// Red, green, blue and opacity of a CSS color, from 0 to 255.
function parseColor(value) {
  const ctx = canvasOf(1, 1).getContext('2d', { willReadFrequently: true });
  // A canvas keeps its color when it cannot use the new one, such as a variable.
  const [resolved, again] = ['#000000', '#ffffff'].map(start => { ctx.fillStyle = start; ctx.fillStyle = value; return ctx.fillStyle; });
  if (resolved !== again || /currentcolor/i.test(value)) throw new Error('Enter a valid CSS color.');
  // A pixel of a very translucent color holds only rough values, so the color is drawn without its opacity:
  // rgba(1, 2, 3, 0.5) or oklch(0.5 0.1 20 / 0.5).
  const [, solid, alpha] = /^(rgba\(.*), ([^,]+)\)$/.exec(resolved) || /^(.*?) \/ ([^/]+)\)$/.exec(resolved) || [];
  if (solid) ctx.fillStyle = solid.replace(/^rgba/, 'rgb') + ')';
  ctx.fillRect(0, 0, 1, 1);
  return [...ctx.getImageData(0, 0, 1, 1).data.subarray(0, 3), solid ? Math.round(clamp(Number(alpha) || 0, 0, 1) * 255) : 255];
}
const isColor = value => { try { return Boolean(parseColor(value)); } catch { return false; } };
// Opacity as CSS writes it: two decimals when they are enough.
const opacityOf = alpha => [100, 1000].map(steps => Math.round(alpha / 255 * steps) / steps).find(value => Math.round(value * 255) === alpha);
// Splits a list of colors at line breaks and commas, but not at the commas inside rgb(1, 2, 3).
const colorList = input => (input.match(/(?:[^\n,()]|\((?:[^\n()]|\([^\n()]*\))*\)|[()])+/g) || []).map(value => value.trim()).filter(Boolean);
const notRead = names => names.length ? `Not read as a color: ${names.join(', ')}.` : '';
const hex = values => '#' + asHex(values.map(value => Math.round(clamp(value, 0, 255))));
// An angle rounded for display. 359.8 rounds to 360, which is 0.
const degreesOf = (hue, places = 0) => (Number(hue.toFixed(places)) % 360).toFixed(places);
function rgbToHSL([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), diff = max - min;
  const l = (max + min) / 2;
  let hue = 0;
  if (diff) hue = 60 * (max === r ? ((g - b) / diff + 6) % 6 : max === g ? (b - r) / diff + 2 : (r - g) / diff + 4);
  return [hue, diff ? diff / (1 - Math.abs(2 * l - 1)) : 0, l];
}
function hslToRGB(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = n => {
    const k = (n + h / 30 + 12) % 12;
    return 255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
}
function oklch([r, g, b]) {
  const linear = value => (value /= 255) <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  [r, g, b] = [r, g, b].map(linear);
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b);
  const m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b);
  const s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  const L = .2104542553 * l + .793617785 * m - .0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + .4505937099 * s;
  const B = .0259040371 * l + .7827717662 * m - .808675766 * s;
  const chroma = Math.hypot(a, B);
  return [L, chroma, chroma < 1e-6 ? 0 : (360 + Math.atan2(B, a) * 180 / Math.PI) % 360];
}
tools['color-tools'] = tool('Pick a color or type one and get its HEX, RGB, HSL, HSV and OKLCH codes.', [usedWith({ source: 'CSS color field' }, field('value', 'CSS color', '#d3f578')), usedWith({ source: 'Picker' }, color('picker', 'Picker', '#d3f578')), choice('source', 'Use color from', ['CSS color field', 'Picker'])], ({ value, picker, source }) => {
  const rgba = parseColor(source === 'Picker' ? picker : value);
  const [r, g, b, alpha] = rgba, [h, s, l] = rgbToHSL(rgba), [L, C, H] = oklch(rgba);
  const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
  const label = hex(alpha === 255 ? rgba.slice(0, 3) : rgba), clear = alpha === 255 ? '' : ` / ${opacityOf(alpha)}`;
  // Somebody who changed only the picker expects its color.
  const unused = source !== 'Picker' && value.trim() === '#d3f578' && picker !== '#d3f578';
  return { ...unused && { note: `This is the color of the CSS color field. For ${picker} from the picker, set Use color from to Picker.` }, swatches: [label], stats: { HEX: label, RGB: `rgb(${r} ${g} ${b} / ${opacityOf(alpha)})`, HSL: `hsl(${degreesOf(h, 1)} ${(s * 100).toFixed(1)}% ${(l * 100).toFixed(1)}%${clear})`, HSV: `${degreesOf(h, 1)}° ${(max ? (max - min) / max * 100 : 0).toFixed(1)}% ${(max * 100).toFixed(1)}%`, OKLCH: `oklch(${(L * 100).toFixed(2)}% ${C.toFixed(4)} ${degreesOf(H, 1)}${clear})` } };
}, { auto: true, live: true });
tools['palette-generator'] = tool('Build a palette with harmonies, tints or shades of a base color.', [color('base', 'Base color'), choice('mode', 'Harmony', ['Analogous', 'Complementary', 'Triadic', 'Tints', 'Shades', 'Monochrome'])], ({ base, mode }) => {
  const [h, s, l] = rgbToHSL(parseColor(base));
  const points = { Analogous: [-60, -30, 0, 30, 60], Complementary: [0, 180], Triadic: [0, 120, 240] }[mode];
  const swatches = points ? points.map(degrees => hex(hslToRGB((h + degrees + 360) % 360, s, l))) :
    Array.from({ length: 7 }, (_, i) => hex(hslToRGB(h, s, mode === 'Tints' ? l + (1 - l) * i / 7 : mode === 'Shades' ? l - l * i / 7 : (i + 1) / 8)));
  return { swatches, text: swatches.join('\n') };
}, { auto: true, live: true });
function luminance(values) {
  return values.slice(0, 3).reduce((total, channel, i) => {
    const s = channel / 255;
    return total + [.2126, .7152, .0722][i] * (s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4);
  }, 0);
}
// The WCAG contrast of two solid colors, and how it is shown: rounded down, so that 4.4975 is not shown as the 4.5 that it misses.
function contrast(first, second) {
  const [a, b] = [luminance(first), luminance(second)];
  return Number(((Math.max(a, b) + .05) / (Math.min(a, b) + .05)).toPrecision(12));
}
const roundedDown = ratio => Math.floor(Number((ratio * 100).toPrecision(12))) / 100;
function preview(css, markup = '<div class="sample">LocalKit</div>') {
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:"><style>body{margin:0;padding:24px;display:grid;place-items:center;min-height:200px;font:600 25px system-ui;background:#e7eadf}.sample{padding:25px;text-align:center}' + css + '</style>' + markup;
}
tools['contrast-checker'] = tool('Measure WCAG contrast for two solid colors.', [color('foreground', 'Text', '#202624'), color('background', 'Background', '#d3f578')], ({ foreground, background }) => {
  const ratio = contrast(parseColor(foreground), parseColor(background));
  return { stats: { 'Contrast ratio': roundedDown(ratio).toFixed(2) + ':1', 'AA normal text': ratio >= 4.5 ? 'Pass' : 'Fail', 'AA large text': ratio >= 3 ? 'Pass' : 'Fail', 'AAA normal text': ratio >= 7 ? 'Pass' : 'Fail' }, preview: preview(`.sample{background:${background};color:${foreground};}`, '<p class="sample">Readable sample text</p>') };
}, { auto: true, live: true });

for (const [id, shape, about] of [
  ['gradient-generator', 'Linear', 'Blend three colors into a CSS gradient (linear at first) and a background picture as PNG.'],
  ['background-generator', 'Radial', 'Make a three-color background (a radial gradient at first) as CSS and as a PNG of any size.'],
  ['mesh-gradient-generator', 'Mesh', 'Melt three soft color spots into a mesh gradient, as CSS and as a PNG background.'],
]) {
  tools[id] = tool(about, [...palette, choice('shape', 'Gradient type', ['Linear', 'Radial', 'Conic', 'Mesh'], shape), num('angle', 'Angle (degrees)', 130, -360, 360), ...cssSize], async ({ first, second, third, shape, angle, width, height }) => {
    const canvas = canvasOf(width, height);
    const ctx = canvas.getContext('2d');
    const theta = (angle - 90) * Math.PI / 180;
    const reach = Math.abs(Math.cos(theta)) * width / 2 + Math.abs(Math.sin(theta)) * height / 2;
    const x = Math.cos(theta) * reach, y = Math.sin(theta) * reach;
    const gradient = shape === 'Linear' ? ctx.createLinearGradient(width / 2 - x, height / 2 - y, width / 2 + x, height / 2 + y) :
      shape === 'Conic' ? ctx.createConicGradient(theta, width / 2, height / 2) : ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    [first, second, third].forEach((color, i) => gradient.addColorStop(i / 2, color));
    ctx.fillStyle = shape === 'Mesh' ? third : gradient;
    if (shape === 'Radial') {
      // CSS draws an ellipse that reaches the corners.
      ctx.translate(width / 2, height / 2);
      ctx.scale(width / Math.SQRT2, height / Math.SQRT2);
      ctx.fillRect(-1, -1, 2, 2);
    } else ctx.fillRect(0, 0, width, height);
    // The first background in CSS lies on top, so it is drawn last. Its circle would reach the farthest corner.
    if (shape === 'Mesh') for (const [cx, cy, value] of [[width * .8, height * .7, second], [width * .2, height * .2, first]]) {
      const spot = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.hypot(Math.max(cx, width - cx), Math.max(cy, height - cy)) * .66);
      spot.addColorStop(0, value); spot.addColorStop(1, value + '00');
      ctx.fillStyle = spot; ctx.fillRect(0, 0, width, height);
    }
    const colors = [first, second, third].join(', ');
    const css = shape === 'Mesh' ? `radial-gradient(circle at 20% 20%, ${first}, transparent 66%), radial-gradient(circle at 80% 70%, ${second}, transparent 66%), ${third}` :
      shape === 'Conic' ? `conic-gradient(from ${angle}deg, ${colors})` : shape === 'Linear' ? `linear-gradient(${angle}deg, ${colors})` : `radial-gradient(ellipse, ${colors})`;
    return { text: `background: ${css};`, ...await imageResult(canvas, 'gradient') };
  });
}

const X = num('x', 'Horizontal offset', 8, -250, 250), Y = num('y', 'Vertical offset', 9, -250, 250), blur = num('blur', 'Blur', 20, 0, 250);
const cssRecipes = {
  'css-shadow': ['Build a box shadow with a live preview.', [X, Y, blur, num('spread', 'Spread', 0, -100, 100), color('ink', 'Shadow color', '#576650')], ({ x, y, blur, spread, ink }) => `box-shadow: ${x}px ${y}px ${blur}px ${spread}px ${ink};`],
  'border-radius': ['Adjust the four CSS corner radii.', [num('tl', 'Top left', 24), num('tr', 'Top right', 24), num('br', 'Bottom right', 24), num('bl', 'Bottom left', 24)], ({ tl, tr, br, bl }) => `border-radius: ${tl}px ${tr}px ${br}px ${bl}px;`],
  'text-shadow-generator': ['Build CSS text shadows with a live preview.', [X, Y, blur, color('ink', 'Shadow color', '#606e54')], ({ x, y, blur, ink }) => `text-shadow: ${x}px ${y}px ${blur}px ${ink};`],
  'glassmorphism-generator': ['Create a translucent CSS panel with backdrop blur.', [num('blur', 'Blur', 12, 0, 80), num('alpha', 'Fill opacity (%)', 35, 0, 100), num('radius', 'Radius', 16, 0, 100)], ({ blur, alpha, radius }) => `background: rgb(255 255 255 / ${alpha}%);\nbackdrop-filter: blur(${blur}px);\nborder-radius: ${radius}px;\nborder: 1px solid rgb(255 255 255 / 45%);`],
  'neumorphism-generator': ['Create dual shadows for a raised surface.', [X, Y, blur, color('background', 'Surface', '#e7eadf'), num('radius', 'Radius', 20)], ({ x, y, blur, background, radius }) => `background: ${background};\nborder-radius: ${radius}px;\nbox-shadow: ${x}px ${y}px ${blur}px #0003, ${-x}px ${-y}px ${blur}px #fff9;`],
  'neo-brutalism-generator': ['Build a solid-border CSS block with a hard shadow.', [X, Y, color('background', 'Surface', '#d3f578'), color('ink', 'Border and shadow', '#282c26'), num('border', 'Border width', 3)], ({ x, y, background, ink, border }) => `background: ${background};\nborder: ${border}px solid ${ink};\nbox-shadow: ${x}px ${y}px 0 ${ink};`],
  'css-button-generator': ['Create a CSS button with a chosen color, spacing and rounding.', [color('background', 'Fill', '#d3f578'), color('ink', 'Text color', '#202624'), num('radius', 'Radius', 12), num('padding', 'Padding', 18)], ({ background, ink, radius, padding }) => `background: ${background};\ncolor: ${ink};\nborder: 0;\nborder-radius: ${radius}px;\npadding: ${padding}px;`],
  'css-blob-generator': ['Build an organic shape with CSS border radii.', [num('x', 'Horizontal radius (%)', 62, 0, 100), num('y', 'Vertical radius (%)', 45, 0, 100), color('background', 'Fill', '#aebefa')], ({ x, y, background }) => `background: ${background};\nborder-radius: ${x}% ${100 - x}% ${x}% ${100 - x}% / ${y}% ${100 - y}% ${y}% ${100 - y}%;\nmin-width: 180px;\nmin-height: 120px;`],
};
for (const [id, [description, fields, run]] of Object.entries(cssRecipes)) tools[id] = tool(description, fields, values => {
  const result = run(values);
  return { text: `.sample {\n  ${result.replaceAll('\n', '\n  ')}\n}`, preview: preview(`.sample{background:#f8f8f4;color:#18221c;${result}}`) };
}, { auto: true, live: true });

for (const [id, about] of Object.entries({
  'pattern-generator': 'Make a seamless picture of dots, stripes or checks in two colors, as PNG and CSS.',
  'css-pattern-generator': 'Make a repeating dot, stripe or checker background for a web page and copy its CSS.',
  'css-noise-generator': 'Make a grainy background and copy it as CSS, with the tile inside the code, or save a PNG.',
  'noise-texture-generator': 'Make a seamless grain picture from random dots in two colors, as PNG and CSS.',
})) {
  const noise = id.includes('noise');
  tools[id] = tool(about, [choice('mode', 'Pattern', ['Dots', 'Stripes', 'Checkerboard', 'Noise'], noise ? 'Noise' : 'Dots'), color('bg', 'Base color', '#313a33'), color('ink', 'Pattern color', '#b7d873'), num('tile', 'Tile size (px)', 24, 2, 300), ...cssSize], async ({ mode, bg, ink, tile, width, height }) => {
    const patternCanvas = canvasOf(tile, tile);
    const pattern = patternCanvas.getContext('2d');
    pattern.fillStyle = bg; pattern.fillRect(0, 0, tile, tile); pattern.fillStyle = ink;
    if (mode === 'Dots') { pattern.beginPath(); pattern.arc(tile / 2, tile / 2, tile * .15, 0, Math.PI * 2); pattern.fill(); }
    else if (mode === 'Stripes') { pattern.fillRect(0, 0, tile / 2, tile); }
    else if (mode === 'Checkerboard') { pattern.fillRect(0, 0, tile / 2, tile / 2); pattern.fillRect(tile / 2, tile / 2, tile / 2, tile / 2); }
    else for (let y = 0; y < tile; y++) for (let x = 0; x < tile; x++) { pattern.globalAlpha = Math.random() * .65; pattern.fillRect(x, y, 1, 1); }
    const canvas = canvasOf(width, height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = ctx.createPattern(patternCanvas, 'repeat');
    ctx.fillRect(0, 0, width, height);
    return { text: `background-image: url("${patternCanvas.toDataURL('image/png')}");\nbackground-repeat: repeat;`, ...await imageResult(canvas, 'pattern') };
  });
}
tools['type-scale'] = tool('Generate a modular typography scale from a base size and ratio.', [num('base', 'Base (px)', 16, 1), num('ratio', 'Scale ratio', 1.25, 1.01, 3), number('steps', 'Steps', 6, { min: 1, max: 20 })], ({ base, ratio, steps }) => {
  const entries = Array.from({ length: steps }, (_, i) => [`--size-${i}`, (base * ratio ** i).toFixed(2) + 'px']);
  return { table: { headers: ['Variable', 'Size'], rows: entries }, text: ':root {\n' + entries.map(([key, val]) => `  ${key}: ${val};`).join('\n') + '\n}' };
}, { auto: true, live: true });
tools['spacing-calculator'] = tool('Build a set of CSS spacing tokens from a base step.', [num('base', 'Base step', 4, 1), number('steps', 'Number of tokens', 10, { min: 1, max: 30 }), choice('mode', 'Spacing', ['Linear', 'Doubling'])], ({ base, steps, mode }) => {
  const entries = Array.from({ length: steps }, (_, i) => [`--space-${i + 1}`, precision(base * (mode === 'Linear' ? i + 1 : 2 ** i)) + 'px']);
  return { table: { headers: ['Variable', 'Size'], rows: entries }, text: ':root {\n' + entries.map(([key, value]) => `  ${key}: ${value};`).join('\n') + '\n}' };
}, { auto: true, live: true });
const generic = ['system-ui', 'monospace', 'serif', 'sans-serif'];
// Only names of real fonts are quoted. A browser looks up "monospace" in quotes as a font of that name.
const fontStack = (name, fallback) => [...new Set([generic.includes(name) ? name : `"${name}"`, fallback])].join(', ');
const families = ['Georgia', 'Times New Roman', 'Arial', 'Trebuchet MS', 'Verdana', ...generic];
tools['font-pairing'] = tool('Try a heading font with a body font and copy the CSS. Uses fonts that computers already have.', [choice('heading', 'Heading font', families), choice('body', 'Body font', families, 'system-ui'), text('sample', 'Text', 'A local toolkit\nSample body text for testing the proportion and rhythm of the paired fonts.')], ({ heading, body, sample }) => {
  const [title, ...lines] = sample.split('\n');
  return { text: `h1, h2 { font-family: ${fontStack(heading, 'serif')}; }\nbody { font-family: ${fontStack(body, 'sans-serif')}; }`, preview: preview(`article{width:100%;text-align:left;font:18px/1.6 ${fontStack(body, 'sans-serif')};}h1{font:700 34px ${fontStack(heading, 'serif')};}`, '<article><h1>' + escape(title) + '</h1><p>' + escape(lines.join(' ')) + '</p></article>') };
}, { auto: true, live: true });
tools['font-inspector'] = tool('Open a font file (TTF, OTF, WOFF) to see its name, glyph count, metadata and a text sample.', [files('.otf,.ttf,.woff,.woff2,font/*'), text('sample', 'Preview text', 'Sphinx of black quartz, judge my vow.')], async ({ files, sample }) => {
  if (!files.length) throw new Error('Choose a font.');
  const [file] = files;
  const { parse } = await import('opentype.js');
  const bytes = await file.arrayBuffer();
  const font = (() => { try { return parse(bytes); } catch { return null; } })();
  const encoded = toBase64(new Uint8Array(bytes));
  const family = font?.names?.fontFamily?.en || font?.names?.windows?.fontFamily?.en || file.name;
  return { stats: { Name: family, Glyphs: font?.numGlyphs || '—', 'Units per em': font?.unitsPerEm || '—', Bytes: file.size }, ...(font ? { tree: font.names } : {}), preview: preview(`@font-face{font-family:LocalPreview;src:url(data:font/woff2;base64,${encoded});}.sample{font-family:LocalPreview,system-ui;}`, '<div class="sample">' + escape(sample) + '</div>') };
});
const responsive = [num('minWidth', 'Small viewport (px)', 360, 1), num('maxWidth', 'Large viewport (px)', 1440, 1), num('min', 'Minimum size (px)', 16, 1), num('max', 'Maximum size (px)', 28, 1)];
for (const [id, about] of Object.entries({
  'clamp-generator': 'Write a CSS clamp() font size that grows between two screen widths and stops at both ends.',
  'responsive-font-calculator': 'Get a font size that grows from phone to desktop width, as one line of CSS.',
})) tools[id] = tool(about, responsive, ({ minWidth, maxWidth, min, max }) => {
  if (minWidth >= maxWidth || min > max) throw new Error('Enter increasing viewport widths and ordered sizes.');
  const slope = (max - min) / (maxWidth - minWidth);
  const offset = min - slope * minWidth;
  return `font-size: clamp(${min}px, ${offset.toFixed(4)}px + ${(slope * 100).toFixed(4)}vw, ${max}px);`;
}, { auto: true, live: true });

const svgFields = [text('input', 'SVG markup', '', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">…</svg>'), files('.svg,image/svg+xml', false, 'Open SVG file')];
// The first drawing in the markup of a page, written as a file has it: quotes around the value of
// every attribute, and an end for tags such as <br>.
function drawingIn(source) {
  let start, open = 0;
  for (const { 0: tag, 1: closing, 2: single, index } of source.matchAll(/<!--[\s\S]*?-->|<(\/?)svg(?![\w:.-])(?:"[^"]*"|'[^']*'|[^"'>])*?(\/?)>/gi)) {
    if (tag.startsWith('<!')) continue;
    start ??= index;
    open += closing ? -1 : single ? 0 : 1;
    if (open < 1) return source.slice(start, index + tag.length).replace(/<[a-z](?:"[^"]*"|'[^']*'|[^"'<>])*>/gi, part => part
      .replace(/(\s)([^\s"'<>/=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s"'<>]+))?(?=[\s/>])/g, (all, space, name, value = '""') => `${space}${name}=${/^["']/.test(value) ? value : `"${value}"`}`)
      .replace(/^(<(?:br|hr|img|input|wbr|col)(?=[\s>])[^]*?)\s*>$/i, (all, inner) => inner.endsWith('/') ? all : inner + '/>'));
  }
  return '';
}
const isDamaged = source => !parseDrawing(source) && !parseDrawing(drawingIn(source));
const drawn = 'path, rect, circle, ellipse, line, polyline, polygon, text, image, use';
for (const [id, description] of [
  ['svg-tools', 'Open an SVG file or pasted code, see the drawing and save a copy cleaned of scripts.'],
  ['svg-optimizer', 'Minify an SVG file by removing markup that it does not need.'],
  ['svg-inspector', 'Inspect the SVG view box, dimensions and element types.'],
]) tools[id] = tool(description, svgFields, async ({ input, files }) => {
  await needSvg();
  const original = files.length ? await svgText(files[0]) : input;
  const clean = await readSVG(original), damaged = isDamaged(original);
  const markup = id === 'svg-optimizer' ? await shrinkSVG(clean.markup) : clean.markup;
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = parsed.documentElement;
  if (damaged && !root.querySelector(drawn)) throw new Error('Nothing of this drawing could be read. The SVG is cut off or damaged.');
  const counts = new Map();
  for (const element of root.querySelectorAll('*')) counts.set(element.localName, (counts.get(element.localName) || 0) + 1);
  return { stats: { Width: root.getAttribute('width') || '—', Height: root.getAttribute('height') || '—', ViewBox: root.getAttribute('viewBox') || '—', 'Output bytes': new Blob([markup]).size }, table: { headers: ['Element', 'Count'], rows: [...counts] }, note: [removedNote(clean.removed), damaged && 'The SVG is cut off or damaged, so a part of the drawing can be missing.'].filter(Boolean).join(' ') || undefined, text: markup, files: [download('graphic.svg', markup, 'image/svg+xml')] };
});

// Words with a meaning of their own in the animation property, which cannot name an animation.
const animationWords = /^(?:none|initial|inherit|unset|revert|revert-layer|default|auto|infinite|normal|reverse|alternate|alternate-reverse|forwards|backwards|both|running|paused|ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)$/i;
tools['keyframes-generator'] = tool('Wrap keyframe steps in a @keyframes rule and a ready animation class.', [field('name', 'Animation name', 'pulse-fade'), text('steps', 'Keyframe steps', '0% { opacity: 0; transform: translateY(0); }\n50% { opacity: 1; }\n100% { opacity: 0; transform: translateY(-8px); }'), field('duration', 'Duration', '2s'), choice('timing', 'Timing function', ['ease-in-out', 'linear', 'ease', 'ease-in', 'ease-out']), field('iteration', 'Iteration', 'infinite'), field('delay', 'Delay', '0s')], ({ name, steps, duration, timing, iteration, delay }) => {
  let cleanName = name.trim().replace(/[^\p{L}\p{M}\p{N}_-]/gu, '') || 'animation';
  if (/^-?\d|^-$/.test(cleanName) || animationWords.test(cleanName)) cleanName = '_' + cleanName;
  const out = `@keyframes ${cleanName} {\n${steps.trim()}\n}\n\n.animated-${cleanName} {\n  animation: ${cleanName} ${duration.trim() || '2s'} ${timing} ${iteration.trim() || 'infinite'} ${delay.trim() || '0s'};\n}\n`;
  return { text: out, files: [download('keyframes.css', out, 'text/css')] };
});
tools['scrollbar-generator'] = tool('Generate styled scrollbar CSS for WebKit and Firefox.', [number('width', 'Scrollbar width (px)', 10, { min: 4, max: 40 }), color('thumb', 'Thumb color', '#6268d4'), color('track', 'Track color', '#101512'), number('radius', 'Thumb radius (px)', 6, { min: 0, max: 40 }), toggle('hover', 'Hover color changes', true)], ({ width, thumb, track, radius, hover }) => {
  // A filter has no effect on a scrollbar, so the hover color is mixed: lighter, or darker for a light thumb.
  const rgb = parseColor(thumb).slice(0, 3), toward = luminance(rgb) > .6 ? 0 : 255;
  const hoverColor = hex(rgb.map(value => value + (toward - value) * .25));
  const out = `/* WebKit (Chrome, Edge, Safari) */\n::-webkit-scrollbar {\n  width: ${width}px;\n  height: ${width}px;\n}\n::-webkit-scrollbar-track {\n  background: ${track};\n}\n::-webkit-scrollbar-thumb {\n  background: ${thumb};\n  border-radius: ${radius}px;\n}\n${hover ? `::-webkit-scrollbar-thumb:hover {\n  background: ${hoverColor};\n}\n` : ''}\n/* Firefox. Other browsers would ignore the rules above if they saw these. */\n@supports not selector(::-webkit-scrollbar) {\n  * {\n    scrollbar-width: ${width > 12 ? 'auto' : 'thin'};\n    scrollbar-color: ${thumb} ${track};\n  }\n}\n`;
  return { text: out, files: [download('scrollbar.css', out, 'text/css')] };
});
tools['cursor-generator'] = tool('Turn an image into a CSS custom cursor with a hotspot.', [files('image/*'), number('x', 'Hotspot X (px in your image)', 0, { min: 0 }), number('y', 'Hotspot Y (px in your image)', 0, { min: 0 }), choice('fallback', 'Fallback cursor', ['auto', 'pointer', 'default', 'crosshair'])], async ({ files, x, y, fallback }) => {
  const file = requireFile(files, 'image');
  const { imageOf } = await import('./images.js');
  const image = await imageOf(file);
  try {
    const scale = Math.min(1, 128 / image.width, 128 / image.height);
    const canvas = canvasOf(Math.max(1, Math.round(image.width * scale)), Math.max(1, Math.round(image.height * scale)));
    drawSmooth(canvas.getContext('2d'), image, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/png');
    const hx = Math.min(canvas.width - 1, Math.round(Number(x) * scale)), hy = Math.min(canvas.height - 1, Math.round(Number(y) * scale));
    const outside = Number(x) >= image.width || Number(y) >= image.height;
    const out = `cursor: url("${dataUrl}") ${hx} ${hy}, ${fallback};\n`;
    const classOut = `.custom-cursor {\n  ${out}}\n`;
    return { text: classOut, files: [download('cursor.css', classOut, 'text/css')], stats: { Size: `${canvas.width}x${canvas.height}`, Hotspot: `${hx} ${hy}` }, note: 'Browsers cap custom cursors at 128x128. The data URL is inlined in the CSS file.' + (outside ? ` The hotspot lies outside of the image, which has ${image.width}x${image.height} pixels, so the nearest edge was used.` : '') };
  } finally { image.close?.(); }
});
function srgbToLab([r, g, b]) {
  const linear = value => {
    const v = value / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const [lr, lg, lb] = [r, g, b].map(linear);
  const x = (lr * 0.4124 + lg * 0.3576 + lb * 0.1805) / 0.95047;
  const y = lr * 0.2126 + lg * 0.7152 + lb * 0.0722;
  const z = (lr * 0.0193 + lg * 0.1192 + lb * 0.9505) / 1.08883;
  const f = value => value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116;
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
tools['oklch-converter'] = tool('Convert a color to HEX, RGB, HSL, OKLCH, OKLab, CIE Lab/LCH, and Display P3.', [color('color', 'Color', '#7c5cff')], ({ color: value }) => {
  const rgba = parseColor(value);
  const [r, g, b] = rgba;
  const hexValue = hex([r, g, b]);
  const hsl = rgbToHSL([r, g, b]);
  const [L, C, H] = oklch([r, g, b]);
  const a = C * Math.cos(H * Math.PI / 180), bAxis = C * Math.sin(H * Math.PI / 180);
  const [labL, labA, labB] = srgbToLab([r, g, b]);
  const lchC = Math.hypot(labA, labB);
  const lchH = (Math.atan2(labB, labA) * 180 / Math.PI + 360) % 360;
  const linear = [r, g, b].map(channel => {
    const v = channel / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  const p3 = [
    linear[0] * .8224621 + linear[1] * .177538,
    linear[0] * .0331941 + linear[1] * .9668058,
    linear[0] * .0170827 + linear[1] * .0723974 + linear[2] * .9105199,
  ].map(channel => Math.round(clamp(channel <= .0031308 ? channel * 12.92 : 1.055 * channel ** (1 / 2.4) - .055, 0, 1) * 255));
  const fmt = number => Math.round(number * 1000) / 1000;
  const rows = [
    ['HEX', hexValue], ['RGB', `${r}, ${g}, ${b}`], ['RGBA', rgba.join(', ')],
    ['HSL', `${degreesOf(hsl[0])}, ${Math.round(hsl[1] * 100)}%, ${Math.round(hsl[2] * 100)}%`],
    ['OKLCH', `${fmt(L)} ${fmt(C)} ${degreesOf(H)}`],
    ['OKLab', `${fmt(L)} ${fmt(a)} ${fmt(bAxis)}`],
    ['CIE Lab', `${fmt(labL)} ${fmt(labA)} ${fmt(labB)}`],
    ['CIE LCH', `${fmt(labL)} ${fmt(lchC)} ${degreesOf(lchH)}`],
    ['Display P3', p3.join(', ')],
  ];
  return { table: { headers: ['Space', 'Value'], rows }, swatches: [hexValue], stats: { Hex: hexValue, 'Alpha': rgba[3] ?? 255 } };
});
tools['palette-contrast-matrix'] = tool('Check every pair in a color palette for WCAG contrast.', [text('input', 'Colors, one per line', '#101512\n#d3f578\n#7c5cff\n#ffffff'), color('sample', 'Sample text color', '#ffffff')], ({ input, sample }) => {
  const parsed = [], unread = [];
  for (const name of colorList(input)) { try { parsed.push([name, parseColor(name)]); } catch { unread.push(name); } }
  if (parsed.length < 2) throw new Error(['Enter at least two valid colors.', notRead(unread)].filter(Boolean).join(' '));
  // What a translucent color looks like on a solid one.
  const over = (front, back) => front.slice(0, 3).map((value, i) => back[i] + (value - back[i]) * front[3] / 255);
  const ratio = (front, back) => contrast(over(front, back), back);
  const backgrounds = parsed.map(([name, rgba]) => [rgba[3] === 255 ? name : `${name} on white`, over(rgba, [255, 255, 255])]);
  const rows = [];
  for (const [fgName, fg] of parsed) for (const [j, [bgName, bg]] of backgrounds.entries()) {
    if (fgName === parsed[j][0]) continue;
    const value = ratio(fg, bg);
    rows.push([fgName, bgName, roundedDown(value), value >= 7 ? 'AAA' : value >= 4.5 ? 'AA' : value >= 3 ? 'AA large only' : 'Fail']);
  }
  rows.sort((a, b) => b[2] - a[2]);
  const sampleRgb = parseColor(sample);
  const best = [...backgrounds].sort((a, b) => ratio(sampleRgb, b[1]) - ratio(sampleRgb, a[1]))[0];
  const note = [notRead(unread), parsed.some(([, rgba]) => rgba[3] < 255) && 'Translucent text is measured as it looks on its background. A translucent background is taken to lie on a white page.'].filter(Boolean).join(' ');
  return { stats: { Colors: parsed.length, Pairs: rows.length, 'Best on sample': best[0] }, table: { headers: ['Text color', 'Background', 'Contrast', 'WCAG'], rows }, swatches: parsed.map(([name]) => name), ...note && { note } };
});
function tokenType(value) {
  if (/^#(?:[0-9a-f]{3,8})$/i.test(value) || /^(?:rgb|hsl|oklch|oklab|lab|lch|color)\b/i.test(value) || isColor(value)) return 'color';
  if (/^-?[\d.]+(?:px|rem|em|%|vh|vw|svh|pt)?$/.test(value.trim())) return 'dimension';
  return 'typography';
}
tools['design-tokens-exporter'] = tool('Export CSS variables or a palette as design tokens (JSON) and a Tailwind theme.', [text('input', 'CSS variables or palette lines', '--color-primary: #7c5cff;\n--color-bg: #101512;\n--space-sm: 8px;\n--font-body: Inter, sans-serif;'), choice('mode', 'Input kind', ['CSS variables', 'Palette lines'])], ({ input, mode }) => {
  const entries = new Map(), repeated = new Set(), unread = [];
  if (mode === 'CSS variables') {
    // A value ends at a semicolon or at the end of its block, but not inside quotes or brackets. Where the
    // semicolon is missing it ends before the next variable, or before a line that starts with another property.
    for (const [, name, found] of input.replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ').matchAll(/(?<![\p{L}\p{N}_.-])--([\p{L}\p{N}_-]+)\s*:\s*((?:"[^"]*"|'[^']*'|\([^()]*\)|(?!--(?<=\s--)[\p{L}\p{N}_-]+\s*:|[\p{L}-](?<=[\r\n]\s*.)[\p{L}\p{N}_-]*\s*:)[^;}])+)/gu)) {
      const value = found.replace(/\s*!\s*important\s*$/i, '').trim();
      if (!value) continue;
      if (entries.has(name) && entries.get(name) !== value) repeated.add('--' + name);
      entries.set(name, value);
    }
  } else {
    for (const value of colorList(input)) { if (isColor(value)) entries.set(`color-${entries.size + 1}`, value); else unread.push(value); }
  }
  if (!entries.size) throw new Error(['No variables or colors were found.', notRead(unread)].filter(Boolean).join(' '));
  // Names are split at hyphens into groups. A name that is also the start of others, such as --card next to
  // --card-foreground, becomes the DEFAULT value of its group.
  const group = () => Object.create(null), isToken = node => node && '$value' in node;
  const root = group(), flatColors = [];
  for (const [name, value] of entries) {
    const path = name.split('-').filter(Boolean);
    if (!path.length) continue;
    const token = { $value: value, $type: tokenType(value) };
    if (token.$type === 'color') flatColors.push([name.replace(/^-+/, ''), value]);
    let node = root;
    for (const part of path.slice(0, -1)) {
      if (isToken(node[part])) node[part] = Object.assign(group(), { DEFAULT: node[part] });
      node = node[part] ??= group();
    }
    let key = path.at(-1);
    if (node[key] && !isToken(node[key])) { node = node[key]; key = 'DEFAULT'; }
    // --a--b and --a-b lead to the same place.
    let free = key;
    for (let count = 2; node[free]; count++) free = `${key}-${count}`;
    node[free] = token;
  }
  const tokensJson = JSON.stringify(root, null, 2) + '\n';
  const tailwind = `export default {\n  theme: {\n    extend: {\n      colors: {\n${flatColors.map(([name, value]) => `        ${JSON.stringify(name)}: ${JSON.stringify(value)},`).join('\n')}\n      },\n    },\n  },\n};\n`;
  const note = [notRead(unread), repeated.size && `Defined more than once with different values, the last one was used: ${[...repeated].join(', ')}.`].filter(Boolean).join(' ');
  return { ...note && { note }, text: tokensJson, stats: { Tokens: entries.size, Colors: flatColors.length }, files: [download('tokens.json', tokensJson, 'application/json'), download('tailwind-theme.js', tailwind, 'text/javascript')] };
});
for (const [id, description, widget] of [
  ['box-model-visualizer', 'See margin, border, padding, and content interact live.', 'box-model'],
  ['flexbox-playground', 'Arrange flex items visually and copy the CSS.', 'flex-playground'],
  ['grid-playground', 'Set columns, gap and row height of a CSS grid with sliders and copy the CSS.', 'grid-playground'],
  ['easing-editor', 'Drag cubic-bezier handles and copy the timing function.', 'easing-editor'],
]) tools[id] = tool(description, [], null, { widget });
