// Finds repeated keys in YAML. The yaml package compares each key of a mapping with every other key, which takes seconds
// for some thousand keys. Here each key is looked up in a Set after reading with { uniqueKeys: false }, and the errors
// are the same: "Map keys must be unique at line 3, column 1", with that line below.
import { emptyObject } from './key-order.js';

// 1 is a BigInt while reading and 1.0 is not, but both give the key "1". A list, a mapping, an alias and "not a number"
// equal nothing else.
const keyValue = value => typeof value === 'number' && Number.isInteger(value) ? BigInt(value) : value;
export function addRepeatedKeys({ visit, isScalar, YAMLParseError }, documents, source, lineCounter) {
  for (const document of documents) {
    const found = [];
    visit(document, {
      Map(_, { items }) {
        const seen = new Set();
        for (const { key } of items) {
          if (!isScalar(key) || Number.isNaN(key.value)) continue;
          const value = keyValue(key.value);
          if (seen.has(value)) found.push(new YAMLParseError([key.range[0], key.range[0] + 1], 'DUPLICATE_KEY', 'Map keys must be unique'));
          seen.add(value);
        }
      },
    });
    const { errors } = document;
    let at = 0;
    for (const error of found.sort((a, b) => a.pos[0] - b.pos[0])) {
      pointOut(error, source, lineCounter);
      while (at < errors.length && errors[at].pos[0] <= error.pos[0]) at++;
      errors.splice(at++, 0, error);
    }
  }
}
// Makes toJS() keep the order of keys such as 200, which would otherwise come before all others.
export function keepKeyOrder({ visit, isScalar, YAMLMap }, document) {
  const { toJSON } = YAMLMap.prototype, isPlain = key => isScalar(key) && typeof key.value === 'string' && key.value !== '<<' && !/^\d+$/.test(key.value);
  class Ordered { constructor() { return emptyObject(undefined, Object.prototype); } }
  visit(document, {
    Map(_, node) {
      // An alias or a merged mapping can bring in such a key too.
      if (node.toJSON !== toJSON || node.items.every(({ key }) => isPlain(key))) return;
      node.toJSON = function (_, context, type) { return toJSON.call(this, _, context, type ?? (context?.mapAsMap ? undefined : Ordered)); };
    },
  });
}
// Adds the place to a message as the yaml package does. A long line is cut to 80 characters around the place.
function pointOut(error, source, lineCounter) {
  error.linePos = error.pos.map(position => lineCounter.linePos(position));
  const [{ line, col }] = error.linePos, start = lineCounter.lineStarts;
  error.message += ` at line ${line}, column ${col}`;
  let text = source.slice(start[line - 1], start[line]).replace(/[\n\r]+$/, ''), before = col - 1;
  if (before >= 60 && text.length > 80) {
    const cut = Math.min(before - 39, text.length - 79);
    text = '…' + text.slice(cut);
    before -= cut - 1;
  }
  if (text.length > 80) text = text.slice(0, 79) + '…';
  if (line > 1 && /^ *$/.test(text.slice(0, before))) {
    const previous = source.slice(start[line - 2], start[line - 1]);
    text = (previous.length > 80 ? previous.slice(0, 79) + '…\n' : previous) + text;
  }
  if (/[^ ]/.test(text)) error.message += `:\n\n${text}\n${' '.repeat(before)}^\n`;
}
