// Reads bar codes and 2D codes from pixels, for browsers that have no BarcodeDetector.

const NAMES = { PDF_417: 'pdf417' }; // the other names are the ones of BarcodeDetector in capitals
// What BarcodeDetector reads as well. The library knows more, but finds some of those where there is no code.
const LINEAR = ['EAN_13', 'EAN_8', 'UPC_A', 'CODE_128', 'CODE_39', 'CODE_93', 'CODABAR', 'ITF'];
// A photo is made smaller until its longer side is at most this long. The other sizes are read as well.
const LONGEST = 2400, SHORTEST = 400;
let library;
// In Node 22 all parts are in `default`.
const zxing = () => library ||= import('@zxing/library').then(module => module.OneDReader ? module : module.default, error => { library = null; throw error; });

// UPC-E, as on small cans and packets: 6 digits between a start of 3 bars and spaces and an end of 6. Which of the
// digits have an even number of dark modules tells the first and the last digit. The library cannot read this kind.
const DIGITS = ['3211', '2221', '2122', '1411', '1132', '1231', '1114', '1312', '1213', '3112'];
const EVEN = ['EEEOOO', 'EEOEOO', 'EEOOEO', 'EEOOOE', 'EOEEOO', 'EOOEEO', 'EOOOEE', 'EOEOEO', 'EOEOOE', 'EOOEOE'];
const digitOf = widths => {
  const module = widths.reduce((sum, width) => sum + width, 0) / 7;
  const off = pattern => widths.reduce((sum, width, i) => sum + Math.abs(width / module - pattern[i]), 0);
  const choices = DIGITS.flatMap((pattern, digit) => [{ digit, parity: 'O', off: off(pattern) }, { digit, parity: 'E', off: off([...pattern].reverse()) }]);
  const best = choices.reduce((a, b) => b.off < a.off ? b : a);
  return best.off < 1.6 ? best : null;
};
// The UPC-A number that a UPC-E number is short for, without its last digit.
const longNumber = ([system, a, b, c, d, e, last]) => system + (last < 3 ? a + b + last + '0000' + c + d + e : last === '3' ? a + b + c + '00000' + d + e : last === '4' ? a + b + c + d + '00000' + e : a + b + c + d + e + '0000' + last);
const checkDigit = number => String((10 - [...number].reduce((sum, digit, i) => sum + digit * (i % 2 ? 1 : 3), 0) % 10) % 10);
// `widths` are the widths of the spaces and bars of a line, in turns, beginning with a space.
export function readUpcE(widths) {
  for (let at = 1; at + 33 < widths.length; at += 2) {
    const code = widths.slice(at, at + 33), module = code.reduce((sum, width) => sum + width, 0) / 51;
    if (widths[at - 1] < 4 * module || widths[at + 33] < 4 * module) continue;
    if (![...code.slice(0, 3), ...code.slice(27)].every(width => Math.abs(width / module - 1) < 0.7)) continue;
    const digits = [3, 7, 11, 15, 19, 23].map(from => digitOf(code.slice(from, from + 4)));
    if (digits.includes(null)) continue;
    const parity = digits.map(digit => digit.parity).join(''), middle = digits.map(digit => digit.digit).join('');
    const opposite = parity.replace(/./g, letter => letter === 'E' ? 'O' : 'E');
    const system = EVEN.includes(parity) ? '0' : EVEN.includes(opposite) ? '1' : null;
    if (system === null) continue;
    const last = String(EVEN.indexOf(system === '0' ? parity : opposite));
    if (checkDigit(longNumber(system + middle)) === last) return system + middle + last;
  }
  return null;
}

function brightness({ data, width, height }) {
  const gray = new Uint8ClampedArray(width * height);
  for (let i = 0, from = 0; i < gray.length; i++, from += 4) {
    // Transparent parts count as white paper.
    const alpha = data[from + 3] / 255;
    gray[i] = (data[from] * 0.299 + data[from + 1] * 0.587 + data[from + 2] * 0.114) * alpha + 255 * (1 - alpha);
  }
  return { gray, width, height };
}
function smaller({ gray, width, height }, by) {
  if (by === 1) return { gray, width, height };
  const w = Math.floor(width / by), h = Math.floor(height / by), result = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sum = 0;
    for (let down = 0; down < by; down++) for (let right = 0; right < by; right++) sum += gray[(y * by + down) * width + x * by + right];
    result[y * w + x] = sum / (by * by);
  }
  return { gray: result, width: w, height: h };
}
function sideways({ gray, width, height }) {
  const result = new Uint8ClampedArray(gray.length);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) result[(width - 1 - x) * height + y] = gray[y * width + x];
  return { gray: result, width: height, height: width };
}
const negative = ({ gray, ...size }) => ({ ...size, gray: gray.map(value => 255 - value) });

async function makeReader() {
  const { AztecCodeReader, BarcodeFormat, BinaryBitmap, DataMatrixReader, DecodeHintType, HybridBinarizer, MultiFormatOneDReader, NotFoundException, OneDReader, PDF417Reader, QRCodeReader, Result, RGBLuminanceSource } = await zxing();
  class UpcEReader extends OneDReader {
    decodeRow(number, row) {
      const widths = [];
      for (let at = 0, bar = false; at < row.getSize(); bar = !bar) {
        const next = bar ? row.getNextUnset(at) : row.getNextSet(at);
        widths.push(next - at);
        at = next;
      }
      const text = readUpcE(widths);
      if (!text) throw new NotFoundException();
      return new Result(text, null, 0, null, BarcodeFormat.UPC_E);
    }
  }
  const hints = new Map([[DecodeHintType.POSSIBLE_FORMATS, LINEAR.map(name => BarcodeFormat[name])]]);
  const patient = new Map([...hints, [DecodeHintType.TRY_HARDER, true]]);
  // The reader for photos misses about 2 of 100 clean QR codes straight from a file. This way of reading takes those.
  const straight = new Map([[DecodeHintType.PURE_BARCODE, true]]);
  // One by one, because the MultiFormatReader of the library writes a warning for every picture without a code.
  const readers = [new QRCodeReader(), new DataMatrixReader(), new AztecCodeReader(), new PDF417Reader(), new MultiFormatOneDReader(hints), new UpcEReader()];
  // One code of each kind, because a package can have a bar code beside a QR code.
  return ({ gray, width, height }, thorough = false) => {
    const picture = new BinaryBitmap(new HybridBinarizer(new RGBLuminanceSource(gray, width, height)));
    // `picture` has one limit between dark and light for each line, this one a limit for each part.
    const parts = { getWidth: () => width, getHeight: () => height, getBlackRow: (y, row) => picture.getBlackMatrix().getRow(y, row), isRotateSupported: () => false };
    return readers.flatMap(reader => {
      const usual = thorough ? patient : hints, isQR = reader instanceof QRCodeReader;
      for (const [from, how] of [[picture, usual], ...thorough && reader instanceof OneDReader ? [[parts, usual]] : [], ...isQR ? [[picture, straight]] : []]) {
        try {
          const code = reader.decode(from, how), name = BarcodeFormat[code.getBarcodeFormat()];
          if (code.getText()) return [{ rawValue: code.getText(), format: NAMES[name] || name.toLowerCase() }];
        } catch { /* no code of this kind */ }
      }
      return [];
    });
  };
}

// Returns the codes found as [{ rawValue, format }], in the words of BarcodeDetector. `picture` is an object like
// ImageData, with 8-bit RGBA. `thorough` is for a still picture: it also looks for small, turned and white-on-black
// codes, which takes some seconds for a photo without a code.
export async function readCodes(picture, { thorough = false } = {}) {
  const read = await makeReader(), full = brightness(picture);
  if (!thorough) return read(full);
  const side = Math.max(full.width, full.height), first = Math.ceil(side / LONGEST);
  const sizes = [first, first * 2, first * 3].filter(by => by === first || side / by >= SHORTEST).map(by => smaller(full, by));
  const all = (pictures, change) => pictures.map(picture => change(picture));
  const large = first > 1 ? [full] : [], quick = [...large, ...sizes], turnedDark = picture => negative(sideways(picture));
  const rounds = [
    [false, () => [...quick, ...all(quick, sideways)]], [false, () => [...all(sizes, negative), ...all(sizes, turnedDark)]],
    [true, () => [...sizes, ...all(sizes, sideways), ...large]], [true, () => [...all(sizes, negative), ...all(sizes, turnedDark)]],
  ];
  for (const [slowly, pictures] of rounds) {
    for (const picture of pictures()) { const codes = read(picture, slowly); if (codes.length) return codes; }
  }
  return [];
}
