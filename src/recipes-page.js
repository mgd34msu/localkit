// The Recipes page: built-in and own recipes, the builder with its draft, running a recipe or a batch, and its results.
import { icon } from './icons.js';
import { load, save } from './storage.js';
import { packageFiles } from './tools/files.js';
import { imageBlob } from './shared/canvas.js';
import { esc, onFiles, showFiles } from './shared/studio.js';
import { isSecretValue, storedStep, fromStep, mainTextField } from './shared/fields.js';
import { goneFiles, hasChanged } from './shared/changed-files.js';
import { batchLabels, freeTitle, keepsDefault, kindOfFiles, missingTool, namedAfter, resultFiles, runSteps, secretsAsked, StepError, stepTextField, worksOnText } from './shared/recipes.js';
import { resultText } from './shared/results.js';
import { say, resultInWords } from './shared/spoken.js';
import { setDirection } from './shared/direction.js';
import { CHANGED_SINCE, freshValues, currentValues, keepFocus, numberLimits, heading, explainFailure, revokeURLs, toast, fieldAccepts, numberProblem, learnAll, typesOf, refreshParts, drawing, size } from './page-parts.js';
import { recordGallery, recordLibraryFile, handedOver, detectKind, dropCandidates } from './your-files.js';
import { messageMarkup, showResult } from './result-view.js';
import { forgetReading } from './shared/decode.js';
import { showEncodings } from './shared/encoding-choice.js';

// What this file needs from src/main.js. createRecipesPage() receives it once, when the page starts.
let state, catalog, byID, changePrefs;
// src/main.js calls this once, before anything else here is used.
export function createRecipesPage(page) {
  ({ state, catalog, byID, changePrefs } = page);
  recipeDraft = storedDraft();
}

// The results on the Recipes page, one for each file of a batch. They work like panes without a form.
export let recipePanes = [];
const PIPELINES = [
  { id: 'pdf-text', title: 'PDF text to keywords', text: 'Extract PDF text, then send it to the keyword extractor.', glyph: 'rose', icon: 'pdf', steps: ['pdf-to-text', 'keyword-extractor'], kind: 'text' },
  { id: 'ocr-text', title: 'Scan to summary', text: 'OCR an image, then send the text to the summarizer.', glyph: 'violet', icon: 'scan', steps: ['ocr-studio', 'text-summarizer'], kind: 'text' },
  { id: 'zip-secret', title: 'Archive secret scan', text: 'Look for keys, tokens and passwords in the files of a ZIP.', glyph: 'lime', icon: 'archive', steps: [{ id: 'secret-scanner', values: { mode: 'ZIP archive' }, kind: 'files' }] },
  { id: 'csv-sql', title: 'CSV to SQL query', text: 'Load CSV files into the SQL playground and chart the result.', glyph: 'cyan', icon: 'database', steps: [{ id: 'sql-playground', values: { query: 'SELECT * FROM data' } }, { id: 'csv-chart', kind: 'text' }] },
];
export function allPipelines() { return [...PIPELINES, ...ownRecipes()]; }
export const recipeStep = (id = '', kind = 'auto', values = {}) => ({ id, values: { ...values, ...freshValues(byID.get(id)) }, kind, into: mainTextField(byID.get(id)?.fields || [])?.id });
export function recipeStepsOf(recipe) {
  return (recipe?.steps || []).map((step, index) => {
    if (typeof step === 'string') return recipeStep(step, index === 1 && recipe.kind ? recipe.kind : 'auto');
    return { ...step, values: currentValues(byID.get(step.id), step.values || {}), kind: step.kind || 'auto' };
  }).filter(step => step.id);
}
function recipeTextOf(recipe) {
  return recipe?.text || recipeStepsOf(recipe).map(step => byID.get(step.id)?.name || step.id).join(' → ');
}
const RECIPE_PRESETS = [
  { id: 'preset-pdf-compress-linearize', title: 'PDF: compress, then linearize', text: 'Shrink a PDF, then restructure it for fast web viewing.', glyph: 'rose', icon: 'pdf', steps: [{ id: 'pdf-compress', values: {}, kind: 'auto' }, { id: 'pdf-linearize', values: {}, kind: 'files' }] },
  { id: 'preset-json-xml', title: 'JSON to XML', text: 'Convert JSON to pretty XML in a single run.', glyph: 'cyan', icon: 'database', steps: [{ id: 'json-to-xml', values: {}, kind: 'auto' }] },
];
export function allRecipes() { return [...RECIPE_PRESETS, ...allPipelines()]; }
const emptyRecipe = () => ({ name: '', steps: [recipeStep()] });
function storedDraft() {
  const draft = load('recipe-draft', null) || emptyRecipe();
  return { ...draft, steps: draft.steps.map(step => ({ ...step, values: currentValues(byID.get(step.id), step.values || {}) })) };
}
const draftToStore = () => ({ ...recipeDraft, steps: recipeDraft.steps.map(step => storedStep(step, byID.get(step.id)?.fields)) });
let recipeDraft, draftStored = true;
// The steps whose 'Step values' are open. They stay open when the list of steps is drawn again.
const openSteps = new WeakSet();
const isEmptyDraft = () => !recipeDraft.name && recipeDraft.steps.every(step => !step.id);
const ownRecipes = () => state.prefs.recipes || [];
// The own recipe that is open in the builder. Undefined for a new one, a copy of a built-in one, or if it was deleted.
const openRecipe = () => ownRecipes().find(recipe => recipe.id === recipeDraft.id);
// Whether the builder holds something that no recipe in the list has.
function isUnsaved() {
  const content = (name, steps) => JSON.stringify([name.trim(), steps.map(step => {
    const { id, kind = 'auto', values = {}, ask = [] } = storedStep(step, byID.get(step.id)?.fields);
    return [id, kind, Object.entries(values).sort(([a], [b]) => a < b ? -1 : 1), [...ask].sort()];
  })]);
  const mine = content(recipeDraft.name || '', recipeDraft.steps);
  return !isEmptyDraft() && !allRecipes().some(recipe => content(recipe.title, recipeStepsOf(recipe)) === mine);
}
const mayReplaceDraft = then => !isUnsaved() || confirm(`${openRecipe() ? `Your changes to “${openRecipe().title}” are` : 'What is in the builder is'} not saved. ${then} This cannot be undone.`);
// Takes over what is stored now. A draft that could not be stored exists only on this page.
// Each tab has its own draft of a recipe, so another one never takes the place of what is filled in here.
export function takeStoredDraft() {
  if (draftStored && (!load('recipe-draft', null) || isEmptyDraft())) {
    recipeDraft = storedDraft();
    const field = document.querySelector('[data-recipe-draft-name]');
    if (field) { field.value = recipeDraft.name; setDirection(field); keepFocus(() => drawSteps(document.querySelector('#recipe-steps'))); refreshRecipes(); }
  }
}
// The stored draft was deleted in Settings, so the one on this page is given up too.
export function draftErased() { draftStored = true; }
// The input of the Recipes page and its latest run. Both stay when the page is left or drawn again.
const recipeInput = { text: '', files: [], batch: false };
export let recipeRun = null;
// The text of a text box is not part of the markup, because Safari takes a minute to read 500,000 lines there. fillTexts() puts it in.
const secretInput = (field, attributes, value = '') => (field.type === 'textarea'
  ? `<textarea ${attributes} data-direction data-secret rows="3" autocomplete="off" spellcheck="false"></textarea>`
  : `<input type="password" ${attributes} data-secret autocomplete="off" value="${esc(value ?? '')}">`);
// Says when a value that is not stored is asked for. A key such as that of a cipher can have an example that applies as it is.
function secretNote(field, step, fields) {
  const isAsked = ask => secretsAsked({ ...step, ask, values: {} }, fields).includes(field), value = step.values?.[field.id];
  return 'Not stored. ' + (isAsked() ? 'You are asked for it whenever the saved recipe runs, or here if it is empty.'
    : value ? 'You are asked for it whenever the saved recipe runs.'
    : isAsked(step.ask) ? 'You are asked for it whenever the recipe runs.'
    : value === undefined && field.value ? 'If you change it, you are asked for it whenever the saved recipe runs.'
    : 'If you fill it in, you are asked for it whenever the saved recipe runs. If you leave it empty, you are not asked.');
}
// The fields of a step that can be set, and what each holds now.
function stepSettings(item, step) {
  const fields = item.fields || [], values = step.values || {}, entered = fromStep(fields, values);
  const receiver = stepTextField(step, fields), takesFiles = fields.some(field => field.type === 'files');
  return fields.filter(field => !['files', 'hidden'].includes(field.type) && (field !== receiver || takesFiles || keepsDefault(fields, field))).map(field => {
    // Text that the step can also receive is not filled in with the example of the tool, except where that is a setting.
    const receives = field === receiver && worksOnText(fields, receiver), optional = receives && takesFiles;
    return { field, receives, optional, current: Object.hasOwn(values, field.id) ? entered[field.id] : field.type === 'password' || optional ? '' : field.value };
  });
}
function recipeFieldEditors(item, step, index) {
  const fields = item.fields || [];
  return stepSettings(item, step).map(({ field, receives, optional, current }) => {
    const key = `data-step-field="${index}:${esc(field.id)}"`;
    let control;
    if (field.type === 'checkbox') control = `<input type="checkbox" ${key} ${current ? 'checked' : ''}>`;
    else if (field.type === 'number') control = `<input type="number" ${key} ${numberLimits(field)} value="${esc(current ?? '')}">`;
    else if (field.type === 'select') {
      const options = (field.options || []).map(option => {
        const [value, label] = Array.isArray(option) ? option : [option, option];
        return `<option value="${esc(value)}" ${String(value) === String(current ?? '') ? 'selected' : ''}>${esc(label)}</option>`;
      }).join('');
      control = `<select ${key}>${options}</select>`;
    } else if (field.type === 'color') control = `<input type="color" ${key} value="${esc(current || '#000000')}">`;
    else if (isSecretValue(field, current) || !current && step.ask?.includes(field.id)) control = secretInput(field, key, current)
      + `<small class="muted" data-secret-note>${secretNote(field, step, fields)}</small>`;
    else if (field.type === 'textarea') control = `<textarea ${key} data-direction rows="3" spellcheck="false"></textarea>`;
    else control = `<input type="${esc(field.type)}" ${key} data-direction value="${esc(current ?? '')}">`;
    // A color field looks as it does on the page of a tool.
    return `<label class="recipe-field${field.type === 'color' ? ' form-field' : ''}">${esc(field.label)}${control}${optional ? '<small class="muted">Leave this empty to use what the step receives.</small>' : receives ? '<small class="muted">Used when the step receives no text. If you change it, it is always used.</small>' : ''}</label>`;
  }).join('');
}
function recipeStepRows() {
  const runnable = catalog.filter(tool => tool.run);
  return recipeDraft.steps.map((step, index) => {
    const item = byID.get(step.id);
    // A recipe can come from another LocalKit that has more tools.
    const missing = step.id && !item?.run ? `<option value="${esc(step.id)}" selected>${esc(item?.name || step.id)} (cannot run here)</option>` : '';
    const options = `<option value="">Choose a tool…</option>${missing}` + runnable.map(tool => `<option value="${esc(tool.id)}" ${tool.id === step.id ? 'selected' : ''}>${esc(tool.name)}</option>`).join('');
    const kindSelect = index > 0 ? `<select data-step-kind="${index}" aria-label="Step ${index + 1} input kind">${[['auto', 'Auto'], ['text', 'Text'], ['files', 'Files']].map(([value, label]) => `<option value="${value}" ${step.kind === value ? 'selected' : ''}>${label}</option>`).join('')}</select>` : '';
    const editors = item ? `<details class="recipe-step-values" ${openSteps.has(step) ? 'open' : ''}><summary>Step values</summary><div class="recipe-step-fields">${recipeFieldEditors(item, step, index) || '<p class="muted">No extra values.</p>'}</div></details>` : '';
    return `<div class="recipe-step-row" role="group" aria-label="Step ${index + 1}"><span class="recipe-step-num">${index + 1}</span><select data-step-tool="${index}" aria-label="Step ${index + 1} tool">${options}</select>${kindSelect}<span class="recipe-step-actions"><button type="button" class="text-button" data-step-move="-1" data-step="${index}" aria-label="Move step up">↑</button><button type="button" class="text-button" data-step-move="1" data-step="${index}" aria-label="Move step down">↓</button><button type="button" class="text-button" data-step-remove="${index}" aria-label="Remove step">×</button></span>${editors}</div>`;
  }).join('');
}
function drawSteps(box) {
  box.innerHTML = recipeStepRows();
  fillTexts(box);
}
// The step and the field that belong to a control in the list of steps.
function stepFieldOf(control) {
  const [, at, id] = control.dataset.stepField.match(/^(\d+):([^]*)$/), step = recipeDraft.steps[at], item = byID.get(step?.id);
  return { step, item, field: item?.fields?.find(field => field.id === id) };
}
// Fills the text boxes of the page or of the steps, and gives every text field its direction.
function fillTexts(root) {
  for (const control of root.querySelectorAll('[data-direction]')) {
    if (control.id === 'recipe-input') control.value = recipeInput.text;
    else if (control.matches('textarea')) {
      const { step, item, field } = stepFieldOf(control);
      control.value = stepSettings(item, step).find(setting => setting.field === field).current ?? '';
    }
    setDirection(control);
  }
}
export function recipesPage() {
  const customIds = new Set(ownRecipes().map(recipe => recipe.id)), open = openRecipe();
  const rows = allRecipes().map(recipe => `
    <div class="recipe-row">
      <div class="recipe-row-main"><strong>${esc(recipe.title)}</strong><span class="muted">${esc(recipeTextOf(recipe))}</span></div>
      <span class="recipe-row-actions">
        <button type="button" class="button secondary-button" data-recipe-run="${esc(recipe.id)}" aria-label="Run ${esc(recipe.title)}">Run</button>
        <button type="button" class="button secondary-button" data-recipe-load="${esc(recipe.id)}" aria-label="Edit ${esc(recipe.title)}">Edit</button>
        ${customIds.has(recipe.id) ? `<button type="button" class="text-button" data-recipe-delete="${esc(recipe.id)}" aria-label="Delete ${esc(recipe.title)}">Delete</button>` : ''}
      </span>
    </div>`).join('');
  return `<div data-recipes-page>
    ${heading('Recipes', 'Chain runnable tools headlessly. Each step’s output feeds the next step, and only the final result comes back.')}
    <section class="section"><div class="section-head"><h2>Your recipes and presets</h2><p>Run uses the input below. Edit opens a recipe in the builder, or a copy if it is a built-in one.</p></div><div class="recipe-list">${rows}</div></section>
    <section class="section"><div class="section-head"><h2>Builder</h2><p>The main text or file input of each step is fed by the chain. Set the other values per step. Drafts save automatically.</p></div>
      <div id="recipe-open" role="status">${open ? `<p class="muted recipe-input-field">You are editing “${esc(open.title)}”. Save recipe changes it, Save as new leaves it as it is and adds another recipe.</p>` : ''}</div>
      <label class="recipe-field recipe-name-field">Recipe name<input data-recipe-draft-name data-direction value="${esc(recipeDraft.name || '')}" placeholder="My recipe"></label>
      <div id="recipe-steps">${recipeStepRows()}</div>
      <div class="recipe-builder-actions recipe-row-actions"><button type="button" class="button secondary-button" data-recipe-add-step>+ Add step</button><button type="button" class="button secondary-button" data-recipe-save>Save recipe</button>${open ? '<button type="button" class="button secondary-button" data-recipe-save="new">Save as new</button>' : ''}<button type="button" class="button secondary-button" data-recipe-new>New recipe</button></div>
    </section>
    <section class="section"><div class="section-head"><h2>Input</h2><p>Paste text or pick files. Batch runs the recipe once per file and packs the results into a ZIP.</p></div>
      <label class="recipe-field recipe-input-field">Text input<textarea id="recipe-input" data-direction rows="5" placeholder="Paste text, JSON, a URL…"></textarea></label>
      <div class="recipe-input-row"><label class="recipe-field">Files<input type="file" id="recipe-files" multiple></label><button type="button" class="button secondary-button" data-recipe-clear-files hidden>Remove files</button><label class="recipe-check"><input type="checkbox" id="recipe-batch" ${recipeInput.batch ? 'checked' : ''}> Batch: run per file, ZIP the results</label></div>
      <div class="selected-files" data-recipe-file-list style="max-width: 620px; margin: 10px 0"></div>
      <p class="muted" id="recipe-detect" role="status"></p>
      <div class="recipe-run-row"><button type="button" class="button primary-button" data-recipe-run-draft>Run recipe</button><button type="button" class="button secondary-button" data-recipe-stop hidden>Stop</button></div>
      <ol id="recipe-log" class="recipe-log"></ol>
      <div class="encoding-choices" data-encodings hidden></div>
      <div id="recipe-result" class="recipe-result"></div>
    </section>
  </div>`;
}
// Asks for the passwords and keys that the steps need, for one run. Resolves to the completed recipe, or to null if
// the user cancels.
export function withSecrets(recipe) {
  const steps = recipeStepsOf(recipe).map(step => ({ ...step, values: { ...step.values } }));
  const needed = steps.flatMap((step, index) => {
    const fields = byID.get(step.id)?.fields || [];
    return secretsAsked(step, fields).map(field => ({ index, field }));
  });
  if (!needed.length) return Promise.resolve({ ...recipe, steps });
  const dialog = document.createElement('dialog');
  dialog.className = 'lib-dialog secrets-dialog';
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-labelledby', 'secrets-title');
  dialog.innerHTML = `<form method="dialog"><h3 id="secrets-title">Passwords and keys for this recipe</h3>
    <p class="muted">They are used for this run and are not stored.</p>
    ${needed.map(({ index, field }, position) => `<label class="recipe-field">Step ${index + 1}, ${esc(byID.get(steps[index].id).name)}: ${esc(field.label)}${secretInput(field, `name="secret-${position}"`)}</label>`).join('')}
    <div class="create-actions"><button class="button primary-button" value="run">Run recipe</button><button class="button ghost-button" value="cancel" formnovalidate>Cancel</button></div></form>`;
  document.body.append(dialog);
  dialog.addEventListener('input', ({ target }) => setDirection(target));
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      needed.forEach(({ index, field }, position) => {
        const { value } = dialog.querySelector(`[name="secret-${position}"]`);
        if (value || field.type === 'password') steps[index].values = { ...steps[index].values, [field.id]: value };
      });
      dialog.remove();
      resolve(dialog.returnValue === 'run' ? { ...recipe, steps } : null);
    });
    dialog.showModal();
  });
}
// The message for a run that failed, with the step it failed in.
export async function explainStep(error, files = []) {
  const isStep = error instanceof StepError, reason = await goneFiles(files) || explainFailure(isStep ? error.cause : error);
  return isStep ? `${error.step}: ${reason}` : reason;
}
// The files of the input, in the order in which the first step gets them.
function recipeFileRows({ files }) {
  const mover = (file, i, to, way) => `<button type="button" class="icon-button" data-move-file="${i}" data-to="${to}" aria-label="Move ${way} ${esc(file.name)} (${i + 1} of ${files.length})" title="Move ${way} ${esc(file.name)} (${i + 1} of ${files.length})" ${files[to] ? '' : 'disabled'}>${icon(way === 'up' ? 'uparr' : 'downarr', 15)}</button>`;
  return files.map((file, i) => `<div>${icon('file', 15)} <span>${esc(file.name)}</span><small>${size(file.size)}</small>${files.length > 1 ? mover(file, i, i - 1, 'up') + mover(file, i, i + 1, 'down') : ''}<button type="button" class="icon-button" data-remove-file="${i}" aria-label="Remove ${esc(file.name)}" title="Remove ${esc(file.name)}">${icon('close', 15)}</button></div>`).join('')
    + (files.length ? `<div><button type="button" class="button secondary-button" data-add-files>${icon('plus', 15)} Add more files</button></div>` : '');
}
export const recipesRoot = () => document.querySelector('[data-recipes-page]');
function recipeLog(run, message) {
  run.log = [...run.log, message].slice(-200);
  if (run !== recipeRun) return;
  const list = recipesRoot()?.querySelector('#recipe-log');
  if (!list) return;
  const entry = document.createElement('li');
  entry.innerHTML = messageMarkup(message);
  list.append(entry);
  while (list.children.length > 200) list.firstElementChild.remove();
}
export function closeRecipeResults() {
  for (const pane of recipePanes) { pane.takeEdits?.(); pane.entry.output = pane.output; revokeURLs(pane.urls); }
  recipePanes = [];
}
// Whether the last step gave nothing that could be shown, such as an empty text.
const isBlank = value => value == null || typeof value === 'string' && !value.trim() || Array.isArray(value) && !value.length;
const isNothing = output => typeof output === 'object' && output ? Object.entries(output).every(([key, value]) => key === 'secret' || isBlank(value)) : isBlank(output);
// Shows one result of a run: the only one, or that of one file of a batch.
function drawRecipeResult(run, entry) {
  const host = recipesRoot()?.querySelector('#recipe-result');
  if (!host || run !== recipeRun) return;
  const box = document.createElement(run.batch ? 'details' : 'div');
  box.className = 'recipe-file-result';
  const button = (attributes, symbol, label) => `<button type="button" class="button secondary-button" ${attributes} ${run.batch ? `aria-label="${label} the result of ${esc(entry.name)}"` : ''} hidden>${icon(symbol, 17)} ${label}</button>`;
  box.innerHTML = `${run.batch ? `<summary>${esc(entry.name)}${entry.error ? ': failed' : ''}</summary>` : ''}${entry.error ? '' : `<div class="result-tools result-offer" hidden>${button('data-action="copy"', 'copy', 'Copy')}${button('data-recipe-save-result', 'download', 'Download')}</div>`}<div class="result"></div>`;
  const result = box.querySelector('.result');
  const show = () => {
    if (result.childElementCount) return;
    if (entry.error) { result.innerHTML = `<p class="error">${messageMarkup(entry.error)}</p>`; return; }
    if (isNothing(entry.output)) { result.innerHTML = '<p class="result-note">The recipe finished with no text or file output.</p>'; return; }
    const pane = { index: -1, item: run.item, root: box, result, urls: new Set(), output: null, outdated: '', secretInput: run.secret, entry };
    recipePanes.push(pane);
    showResult(pane, entry.output);
    void offerResult(pane);
  };
  const zip = host.querySelector('[data-recipe-zip]')?.parentElement;
  if (zip) zip.before(box); else host.append(box);
  if (!run.batch) { show(); return; }
  // Hundreds of tables and pictures at once would stop the page, so later ones are drawn when they are opened.
  box.addEventListener('toggle', () => { if (box.open) show(); });
  if (run.results.indexOf(entry) < 10) { show(); box.open = true; }
}
// Shows the buttons of a result. Download is for what is in no file of the result, such as its text or a chart. A picture
// with its table comes as a ZIP, because browsers ask before a page may save several files at once.
async function offerResult({ root, output }) {
  const { files = [] } = output, save = root.querySelector('[data-recipe-save-result]');
  save.hidden = !(files.length ? (await resultFiles(output, 'result.txt')).length > files.length
    : resultText(output)?.trim() || output.html || typeof output.preview === 'string' && output.preview || output.canvas || output.chart);
  save.parentElement.hidden = [...save.parentElement.children].every(button => button.hidden);
}
const nameOfResult = ({ label }, item) => (label ?? `${item.id}-result`) + '.txt';
async function downloadRecipeResult({ output, entry, item }) {
  const name = nameOfResult(entry, item), files = (await filesOfResult(output, name)).filter(file => !output.files?.includes(file));
  if (files.length) saveFile(files.length > 1 ? await packageFiles(files, name.slice(0, -4)) : files[0]);
}
// Offers all files of a run as one archive, and the results of a batch that are not files as files.
function drawRecipeZip(run) {
  const host = recipesRoot()?.querySelector('#recipe-result');
  if (!host || run !== recipeRun || run.files < (run.zip ? 1 : 2)) return;
  host.insertAdjacentHTML('afterbegin', `<p><button type="button" class="button secondary-button" data-recipe-zip>${icon('archive', 17)} ${run.files > 1 ? `Download all (${run.files} files, ZIP)` : 'Download as ZIP (1 file)'}</button></p>`);
}
// Asks about the encoding of the files of a run where the bytes do not decide it. Another answer runs the recipe again.
const askEncodings = () => showEncodings(recipesRoot()?.querySelector('[data-encodings]'), recipeRun?.inputs ?? [], () => { if (recipeRun.inputs.every(file => recipeInput.files.includes(file))) void startRecipe(recipeRun.recipe); else toast('Choose the file again and run the recipe.'); });
function drawRecipeRun() {
  const root = recipesRoot();
  if (!root) return;
  closeRecipeResults();
  root.querySelector('[data-recipe-stop]').hidden = !recipeRun?.running;
  root.querySelector('#recipe-log').innerHTML = (recipeRun?.log || []).map(line => `<li>${messageMarkup(line)}</li>`).join('');
  root.querySelector('#recipe-result').innerHTML = '';
  for (const entry of recipeRun?.results || []) drawRecipeResult(recipeRun, entry);
  askEncodings();
  if (recipeRun) drawRecipeZip(recipeRun);
}
// A chart or drawing as a picture and a rendered document as a page.
async function shownAsFile(output, name) {
  const title = name.replace(/(?!^)\.[^.]+$/, '');
  const markup = output?.html || output?.preview;
  if (typeof markup === 'string' && markup) return [{ name: title + '.html', blob: new Blob([/<html[\s>]/i.test(markup) ? markup : `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title></head><body>${markup}</body></html>`], { type: 'text/html' }) }];
  const draw = async () => output?.chart ? (await import('./shared/result-chart.js')).chartPicture(output.chart) : output?.canvas?.toBlob ? imageBlob(output.canvas) : null;
  const blob = await draw().catch(error => { toast(`${title}: ${explainFailure(error)}`); });
  return blob ? [{ name: title + '.png', blob }] : [];
}
// A result as files, for the archive of a batch and for Download. A picture or document that is in no file becomes one, and
// figures beside it are no file of their own, as in resultFiles(). A preview only illustrates the text or figures, and so does
// the reduced picture of Image Dimensions.
async function filesOfResult(output, name) {
  const files = await resultFiles(output, name);
  if (files.length && (output.files?.some(file => file?.blob) || output.isReduced || !output.html && !output.canvas && !output.chart)) return files;
  const shown = await shownAsFile(output, name), hasText = output?.text != null || output?.table || output?.tree !== undefined;
  return shown.length && !hasText ? shown : [...shown, ...files];
}
async function filesOfRun(run) {
  if (!run.zip) return run.results[0]?.output?.files || [];
  return (await Promise.all(run.results.filter(entry => !entry.error).map(entry => filesOfResult(entry.output, nameOfResult(entry, run.item))))).flat();
}
async function saveFile({ blob, name }) {
  if (await hasChanged(blob)) { toast(CHANGED_SINCE, 8000); return; }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.dataset.noLibrary = '';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
async function downloadRecipeZip() {
  for (const pane of recipePanes) { pane.takeEdits?.(); pane.entry.output = pane.output; }
  const packed = await packageFiles(await filesOfRun(recipeRun), 'recipe-results');
  saveFile(packed);
  if (packed.note) toast(packed.note);
}
async function keepRecipeResults(run) {
  if (run.secret || !run.results.some(entry => !entry.error)) return;
  const { item } = run;
  if (!run.zip) { recordGallery({ item }, run.results[0].output); return; }
  const files = await filesOfRun({ ...run, results: run.results.filter(({ output }) => !output?.secret) });
  // A long batch would push everything else out of Your Files.
  for (const { blob, name } of files.length > 20 ? [await packageFiles(files, 'recipe-results')] : files) await recordLibraryFile({ blob, name, toolId: item.id, toolName: item.name });
}
// Whether a part of the page begins above or below what is visible, or so far down that hardly anything of it is.
const isOutside = element => { const { top } = element.getBoundingClientRect(); return top < 0 || top > innerHeight - 160; };
async function startRecipe(chosen) {
  const busy = () => { if (recipeRun?.running) toast('A recipe is already running.'); return recipeRun?.running; };
  if (busy()) return;
  const recipe = await withSecrets(chosen);
  if (!recipe || busy()) return;
  const title = recipe.title || 'Untitled', { text, files } = recipeInput, zip = recipeInput.batch && files.length > 0, batch = zip && files.length > 1;
  const controller = new AbortController(), { signal } = controller;
  const items = recipe.steps.map(step => byID.get(step.id));
  files.forEach(forgetReading);
  const run = recipeRun = { recipe: chosen, inputs: files, title, zip, batch, controller, running: true, secret: items.some(item => item?.secret), item: items.at(-1), log: [], results: [], files: 0 };
  // Run in the list of recipes is far above the log and the result, so the page goes there.
  const runRow = recipesRoot()?.querySelector('.recipe-run-row'), focused = document.activeElement, section = runRow?.parentElement;
  // Without an earlier result the page would be shorter for a moment, and the browser would move it.
  if (section) section.style.minHeight = `${section.offsetHeight}px`;
  drawRecipeRun();
  if (runRow && isOutside(runRow)) runRow.scrollIntoView({ block: 'start' });
  const scrolled = window.scrollY;
  const log = message => { if (run.running) recipeLog(run, message); };
  const runWith = input => runSteps(recipe.steps, input, { find: id => byID.get(id), accepts: fieldAccepts, passOn: handedOver, check: numberProblem, signal, say: log });
  const finish = entry => { run.results.push(entry); drawRecipeResult(run, entry); };
  const labels = zip ? batchLabels(files.map(file => file.name)) : [];
  const named = (output, index) => ({ label: labels[index], output: zip ? namedAfter(output, labels[index], files[index].name) : output });
  let failed = 0, message = '';
  try {
    log(`Recipe: ${title}`);
    if (files.length && text.trim()) log('The text input is not used, because files are chosen.');
    await learnAll(files);
    if (!batch) finish(named(await runWith(files.length ? { files } : { text }), 0));
    else for (const [index, file] of files.entries()) {
      if (signal.aborted) break;
      log(`File ${index + 1}/${files.length}: ${file.name}`);
      try { finish({ name: file.name, ...named(await runWith({ files: [file] }), index) }); }
      catch (error) {
        if (signal.aborted) break;
        failed++;
        const reason = await explainStep(error, [file]);
        log(`  Failed: ${reason}`);
        finish({ name: file.name, error: reason });
      }
    }
  } catch (error) {
    if (!signal.aborted) {
      failed = 1;
      message = `Failed: ${await explainStep(error, files)}`;
      finish({ error: message.slice(8) });
    }
  }
  const done = run.results.length - failed;
  if (signal.aborted) message = `Stopped.${batch ? ` ${done} of ${files.length} files were finished.` : ''}`;
  else if (batch) message = done ? `Done. ${done} of ${files.length} files worked${failed ? `, ${failed} failed` : ''}.` : `Failed: none of the ${files.length} files worked.`;
  log(message || 'Done.');
  run.files = (await filesOfRun(run).catch(() => [])).length;
  run.running = false;
  if (run === recipeRun) {
    askEncodings();
    const stop = recipesRoot()?.querySelector('[data-recipe-stop]');
    if (stop) {
      const focused = document.activeElement === stop;
      stop.hidden = true;
      if (focused) recipesRoot().querySelector('[data-recipe-run-draft]').focus({ preventScroll: true });
    }
    drawRecipeZip(run);
    // Not if the user has scrolled or gone to another field since the start.
    const shown = recipesRoot()?.querySelector('#recipe-result'), now = document.activeElement;
    const isElsewhere = Math.abs(window.scrollY - scrolled) > 2 || now !== focused && now?.matches('input, select, textarea, [contenteditable="true"]');
    section?.style.removeProperty('min-height');
    if (runRow?.isConnected && shown.childElementCount && isOutside(shown) && !isElsewhere) shown.scrollIntoView({ block: 'start' });
  }
  const outcome = signal.aborted ? `Recipe stopped: ${title}.` : message.startsWith('Failed') ? `Recipe failed: ${message.slice(8).split('\n')[0]}` : `Recipe finished: ${title}${failed ? `. ${failed} of ${files.length} files failed.` : ''}`;
  toast(recipesRoot() ? outcome : `${outcome.replace(/[.]?$/, '.')} Open Recipes to see ${done ? 'the result' : 'what happened'}.`);
  // The notice says that the run has ended, and this what came out of it.
  if (!batch && !message && run === recipeRun && recipesRoot()) say(resultInWords(run.results[0].output, { size, hidden: run.secret || Boolean(run.results[0].output?.secret) }));
  void keepRecipeResults(run).catch(() => {});
}
export const refreshRecipes = () => keepFocus(() => refreshParts(recipesPage(), ['.recipe-list', '#recipe-open', '.recipe-builder-actions']));
export function wireRecipesPage() {
  const root = document.querySelector('[data-recipes-page]');
  if (!root) return;
  const stepsEl = root.querySelector('#recipe-steps');
  const detectEl = root.querySelector('#recipe-detect');
  const fileInput = root.querySelector('#recipe-files'), clearButton = root.querySelector('[data-recipe-clear-files]'), fileList = root.querySelector('[data-recipe-file-list]');
  fillTexts(root);
  const persistDraft = () => { draftStored = save('recipe-draft', draftToStore()); };
  const renderSteps = () => keepFocus(() => drawSteps(stepsEl), '[data-recipe-add-step]');
  // Shows another recipe in the builder.
  const openInBuilder = draft => {
    recipeDraft = draft;
    const nameInput = root.querySelector('[data-recipe-draft-name]');
    nameInput.value = recipeDraft.name;
    setDirection(nameInput);
    persistDraft(); renderSteps(); refreshRecipes();
    root.querySelector('#recipe-steps')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    nameInput.focus({ preventScroll: true });
  };
  // Says which step has no tool that can run, instead of leaving it out, and goes there.
  const isIncomplete = () => {
    const missing = missingTool(recipeDraft.steps, id => byID.get(id));
    if (!missing) return false;
    toast(`${missing.message} Choose ${recipeDraft.steps[missing.index].id ? 'another' : 'one'} or remove the step.`);
    stepsEl.querySelector(`[data-step-tool="${missing.index}"]`)?.focus();
    return true;
  };
  function saveRecipe(asNew) {
    const name = (root.querySelector('[data-recipe-draft-name]')?.value || recipeDraft.name || '').trim(), { steps } = recipeDraft;
    if (!name || steps.every(step => !step.id)) { toast('Name the recipe and pick at least one runnable tool.'); return; }
    if (isIncomplete()) return;
    const before = asNew ? undefined : openRecipe(), others = allRecipes().filter(recipe => recipe !== before).map(recipe => recipe.title);
    const title = before?.title === name ? name : freeTitle(name, others);
    // `kind` belongs to recipes whose steps are only the ids of tools.
    const { kind, ...kept } = before || { id: 'custom-' + Date.now(), glyph: 'cyan', icon: 'layers' };
    const recipe = { ...kept, title, text: steps.map(step => byID.get(step.id).name).join(' → '), steps: steps.map(step => storedStep({ ...step, kind: step.kind || 'auto' }, byID.get(step.id).fields)) };
    if (!changePrefs({ recipes: before ? ownRecipes().map(other => other === before ? recipe : other) : [...ownRecipes(), recipe] })) return;
    recipeDraft = { ...recipeDraft, id: recipe.id, name: title };
    const nameInput = root.querySelector('[data-recipe-draft-name]');
    nameInput.value = title;
    setDirection(nameInput);
    persistDraft();
    toast(title === name ? `Recipe "${title}" ${before ? 'changed' : 'saved'}.` : `Another recipe has the name "${name}", so this one is saved as "${title}".`);
    refreshRecipes();
  }
  const showDetect = () => {
    const value = root.querySelector('#recipe-input')?.value || '';
    const detected = detectKind(value);
    if (!detected) { detectEl.textContent = ''; return; }
    const buttons = detected.ids.map(id => `<button type="button" class="text-button" data-detect-pick="${esc(id)}">${esc(byID.get(id)?.name || id)}</button>`).join(' ');
    detectEl.innerHTML = `${esc(detected.label)}${buttons ? ` — start with: ${buttons}` : ''}`;
  };
  const showFileDetect = async files => {
    await learnAll(files);
    if (files !== recipeInput.files) return;
    const candidates = dropCandidates(files).slice(0, 3), kind = kindOfFiles(files, typesOf);
    if (!candidates.length) { detectEl.textContent = ''; return; }
    const buttons = candidates.map(id => `<button type="button" class="text-button" data-detect-pick="${esc(id)}">${esc(byID.get(id)?.name || id)}</button>`).join(' ');
    detectEl.innerHTML = `${kind ? `${files.length > 1 ? 'Files look' : 'File looks'} like ${esc(kind)} — start with` : 'Start with'}: ${buttons}`;
  };
  const drawFiles = () => {
    showFiles(fileInput, recipeInput.files);
    clearButton.hidden = !recipeInput.files.length;
    fileList.innerHTML = recipeFileRows(recipeInput);
    if (recipeInput.files.length) showFileDetect(recipeInput.files); else showDetect();
  };
  const setFiles = files => { recipeInput.files = files; drawFiles(); };
  function moveFile(from, to) {
    const files = [...recipeInput.files], back = to < from;
    files.splice(to, 0, ...files.splice(from, 1));
    setFiles(files);
    // The focus stays on the file. At the end of the list only the way back is left.
    const [up, down] = fileList.querySelectorAll(`[data-move-file="${to}"]`), same = back ? up : down;
    (same.disabled ? back ? down : up : same).focus();
  }
  // Choosing files in the field itself replaces the list.
  function addFiles(button) {
    fileList.querySelector('input')?.remove();
    const picker = Object.assign(document.createElement('input'), { type: 'file', multiple: true, hidden: true });
    onFiles(picker, files => {
      if (!root.isConnected) return;
      setFiles([...recipeInput.files, ...files]);
      fileList.querySelector('[data-add-files]').focus();
    });
    button.after(picker);
    picker.click();
  }
  drawFiles();
  drawRecipeRun();
  function setStepValue(input) {
    const { step, item, field } = stepFieldOf(input);
    if (!field) return;
    const { fields } = item;
    // Emptied text that the step can also receive counts as not set, and so does the default value of a setting.
    const unset = fields.some(other => other.type === 'files') ? '' : field.value;
    if (input.value === unset && field === stepTextField(step, fields) && worksOnText(fields, field)) delete step.values[field.id];
    else step.values = { ...step.values, [field.id]: field.type === 'checkbox' ? input.checked : field.type === 'number' ? (input.value === '' ? null : input.valueAsNumber) : input.value };
    // A password that the user empties is not asked for any more, unless the tool needs it. Without its key, a cipher would
    // use the one of its example.
    if (!input.value && !field.value && step.ask) step.ask = step.ask.filter(id => id !== field.id);
    const note = input.parentElement.querySelector('[data-secret-note]');
    if (note) note.textContent = secretNote(field, step, fields);
    persistDraft();
  }
  root.addEventListener('change', event => {
    if (drawing) return;
    const toolSelect = event.target.closest('[data-step-tool]');
    if (toolSelect) {
      const index = Number(toolSelect.dataset.stepTool);
      const before = recipeDraft.steps[index];
      recipeDraft.steps[index] = recipeStep(toolSelect.value, before?.kind);
      if (openSteps.has(before)) openSteps.add(recipeDraft.steps[index]);
      persistDraft(); renderSteps(); return;
    }
    const kindSelect = event.target.closest('[data-step-kind]');
    if (kindSelect) {
      recipeDraft.steps[Number(kindSelect.dataset.stepKind)].kind = kindSelect.value;
      persistDraft(); return;
    }
    if (event.target.matches('[data-step-field]')) { setStepValue(event.target); return; }
    if (event.target.id === 'recipe-batch') recipeInput.batch = event.target.checked;
    if (event.target === fileInput) setFiles([...fileInput.files]);
  });
  root.addEventListener('input', event => {
    if (event.target.id === 'recipe-input') { recipeInput.text = event.target.value; showDetect(); }
    if (event.target.matches('[data-recipe-draft-name]')) { recipeDraft.name = event.target.value; persistDraft(); }
    if (event.target.matches('[data-step-field]:is(textarea, [type="text"], [type="password"])')) setStepValue(event.target);
  });
  // `toggle` does not rise to the elements around it.
  root.addEventListener('toggle', event => {
    if (!event.target.matches('.recipe-step-values')) return;
    const step = recipeDraft.steps[[...stepsEl.children].indexOf(event.target.parentElement)];
    if (step) openSteps[event.target.open ? 'add' : 'delete'](step);
  }, true);
  root.addEventListener('click', event => {
    const pane = recipePanes.find(one => one.root.contains(event.target));
    pane?.takeEdits?.();
    if (event.target.closest('[data-recipe-save-result]')) { downloadRecipeResult(pane).catch(error => toast(explainFailure(error))); return; }
    const fileButton = event.target.closest('[data-recipe-file-list] button');
    if (fileButton) {
      const { moveFile: from, to, removeFile } = fileButton.dataset;
      if (from) moveFile(Number(from), Number(to));
      else if (removeFile) { setFiles(recipeInput.files.filter((_, i) => i !== Number(removeFile))); fileInput.focus(); }
      else addFiles(fileButton);
      return;
    }
    const remove = event.target.closest('[data-step-remove]');
    if (remove) {
      recipeDraft.steps.splice(Number(remove.dataset.stepRemove), 1);
      if (!recipeDraft.steps.length) recipeDraft.steps.push(recipeStep());
      persistDraft(); renderSteps(); return;
    }
    const move = event.target.closest('[data-step-move]');
    if (move) {
      const index = Number(move.dataset.step);
      const target = index + Number(move.dataset.stepMove);
      if (target < 0 || target >= recipeDraft.steps.length) return;
      [recipeDraft.steps[index], recipeDraft.steps[target]] = [recipeDraft.steps[target], recipeDraft.steps[index]];
      persistDraft(); renderSteps();
      // The focus stays with the step that moved.
      const buttons = [...stepsEl.querySelectorAll(`[data-step-move][data-step="${target}"]`)].filter(button => !button.disabled);
      (buttons.find(button => button.dataset.stepMove === move.dataset.stepMove) || buttons[0])?.focus();
      return;
    }
    if (event.target.closest('[data-recipe-add-step]')) {
      recipeDraft.steps.push(recipeStep());
      persistDraft(); renderSteps(); return;
    }
    const pick = event.target.closest('[data-detect-pick]');
    if (pick) {
      if (!recipeDraft.steps[0] || recipeDraft.steps[0].id) recipeDraft.steps.unshift(recipeStep(pick.dataset.detectPick));
      else recipeDraft.steps[0] = recipeStep(pick.dataset.detectPick);
      persistDraft(); renderSteps();
      root.querySelector('#recipe-steps')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const loadButton = event.target.closest('[data-recipe-load]');
    if (loadButton) {
      const recipe = allRecipes().find(candidate => candidate.id === loadButton.dataset.recipeLoad);
      if (!recipe) return;
      if (!mayReplaceDraft(`Open “${recipe.title}” instead?`)) return;
      const steps = recipeStepsOf(recipe).map(step => ({ ...step, values: { ...step.values } }));
      openInBuilder({ ...(ownRecipes().includes(recipe) ? { id: recipe.id } : {}), name: recipe.title, steps: steps.length ? steps : [recipeStep()] });
      return;
    }
    if (event.target.closest('[data-recipe-new]')) {
      if (mayReplaceDraft('Empty the builder?')) openInBuilder(emptyRecipe());
      return;
    }
    const deleteButton = event.target.closest('[data-recipe-delete]');
    if (deleteButton) {
      const removed = ownRecipes().find(recipe => recipe.id === deleteButton.dataset.recipeDelete);
      if (!removed || !confirm(`Delete the recipe “${removed.title}”? This cannot be undone.`)) return;
      if (!changePrefs({ recipes: ownRecipes().filter(recipe => recipe.id !== removed.id) })) return;
      toast(`Recipe "${removed.title}" deleted.`);
      refreshRecipes();
      return;
    }
    const saveButton = event.target.closest('[data-recipe-save]');
    if (saveButton) { saveRecipe(saveButton.dataset.recipeSave === 'new'); return; }
    if (event.target.closest('[data-recipe-stop]')) { recipeRun?.controller.abort(); return; }
    if (event.target.closest('[data-recipe-zip]')) { downloadRecipeZip().catch(error => toast(explainFailure(error))); return; }
    if (event.target.closest('[data-recipe-clear-files]')) {
      setFiles([]);
      fileInput.focus();
      return;
    }
    const runDraft = event.target.closest('[data-recipe-run-draft]');
    if (runDraft) {
      if (recipeDraft.steps.every(step => !step.id)) { toast('Pick at least one runnable tool first.'); return; }
      if (!isIncomplete()) void startRecipe({ title: recipeDraft.name || 'Draft recipe', steps: recipeDraft.steps });
      return;
    }
    const runSaved = event.target.closest('[data-recipe-run]');
    if (runSaved) {
      const recipe = allRecipes().find(candidate => candidate.id === runSaved.dataset.recipeRun);
      if (recipe) void startRecipe(recipe);
    }
  });
}
