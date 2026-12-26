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
// films makes middle tones lighter than those of a picture with the same numbers. Chromium, also on a Mac, takes both into account
// too, but shows the usual curves like the one of pictures, see seenAs(). Firefox does neither, and nor does WebKit on Linux, which
// has the names of Safari but not its platform.
const isFirefox = 'mozGetMetadata' in (globalThis.HTMLMediaElement?.prototype || {}), isWebKit = 'GestureEvent' in globalThis;
const PLAYER = isWebKit ? /^(?:Mac|iP)/.test(navigator.platform) ? 'apple' : '' : isFirefox ? '' : 'chromium';
// The height from which the browser takes films that state nothing for BT.709. Firefox and Safari do so at any size.
export const FULL_COLORS_FROM = isFirefox || PLAYER === 'apple' ? 0 : isWebKit ? 577 : 720;

const isRgb = ({ pix_fmt: format = '' }) => /^(?:pal8|gbr|rgb|bgr|argb|abgr|0rgb|0bgr)/.test(format);
export const isHdr = track => HDR.test(track.color_transfer);
// The players of Apple convert nothing in a film that states a rare curve without its primaries, or rare primaries without a curve.
const isPlain = ({ color_primaries: primaries, color_transfer: curve }) => CURVE.test(curve) ? !PRIMARIES.test(primaries) && !/^(?:bt709|smpte170m|bt2020-1[02]|smpte2084|arib-std-b67)$/.test(curve) : PRIMARIES.test(primaries) && !/^(?:bt709|smpte170m)$/.test(primaries);
// The colors of a track of a probe() result. What it does not state is taken from its size, as most players do. VP8 is always
// BT.601, by its description, and Firefox records it without a statement.
export function colorsOf(track, { player = PLAYER } = {}) {
  if (isRgb(track)) return SRGB;
  // Chromium looks at the primaries and the curve only when the film states all three.
  const counts = player !== 'chromium' || isHdr(track) || (MATRIX.test(track.color_space) && PRIMARIES.test(track.color_primaries) && CURVE.test(track.color_transfer));
  const matrix = MATRIX.test(track.color_space) ? track.color_space : isHdr(track) ? 'bt2020nc' : track.codec_name === 'vp8' || track.height < 720 ? 'smpte170m' : 'bt709';
  // Small films without a statement have the matrix of BT.601, but come from cameras and screens with the primaries of BT.709, and
  // all browsers show them that way. A camera that stores a JPEG picture at a time has the curve of pictures.
  const usual = track.codec_name === 'mjpeg' ? SRGB : matrix === 'bt2020nc' ? BT2020 : BT709;
  if (player === 'apple' && isPlain(track)) return { ...SRGB, matrix };
  return { matrix, primaries: counts && PRIMARIES.test(track.color_primaries) ? track.color_primaries : usual.primaries, curve: counts && CURVE.test(track.color_transfer) ? track.color_transfer : usual.curve };
}
// The colors for a film made from several tracks: their own when they agree, so that every player shows it like them.
export function sharedColors(tracks, { hdr = true } = {}) {
  const [first, ...rest] = tracks.map(track => colorsOf(track));
  return first && (hdr || !tracks.some(isHdr)) && rest.every(other => Object.keys(first).every(key => first[key] === other[key])) ? first : BT709;
}
// The encoder for WebM is VP8. Firefox reads all VP8 as BT.601, whatever it states.
export const colorsFor = (format, colors) => /webm/i.test(format) ? { ...colors, matrix: 'smpte170m' } : colors;

// The filter that states colors, for numbers from 16 to 235 or for the whole range.
export const statement = ({ matrix, primaries, curve }, isFull = false) => `setparams=colorspace=${matrix}:color_primaries=${primaries}:color_trc=${curve}:range=${isFull ? 'pc' : 'tv'}`;
// Chromium records VP8 with the whole range. Only the file says so, not the pictures that the engine makes of it.
const isFull = ({ color_range: range, pix_fmt: format }) => range === 'pc' || /^yuvj/.test(format);
// The primaries and the curve that a player takes for those of a film. Chromium, measured in version 158, shows the primaries of NTSC
// as those of BT.709, the usual curves as the one of pictures, and nothing converted with the curves of xvYCC and BT.1361.
const seenAs = {
  apple: ({ primaries, curve }) => [primaries, /^(?:linear|iec61966-2-1)$/.test(curve) ? curve : 'bt709'],
  chromium: ({ primaries, curve }) => /^(?:iec61966-2-4|bt1361e)$/.test(curve) ? ['bt709', 'iec61966-2-1']
    : [/^smpte(?:170|240)m$/.test(primaries) ? 'bt709' : primaries, /^(?:bt709|smpte170m|smpte240m|bt2020-1[02])$/.test(curve) ? 'iec61966-2-1' : curve],
};
// Those that the player knows and the filter below as well.
const known = {
  apple: [/^(?:bt709|bt470m|bt470bg|smpte170m|smpte240m|film|bt2020|smpte43[12])$/, /^(?:bt709|linear|iec61966-2-1)$/],
  chromium: [/^(?:bt709|bt470m|bt470bg|film|bt2020|smpte43[12])$/, /^(?:iec61966-2-1|bt470m|bt470bg|linear)$/],
};
// What the players of Apple make of a curve: the exponent, or 0 for the curve of pictures. Measured in WebKit on macOS 15, where four
// curves count as 1.8, whatever they stand for.
const exponentOf = curve => ({ 'iec61966-2-1': 0, bt470m: 1.8, bt470bg: 1.8, 'iec61966-2-4': 1.8, bt1361e: 1.8, linear: 1 })[curve] ?? 1.961;
const each = expression => `lutrgb=${['r', 'g', 'b'].map(channel => `${channel}='${expression}'`).join(':')}`;
// Red, green and blue for a curve with the exponent `from`, as numbers for one with the exponent `to`.
const intoCurve = (from, to) => {
  const light = from ? `pow(val/maxval,${from})` : 'if(lte(val/maxval,0.04045),val/maxval/12.92,pow((val/maxval+0.055)/1.055,2.4))';
  return each(`maxval*${to ? `pow(${light},1/${to})` : `if(lte(${light},0.0031308),12.92*${light},1.055*pow(${light},1/2.4)-0.055)`}`);
};
// Brings numbers with the matrix of `to` into other primaries and another curve, where the browser takes them into account.
function shownColors(from, to, { player = PLAYER, format = 'yuv444p' } = {}) {
  if (!player) return '';
  const given = seenAs[player](from), wanted = seenAs[player](to), curves = [exponentOf(from.curve), exponentOf(to.curve)];
  // The filter knows no curve like those of Apple, which are not straight in the dark. So it changes only the primaries there.
  const isOther = player === 'apple' && curves[0] !== curves[1] && !isHdr({ color_transfer: from.curve }) && !isHdr({ color_transfer: to.curve });
  if (player === 'apple') wanted[1] = given[1];
  const isSame = String(given) === String(wanted) || ![given, wanted].every(names => names.every((name, i) => known[player][i].test(name)));
  return [
    !isSame && `format=${format},colorspace=ispace=${to.matrix}:iprimaries=${given[0]}:itrc=${given[1]}:irange=tv:space=${to.matrix}:primaries=${wanted[0]}:trc=${wanted[1]}:range=tv:format=${format}`,
    isOther && `scale=in_color_matrix=${to.matrix}:in_range=tv:flags=${EXACT},format=gbrp12,${intoCurve(...curves)},scale=out_color_matrix=${to.matrix}:out_range=tv:flags=${EXACT},format=${format}`,
  ].filter(Boolean).join(',');
}
// Runs filters that know nothing of transparency and gives the picture its own back. `name` sets the labels apart in a graph.
const besideAlpha = (filters, name) => `split[${name}a][${name}b];[${name}b]alphaextract[${name}c];[${name}a]${filters}[${name}d];[${name}d][${name}c]alphamerge`;
// Filters that bring a track into the colors of a film, as a list. `size` is "width:height" for a new size.
export function intoColors(track, to, { size = '', player } = {}) {
  const own = colorsOf(track, { player }), toned = isHdr(track) && !HDR.test(to.curve), from = toned ? BT709 : own;
  const plain = isRgb(track) ? 'format=yuv444p' : /^yuvj/.test(track.pix_fmt) ? 'format=' + track.pix_fmt.replace('yuvj', 'yuv') : '';
  const isOther = isRgb(track) || isFull(track) || from.matrix !== to.matrix;
  return [
    !isRgb(track) && statement(own, isFull(track)), toned && TONE_MAP,
    (size || isOther) && `scale=${size && size + ':'}out_color_matrix=${to.matrix}:out_range=tv${isOther ? ':flags=' + EXACT : ''}`, plain,
    shownColors(from, to, { player }), statement(to),
  ].filter(Boolean);
}
// The same for a tool that makes one film from one, in the same colors.
export const keepColors = (track, format) => intoColors(track, colorsFor(format, colorsOf(track))).join(',');
// Filters that make pictures for PNG, GIF or WebP from a track, with the colors that the browser shows in the film, as a text.
// `change` are the filters for time and size, which stand in between: a scale filter there can already be the one that makes
// red, green and blue. `formats` are the pixel formats that the encoder takes.
export function pictureColors(track, change = '', { formats = 'rgb24|rgba|rgb48be|rgba64be', player = PLAYER } = {}) {
  if (isRgb(track)) return change || 'null';
  const own = colorsOf(track, { player }), from = isHdr(track) ? BT709 : own, apple = player === 'apple', exponent = apple && exponentOf(from.curve);
  // For Apple only the primaries: the curve is the one of the film until the numbers are those of a picture. Films with more than 8
  // bits stay finer than 8 bits.
  const shown = shownColors(from, { ...from, primaries: 'bt709', curve: apple ? from.curve : SRGB.curve }, { player, format: /(?:9|1[0-6])[bl]e$/.test(track.pix_fmt) ? 'yuv444p12' : 'yuv444p' });
  const inside = shown && `scale=out_range=tv,${shown}`;
  return [
    statement(own, isFull(track)), change, isHdr(track) && TONE_MAP,
    inside && /^(?:yuva|ya|ayuv|vuya)/.test(track.pix_fmt) ? besideAlpha(inside, 'lk') : inside,
    'scale=flags=' + EXACT, `format=${apple ? 'rgb24|rgba' : formats}`, exponent && intoCurve(exponent, 0),
    // Without this, PNG files get the curve of the film, and browsers show them lighter than the film.
    'setparams=color_primaries=bt709:color_trc=iec61966-2-1',
  ].filter(Boolean).join(',');
}
// A track that has these colors, for pictures of a film that is still being made.
export const trackIn = ({ matrix, primaries, curve }) => ({ pix_fmt: 'yuv420p', color_space: matrix, color_primaries: primaries, color_transfer: curve });
// Filters for a picture that is laid over a film with these colors, so that the browser shows it there as it is. `name` is needed
// where a graph has several, see besideAlpha().
export function letteringColors(colors, { player = PLAYER, name = 'lk' } = {}) {
  const apple = player === 'apple', exponent = apple && exponentOf(colors.curve), numbers = `scale=out_color_matrix=${colors.matrix}:out_range=tv:flags=${EXACT}`;
  const shown = shownColors({ ...colors, primaries: 'bt709', curve: apple ? colors.curve : SRGB.curve }, colors, { player });
  return [
    'format=rgba', exponent && intoCurve(0, exponent),
    shown ? besideAlpha(`${numbers},${shown}`, name) : numbers, 'format=yuva420p',
  ].filter(Boolean).join(',');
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
