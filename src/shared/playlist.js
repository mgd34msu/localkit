// M3U playlists: reads the entries and finds the audio file that belongs to each. No page access.

const decoded = text => { try { return decodeURIComponent(text); } catch { return text; } };
const lastPart = (path, separator) => path.split(separator).pop();
// The file names that an entry can mean, the most likely first: as written, with \ as in Windows paths, and with %20.
function namesOf(path) {
  const address = /^https?:\/\//i.test(path) ? path.replace(/[?#](?<![?#].*?[?#]).*$/, '') : path;
  const written = [lastPart(path, '/'), lastPart(path, /[\\/]/), lastPart(address, /[\\/]/)];
  return [...new Set([...written, ...written.map(name => lastPart(decoded(name), /[\\/]/))])].filter(Boolean);
}
// The name to show for an entry, without folders and with %20 as a space.
export const trackName = path => namesOf(path).at(-1) || path;

// Returns [{ title, path }].
export function parsePlaylist(text) {
  const tracks = [];
  let title = null;
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw.trim();
    // The title begins after the first comma that is not inside the quotes of an attribute such as tvg-name="Hello, World".
    // Without a closing quote it is simply the first comma.
    if (line.startsWith('#EXTINF')) title = (line.match(/^#EXTINF:(?:[^,"]|"[^"]*")*,(.*)$/) || line.match(/^#EXTINF:[^,]*,(.*)$/))?.[1].trim() || null;
    else if (line && !line.startsWith('#')) { tracks.push({ title: title || trackName(line), path: line }); title = null; }
  }
  return tracks;
}

// Returns a function that gives the file for an entry's path, or undefined. Files with exactly the same name come first.
// Otherwise large and small letters count the same, as on Windows, and so do both ways to store an accented letter.
export function audioFinder(files) {
  const plain = name => name.normalize('NFC').toLowerCase();
  const exact = new Map(files.map(file => [file.name, file])), similar = new Map(files.map(file => [plain(file.name), file]));
  return path => {
    const names = namesOf(path);
    for (const name of names) if (exact.has(name)) return exact.get(name);
    for (const name of names) if (similar.has(plain(name))) return similar.get(plain(name));
    return undefined;
  };
}
