// Color lookup tables in .cube files: reading them and applying them to RGBA bytes. No page access.
// A file holds a table with one curve per channel (LUT_1D), a color cube (LUT_3D), or the curves followed by the cube.

const rangeWords = { DOMAIN_MIN: 'min', DOMAIN_MAX: 'max' };
const known = /^(TITLE|LUT_[13]D_SIZE|LUT_[13]D_INPUT_RANGE|DOMAIN_MIN|DOMAIN_MAX)\b/i;

// Returns { curves, cube, ignored }. Each table is null or { size, min, max, rows } with three numbers per row;
// min and max are the input values, per channel, that belong to its first and last entry.
export function parseCube(text) {
  const sizes = {}, ranges = {}, domain = { min: [0, 0, 0], max: [1, 1, 1] }, rows = [], ignored = [];
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r\n?|\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const [word, ...rest] = line.split(/\s+/);
    if (!/^[a-z_]/i.test(word) || /^(nan|inf)/i.test(word)) {
      const row = [word, ...rest].map(Number);
      if (row.length === 3 && row.every(Number.isFinite)) rows.push(row[0], row[1], row[2]);
      continue;
    }
    const name = word.toUpperCase();
    if (!known.test(name)) { ignored.push(name); continue; }
    if (name === 'TITLE') continue;
    const numbers = rest.map(Number);
    const wrong = () => { throw new Error(`The LUT file has an unusable ${name} line.`); };
    if (name.endsWith('_SIZE')) {
      if (!Number.isInteger(numbers[0]) || numbers[0] < 2 || numbers[0] > (name.includes('1D') ? 65536 : 256)) wrong();
      sizes[name.slice(4, 6)] = numbers[0];
    } else if (name.endsWith('_RANGE')) {
      if (numbers.length < 2 || !numbers.slice(0, 2).every(Number.isFinite)) wrong();
      ranges[name.slice(4, 6)] = { min: Array(3).fill(numbers[0]), max: Array(3).fill(numbers[1]) };
    } else {
      if (numbers.length < 3 || !numbers.slice(0, 3).every(Number.isFinite)) wrong();
      domain[rangeWords[name]] = numbers.slice(0, 3);
    }
  }
  if (!sizes['1D'] && !sizes['3D']) throw new Error('This is not a .cube LUT file: it does not state the size of its table.');
  const wanted = (sizes['1D'] || 0) + (sizes['3D'] || 0) ** 3;
  if (rows.length / 3 < wanted) throw new Error(`The LUT file is incomplete. It has ${rows.length / 3} of ${wanted} colors.`);
  let from = 0;
  const table = kind => {
    const size = sizes[kind];
    if (!size) return null;
    const { min, max } = ranges[kind] || domain;
    if (max.some((value, c) => value <= min[c])) throw new Error('The LUT file has an input range whose end is not above its start.');
    const count = (kind === '3D' ? size ** 3 : size) * 3;
    const part = Float32Array.from(rows.slice(from, from + count));
    from += count;
    return { size, min, max, rows: part };
  };
  return { curves: table('1D'), cube: table('3D'), ignored };
}

// Applies the tables to RGBA bytes in place. Values between two entries are interpolated in a straight line.
export function applyCube(data, { curves, cube }) {
  // A channel has only 256 input values, so everything that depends on one channel is worked out once.
  const place = ({ size, min, max }, c, value) => {
    const at = Math.min(1, Math.max(0, (value - min[c]) / (max[c] - min[c]))) * (size - 1);
    const low = Math.min(size - 2, Math.floor(at));
    return [low, at - low];
  };
  const low = [], part = [], plain = [];
  for (let c = 0; c < 3; c++) {
    low[c] = new Int32Array(256); part[c] = new Float32Array(256); plain[c] = new Uint8ClampedArray(256);
    for (let i = 0; i < 256; i++) {
      let value = i / 255;
      if (curves) {
        const [at, share] = place(curves, c, value);
        value = curves.rows[at * 3 + c] * (1 - share) + curves.rows[at * 3 + 3 + c] * share;
      }
      plain[c][i] = value * 255;
      if (cube) [low[c][i], part[c][i]] = place(cube, c, value);
    }
  }
  if (!cube) {
    for (let i = 0; i < data.length; i += 4) { data[i] = plain[0][data[i]]; data[i + 1] = plain[1][data[i + 1]]; data[i + 2] = plain[2][data[i + 2]]; }
    return data;
  }
  const { size, rows } = cube, green = size * 3, blue = size * size * 3;
  const [lowR, lowG, lowB] = low, [partR, partG, partB] = part;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i], g = data[i + 1], b = data[i + 2];
    const fr = partR[r], fg = partG[g], fb = partB[b];
    const at = lowR[r] * 3 + lowG[g] * green + lowB[b] * blue;
    for (let o = at; o < at + 3; o++) {
      const p = o + blue, gr = o + green, pg = p + green;
      const a = rows[o] + (rows[o + 3] - rows[o]) * fr, c = rows[gr] + (rows[gr + 3] - rows[gr]) * fr;
      const d = rows[p] + (rows[p + 3] - rows[p]) * fr, e = rows[pg] + (rows[pg + 3] - rows[pg]) * fr;
      const near = a + (c - a) * fg, far = d + (e - d) * fg;
      data[i + o - at] = (near + (far - near) * fb) * 255;
    }
  }
  return data;
}
