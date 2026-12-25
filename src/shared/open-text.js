// Keeps a tool's text box and its "Open file" field in step: the file's text appears in the box, and
// whatever the user did last, opening a file, typing, or loading a sample, is what the tool works on.
// A preset sets the options and leaves an opened file in place.

import { decodeChosen, decodeNamed } from './decode.js';
import { setDirection } from './direction.js';

const TEXT_TYPES = /^(?:text\/(?:plain|markdown|html|csv)|image\/svg\+xml|\.(?:txt|md|markdown|html?|csv|tsv|jsonl?|ndjson|ya?ml|toml|geojson|gpx|har|ics|svg|pem|crt|cer|der|key|p12|pfx|p7b|p7c|csr))$/i;
const MOST_CHARACTERS = 500_000;

// The file field that replaces the text box "input", or undefined if the tool uses both or takes other files.
export function textFileField(fields) {
  if (!fields.some(field => field.id === 'input' && field.type === 'textarea')) return undefined;
  const found = fields.filter(field => field.id === 'files' && field.type === 'files');
  return found.find(field => !field.multiple && !field.directory && field.accept && field.accept.split(',').every(type => TEXT_TYPES.test(type.trim())));
}

const followed = new WeakMap();
// The file behind a text box, or null: { file, earlier }. earlier is the text that returns to the box when the
// file is removed. file.loaded is undefined while the box does not show the file, file.edited is true after typing.
export function openedFile(box) {
  const state = followed.get(box);
  return state?.file ? state : null;
}

// box: the textarea. getFile() and setFile(file or null) read and replace the chosen file.
// Call the returned function after the user has chosen or removed a file, and send the box the event
// "lk-filled" after the app has put other text into it.
export function followTextFile(box, getFile, setFile) {
  const hint = box.placeholder;
  let shown = null;
  const state = { get file() { return getFile(); }, earlier: '' };
  followed.set(box, state);
  const show = text => { box.value = text; setDirection(box); };
  // `again` is set after the user has chosen another encoding for the same file.
  const changed = async ({ again = false } = {}) => {
    const file = getFile();
    if (file === shown && !again) return;
    if (!shown) state.earlier = box.value;
    box.placeholder = hint;
    if (!file) {
      if (shown && !shown.edited && box.value === (shown.loaded ?? '')) show(state.earlier);
      shown = null;
      return;
    }
    shown = file;
    const found = file.size <= MOST_CHARACTERS * 3 ? await file.arrayBuffer().then(buffer => decodeChosen(file, new Uint8Array(buffer), decodeNamed), () => null) : null;
    if (getFile() !== file || !box.isConnected) return;
    // Long files and files that are no text, such as a certificate in binary form, stay out of the box.
    const text = found?.text, fits = found && text.length <= MOST_CHARACTERS && !text.includes('\uFFFD') && !(found.encoding === 'utf-8' ? /\0/ : /[\0-\x08\x0e-\x1f\x7f]/).test(text);
    show(fits ? text : '');
    if (fits) file.loaded = box.value;
    else box.placeholder = `Using ${file.name}. Type here to use your own text instead.`;
  };
  const dropFile = () => { if (!getFile()) return; shown = null; box.placeholder = hint; setFile(null); };
  box.addEventListener('lk-filled', dropFile);
  box.addEventListener('input', () => {
    const file = getFile();
    if (!file) return;
    if (file.loaded === undefined) { dropFile(); return; }
    shown = new File([box.value], file.name, { type: file.type });
    shown.loaded = box.value;
    shown.edited = true;
    setFile(shown);
  });
  return changed;
}
