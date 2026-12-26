// Finds tools for what someone types. No page access, so Node can test it.
//
// How a search is answered:
// 1. Every typed word is looked for in the name of a tool, in the words that people use for it (search-words.json), in
//    the file types it takes and makes, in its description and in its category. The best of these places counts.
// 2. A word that few tools have counts much, a word that many have counts little. Words such as "the" or "online"
//    count only when nothing else was typed.
// 3. Other forms of a word ("compression") count like the word itself. Other words for the same thing ("photo"), its
//    beginning and, when nothing else fits, a typing mistake count a little less.
// 4. A tool whose name, or one of whose expressions, is just what was typed comes first.
// 5. In "x to y" tools come first that take x and make y, then those that make y, and last those that turn y into x.
//    "pdf converter" asks for the tools named after turning PDF into something else or something else into PDF, and
//    "pdf maker" for those named after turning something into PDF.
// 6. A word that does not fit costs points and rules no tool out. The list ends where the tools fit much worse than
//    the best one. Filters ("phrases", -word, group:, ext:) are strict.

// What a word counts in each place.
const NAME = 1, WORDS = 0.85, OPENS = 0.8, ID = 0.7, ABOUT = 0.45, TYPES = 0.4, CATEGORY = 0.3;
// The places of a word, as bits, and what a word in several of them counts.
const IN_NAME = 1, IN_WORDS = 2, IN_TYPES = 4, IN_ABOUT = 8, IN_CATEGORY = 16;
const SEVERAL = Array.from({ length: 32 }, (_, bits) => [1, 2, 4, 8, 16].filter(bit => bits & bit).length * 0.06 + 0.94);
// What other readings of a typed word count.
const ALIKE = 0.8, BEGINNING = 0.8, BEGINNING_INSIDE = 0.5, MISTAKE = 0.6;
// A tool is shown when it covers this much of what was typed, or half of that when no tool covers more and there is no
// filter, and this much of what the best tool covers: when one word was typed, when all words fit, and when one is missing.
const COVERED = 0.3, ONE_WORD = 0.4, ALL_WORDS = 0.5, SOME_WORDS = 0.7;
// How many are shown when no tool knows one of the words.
const MOST_WITH_UNKNOWN = 20;
// In "x to y": what a tool gets that makes y from x, what a tool covers whose file types fit, how many are shown that
// fit only by their file types, and how well a PNG tool answers "jpg".
const TURN = 0.9, BY_TYPES = 0.7, MOST_BY_TYPES = 10, SAME_KIND = 0.4;
// In "pdf converter": what a tool covers that is named after turning PDF into something or something into PDF.
const BY_CONVERTING = 0.9;
// What an everyday word counts at most, as a share of the most telling other word.
const EVERYDAY_SHARE = 0.5;
// Of a pasted text only this many words are read, and typing mistakes are looked for in shorter searches only.
const MOST_WORDS = 60, MOST_WITH_MISTAKES = 12;

// Words that people use for the same thing. A word may stand in several lines.
const ALIKE_WORDS = `photo picture image pic
frame frames
movie film video clip
sound audio music song
shrink compress reduce smaller minify minimize downsize optimize
merge join combine together concatenate concat stitch
split cut separate divide
trim cut shorten clip
delete remove strip erase
clean cleanup tidy scrub
make create generate build
view open read show display
change edit modify
edit studio
check validate verify test
find search
convert transform turn
rotate turn
resize scale
mirror flip
replace substitute
insert add
extract get
hide conceal
reorder rearrange sort order
encrypt lock
decrypt unlock
encode escape
decode unescape
identify detect guess
compare diff difference
duplicate dedupe deduplicate dupe
graph chart plot
format beautify prettify pretty tidy
calculate calculator calc compute
bulk batch many multiple mass several
spreadsheet excel xlsx
word docx doc
powerpoint pptx ppt slides
password passphrase
hash digest checksum
color colour
gray grey grayscale greyscale
invert negative
transparent transparency
background backdrop
font typeface
email mail
subtitle caption srt
stamp watermark
list table
info information metadata details
website webpage web
folder directory
timer countdown
certificate cert
qr qrcode
icon ico
tar tarball
markdown md
javascript js
typescript ts
regex regexp`;
// Forms that the rule in rootOf() does not see, by their root.
const FORMS = {
  conversion: 'convert', inversion: 'invert', removal: 'remov', reversal: 'revers', comparison: 'compar', comparator: 'compar', reduction: 'reduc', expansion: 'expand',
  recognition: 'recogniz', transcription: 'transcrib', analysis: 'analyz', pixelation: 'pixelat',
  transformation: 'transform', configuration: 'configur', installation: 'install', restoration: 'restor', adjustment: 'adjust', alignment: 'align', replacement: 'replac', enhancement: 'enhanc', measurement: 'measur',
  bigger: 'big', larger: 'larg', smaller: 'small', jpeg: 'jpg', tiff: 'tif', yml: 'yaml',
};
// Words that only look as if they had an ending.
const NO_ENDING = new Set(('number letter paper header layer user corner border order folder filter buffer server water timer poster color error mirror vector '
  + 'either other over under after never ever power super factor motor monitor author minor major browser cover character master '
  + 'offer river silver docker router printer newsletter chapter computer meter liter centimeter kilometer center tier barrier twitter discover '
  + 'string ring king thing during morning evening ping spring red bed need feed seed speed embed led hundred exceed '
  + 'banner butter matter station million guide footer customer weighted').split(' '));
// Words that say nothing about the tool.
const FILLER = new Set(('a an the my your our this that these those it its i me we you is are am be was do does did can could should will would '
  + 'how what which who whose when where why to into from of in on at by for with and or as if than then so two some any there '
  + 'have has had been being something someone thing things stuff just please need want using use used via 2 '
  + 'way free online offline tool tools app apps application program software site best simple easy quick quickly fast').split(' '));
// These say little beside the word that names the thing: "who made this photo", "make my pdf safe to send".
const EVERYDAY = new Set(('made took correct safe print printing finish finished send sending sent '
  + 'wont cant dont doesnt isnt didnt').split(' '));
// These say nothing more next to the "to" of "convert mp4 file to mp3".
const TURNING = new Set(['convert', 'converter', 'converting', 'conversion', 'file', 'files', 'change', 'turn', 'save', 'export', 'transform']);
const CONVERT = 'convert';
const OFFICE = new Set(['word', 'excel', 'powerpoint']);
const MAKING = new Set(['make', 'creat', 'generat', 'build']);
// These ask for a tool that takes many files at once.
const BATCH = new Set(['bulk', 'many', 'multiple', 'mass', 'several', 'all', 'folder', 'photos', 'images', 'pictures']);
// What browsers open from a field that takes image/*, audio/* or video/*.
const KINDS = {
  'image/*': ['jpg', 'jpeg', 'png', 'webp', 'gif', 'bmp', 'avif', 'svg', 'ico'],
  'audio/*': ['mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac', 'weba'],
  'video/*': ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'ogv'],
};

const plain = text => /^[\n\x20-\x7e]*$/.test(text);
const fold = text => {
  const written = String(text ?? '');
  return plain(written) ? written.toLowerCase() : written.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
};
// "how many words" asks for a word count, and "won't" is "wont".
const counting = text => text.replace(/n't\b/g, 'nt').replace(/\b(?:how many|number of|amount of)\b/g, 'count');
const wordsOf = text => counting(text).match(plain(text) ? /[a-z0-9]+/g : /[\p{L}\p{N}]+/gu) || [];

// The same text for all forms of a word: "resize", "resizes", "resizing", "resized" and "resizer" become "resiz".
const ENDINGS = ['ing', 'ed', 'er', 'or', 'ion'];
const roots = new Map();
function rootOf(word) {
  if (!roots.has(word)) {
    if (roots.size > 20000) roots.clear();
    roots.set(word, findRoot(word));
  }
  return roots.get(word);
}
function findRoot(word) {
  // A frame is around a photo, and frames are the pictures of a film.
  if (word.length < 4 || word === 'frames' || /[^a-z]/.test(word)) return word;
  const one = !word.endsWith('s') ? word : /(?:ss|sh|ch|x|z)es$/.test(word) ? word.slice(0, -2) : /[^aeiou]ies$/.test(word) ? `${word.slice(0, -3)}y` : /[^siu]s$/.test(word) ? word.slice(0, -1) : word;
  if (NO_ENDING.has(one)) return one;
  if (Object.hasOwn(FORMS, one)) return FORMS[one];
  // "minification" is "minify", and "analyse", "summarised" and "normalisation" are "analyze", "summarized" and "normalization".
  if (/[^aeiou]ification$/.test(one) && one !== 'certification') return `${one.slice(0, -7)}y`;
  // An authorization and an organization are more than what "authorize" and "organize" say.
  if (/^(?:author|organ)i[sz]ation$/.test(one)) return one.replace('s', 'z');
  const verb = one.match(/^([a-z]{2,}ly|[a-z]{2,}[^aeiou]i)[sz](?:e|ed|er|ing|ation)$/);
  if (verb) return `${verb[1]}z`;
  const ending = 'gdrn'.includes(one.at(-1)) ? ENDINGS.find(letters => one.endsWith(letters)) || '' : '';
  const bare = one.slice(0, one.length - ending.length).replace(/i$/, 'y');
  if (ending && bare.length > 2 && /[aeiouy]/.test(bare) && !bare.endsWith('e')) {
    if (bare.length > 3 && bare.at(-1) === bare.at(-2) && !'aeiouls'.includes(bare.at(-1))) return bare.slice(0, -1);
    return /^[^aeiou]*[aeiou][^aeiouwxy]$/.test(bare) ? `${bare}e` : bare;
  }
  // The e of "make" stays: "mod" is not "mode".
  return one.endsWith('e') && !/^[^aeiou]*[aeiou][^aeiou]e$/.test(one) ? one.slice(0, -1) : one;
}
const ALIKE_ROOTS = new Map();
for (const line of ALIKE_WORDS.split('\n')) {
  const list = line.split(' ').map(rootOf);
  for (const root of list) ALIKE_ROOTS.set(root, [...ALIKE_ROOTS.get(root) || [], ...list.filter(other => other !== root)]);
}
const TYPE_OF = new Map(Object.entries(KINDS).flatMap(([type, list]) => list.map(extension => [extension, type.slice(0, 5)])));
// Whether a word is about pictures, sound, video or PDF files.
const KIND_OF = new Map(TYPE_OF);
for (const [kind, words] of Object.entries({ image: 'photo picture image pic', audio: 'sound audio music song', video: 'movie film video', pdf: 'pdf' })) for (const word of words.split(' ')) KIND_OF.set(rootOf(word), kind);
const ONE_OF = { image: 'png', audio: 'mp3', video: 'mp4', pdf: 'pdf' };
const kindOf = word => KIND_OF.get(word) || KIND_OF.get(rootOf(word));

// Letters and a number that may be one word, such as "sha 256".
const isNumbered = (before, word) => /^[a-z]+$/.test(before) && /^\d+$/.test(word);

// Which tools take which file types: Maps from extension and MIME type to tool ids.
export function fileTypeIndex(items) {
  const extensions = new Map();
  const mimes = new Map();
  for (const item of items) for (const field of item.fields || []) {
    if (field.type !== 'files' || !field.accept) continue;
    for (const token of field.accept.toLowerCase().split(',').map(part => part.trim()).filter(Boolean)) {
      const [map, key] = token.startsWith('.') ? [extensions, token.slice(1)] : [mimes, token];
      const ids = map.get(key);
      if (!ids) map.set(key, [item.id]);
      else if (ids.at(-1) !== item.id) ids.push(item.id);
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

// The longer words that begin with this one, from a sorted list.
function beginningWith(list, word) {
  let from = 0;
  for (let to = list.length; from < to;) {
    const middle = (from + to) >> 1;
    if (list[middle] <= word) from = middle + 1; else to = middle;
  }
  let end = from;
  while (end < list.length && list[end].startsWith(word)) end++;
  return list.slice(from, end);
}

// "jpg->png", "jpg => png", "jpg > png" and "jpg → png" are read like "jpg to png". Text in quotes, tags, ">=" and ">>" stay.
const arrows = text => !/[\p{L}\p{N}]/u.test(text) ? text : text.replace(/"[^"]+"|<[^<>]*>|[-=]{1,9}>+|(?<!>)>(?![>=])|[→⇒➔➜➞➡⟶⟹]\ufe0f?/g, found => /^["<]/.test(found) ? found : ' to ');

// Reads a folded query: words, "exact phrases", -left-out words, group:pdf and ext:pdf.
function parse(query) {
  const found = { phrases: [], excluded: [], groups: [], extensions: [], words: [] };
  for (const token of query.match(/"[^"]+"|\S+/g) || []) {
    const [, filter, value] = token.match(/^(group|cat|ext):(.*)$/) || [];
    if (/^"[^"]+"$/.test(token)) found.phrases.push(token.slice(1, -1));
    else if (filter) { if (value.replace(/^\./, '')) found[filter === 'ext' ? 'extensions' : 'groups'].push(filter === 'ext' ? value.replace(/^\./, '') : value); }
    // The "-r" of "diff -r" belongs to a command.
    else if (/^-[\p{L}\p{N}]$/u.test(token)) found.words.push(token.slice(1));
    else if (token.startsWith('-')) { if (token.length > 1) /[\p{L}\p{N}]/u.test(token) ? found.excluded.push(token.slice(1)) : found.words.push(token); }
    else if (/[^"&+,/|·→]/.test(token)) found.words.push(token.replaceAll('"', ''));
  }
  return found;
}

// What comes before and after the "to" in "png to jpg", or null. "text from image" is read as "image to text", and
// the "to" of "how to" and of "add text to image" is not one.
const ADDING = /^(?:add|insert|attach|apply|put)(?:s|ing)?$/;
function sidesOf(typed) {
  const at = typed.findIndex((word, i) => i && i < typed.length - 1 && ['to', '2', 'into', 'as'].includes(word) && typed[i - 1] !== 'how' && !typed.slice(0, i).some(before => ADDING.test(before)));
  const back = typed.lastIndexOf('from');
  const sides = at > 0 ? [typed.slice(0, at), typed.slice(at + 1)] : back > 0 && back < typed.length - 1 ? [typed.slice(back + 1), typed.slice(0, back)] : null;
  const [from, to] = sides?.map(side => side.filter(word => !FILLER.has(word) && !TURNING.has(word))) || [];
  return to?.length ? { from, to, back: !(at > 0) } : null;
}

let searchWords = {};
// The content of search-words.json. Until it is given, searches are answered from names and descriptions.
export const useSearchWords = words => { searchWords = words; };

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
  // What a word counts by the number of tools that have it.
  const telling = tools => Math.log(1 + items.length / (1 + tools));
  // Whether a word names files of one type, such as "png" and "word", but not "photo" or "icon".
  const isFile = word => takes.has(word) || takes.has(rootOf(word)) || OFFICE.has(word);
  let index;

  function build(words) {
    const known = new Map(); // from every word to its tools (number, what it counts there, the places it stands in) and its expressions
    const expressions = []; // names, ids and the entries of search-words.json
    const sizes = {};
    const knownWord = word => {
      let one = known.get(word);
      if (!one) known.set(word, one = { tools: [], expressions: [], tells: 0 });
      return one;
    };
    const tools = items.map((item, at) => {
      const { words: called = [], makes = [], takes: used = [], formerly = [] } = words[item.id] || {};
      const name = fold(item.name), category = fold(groupName(item.group)), about = `${fold(item.description)} ${fold(item.tags)}`;
      const inName = wordsOf(name), inId = wordsOf(item.id), categories = [...wordsOf(category), item.group];
      const put = (word, count, place) => {
        const one = knownWord(word), { tools } = one, last = tools.length - 3;
        if (tools[last] !== at) tools.push(at, count, place);
        else {
          if (count > tools[last + 1]) tools[last + 1] = count;
          tools[last + 2] |= place;
        }
        return one;
      };
      const from = new Set(), to = new Set();
      const express = (list, count, place, named) => {
        const turn = list.indexOf('to');
        for (let i = 0; i < list.length; i++) {
          const found = put(list[i], named && TYPE_OF.has(list[i]) ? count * 0.7 : count, place).expressions;
          if (found.at(-1) !== expressions.length) found.push(expressions.length);
          if (turn > 0 && i !== turn) (i < turn ? from : to).add(rootOf(list[i]));
        }
        expressions.push({ at, count, list, isName: place === IN_NAME, tells: 0 });
      };
      const addType = (word, side) => {
        put(word, TYPES, IN_TYPES);
        side.add(rootOf(word));
        if (KIND_OF.has(word)) side.add(KIND_OF.get(word));
      };
      express(inName, NAME, IN_NAME, name.includes(' to '));
      express(inId, ID, IN_NAME);
      // All expressions in one go, which is much faster than one by one.
      let list = [];
      for (const word of counting(fold([...called, ...formerly, ''].join('\n'))).match(/[\p{L}\p{N}]+|\n/gu) || []) {
        if (word !== '\n') list.push(word);
        else { express(list, WORDS, IN_WORDS); list = []; }
      }
      for (const text of used) for (const word of wordsOf(fold(text))) addType(word, from);
      for (const text of makes) for (const word of wordsOf(fold(text))) addType(word, to);
      const told = wordsOf(about);
      for (const word of told) put(word, ABOUT, IN_ABOUT);
      for (const word of categories) put(word, CATEGORY, IN_CATEGORY);
      sizes[item.group] = (sizes[item.group] || 0) + 1;
      // For a name such as "HTML to PDF": what stands on each side, with other words for it such as "webpage".
      const adds = ADDING.test(inName[0]), sides = name.includes(' to ') && !adds ? name.split(' to ', 2).map(wordsOf) : null;
      const rootsOf = list => new Set(list.map(word => TYPE_OF.has(word) ? rootOf(word) : kindOf(word) || rootOf(word)));
      const named = sides?.map((side, i) => rootsOf([...side, ...wordsOf(fold([used, makes][i].join(' '))).filter(word => !kindOf(word))]));
      return {
        item, name, category, from, to, told, place: sizes[item.group],
        about: `${name} ${item.id} ${about} ${category}`.replaceAll(' & ', ' and '),
        adds, categories: new Set(categories.map(rootOf)),
        // "Number to Words" makes no Word files.
        named, sides: sides?.map(side => rootsOf(side.filter(word => word !== 'words'))), called: new Set(inName.map(rootOf)),
        kinds: new Set([...inName, ...inId].map(kindOf).filter(Boolean)),
        batch: inName.includes('batch'),
        whole: [inName.join(''), inId.join('')],
      };
    });
    const numbers = new Map(items.map((item, at) => [item.id, at]));
    for (const [extension, ids] of takes) {
      const one = knownWord(extension), places = new Map();
      for (let i = 0; i < one.tools.length; i += 3) places.set(one.tools[i], i);
      for (const id of ids) {
        const at = numbers.get(id), old = places.get(at), count = opens[extension] === id ? OPENS : TYPES;
        if (at === undefined) continue;
        if (old === undefined) one.tools.push(at, count, IN_TYPES);
        else {
          one.tools[old + 1] = Math.max(one.tools[old + 1], count);
          one.tools[old + 2] |= IN_TYPES;
        }
      }
    }
    // "code 128" is found by "code128" too when another tool has it as one word: a search joins what was typed in the same way.
    const together = (list, i) => i > 0 && isNumbered(list[i - 1], list[i]) && known.has(list[i - 1] + list[i]);
    const joined = [...expressions.map(({ list }, i) => [list, i]), ...tools.map(({ told }, at) => [told, -1, at])]
      .map(([list, i, at]) => [list.flatMap((word, i) => together(list, i + 1) ? [] : together(list, i) ? [list[i - 1] + word] : [word]), i, at, list.length]);
    for (const [list, i, tool, length] of joined) if (list.length < length) {
      const { at, count, isName } = expressions[i] || { at: tool, count: ABOUT };
      for (const word of new Set(list)) {
        const one = known.get(word), { tools } = one;
        let place = 0;
        while (place < tools.length && tools[place] !== at) place += 3;
        if (place === tools.length) tools.push(at, 0, 0);
        tools[place + 1] = Math.max(tools[place + 1], count);
        tools[place + 2] ||= i < 0 ? IN_ABOUT : isName ? IN_NAME : IN_WORDS;
        if (i >= 0) one.expressions.push(expressions.length);
      }
      if (i >= 0) expressions.push({ at, count, list, isName, tells: 0 });
    }
    const forms = new Map(); // from every root to its words
    for (const [word, one] of known) {
      let sum = 0;
      // A word that stands in several places of a tool counts a little more.
      for (let i = 0; i < one.tools.length; i += 3) sum += one.tools[i + 1] *= SEVERAL[one.tools[i + 2]];
      one.tells = FILLER.has(word) ? 0.15 : telling(sum);
      for (const at of one.expressions) expressions[at].tells += one.tells;
      const root = rootOf(word), list = forms.get(root);
      if (list) list.push(word); else forms.set(root, [word]);
    }
    // The words on both sides of "x to y" and the file types, by their roots.
    const sides = new Set([...takes.keys()].map(rootOf));
    for (const { from, to } of tools) for (const side of [from, to]) for (const root of side) sides.add(root);
    for (const tool of tools) tool.early = 1 - tool.place / sizes[tool.item.group];
    // Sorted, to find all words with one beginning quickly.
    return { words, known, forms, tools, expressions, sides, sorted: [...known.keys()].sort(), pairs: null };
  }

  // Two words of a name or an expression that were typed as one, such as "wordcount". Few searches need them.
  function pairsWith(word) {
    const { known, expressions } = index;
    if (!index.pairs) {
      index.pairs = new Map();
      expressions.forEach(({ at, count, list }, expression) => list.forEach((second, i) => {
        const pair = list[i - 1] + second;
        if (!i || FILLER.has(second) || FILLER.has(list[i - 1]) || known.has(pair)) return;
        if (!index.pairs.has(pair)) index.pairs.set(pair, { tools: [], expressions: [], tells: telling(1) });
        const one = index.pairs.get(pair);
        one.expressions.push(expression);
        if (one.tools.at(-3) !== at) one.tools.push(at, count, 0);
      }));
    }
    return [...index.pairs.keys()].filter(pair => pair.startsWith(word));
  }

  // The known words, or those with a beginning, that differ least from a word, by up to `least` letters.
  function nearest(word, least, beginning = false) {
    let near = [];
    for (const other of index.sorted) {
      if (other.length < 4) continue;
      const count = mistakes(word, beginning ? other.slice(0, word.length) : other, least);
      if (count < least) [least, near] = [count, []];
      if (count === least) near.push(other);
    }
    return near;
  }

  // Several words that were typed as one, such as "csvtoexcel": the fewest known words that make it up, or null.
  function apart(word) {
    const { known, sorted, sides } = index;
    // "heictopng", "jpg2pdf" and "mp42gif" name two file types. While the second one is typed, its beginning will do.
    const between = [...word.slice(0, 40).matchAll(/(?=(to|2))/g)].map(({ index: at, 1: middle }) => [word.slice(0, at), 'to', word.slice(at + middle.length)]).filter(([from]) => from.length > 1 && sides.has(rootOf(from)));
    const both = between.find(([, , to]) => to.length > 1 && sides.has(rootOf(to)));
    if (both) return both;
    if (word.length < 4 || known.has(word) || index.forms.has(rootOf(word)) || beginningWith(sorted, word).length || pairsWith(word).length) return null;
    const growing = between.find(([, , to]) => beginningWith(sorted, to).some(other => sides.has(rootOf(other))));
    if (growing) return growing;
    if (word.length < 6 || nearest(word, 1).length) return null;
    const best = [[]];
    for (let end = 2; end <= word.length; end++) for (let from = Math.max(0, end - 12); from <= end - 2; from++) {
      const part = word.slice(from, end);
      if (best[from]?.length < Math.min(4, best[end]?.length ?? 5) && (part.length > 2 && known.has(part) || part === 'to' || part === 'do' || end === word.length && from > 3 && beginningWith(sorted, part).length)) best[end] = [...best[from], part];
    }
    return best[word.length] || null;
  }

  // The words of the index that a typed word may stand for, and what they count then.
  function readings(word, before, after, typed) {
    const { known, forms, sorted } = index, found = new Map(), root = rootOf(word);
    const read = (other, count) => { if ((known.has(other) || index.pairs?.has(other)) && !(found.get(other) >= count)) found.set(other, count); };
    read(word, 1);
    for (const other of forms.get(root) || []) read(other, 1);
    for (const joined of [before + word, word + after]) if (joined !== word && joined.length > 4) for (const other of forms.get(rootOf(joined)) || []) read(other, 0.95);
    for (const like of ALIKE_ROOTS.get(root) || []) for (const other of forms.get(like) || []) read(other, ALIKE);
    // The last word may still be growing.
    const whole = found.size > 0;
    if (!after || word.length > 2 && !whole) {
      const count = after || whole ? BEGINNING_INSIDE : BEGINNING;
      const longer = beginningWith(sorted, word);
      for (const other of whole || longer.length || word.length < 4 ? longer : pairsWith(word)) read(other, count - 0.01 * Math.min(10, other.length - word.length));
    }
    if (found.size || word.length < 4 || typed.length > MOST_WITH_MISTAKES || /[^\p{L}]/u.test(word)) return found;
    // A typing mistake, in the whole word or in its beginning.
    const most = word.length < 8 ? 1 : 2, near = nearest(word, most);
    for (const other of near.length ? near : nearest(word, most, true)) read(other, MISTAKE);
    return found;
  }

  return function find(query, { usage = {}, favorites = [] } = {}) {
    const asked = arrows(fold(query)).trim().replace(/\s+/g, ' ');
    const { phrases, excluded, groups, extensions: wanted, words } = parse(asked);
    const filtered = phrases.length + excluded.length + groups.length + wanted.length > 0;
    if (!filtered && !words.length) return null;
    if (index?.words !== searchWords) index = build(searchWords);
    const { known, tools, expressions } = index;
    const sentence = asked.replaceAll(' & ', ' and '), typed = [];
    const read = wordsOf(words.slice(0, MOST_WORDS).join(' ')).slice(0, MOST_WORDS);
    for (const word of read) {
      // "sha 256" is sha256, and "to do" is todo, but not in "how to do".
      const before = typed.at(-1), joined = before + word;
      if (before && known.has(joined) && (isNumbered(before, word) || joined === 'todo' && typed.at(-2) !== 'how')) typed.splice(-1, 1, joined);
      else typed.push(...read.length <= MOST_WITH_MISTAKES && apart(word) || [word]);
    }
    // A question mark or an emoji is no word that a tool could have, but "." may become ".mov".
    if (!filtered && !typed.length) return /^\*?\.?$/.test(asked) ? null : [];
    const together = filtered || read.length === MOST_WORDS ? '' : typed.join('');
    const turn = sidesOf(typed);
    // The "pdf" of "pdf converter", "convert pdf files" and "pdf conversion".
    const wantsMade = !turn && typed.some(word => MAKING.has(rootOf(word)));
    const what = turn || !wantsMade && !typed.some(word => rootOf(word) === CONVERT) ? [] : [...new Set(typed)].filter(word => !FILLER.has(word) && !TURNING.has(word) && !MAKING.has(rootOf(word)));
    const subject = what.length === 1 && (!wantsMade || isFile(what[0])) ? what : [], making = wantsMade && subject.length > 0;
    const idle = word => FILLER.has(word) || Boolean(turn) && TURNING.has(word) || subject.length > 0 && /^files?$/.test(word);
    const own = [...new Set(typed)], main = own.filter(word => !idle(word));
    const plainly = main.every(word => EVERYDAY.has(word));
    const kinds = new Set(main.map(kindOf).filter(Boolean));

    // What each tool covers of the words, how many of them it has, and how well its best expression fits. `itsOwn` holds the
    // tools with an expression that is just what was typed: they lose nothing by how "x to y" and "x converter" are read.
    const covered = new Float64Array(tools.length), has = new Float64Array(tools.length), said = new Float64Array(tools.length);
    const fits = new Float64Array(expressions.length), filled = new Float64Array(expressions.length);
    const readAs = new Map(), touched = new Set();
    let total = 0, unknown = false, highest = 0;
    // Everyday words come last, when it is known what the others tell.
    for (const word of plainly ? own : own.toSorted((a, b) => EVERYDAY.has(a) - EVERYDAY.has(b))) {
      const counts = !main.length || !idle(word), at = typed.indexOf(word);
      const found = counts ? readings(word, typed[at - 1] || '', typed[at + 1] || '', typed) : new Map(known.has(word) ? [[word, 1]] : []);
      readAs.set(word, found);
      unknown ||= counts && !found.size;
      const inTools = new Map(), inExpressions = new Map();
      for (const [other, count] of found) {
        const one = known.get(other) || index.pairs.get(other);
        if (counts) for (let i = 0; i < one.tools.length; i += 3) {
          const [tool, here] = [one.tools[i], one.tools[i + 1] * count];
          if (!(inTools.get(tool) >= here)) inTools.set(tool, here);
        }
        for (const expression of one.expressions) {
          const best = inExpressions.get(expression);
          if (!best || best[0] * best[1] < count * one.tells) inExpressions.set(expression, [count, one.tells]);
        }
      }
      let sum = 0;
      for (const count of inTools.values()) sum += count;
      const tells = !counts ? 0 : Math.min(found.size ? telling(sum) : telling(0) / 2, EVERYDAY.has(word) && !plainly ? EVERYDAY_SHARE * highest : Infinity);
      highest = Math.max(highest, tells);
      total += tells;
      for (const [tool, count] of inTools) { covered[tool] += tells * count; has[tool] += tells; }
      for (const [expression, [count, share]] of inExpressions) { fits[expression] += tells * count; filled[expression] += share * count; touched.add(expression); }
    }
    const sentences = typed.some(idle), itsOwn = new Set(), rootsTyped = typed.map(rootOf);
    for (const at of touched) {
      const one = expressions[at], share = Math.min(1, filled[at] / one.tells);
      // A name with one more word such as "Generator" is still what was typed.
      // "what hash is this" is told from "hash" only by words that say nothing.
      const same = sentences && one.list.length === typed.length && one.list.every((word, i) => word === typed[i]);
      if (one.list.length === typed.length && one.list.every((word, i) => rootOf(word) === rootsTyped[i])) itsOwn.add(one.at);
      said[one.at] = Math.max(said[one.at], one.count * fits[at] / (total || 1) * (one.isName ? Math.sqrt(share) : share) + (same ? 0.15 : 0));
    }
    // How well the words of one side of a "to" fit what a tool makes or takes. The files that it opens count too.
    const [from, to, either] = [turn?.from || [], turn?.to || [], subject].map(side => side.map(word => {
      const counts = new Map();
      for (const [other, count] of readAs.get(word)) counts.set(rootOf(other), Math.max(count, counts.get(rootOf(other)) || 0));
      // A tool that makes PNG files is a good answer to "photos", and only a fair one to "jpg".
      const kind = kindOf(word);
      if (kind && !counts.has(kind)) counts.set(kind, TYPE_OF.has(word) ? SAME_KIND : 0.9);
      return [...counts].map(([root, count]) => ({ root, count, files: takes.get(root) || takes.get(ONE_OF[KIND_OF.get(root)]) }));
    }));
    const sideFits = (side, set, id) => {
      let sum = 0;
      for (const roots of side) {
        let best = 0;
        for (const { root, count, files } of roots) if (count > best && (set.has(root) || id && files?.has(id))) best = count;
        sum += best;
      }
      return sum / (side.length || 1);
    };

    // For "x to y": the points of a tool that makes y this well and opens x this well, whether it is named after
    // turning x into y, and whether it turns y into something else.
    const direction = (tool, makes, opens) => {
      const way = TURN * (!from.length ? makes : turn.back ? opens * (1 + 3 * makes) / 4 : makes * (1 + opens) / 2) - (makes ? 0 : 0.2);
      if (tool.adds) return { way: way - 0.3, wrongWay: false, turns: false };
      if (!tool.named) {
        const wrongWay = from.length > 0 && sideFits(to, tool.from, tool.item.id) * sideFits(from, tool.to) > makes * opens + 0.3;
        const makesSource = turn.from.some((word, i) => tool.to.has(rootOf(word)) && !sideFits([from[i]], tool.from, tool.item.id));
        return { way: way - (wrongWay || makesSource ? 0.25 : 0), wrongWay, turns: false };
      }
      // "SVG to PNG" is no answer to "png to svg", and "HTML to PDF" none to "pdf to web page".
      const [source, target] = tool.named, made = sideFits(to, target);
      if (sideFits(to, source) > made || sideFits(from, target) > Math.max(made, sideFits(from, source))) return { way: way - 1, wrongWay: true, turns: false };
      // "WebP to JPG" is a poor answer to "pdf to jpg" and to "webp to png", and "PDF to JPG" one to "convert to jpg".
      // "GIF to Frames" does not say in its name that it makes pictures.
      if (makes > SAME_KIND && ![...target].some(kindOf) && sideFits(from, source)) return { way: way + 0.1, wrongWay: false, turns: true };
      const kind = kindOf(turn.to[0]), fits = from.length ? sideFits(from, source) > 0 : kind === 'pdf' || [...source].some(word => kindOf(word) === kind);
      const turns = fits && made > SAME_KIND;
      return { way: way + (!turns ? -0.3 : from.length ? 0.1 : 0), wrongWay: false, turns: turns && from.length > 0 };
    };

    // For "pdf converter": how well one side of names such as "PDF to Text" fits, and for "pdf maker" the second one. What a
    // tool makes besides does not count: PDF to JPG hands out many pages as a ZIP file, but is no ZIP converter.
    const converting = tools.map(({ sides }) => subject.length && sides ? Math.max(...(making ? sides.slice(1) : sides).map(side => sideFits(either, side))) : 0);
    const converted = converting.some(count => count > SAME_KIND);
    const results = [];
    let most = 0;
    for (const [at, tool] of tools.entries()) {
      const { item, name, about } = tool;
      const exact = name === asked ? 2 : together && tool.whole.includes(together) ? 1 : 0;
      if (!exact) {
        if (groups.length && !groups.some(group => item.group.toLowerCase().includes(group) || tool.category.includes(group))) continue;
        if (wanted.length && !wanted.some(extension => takes.get(extension)?.has(item.id))) continue;
        if (excluded.some(word => about.includes(word)) || phrases.some(phrase => !about.includes(phrase.replaceAll(' & ', ' and ')))) continue;
      }
      // One word that is a category or a file type lists all tools of it.
      const listed = main.length === 1 && (tool.categories.has(rootOf(main[0])) || takes.get(main[0])?.has(item.id));
      const makes = turn ? sideFits(to, tool.to) : 0, opens = turn ? sideFits(from, tool.from, item.id) : 0;
      const byTypes = makes && opens ? BY_TYPES * (makes + opens) / 2 : 0, byWords = total ? covered[at] / total : 1;
      const converts = converting[at];
      const cover = Math.max(byWords, byTypes, converts > SAME_KIND ? BY_CONVERTING * converts : 0);
      if (!exact && !listed && cover < COVERED / 2) continue;
      let rank = cover + 0.7 * said[at], wrongWay = false, turns = false;
      if (turn) {
        let way;
        ({ way, wrongWay, turns } = direction(tool, makes, opens));
        rank += itsOwn.has(at) ? Math.max(way, 0) : way;
      } else if (converts > SAME_KIND) rank += (making ? 0.45 : 0.3) * converts;
      // "GIF Maker" and "Create ZIP" say it in their names. "Markdown Table Generator" makes only a part, and "PDF Booklet Maker" one kind.
      else if (making && tool.called.has(rootOf(subject[0]))) {
        const roots = [...tool.called], at = roots.indexOf(rootOf(subject[0]));
        rank += MAKING.has(roots[at - 1]) || MAKING.has(roots[at + 1]) ? 0.45 : roots.some(root => MAKING.has(root)) ? 0.2 : 0;
      // "JSON generator" is another word for Mock Data Generator.
      } else if (making && itsOwn.has(at)) rank += 0.45;
      else if (tool.named && !making) rank -= 0.05;
      // "Image Converter" is an answer to "jpg converter". "Base64 File Converter" also takes PDF files, but is none to "pdf converter".
      else if (converted && !making) {
        if (itsOwn.has(at)) rank += 0.4;
        else if (either[0].some(({ root }) => tool.called.has(root) || tool.kinds.has(root))) rank += tool.called.has(CONVERT) ? 0.4 : 0;
        else if (!takes.get(subject[0])?.has(item.id)) rank -= 0.3;
      }
      // Something for videos is not for photos.
      if (kinds.size && tool.kinds.size && ![...kinds].some(kind => tool.kinds.has(kind))) rank -= 0.2;
      // "text diff" is another word for Diff Checker. "PDF Text Diff" is only for the files in its name, which nobody typed.
      else if (!kinds.size && typed.length > 1 && itsOwn.size && !itsOwn.has(at) && tool.kinds.size) rank -= 0.3;
      if (typed.length > 1 && about.includes(sentence)) rank += 0.2;
      for (const phrase of phrases) rank += name === phrase ? 2 : name.includes(phrase) ? 1.5 : 1;
      // Tools for many files at once are for those who ask for them.
      if (tool.batch && !readAs.has('batch') && !main.some(word => BATCH.has(word))) rank -= 0.1;
      // The first tools of a category are the everyday ones.
      if (main.length === 1) rank += (tool.categories.has(rootOf(main[0])) ? 0.5 : 0.05) * tool.early;
      rank += Math.min(Number(usage?.[item.id]) || 0, 25) * 0.004 + (favorites.includes(item.id) ? 0.05 : 0);
      if (cover > most && !wrongWay) most = cover;
      const least = main.length < 2 ? ONE_WORD : !turn && has[at] > 0.99 * total ? ALL_WORDS : SOME_WORDS;
      results.push({ item, exact, rank, cover, least, byTypes: byTypes > byWords, stays: exact || listed || turns });
    }
    let byTypes = 0;
    const enough = main.length > 1 && (filtered || most >= COVERED) ? COVERED : 0;
    return results.filter(({ stays, cover, least }) => stays || cover >= Math.max(most * least, enough)).sort((a, b) => b.exact - a.exact || b.rank - a.rank)
      .filter(found => found.stays || !found.byTypes || ++byTypes <= MOST_BY_TYPES).slice(0, unknown ? MOST_WITH_UNKNOWN : undefined).map(({ item }) => item);
  };
}
