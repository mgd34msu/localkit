// Tools that the user adds in Settings: one check for importing them and for loading them at the start. A definition
// that passes cannot stop a page from being drawn. Works without a page.
// An import is refused for mistakes that the author can correct. Version 1.1.0 ran tools with some of these mistakes, so
// a definition that is stored already keeps working.
import { customFields } from './fields.js';

const TYPES = new Set(['text', 'textarea', 'select', 'number', 'checkbox', 'files', 'color', 'password', 'date', 'time', 'datetime-local', 'month', 'week', 'range', 'email', 'url', 'tel', 'search', 'hidden']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const asText = value => value == null || typeof value === 'object' ? '' : String(value);

function readField(field, index, stored) {
  if (!isObject(field)) throw new Error(`field ${index + 1} is not an object`);
  const id = asText(field.id);
  if (!id.trim() && !stored) throw new Error(`field ${index + 1} has no id`);
  const type = asText(field.type).toLowerCase(); // Browsers take "Password" for "password" as well.
  const result = { ...field, id, label: asText(field.label) || id.trim() || `Field ${index + 1}`, type: TYPES.has(type) ? type : 'text' };
  if (result.type === 'files') result.accept = [field.accept].flat().map(asText).map(part => part.trim()).filter(Boolean).join(',');
  if (result.type === 'select') {
    if (!Array.isArray(field.options) || !field.options.length && !stored) throw new Error(`the choice "${id}" has no list of options`);
    result.options = field.options.map(option => {
      const [value, label = value] = Array.isArray(option) ? option : isObject(option) ? [option.value, option.label] : [option];
      return [asText(value), asText(label)];
    });
  }
  return result;
}
// Gives fields without an id one of their own, and all but the last of those that share an id.
function withOwnIds(fields) {
  const taken = new Set(fields.map(field => field.id));
  return fields.map((field, index) => {
    if (field.id.trim() && fields.findLastIndex(other => other.id === field.id) === index) return field;
    let number = index + 1;
    while (taken.has(`field-${number}`)) number++;
    taken.add(`field-${number}`);
    return { ...field, id: `field-${number}` };
  });
}
// What a definition is called in messages.
export const customToolName = entry => asText(entry?.name) || asText(entry?.id) || 'a tool without a name';

// Returns { id, name, group, description, fields, run, start }: `run` is the text to store, `start` the function.
// Throws an error that says in a few words why the definition cannot be used. `isBuiltIn` tells ids that are taken.
// `stored` is for definitions that were imported earlier and are now loaded.
export function readCustomTool(entry, isBuiltIn = () => false, { stored = false } = {}) {
  if (!isObject(entry)) throw new Error('it is not an object');
  const id = asText(entry.id), run = asText(entry.run);
  if (!id.trim()) throw new Error('it has no id');
  if (id.includes('?') || id === '__proto__') throw new Error('its id cannot be used in an address');
  if (isBuiltIn(id)) throw new Error('a built-in tool has this id');
  if (entry.fields != null && !Array.isArray(entry.fields)) throw new Error('its fields are not a list');
  const read = customFields((entry.fields || []).map((field, index) => readField(field, index, stored))), fields = stored ? withOwnIds(read) : read;
  const twice = fields.find((field, index) => fields.findIndex(other => other.id === field.id) < index);
  if (twice) throw new Error(`two fields have the id "${twice.id}"`);
  if (!run) throw new Error('it has no run function');
  let start;
  try { start = new Function('return (' + run + ')')(); }
  catch (error) { throw error.name === 'EvalError' ? new Error('this server does not allow custom tools') : new Error(`its run function has an error: ${error.message}`); }
  if (typeof start !== 'function') throw new Error('its run entry is not a function');
  return { id, name: asText(entry.name), group: asText(entry.group) || 'utilities', description: asText(entry.description), fields, run, start };
}
