import { text, field, number, files, choice, color, tool, download, asHex, clamp, precision, toBase64 } from './schema.js';
import { cleanSVG, canvasOf, imageBlob, imageResult } from './images.js';

export const tools = {};
const num = (key, label, value, min = 0, max = 10000) => number(key, label, value, { min, max, step: 'any' });
const palette = [color('first', 'First color', '#d3f578'), color('second', 'Second color', '#6268d4'), color('third', 'Third color', '#ff8c85')];
const cssSize = [num('width', 'Width (px)', 900, 1, 4000), num('height', 'Height (px)', 550, 1, 4000)];
const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
function parseColor(value) {
  if (!CSS.supports('color', value) || /^(?:currentColor|inherit|transparent)$/i.test(value) && value.toLowerCase() !== 'transparent') throw new Error('Enter a valid CSS color.');
  const canvas = canvasOf(1, 1);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = value;
  ctx.fillRect(0, 0, 1, 1);
  return [...ctx.getImageData(0, 0, 1, 1).data];
}
const hex = values => '#' + asHex(values.map(value => Math.round(clamp(value, 0, 255))));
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
tools['color-tools'] = tool('Convert CSS colors between HEX, RGB, HSL, HSV and OKLCH.', [field('value', 'CSS color', '#d3f578'), color('picker', 'Picker', '#d3f578'), choice('source', 'Use color from', ['CSS color field', 'Picker'])], ({ value, picker, source }) => {
  const rgba = parseColor(source === 'Picker' ? picker : value);
  const [r, g, b, alpha] = rgba, [h, s, l] = rgbToHSL(rgba), [L, C, H] = oklch(rgba);
  const max = Math.max(r, g, b) / 255, min = Math.min(r, g, b) / 255;
  const label = hex(alpha === 255 ? rgba.slice(0, 3) : rgba);
  return { swatches: [label], stats: { HEX: label, RGB: `rgb(${r} ${g} ${b} / ${precision(alpha / 255)})`, HSL: `hsl(${h.toFixed(1)} ${(s * 100).toFixed(1)}% ${(l * 100).toFixed(1)}%)`, HSV: `${h.toFixed(1)}° ${(max ? (max - min) / max * 100 : 0).toFixed(1)}% ${(max * 100).toFixed(1)}%`, OKLCH: `oklch(${(L * 100).toFixed(2)}% ${C.toFixed(4)} ${H.toFixed(1)})` } };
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
function preview(css, markup = '<div class="sample">LocalKit</div>') {
  return '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:"><style>body{margin:0;padding:24px;display:grid;place-items:center;min-height:200px;font:600 25px system-ui;background:#e7eadf}.sample{padding:25px;text-align:center}' + css + '</style>' + markup;
}
tools['contrast-checker'] = tool('Measure WCAG contrast for two solid colors.', [color('foreground', 'Text', '#202624'), color('background', 'Background', '#d3f578')], ({ foreground, background }) => {
  const a = luminance(parseColor(foreground)), b = luminance(parseColor(background));
  const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
  return { stats: { 'Contrast ratio': ratio.toFixed(2) + ':1', 'AA normal text': ratio >= 4.5 ? 'Pass' : 'Fail', 'AA large text': ratio >= 3 ? 'Pass' : 'Fail', 'AAA normal text': ratio >= 7 ? 'Pass' : 'Fail' }, preview: preview(`.sample{background:${background};color:${foreground};}`, '<p class="sample">Readable sample text</p>') };
}, { auto: true, live: true });

for (const [id, shape] of [['gradient-generator', 'Linear'], ['background-generator', 'Radial'], ['mesh-gradient-generator', 'Mesh']]) {
  tools[id] = tool('Generate a CSS gradient and a raster background image.', [...palette, choice('shape', 'Gradient type', ['Linear', 'Radial', 'Conic', 'Mesh'], shape), num('angle', 'Angle (degrees)', 130, -360, 360), ...cssSize], async ({ first, second, third, shape, angle, width, height }) => {
    const canvas = canvasOf(width, height);
    const ctx = canvas.getContext('2d');
    const theta = (angle - 90) * Math.PI / 180;
    const reach = Math.abs(Math.cos(theta)) * width / 2 + Math.abs(Math.sin(theta)) * height / 2;
    const x = Math.cos(theta) * reach, y = Math.sin(theta) * reach;
    const gradient = shape === 'Linear' ? ctx.createLinearGradient(width / 2 - x, height / 2 - y, width / 2 + x, height / 2 + y) :
      shape === 'Conic' ? ctx.createConicGradient(theta, width / 2, height / 2) : ctx.createRadialGradient(width / 2, height / 2, 0, width / 2, height / 2, Math.hypot(width, height) / 2);
    [first, second, third].forEach((color, i) => gradient.addColorStop(i / 2, color));
    ctx.fillStyle = shape === 'Mesh' ? third : gradient;
    ctx.fillRect(0, 0, width, height);
    if (shape === 'Mesh') for (const [cx, cy, value] of [[width * .2, height * .2, first], [width * .8, height * .7, second]]) {
      const spot = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(width, height) * .67);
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

for (const id of ['pattern-generator', 'css-pattern-generator', 'css-noise-generator', 'noise-texture-generator']) {
  const noise = id.includes('noise');
  tools[id] = tool('Make a repeating pattern or noise texture and export its CSS and PNG.', [choice('mode', 'Pattern', ['Dots', 'Stripes', 'Checkerboard', 'Noise'], noise ? 'Noise' : 'Dots'), color('bg', 'Base color', '#313a33'), color('ink', 'Pattern color', '#b7d873'), num('tile', 'Tile size (px)', 24, 2, 300), ...cssSize], async ({ mode, bg, ink, tile, width, height }) => {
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
const families = ['Georgia', 'Times New Roman', 'Arial', 'Trebuchet MS', 'Verdana', 'system-ui', 'monospace', 'serif', 'sans-serif'];
tools['font-pairing'] = tool('Preview headings and body text with local font stacks.', [choice('heading', 'Heading font', families), choice('body', 'Body font', families, 'system-ui'), text('sample', 'Text', 'A local toolkit\nSample body text for testing the proportion and rhythm of the paired fonts.')], ({ heading, body, sample }) => {
  const [title, ...lines] = sample.split('\n');
  return { text: `h1, h2 { font-family: "${heading}", serif; }\nbody { font-family: "${body}", sans-serif; }`, preview: preview(`article{width:100%;text-align:left;font:18px/1.6 ${body},sans-serif;}h1{font:700 34px ${heading},serif;}`, '<article><h1>' + escape(title) + '</h1><p>' + escape(lines.join(' ')) + '</p></article>') };
}, { auto: true, live: true });
tools['font-inspector'] = tool('Inspect local OpenType, TrueType or WOFF font metadata and glyph coverage.', [files('.otf,.ttf,.woff,.woff2,font/*'), text('sample', 'Preview text', 'Sphinx of black quartz, judge my vow.')], async ({ files, sample }) => {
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
for (const id of ['clamp-generator', 'responsive-font-calculator']) tools[id] = tool('Generate a CSS clamp that scales smoothly between two viewport widths.', responsive, ({ minWidth, maxWidth, min, max }) => {
  if (minWidth >= maxWidth || min > max) throw new Error('Enter increasing viewport widths and ordered sizes.');
  const slope = (max - min) / (maxWidth - minWidth);
  const offset = min - slope * minWidth;
  return `font-size: clamp(${min}px, ${offset.toFixed(4)}px + ${(slope * 100).toFixed(4)}vw, ${max}px);`;
}, { auto: true, live: true });

const svgFields = [text('input', 'SVG markup', '', '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">…</svg>'), files('.svg,image/svg+xml', false, 'Open SVG file')];
for (const [id, description] of [
  ['svg-tools', 'Sanitize, inspect and export SVG markup.'],
  ['svg-optimizer', 'Minify SVG markup and remove unnecessary markup.'],
  ['svg-inspector', 'Inspect the SVG view box, dimensions and element types.'],
]) tools[id] = tool(description, svgFields, async ({ input, files }) => {
  const original = files.length ? await files[0].text() : input;
  let markup = await cleanSVG(original);
  if (id === 'svg-optimizer') {
    const { optimize } = await import('svgo/browser');
    markup = optimize(markup, { multipass: true }).data;
  }
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = parsed.documentElement;
  const counts = new Map();
  for (const element of root.querySelectorAll('*')) counts.set(element.localName, (counts.get(element.localName) || 0) + 1);
  return { stats: { Width: root.getAttribute('width') || '—', Height: root.getAttribute('height') || '—', ViewBox: root.getAttribute('viewBox') || '—', 'Output bytes': new Blob([markup]).size }, table: { headers: ['Element', 'Count'], rows: [...counts] }, text: markup, files: [download('graphic.svg', markup, 'image/svg+xml')] };
});
