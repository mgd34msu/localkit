// Design tools. Colour values from Python (colorsys and the published OKLab, WCAG and Display P3 formulas). Pictures are
// compared with the browser's own drawing of the CSS that the tool shows.
import assert from 'node:assert/strict';
import { blankPage } from '../browser.mjs';
import { defaultExport, json, near } from '../compare.mjs';
import { pixelData, pixelOf, samePixels } from '../images.mjs';

async function drawn(css, [width, height], page) {
  const other = await blankPage(page), edge = 20;
  try {
    // Safari puts the shadow of its bar on the first line of a page and cuts the corners of the window off.
    await other.setViewportSize({ width: width + 2 * edge, height: height + 2 * edge });
    await other.setContent(`<!doctype html><style>html{background:#fff}body{position:absolute;left:${edge}px;top:${edge}px;margin:0;width:${width}px;height:${height}px;${css}}</style>`);
    const pixels = pixelData(await other.screenshot()), line = 4 * (width + 2 * edge);
    return Buffer.concat(Array.from({ length: height }, (_, y) => pixels.subarray((y + edge) * line + 4 * edge, (y + edge) * line + 4 * (edge + width))));
  } finally {
    await other.close();
  }
}
const likeCSS = {
  stats: { Dimensions: '900 × 550' },
  check: async ({ text, files }, { page }) => samePixels(pixelData(files[0].bytes), await drawn(text, [900, 550], page), 2.5, 'PNG against its CSS'),
};
const [base, ink] = [[0x31, 0x3a, 0x33], [0xb7, 0xd8, 0x73]];
const repeated = {
  stats: { Dimensions: '900 × 550' },
  text: /^background-image: url\("data:image\/png;base64,[A-Za-z0-9+/=]+"\);\nbackground-repeat: repeat;(\nbackground-size: \d+px \d+px;)?$/,
  check: async ({ text, files }, { page }) => samePixels(pixelData(files[0].bytes), await drawn(text, [900, 550], page), 0, 'PNG against its CSS'),
};
const dots = {
  ...repeated,
  files: {
    'pattern.png'(bytes) {
      const pixels = pixelData(bytes);
      for (const [x, y, colour] of [[0, 0, base], [12, 12, ink], [23, 23, base], [36, 60, ink], [24, 12, base]])
        assert.deepEqual(pixelOf(pixels, 900, x, y).slice(0, 3), colour, `Pixel ${x}, ${y}`);
      // A dot reaches 15 % of the tile of 24 pixels to each side. The strength of its pixels adds up to its area.
      let area = 0;
      for (let y = 24; y < 48; y++) for (let x = 24; x < 48; x++) area += (pixelOf(pixels, 900, x, y)[0] - base[0]) / (ink[0] - base[0]);
      near(area, Math.PI * (0.15 * 24) ** 2, 1.5, 'Area of a dot');
    },
  },
};
const noise = {
  ...repeated,
  files: {
    'pattern.png'(bytes) {
      const pixels = pixelData(bytes);
      const seen = new Set();
      for (let i = 0; i < pixels.length; i += 4) {
        seen.add(pixels.readUInt32BE(i));
        for (const channel of [0, 1, 2]) {
          const [low, high] = [base[channel], ink[channel]];
          assert.ok(pixels[i + channel] >= low - 1 && pixels[i + channel] <= high + 1, 'A colour outside the chosen two');
        }
      }
      assert.ok(seen.size > 50, `Only ${seen.size} different colours`);
    },
  },
};
// The declarations of the shown rule must be the ones in the live preview.
const styled = (...declarations) => ({
  text: `.sample {\n${declarations.map((line) => `  ${line};\n`).join('')}}`,
  check({ preview }) {
    for (const line of declarations) assert.ok(preview.includes(line), `The preview lacks ${line}`);
  },
});
const variables = (rows) => ({
  table: rows,
  text: `:root {\n${rows.map(([name, size]) => `  ${name}: ${size};\n`).join('')}}`,
});
const svg = (elements, size) => ({
  stats: { Width: '20', Height: '10', 'Output bytes': size },
  table: elements,
  check: ({ text, files }) => {
    assert.equal(text, files[0].bytes.toString());
    samePixels(pixelData(files[0].bytes), Buffer.from(Array(200).fill([255, 0, 0, 255]).flat()), 0, 'Graphic');
  },
});
// Rounded down, so that a ratio never looks better than its verdict
const contrasts = [
  ['#101512', '#ffffff', '18.45', 'AAA'],
  ['#101512', '#d3f578', '15.02', 'AAA'],
  ['#7c5cff', '#ffffff', '4.34', /large/],
  ['#101512', '#7c5cff', '4.24', /large/],
  ['#d3f578', '#7c5cff', '3.53', /large/],
  ['#d3f578', '#ffffff', '1.22', /./],
];

export const exact = {
  'gradient-generator': { ...likeCSS, text: 'background: linear-gradient(130deg, #d3f578, #6268d4, #ff8c85);' },
  'background-generator': { ...likeCSS, text: 'background: radial-gradient(ellipse, #d3f578, #6268d4, #ff8c85);' },
  'mesh-gradient-generator': {
    ...likeCSS,
    // Two spots of the first colours on the third one
    text: 'background: radial-gradient(circle at 20% 20%, #d3f578, transparent 66%), radial-gradient(circle at 80% 70%, #6268d4, transparent 66%), #ff8c85;',
  },
  'pattern-generator': dots,
  'css-pattern-generator': dots,
  'css-noise-generator': noise,
  'noise-texture-generator': noise,
  'css-shadow': styled('box-shadow: 8px 9px 20px 0px #576650'),
  'border-radius': { input: { tl: 1, tr: 2, br: 3, bl: 4 }, ...styled('border-radius: 1px 2px 3px 4px') },
  'text-shadow-generator': styled('text-shadow: 8px 9px 20px #606e54'),
  'glassmorphism-generator': styled(
    'background: rgb(255 255 255 / 35%)',
    'backdrop-filter: blur(12px)',
    'border-radius: 16px',
    'border: 1px solid rgb(255 255 255 / 45%)',
  ),
  'neumorphism-generator': styled('background: #e7eadf', 'border-radius: 20px', 'box-shadow: 8px 9px 20px #0003, -8px -9px 20px #fff9'),
  'neo-brutalism-generator': styled('background: #d3f578', 'border: 3px solid #282c26', 'box-shadow: 8px 9px 0 #282c26'),
  'css-button-generator': styled('background: #d3f578', 'color: #202624', 'border: 0', 'border-radius: 12px', 'padding: 18px'),
  'css-blob-generator': styled('background: #aebefa', 'border-radius: 62% 38% 62% 38% / 45% 55% 45% 55%', 'min-width: 180px', 'min-height: 120px'),
  'svg-tools': svg([['rect', '1']], '110'),
  'svg-inspector': svg([['rect', '1']], '110'),
  'svg-optimizer': svg([['path', '1']], '105'),
  'svg-to-png': {
    stats: { Dimensions: '120 × 50' },
    check: ({ files }) => samePixels(pixelData(files[0].bytes), Buffer.from(Array(6000).fill([0xcf, 0xff, 0x80, 255]).flat()), 0, 'Graphic'),
  },
  'color-tools': {
    stats: {
      HEX: '#d3f578',
      RGB: 'rgb(211 245 120 / 1)',
      HSL: 'hsl(76.3 86.2% 71.6%)',
      HSV: '76.3° 51.0% 96.1%',
      OKLCH: 'oklch(92.01% 0.1563 122.1)',
    },
    check: ({ swatches }) => assert.deepEqual(swatches, ['#d3f578']),
  },
  'palette-generator': {
    text: '#f59a78\n#f5d978\n#d3f578\n#94f578\n#78f59a',
    check: ({ swatches }) => assert.deepEqual(swatches, ['#f59a78', '#f5d978', '#d3f578', '#94f578', '#78f59a']),
  },
  'contrast-checker': {
    stats: { 'Contrast ratio': '12.53:1', 'AA normal text': 'Pass', 'AA large text': 'Pass', 'AAA normal text': 'Pass' },
    check: ({ preview }) => assert.match(preview, /\.sample\{background:#d3f578;color:#202624;\}/),
  },
  'oklch-converter': {
    stats: { Hex: '#7c5cff', Alpha: '255' },
    table: [
      ['HEX', '#7c5cff'],
      ['RGB', '124, 92, 255'],
      ['RGBA', /^124, 92, 255, (1|255)$/],
      ['HSL', '252, 100%, 68%'],
      ['OKLCH', '0.599 0.23 286'],
      ['OKLab', '0.599 0.064 -0.221'],
      // CIE Lab with the white point D65
      ['CIE Lab', /^50\.87\d* 52\.9\d* -76\.95\d*$/],
      ['CIE LCH', /^50\.87\d* 93\.38\d* 305$/],
      [/^Display P3/, /^(119, 93, 246|0\.467\d* 0\.36[56]\d* 0\.96[45]\d*)$/],
    ],
    check: ({ swatches }) => assert.deepEqual(swatches, ['#7c5cff']),
  },
  'palette-contrast-matrix': {
    stats: { Colors: '4', Pairs: '12', 'Best on sample': '#101512' },
    check: ({ swatches, table }) => {
      assert.equal(table.length, 12);
      assert.deepEqual(swatches, ['#101512', '#d3f578', '#7c5cff', '#ffffff']);
    },
    rows: contrasts.flatMap(([a, b, ratio, level]) => [[a, b, ratio, level], [b, a, ratio, level]]),
  },
  'type-scale': variables(['16.00px', '20.00px', '25.00px', '31.25px', '39.06px', '48.83px'].map((size, i) => ['--size-' + i, size])),
  'spacing-calculator': variables([4, 8, 12, 16, 20, 24, 28, 32, 36, 40].map((size, i) => [`--space-${i + 1}`, size + 'px'])),
  'font-pairing': {
    // A generic family must stand without quotes, or it names a font called "system-ui".
    text: /^h1, h2 \{ font-family: "?Georgia"?, serif; \}\s*body \{ font-family: system-ui, sans-serif; \}$/,
    check({ preview }) {
      assert.match(preview, /h1\{[^}]*Georgia/);
      assert.match(preview, /<h1[^>]*>A local toolkit<\/h1>[\s\S]*Sample body text/);
    },
  },
  'font-inspector': {
    async check({ stats, tree, preview }, { sample }) {
      // Number of glyphs and units per em from the "maxp" and "head" tables of the file
      const font = await sample('font.ttf');
      const table = (name) => font.readUInt32BE(font.indexOf(name) + 8);
      assert.deepEqual(stats, {
        Name: 'Liberation Sans',
        Glyphs: String(font.readUInt16BE(table('maxp') + 4)),
        'Units per em': String(font.readUInt16BE(table('head') + 18)),
        Bytes: String(font.length),
      });
      assert.match(tree, /fontFamily Object · 1en "Liberation Sans"fontSubfamily Object · 1en "Regular"/);
      assert.ok(preview.includes(font.toString('base64')) && preview.includes('Sphinx of black quartz, judge my vow.'));
    },
  },
  'keyframes-generator': {
    text: /^@keyframes pulse-fade \{\n0% \{ opacity: 0; transform: translateY\(0\); \}\n50% \{ opacity: 1; \}\n100% \{ opacity: 0; transform: translateY\(-8px\); \}\n\}\s+\.animated-pulse-fade \{\s+animation: pulse-fade 2s ease-in-out infinite 0s;\s+\}\s*$/,
  },
  'scrollbar-generator': {
    text(text) {
      const rule = (selector) => text.match(new RegExp(`${selector.replaceAll(/[*:]/g, '\\$&')} \\{([^}]*)\\}`))?.[1].replaceAll(/\s+/g, ' ') ?? '';
      assert.match(rule('*'), /scrollbar-color: #6268d4 #101512;/);
      assert.match(rule('::-webkit-scrollbar'), /width: 10px; height: 10px;/);
      assert.match(rule('::-webkit-scrollbar-track'), /background: #101512;/);
      assert.match(rule('::-webkit-scrollbar-thumb'), /background: #6268d4; border-radius: 6px;/);
      assert.match(rule('::-webkit-scrollbar-thumb:hover'), /./);
    },
  },
  'cursor-generator': {
    stats: { Size: '128x85', Hotspot: '0 0' },
    async text(text, { sample, run }) {
      const [, picture] = text.match(/^\.custom-cursor \{\s*cursor: url\("data:image\/png;base64,([^"]+)"\) 0 0, auto;\s*\}\s*$/);
      samePixels(Buffer.from(picture, 'base64'), run('magick', ['-', '-resize', '128x85!', 'png:-'], await sample('chart.png')), 3);
    },
  },
  'design-tokens-exporter': {
    stats: { Tokens: '4', Colors: '2' },
    text: json({
      color: { primary: { $value: '#7c5cff', $type: 'color' }, bg: { $value: '#101512', $type: 'color' } },
      space: { sm: { $value: '8px', $type: 'dimension' } },
      font: { body: { $value: 'Inter, sans-serif', $type: 'typography' } },
    }),
    async check({ files, text }, { save }) {
      assert.equal(files[0].bytes.toString(), text);
      const theme = await defaultExport(await save('tailwind-theme.mjs', files[1].bytes));
      assert.deepEqual(theme, { theme: { extend: { colors: { 'color-primary': '#7c5cff', 'color-bg': '#101512' } } } });
    },
  },
};
