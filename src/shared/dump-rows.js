// Characters behind the rows of a dump. Used through extract.js. No page access.

// hexdump -C, xxd, od -z, Wireshark and tcpdump -X write a full stop for every byte that is no visible character: "4e 40 44 c5 71 …  |N@D.q…|" holds
// no address N@D.q. Gives the places of these full stops in rows that have an @. The bytes tell which ones are written: 2e.
export function dumpStops(text) {
  const stops = [];
  let start = 0, end = -1;
  for (let at = text.indexOf('@'); at >= 0; at = text.indexOf('@', Math.max(at, end) + 1)) {
    if (at > start + 240 || at > end) {
      const line = text.slice(Math.max(0, at - 240), at), from = line.lastIndexOf('\n');
      if (from < 0 && at > 240) { end = at; continue; }
      start = at - line.length + from + 1;
    }
    const row = text.slice(start, start + 241).split('\n', 1)[0];
    end = start + row.length;
    if (row.length > 240 || !/[\da-f]{2}[ -][\da-f]{2}/i.test(row) || !row.includes('.')) continue;
    for (const index of rowStops(row)) stops.push(start + index);
  }
  return stops;
}
const readBytes = [
  [/^(?:[\da-f]{2}){1,8}$/i, group => group.match(/../g).map(byte => parseInt(byte, 16))],
  // Two or four bytes in the order of the processor
  [/^(?:[\da-f]{2}){2,8}$/i, group => group.match(/../g).map(byte => parseInt(byte, 16)).reverse()],
  [/^[0-3][0-7]{2}$/, group => [parseInt(group, 8)]],
  [/^\d{1,3}$/, group => [Number(group)]],
];
function rowStops(row) {
  const groups = [...row.matchAll(/(?<![^\s:>|-])[\da-f]{1,16}(?![^\s|>-])/gi)].slice(0, 40);
  for (const [layout, read] of readBytes) for (let first = 0; first < Math.min(4, groups.length); first++) {
    const bytes = [];
    for (let i = first; i < groups.length && layout.test(groups[i][0]) && (i === first || /^[\s-]{1,4}$/.test(row.slice(groups[i - 1].index + groups[i - 1][0].length, groups[i].index))); i++) {
      bytes.push(...read(groups[i][0]));
      // The characters begin behind a gap, or behind a sign as in |...| and >...<.
      const behind = groups[i].index + groups[i][0].length, gap = row.slice(behind).match(/^[ \t]*[|>*]?/)[0].length;
      for (let at = behind + gap; bytes.length > 3 && at > behind; at--) {
        const written = row.slice(at, at + bytes.length);
        if (written.length + 1 < bytes.length || !/^\s*(?!\s)[|<*]?\s*$/.test(row.slice(at + bytes.length)) || !written.includes('@')) continue;
        if (Array.from(written).every((char, i) => char === '.' || char > '~' ? bytes[i] < 33 || bytes[i] > 126 || char === '.' && bytes[i] === 46 : char.charCodeAt(0) === bytes[i])) return bytes.flatMap((byte, i) => written[i] === '.' && byte !== 46 ? [at + i] : []);
      }
    }
  }
  return [];
}
