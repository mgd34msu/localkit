// Lists of SHA-256 checksums, as written by sha256sum ("<checksum>  <name>") and by BSD and OpenSSL
// ("SHA256 (<name>) = <checksum>").

// sha256sum begins a line with a backslash when the name holds a line break or a backslash.
const signs = { '\\': '\\\\', '\n': '\\n', '\r': '\\r' };
export const manifestLine = (hash, name) => /[\\\n\r]/.test(name) ? `\\${hash}  ${name.replace(/[\\\n\r]/g, char => signs[char])}` : `${hash}  ${name}`;
// Behind the checksum stand a space, a second space or "*", and the name exactly as it is. Other lists have one space or a tab.
export function readManifest(text) {
  const entries = [];
  let skipped = 0;
  for (const line of text.split(/\r\n?|\n/).map(line => line.trimStart())) {
    if (!line || line.startsWith('#')) continue;
    const plain = line.match(/^(\\?)([\da-f]{64})(?: [ *]|\s+(?=\S))(.+)$/is), tagged = line.match(/^(\\?)SHA(?:2-)?256 ?\((.+)\) ?= ?([\da-f]{64})\s*$/is);
    if (!plain && !tagged) { skipped++; continue; }
    const [escaped, name, hash] = plain ? [plain[1], plain[3], plain[2]] : tagged.slice(1);
    entries.push({ name: escaped ? name.replace(/\\([\\nr])/g, (_, char) => ({ n: '\n', r: '\r' })[char] || char) : name, hash: hash.toLowerCase() });
  }
  return { entries, skipped };
}
const cleanPath = path => path.replaceAll('\\', '/').replace(/^(?:\.\/)+/, '');
// The paths in the list, written as the files have them. An accented letter can be one character or a letter and a mark, and
// lists that were aligned or pasted have more spaces than belong to the name. If two names differ only by this, they are
// different files, so then each counts only as it is written. Returns { listed, chosen }, both cleaned.
function samePaths(names, files) {
  const listed = names.map(cleanPath), chosen = files.map(cleanPath), forms = new Map(), apart = new Set();
  for (const paths of [listed, chosen]) {
    forms.clear();
    for (const path of paths) {
      const form = path.normalize('NFC'), other = forms.get(form);
      if (other === undefined) forms.set(form, path);
      else if (other !== path) for (const part of form.split('/')) apart.add(part);
    }
  }
  const oneForm = path => /^[\x00-\x7f]*$/.test(path) ? path : path.split('/').map(part => apart.has(part.normalize('NFC')) ? part : part.normalize('NFC')).join('/');
  const own = chosen.map(oneForm), wanted = listed.map(oneForm);
  const parts = new Set(own.flatMap(path => path.split('/'))), taken = new Map(wanted.map(path => [path, path]));
  return { chosen: own, listed: wanted.map(path => {
    let tidy = path;
    if (!parts.has(path.split('/').at(-1))) tidy = tidy.trimEnd();
    if (!parts.has(path.split('/')[0])) tidy = cleanPath(tidy.replace(/^\s*\*?/, ''));
    if ((taken.get(tidy) ?? path) !== path) return path;
    taken.set(tidy, path);
    return tidy;
  }) };
}
// Positions in a path at which the name of a folder or file begins.
function starts(path) {
  const found = [0];
  for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) found.push(at + 1);
  return found;
}
// Finds the folder that the list describes. Returns { front, cut, most, guess }: files are found under `front` +
// the path in the list without its first `cut` characters. `most` is 0 when no entry fits. `guess` says that only the names of
// a few files speak for the place. The folder is
// the chosen one itself or the one around it, also with another name than in the list, because copies
// often have one. A folder further down counts only when more than twice as many entries fit there: a list
// is usually for the whole folder, and an equal copy further down must not stand in for a missing file.
function placeOf(root, paths, wanted, common) {
  const here = new Set(paths), fits = new Map([['', 0], [root, 0]]);
  for (const path of paths) for (const at of starts(path)) if (wanted.has(path.slice(at))) fits.set(path.slice(0, at), (fits.get(path.slice(0, at)) || 0) + 1);
  // A list made beside the folder has the folder's name in every path that belongs to it.
  const inside = fits.get(root) - fits.get('') || (common === null || [...wanted].every(path => path.startsWith(root)) ? 0 : fits.get(root));
  let front = inside > 0 ? root : '', cut = 0, most = fits.get(front);
  for (const at of starts(common || '').slice(1)) {
    let count = 0;
    for (const path of wanted) if (here.has(root + path.slice(at))) count++;
    if (count > most) [front, cut, most] = [root, at, count];
  }
  most *= 2;
  for (const [path, count] of fits) if (path.length > root.length && (count > most || (count === most && front.length > root.length && path.length < front.length))) [front, cut, most] = [path, 0, count];
  // A copy of the folder often has another name. More folders that differ are only plausible when the last one has the same name.
  const left = cut ? common.slice(0, cut) : '';
  const isBelow = front.length > root.length, isFar = isBelow || (starts(left).length > 2 && !left.endsWith('/' + root));
  // Where most files of the list and of the folder have each other's names, it is a copy, even if every file in it differs.
  const fitting = isBelow ? most : most / 2, isCopy = fitting * 2 > Math.max(wanted.size, paths.filter(path => path.startsWith(front)).length);
  return { front, cut, most, guess: isFar && !isCopy };
}
// Returns `find`, a function that gives { far, files, named } for a path in the list: the files that it can mean,
// the number of folders by which the two paths differ, and whether another entry names these files exactly. `guessed` holds
// for each file in a guessed place an object for that place.
function fileFinder(entries, files, filePaths) {
  const wanted = new Set(entries), roots = new Map(), places = new Map(), whole = new Map(), guessed = new Map();
  const add = (map, path, file, far) => {
    const group = map.get(path);
    if (!group || far < group.far) map.set(path, { far, files: [file] });
    else if (far === group.far) group.files.push(file);
  };
  for (const [i, file] of files.entries()) {
    const path = filePaths[i], root = path.slice(0, path.indexOf('/') + 1);
    if (!roots.has(root)) roots.set(root, []);
    roots.get(root).push({ file, path });
  }
  // The folders that all entries begin with, or null when more than one folder was chosen: then the names
  // of the folders say where they belong.
  let common = null;
  if (roots.size === 1 && !roots.has('')) {
    common = entries[0].slice(0, entries[0].lastIndexOf('/') + 1);
    for (const path of entries) while (!path.startsWith(common)) common = common.slice(0, common.slice(0, -1).lastIndexOf('/') + 1);
  }
  let left = 0;
  for (const [root, inside] of roots) {
    const place = root ? placeOf(root, inside.map(({ path }) => path), wanted, common) : { front: '', cut: 0, most: 0 };
    const { front, cut, most } = place;
    left = cut;
    for (const { file, path } of inside) {
      if (place.guess) guessed.set(file, place);
      if (path.startsWith(front)) add(places, path.slice(front.length), file, starts(front).length - 1);
      if (!most) add(whole, path, file, 0);
    }
  }
  const find = path => {
    const found = places.get(path.slice(left));
    if (found || left) return found;
    // Files are often chosen without all the folders that the list names. A file in a folder that is an
    // entry of its own cannot be meant here.
    for (const [far, at] of starts(path).entries()) {
      const rest = path.slice(at), shorter = at && whole.get(rest);
      if (shorter && !(rest.includes('/') && wanted.has(rest))) return { far, files: shorter.files, named: wanted.has(rest) };
    }
  };
  return { find, guessed };
}
// Compares files with the entries of a list. Each file counts for one path in the list only: the one
// that fits its own path best. Returns { name, hash, actual, status } with the status 'OK', 'Mismatch'
// or 'Missing'. `namesake` is the path of a file elsewhere that shares only its name with a missing one.
export async function checkManifest(entries, files, hashOf) {
  const { listed: paths, chosen: filePaths } = samePaths(entries.map(entry => entry.name), files.map(file => file.webkitRelativePath || file.name));
  const { find, guessed } = fileFinder(paths, files, filePaths);
  const rows = entries.map(({ name, hash }, i) => ({ name, hash, path: paths[i], ...find(paths[i]) }));
  const hashes = new Map(), groups = new Map(), used = new Set(), done = new Map();
  for (const { files: chosen } of rows) {
    if (!chosen || groups.has(chosen)) continue;
    const byHash = new Map();
    for (const file of chosen) {
      if (!hashes.has(file)) hashes.set(file, await hashOf(file));
      const equal = byHash.get(hashes.get(file));
      if (equal) equal.push(file);
      else byHash.set(hashes.get(file), [file]);
    }
    groups.set(chosen, byHash);
  }
  for (const row of [...rows].sort((a, b) => (a.far ?? 0) - (b.far ?? 0))) {
    // The same path with the same checksum can be in a list twice.
    const key = `${row.hash} ${row.path}`;
    if (!done.has(key)) {
      const equal = groups.get(row.files)?.get(row.hash);
      while (equal?.length && used.has(equal.at(-1))) equal.pop();
      const file = equal?.pop();
      if (file) { used.add(file); done.set(row.path, file); }
      done.set(key, file);
    }
    row.file = done.get(key);
  }
  // A file that is correct for another entry does not count as a wrong copy of this one, except for a
  // second entry with the same path. The first wrong copy belongs to the entry that names it exactly.
  const unused = new Map(), proven = new Set([...used].map(file => guessed.get(file)));
  return rows.map(({ name, hash, path, files: chosen, named, file }) => {
    if (file) return { name, hash, actual: hash, status: 'OK' };
    if (chosen && !unused.has(chosen)) unused.set(chosen, chosen.filter(other => !used.has(other)));
    const wrong = unused.get(chosen)?.[named ? 1 : 0] || done.get(path);
    if (!wrong) return { name, hash, actual: '', status: 'Missing' };
    // In a guessed place where no file has the right contents, the same name can be chance.
    if (guessed.has(wrong) && !proven.has(guessed.get(wrong))) return { name, hash, actual: '', status: 'Missing', namesake: wrong.webkitRelativePath || wrong.name };
    return { name, hash, actual: hashes.get(wrong), status: 'Mismatch' };
  });
}
