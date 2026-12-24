// Window and device frames around a picture. frameSize() works out the measures, drawFrame() draws on a canvas
// context. The picture keeps its size and all of its pixels, apart from the rounded corners.
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export const isDevice = kind => kind === 'Phone' || kind === 'Laptop';

// A picture is not cropped to the shape of a screen. The screen grows instead, and the rest of it stays black.
function screenFor(width, height, narrowest, widest) {
  const shape = width / height;
  if (shape < narrowest) return [Math.ceil(height * narrowest), height];
  if (shape > widest) return [width, Math.ceil(width / widest)];
  return [width, height];
}

// The outer size of the frame, the place of the picture in it, and what drawFrame() needs.
export function frameSize(kind, width, height) {
  if (kind === 'Phone') {
    const turned = width > height;
    const [long, short] = screenFor(Math.max(width, height), Math.min(width, height), 16 / 9, 2.4);
    const unit = short / 390, line = value => Math.max(1, Math.round(value * unit));
    const side = line(17), end = line(20);
    const wide = short + side * 2, high = long + end * 2;
    const spare = [turned ? long - width : short - width, turned ? short - height : long - height].map(value => Math.floor(value / 2));
    return { kind, unit, turned, side, end, screen: [short, long], body: [wide, high], width: turned ? high : wide, height: turned ? wide : high, x: (turned ? end : side) + spare[0], y: (turned ? side : end) + spare[1] };
  }
  if (kind === 'Laptop') {
    const screen = screenFor(width, height, 4 / 3, 16 / 9);
    const unit = screen[0] / 1000, line = value => Math.max(1, Math.round(value * unit));
    const side = line(18), top = line(28), chin = line(34), overhang = line(76), base = line(38);
    return { kind, unit, side, top, chin, overhang, base, screen, width: screen[0] + (side + overhang) * 2, height: screen[1] + top + chin + base, x: overhang + side + Math.floor((screen[0] - width) / 2), y: top + Math.floor((screen[1] - height) / 2) };
  }
  // Bars keep their usual size next to normal screenshots, and follow very large and very small ones.
  const unit = width < 240 ? width / 240 : Math.max(1, width / 1280);
  const bar = kind === 'Image' ? 0 : Math.max(1, Math.round((kind === 'Browser' ? 80 : 39) * unit));
  return { kind, unit, bar, width, height: height + bar, x: 0, y: bar };
}

const say = (ctx, text, x, y, width) => {
  let shown = String(text || '').replace(/\s+/g, ' ').trim();
  if (!shown || width <= 0) return;
  if (ctx.measureText(shown).width > width) {
    const letters = [...shown];
    while (letters.length && ctx.measureText(letters.join('') + '…').width > width) letters.length = Math.min(letters.length - 1, Math.floor(letters.length * width / ctx.measureText(letters.join('') + '…').width));
    shown = letters.length ? letters.join('') + '…' : '';
  }
  ctx.fillText(shown, x, y);
};
const shape = (ctx, x, y, width, height, radii) => { ctx.beginPath(); ctx.roundRect(x, y, width, height, [radii].flat().map(radius => Math.max(0, radius))); };
const dot = (ctx, x, y, radius, fill) => { ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2); ctx.fill(); };
const strokes = (ctx, ...lines) => { ctx.beginPath(); for (const line of lines) line.forEach(([x, y], i) => i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)); ctx.stroke(); };
const font = 'system-ui, sans-serif';

function drawBar(ctx, { kind, unit: u, width, bar }, { title, address }) {
  ctx.fillStyle = '#202522';
  ctx.fillRect(0, 0, width, bar);
  ctx.save();
  ctx.scale(u, u);
  const wide = width / u;
  ctx.lineWidth = 1.5;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.textBaseline = 'middle';
  const lights = middle => ['#ff726a', '#f4c04b', '#9bd874'].forEach((color, i) => dot(ctx, 20 + i * 20, middle, 6, color));
  if (kind === 'macOS') {
    lights(19.5);
    ctx.fillStyle = '#e9ecea'; ctx.font = `14px ${font}`; ctx.textAlign = 'center';
    say(ctx, title, wide / 2, 20, wide - 160);
  } else if (kind === 'Windows') {
    ctx.fillStyle = '#e9ecea'; ctx.font = `14px ${font}`; ctx.textAlign = 'left';
    say(ctx, title, 14, 20, wide - 148);
    ctx.strokeStyle = '#e9ecea'; ctx.lineCap = 'butt'; ctx.lineWidth = 1.2;
    const [least, most, close] = [104, 64, 24].map(from => wide - from);
    strokes(ctx, [[least - 5, 20], [least + 5, 20]], [[most - 5, 15], [most + 5, 15], [most + 5, 25], [most - 5, 25], [most - 5, 14.4]], [[close - 5, 15], [close + 5, 25]], [[close + 5, 15], [close - 5, 25]]);
  } else {
    lights(18);
    const tab = Math.min(230, wide - 96);
    ctx.fillStyle = '#3a423e';
    shape(ctx, 80, 7, tab, 40, [9, 9, 0, 0]); ctx.fill();
    ctx.fillRect(0, 36, wide, 44);
    ctx.fillStyle = '#e9ecea'; ctx.font = `13px ${font}`; ctx.textAlign = 'left';
    say(ctx, title, 94, 22, tab - 28);
    ctx.strokeStyle = '#d3d8d5';
    strokes(ctx, [[25, 53], [20, 58], [25, 63]], [[20, 58], [31, 58]]);
    ctx.strokeStyle = '#8a938e';
    strokes(ctx, [[52, 53], [57, 58], [52, 63]], [[46, 58], [57, 58]]);
    ctx.strokeStyle = '#d3d8d5';
    ctx.beginPath(); ctx.arc(80, 58, 5.5, -.4, Math.PI * 1.55); ctx.stroke();
    strokes(ctx, [[81.5, 49.5], [81.5, 53.5], [77.5, 53.5]].map(([x, y]) => [x + 2, y - .5]));
    ctx.fillStyle = '#202522';
    shape(ctx, 100, 44, wide - 114, 28, 14); ctx.fill();
    ctx.strokeStyle = '#a9b2ad'; ctx.fillStyle = '#a9b2ad';
    ctx.beginPath(); ctx.arc(117, 55.5, 3, Math.PI, 0); ctx.stroke();
    shape(ctx, 112.5, 56, 9, 7, 1.5); ctx.fill();
    ctx.fillStyle = '#e9ecea'; ctx.font = `13px ${font}`;
    say(ctx, address, 129, 58.5, wide - 157);
  }
  ctx.restore();
}

function drawPhone(ctx, size, picture, { radius, title }) {
  const { unit: u, turned, side, end, screen: [short, long], body: [wide, high] } = size;
  const corner = Math.min(short / 2, radius || 46 * u);
  const outer = ctx.getTransform();
  if (turned) { ctx.translate(0, wide); ctx.rotate(-Math.PI / 2); }
  // Buttons on the metal rim, then the rim, the glass and the screen.
  const rim = Math.max(1, 4 * u);
  ctx.fillStyle = '#767d84';
  for (const [x, y, length] of [[0, 128, 32], [0, 184, 62], [0, 258, 62], [wide - rim * 2, 200, 98]]) { shape(ctx, x, y * u, rim * 2, length * u, rim / 2); ctx.fill(); }
  const inset = Math.max(.5, 2 * u);
  ctx.fillStyle = '#a7adb3';
  shape(ctx, inset, 0, wide - inset * 2, high, corner + side - inset); ctx.fill();
  ctx.fillStyle = '#121415';
  shape(ctx, inset + rim / 1.6, rim / 1.6, wide - (inset + rim / 1.6) * 2, high - rim * 1.25, corner + side - inset - rim / 1.6); ctx.fill();
  ctx.fillStyle = '#3b4146';
  shape(ctx, wide / 2 - 32 * u, end / 2 - 1 * u, 64 * u, 4 * u, 2 * u); ctx.fill();
  dot(ctx, wide / 2 + 50 * u, end / 2 + 1 * u, 4 * u, '#26343f');
  dot(ctx, wide / 2 + 50 * u, end / 2 + 1 * u, 1.7 * u, '#5d7f99');
  ctx.fillStyle = '#9aa1a7'; ctx.font = `${10 * u}px ${font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  say(ctx, title, wide / 2, high - end / 2 - 1 * u, short - corner * 2);
  shape(ctx, side, end, short, long, corner);
  ctx.fillStyle = '#000'; ctx.fill();
  ctx.clip();
  ctx.setTransform(outer);
  showPicture(ctx, size, picture);
}
function drawLaptop(ctx, size, picture, { radius, title }) {
  const { unit: u, side, top, chin, overhang, base, screen: [wide, high], width } = size;
  const lid = [overhang, 0, wide + side * 2, top + high + chin], deck = top + high + chin;
  const corner = Math.min(wide / 4, radius || 6 * u);
  ctx.fillStyle = '#a7adb3';
  shape(ctx, ...lid, [corner + side, corner + side, 0, 0]); ctx.fill();
  const rim = Math.max(1, 2.5 * u);
  ctx.fillStyle = '#121415';
  shape(ctx, lid[0] + rim, rim, lid[2] - rim * 2, lid[3] - rim, [corner + side - rim, corner + side - rim, 0, 0]); ctx.fill();
  dot(ctx, width / 2, top / 2 + rim / 2, 4 * u, '#26343f');
  dot(ctx, width / 2, top / 2 + rim / 2, 1.7 * u, '#5d7f99');
  ctx.fillStyle = '#9aa1a7'; ctx.font = `${14 * u}px ${font}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  say(ctx, title, width / 2, deck - chin / 2, wide * .8);
  // The lower half from the front: the hinge, the deck with its opening notch, and the darker underside.
  ctx.fillStyle = '#c9ced2';
  shape(ctx, 0, deck, width, base, [4 * u, 4 * u, base * .8, base * .8]); ctx.fill();
  ctx.save();
  ctx.clip();
  ctx.fillStyle = '#8b9298'; ctx.fillRect(0, deck + base * .58, width, base * .42);
  ctx.fillStyle = '#e6e9eb'; ctx.fillRect(0, deck, width, Math.max(1, 2 * u));
  ctx.restore();
  ctx.fillStyle = '#9ba2a8';
  shape(ctx, width / 2 - 80 * u, deck, 160 * u, 12 * u, [0, 0, 10 * u, 10 * u]); ctx.fill();
  shape(ctx, overhang + side, top, wide, high, corner);
  ctx.fillStyle = '#000'; ctx.fill();
  ctx.clip();
  showPicture(ctx, size, picture);
}
function showPicture(ctx, { x, y }, picture) {
  ctx.fillStyle = '#fff'; // Behind pictures with transparent parts, as on a screen.
  ctx.fillRect(x, y, picture.width, picture.height);
  ctx.drawImage(picture, x, y);
}

// Draws the frame with the picture in it at 0, 0. `radius` rounds the window; for a phone or laptop it rounds the
// screen, and 0 means the usual rounding. `title` stands in the title bar, the browser tab or on the device.
export function drawFrame(ctx, size, picture, { radius = 0, title = '', address = '' } = {}) {
  ctx.save();
  if (size.kind === 'Phone') drawPhone(ctx, size, picture, { radius, title });
  else if (size.kind === 'Laptop') drawLaptop(ctx, size, picture, { radius, title });
  else {
    shape(ctx, 0, 0, size.width, size.height, clamp(radius, 0, Math.min(size.width, size.height) / 2));
    ctx.clip();
    if (size.bar) drawBar(ctx, size, { title, address });
    ctx.drawImage(picture, size.x, size.y);
  }
  ctx.restore();
}
