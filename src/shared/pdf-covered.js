// Form fields and annotations that would hide what is drawn onto a page. PDF readers show them above the contents of the
// page, whatever is drawn there later. So those that lie under a new mark become part of the contents first.
//
//   const source = await pdfSource(document)          the finished document, before anything is drawn onto it
//   await layUnder(source, index, shapes, options)    call it before the marks of a page are drawn
//   coveredNote(counts)                               a few sentences for the reader about what layUnder() did
//
// `shapes` lists the places of the marks. Each is a convex outline [[x, y], …] in points of the page as the reader sees it,
// from its top left corner. boxShape(), lineShape() and frameShapes() make them.
import { loadProblem } from './loading.js';
import { chain, drawFormValues, drawOnView, pageView, streamData } from './pdf-pages.js';

export const boxShape = (x, y, w, h) => [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
export const lineShape = (x, y, x2, y2, width) => {
  const long = Math.hypot(x2 - x, y2 - y), [along, across] = long ? [(x2 - x) / long * width / 2, (y2 - y) / long * width / 2] : [width / 2, 0];
  // A line without a length is a dot.
  const [a, b] = long ? [[x, y], [x2, y2]] : [[x - along, y], [x + along, y]];
  return [[a[0] - across, a[1] + along], [b[0] - across, b[1] + along], [b[0] + across, b[1] - along], [a[0] + across, a[1] - along]];
};
// The line around a rectangle or ellipse, without what is inside of it
export const frameShapes = (x, y, w, h, width, isRound = false) => {
  const turn = i => i * Math.PI / 24;
  const points = isRound ? Array.from({ length: 48 }, (_, i) => [x + w / 2 + Math.cos(turn(i)) * w / 2, y + h / 2 + Math.sin(turn(i)) * h / 2]) : boxShape(x, y, w, h);
  return points.map((point, i) => lineShape(...point, ...points[(i + 1) % points.length], width));
};

const span = (shape, [x, y]) => { let low = Infinity, high = -Infinity; for (const point of shape) { const at = point[0] * x + point[1] * y; if (at < low) low = at; if (at > high) high = at; } return [low, high]; };
const isApart = (a, b, direction) => { const [low, high] = span(a, direction), [low2, high2] = span(b, direction); return high <= low2 || high2 <= low; };
// Whether two convex outlines lie on each other. Those that only touch do not.
export const overlap = (a, b) => !isApart(a, b, [1, 0]) && !isApart(a, b, [0, 1])
  && [a, b].every(shape => shape.every((point, i) => { const next = shape[(i + 1) % shape.length]; return (next[0] === point[0] && next[1] === point[1]) || !isApart(a, b, [point[1] - next[1], next[0] - point[0]]); }));

// What a drawing shows: 0 for nothing, as in a field without a value, 1 for text or thin lines, 2 for an area or a picture
const strings = /<<|>>|\((?:\\[\s\S]|[^\\()]|\((?:\\[\s\S]|[^\\()])*\))*\)|<[\s\da-f]*>/gi;
async function shownBy(source, look) {
  let data;
  try { data = await streamData(source.document, look); } catch (error) { if (loadProblem(error)) throw error; return 2; }
  const bare = new TextDecoder('latin1').decode(data).replace(strings, text => (text !== '<<' && text !== '>>' && text.slice(1, -1).trim() ? ' \0 ' : ' '));
  if (/(?:^|[\s\]])(?:Do|[fF]\*?|[bB]\*?|sh|BI)(?=\s|$)/.test(bare)) return 2;
  return /\0[\s\]\d.+-]*(?:T[jJ]|['"])/.test(bare) || /(?:^|[\s\]])[sS](?=\s|$)/.test(bare) ? 1 : 0;
}

// Takes a box of a form field out of its field, and a field that has none left out of the form.
function takeField(source, node) {
  const { context, PDFName } = source, key = name => PDFName.of(name);
  const without = (dict, name, ref) => {
    const all = source.list(dict, name), kept = all.filter(item => item !== ref);
    if (kept.length < all.length) dict.set(key(name), context.obj(kept));
    return kept.length;
  };
  for (let step = node; step; step = step.parent) {
    context.delete(step.ref);
    if (source.form) without(source.form, 'CO', step.ref);
    if (step.parent && without(step.parent.dict, 'Kids', step.ref)) return;
    if (!step.parent && source.form && !without(source.form, 'Fields', step.ref)) source.catalog.delete(key('AcroForm'));
  }
}

// Draws every field and annotation that lies under one of the shapes into the contents of the page. A field is no longer one
// then. An annotation stays, with its text and link, but shows nothing itself any more. Without `fields` the fields stay as
// they are. Returns how many there were: { fields, notes, above }, and the report of drawFormValues(). `above` counts those
// that still lie above the shapes.
export async function layUnder(source, index, shapes, { fields = true, ...options } = {}) {
  const found = { fields: 0, notes: 0, above: 0 };
  if (!shapes.length || !source.notes[index].length) return found;
  const { context, PDFName, PDFDict } = source, key = name => PDFName.of(name);
  const page = source.pages[index], view = pageView(page);
  const placed = shapes.map(shape => shape.map(([x, y]) => view.toFile(x, y)));
  const outline = dict => {
    const sides = source.list(dict, 'Rect').slice(0, 4).map(item => source.read(item)?.asNumber?.()), [x, y, x2, y2] = sides;
    return sides.length === 4 && sides.every(Number.isFinite) && x !== x2 && y !== y2 ? boxShape(Math.min(x, x2), Math.min(y, y2), Math.abs(x2 - x), Math.abs(y2 - y)) : null;
  };
  const isUnder = dict => { const own = outline(dict); return Boolean(own) && placed.some(shape => overlap(shape, own)); };
  const under = source.shownNotes(index).filter(({ dict }) => isUnder(dict));
  if (!under.length) return found;
  // Readers draw a field that has no drawing, or an outdated one, by themselves.
  if (fields && under.some(({ isField }) => isField)) {
    const wanted = Object.create(source, { shownNotes: { value: () => under } });
    Object.assign(found, await drawFormValues(wanted, [index], options));
  }
  const shown = source.shownNotes(index), notes = source.looks(index).map((note, i) => ({ ...note, dict: shown[i].dict }));
  for (const note of notes) { note.outline = outline(note.dict); note.shows = !note.outline ? 0 : note.look ? await shownBy(source, note.look) : note.missing ? 2 : 0; }
  const seen = notes.filter(note => note.shows), taken = new Set();
  const nodeOf = note => source.fields.get(note.value);
  // What lies below something that becomes part of the page has to come along, or it would lie above it then.
  const withThose = first => {
    const all = new Set([first]);
    for (const note of all) {
      for (const other of seen.slice(0, seen.indexOf(note))) if (overlap(other.outline, note.outline)) all.add(other);
      // The buttons of one choice stay together.
      const node = note.isField && nodeOf(note);
      if (node?.parent && source.fieldValue(node, 'FT') === key('Btn')) for (const other of seen) if (other.isField && nodeOf(other)?.parent === node.parent) all.add(other);
    }
    return [...all];
  };
  for (const note of seen) {
    // The value of a field that stays may stand above a watermark, as the text of the page does below it.
    if (taken.has(note) || !isUnder(note.dict) || (note.isField && !fields && note.shows < 2)) continue;
    const all = withThose(note);
    // Without a drawing it is left to the reader how an annotation looks.
    if (all.some(item => !item.look || (item.isField && !(fields && nodeOf(item))))) { found.above++; continue; }
    for (const item of all) taken.add(item);
  }
  if (!taken.size) return found;
  const { pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = await import('pdf-lib');
  await drawOnView(page, () => {
    for (const { dict, look, ref, matrix } of notes.filter(note => taken.has(note))) {
      for (const [name, value] of [['Type', 'XObject'], ['Subtype', 'Form']]) look.dict.set(key(name), key(value));
      // A layer that the reader can switch off
      const layer = source.raw(dict, 'OC');
      if (layer && !look.dict.has(key('OC'))) look.dict.set(key('OC'), layer);
      page.pushOperators(pushGraphicsState(), concatTransformationMatrix(...chain(matrix, view.inverse)), drawObject(page.node.newXObject('Covered', ref)), popGraphicsState());
    }
  });
  for (const note of taken) {
    const { dict, look, isField } = note;
    found[isField ? 'fields' : 'notes']++;
    if (isField) { takeField(source, nodeOf(note)); continue; }
    const box = PDFDict.withContext(context);
    for (const [name, value] of look.dict.entries()) if (['Type', 'Subtype', 'BBox', 'Matrix'].includes(name.decodeText())) box.set(name, value);
    dict.set(key('AP'), context.obj({ N: context.register(source.PDFRawStream.of(box, new Uint8Array())) }));
    dict.delete(key('AS'));
  }
  const gone = new Set([...taken].filter(note => note.isField).map(note => note.value));
  if (gone.size) {
    source.notes[index] = source.notes[index].filter(value => !gone.has(value));
    if (source.notes[index].length) page.node.set(key('Annots'), context.obj(source.notes[index])); else page.node.delete(key('Annots'));
  }
  return found;
}

export function coveredNote({ fields = 0, notes = 0, above = 0 }) {
  const count = (number, one) => `${number} ${one}${number === 1 ? '' : 's'}`;
  return [
    fields && `${count(fields, 'form field')} under what you added ${fields === 1 ? 'is' : 'are'} now part of the page and can no longer be filled in.`,
    notes && `${count(notes, 'annotation')} under what you added ${notes === 1 ? 'is' : 'are'} now drawn on the page itself.`,
    above && `${count(above, 'form field or annotation').replace(/^(\d\d+|[2-9]) .*/, '$1 form fields or annotations')} may cover a part of what you added.`,
  ].filter(Boolean).join(' ');
}
