// Reads a torrent file: its names, sizes, trackers and checksum, and the magnet link. No page access, so Node can test it.
import { asHex } from '../tools/schema.js';

// Reads bencode, the format of torrent files. `spans` has the place of every value in the file, for its checksum.
function bdecode(bytes, offset = 0) {
  const token = bytes[offset];
  if (token === 105) { // i
    const end = bytes.indexOf(101, offset);
    if (end < 0) throw new Error('Malformed bencode: unterminated integer.');
    return { value: Number(new TextDecoder().decode(bytes.subarray(offset + 1, end))), next: end + 1 };
  }
  if (token === 108) { // l
    const list = [];
    let cursor = offset + 1;
    while (bytes[cursor] !== 101) {
      const item = bdecode(bytes, cursor);
      list.push(item.value);
      cursor = item.next;
    }
    return { value: list, next: cursor + 1 };
  }
  if (token === 100) { // d
    const dict = {};
    const spans = {};
    let cursor = offset + 1;
    while (bytes[cursor] !== 101) {
      const keyItem = bdecode(bytes, cursor);
      const key = btext(keyItem.value);
      const valueItem = bdecode(bytes, cursor = keyItem.next);
      dict[key] = valueItem.value;
      spans[key] = [keyItem.next, valueItem.next];
      cursor = valueItem.next;
    }
    return { value: dict, next: cursor + 1, spans };
  }
  const colon = bytes.indexOf(58, offset);
  if (colon < 0) throw new Error('Malformed bencode: missing string length separator.');
  const length = Number(new TextDecoder().decode(bytes.subarray(offset, colon)));
  if (!Number.isInteger(length) || length < 0 || colon + 1 + length > bytes.length) throw new Error('Malformed bencode: invalid string length.');
  return { value: bytes.subarray(colon + 1, colon + 1 + length), next: colon + 1 + length };
}
const btext = value => value instanceof Uint8Array ? new TextDecoder().decode(value) : String(value ?? '');
// Returns { stats, rows: [path, bytes], text, json }: `text` has the magnet link and the report, `json` only the report.
export async function readTorrent(bytes) {
  const parsed = bdecode(bytes);
  const root = parsed.value;
  if (!root || typeof root !== 'object' || Array.isArray(root) || !root.info) throw new Error('That file is not a torrent metainfo dictionary.');
  const info = root.info;
  const infoSpan = parsed.spans?.info;
  const { sha1 } = await import('@noble/hashes/legacy.js');
  const infoHash = infoSpan ? asHex(sha1(bytes.subarray(infoSpan[0], infoSpan[1]))) : '';
  const fileRows = [];
  let total = 0;
  const visit = (node, prefix) => {
    if (Array.isArray(node.files)) node.files.forEach(child => visit(child, prefix ? prefix + '/' : ''));
    else { const path = prefix + (node.path ? node.path.map(part => btext(part)).join('/') : btext(node.name)); total += node.length || 0; fileRows.push([path, node.length ?? 0]); }
  };
  visit(info, '');
  const pieces = info.pieces instanceof Uint8Array ? info.pieces.length / 20 : 0;
  const trackers = new Set();
  if (root.announce) trackers.add(btext(root.announce));
  const tiers = root['announce-list'];
  if (Array.isArray(tiers)) tiers.flat().forEach(url => trackers.add(btext(url)));
  const magnet = infoHash ? `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(btext(info.name))}${[...trackers].map(url => '&tr=' + encodeURIComponent(url)).join('')}` : '';
  const report = { name: btext(info.name), announce: btext(root.announce), trackers: [...trackers], infoHash, pieceLength: info['piece length'], pieceCount: pieces, totalSize: total, private: Boolean(info.private), creationDate: root['creation date'] ? new Date(root['creation date'] * 1000).toISOString() : undefined, createdBy: btext(root['created by']) || undefined, comment: btext(root.comment) || undefined, encoding: btext(root.encoding) || undefined, files: fileRows.map(([path, length]) => ({ path, length })) };
  const stats = { Name: report.name, 'Total size (bytes)': total, Files: fileRows.length, Pieces: pieces, 'Piece length (bytes)': info['piece length'] ?? '', 'Info hash (SHA-1)': infoHash || 'n/a' };
  const json = JSON.stringify(report, null, 2);
  return { stats, rows: fileRows, text: (magnet ? magnet + '\n\n' : '') + json, json };
}
