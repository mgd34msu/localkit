// What the numbers in a film stand for, and the FFmpeg filters that keep its colors. A film should state three things: the
// matrix (how red, green and blue became brightness and two differences), the primaries (which red, green and blue) and the
// curve (how bright a number is). Players guess what is missing, and not all of them the same. So every film made here states
// all three. Nothing touches the page, so Node can test it.
const MATRIX = /^(?:bt709|bt470bg|smpte170m|smpte240m|fcc|bt2020nc)$/, HDR = /^(?:smpte2084|arib-std-b67)$/;
const PRIMARIES = /^(?:bt709|bt470m|bt470bg|smpte170m|smpte240m|film|bt2020|smpte428|smpte431|smpte432|jedec-p22)$/;
const CURVE = /^(?:bt709|bt470m|bt470bg|smpte170m|smpte240m|linear|iec61966-2-1|iec61966-2-4|bt1361e|bt2020-10|bt2020-12|smpte2084|smpte428|arib-std-b67)$/;
// By itself, the engine makes everything a little too dark when it goes over to another matrix.
const EXACT = 'bicubic+accurate_rnd+full_chroma_int+full_chroma_inp';
const TONE_MAP = 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,format=yuv444p';
export const BT709 = { matrix: 'bt709', primaries: 'bt709', curve: 'bt709' };
const BT2020 = { matrix: 'bt2020nc', primaries: 'bt2020', curve: 'bt2020-10' };
// Pictures of a screen.
const SRGB = { ...BT709, curve: 'iec61966-2-1' };
// Safari, iPhones and iPads, like all players of Apple, take the primaries and the curve into account. The curve that they use for
// films makes middle tones lighter than those of a picture with the same numbers. Other browsers show both alike, also Chrome on
// a Mac and WebKit on Linux, which has the names of Safari but not its platform.
const isApple = 'GestureEvent' in globalThis && /^(?:Mac|iP)/.test(navigator.platform);
// The height from which the browser takes films that state nothing for BT.709. Firefox and Safari do so at any size.
const isFirefox = 'mozGetMetadata' in (globalThis.HTMLMediaElement?.prototype || {});
export const FULL_COLORS_FROM = isFirefox || isApple ? 0 : 'GestureEvent' in globalThis ? 577 : 720;

const isRgb = ({ pix_fmt: format = '' }) => /^(?:pal8|gbr|rgb|bgr|argb|abgr|0rgb|0bgr)/.test(format);
export const isHdr = track => HDR.test(track.color_transfer);
// The colors of a track of a probe() result. What it does not state is taken from its size, as most players do. VP8 is always
// BT.601, by its description, and Firefox records it without a statement.
export function colorsOf(track) {
  if (isRgb(track)) return SRGB;
  const matrix = MATRIX.test(track.color_space) ? track.color_space : isHdr(track) ? 'bt2020nc' : track.codec_name === 'vp8' || track.height < 720 ? 'smpte170m' : 'bt709';
  // Small films without a statement have the matrix of BT.601, but come from cameras and screens with the primaries of BT.709, and
  // all browsers show them that way. A camera that stores a JPEG picture at a time has the curve of pictures.
  const usual = track.codec_name === 'mjpeg' ? SRGB : matrix === 'bt2020nc' ? BT2020 : BT709;
  return { matrix, primaries: PRIMARIES.test(track.color_primaries) ? track.color_primaries : usual.primaries, curve: CURVE.test(track.color_transfer) ? track.color_transfer : usual.curve };
}
// The colors for a film made from several tracks: their own when they agree, so that every player shows it like them.
export function sharedColors(tracks, { hdr = true } = {}) {
  const [first, ...rest] = tracks.map(colorsOf);
  return first && (hdr || !tracks.some(isHdr)) && rest.every(other => Object.keys(first).every(key => first[key] === other[key])) ? first : BT709;
}
// The encoder for WebM is VP8. Firefox reads all VP8 as BT.601, whatever it states.
export const colorsFor = (format, colors) => /webm/i.test(format) ? { ...colors, matrix: 'smpte170m' } : colors;

// The filter that states colors, for numbers from 16 to 235 or for the whole range.
export const statement = ({ matrix, primaries, curve }, isFull = false) => `setparams=colorspace=${matrix}:color_primaries=${primaries}:color_trc=${curve}:range=${isFull ? 'pc' : 'tv'}`;
// Chromium records VP8 with the whole range. Only the file says so, not the pictures that the engine makes of it.
const isFull = ({ color_range: range, pix_fmt: format }) => range === 'pc' || /^yuvj/.test(format);
const known = /^(?:bt709|bt470m|bt470bg|smpte170m|smpte240m|bt2020)$/, knownCurve = /^(?:bt709|bt470m|bt470bg|smpte170m|smpte240m|iec61966-2-1|bt2020-10|bt2020-12)$/;
const sameCurve = curve => /^(?:bt709|smpte170m|bt2020-1[02])$/.test(curve) ? 'bt709' : curve;
// Other primaries and another curve, where the browser takes them into account.
function shownColors(from, to, { apple = isApple } = {}) {
  if (!apple || (from.primaries === to.primaries && sameCurve(from.curve) === sameCurve(to.curve)) || ![from.primaries, to.primaries].every(name => known.test(name)) || ![from.curve, to.curve].every(name => knownCurve.test(name))) return '';
  return `format=yuv444p,colorspace=ispace=${to.matrix}:iprimaries=${from.primaries}:itrc=${from.curve}:irange=tv:space=${to.matrix}:primaries=${to.primaries}:trc=${to.curve}:range=tv:format=yuv444p`;
}
// Filters that bring a track into the colors of a film, as a list. `size` is "width:height" for a new size.
export function intoColors(track, to, { size = '', apple } = {}) {
  const own = colorsOf(track), toned = isHdr(track) && !HDR.test(to.curve), from = toned ? BT709 : own;
  const plain = isRgb(track) ? 'format=yuv444p' : /^yuvj/.test(track.pix_fmt) ? 'format=' + track.pix_fmt.replace('yuvj', 'yuv') : '';
  const isOther = isRgb(track) || isFull(track) || from.matrix !== to.matrix;
  return [
    !isRgb(track) && statement(own, isFull(track)), toned && TONE_MAP,
    (size || isOther) && `scale=${size && size + ':'}out_color_matrix=${to.matrix}:out_range=tv${isOther ? ':flags=' + EXACT : ''}`, plain,
    shownColors(from, to, { apple }), statement(to),
  ].filter(Boolean);
}
// The same for a tool that makes one film from one, in the same colors.
export const keepColors = (track, format) => intoColors(track, colorsFor(format, colorsOf(track))).join(',');
// What the players of Apple make of a curve: the exponent, or 0 for the curve of pictures.
const exponentOf = curve => ({ 'iec61966-2-1': 0, bt470m: 2.2, bt470bg: 2.8, linear: 1 })[curve] ?? 1.961;
const each = expression => `lutrgb=${['r', 'g', 'b'].map(channel => `${channel}='${expression}'`).join(':')}`;
// Filters that make pictures for PNG, GIF or WebP from a track, with the colors that the browser shows in the film, as a text.
// `change` are the filters for time and size, which stand in between: a scale filter there can already be the one that makes
// red, green and blue. `formats` are the pixel formats that the encoder takes.
export function pictureColors(track, change = '', { formats = 'rgb24|rgba|rgb48be|rgba64be', apple = isApple } = {}) {
  if (isRgb(track)) return change || 'null';
  const own = colorsOf(track), from = isHdr(track) ? BT709 : own, exponent = apple && exponentOf(from.curve);
  const light = `pow(val/maxval,${exponent})`, primaries = shownColors(from, { ...from, primaries: 'bt709' }, { apple });
  return [
    statement(own, isFull(track)), change, isHdr(track) && TONE_MAP,
    // Only the primaries: the curve is the one of the film until the numbers are those of a picture.
    primaries && `scale=out_range=tv,${primaries}`,
    'scale=flags=' + EXACT, `format=${apple ? 'rgb24|rgba' : formats}`, exponent && each(`maxval*if(lte(${light},0.0031308),12.92*${light},1.055*pow(${light},1/2.4)-0.055)`),
    // Without this, PNG files get the curve of the film, and browsers show them lighter than the film.
    'setparams=color_primaries=bt709:color_trc=iec61966-2-1',
  ].filter(Boolean).join(',');
}
// A track that has these colors, for pictures of a film that is still being made.
export const trackIn = ({ matrix, primaries, curve }) => ({ pix_fmt: 'yuv420p', color_space: matrix, color_primaries: primaries, color_transfer: curve });
// Filters for a picture that is laid over a film with these colors, so that the browser shows it there as it is.
export function letteringColors({ matrix, curve }, { apple = isApple } = {}) {
  const exponent = apple && exponentOf(curve);
  return ['format=rgba', exponent && each(`maxval*pow(if(lte(val/maxval,0.04045),val/maxval/12.92,pow((val/maxval+0.055)/1.055,2.4)),1/${exponent})`), `scale=out_color_matrix=${matrix}:out_range=tv:flags=${EXACT}`, 'format=yuva420p'].filter(Boolean).join(',');
}

// ---- Where a browser takes the numbers for others
const SHARES = { bt709: [.2126, .0722], smpte240m: [.212, .087], fcc: [.3, .11], bt2020nc: [.2627, .0593] };
const sharesOf = matrix => SHARES[matrix] || [.299, .114];
// Brightness and the two differences of a color, as numbers in the file from 0 to 1, and the color for such numbers.
const numbersOf = ([r, g, b], { matrix, isFull }) => {
  const [red, blue] = sharesOf(matrix), y = red * r + (1 - red - blue) * g + blue * b, half = 128 / 255;
  const [u, v] = [(b - y) / 2 / (1 - blue), (r - y) / 2 / (1 - red)];
  return isFull ? [y, u + half, v + half] : [(16 + 219 * y) / 255, u * 224 / 255 + half, v * 224 / 255 + half];
};
const colorFor = ([y, u, v], { matrix, isFull }) => {
  const [red, blue] = sharesOf(matrix), half = 128 / 255, wide = isFull ? 1 : 255 / 224;
  const light = isFull ? y : (y * 255 - 16) / 219, r = light + 2 * (1 - red) * (v - half) * wide, b = light + 2 * (1 - blue) * (u - half) * wide;
  return [r, (light - red * r - blue * b) / (1 - red - blue), b];
};
// The values for an SVG <feColorMatrix> that shows a film with its own colors in a browser that reads it otherwise, or ''. Firefox
// takes all VP8 for BT.601, and no WebM or MKV file for one that uses the whole range of numbers.
export function correction(info, track, { firefox = isFirefox, from = FULL_COLORS_FROM } = {}) {
  if (isRgb(track) || isHdr(track)) return '';
  const own = { matrix: colorsOf(track).matrix, isFull: isFull(track) }, stated = MATRIX.test(track.color_space) && track.color_space;
  const read = { matrix: firefox && track.codec_name === 'vp8' ? 'smpte170m' : stated || (track.height < from ? 'smpte170m' : 'bt709'), isFull: own.isFull && !(firefox && /matroska/.test(info.format.format_name)) };
  if (read.isFull === own.isFull && String(sharesOf(read.matrix)) === String(sharesOf(own.matrix))) return '';
  const shown = color => colorFor(numbersOf(color, read), own), nothing = shown([0, 0, 0]);
  const columns = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map(color => shown(color).map((value, i) => value - nothing[i]));
  return [0, 1, 2].map(row => [...columns.map(column => column[row]), 0, nothing[row]]).concat([[0, 0, 0, 1, 0]]).map(row => row.map(value => Number(value.toFixed(5))).join(' ')).join('  ');
}
