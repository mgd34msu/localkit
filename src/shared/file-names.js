// File names: parts, and names that do not repeat.

// "a/b/photo.tar.gz" gives { folder: 'a/b/', stem: 'photo', extension: '.tar.gz' }. Names such as
// ".gitignore" and "v1.2 notes" have no extension.
export function splitName(path) {
  const folder = path.slice(0, path.lastIndexOf('/') + 1), name = path.slice(folder.length);
  const found = name.match(/(?:\.tar)?\.[^.\s]+$/i);
  const extension = found && !/^\.*$/.test(name.slice(0, found.index)) ? found[0] : '';
  return { folder, stem: name.slice(0, name.length - extension.length), extension };
}
// Gives a repeated name a number in front of its extension: photo.jpg, photo-2.jpg. The first one keeps its name, and no
// number leads to a name that is in the list already. With ignoreCase, a.csv and A.csv count as the same, as they do on
// Windows and macOS. An é of one or of two characters is always the same.
export function uniqueNames(names, { ignoreCase = false } = {}) {
  const key = name => ignoreCase ? name.normalize('NFC').toLowerCase() : name.normalize('NFC');
  const taken = new Set(names.map(key)), used = new Set(), numbers = new Map();
  return names.map(name => {
    const wanted = key(name);
    if (!used.has(wanted)) { used.add(wanted); return name; }
    const { folder, stem, extension } = splitName(name);
    let number = numbers.get(wanted) || 1, result;
    do result = `${folder}${stem}-${++number}${extension}`; while (taken.has(key(result)));
    numbers.set(wanted, number);
    taken.add(key(result));
    return result;
  });
}
/**
 * Returns a function that gives a name back as it is, or with a number behind it when isTaken(name) is true: name_2, name_3. It
 * remembers how far it has counted for each name, so that the thousandth equal name does not begin at 2 again. What is taken
 * once has to stay taken. Names with the same `key` are counted together.
 */
export function nameCounter({ first = 2, write = (name, number) => `${name}_${number}` } = {}) {
  const next = new Map();
  return (name, isTaken, key = name) => {
    if (!isTaken(name)) return name;
    let number = next.get(key) ?? first, free;
    do free = write(name, number++); while (isTaken(free));
    next.set(key, number);
    return free;
  };
}
// Paths of files inside the one folder that all of them come from, without the name of that folder.
// Returns null when they come from several folders or were chosen one by one.
export function pathsInFolder(files) {
  const parts = files.map(file => (file.webkitRelativePath || '').split('/'));
  return files.length && parts.every(path => path.length > 1 && path[0] === parts[0][0]) ? parts.map(path => path.slice(1).join('/')) : null;
}
