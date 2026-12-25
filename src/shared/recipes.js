// Passing input and results on: which field of a tool receives them, and running the steps of a recipe.
// Recipes, pipelines and 'Send output to' all use place(), so that a tool behaves the same in each of them.
import { collectValues, fileInsteadOfText, fromStep, mainTextField, secretsToAsk, takesOnlyText } from './fields.js';
import { splitName, uniqueNames } from './file-names.js';
import { readingOf } from './decode.js';
import { fileText, handover, resultNotes, resultText, TEXT_LIMIT, typeOfName } from './results.js';
import { fitsChoice, fitText, isSvg, nameTypes, readTypes, receivingField } from './file-routing.js';
import { Stopped, untilStopped } from './stop.js';

const own = (values, field) => Object.hasOwn(values || {}, field.id);
const filesOf = fields => fields.filter(field => field.type === 'files');

// The text field of a recipe step that receives text. `into` names it. Version 1.1.0 did not store it and used the
// first text field.
export const stepTextField = (step, fields) => step.into === undefined ? fields.find(field => ['textarea', 'text'].includes(field.type))
  : fields.find(field => field.id === step.into) || mainTextField(fields);

// The secret fields of a step that the user is asked for before it runs. What the step receives is no question.
export const secretsAsked = (step, fields) => secretsToAsk(step, fields).filter(field => step.ask?.includes(field.id) || field !== stepTextField(step, fields));

// The first step without a tool that can run, as { index, message }, or null.
export function missingTool(steps, find) {
  const index = steps.findIndex(step => !find(step.id)?.run);
  if (index < 0) return null;
  const { id } = steps[index];
  return { index, message: `Step ${index + 1} ${id ? `(${find(id)?.name || id}) is not a runnable tool` : 'has no tool'}.` };
}

// `name`, or with a number behind it if a recipe in the list `taken` has the same name: 'Weekly CSV (2)'. A number that was
// added in this way is counted on. Any other one belongs to the name, as in 'Budget (2024)'.
export function freeTitle(name, taken) {
  const used = new Set(taken.map(title => title.toLowerCase())), before = name.replace(/ \([1-9]\d{0,2}\)$/, ''), base = used.has(before.toLowerCase()) ? before : name;
  let free = name;
  for (let number = 2; used.has(free.toLowerCase()); number++) free = `${base} (${number})`;
  return free;
}

// True if a tool works on the text in `receiver`, false if it works on a file and the text is a setting, such as page
// numbers or a caption. A file field can be an extra there: a logo or a cover.
export function worksOnText(fields, receiver = mainTextField(fields)) {
  const files = filesOf(fields);
  if (!receiver || !files.length) return Boolean(receiver);
  return receiver.id === 'input' || Boolean(receiver.when) || Boolean(fileInsteadOfText(fields)) || files.every(field => field.id !== 'files' && /^image\//.test(field.accept));
}

// The text field of a tool such as Passphrase Generator is a setting with a default value or an example that the tool page
// shows as well. It applies in a recipe when nothing is passed on. The text of other tools, `input`, is always given.
export const keepsDefault = (fields, receiver) => receiver?.id !== 'input' && Boolean(receiver?.value) && !filesOf(fields).length;
// Whether a tool cannot work without a file.
const needsFile = (fields, receiver) => filesOf(fields).some(field => !field.optional) && !worksOnText(fields, receiver);

const TEXT_FILES = [
  ['svg', 'image/svg+xml', isSvg],
  ['json', 'application/json', text => { try { return typeof JSON.parse(text) === 'object'; } catch { return false; } }],
  ['jsonl', 'application/x-ndjson', text => { try { return text.trim().split(/\r?\n/).every(line => typeof JSON.parse(line) === 'object'); } catch { return false; } }],
  ['tsv', 'text/tab-separated-values', text => /^[^\n,]*\t/.test(text)],
  ['csv', 'text/csv', () => true],
  ['txt', 'text/plain', () => true],
  ['html', 'text/html', text => /^\s*</.test(text)],
  ['xml', 'application/xml', text => /^\s*</.test(text)],
  ['yaml', 'application/yaml', () => true],
  ['md', 'text/markdown', () => true],
];
// Text as a file for a field that takes files of that kind, or null.
export function textAsFile(text, field) {
  const accepted = (field.accept || '').toLowerCase().split(',').map(part => part.trim()).filter(Boolean);
  const match = accepted.length ? TEXT_FILES.find(([ending, type, fits]) => (accepted.includes('.' + ending) || accepted.includes(type)) && fits(text)) : ['txt', 'text/plain'];
  return match ? new File([text], 'input.' + match[0], { type: match[1] }) : null;
}

// Finds the field of a tool that receives text or files. Returns { field, value, left } or null if nothing fits.
// `value` is the text or the list of files, `left` the number of files that were left out.
//   kind      'text' or 'files' if the user chose what to pass on, else 'auto'
//   values    what the user entered for this tool: a text field with a value of its own receives nothing, and neither does
//             a field that belongs to another choice than the user's, such as { mode: 'Browse' }
//   receiver  the text field to use
//   accepts   accepts(field, file) says whether, or as a number how well, the field takes a file
//   anyFile   gives files of another kind to the first file field when there is nothing else to pass on
export function place(all, { text = null, files = [] }, { kind = 'auto', values = {}, receiver, accepts = () => true, anyFile = false } = {}) {
  const fields = all.filter(field => fitsChoice(field, values));
  if (!fields.includes(receiver)) receiver = mainTextField(fields);
  // A web address goes into the field for one, not into the description beside it.
  const address = fields.find(field => field.id === 'url' && field.type === 'text' && !own(values, field));
  if (address && receiver.id !== 'input' && /^\s*https?:\/\/\S+\s*$/i.test(text ?? '')) receiver = address;
  const fileFields = filesOf(fields), textField = receiver && !own(values, receiver) ? receiver : null;
  if (files.length && kind !== 'text') {
    const fits = field => files.filter(file => accepts(field, file));
    const target = receivingField(fields, files, { values, fit: accepts }) || (kind === 'files' || !textField || (text == null && anyFile) ? fileFields[0] : null);
    if (target) {
      const usable = fits(target).length ? fits(target) : files, value = target.multiple || target.directory ? usable : usable.slice(0, 1);
      return { field: target, value, left: files.length - value.length };
    }
  }
  if (text == null) return null;
  if (textField && worksOnText(fields, receiver)) return { field: textField, value: text, left: 0 };
  // A tool that needs a file gets the text as one: a table for SQL Playground, a drawing for SVG to PNG.
  for (const field of worksOnText(fields, receiver) || !text.trim() ? [] : fileFields.filter(field => !field.directory)) {
    const file = textAsFile(text, field);
    if (file) return { field, value: [file], left: 0 };
  }
  // Without the fields of another choice, what is left is only an option, such as the name of the archive.
  return textField && (fields.length === all.length || !fileFields.length) ? { field: textField, value: text, left: 0 } : null;
}
// The choice that a tool needs for using a field, such as { mode: 'ZIP archive' }. `values` are choices of the user,
// which stay as they are.
export const choiceFor = (field, values = {}) => Object.fromEntries(Object.entries(field?.when || {}).filter(([id]) => !Object.hasOwn(values, id)));

// An error in a step of a recipe. `cause` is the error of the tool, `step` names the step.
export class StepError extends Error {
  constructor(step, cause) { super(`${step}: ${cause?.message || cause}`, { cause }); this.step = step; }
}

const EACH_FILE = 'Batch on the Recipes page runs the recipe for each file.';
export const amount = files => files.length === 1 ? files[0].name : `${files.length} files`;
const stepName = (item, index) => `Step ${index + 1} (${item.name})`;

// What a step of a recipe is run with: the values stored for it, and in the right field what it is given: `text` and
// `files` of the user for the first step, else what the step before handed over. Fails if the tool cannot use that.
// `notes` tell what was left out. The kind of the first step does not count, because the user chose its input.
export async function fillStep(item, step, index, { text = null, files = [] }, accepts) {
  const name = stepName(item, index), notes = [];
  let entered = fromStep(item.fields || [], step.values);
  const offered = (item.fields || []).filter(field => fitsChoice(field, entered)), receiver = stepTextField(step, offered), works = worksOnText(offered, receiver);
  // A logo or a watermark is of no use without the text, so a picture is no input for a tool that needs one.
  // A tool that the user added may work on the picture: customFields() marks its file fields as optional.
  const fields = receiver?.id === 'input' && works && !own(entered, receiver) ? offered.filter(field => field.type !== 'files' || field.optional || !/^image\//.test(field.accept)) : offered;
  const fileFields = filesOf(fields), readable = work => work.catch(error => { throw new StepError(name, error); });
  const chosen = index === 0 && files.length > 0;
  let kind = index ? step.kind : 'auto';
  if (!index && !text?.trim() && keepsDefault(fields, receiver)) text = null;
  // Files hold the text for a tool that has no field for them: those of the user, and those that a step hands over when
  // only files are to be passed on.
  if ((chosen || kind === 'files' && works) && receiver && !own(entered, receiver) && !fileFields.some(field => files.some(file => accepts(field, file)))) {
    const texts = await readable(Promise.all(files.map(fileText))), read = texts.filter(value => value !== null), unread = files[texts.indexOf(null)];
    if (read.length && (!unread || !chosen)) {
      text = read.join('\n');
      kind = 'text';
      for (const file of chosen ? files : []) { const reading = readingOf(file); if (reading?.note) notes.push(`has read ${file.name} as ${reading.label}. ${reading.note}`); }
      if (chosen && files.length > 1) notes.push(`the text of ${files.length} files is joined. ${EACH_FILE}`);
    } else if (chosen && !fileFields.length) throw new Error(`${name} needs text, but ${unread.name} is not a text file${unread.size > TEXT_LIMIT ? ' of up to 25 MB' : ''}.`);
  }
  let placed = place(fields, { text, files }, { kind, values: entered, receiver, accepts, anyFile: true });
  // Only text for a tool that needs a file. It is not a value for one of the options of the tool, such as page numbers.
  if (placed && placed.field.type !== 'files' && needsFile(fields, receiver)) {
    placed = null;
    if (!index && text.trim()) throw new Error(`${name} needs a file, and only text is given.`);
  }
  const settled = Boolean(receiver && own(entered, receiver) && !needsFile(fields, receiver));
  if (!placed && chosen) throw new Error(`${name} does not take ${files.length === 1 ? 'a file' : 'files'}. Remove what is chosen under Files.`);
  if (!placed && index > 0 && !settled && (fileFields.length || receiver)) {
    throw new Error(`${name} needs ${works ? 'text' : 'a file'}, but step ${index} passed on ${files.length ? 'only files' : text != null ? 'only text' : 'nothing it can use'}.`);
  }
  // A picture or a PDF for a tool that reads tables or Markdown, also one that is only named like a text.
  if (placed?.field.type === 'files' && takesOnlyText(placed.field)) for (const file of placed.value) {
    if (file.size && !(await readable(readTypes(file))).includes('txt')) throw new Error(`${name} needs text, but ${file.name} is not a text file.`);
  }
  if (placed) {
    const { text: value, lines } = placed.field.type === 'files' ? { text: placed.value } : fitText(placed.field, placed.value);
    entered = { ...entered, [placed.field.id]: value, ...choiceFor(placed.field, entered) };
    if (lines > 1) notes.push(`takes one line and uses the first of the ${lines} lines.`);
    if (placed.left) notes.push(chosen ? `uses only ${amount(placed.value)}. ${EACH_FILE}` : `uses ${amount(placed.value)} of the ${files.length} files.`);
    // The example text of a tool is not mistaken for what was passed on.
    if (placed.field.type === 'files' && works && !own(entered, receiver)) entered[receiver.id] = '';
  } else if (settled && (index || text?.trim())) notes.push(`uses its own text from the step values, not the ${index ? 'result of the step before' : 'text input'}.`);
  return { values: entered, notes };
}

// Runs the steps of a recipe one after the other and returns the result of the last one.
//   steps    [{ id, values, kind, into }]
//   input    { text, files } of the user. Files count more than text.
//   find     find(id) returns a tool
//   accepts  accepts(field, file) as in place()
//   passOn   passOn(output) returns what the next step receives. Default: handover
//   check    check(field, number) returns what is wrong with a number of a step, or ''
//   say      say(message) is called for each step and with what the tools report
//   left     left(message) is called when a step does not use everything that it is given. Default: say
export async function runSteps(steps, input, { find, accepts, passOn = handover, signal, check = () => '', say = () => {}, left }) {
  if (!steps.length) throw new Error('This recipe has no steps.');
  const missing = missingTool(steps, find);
  if (missing) throw new Error(missing.message);
  let given = input.files?.length ? { files: [...input.files] } : { text: input.text ?? null }, output = null, secret = false;
  for (const [index, step] of steps.entries()) {
    if (signal?.aborted) throw new Stopped();
    const item = find(step.id);
    const note = message => { if (!signal?.aborted) say(`  ${item.name}: ${message}`); };
    const filled = await untilStopped(fillStep(item, step, index, given, accepts), signal);
    say(`Step ${index + 1}: ${item.name}`);
    for (const line of filled.notes) if (left) left(`${item.name} ${line}`); else note(line);
    const { values, missing } = collectValues(item.fields, filled.values);
    if (missing.length) throw new Error(`${stepName(item, index)}: ${missing.map(entry => entry.message).join(' ')}`);
    for (const field of item.fields) if (own(filled.values, field) && typeof values[field.id] === 'number') {
      const wrong = check(field, values[field.id]);
      if (wrong) throw new Error(`${stepName(item, index)}: ${field.label}: ${wrong}`);
    }
    try { output = await untilStopped((async () => item.run(values, { signal, progress: note }))(), signal); }
    catch (error) { throw signal?.aborted ? new Stopped() : new StepError(stepName(item, index), error); }
    secret ||= Boolean(output?.secret);
    const { notes, skipped } = resultNotes(output);
    for (const line of notes) note(line);
    if (skipped.length) note(`${skipped.length} ${skipped.length === 1 ? 'entry' : 'entries'} could not be read.`);
    if (index < steps.length - 1) given = await untilStopped(passOn(output), signal);
  }
  // What comes out in the end may hold what a step before it kept out of Your Files.
  return secret && !output?.secret ? { ...(typeof output === 'object' ? output : { text: String(output) }), secret } : output;
}

const KINDS = {
  __proto__: null, txt: 'plain text', log: 'plain text', md: 'Markdown', markdown: 'Markdown', htm: 'HTML', yml: 'YAML', toml: 'TOML', jsonl: 'JSON Lines', ndjson: 'JSON Lines', geojson: 'GeoJSON', har: 'HAR', gpx: 'GPX', srt: 'SRT', vtt: 'VTT',
  js: 'JavaScript', mjs: 'JavaScript', py: 'Python', jpg: 'JPEG', tif: 'TIFF', webp: 'WebP', webm: 'WebM', gz: 'GZIP', '7z': '7z', sqlite: 'SQLite', db: 'SQLite', parquet: 'Parquet',
};
// What files are, such as 'CSV' or 'CSV and PDF', or '' if neither their names nor their contents say it. The name goes
// first, as it does where tools are chosen for a file. `typesOf` returns what the content shows.
export function kindOfFiles(files, typesOf = () => []) {
  const kinds = files.map(file => {
    const ending = file.name.includes('.') ? nameTypes(file.name).at(-1) : '', found = typesOf(file)[0] || '';
    return KINDS[ending] || (typeOfName(file.name) ? ending.toUpperCase() : KINDS[found] || found.toUpperCase());
  });
  const known = [...new Set(kinds.filter(Boolean))], named = known.slice(0, 3);
  if (!named.length) return '';
  if (known.length > 3 || kinds.includes('')) named.push('others');
  return named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named.at(-1)}` : named[0];
}

const stemOf = name => String(name || 'result').replace(/^.*\//, '').replace(/(?!^)\.[^.]+$/, '') || 'result';
// What the results of the files of a batch are named after, one name for each input file: orders for orders.csv. Where
// several files have the same name in front of the ending, the ending belongs to it: photo-jpg and photo-png.
export function batchLabels(names) {
  const key = name => name.normalize('NFC').toLowerCase(), alike = new Map();
  for (const name of names) alike.set(key(splitName(name).stem), new Set(alike.get(key(splitName(name).stem))).add(key(name)));
  const labels = names.map(name => {
    const { stem, extension } = splitName(name);
    return alike.get(key(stem)).size > 1 ? stem + extension.replace('.', '-') : stem;
  });
  // The ending is there for uniqueNames(), which puts a number in front of it.
  return uniqueNames(labels.map(label => label + '.txt'), { ignoreCase: true }).map(name => name.slice(0, -4));
}
// The result for one file of a batch, with files that are named after it: orders.json stays, data.json becomes
// orders-data.json, and files in folders come into the folder orders. `input` is the name of the file.
export function namedAfter(output, label, input) {
  const files = output?.files || [], { stem } = splitName(input), folders = files.some(file => file?.name?.includes('/'));
  const rename = name => {
    if (folders) return `${label}/${name}`;
    const own = name.slice(0, stem.length).toLowerCase() === stem.toLowerCase() && !/^[\p{L}\p{N}]/u.test(name.slice(stem.length));
    return own ? label + name.slice(stem.length) : `${label}-${name}`;
  };
  if (!files.some(file => file?.blob)) return output;
  const named = files.map(file => file?.blob ? { ...file, name: rename(file.name) } : file), list = all => all.map(file => file?.name).join('\n');
  return { ...output, files: named, ...(output.text != null && output.text === list(files) ? { text: list(named) } : {}) };
}
// The result of a batch run as files for the ZIP archive: its own files, and its text if no file holds the same.
export async function resultFiles(output, name) {
  const files = (output?.files || []).filter(file => file?.blob), text = resultText(output);
  // Figures beside a file, such as the size saved, are not a result of their own.
  if (text == null || !text.trim() || (files.length && output.text == null && !output.table && output.tree === undefined)) return files;
  const blob = new Blob([text], { type: 'text/plain' });
  if (text === files.map(file => file.name).join('\n')) return files;
  for (const file of files) if (file.blob.size === blob.size && await file.blob.text() === text) return files;
  return [...files, { name: stemOf(name) + '.txt', blob }];
}
