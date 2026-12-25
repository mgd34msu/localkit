// Finds tools for what someone types: exact names first, then names, file types, other words for the same
// thing, and descriptions. A word that fits no tool is read as a typing mistake.
// No page access, so Node can test it.

const SYNONYMS = [
  ['photo', 'image', 'picture', 'pic', 'jpg', 'jpeg'], ['compress', 'shrink', 'minify', 'optimize', 'optimise'],
  ['merge', 'combine', 'join'], ['split', 'separate'], ['password', 'passphrase', 'secret'],
  ['hash', 'digest', 'checksum'], ['ocr', 'scan', 'recognise', 'recognize'],
  ['video', 'movie', 'film'], ['audio', 'sound', 'mp3'], ['zip', 'archive'],
  ['spreadsheet', 'excel'], ['qr', 'barcode'], ['color', 'colour', 'palette'],
  ['font', 'typeface'], ['timer', 'countdown'], ['convert', 'transform'],
  ['remove', 'delete', 'strip', 'clean'], ['background', 'transparent'],
  ['resize', 'scale', 'thumbnail'], ['email', 'mail'], ['calendar', 'schedule'],
  ['word', 'docx'], ['powerpoint', 'pptx'], ['xlsx', 'spreadsheet'], ['subtitle', 'captions', 'srt'],
  ['watermark', 'stamp'], ['loan', 'mortgage'], ['prettify', 'beautify', 'formatter'], ['trim', 'cut', 'shorten'],
];
// Other words for something that does not go by them in names or descriptions.
const ALSO = new Map(Object.entries({ guid: ['uuid'], unzip: ['zip', 'archive'], untar: ['tar'], doc: ['word'] }));
const otherWords = word => [...(SYNONYMS.find(group => group.includes(word)) || []).filter(other => other !== word), ...(ALSO.get(word) || [])];
// Words for a tool that its name does not say: formats, units and other names. They count like words of the name.
const hashNames = ['md5', 'sha', 'sha1', 'sha256', 'sha384', 'sha512'];
const CALLED = new Map(Object.entries({
  'video-converter': ['mp4', 'webm', 'mov', 'mkv', 'matroska', 'avi'],
  'audio-converter': ['wav', 'mp3', 'flac', 'ogg', 'm4a', 'aac', 'opus', 'aiff'],
  'hash-generator': hashNames, 'file-hash': hashNames,
  'temperature-converter': ['celsius', 'fahrenheit', 'kelvin'],
  'length-converter': ['cm', 'mm', 'km', 'inch', 'inches', 'mile', 'miles'],
  'weight-converter': ['kg', 'lb', 'lbs'],
  'subnet-calculator': ['mask', 'netmask'],
  'image-combine': ['collage'],
  'image-redact': ['censor'],
  'decompress-tool': ['gzip', 'gunzip'],
  'kanban-board': ['todo'],
}));
// Everyday searches whose words say too little one by one. These tools come first for the whole search, written
// with or without spaces and hyphens, and with or without "convert" before it.
const SEARCHED = new Map(Object.entries({
  'image-convert': ['heic to jpg', 'heic to jpeg'],
  'image-compress': ['reduce image size', 'make image smaller'],
  'image-redact': ['blur face'],
  'ocr-studio': ['image to text', 'picture to text'],
  'pdf-compress': ['reduce pdf size', 'make pdf smaller'],
  'video-compress': ['reduce video size', 'make video smaller'],
  '7z-browser': ['open rar'],
  'decompress-tool': ['open gz'],
  'kanban-board': ['to-do list'],
  'data-suite': ['csv to excel', 'csv to xlsx'],
  'grid-calculator': ['8px grid'], 'spacing-calculator': ['8px grid'],
}));
// What browsers open from a field that takes image/*, audio/* or video/*.
const KINDS = {
  'image/*': ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'svg', 'ico'],
  'audio/*': ['mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac', 'weba'],
  'video/*': ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'ogv'],
};
// Words that join others. They never rule a tool out.
const JOINING = new Set(['a', 'an', 'the', 'to', 'into', 'for', 'of', 'in', 'on', 'from', 'with', 'and', 'or', 'my', 'how', '2']);

const fold = text => String(text ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
const wordsOf = text => text.match(/[\p{L}\p{N}]+/gu) || [];
const compact = text => wordsOf(text).join('');

// Which tools take which file types: Maps from extension and MIME type to tool ids.
export function fileTypeIndex(items) {
  const extensions = new Map();
  const mimes = new Map();
  for (const item of items) for (const field of item.fields || []) {
    if (field.type !== 'files' || !field.accept) continue;
    for (const token of field.accept.toLowerCase().split(',').map(part => part.trim()).filter(Boolean)) {
      const [map, key] = token.startsWith('.') ? [extensions, token.slice(1)] : [mimes, token];
      if (!map.has(key)) map.set(key, []);
      if (!map.get(key).includes(item.id)) map.get(key).push(item.id);
    }
  }
  return { extensions, mimes };
}

// Letters to add, leave out, change or swap to get from one word to the other; anything above `most` is `most + 1`.
function mistakes(from, to, most) {
  if (Math.abs(from.length - to.length) > most) return most + 1;
  let before = [];
  let last = Array.from({ length: to.length + 1 }, (_, i) => i);
  for (let i = 1; i <= from.length; i++) {
    const row = [i];
    for (let j = 1; j <= to.length; j++) {
      row[j] = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + Number(from[i - 1] !== to[j - 1]));
      if (i > 1 && j > 1 && from[i - 1] === to[j - 2] && from[i - 2] === to[j - 1]) row[j] = Math.min(row[j], before[j - 2] + 1);
    }
    if (Math.min(...row) > most) return most + 1;
    [before, last] = [last, row];
  }
  return last[to.length];
}

// Reads a query: words, "exact phrases", -left-out words, group:pdf and ext:pdf.
function parse(query) {
  const found = { phrases: [], excluded: [], groups: [], extensions: [], words: [] };
  for (const token of fold(query).match(/"[^"]+"|\S+/g) || []) {
    const [, filter, value] = token.match(/^(group|cat|ext):(.*)$/) || [];
    if (/^"[^"]+"$/.test(token)) found.phrases.push(token.slice(1, -1));
    else if (filter) { if (value.replace(/^\./, '')) found[filter === 'ext' ? 'extensions' : 'groups'].push(filter === 'ext' ? value.replace(/^\./, '') : value); }
    else if (token.startsWith('-')) { if (token.length > 1) found.excluded.push(token.slice(1)); }
    else if (/[^"&+,/|·→]/.test(token)) found.words.push(token.replaceAll('"', ''));
  }
  return found;
}

// `items` are the tools with id, name, group, description and fields; `groupName(id)` names a category.
// `opens` names one more tool per extension, for tools that have no file field.
// The returned function takes a query and gives the matching tools, the best first, or null if the query says
// nothing yet. `usage` counts how often each tool was opened, `favorites` lists ids.
export function createToolSearch(items, { groupName = id => id, opens = {} } = {}) {
  const { extensions, mimes } = fileTypeIndex(items);
  const takes = new Map([...extensions].map(([extension, ids]) => [extension, new Set(ids)]));
  const add = (extension, ids) => takes.set(extension, new Set([...(takes.get(extension) || []), ...ids]));
  for (const [mime, list] of Object.entries(KINDS)) for (const extension of list) add(extension, mimes.get(mime) || []);
  for (const [extension, id] of Object.entries(opens)) add(extension, [id]);
  const tools = items.map(item => {
    const name = fold(item.name);
    return {
      item, name, words: wordsOf(name), category: fold(groupName(item.group)),
      // The name and the id without spaces, from every word on: 'wordcount' and 'qrcode' are typed too.
      joined: [wordsOf(name), wordsOf(item.id)].flatMap(words => words.map((_, i) => words.slice(i).join(''))),
      whole: [compact(name), compact(item.id)],
      called: new Set(CALLED.get(item.id)),
      searched: new Set((SEARCHED.get(item.id) || []).map(compact)),
      text: `${name} ${item.id} ${fold(item.description)} ${fold(item.tags)} ${fold(groupName(item.group))}`,
    };
  });
  const vocabulary = new Set([...tools.flatMap(tool => [...wordsOf(tool.text), ...tool.called]), ...SYNONYMS.flat(), ...takes.keys()].filter(word => word.length > 3));

  // How well a word fits a tool by its name or description, 0 if not at all.
  function literal(tool, word, joined) {
    if (tool.name === word) return 12;
    if (tool.name.startsWith(word)) return 8;
    if (tool.called.has(word) || tool.called.has(joined)) return 7;
    if (tool.name.includes(word)) return tool.words.includes(word) ? 7 : tool.words.some(part => part.startsWith(word)) ? 6 : 4;
    if (tool.text.includes(word)) return 1;
    return joined.length < 3 ? 0 : tool.joined[0].startsWith(joined) ? 6 : tool.joined.some(rest => rest.startsWith(joined)) ? 4 : 0;
  }
  // The points of every tool for one word, 0 where it does not fit.
  function points(word) {
    const joined = word.startsWith('.') ? '' : compact(word);
    const fileType = takes.get(word.replace(/^\./, ''));
    const others = otherWords(word);
    const singular = word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : '';
    return tools.map(tool => {
      const own = literal(tool, word, joined);
      const similar = others.some(other => tool.name.includes(other)) ? 3 : others.some(other => tool.text.includes(other)) ? 2 : 0;
      // Among the tools for a file type, those named after it come first and the others stay in catalog order.
      if (fileType?.has(tool.item.id)) return own > 1 || tool.category === word ? 12 : similar === 3 ? 9 : 8;
      if (own || similar) return Math.max(own, similar) + (fileType && own > 6 ? 2 : 0);
      return singular ? Math.max(0, literal(tool, singular, singular) - 1) : 0;
    });
  }
  // The words that somebody may have meant by one that fits no tool, or by its beginning while it is being typed.
  function meant(word) {
    if (word.length < 4 || !/^[\p{L}\p{N}]+$/u.test(word)) return [];
    const most = word.length < 8 ? 1 : 2;
    const near = read => {
      const found = [...vocabulary].map(candidate => [candidate, mistakes(word, read(candidate), most)]).filter(([, count]) => count <= most);
      const least = Math.min(...found.map(([, count]) => count));
      return found.filter(([, count]) => count === least).map(([candidate]) => candidate);
    };
    const whole = near(candidate => candidate);
    return whole.length ? whole : near(candidate => candidate.slice(0, word.length));
  }

  // The points for each of these words. A pasted text can have thousands, so it ends when no tool fits those so far.
  // `kept` marks the tools that are an answer even when a word does not fit them.
  function pointsForAll(words, read, kept = []) {
    const lists = [];
    let left = tools.map((_, at) => at);
    for (const word of new Set(words)) {
      const list = read(word);
      lists.push(list);
      left = left.filter(at => list[at] || kept[at]);
      if (!left.length) break;
    }
    return lists;
  }

  return function find(query, { usage = {}, favorites = [] } = {}) {
    const { phrases, excluded, groups, extensions: wanted, words } = parse(query);
    if (!phrases.length && !excluded.length && !groups.length && !wanted.length && !words.length) return null;
    const asked = fold(query).trim().replace(/\s+/g, ' ');
    const joined = phrases.length + excluded.length + groups.length + wanted.length ? '' : compact(asked);
    const typed = words.length > 1 ? words.join(' ') : '';
    // "convert png to jpg", "photo to pdf": what comes before and after the "to".
    const turn = words.findIndex(word => word === 'to' || word === '2');
    const sides = turn > 0 && turn < words.length - 1 ? [words.slice(0, turn).filter(word => word !== 'convert'), words.slice(turn + 1)].map(side => side.flatMap(word => [word, ...otherWords(word)])) : null;
    const required = words.filter(word => !JOINING.has(word) && !(sides && word === 'convert'));
    const searched = joined.replace(/^convert/, '');
    // 3 for the tool of this very name, 2 for a tool this search is known to mean, 1 for the name without spaces.
    const exactness = tools.map(tool => tool.name === asked ? 3 : tool.searched.has(searched) ? 2 : joined && tool.whole.includes(joined) ? 1 : 0);
    const scores = pointsForAll(required.length ? required : words, word => {
      const own = points(word);
      if (own.some(Boolean)) return own;
      const parts = wordsOf(word);
      const read = parts.length > 1 ? pointsForAll(parts, points) : meant(word).map(points);
      return own.map((_, at) => parts.length > 1 ? Math.min(...read.map(list => list[at])) : Math.max(0, ...read.map(list => list[at])));
    }, exactness);
    const results = [];
    for (const [at, tool] of tools.entries()) {
      const { item, name, text } = tool;
      const exact = exactness[at];
      if (!exact) {
        if (groups.length && !groups.some(group => item.group.toLowerCase().includes(group) || tool.category.includes(group))) continue;
        if (wanted.length && !wanted.some(extension => takes.get(extension)?.has(item.id))) continue;
        if (excluded.some(word => text.includes(word)) || phrases.some(phrase => !text.includes(phrase))) continue;
      }
      let rank = phrases.reduce((sum, phrase) => sum + (name === phrase ? 12 : name.includes(phrase) ? 9 : 6), 0);
      if (!exact && scores.some(list => !list[at])) continue;
      for (const list of scores) rank += list[at];
      const parts = sides && name.split(' to ');
      if (parts?.length === 2 && sides.every((side, i) => !side.length || side.some(word => parts[i].includes(word)))) rank += 14;
      if (typed) rank += name.startsWith(typed) ? 10 : name.includes(typed) ? 6 : 0;
      rank += Math.min(Number(usage?.[item.id]) || 0, 25) * 0.4 + (favorites.includes(item.id) ? 3 : 0);
      results.push([item, exact, rank]);
    }
    return results.sort((a, b) => b[1] - a[1] || b[2] - a[2]).map(([item]) => item);
  };
}
