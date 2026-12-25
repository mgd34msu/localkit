// Disc images and medical pictures for the unit tests and browser checks named file-tools.
//
// The disc images are gzipped and in base64. bsdtar.iso was written by bsdtar and the others by hand
// after ECMA-119 and the Joliet and Rock Ridge documents. bsdtar lists joliet.iso and rock.iso with the
// same paths as the tests expect.
import { crc32, deflateRawSync, gunzipSync } from 'node:zlib';

const packed = {
  'plain.iso': 'H4sIAAAAAAAC/+3ZPUvDQBwH4ItEiEUn3+pWHDo4lNbVSUwGQVuxGfwAVhBEBTv71dV4VVFq42a1z0PC5eWXC1wI/wsJAQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABIjvJut5eEVo2yGJazzr/1t/OpmXHfl6VaQ5aFRjzUWP84/bq5Gzbi3kbIqiYLj9U1ISy9Xw9/7IUzBMB8eJrUfwAAAAAA4P+o/8dem0jaYTMmNqcn0nxwNAztmn7Sk8HgLOyF7ZjaTmObPr7/569SK+fFYX5adA563yaTSbIcnHXKi/Kg5ykDwNf6P7t2/6z+b8XE1vTE8nG/X5wbawCYn/o/u3Yn9TOEpBOaMdFcje3q52/2tX4xLIs8fozvG3MA+G3ju/uGUQCAxXI7ehiPLltX1zcj8wAAWBDPwfTl3ADIAAA=',
  'joliet.iso': 'H4sIAAAAAAAC/+3azUsbQRgH4DeCGAJCofGjJ0PBHkqJSREv3lITEApBs4fexEI/BFGwAT35f/i/CjrpVosgOzlY1Po8ZDKzu+/Mwi7LLySJAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABqn7Y6nW4tWhlFf1RUHb9Z782druK86TVpUa9Ho9zVeP338O/h22iWW82oT7p6nE/mRMzczodn9sC5BMDTMDNl/kcR/Ril94yb/F9d6z9A/i+WW4vyH/kP8JCu/uQ/AAAA8P/K/8aerai9i4WyYuH+itnBsBiO2rFcVi3Plf3c+e03+JOq+d7e7nCvt9suvhSbXXcGAP5l/ldn9zT5/yGT7I1iuz8Q6wDwhPI/9x+7bEVtI5bKiqX7K5oxiOMYp/YrWvExOqmtx+fMp4b30YvLOEmzWvE19QfxLb6n8WHsx1H8iHZa8Sy1zeim9arXerVzcbpyZwYAvOz8r87uafK/l0nfVsrcMr3bsZXSe5zGB9IYAB7N9tHP/cNxw4UAgBfkGh78IekAyAAA',
  'rock.iso': 'H4sIAAAAAAAC/+3cTW/TSBjA8WdK2aYRL1rgwEuBKdqVuJAlR8QpaQwq5I3EqjhUap3YBS+pjRIXwQXBZ9j7Skh8Bo58GG4cEB+hjDOkqEBrIwVU1P9PccYeT54ZTVQ/mVSOCAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAUEu169fLSnQG1+m6+52fxLuyq9inX/NINykUpGiriqe/nD5tg5y1R2elkBYFeZ6+RmRm5/XAb/YHxxQAOBhmcuZ/ccWRrnnOMMn/f//jTCH/X7RHF8n/IP8DwDRtf87/AAAAAAAAAAAAAAAAAAAAAADg4FrPvMe+255Tbz+K0zmliqai01lur5Vv3ChX2vf/Uh8qadvKh883EHx7H8GtrPgqT5h1uWx3Ln8V5YWNMl9dvl2qLjdvlpuNP5VUwwd6IxwEpV4YpeFfv0zbvny95yjXZdHuLE7uRXy+c3fhNOL/+03N7vh/1JyV0s2yNBvzSqKtwSCN+mY8psU3e0VtN89Mgqgjtjwirpyzu+e+P9+ztdZS1/ZTi/ujXO/h44zRz9WXm3dL6dycVDIIo0c6iXWYpLG3X6WNXm3vFbtbP6Nk1gx8azRUM15PZvq+/C+X7NlLR215dHd/xXqrebvk3nfHM7ailKefBMNnehBH9n3RkbcZ6OShl2g/DkY6ihNTn+gwMgOLo8AcBANf94K+tzUKzFD1g7RZHGkv8tNiyVlQC7bDhau2vHrPlvdW5bzdO//9GS50OmuN1opTM2M7rmQ4XNuMnwR+rpkGgF/nVka+UJLnwjWdLL+Rcd2fqzlOe5xnTigZX/H9IHi8VD+mLthGF/L0sprRy3y94trkMr5+972N96XkaZIrzwMA8Lvk//1XM78y/6/KJI/vtXY1+V92Z/+OM6tYWgEA8KP5f/+cmy//d7I+ReTK0W2zkp98G9HLWKUfq7Zct9XY+Rb4pJJqnCTxJmt1AACmptm4pmQrSsJB+u/SKAj8kfb0KOjHka+9YeDpdy/+0xthRP4FAODAy/6N/cwWqp2xVi/JSB5KLENJJJDIbL5o6ckz83zH1A8kNHWJlMz21GwAAODnGsb9R0WmAQCAQ6UCAAAOHT4BAQBw+FR3MBcAABwWnwD9kmINABABAA==',
  'bsdtar.iso': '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',
  'udf.iso': 'H4sIAAAAAAAC/+3XwQ0AEBREwa8jogISVwf0X4s2JGZKeJfNRgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA0UfLJekAAD+Ze+Vq/wHgK8f/BwAAAAAAAAAAAACA112xMpIFAMAAAA==',
  'blocks.iso': 'H4sIAAAAAAAC/+3bsWrCUBQA0JuAIFn7A+IsErt2smrpIC00b+hoQcSh3+BXu7eNsUqHmqlQyTkk3CT3vgQehMsbXgQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAkM3mZTnJYtAiLap0Kf/9vu2PcOG7X0d9Rp5H0Twqbs7pw+UwVs3dKvp16MeuHhORn8bDlf1wpgD4Hz6O/R8A6JD7xVT/B4COeapeylv9HwA6JVn/AwAAAAAAAMC1a99j31qRjWLdVKx7TeztTnvz64ricbp8GKfXdDeJUewPqWz/S+3yuUrHWgDgb2zf3jeFaQCATvkE3eU2gwDQAAA=',
};
export const isoFile = name => gunzipSync(Buffer.from(packed[name], 'base64'));

const le = (value, bytes) => { const out = Buffer.alloc(bytes); if (bytes === 2) out.writeUInt16LE(value & 0xffff); else out.writeUInt32LE(value >>> 0); return out; };
const be = (value, bytes) => le(value, bytes).reverse();
// A ZIP archive after APPNOTE.TXT with files that are stored as they are, dated 6 May 2020, 12:00. `files` is a list of
// [name, content]. A name may be a Buffer, which gives it no encoding. `method` is the number of the compression that the
// archive names, and `wrong` the position of a file whose checksum does not match.
export function zipFile(files, { method = 0, wrong = -1 } = {}) {
  const parts = [], list = [];
  let at = 0;
  for (const [i, [name, content]] of files.entries()) {
    const path = Buffer.from(name), data = Buffer.from(content);
    const about = Buffer.concat([le(20, 2), le(Buffer.isBuffer(name) ? 0 : 0x800, 2), le(method, 2), le(12 << 11, 2), le(40 << 9 | 5 << 5 | 6, 2), le(crc32(data) ^ (i === wrong ? 1 : 0), 4), le(data.length, 4), le(data.length, 4), le(path.length, 2), le(0, 2)]);
    parts.push(Buffer.from('PK\x03\x04'), about, path, data);
    list.push(Buffer.from('PK\x01\x02'), le(20, 2), about, Buffer.alloc(10), le(at, 4), path);
    at += 30 + path.length + data.length;
  }
  const entries = Buffer.concat(list);
  return Buffer.concat([...parts, entries, Buffer.from('PK\x05\x06'), le(0, 4), le(files.length, 2), le(files.length, 2), le(entries.length, 4), le(at, 4), le(0, 2)]);
}
const LONG = ['OB', 'OW', 'SQ', 'UN', 'UT'];
// One DICOM element after part 5 of the standard. `value` is text, a list of numbers for US and SS, a
// Buffer, or a list of items, which are lists of elements, for SQ. `open` leaves out the length.
function element([tag, vr, value, open], { implicit, big }) {
  const number = big ? be : le;
  const head = Buffer.concat([number(tag >>> 16, 2), number(tag & 0xffff, 2)]);
  const mark = (low, length) => Buffer.concat([number(0xfffe, 2), number(low, 2), number(length, 4)]);
  let data;
  if (vr === 'SQ' || (vr === 'UN' && Array.isArray(value))) {
    // Open sequences of unknown type hold implicit elements.
    const items = value.map(item => { const body = dataset(item, { implicit: implicit || vr === 'UN', big }); return open ? Buffer.concat([mark(0xe000, 0xffffffff), body, mark(0xe00d, 0)]) : Buffer.concat([mark(0xe000, body.length), body]); });
    data = Buffer.concat([...items, ...(open ? [mark(0xe0dd, 0)] : [])]);
  } else if (Array.isArray(value) && open) data = Buffer.concat([mark(0xe000, 0), ...value.map(part => Buffer.concat([mark(0xe000, part.length + part.length % 2), part, Buffer.alloc(part.length % 2)])), mark(0xe0dd, 0)]);
  else if (Array.isArray(value)) data = Buffer.concat(value.map(entry => number(entry, vr === 'UL' ? 4 : 2)));
  else data = Buffer.from(value);
  if (data.length % 2) data = Buffer.concat([data, Buffer.from(vr === 'UI' || Buffer.isBuffer(value) ? '\0' : ' ')]);
  const length = open ? 0xffffffff : data.length;
  if (implicit) return Buffer.concat([head, number(length, 4), data]);
  return Buffer.concat([head, Buffer.from(vr), LONG.includes(vr) ? Buffer.concat([Buffer.alloc(2), number(length, 4)]) : number(length, 2), data]);
}
const dataset = (elements, form) => Buffer.concat(elements.map(entry => element(entry, form)));
const SYNTAX = '1.2.840.10008.1.2';
// `form` is the end of the transfer syntax: '' implicit, '.1' explicit, '.2' big-endian, '.1.99' deflated,
// others as listed in part 6 of the standard.
export function dicomFile(form, elements) {
  const meta = dataset([[0x00020001, 'OB', Buffer.from([0, 1])], [0x00020010, 'UI', SYNTAX + form], [0x00020012, 'UI', '1.2.3.4'], [0x00020013, 'SH', 'TEST']], {});
  const body = dataset(elements, { implicit: form === '', big: form === '.2' });
  return Buffer.concat([Buffer.alloc(128), Buffer.from('DICM'), element([0x00020000, 'UL', [meta.length]], {}), meta, form === '.1.99' ? deflateRawSync(body) : body]);
}
// The elements in front of the pixels.
export const picture = (width, height, bits, { samples = 1, colours = samples === 3 ? 'RGB' : 'MONOCHROME2', signed = 0, stored = bits, planar, frames, window, rescale, more = [] } = {}) => [
  [0x00080060, 'CS', 'CT'], [0x00100010, 'PN', 'Doe^Jane'],
  [0x00280002, 'US', [samples]], [0x00280004, 'CS', colours], ...(samples > 1 ? [[0x00280006, 'US', [planar || 0]]] : []), ...(frames ? [[0x00280008, 'IS', String(frames)]] : []),
  [0x00280010, 'US', [height]], [0x00280011, 'US', [width]], [0x00280100, 'US', [bits]], [0x00280101, 'US', [stored]], [0x00280102, 'US', [stored - 1]], [0x00280103, 'US', [signed]],
  ...(window ? [[0x00281050, 'DS', String(window[0])], [0x00281051, 'DS', String(window[1])]] : []), ...(rescale ? [[0x00281052, 'DS', String(rescale[0])], [0x00281053, 'DS', String(rescale[1])]] : []), ...more,
];
// A row of bytes as RLE data after annex G: runs of equal bytes, everything else as it is.
function rleRow(row) {
  const out = [];
  for (let at = 0; at < row.length;) {
    let run = 1;
    while (at + run < row.length && run < 128 && row[at + run] === row[at]) run++;
    if (run > 1) { out.push(257 - run, row[at]); at += run; continue; }
    let end = at + 1;
    while (end < row.length && end - at < 128 && row[end] !== row[end + 1]) end++;
    out.push(end - at - 1, ...row.subarray(at, end)); at = end;
  }
  return Buffer.from(out);
}
export function rleFrame(bytes, width, height, step) {
  const segments = Array.from({ length: step }, (_, i) => {
    // The highest byte of 16-bit values comes first. Colours follow each other.
    const at = step === 2 ? 1 - i : i;
    const rows = Array.from({ length: height }, (_, y) => rleRow(Buffer.from(Array.from({ length: width }, (_, x) => bytes[(y * width + x) * step + at]))));
    const all = Buffer.concat(rows);
    return all.length % 2 ? Buffer.concat([all, Buffer.alloc(1)]) : all;
  });
  const head = Buffer.alloc(64);
  head.writeUInt32LE(step, 0);
  let start = 64;
  segments.forEach((segment, i) => { head.writeUInt32LE(start, 4 + i * 4); start += segment.length; });
  return Buffer.concat([head, ...segments]);
}
