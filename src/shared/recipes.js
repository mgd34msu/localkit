// Passing input and results on: which field of a tool receives them, and running the steps of a recipe.
// Recipes, pipelines and 'Send output to' all use place(), so that a tool behaves the same in each of them.
import { collectValues, fileInsteadOfText, fromStep, mainTextField } from './fields.js';
import { handover, isTextFile, resultNotes, resultText } from './results.js';
import { byteOrderMark, decodeText } from './decode.js';
import { receivingField } from './file-routing.js';
import { Stopped, untilStopped } from './stop.js';

const own = (values, field) => Object.hasOwn(values || {}, field.id);
const filesOf = fields => fields.filter(field => field.type === 'files');

// The text field of a recipe step that receives text. `into` names it. Version 1.1.0 did not store it and used the
// first text field.
export const stepTextField = (step, fields) => step.into === undefined ? fields.find(field => ['textarea', 'text'].includes(field.type))
  : fields.find(field => field.id === step.into) || mainTextField(fields);

// True if a tool works on the text in `receiver`, false if it works on a file and the text is a setting, such as page
// numbers or a caption. A file field can be an extra there: a logo or a cover.
export function worksOnText(fields, receiver = mainTextField(fields)) {
  const files = filesOf(fields);
  if (!receiver || !files.length) return Boolean(receiver);
  return receiver.id === 'input' || Boolean(receiver.when) || Boolean(fileInsteadOfText(fields)) || files.every(field => field.id !== 'files' && /^image\//.test(field.accept));
}

const TEXT_FILES = [
  ['svg', 'image/svg+xml', text => /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE svg[^>]*>\s*)?<svg[\s>]/i.test(text)],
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
//   values    what the user entered for this tool: a text field with a value of its own receives nothing
//   receiver  the text field to use
//   accepts   accepts(field, file) says whether, or as a number how well, the field takes a file
//   anyFile   gives files of another kind to the first file field when there is nothing else to pass on
export function place(fields, { text = null, files = [] }, { kind = 'auto', values = {}, receiver = mainTextField(fields), accepts = () => true, anyFile = false } = {}) {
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
  return textField && { field: textField, value: text, left: 0 };
}
// The choice that a tool needs for using a field, such as { mode: 'ZIP archive' }. `values` are choices of the user,
// which stay as they are.
export const choiceFor = (field, values = {}) => Object.fromEntries(Object.entries(field?.when || {}).filter(([id]) => !Object.hasOwn(values, id)));

const TEXT_LIMIT = 25 * 1024 ** 2;
// The text of a file in any encoding, or null if it does not hold text.
export async function fileText(file) {
  if (file.size > TEXT_LIMIT) return null;
  if (await isTextFile(file)) return (await file.text()).replace(/^\ufeff/, '');
  if (/^(?:audio|video|font)\/|^image\/(?!svg)|\/(?:pdf|zip|gzip)$/.test(file.type)) return null;
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!byteOrderMark(bytes)[0] && bytes.subarray(0, 4096).some(byte => byte < 9 || (byte > 13 && byte < 32 && byte !== 27))) return null;
  return decodeText(bytes).text;
}

// An error in a step of a recipe. `cause` is the error of the tool, `step` names the step.
export class StepError extends Error {
  constructor(step, cause) { super(`${step}: ${cause?.message || cause}`, { cause }); this.step = step; }
}

const amount = files => files.length === 1 ? files[0].name : `${files.length} files`;
export const stepName = (item, index) => `Step ${index + 1} (${item.name})`;

// What a step of a recipe is run with: the values stored for it, and in the right field what it is given: `text` and
// `files` of the user for the first step, else what the step before handed over. Fails if the tool cannot use that.
// `notes` tell what was left out. The kind of the first step does not count, because the user chose its input.
export async function fillStep(item, step, index, { text = null, files = [] }, accepts) {
  const fields = item.fields || [], fileFields = filesOf(fields), name = stepName(item, index), notes = [];
  const entered = fromStep(fields, step.values), receiver = stepTextField(step, fields), works = worksOnText(fields, receiver);
  const chosen = index === 0 && files.length > 0;
  let kind = index ? step.kind : 'auto';
  // Files hold the text for a tool that has no field for them: those of the user, and those that a step hands over when
  // only files are to be passed on.
  if ((chosen || kind === 'files' && works) && receiver && !own(entered, receiver) && !fileFields.some(field => files.some(file => accepts(field, file)))) {
    const texts = await Promise.all(files.map(fileText)), read = texts.filter(value => value !== null), unread = files[texts.indexOf(null)];
    if (read.length && (!unread || !chosen)) {
      text = read.join('\n');
      kind = 'text';
      if (chosen && files.length > 1) notes.push(`the text of ${files.length} files is joined. Turn on Batch to run the recipe for each file.`);
    } else if (chosen && !fileFields.length) throw new Error(`${name} needs text, but ${unread.name} is not a text file${unread.size > TEXT_LIMIT ? ' of up to 25 MB' : ''}.`);
  }
  const placed = place(fields, { text, files }, { kind, values: entered, receiver, accepts, anyFile: true });
  const settled = Boolean(receiver && own(entered, receiver) && works);
  if (!placed && chosen) throw new Error(`${name} does not take ${files.length === 1 ? 'a file' : 'files'}. Remove what is chosen under Files.`);
  if (!placed && index > 0 && !settled && (fileFields.length || receiver)) {
    throw new Error(`${name} needs ${works ? 'text' : 'a file'}, but step ${index} passed on ${files.length ? 'only files' : text != null ? 'only text' : 'nothing it can use'}.`);
  }
  if (placed) {
    Object.assign(entered, { [placed.field.id]: placed.value }, choiceFor(placed.field, entered));
    if (placed.left) notes.push(chosen ? `uses only ${amount(placed.value)}. Turn on Batch to run the recipe for each file.` : `uses ${amount(placed.value)} of the ${files.length} files.`);
    // The example text of a tool is not mistaken for what was passed on.
    if (placed.field.type === 'files' && works && !own(entered, receiver)) entered[receiver.id] = '';
  } else if (settled && index > 0) notes.push('uses its own text from the step values, not the result of the step before.');
  return { values: entered, notes };
}

// Runs the steps of a recipe one after the other and returns the result of the last one.
//   steps    [{ id, values, kind, into }]
//   input    { text, files } of the user. Files count more than text.
//   find     find(id) returns a tool
//   accepts  accepts(field, file) as in place()
//   say      say(message) is called for each step and with what the tools report
export async function runSteps(steps, input, { find, accepts, signal, say = () => {} }) {
  if (!steps.length) throw new Error('This recipe has no steps.');
  let given = input.files?.length ? { files: [...input.files] } : { text: input.text ?? null }, output = null;
  for (const [index, step] of steps.entries()) {
    if (signal?.aborted) throw new Stopped();
    const item = find(step.id);
    if (!item?.run) throw new Error(`Step ${index + 1} (${step.id || 'empty'}) is not a runnable tool.`);
    const note = message => { if (!signal?.aborted) say(`  ${item.name}: ${message}`); };
    const filled = await untilStopped(fillStep(item, step, index, given, accepts), signal);
    say(`Step ${index + 1}: ${item.name}`);
    filled.notes.forEach(note);
    const { values, missing } = collectValues(item.fields, filled.values);
    if (missing.length) throw new Error(`${stepName(item, index)}: ${missing.map(entry => entry.message).join(' ')}`);
    try { output = await untilStopped((async () => item.run(values, { signal, progress: note }))(), signal); }
    catch (error) { throw signal?.aborted ? new Stopped() : new StepError(stepName(item, index), error); }
    const { notes, skipped } = resultNotes(output);
    for (const line of notes) note(line);
    if (skipped.length) note(`${skipped.length} ${skipped.length === 1 ? 'entry' : 'entries'} could not be read.`);
    if (index < steps.length - 1) given = await untilStopped(handover(output), signal);
  }
  return output;
}

const stemOf = name => String(name || 'result').replace(/^.*\//, '').replace(/(?!^)\.[^.]+$/, '') || 'result';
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
