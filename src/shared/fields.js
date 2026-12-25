// What a tool's fields hold: the values a run receives, and which of them may be stored in the browser.

// Passwords, keys, recovery phrases and text that is about to be encrypted. Never stored.
export const isSecret = field => Boolean(field?.secret) || field?.type === 'password';
// Whether a value of a field may not be stored: always in a secret field, and in a field with secretWhen(value) when that
// says so, such as an address with a password in it.
export const isSecretValue = (field, value) => isSecret(field) || Boolean(typeof value === 'string' && value && field?.secretWhen?.(value));

// Turns what was entered into the values a tool's run() receives.
// `entered` maps field ids to raw values: undefined means the field was never set, so its default applies.
// '' means the user cleared it. A cleared number is reported in `missing` as [{ id, message }], unless the
// field is marked `optional`; the tool then receives '', or undefined if the field has no default value at all.
// A hidden field always has the value that the author of the tool gave it, whatever was stored for it.
export function collectValues(fields, entered) {
  const values = [], missing = [];
  for (const field of fields || []) {
    const raw = entered?.[field.id] ?? undefined;
    const set = value => values.push([field.id, value]);
    if (field.type === 'files') set(raw || []);
    else if (field.type === 'checkbox') set(Boolean(raw === undefined ? field.value : raw));
    else if (field.type === 'hidden') set(raw === undefined ? field.value ?? '' : String(field.value ?? ''));
    else if (field.type !== 'number') set(raw === undefined ? field.value ?? '' : raw);
    else {
      const value = raw === undefined ? field.value ?? '' : typeof raw === 'string' && !raw.trim() ? '' : raw;
      const number = value !== '' ? Number(value) : field.value == null ? field.value : '';
      set(number);
      if (value === '' ? !field.optional : Number.isNaN(number)) missing.push({ id: field.id, message: `Enter a value for ${field.label}.` });
    }
  }
  return { values: Object.fromEntries(values), missing };
}

// A control in the form of a tool has the id of its field as its name, except where the page would then find the control in
// place of a part of the form. No tool of LocalKit has such a field, but one that the user added may have.
export const FORM_MEMBERS = new Set(['elements', 'querySelector', 'addEventListener', 'dispatchEvent', 'setAttribute', 'removeAttribute', 'hasAttribute']);
export const controlName = id => FORM_MEMBERS.has(id) || id.startsWith(':') ? ':' + id : id;
export const fieldOf = control => control.name.replace(/^:/, '');
// By name only: namedItem() also finds the button with the id "run" for a field that is called so.
export const controlOf = (form, id) => Array.prototype.find.call(form.elements, control => control.name === controlName(id)) ?? null;

// The fields of a tool that the user added in Settings. Its number fields without a default value may stay empty, as
// they could in version 1.1.0, which did not know `optional`. Whether they need their file is not known either.
export const customFields = fields => Array.isArray(fields) ? fields.map(field => field?.type === 'number' && [undefined, null, ''].includes(field.value) || field?.type === 'files' ? { optional: true, ...field } : field) : [];

const mapNumbers = (fields, values, change) => Object.fromEntries(Object.entries(values || {})
  .map(([id]) => [id, fields?.find(field => field.id === id)]).map(([id, field]) => [id, field?.type === 'number' ? change(values[id], field) : values[id]]));
// A recipe step stores a number that the user cleared as null, and running the step asks for it. Version 1.1.0 stored
// '' and ran the step with 0, so '' in a stored step means 0, or the default value where a tool needs more than 0.
// toStep() takes entered values, fromStep() returns them.
export const toStep = (fields, entered) => mapNumbers(fields, entered, value => value === '' ? null : value);
// A cleared number can belong to a field that has become a text field since.
export const fromStep = (fields, stored) => Object.fromEntries(Object.entries(mapNumbers(fields, stored, (value, { min, value: standard }) => value === '' ? min > 0 && standard !== '' ? standard ?? '' : 0 : value))
  .map(([id, value]) => [id, value ?? '']));

// The text field that receives text from another tool: the one that says so with `receives`, the address or host that a
// tool is about, or its first text area.
const SUBJECTS = ['url', 'domain', 'host', 'commonName', 'endpoint'];
export const mainTextField = fields => fields.find(field => field.receives) || fields.find(field => field.type === 'textarea' || field.type === 'text' && SUBJECTS.includes(field.id) && fields.some(other => other.type === 'textarea')) || fields.find(field => field.type === 'text');
// The file field whose file a tool reads instead of the text in its main text field, such as 'Open Markdown file'.
// Undefined if the tool uses both (a logo in a QR code), or if a choice such as 'File to Base64' decides.
export function fileInsteadOfText(fields) {
  if (mainTextField(fields)?.id !== 'input') return undefined;
  if (fields.some(field => field.id === 'mode' && field.options?.some(option => /\b(?:file|zip)\b/i.test(option)))) return undefined;
  return fields.find(field => field.type === 'files' && field.id === 'files' && !field.directory && !/image\/\*/.test(field.accept));
}

const TEXT_TYPE = /^(?:\.(?:txt|md|markdown|csv|tsv|json|jsonl|ndjson|geojson|har|gpx|ics|xml|svg|html?|css|js|ts|py|rb|sh|ya?ml|toml|srt|vtt|ass|sha256(?:sums?)?)|text\/[\w.+-]+|application\/json|image\/svg\+xml)$/;
// Whether every type that a file field names is a text, such as CSV or Markdown. Any other file gives such a tool only meaningless characters.
export function takesOnlyText(field) {
  const types = (field.accept || '').toLowerCase().split(',').map(type => type.trim()).filter(Boolean);
  return types.length > 0 && types.every(type => TEXT_TYPE.test(type));
}

export function withoutSecrets(fields, values) {
  const secret = new Set((fields || []).filter(field => isSecretValue(field, values?.[field.id])).map(field => field.id));
  return Object.fromEntries(Object.entries(values || {}).filter(([id]) => !secret.has(id)));
}

// A recipe step as it is stored: without its secret values, but with the ids of those that were filled in,
// so that running the recipe can ask for them.
export function storedStep(step, fields) {
  const filled = (fields || []).filter(field => isSecretValue(field, step.values?.[field.id]) && step.values?.[field.id]).map(field => field.id);
  const { ask: before = [], ...rest } = step;
  const ask = [...new Set([...before, ...filled])];
  return { ...rest, values: withoutSecrets(fields, step.values), ...(ask.length ? { ask } : {}) };
}

// The secret fields a recipe step still needs before it can run.
export const secretsToAsk = (step, fields) => (fields || []).filter(field => (isSecret(field) || field.secretWhen) && !step.values?.[field.id]
  && (step.ask?.includes(field.id) || field.type === 'password' && !field.optional));

// Version 1.1.0 kept secret fields that were not of type password in drafts and presets, and all of them in
// recipes. Removes those values from every profile in `storage` and keeps everything else.
// Returns true if a preset or a saved recipe was changed.
export function removeStoredSecrets(storage, fieldsOf) {
  let changed = false;
  const read = key => { try { return JSON.parse(storage.getItem(key)); } catch { return null; } };
  const update = (key, before, after) => {
    if (JSON.stringify(before) === JSON.stringify(after)) return false;
    storage.setItem(key, JSON.stringify(after));
    return true;
  };
  const cleanSteps = steps => Array.isArray(steps) ? steps.map(step => step?.values ? storedStep(step, fieldsOf(step.id)) : step) : steps;
  for (const key of Array.from({ length: storage.length }, (_, index) => storage.key(index))) {
    const [, name] = key.match(/^localkit:(?:p:[^:]+:)?(draft:.+|presets|preferences|recipe-draft)$/) || [];
    if (!name) continue;
    if (name.startsWith('draft:')) {
      const fields = fieldsOf(name.slice(6)) || [];
      if (!fields.some(field => isSecret(field) || field.secretWhen)) continue;
      const draft = read(key);
      if (draft) update(key, draft, withoutSecrets(fields, draft));
      continue;
    }
    const value = read(key);
    if (!value || typeof value !== 'object') continue;
    if (name === 'recipe-draft') update(key, value, { ...value, steps: cleanSteps(value.steps) });
    else if (name === 'preferences' && Array.isArray(value.recipes)) {
      changed = update(key, value, { ...value, recipes: value.recipes.map(recipe => recipe?.steps ? { ...recipe, steps: cleanSteps(recipe.steps) } : recipe) }) || changed;
    } else if (name === 'presets') {
      changed = update(key, value, Object.fromEntries(Object.entries(value).map(([id, presets]) => [id,
        presets && typeof presets === 'object' ? Object.fromEntries(Object.entries(presets).map(([title, values]) => [title, withoutSecrets(fieldsOf(id), values)])) : presets]))) || changed;
    }
  }
  return changed;
}
