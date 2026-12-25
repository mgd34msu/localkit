// Reads DICOM files (medical images): the list of elements and the pixels of the first picture.
// Follows parts 3, 5 and 6 of the DICOM standard. Without page access.
import { bytesToBinary } from './decode.js';
import { inflateStart } from './gzip.js';

// Name and value type of common elements. Files in the "implicit" form do not store the type.
const DICTIONARY = Object.fromEntries(`
00020000 UL FileMetaInformationGroupLength|00020001 OB FileMetaInformationVersion|00020002 UI MediaStorageSOPClassUID|00020003 UI MediaStorageSOPInstanceUID
00020010 UI TransferSyntaxUID|00020012 UI ImplementationClassUID|00020013 SH ImplementationVersionName|00020016 AE SourceApplicationEntityTitle
00080005 CS SpecificCharacterSet|00080008 CS ImageType|00080012 DA InstanceCreationDate|00080013 TM InstanceCreationTime|00080016 UI SOPClassUID|00080018 UI SOPInstanceUID
00080020 DA StudyDate|00080021 DA SeriesDate|00080022 DA AcquisitionDate|00080023 DA ContentDate|0008002a DT AcquisitionDateTime|00080030 TM StudyTime|00080031 TM SeriesTime|00080032 TM AcquisitionTime|00080033 TM ContentTime
00080050 SH AccessionNumber|00080060 CS Modality|00080064 CS ConversionType|00080068 CS PresentationIntentType|00080070 LO Manufacturer|00080080 LO InstitutionName|00080081 ST InstitutionAddress|00080090 PN ReferringPhysicianName
00080100 SH CodeValue|00080102 SH CodingSchemeDesignator|00080104 LO CodeMeaning|00081010 SH StationName|00081030 LO StudyDescription|00081032 SQ ProcedureCodeSequence|0008103e LO SeriesDescription|00081040 LO InstitutionalDepartmentName|00081050 PN PerformingPhysicianName|00081060 PN NameOfPhysiciansReadingStudy|00081070 PN OperatorsName|00081090 LO ManufacturerModelName
00081110 SQ ReferencedStudySequence|00081111 SQ ReferencedPerformedProcedureStepSequence|00081115 SQ ReferencedSeriesSequence|00081140 SQ ReferencedImageSequence|00081150 UI ReferencedSOPClassUID|00081155 UI ReferencedSOPInstanceUID|00082111 ST DerivationDescription|00082112 SQ SourceImageSequence|00082218 SQ AnatomicRegionSequence
00100010 PN PatientName|00100020 LO PatientID|00100021 LO IssuerOfPatientID|00100030 DA PatientBirthDate|00100032 TM PatientBirthTime|00100040 CS PatientSex|00101000 LO OtherPatientIDs|00101001 PN OtherPatientNames|00101010 AS PatientAge|00101020 DS PatientSize|00101030 DS PatientWeight|00101040 LO PatientAddress|00102154 SH PatientTelephoneNumbers|00104000 LT PatientComments|00120062 CS PatientIdentityRemoved|00120063 LO DeidentificationMethod
00180010 LO ContrastBolusAgent|00180015 CS BodyPartExamined|00180020 CS ScanningSequence|00180021 CS SequenceVariant|00180022 CS ScanOptions|00180023 CS MRAcquisitionType|00180024 SH SequenceName|00180050 DS SliceThickness|00180060 DS KVP|00180080 DS RepetitionTime|00180081 DS EchoTime|00180082 DS InversionTime|00180083 DS NumberOfAverages|00180084 DS ImagingFrequency|00180086 IS EchoNumbers|00180087 DS MagneticFieldStrength|00180088 DS SpacingBetweenSlices|00180091 IS EchoTrainLength|00180095 DS PixelBandwidth
00181000 LO DeviceSerialNumber|00181020 LO SoftwareVersions|00181030 LO ProtocolName|00181063 DS FrameTime|00181100 DS ReconstructionDiameter|00181120 DS GantryDetectorTilt|00181150 IS ExposureTime|00181151 IS XRayTubeCurrent|00181152 IS Exposure|00181164 DS ImagerPixelSpacing|00181210 SH ConvolutionKernel|00181250 SH ReceiveCoilName|00181310 US AcquisitionMatrix|00181312 CS InPlanePhaseEncodingDirection|00181314 DS FlipAngle|00185100 CS PatientPosition|00185101 CS ViewPosition
0020000d UI StudyInstanceUID|0020000e UI SeriesInstanceUID|00200010 SH StudyID|00200011 IS SeriesNumber|00200012 IS AcquisitionNumber|00200013 IS InstanceNumber|00200020 CS PatientOrientation|00200032 DS ImagePositionPatient|00200037 DS ImageOrientationPatient|00200052 UI FrameOfReferenceUID|00200060 CS Laterality|00201002 IS ImagesInAcquisition|00201041 DS SliceLocation|00204000 LT ImageComments
00280002 US SamplesPerPixel|00280004 CS PhotometricInterpretation|00280006 US PlanarConfiguration|00280008 IS NumberOfFrames|00280010 US Rows|00280011 US Columns|00280030 DS PixelSpacing|00280034 IS PixelAspectRatio|00280100 US BitsAllocated|00280101 US BitsStored|00280102 US HighBit|00280103 US PixelRepresentation|00280106 XS SmallestImagePixelValue|00280107 XS LargestImagePixelValue|00280120 XS PixelPaddingValue|00280121 XS PixelPaddingRangeLimit|00280301 CS BurnedInAnnotation
00281050 DS WindowCenter|00281051 DS WindowWidth|00281052 DS RescaleIntercept|00281053 DS RescaleSlope|00281054 LO RescaleType|00281055 LO WindowCenterWidthExplanation|00281056 CS VOILUTFunction|00281101 US RedPaletteColorLookupTableDescriptor|00281102 US GreenPaletteColorLookupTableDescriptor|00281103 US BluePaletteColorLookupTableDescriptor|00281201 OW RedPaletteColorLookupTableData|00281202 OW GreenPaletteColorLookupTableData|00281203 OW BluePaletteColorLookupTableData|00282110 CS LossyImageCompression|00282112 DS LossyImageCompressionRatio|00283000 SQ ModalityLUTSequence|00283010 SQ VOILUTSequence|00289132 SQ FrameVOILUTSequence|00289145 SQ PixelValueTransformationSequence
00321060 LO RequestedProcedureDescription|00400244 DA PerformedProcedureStepStartDate|00400245 TM PerformedProcedureStepStartTime|00400254 LO PerformedProcedureStepDescription|00400275 SQ RequestAttributesSequence|52009229 SQ SharedFunctionalGroupsSequence|52009230 SQ PerFrameFunctionalGroupsSequence|7fe00008 OF FloatPixelData|7fe00009 OD DoubleFloatPixelData|7fe00010 OW PixelData
`.trim().split(/[|\n]/).map(line => { const [tag, vr, name] = line.split(' '); return [tag, { vr, name }]; }));

const LONG = new Set(['OB', 'OD', 'OF', 'OL', 'OV', 'OW', 'SQ', 'SV', 'UC', 'UN', 'UR', 'UT', 'UV']);
const TEXT = new Set(['AE', 'AS', 'CS', 'DA', 'DS', 'DT', 'IS', 'LO', 'LT', 'PN', 'SH', 'ST', 'TM', 'UC', 'UI', 'UR', 'UT']);
const NUMBERS = { US: ['getUint16', 2], SS: ['getInt16', 2], UL: ['getUint32', 4], SL: ['getInt32', 4], FL: ['getFloat32', 4], FD: ['getFloat64', 8], UV: ['getBigUint64', 8], SV: ['getBigInt64', 8] };
const CHARSETS = { 100: 'iso-8859-1', 101: 'iso-8859-2', 109: 'iso-8859-3', 110: 'iso-8859-4', 144: 'iso-8859-5', 127: 'iso-8859-6', 126: 'iso-8859-7', 138: 'iso-8859-8', 148: 'iso-8859-9', 203: 'iso-8859-15', 13: 'shift_jis', 166: 'windows-874', 192: 'utf-8', 87: 'iso-2022-jp', 159: 'iso-2022-jp', 149: 'euc-kr', 58: 'gb18030' };
const SYNTAX = '1.2.840.10008.1.2';
// Picture formats behind the number that all these names begin with.
const FORMATS = {
  '.4.50': 'JPEG', '.4.51': 'JPEG Extended', '.4.57': 'JPEG Lossless', '.4.70': 'JPEG Lossless', '.4.80': 'JPEG-LS', '.4.81': 'JPEG-LS', '.4.90': 'JPEG 2000', '.4.91': 'JPEG 2000', '.4.92': 'JPEG 2000', '.4.93': 'JPEG 2000',
  '.4.100': 'MPEG-2 video', '.4.101': 'MPEG-2 video', '.4.102': 'MPEG-4 video', '.4.103': 'MPEG-4 video', '.4.104': 'MPEG-4 video', '.4.105': 'MPEG-4 video', '.4.106': 'MPEG-4 video', '.4.107': 'HEVC video', '.4.108': 'HEVC video',
  '.4.110': 'JPEG XL', '.4.111': 'JPEG XL', '.4.112': 'JPEG XL', '.4.201': 'High-Throughput JPEG 2000', '.4.202': 'High-Throughput JPEG 2000', '.4.203': 'High-Throughput JPEG 2000', '.5': 'RLE',
};
const viewOf = bytes => new DataView(bytes.buffer, bytes.byteOffset, bytes.length);

// The character sets a file names in (0008,0005), as one label for TextDecoder.
function charsetOf(value) {
  const numbers = value.split('\\').map(name => /GB18030|GBK/.test(name) ? 58 : Number(name.match(/IR[ _]?(\d+)/)?.[1]));
  const chosen = [87, 159, 149, 58].find(number => numbers.includes(number)) || numbers.find(number => CHARSETS[number]);
  return CHARSETS[chosen] || 'utf-8';
}
function decodeText(bytes, charset) {
  // Korean and Chinese text names its character set in front of the letters.
  if (charset === 'euc-kr' || charset === 'gb18030') bytes = Uint8Array.from(bytesToBinary(bytes).replace(/\x1b(?:\$\)[AC]|\(B|-A)/g, ''), char => char.charCodeAt(0));
  let text;
  try { text = new TextDecoder(charset, { fatal: charset === 'utf-8' }).decode(bytes); }
  catch { text = new TextDecoder('windows-1252').decode(bytes); }
  return text.replace(/(?<![\0 ])[\0 ]+$/, '').replace(/^ +/, '');
}

// Returns { syntax, format, elements, cut }. `elements` holds { tag, name, vr, depth, value, bytes,
// little, items, parts }: `depth` is 0 outside of sequences, `items` the entries of a sequence as
// lists of elements, and `parts` the pieces of a compressed picture. `format` is the kind of
// compression, or '' for plain pixels.
export async function readDicom(file) {
  if (file.length < 132 || bytesToBinary(file.subarray(128, 132)) !== 'DICM') throw new Error('Not a DICOM file (missing DICM preamble).');
  const elements = [];
  let bytes = file, view = viewOf(bytes), cut = false, charset = 'utf-8';
  const shown = (vr, data, little) => {
    if (vr === 'SQ') return '';
    if (TEXT.has(vr)) return decodeText(data, ['LO', 'LT', 'PN', 'SH', 'ST', 'UC', 'UT'].includes(vr) ? charset : 'windows-1252');
    const source = viewOf(data);
    if (NUMBERS[vr] && data.length % NUMBERS[vr][1] === 0) {
      const [read, width] = NUMBERS[vr], values = [];
      for (let at = 0; at < Math.min(data.length, 64 * width); at += width) values.push(vr === 'FL' ? Number(source[read](at, little).toPrecision(7)) : source[read](at, little));
      return values.join('\\') + (data.length > 64 * width ? '…' : '');
    }
    if (vr === 'AT' && data.length % 4 === 0) return Array.from({ length: Math.min(data.length / 4, 64) }, (_, i) => tagOf(source.getUint16(i * 4, little), source.getUint16(i * 4 + 2, little))).join('\\');
    if (/^O/.test(vr)) return `<${data.length} ${data.length === 1 ? 'byte' : 'bytes'}>`;
    // Elements of unknown type are shown as text when they hold nothing else.
    if (data.length && data.every((byte, i) => (byte >= 32 && byte < 127) || (!byte && i === data.length - 1))) return bytesToBinary(data).replace(/(?<![\0 ])[\0 ]+$/, '');
    return Array.from(data.subarray(0, 16), byte => byte.toString(16).padStart(2, '0')).join('') + (data.length > 16 ? '…' : '');
  };
  // The place behind a row of zero bytes. Elements begin at an even distance from each other.
  const behindZeros = (at, end) => { let to = at; while (to < end && !bytes[to]) to++; return to < end ? to - (to - at) % 2 : end; };
  // Reads elements from `at` up to `end` and returns the place behind them. In a sequence without a
  // length, an end mark comes first.
  function read(at, end, { explicit, little, depth, group }, list) {
    while (at + 8 <= end) {
      const high = view.getUint16(at, little), low = view.getUint16(at + 2, little);
      if (group && high !== group) return at;
      // Group 0 only holds the length of a command. Other zero bytes fill the file up behind the last
      // element, or stand for a part that was not copied. Reading goes on where a known element follows.
      if (!high && !low && !(explicit ? bytes[at + 4] === 0x55 : view.getUint32(at + 4, little) === 4)) {
        at = behindZeros(at, end);
        if (at < end || depth) cut = true;
        if (at + 8 > end || (!explicit && !fits(at, end, little))) return end;
        continue;
      }
      if (high === 0xfffe) return at + 8;
      const tag = tagOf(high, low), known = DICTIONARY[tag.replace(',', '')] || (low === 0 ? { vr: 'UL', name: '' } : high % 2 && low >= 0x10 && low <= 0xff ? { vr: 'LO', name: 'PrivateCreator' } : undefined);
      let vr = '', length, start = at + 8, inner = explicit;
      if (explicit) {
        vr = bytesToBinary(bytes.subarray(at + 4, at + 6));
        if (LONG.has(vr)) { if (at + 12 > end) break; length = view.getUint32(at + 8, little); start = at + 12; }
        else length = view.getUint16(at + 6, little);
        if (!/^[A-Z]{2}$/.test(vr)) { cut = true; return end; }
      } else {
        length = view.getUint32(at + 4, little);
        vr = known?.vr || '';
      }
      const open = length === 0xffffffff;
      // The type of these depends on whether pixels are signed.
      if (vr === 'XS') vr = signed ? 'SS' : 'US';
      const element = { tag, name: known?.name || '', vr, depth, value: '', bytes: new Uint8Array(), little, items: null, parts: null };
      if (open && high === 0x7fe0) {
        element.vr ||= 'OB';
        element.parts = [];
        list.push(element); elements.push(element);
        at = readParts(start, end, element.parts, little);
        element.bytes = element.parts.length === 1 ? element.parts[0] : new Uint8Array();
        element.value = `<${element.parts.slice(1).reduce((sum, part) => sum + part.length, 0)} bytes, compressed>`;
        continue;
      }
      // A sequence of unknown type and open length is stored in the implicit form.
      if (open && vr === 'UN') { inner = false; element.vr = 'SQ'; }
      if (vr === 'SQ' || open) {
        element.vr = 'SQ';
        element.items = [];
        list.push(element); elements.push(element);
        const stop = open ? end : Math.min(start + length, end);
        if (!open && start + length > end) cut = true;
        at = readItems(start, stop, { explicit: inner, little, depth: depth + 1 }, element.items, open);
        element.value = element.items.length === 1 ? '1 item' : element.items.length + ' items';
        continue;
      }
      if (start + length > end) { cut = true; length = end - start; }
      element.bytes = bytes.subarray(start, start + length);
      element.value = shown(vr, element.bytes, little);
      if (tag === '0008,0005') charset = charsetOf(element.value);
      if (tag === '0028,0103') signed = element.value === '1';
      list.push(element); elements.push(element);
      at = start + length;
    }
    if (at < end && (depth || behindZeros(at, end) < end)) cut = true;
    return end;
  }
  // Whether an element or end mark of the implicit form can begin here. Other data hardly ever does.
  function fits(at, end, little) {
    const high = view.getUint16(at, little), low = view.getUint16(at + 2, little), length = view.getUint32(at + 4, little);
    return high === 0xfffe || (Boolean(DICTIONARY[tagOf(high, low).replace(',', '')]) && (length === 0xffffffff || length <= end - at - 8));
  }
  function readItems(at, end, form, items, open) {
    while (at + 8 <= end) {
      const mark = view.getUint16(at + 2, form.little), length = view.getUint32(at + 4, form.little);
      if (view.getUint16(at, form.little) !== 0xfffe) { cut = true; return end; }
      at += 8;
      if (mark === 0xe0dd) return at;
      if (mark !== 0xe000 || form.depth > 50) { cut = true; return end; }
      const list = [];
      items.push(list);
      if (length !== 0xffffffff && at + length > end) cut = true;
      const outer = charset;
      const next = read(at, length === 0xffffffff ? end : Math.min(at + length, end), form, list);
      charset = outer;
      at = length === 0xffffffff ? next : Math.min(at + length, end);
    }
    if (open) cut = true;
    return end;
  }
  function readParts(at, end, parts, little) {
    while (at + 8 <= end) {
      const group = view.getUint16(at, little), mark = view.getUint16(at + 2, little), length = view.getUint32(at + 4, little);
      at += 8;
      if (group === 0xfffe && mark === 0xe0dd) return at;
      if (group !== 0xfffe || mark !== 0xe000) break;
      if (at + length > end) cut = true;
      parts.push(bytes.subarray(at, Math.min(at + length, end)));
      at += length;
    }
    cut = true;
    return end;
  }
  let signed = false;
  // The first group is always explicit. It names the form of everything behind it.
  let at = read(132, bytes.length, { explicit: true, little: true, depth: 0, group: 2 }, []);
  const syntax = elements.find(element => element.tag === '0002,0010')?.value || SYNTAX;
  const kind = syntax.startsWith(SYNTAX) ? syntax.slice(SYNTAX.length) : '';
  if (kind === '.1.99') {
    try { bytes = await inflateStart(bytes.subarray(at)); }
    catch { throw new Error('The compressed part of this DICOM file is damaged.'); }
    view = viewOf(bytes);
    at = 0;
  }
  // Some files leave out the name of the form or give a wrong one. The first element shows it.
  let explicit = Boolean(kind);
  const first = behindZeros(at, bytes.length);
  if (kind !== '.2' && first + 6 <= bytes.length) explicit = /^[A-Z]{2}$/.test(bytesToBinary(bytes.subarray(first + 4, first + 6)));
  read(at, bytes.length, { explicit, little: kind !== '.2', depth: 0 }, []);
  return { syntax, format: FORMATS[kind] || '', elements, cut };
}
const tagOf = (group, element) => `${group.toString(16).padStart(4, '0')},${element.toString(16).padStart(4, '0')}`;

// Expands one part of an RLE picture (part 5, annex G) into bytes.
function expandRle(source, size) {
  const out = new Uint8Array(size);
  let to = 0;
  for (let at = 0; at < source.length && to < size;) {
    const code = source[at++];
    if (code < 128) { const run = source.subarray(at, Math.min(at + code + 1, at + size - to)); out.set(run, to); to += code + 1; at += code + 1; }
    else if (code > 128) { out.fill(source[at++], to, to + 257 - code); to += 257 - code; }
  }
  return out;
}
// The pieces of the first picture in a compressed file, joined.
function firstFrame(parts, frames, format) {
  const [table, ...pieces] = parts;
  let own = pieces;
  if (frames > 1) {
    const starts = table?.length >= 8 ? viewOf(table).getUint32(4, true) : 0;
    if (pieces.length === frames) own = pieces.slice(0, 1);
    else if (starts) { let at = 0; own = pieces.filter(piece => { const inside = at < starts; at += piece.length + 8; return inside; }); }
    else { const next = pieces.findIndex((piece, i) => i && (format === 'RLE' || (piece[0] === 0xff && piece[1] === 0xd8))); if (next > 0) own = pieces.slice(0, next); }
  }
  const joined = new Uint8Array(own.reduce((sum, piece) => sum + piece.length, 0));
  let at = 0;
  for (const piece of own) { joined.set(piece, at); at += piece.length; }
  return joined;
}
// Size of the numbers in a JPEG file in bits and the kind of its frame header.
function jpegFrame(bytes) {
  for (let at = 2; at + 4 < bytes.length;) {
    if (bytes[at] !== 0xff) { at++; continue; }
    const mark = bytes[at + 1];
    if (mark === 0xff || mark === 0 || (mark >= 0xd0 && mark <= 0xd8)) { at += mark === 0xff ? 1 : 2; continue; }
    if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return { type: mark - 0xc0, bits: bytes[at + 4], parts: bytes[at + 9] };
    if (mark === 0xda) break;
    at += 2 + bytes[at + 2] * 256 + bytes[at + 3];
  }
  return undefined;
}
// Browsers take three colours for YCbCr unless the file says that they are red, green and blue.
function markRgb(jpeg) {
  for (let at = 2; at + 4 < jpeg.length && jpeg[at] === 0xff && jpeg[at + 1] !== 0xda; at += 2 + jpeg[at + 2] * 256 + jpeg[at + 3]) if ([0xe0, 0xee].includes(jpeg[at + 1])) return jpeg;
  const adobe = [0xff, 0xee, 0, 14, 0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 0], out = new Uint8Array(jpeg.length + adobe.length);
  out.set(jpeg.subarray(0, 2)); out.set(adobe, 2); out.set(jpeg.subarray(2), 2 + adobe.length);
  return out;
}

// Turns the first picture of a file into { width, height, data, frames, range, gaps }, where `data` is
// RGBA and `range` says which values became black and white. decodeJpeg(bytes) has to return RGBA
// pixels. Returns null when there is no picture, and throws when it cannot be shown.
export async function dicomPicture({ elements, format }, decodeJpeg) {
  const top = elements.filter(element => !element.depth), find = tag => top.find(element => element.tag === tag);
  const number = (tag, fallback) => { const value = find(tag)?.value.split('\\')[0].trim(); return value && Number.isFinite(Number(value)) ? Number(value) : fallback; };
  const stored = find('7fe0,0010') || find('7fe0,0008') || find('7fe0,0009');
  if (!stored) return null;
  const height = number('0028,0010', 0), width = number('0028,0011', 0), samples = number('0028,0002', 1), frames = Math.max(1, number('0028,0008', 1));
  if (!width || !height) throw new Error('The file does not say how large the picture is.');
  if (width * height > 2 ** 28) throw new Error(`The picture is too large to show (${width} x ${height} pixels).`);
  const float = { '7fe0,0008': 32, '7fe0,0009': 64 }[stored.tag];
  const allocated = float || number('0028,0100', 8), used = Math.min(number('0028,0101', allocated), allocated), highBit = Math.min(number('0028,0102', used - 1), allocated - 1);
  const signed = number('0028,0103', 0) === 1, count = width * height;
  const colours = (find('0028,0004')?.value || (samples === 3 ? 'RGB' : 'MONOCHROME2')).toUpperCase();
  if (![1, 8, 16, 32, 64].includes(allocated) || ![1, 3].includes(samples)) throw new Error(`Pictures with ${samples} values of ${allocated} bits per pixel cannot be shown.`);
  let source = stored.bytes, little = stored.little, planar = number('0028,0006', 0) === 1, decoded = null, bits = used, gaps = false;
  if (stored.parts) {
    const frame = firstFrame(stored.parts, frames, format);
    if (format === 'RLE') {
      // One segment per byte of each value, the highest byte first.
      const head = viewOf(frame), width8 = allocated / 8, segments = frame.length >= 64 ? head.getUint32(0, true) : 0;
      if (segments !== samples * width8) throw new Error('The RLE data of the picture is damaged.');
      source = new Uint8Array(count * samples * width8);
      for (let i = 0; i < segments; i++) {
        const start = head.getUint32(4 + i * 4, true), end = i + 1 < segments ? head.getUint32(8 + i * 4, true) : frame.length;
        const plane = expandRle(frame.subarray(start, end), count), sample = Math.floor(i / width8), byte = width8 - 1 - i % width8;
        for (let p = 0; p < count; p++) source[(p * samples + sample) * width8 + byte] = plane[p];
      }
      little = true; planar = false;
    } else {
      const jpeg = /^JPEG(?: Extended)?$/.test(format) ? jpegFrame(frame) : undefined;
      const kind = !jpeg ? format || 'an unknown compressed format' : jpeg.bits !== 8 ? jpeg.bits + '-bit JPEG' : jpeg.type > 2 ? 'lossless JPEG' : '';
      if (kind && kind !== 'JPEG' && kind !== 'JPEG Extended') throw new Error(`The picture is stored as ${kind}, which browsers cannot show.`);
      if (kind) throw new Error('The JPEG data of the picture is damaged.');
      try { decoded = await decodeJpeg(colours === 'RGB' ? markRgb(frame) : frame); }
      catch { throw new Error('The JPEG data of the picture is damaged.'); }
      if (decoded.length !== count * 4) throw new Error('The size of the JPEG picture does not match the file.');
      bits = 8;
    }
  } else if (format) throw new Error(`The picture is stored as ${format}, but its data is missing.`);
  const data = new Uint8ClampedArray(count * 4).fill(255);
  const step = allocated / 8;
  if (!decoded) {
    gaps = source.length < Math.ceil(count * (colours === 'YBR_FULL_422' ? 2 : samples) * step);
    if (!source.length) throw new Error('The picture data is missing.');
    // Bytes in 16-bit words of the big-endian form are swapped.
    if (!little && allocated === 8 && stored.vr === 'OW') source = source.map((_, i) => source[i ^ 1] ?? 0);
  }
  const pixels = viewOf(source), shift = highBit + 1 - used, span = 2 ** used, sign = 2 ** (used - 1);
  // Value number `index` of the stored data.
  const value = index => {
    if (allocated === 1) return source[index >> 3] >> (index & 7) & 1;
    const at = index * step;
    if (at + step > source.length) return 0;
    if (float) return float === 32 ? pixels.getFloat32(at, little) : pixels.getFloat64(at, little);
    const raw = allocated === 8 ? source[at] : allocated === 16 ? pixels.getUint16(at, little) : allocated === 32 ? pixels.getUint32(at, little) : Number(pixels.getBigUint64(at, little));
    const cutOut = Math.floor(raw / 2 ** shift) % span;
    return signed && cutOut >= sign ? cutOut - span : cutOut;
  };
  const result = range => ({ width, height, data, frames, range, gaps });
  if (samples > 1) {
    if (decoded) { data.set(decoded); return result(''); }
    const down = 2 ** Math.max(0, used - 8), put = (p, a, b, c) => {
      if (colours.startsWith('YBR')) [a, b, c] = [a + 1.402 * (c - 128), a - 0.344136 * (b - 128) - 0.714136 * (c - 128), a + 1.772 * (b - 128)];
      data[p * 4] = a; data[p * 4 + 1] = b; data[p * 4 + 2] = c;
    };
    for (let p = 0; p < count; p++) {
      if (colours === 'YBR_FULL_422') { const pair = (p >> 1) * 4; put(p, value(pair + p % 2), value(pair + 2), value(pair + 3)); }
      else { const at = channel => (planar ? channel * count + p : p * samples + channel); put(p, value(at(0)) / down, value(at(1)) / down, value(at(2)) / down); }
    }
    return result('');
  }
  const table = ['1', '2', '3'].map(end => [find(`0028,110${end}`), find(`0028,120${end}`)]);
  if (colours === 'PALETTE COLOR' && table.every(([a, b]) => a && b?.bytes.length)) {
    const channels = table.map(([head, entries]) => {
      const [length, first, depth] = [0, 2, 4].map(at => viewOf(head.bytes).getUint16(at, head.little)), view = viewOf(entries.bytes), size = length || 65536;
      const start = signed && first > 32767 ? first - 65536 : first, wide = entries.bytes.length >= size * 2;
      return index => { const at = Math.max(0, Math.min(size - 1, index - start)); return wide ? (at * 2 + 2 > view.byteLength ? 0 : view.getUint16(at * 2, entries.little) >> (depth > 8 ? 8 : 0)) : entries.bytes[at] ?? 0; };
    });
    for (let p = 0; p < count; p++) { const index = decoded ? decoded[p * 4] : value(p); for (let c = 0; c < 3; c++) data[p * 4 + c] = channels[c](index); }
    return result('');
  }
  // Grey values: the file's own window, else everything for 8 bits, else from the lowest to the highest value.
  const nested = tag => (find(tag) || elements.find(element => element.tag === tag && element.depth))?.value.split('\\').map(Number) || [];
  const slope = nested('0028,1053')[0] || 1, intercept = nested('0028,1052')[0] || 0;
  const [centre] = nested('0028,1050'), [wide] = nested('0028,1051'), way = find('0028,1056')?.value;
  // Some files store the filler for signed pixels as an unsigned number, 63536 for -2000.
  const filler = (tag, fallback) => { const stored = number(tag, fallback); return signed && stored >= 2 ** (allocated - 1) ? stored - 2 ** allocated : stored; };
  const values = new Float64Array(count), padding = find('0028,0120') && filler('0028,0120', NaN), paddingEnd = find('0028,0121') ? filler('0028,0121', padding) : padding;
  const isPadding = raw => padding !== undefined && raw >= Math.min(padding, paddingEnd) && raw <= Math.max(padding, paddingEnd);
  let low = Infinity, high = -Infinity;
  for (let p = 0; p < count; p++) {
    const raw = decoded ? decoded[p * 4] : value(p);
    values[p] = raw * slope + intercept;
    if (!isPadding(raw) && Number.isFinite(values[p])) { low = Math.min(low, values[p]); high = Math.max(high, values[p]); }
  }
  if (low > high) low = high = 0;
  let grey, range;
  // MONOCHROME1 shows the lowest value white.
  const inverted = colours === 'MONOCHROME1', tidy = number => Number(number.toPrecision(6));
  const blackToWhite = (...ends) => (inverted ? ends.reverse() : ends).map(tidy).join(' to ');
  if (Number.isFinite(centre) && wide >= 1 && !float) {
    const exact = way === 'LINEAR_EXACT', c = exact ? centre : centre - 0.5, w = exact ? wide : Math.max(wide - 1, 1e-6);
    grey = way === 'SIGMOID' ? v => 255 / (1 + Math.exp(-4 * (v - centre) / wide)) : v => ((v - c) / w + 0.5) * 255;
    range = `centre ${centre}, width ${wide}`;
    // A window that lies beside all values would hide the picture.
    if (low < high && (grey(high) <= 0.5 || grey(low) >= 254.5)) grey = undefined;
  }
  if (!grey && bits <= 8 && !signed && !float) {
    const top8 = 2 ** bits - 1, from = intercept, to = top8 * slope + intercept;
    grey = v => (v - from) / (to - from) * 255;
    range = blackToWhite(from, to);
  } else if (!grey) {
    grey = low === high ? () => 128 : v => (v - low) / (high - low) * 255;
    range = blackToWhite(low, high);
  }
  for (let p = 0; p < count; p++) {
    const level = Math.max(0, Math.min(255, grey(values[p])));
    data[p * 4] = data[p * 4 + 1] = data[p * 4 + 2] = inverted ? 255 - level : level;
  }
  return result(range);
}
