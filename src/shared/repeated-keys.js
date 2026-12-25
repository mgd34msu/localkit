// Finds keys that an object in JSON text has more than once. JSON.parse keeps the last value of such a key and says
// nothing about the others. No page access.

// A key that nobody could see stands in quotes: "", " " or "\u200b".
const short = name => /^[\s\p{C}]*$/u.test(name) ? JSON.stringify(name.slice(0, 60)).replace(/[^ -~]/g, sign => '\\u' + sign.charCodeAt(0).toString(16).padStart(4, '0')) : name.length > 60 ? name.slice(0, 60) + '…' : name;
// The repeated keys of valid JSON, or of JSON Lines, each with its place: user.id, or items[].id in any object of a list.
export function repeatedKeys(text) {
  const found = new Set(), outer = [], mark = /["{}[\]]/g, colon = /[ \t\r\n]*:/y;
  // The object or list being read: its keys, or null for a list, and the key whose value comes now.
  let level = null;
  const place = () => {
    let path = '';
    for (const { keys, key } of [...outer.slice(1), level]) path += keys ? (path && '.') + short(key) : '[]';
    return path;
  };
  // Comparing with a few keys takes less time than a Set.
  const seen = ({ keys }, key) => {
    if (keys instanceof Set) return keys.size === keys.add(key).size;
    if (keys.includes(key)) return true;
    if (keys.push(key) > 16) level.keys = new Set(keys);
    return false;
  };
  while (mark.test(text)) {
    const from = mark.lastIndex, sign = text[from - 1];
    if (sign === '{' || sign === '[') {
      outer.push(level);
      level = { keys: sign === '{' ? [] : null, key: '' };
    } else if (sign !== '"') level = outer.pop() ?? null;
    else {
      let end = from - 1;
      for (let slashes = 1; slashes % 2;) {
        end = text.indexOf('"', end + 1);
        if (end < 0) return [...found];
        slashes = 0;
        while (text[end - 1 - slashes] === '\\') slashes++;
      }
      mark.lastIndex = colon.lastIndex = end + 1;
      if (!level?.keys || !colon.test(text)) continue;
      const written = text.slice(from, end), key = written.includes('\\') ? JSON.parse(`"${written}"`) : written;
      level.key = key;
      if (seen(level, key)) found.add(place());
    }
  }
  return [...found];
}
/** Adds such a sentence to a result, which may be a text. `label` names the text where there are several. */
export function addRepeatedNote(result, text, { kept, label = '' } = {}) {
  const note = repeatedNote(text, kept);
  if (!note) return result;
  const parts = typeof result === 'string' ? { text: result } : result;
  return { ...parts, note: [label + note, parts.note].filter(Boolean).join(' ') };
}
/** A sentence about these keys, or ''. */
export function repeatedNote(text, result = 'Only the last value of each was kept.') {
  const names = repeatedKeys(text);
  if (!names.length) return '';
  return `${names.length === 1 ? 'This key appears' : 'These keys appear'} more than once in the same object: ${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}. ${names.length === 1 ? result.replace(' of each', '') : result}`;
}
