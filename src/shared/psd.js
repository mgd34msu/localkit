// Reading and writing Photoshop files, and blending layers the way Photoshop does.
// Works on plain pixels ({ width, height, data } with 8-bit RGBA), so it needs no page and runs in Node.
// Layers are listed from bottom to top and keep their own size: left and top say where they sit in the document.
// Blend modes use the canvas names ('source-over', 'multiply', 'color-dodge'), and the same style of name for
// the modes a canvas does not have ('subtract', 'linear-dodge').

export const psdBlendToCanvas = mode => !mode || mode === 'normal' || mode === 'pass through' ? 'source-over' : mode.replaceAll(' ', '-');
export const canvasBlendToPsd = blend => !blend || blend === 'source-over' ? 'normal' : blend.replaceAll('-', ' ');

const lum = (r, g, b) => .3 * r + .59 * g + .11 * b;
const setLum = (r, g, b, target) => {
  const shift = target - lum(r, g, b);
  r += shift; g += shift; b += shift;
  const l = lum(r, g, b), low = Math.min(r, g, b), high = Math.max(r, g, b);
  if (low < 0) { const k = l / (l - low); r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k; }
  if (high > 255) { const k = (255 - l) / (high - l); r = l + (r - l) * k; g = l + (g - l) * k; b = l + (b - l) * k; }
  return [r, g, b];
};
const sat = (r, g, b) => Math.max(r, g, b) - Math.min(r, g, b);
const setSat = (r, g, b, target) => {
  const low = Math.min(r, g, b), range = Math.max(r, g, b) - low;
  return range ? [(r - low) * target / range, (g - low) * target / range, (b - low) * target / range] : [0, 0, 0];
};
const screen = (b, s) => b + s - b * s / 255;
const hardLight = (b, s) => s <= 127.5 ? 2 * b * s / 255 : screen(b, 2 * s - 255);
const colorDodge = (b, s) => b <= 0 ? 0 : s >= 255 ? 255 : Math.min(255, b * 255 / (255 - s));
const colorBurn = (b, s) => b >= 255 ? 255 : s <= 0 ? 0 : 255 - Math.min(255, (255 - b) * 255 / s);
// b is the color below and s the color of the layer, each 0 to 255.
const CHANNEL_MODES = {
  'source-over': (b, s) => s,
  dissolve: (b, s) => s,
  multiply: (b, s) => b * s / 255,
  screen,
  overlay: (b, s) => hardLight(s, b),
  darken: Math.min,
  lighten: Math.max,
  'color-dodge': colorDodge,
  'color-burn': colorBurn,
  'hard-light': hardLight,
  'soft-light': (b, s) => {
    b /= 255; s /= 255;
    const curve = b <= .25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
    return 255 * (s <= .5 ? b - (1 - 2 * s) * b * (1 - b) : b + (2 * s - 1) * (curve - b));
  },
  difference: (b, s) => Math.abs(b - s),
  exclusion: (b, s) => b + s - 2 * b * s / 255,
  'linear-dodge': (b, s) => Math.min(255, b + s),
  'linear-burn': (b, s) => Math.max(0, b + s - 255),
  'vivid-light': (b, s) => s <= 127.5 ? colorBurn(b, 2 * s) : colorDodge(b, 2 * s - 255),
  'linear-light': (b, s) => Math.min(255, Math.max(0, b + 2 * s - 255)),
  'pin-light': (b, s) => s <= 127.5 ? Math.min(b, 2 * s) : Math.max(b, 2 * s - 255),
  'hard-mix': (b, s) => b + s >= 255 ? 255 : 0,
  subtract: (b, s) => Math.max(0, b - s),
  divide: (b, s) => b <= 0 ? 0 : Math.min(255, b * 255 / s),
};
const COLOR_MODES = {
  hue: (br, bg, bb, sr, sg, sb) => setLum(...setSat(sr, sg, sb, sat(br, bg, bb)), lum(br, bg, bb)),
  saturation: (br, bg, bb, sr, sg, sb) => setLum(...setSat(br, bg, bb, sat(sr, sg, sb)), lum(br, bg, bb)),
  color: (br, bg, bb, sr, sg, sb) => setLum(sr, sg, sb, lum(br, bg, bb)),
  luminosity: (br, bg, bb, sr, sg, sb) => setLum(br, bg, bb, lum(sr, sg, sb)),
  'darker-color': (br, bg, bb, sr, sg, sb) => lum(sr, sg, sb) < lum(br, bg, bb) ? [sr, sg, sb] : [br, bg, bb],
  'lighter-color': (br, bg, bb, sr, sg, sb) => lum(sr, sg, sb) > lum(br, bg, bb) ? [sr, sg, sb] : [br, bg, bb],
};
// Photoshop's modes that a canvas cannot draw by itself.
export const PIXEL_BLENDS = ['dissolve', 'linear-burn', 'darker-color', 'linear-dodge', 'lighter-color', 'vivid-light', 'linear-light', 'pin-light', 'hard-mix', 'subtract', 'divide'];
// A fixed speckle per position, so that Dissolve looks the same in every redraw.
const speckle = (x, y) => {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) | 0;
  n = Math.imul(n ^ n >>> 13, 1274126177);
  return ((n ^ n >>> 16) >>> 0) / 4294967296;
};

export const blankPixels = (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) });

// Draws layer pixels onto target in place. x and y are the position of the layer's top left corner in target.
export function blendPixels(target, layer, { x = 0, y = 0, opacity = 1, blend = 'source-over' } = {}) {
  const channel = CHANNEL_MODES[blend] || (COLOR_MODES[blend] ? null : CHANNEL_MODES['source-over']), whole = COLOR_MODES[blend];
  const plain = channel === CHANNEL_MODES['source-over'], out = target.data, src = layer.data;
  const right = Math.min(layer.width, target.width - x), bottom = Math.min(layer.height, target.height - y);
  for (let row = Math.max(0, -y); row < bottom; row++) for (let col = Math.max(0, -x); col < right; col++) {
    const i = (row * layer.width + col) * 4;
    if (!src[i + 3]) continue;
    let sa = src[i + 3] / 255 * opacity;
    if (blend === 'dissolve') sa = speckle(col + x, row + y) < sa ? 1 : 0;
    if (!sa) continue;
    const o = ((row + y) * target.width + col + x) * 4, ba = out[o + 3] / 255;
    if (plain && sa === 1 || !ba) {
      out[o] = src[i]; out[o + 1] = src[i + 1]; out[o + 2] = src[i + 2]; out[o + 3] = sa * 255;
      continue;
    }
    const alpha = sa + ba - sa * ba, below = (1 - sa) * ba / alpha, above = (1 - ba) * sa / alpha, both = sa * ba / alpha;
    const mixed = whole && whole(out[o], out[o + 1], out[o + 2], src[i], src[i + 1], src[i + 2]);
    for (let c = 0; c < 3; c++) out[o + c] = below * out[o + c] + above * src[i + c] + both * (plain ? src[i + c] : mixed ? mixed[c] : channel(out[o + c], src[i + c]));
    out[o + 3] = alpha * 255;
  }
  return target;
}

// Draws the visible layers over each other, bottom layer first.
export function flattenLayers(layers, width, height) {
  const out = blankPixels(width, height);
  for (const layer of layers) if (layer.visible && layer.opacity > 0) blendPixels(out, layer, { x: layer.left, y: layer.top, opacity: layer.opacity, blend: layer.blend });
  return out;
}

// Cuts away the transparent border. An empty picture becomes one of size 0 × 0.
export function trimPixels({ width, height, data }, left = 0, top = 0) {
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0, i = 3; y < height; y++) for (let x = 0; x < width; x++, i += 4) {
    if (data[i]) { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; maxY = y; }
  }
  if (maxX < 0) return { left: 0, top: 0, width: 0, height: 0, data: new Uint8ClampedArray(0) };
  const out = blankPixels(maxX - minX + 1, maxY - minY + 1);
  for (let y = 0; y < out.height; y++) out.data.set(data.subarray(((y + minY) * width + minX) * 4, ((y + minY) * width + maxX + 1) * 4), y * out.width * 4);
  return { left: left + minX, top: top + minY, ...out };
}

// 16-bit files hold 0 to 65535, 32-bit files hold linear light from 0 to 1.
export function pixelsTo8Bit({ width, height, data }) {
  if (data instanceof Uint8ClampedArray) return { width, height, data };
  const out = new Uint8ClampedArray(data.length);
  if (data instanceof Float32Array) {
    for (let i = 0; i < data.length; i++) {
      const v = data[i];
      out[i] = 255 * (i % 4 === 3 ? v : v <= .0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - .055);
    }
  } else {
    const scale = data instanceof Uint16Array ? 257 : 1;
    for (let i = 0; i < data.length; i++) out[i] = data[i] / scale;
  }
  return { width, height, data: out };
}

const common = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
// Finds the corner of a mask in the document. A flag says that the mask counts from the layer's corner. Not every
// program that sets it means that, so the reading that covers more of the layer counts. unsure: both cover a part of it.
const placeMask = ({ left = 0, top = 0, right = 0, bottom = 0, positionRelativeToLayer }, node, page) => {
  const { left: x = 0, top: y = 0 } = node;
  if (!positionRelativeToLayer || !(x || y)) return { left, top };
  const [best, other] = [{ left: left + x, top: top + y, right: right + x, bottom: bottom + y }, { left, top, right, bottom }]
    .map(box => ({ ...box, onLayer: common(box, node), onPage: common(box, page) })).sort((a, b) => b.onLayer - a.onLayer || b.onPage - a.onPage);
  return { left: best.left, top: best.top, unsure: other.onLayer > 0 };
};
// Masks and other shapes are functions (y, from, to, out). out holds a strength from 0 to 255 for every place in row y of
// the document, starting at x = from, and the shape lowers it to what it lets through there. Calling several in turn
// leaves the lowest value. A shape without values lets everything inside its box through.
const lower = (out, start, end, value) => { for (let i = start; i < end; i++) if (out[i] > value) out[i] = value; };
const shapeOf = ({ left, top, width, height }, { values, step = 1, levels, outside = 0 } = {}) => (y, from, to, out) => {
  const inside = y >= top && y < top + height, start = inside ? Math.min(to, Math.max(from, left)) : to, end = inside ? Math.max(start, Math.min(to, left + width)) : to;
  lower(out, 0, start - from, outside);
  if (inside && values) for (let x = start - from, i = ((y - top) * width + start - left) * step; x < end - from; x++, i += step) {
    const value = levels ? levels[values[i]] : values[i];
    if (value < out[x]) out[x] = value;
  }
  lower(out, end - from, to - from, outside);
};
// With a pixel mask and a vector mask, the first one can already contain the second, so the lower value counts.
const masksOf = (node, page) => [node.mask, node.realMask].filter(mask => mask && !mask.disabled).map(mask => {
  // The file keeps the density of both masks with the first one.
  const pixels = mask.imageData && pixelsTo8Bit(mask.imageData), density = (mask.fromVectorData ? node.mask?.vectorMaskDensity : node.mask?.userMaskDensity) ?? 1;
  const { left, top, unsure } = placeMask(mask, node, page), levels = Float64Array.from({ length: 256 }, (_, value) => 255 - density * (255 - value));
  return Object.assign(shapeOf({ left, top, width: pixels?.width || 0, height: pixels?.height || 0 }, { values: pixels?.data, step: 4, levels, outside: levels[mask.defaultColor ?? 0] }), { unsure });
});
// Applies the strengths of a row to the transparency of one layer. start is the place of the first alpha value in data.
const fadeRow = (data, start, count, strength) => { for (let x = 0, i = start; x < count; x++, i += 4) data[i] *= strength[x] / 255; };
// The same for several layers over each other, with the rules that limitTo() explains. These two are functions of their
// own because they run for every pixel of a layer, and browsers run small functions much faster.
function fadeStack(stack, left, right, strength, opacity, line, finish) {
  let exact = true;
  for (let x = left; x < right; x++) {
    const limit = strength[x - left] / 255 * opacity;
    if (limit === 1) continue;
    if (limit === 0) {
      for (const { data, from, to, start } of stack) if (x >= from && x < to) data[start + x * 4] = 0;
      continue;
    }
    let blends = false, clash = false, opaque = -1;
    for (let n = stack.length - 1; n >= 0 && opaque < 0; n--) {
      const { data, own, normal, from, to, start } = stack[n], alpha = x >= from && x < to ? data[start + x * 4] : 0;
      if (!alpha) continue;
      if (blends) clash = true;
      if (!normal) blends = true;
      else if (alpha === 255 && own === 1) opaque = n;
    }
    if (clash && opaque < 0) exact = false;
    const finished = clash && opaque >= 0 ? finish() : null;
    for (let n = stack.length - 1, before = 1, after = 1; n >= 0; n--) {
      const { data, own, normal, from, to, start } = stack[n], i = start + x * 4;
      if (x < from || x >= to || !data[i]) continue;
      if (finished) {
        if (n === opaque) for (let c = 0; c < 3; c++) data[i - 3 + c] = finished[(line + x) * 4 + c];
        data[i] = n === opaque ? limit / opacity * 255 : 0;
        continue;
      }
      const alpha = data[i] / 255 * own, share = after > 0 ? limit * before / after : 0;
      data[i] *= share / opacity;
      if (!normal) continue;
      before *= 1 - alpha;
      after *= 1 - alpha * share;
    }
  }
  return exact;
}
const hasFeather = node => Boolean(node.mask?.userMaskFeather || node.mask?.vectorMaskFeather);

const rgbOf = color => {
  if (color && 'r' in color) return [color.r, color.g, color.b, 255];
  return color && 'fr' in color ? [color.fr * 255, color.fg * 255, color.fb * 255, 255] : null;
};
const fillColor = node => node.vectorFill?.type === 'color' && !node.vectorMask ? rgbOf(node.vectorFill.color) : null;
// Gradients are not drawn here, but one without transparency covers the whole document.
const coversPage = ({ vectorFill: fill, vectorMask }) => !vectorMask && (fill?.type === 'color' || fill?.type === 'solid' && fill.opacityStops.every(stop => stop.opacity === 1));
// In eight blend modes Fill does not work like Opacity. It moves the layer's color towards the one that leaves the layer
// below as it is, before the two are mixed. Hard Mix gets soft edges in addition, which its blend mode here cannot show.
const FILL_TOWARDS = { 'color-burn': 255, 'linear-burn': 255, 'color-dodge': 0, 'linear-dodge': 0, difference: 0, 'vivid-light': 127.5, 'linear-light': 127.5, 'hard-mix': null };
const filled = (width, height, color) => {
  const picture = blankPixels(width, height);
  for (let i = 0; i < picture.data.length; i += 4) picture.data.set(color, i);
  return picture;
};
// The background of an artboard: 1 is white, 2 black, 3 transparent, and otherwise the color in the file counts.
const boardColor = ({ backgroundType, color }) => backgroundType === 1 ? [255, 255, 255, 255] : backgroundType === 2 ? [0, 0, 0, 255] : backgroundType === 3 ? null : rgbOf(color);
const hasEffects = effects => effects && !effects.disabled && Object.values(effects).flat().some(effect => effect?.enabled);
const limitsBlending = ranges => ranges && [ranges.compositeGrayBlendSource, ranges.compositeGraphBlendDestinationRange, ...ranges.ranges.flatMap(range => [range.sourceRange, range.destRange])]
  .some(([a, b, c, d]) => a || b || c < 255 || d < 255);
const isShown = layer => layer.visible && layer.opacity > 0 && layer.width > 0 && layer.height > 0;

// Turns Photoshop's tree of groups, masks and clipped layers into a flat list that looks the same.
// Layers stay separate where a flat list can show them exactly. Otherwise the group becomes one layer.
function resolveLayers(psd, notes) {
  const { width, height } = psd, page = { left: 0, top: 0, right: width, bottom: height };
  // Notes name only what belongs to the picture, so nothing is written down while reading inside something hidden.
  let hidden = false;
  const within = (off, read) => { const outer = hidden; hidden ||= off; const result = read(); hidden = outer; return result; };
  const note = (kind, name) => { if (!hidden) notes[kind].push(name); };
  // Visits the pixels of a layer that are not transparent and lie inside the document, until visit returns false.
  const eachPixel = (layer, visit) => {
    const right = Math.min(layer.width, width - layer.left), bottom = Math.min(layer.height, height - layer.top), { data } = layer;
    for (let y = Math.max(0, -layer.top); y < bottom; y++) for (let x = Math.max(0, -layer.left); x < right; x++) {
      const alpha = data[(y * layer.width + x) * 4 + 3];
      if (alpha && visit((y + layer.top) * width + x + layer.left, alpha / 255 * layer.opacity) === false) return false;
    }
    return true;
  };
  const overlap = layers => {
    const used = new Uint8Array(width * height);
    return !layers.every(layer => eachPixel(layer, at => used[at] ? false : Boolean(used[at] = 1)));
  };
  // Inside a closed group a layer blends only with the group's own layers. Over opaque ones that makes no difference.
  const blendsInside = layers => {
    const opaque = new Uint8Array(width * height);
    return layers.every(layer => eachPixel(layer, layer.blend === 'source-over' ? (at, alpha) => { if (alpha === 1) opaque[at] = 1; } : at => opaque[at] === 1));
  };
  // Applies Fill in the modes of FILL_TOWARDS. layer.fill is the part of a layer's opacity that comes from Fill and waits
  // for this. Over opaque layers Fill changes the color. Where nothing lies below, it is the same as Opacity. Over partly
  // transparent layers neither is exact, so that gets a note. Without complete, more can lie below than the list shows,
  // and only layers that are over opaque ones everywhere are done.
  const settleFill = (layers, complete) => {
    if (!layers.some(layer => layer.fill)) return;
    const below = new Uint8Array(width * height); // 1 partly transparent, 2 opaque
    for (const layer of layers) {
      const { data, fill } = layer, towards = FILL_TOWARDS[layer.blend], over = value => eachPixel(layer, at => below[at] === value);
      let exact = true;
      if (fill && towards !== null && (complete || over(2))) {
        for (let y = layer.top, i = 0; y < layer.top + layer.height; y++) for (let x = layer.left; x < layer.left + layer.width; x++, i += 4) {
          const under = x >= 0 && y >= 0 && x < width && y < height ? below[y * width + x] : 2;
          if (under === 2) for (let c = i; c < i + 3; c++) data[c] = towards + (data[c] - towards) * fill;
          else {
            if (under && data[i + 3]) exact = false;
            data[i + 3] *= fill;
          }
        }
        layer.opacity /= fill;
        layer.fill = 0;
      } else if (fill && complete) exact = over(0);
      if (!exact && isShown(layer)) note('fill', layer.name);
      if (isShown(layer)) eachPixel(layer, (at, alpha) => { below[at] = alpha === 1 ? 2 : below[at] || 1; });
    }
  };
  // Limits a stack of layers to all the shapes. Each layer's own opacity gets multiplied with opacity afterwards.
  // Where the limit is partial, lower layers also give way to what covers them, because otherwise they would shine
  // through. A blend mode over other layers of the stack would mix with the wrong color there, so an opaque layer below
  // it takes the finished color and the others leave that place alone. Without an opaque layer the color depends on what
  // lies below the stack: then the result is close but not exact, and limitTo returns false.
  const limitTo = (layers, shapes, opacity = 1) => {
    const shown = layers.filter(isShown), joined = shown.length > 1 && opacity > 0;
    if (joined) settleFill(shown);
    const left = Math.max(0, Math.min(...shown.map(layer => layer.left))), right = Math.min(width, Math.max(...shown.map(layer => layer.left + layer.width)));
    const top = Math.max(0, Math.min(...shown.map(layer => layer.top))), bottom = Math.min(height, Math.max(...shown.map(layer => layer.top + layer.height)));
    const strength = new Float64Array(Math.max(0, right - left, ...layers.map(layer => layer.width)));
    const readRow = (y, from, to) => { strength.fill(255, 0, to - from); for (const shape of shapes) shape(y, from, to, strength); };
    let exact = true, finished;
    if (joined) {
      const finish = () => {
        if (!finished) for (const layer of shown) if (layer.fill) note('fill', layer.name);
        return finished ||= flattenLayers(shown, width, height).data;
      };
      const stack = shown.map(layer => ({ data: layer.data, own: layer.opacity, normal: layer.blend === 'source-over', from: 0, to: 0, start: 0 }));
      for (let y = top; y < bottom; y++) {
        readRow(y, left, right);
        shown.forEach((layer, n) => {
          const inside = y >= layer.top && y < layer.top + layer.height;
          Object.assign(stack[n], { from: layer.left, to: inside ? layer.left + layer.width : layer.left, start: ((y - layer.top) * layer.width - layer.left) * 4 + 3 });
        });
        if (!fadeStack(stack, left, right, strength, opacity, y * width, finish)) exact = false;
      }
    }
    if (shapes.length) for (const layer of layers) {
      // Inside the document, a stack of several layers is finished here.
      const { data, width: wide, left: first } = layer, done = joined && shown.includes(layer);
      if (done && first >= 0 && layer.top >= 0 && first + wide <= width && layer.top + layer.height <= height) continue;
      for (let line = 0; line < layer.height; line++) {
        const y = layer.top + line, inPage = done && y >= 0 && y < height;
        readRow(y, first, first + wide);
        if (inPage) strength.fill(255, Math.max(0, -first), Math.max(0, Math.min(wide, width - first)));
        fadeRow(data, line * wide * 4 + 3, wide, strength);
      }
    }
    for (const layer of layers) layer.opacity *= opacity;
    return exact;
  };
  const merge = (layers, name) => {
    const shown = layers.filter(isShown);
    note('merged', name);
    settleFill(shown, true);
    const picture = flattenLayers(shown.map((layer, i) => i ? layer : { ...layer, blend: 'source-over' }), width, height);
    return [{ name, visible: true, opacity: 1, blend: 'source-over', ...trimPixels(picture) }, ...layers.filter(layer => !shown.includes(layer))];
  };

  const noteSettings = (node, name, masks) => {
    if (hasEffects(node.effects)) note('effects', name);
    if (limitsBlending(node.blendingRanges)) note('ranges', name);
    if (node.knockout || node.channelBlendingRestrictions?.length) note('advanced', name);
    if (masks.length && hasFeather(node)) note('feather', name);
    if (masks.some(mask => mask.unsure)) note('placed', name);
    // A file can hold the picture of a vector mask, as a mask of its own.
    if (node.vectorMask && !node.vectorMask.disable && !node.vectorFill && !node.mask?.fromVectorData && !node.realMask) note('paths', name);
  };
  const lookOf = ({ opacity = 1, fillOpacity = 1, blendMode }) => {
    const blend = psdBlendToCanvas(blendMode);
    return { opacity: opacity * fillOpacity, blend, fill: fillOpacity < 1 && blend in FILL_TOWARDS ? fillOpacity : 0 };
  };
  const readLayer = node => {
    const { opacity, blend, fill } = lookOf(node), layer = { name: node.name || 'Layer', left: node.left || 0, top: node.top || 0, visible: !node.hidden, opacity, blend, fill };
    const color = !node.imageData && fillColor(node), masks = masksOf(node, page);
    if (node.imageData) Object.assign(layer, pixelsTo8Bit(node.imageData));
    else if (color) Object.assign(layer, { left: 0, top: 0 }, filled(width, height, color));
    else if (node.adjustment || node.vectorFill) { note('adjustments', layer.name); return []; }
    else if (node.right > node.left && node.bottom > node.top) { notes.unreadable.push(layer.name); return []; }
    else if (node.text?.text?.trim() || node.placedLayer) { note('bare', layer.name); return []; }
    else Object.assign(layer, { left: 0, top: 0 }, blankPixels(0, 0));
    if (layer.width) noteSettings(node, layer.name, masks);
    if (masks.length) limitTo([layer], masks);
    return [layer];
  };
  // An artboard is a group that shows only what lies inside its rectangle, on a background of its own.
  const readBoard = ({ artboard }, name) => {
    const [left, top, right, bottom] = ['left', 'top', 'right', 'bottom'].map(side => Math.round(artboard.rect[side])), color = boardColor(artboard);
    const box = { left: Math.max(0, left), top: Math.max(0, top) }, wide = Math.min(width, right) - box.left, high = Math.min(height, bottom) - box.top;
    return {
      paper: color && wide > 0 && high > 0 ? [{ name: `${name} background`, visible: true, opacity: 1, blend: 'source-over', ...box, ...filled(wide, high, color) }] : [],
      limit: shapeOf({ left, top, width: right - left, height: bottom - top }),
    };
  };
  // A group is read in two steps, because its layers have to be known before those that are clipped to it are read, and
  // those decide how it is put together. openGroup() reads its layers, closeGroup() applies its own settings to them.
  const openGroup = node => {
    const name = node.name || 'Group', masks = masksOf(node, page), board = node.artboard && readBoard(node, name);
    const layers = [...(board?.paper || []), ...readList(node.children)];
    if (layers.some(isShown)) noteSettings(node, name, masks);
    if (node.hidden) for (const layer of layers) layer.visible = false;
    return { node, name, layers, limits: board ? [...masks, board.limit] : masks };
  };
  // whole: visible layers are clipped to the group, so it becomes one picture of its own that carries the group's look.
  const closeGroup = ({ node, name, layers, limits }, whole = false) => {
    const { opacity, blend, fill } = lookOf(node), shown = layers.filter(isShown), passes = !node.blendMode || node.blendMode === 'pass through';
    const closed = whole || !passes, plain = opacity === 1 && blend === 'source-over';
    let together = false;
    if (whole && passes && !blendsInside(shown)) note('alone', name);
    if (closed || !plain) {
      const apart = shown.length < 2 || !whole && !overlap(shown);
      if (closed && shown.length) Object.assign(shown[0], { blend: 'source-over', fill: 0 });
      if (closed && apart) for (const layer of shown) Object.assign(layer, { blend, fill });
      else if (!apart) {
        if (whole || (plain ? !blendsInside(shown) : closed || blendsInside(shown))) layers = merge(layers, name);
        else together = !plain;
        if (blend !== 'source-over') Object.assign(layers[0], { blend, fill });
      }
    }
    if (limits.length || together) { if (!limitTo(layers, limits, opacity)) note('approximate', name); }
    else for (const layer of layers) layer.opacity *= opacity;
    return layers;
  };
  const isOff = node => Boolean(node.hidden) || node.opacity === 0;
  const readNode = node => within(isOff(node), () => node.children ? closeGroup(openGroup(node)) : readLayer(node));
  const leftOut = () => notes.adjustments.length + notes.bare.length + notes.unreadable.length;
  // Clipped layers show only where the layer below them has pixels, and share its opacity, blend mode and visibility.
  const readClipped = (node, clippedNodes) => {
    const before = leftOut(), name = node.name || (node.children ? 'Group' : 'Layer'), look = lookOf(node);
    const group = node.children && within(isOff(node), () => openGroup(node)), opened = group ? group.layers : readNode(node);
    // A fill that is left out can still give its shape, from its masks alone.
    const missing = !isOff(node) && leftOut() > before, covers = missing && !opened.length && coversPage(node), off = !covers && (look.opacity === 0 || !opened.some(isShown));
    const clipped = within(off, () => clippedNodes.flatMap(readNode));
    if (off) for (const layer of clipped) layer.visible = false;
    if (off && missing) for (const item of clippedNodes) if (!isOff(item)) note('clipped', item.name || 'Layer');
    // Clipped layers that are hidden or blend one by one leave what they are clipped to as it is.
    const whole = node.blendClippendElements !== false && clipped.some(isShown);
    const base = group ? within(isOff(node), () => closeGroup(group, whole)) : opened, shown = base.filter(isShown);
    if (!clipped.length) return base;
    if (!whole) {
      // Hidden layers get the shape as well, so that they look right once they are switched on.
      const below = shown.length ? shown.map(layer => ({ ...layer, opacity: layer.opacity / look.opacity })) : base.filter(layer => layer.width).map(layer => ({ ...layer, visible: true, opacity: 1 }));
      const cover = below.length > 1 ? { left: 0, top: 0, ...flattenLayers(below.map(layer => ({ ...layer, blend: 'source-over' })), width, height) } : below[0];
      const shapes = cover ? [shapeOf(cover, { values: cover.data.subarray(3), step: 4 })] : covers ? masksOf(node, page) : [];
      if (!limitTo(clipped, shapes)) note('approximate', cover?.name || name);
      return [...base, ...clipped];
    }
    const [shape] = shown;
    if (!shape && !covers) {
      // The layers of the group hold no pixels inside the document.
      for (const layer of clipped) layer.visible = false;
      return [...base, ...clipped];
    }
    const { opacity, blend, fill } = shape || look, values = shape && new Uint8Array(shape.width * shape.height), own = shape ? [shape] : [];
    for (let i = 0; i < values?.length; i++) values[i] = shape.data[i * 4 + 3];
    const shapes = shape ? [shapeOf(shape, { values })] : masksOf(node, page);
    const limit = layers => { if (!limitTo(layers, shapes)) note('approximate', shape?.name || name); };
    for (let i = 0; i < values?.length; i++) if (values[i]) shape.data[i * 4 + 3] = 255;
    // Fill of a clipped layer can be applied where it lies over the opaque shape, so what lies outside goes first.
    if (shape && clipped.some(layer => layer.fill)) limitTo(clipped, [shapeOf(shape, { values: values.map(value => value ? 255 : 0) })]);
    if (opacity === 1 && blend === 'source-over') {
      limit([...own, ...clipped]);
      return [...base, ...clipped];
    }
    if (shape) Object.assign(shape, { opacity: 1, blend: 'source-over', fill: 0 });
    const parts = [...own, ...clipped], seen = parts.filter(isShown), joined = seen.length > 1 ? merge(parts, shape?.name || name) : parts, top = seen.length > 1 ? joined[0] : seen[0];
    limit(joined);
    Object.assign(top, blend === 'source-over' ? {} : { blend, fill }, { opacity: top.opacity * opacity });
    return [...joined, ...base.filter(layer => layer !== shape)];
  };
  const readList = nodes => {
    const out = [];
    for (let i = 0; i < (nodes?.length || 0); i++) {
      const node = nodes[i], clipped = [];
      while (nodes[i + 1]?.clipping) clipped.push(nodes[++i]);
      out.push(...(clipped.length ? readClipped(node, clipped) : readNode(node)));
    }
    return out;
  };
  const layers = readList(psd.children);
  settleFill(layers, true);
  return layers.map(({ fill, ...layer }) => layer);
}

const isBlack = ({ data }) => {
  for (let i = 0; i < data.length; i += 4) if (data[i] || data[i + 1] || data[i + 2] || data[i + 3] !== data[3]) return false;
  return true;
};
const isSame = (a, b) => a.data.every((value, i) => value === b.data[i]);
// The Image Editor of LocalKit 1.1.0 wrote its layers upside down, cut to their pixels, with a black merged picture
// and without any settings of the document. A file with all these marks gets turned round, unless its first layer
// fills the document and its last one does not: then it already looks like a picture with something on top.
function fromLocalKit110(psd, black) {
  const { children: layers = [], width, height } = psd;
  if (layers.length < 2 || psd.imageResources || psd.bitsPerChannel !== 8 || !black) return '';
  if (!layers.every(layer => layer.linkGroup === 0 && layer.linkGroupEnabled && layer.imageData && !layer.children && !layer.clipping && !layer.mask && !layer.effects
    && !PIXEL_BLENDS.includes(psdBlendToCanvas(layer.blendMode)) && layer.left >= 0 && layer.top >= 0 && layer.right <= width && layer.bottom <= height)) return '';
  if (!layers.every(({ imageData }) => { const cut = trimPixels(imageData); return cut.width === imageData.width && cut.height === imageData.height; })) return '';
  const fills = ({ hidden, opacity, blendMode, imageData: { width: w, height: h, data } }) => !hidden && opacity === 1 && blendMode === 'normal' && w === width && h === height && data.every((value, i) => i % 4 < 3 || value === 255);
  return fills(layers[0]) && !fills(layers.at(-1)) ? 'maybe' : 'yes';
}

// Tells whether the file ends inside its merged picture. ag-psd leaves the rest of the picture empty then.
// Channels after the colors and the transparency hold saved selections, which are not needed.
function mergedIsCut(bytes, { channels, width, height, bitsPerChannel, colorMode }, warnings) {
  const view = new DataView(bytes.buffer || bytes, bytes.byteOffset || 0, bytes.byteLength), large = view.getUint16(4) === 2;
  let at = 26;
  for (const size of [4, 4, large ? 8 : 4]) {
    if (at + size > view.byteLength) return false;
    at += size + view.getUint32(at + size - 4);
  }
  if (at + 2 > view.byteLength) return false;
  const rows = height * Math.min(channels, ({ 3: 3, 4: 4 }[colorMode] || 1) + 1), size = large ? 4 : 2, compression = view.getUint16(at), start = at + 2;
  if (compression === 0) return start + rows * Math.ceil(width * bitsPerChannel / 8) > view.byteLength;
  if (compression > 1) return /unexpected end of data/.test(warnings.at(-1));
  let end = start + channels * height * size;
  if (end > view.byteLength) return true;
  for (let row = 0; row < rows; row++) end += large ? view.getUint32(start + row * size) : view.getUint16(start + row * size);
  return end > view.byteLength;
}

const explain = error => {
  const message = String(error?.message || error), mode = message.match(/Color mode not supported: ([a-z]+)/i)?.[1];
  if (mode) return `This PSD uses the color mode ${mode[0].toUpperCase() + mode.slice(1)}, which cannot be read here. Save it as RGB and try again.`;
  if (/memory limit|allocation failed/i.test(message)) return 'This PSD is too large to open in the browser.';
  return 'Could not read that PSD file. It may be damaged or incomplete.';
};

// Opens a PSD.
//   layers    flat list from bottom to top: { name, left, top, width, height, data, opacity (0 to 1), blend, visible }.
//             Groups, masks, clipping and fill opacity are already applied. When nothing visible can be drawn, a
//             'Background' with the merged picture is added. Empty when the file has no usable picture at all.
//   merged    the picture of the whole document that is stored in the file, or null when the file holds no usable one
//   cut       true when the file ends inside its merged picture
//   entries   every layer and group as the file lists it, for showing the structure
//   notes     what could not be kept, by the names of the layers. psdNotes() turns it into sentences
// Preparing the layers of a large file takes seconds. With need: 'picture', layers is null and the notes about them are
// missing when merged can be shown instead. With need: 'list' they are also left out when merged is known to be missing.
export async function readPsdFile(bytes, { need = 'layers' } = {}) {
  if (String.fromCharCode(...new Uint8Array(bytes.buffer || bytes, bytes.byteOffset || 0, Math.min(4, bytes.byteLength))) !== '8BPS') throw new Error('This is not a Photoshop PSD file.');
  const { readPsd, initializeCanvas } = await import('ag-psd');
  initializeCanvas(() => { throw new Error('No canvas is needed here.'); }, blankPixels);
  const warnings = [], options = { useImageData: true, skipThumbnail: true, debug: true, log: message => warnings.push(message) };
  let psd;
  try { psd = readPsd(bytes, options); }
  catch (error) {
    // Some files end before the merged picture. Their layers are still readable.
    try { psd = readPsd(bytes, { ...options, skipCompositeImageData: true }); }
    catch { throw new Error(explain(error)); }
  }
  let merged = psd.imageData ? pixelsTo8Bit(psd.imageData) : null;
  const { width, height } = psd, cut = Boolean(merged) && mergedIsCut(bytes, psd, warnings), black = Boolean(merged) && isBlack(merged), notes = { reversed: fromLocalKit110(psd, black) };
  for (const kind of ['merged', 'approximate', 'alone', 'fill', 'adjustments', 'bare', 'clipped', 'effects', 'feather', 'placed', 'paths', 'ranges', 'advanced', 'unreadable']) notes[kind] = [];
  if (notes.reversed === 'yes') psd.children.reverse();
  const entries = [];
  const list = (nodes, depth, hidden) => {
    for (const node of nodes || []) {
      const off = hidden || Boolean(node.hidden);
      entries.push({
        depth, name: node.name || (node.children ? 'Group' : 'Layer'), group: Boolean(node.children), left: node.left || 0, top: node.top || 0,
        width: Math.max(0, (node.right || 0) - (node.left || 0)), height: Math.max(0, (node.bottom || 0) - (node.top || 0)),
        opacity: node.opacity ?? 1, blend: node.blendMode || 'normal', hidden: off, clipped: Boolean(node.clipping), masked: Boolean(node.mask || node.realMask), pixels: Boolean(node.imageData),
      });
      if (node.children) list(node.children, depth + 1, off);
    }
  };
  list(psd.children, 0, false);
  // Photoshop has no layers in bitmap and indexed color. Other programs write some, with palette numbers as colors.
  if (entries.length && (psd.colorMode === 0 || psd.colorMode === 2)) { psd.children = []; notes.palette = true; }
  // Programs that store no merged picture mark that, or leave it all black.
  const marked = psd.imageResources?.versionInfo?.hasRealMergedData, missing = !merged || marked === false && (entries.length > 0 || black);
  if (missing) merged = null;
  const drawable = !notes.palette && entries.some(entry => entry.pixels), whole = merged && !cut && !black;
  let layers = null;
  if (need === 'layers' || !whole && !(need === 'list' && drawable && (missing || cut))) {
    try { layers = resolveLayers(psd, notes); }
    catch (error) { throw new Error(explain(error)); }
    const leftOut = notes.adjustments.length + notes.bare.length + notes.unreadable.length > 0, blank = !layers.some(isShown) && (leftOut || !layers.length);
    if (merged && black && entries.length && !(marked && (leftOut || notes.effects.length)) && !isSame(flattenLayers(layers, width, height), merged)) merged = null;
    if (merged && blank) {
      layers.unshift({ name: 'Background', left: 0, top: 0, ...merged, opacity: 1, blend: 'source-over', visible: true });
      notes.incomplete = cut;
    }
    notes.nothing = !merged && blank;
  }
  if (cut && !notes.incomplete) merged = null;
  return { width, height, depth: psd.bitsPerChannel || 8, layers, merged, cut, entries, notes };
}

const quoted = names => {
  const unique = [...new Set(names)], more = unique.length - 3;
  return unique.slice(0, 3).map(name => `"${name}"`).join(', ') + (more > 0 ? ` and ${more} more` : '');
};
// Says in plain sentences what differs from Photoshop. Empty when nothing does.
export function psdNotes({ notes, depth }) {
  return [
    notes.reversed === 'yes' && 'This looks like a file from LocalKit 1.1.0, which exported layers upside down, so their order was reversed.',
    notes.reversed === 'maybe' && 'If LocalKit 1.1.0 exported this file, its layers are upside down.',
    notes.reversed && 'If the order is wrong, use Layer > Reverse layer order in the Image Editor.',
    notes.nothing && 'This PSD holds neither a merged picture nor visible layers that can be drawn here.',
    notes.palette && `Layers in bitmap and indexed color cannot be drawn here${notes.nothing ? '' : ', so the merged picture is used instead'}.`,
    notes.incomplete && 'This file is damaged or incomplete, so parts of the picture are missing.',
    notes.merged?.length && `Merged into single layers to keep the look: ${quoted(notes.merged)}.`,
    notes.fill?.length && `Fill is shown like Opacity on ${quoted(notes.fill)}, so colors can differ there.`,
    notes.approximate?.length && `Colors can differ where layers overlap in ${quoted(notes.approximate)}.`,
    notes.alone?.length && `Colors can differ in ${quoted(notes.alone)}, because a layer is clipped to a group that holds blend modes.`,
    notes.adjustments?.length && `Left out adjustment and fill layers, which cannot be drawn here: ${quoted(notes.adjustments)}.`,
    notes.bare?.length && `Left out text and other layers that the file stores without their picture: ${quoted(notes.bare)}.`,
    notes.clipped?.length && `Not shown, because they are clipped to a layer that cannot be drawn here: ${quoted(notes.clipped)}.`,
    notes.effects?.length && `Shadows, outlines and other layer effects are not shown on ${quoted(notes.effects)}.`,
    notes.feather?.length && `Masks with a feather have hard edges on ${quoted(notes.feather)}.`,
    notes.placed?.length && `The mask may be in the wrong place on ${quoted(notes.placed)}, because programs store its position in different ways.`,
    notes.paths?.length && `Vector masks are not applied to ${quoted(notes.paths)}.`,
    notes.ranges?.length && `"Blend If" settings are not applied to ${quoted(notes.ranges)}.`,
    notes.advanced?.length && `Knockout and channel settings are not applied to ${quoted(notes.advanced)}.`,
    notes.unreadable?.length && `Left out damaged layers: ${quoted(notes.unreadable)}.`,
    depth > 8 && !notes.nothing && `Colors were reduced from ${depth} to 8 bits per channel.`,
  ].filter(Boolean);
}

// Writes a PSD. layers run from bottom to top, in the form readPsdFile() returns them. merged is the picture of the
// whole document, which previews and many programs show instead of the layers.
export async function writePsdFile({ width, height, layers, merged }) {
  const { writePsdUint8Array } = await import('ag-psd');
  return writePsdUint8Array({
    width, height, imageData: merged,
    imageResources: { versionInfo: { hasRealMergedData: true, writerName: 'LocalKit', readerName: 'LocalKit', fileVersion: 1 } },
    children: layers.map(layer => ({
      name: layer.name || 'Layer', left: layer.left, top: layer.top, opacity: Math.min(1, Math.max(0, layer.opacity ?? 1)),
      blendMode: canvasBlendToPsd(layer.blend), hidden: !layer.visible,
      ...(layer.width && layer.height ? { imageData: { width: layer.width, height: layer.height, data: layer.data } } : {}),
    })),
  }, { generateThumbnail: false });
}
