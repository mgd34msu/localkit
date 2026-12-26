// What LocalKit keeps in localStorage, key by key. Values can be damaged: by hand, by another program, or by an
// import with version 1.1.0, which accepted anything. Reading a value drops the parts that do not fit, so that the
// pages still open; importing a profile refuses it and names the place.
//
// A shape gets a value and returns the part of it that fits, or undefined when nothing does. It reports every place
// that does not fit.
import { currentIds } from './retired.js';

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const must = (fits, what) => (value, report, at) => fits(value) ? value : report(at, what);
const text = must(value => typeof value === 'string', 'must be text');
const number = must(Number.isFinite, 'must be a number');
const values = must(isObject, 'must be an object');
const matching = (pattern, what) => must(value => typeof value === 'string' && pattern.test(value), what);
const webAddress = matching(/^https?:\/\//i, 'must be an http(s) address');
const color = matching(/^[#\w(),.\s%-]+$/, 'must be a color');
const picture = matching(/^data:image\//, 'must be a picture');
const listOf = shape => (value, report, at) => Array.isArray(value)
  ? value.map((item, index) => shape(item, report, `${at}[${index}]`)).filter(item => item !== undefined)
  : report(at, 'must be a list');
// Any names, all with values of one shape.
const each = shape => (value, report, at) => isObject(value)
  ? Object.fromEntries(Object.entries(value).map(([name, part]) => [name, part === null ? undefined : shape(part, report, `${at}.${name}`)]).filter(([, part]) => part !== undefined))
  : report(at, 'must be an object');
// Fixed names. What is in `needed` must be there; what is in `others` may be missing or null. Unknown names stay.
const object = (needed, others = {}) => (value, report, at) => {
  if (!isObject(value)) return report(at, 'must be an object');
  const result = { ...value };
  let complete = true;
  for (const [name, shape] of Object.entries({ ...others, ...needed })) {
    const optional = !Object.hasOwn(needed, name);
    if (optional && result[name] == null) { delete result[name]; continue; }
    const part = shape(result[name], report, `${at}.${name}`);
    if (part !== undefined) result[name] = part;
    else if (optional) delete result[name];
    else complete = false;
  }
  return complete ? result : undefined;
};

// Versions before 1.1.0 stored the steps of a recipe as tool ids.
const step = (value, report, at) => typeof value === 'string' ? value : object({ id: text }, { values, kind: text, into: text, ask: listOf(text) })(value, report, at);
const SHAPES = {
  profiles: listOf(text),
  'active-profile': text,
  favorites: listOf(text),
  history: listOf(text),
  usage: each(number),
  presets: each(each(values)),
  recent: listOf(object({ id: text, name: text }, { size: number, time: number, lastModified: number, type: text, tool: text, copy: text })),
  'your-files': listOf(object({ id: text, name: text }, { size: number, time: number, mime: text, tool: text, toolName: text, text, blobId: text })),
  'result-gallery': listOf(object({}, { text, name: text, tool: text, time: number })),
  'custom-tools': listOf(object({ id: text, run: text }, { name: text, group: text, description: text, fields: listOf(values) })),
  preferences: object({}, {
    theme: text, motion: text, homeOrder: text, watchName: text, onboard: values,
    pinnedTools: listOf(text),
    defaultTools: each(text),
    collections: each(listOf(text)),
    dropRules: listOf(object({ ext: text, tool: text })),
    watchRules: listOf(object({}, { ext: text, action: text })),
    services: listOf(object({ name: text, url: webAddress })),
    recipes: listOf(object({ id: text, title: text, steps: listOf(step) }, { text, kind: text, glyph: text, icon: text })),
  }),
  'recipe-draft': object({ steps: listOf(object({ id: text }, { values, kind: text, into: text, ask: listOf(text) })) }, { name: text }),
  // A damaged vault is still handed on, so that its page can say so instead of offering a new one.
  vault: values,
  'vault-suite-blob': values,
  'vault-suite-earlier': listOf(object({ time: number, sealed: values })),
  'document-studio-spec': values,
  'autosave-social': object({}, { state: object({ texts: listOf(values) }) }),
  'autosave-vector': object({}, { elements: listOf(object({ type: text, name: text })), board: values }),
  scratchpad: text,
  countdowns: listOf(object({ name: text, at: text })),
  snippets: listOf(object({ name: text, body: text })),
  'clipboard-history': listOf((value, report, at) => object(value?.image == null ? { text } : { image: picture }, { text })(value, report, at)),
  habits: object({}, { list: listOf(object({ id: text, name: text })), checks: each(listOf(text)) }),
  budget: listOf(object({ label: text, amount: number, kind: text }, { id: number, date: text })),
  kanban: object({}, { todo: listOf(text), doing: listOf(text), done: listOf(text) }),
  'widget:eyedropper': listOf(color),
  'widget:whiteboard': picture,
  'widget:flashcards-text': text,
  'widget:flashcards-known': listOf(text),
  'widget:subscriptions': listOf(object({ name: text, cost: number, periodsPerYear: number, label: text })),
  'widget:calendar-notes': each(text),
  'widget:days-until': object({}, { target: text, label: text }),
  'widget:world-clock': text,
};
const sealed = object({ app: text, salt: text, iv: text, data: text });
const IMPORTED = { vault: sealed, 'vault-suite-blob': sealed, 'vault-suite-earlier': listOf(object({ time: number, sealed })) };
// Further projects of a Studio have a number: 'autosave-social2'.
const shapeOf = (key, shapes) => {
  const name = key.replace(/^(autosave-\D+)\d+$/, '$1');
  return Object.hasOwn(shapes, name) ? shapes[name] : /^(draft:|autosave-)/.test(name) ? values : null;
};

// The part of a stored value that can be used, or undefined. `name` is the key without 'localkit:' and profile.
// The ids of removed tools are replaced by those of their successors.
export function usablePart(name, value) {
  const shape = shapeOf(name, SHAPES);
  return currentIds(name, value == null || !shape ? value : shape(value, () => undefined, name));
}
// The first fault of a value, such as '"preferences.services[0].name" must be text', or '' when it can be imported.
export function faultIn(name, value) {
  let fault = '';
  if (value != null) shapeOf(name, { ...SHAPES, ...IMPORTED })?.(value, (at, what) => { fault ||= `"${at}" ${what}`; }, name);
  return fault;
}
// A short text that is the same for equal texts and does not say what is in them.
export function markOfText(text) {
  let a = 0x811c9dc5, b = 5381;
  for (let i = 0; i < text.length; i++) { a = Math.imul(a ^ text.charCodeAt(i), 0x01000193); b = Math.imul(b, 33) + text.charCodeAt(i) | 0; }
  return `${text.length}.${a >>> 0}.${b >>> 0}`;
}
