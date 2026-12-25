// Tools that were removed because another tool does the same job. An old id in a link, in a stored list, recipe,
// preset or rule, or on a file in Your Files leads to the tool that replaces it. No page access, so Node can test it.

export const RETIRED = { 'pdf-split-outline': 'pdf-split-bookmarks' };
export const currentId = id => Object.hasOwn(RETIRED, id) ? RETIRED[id] : id;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const retired = id => typeof id === 'string' && Object.hasOwn(RETIRED, id);
// A list of ids, each only once.
const ids = list => Array.isArray(list) && list.some(retired) ? [...new Set(list.map(currentId))] : list;
// Rows or rules that name their tool in `tool`.
const rows = list => Array.isArray(list) ? list.map(row => retired(row?.tool) ? { ...row, tool: currentId(row.tool) } : row) : list;
// Recipe steps. Versions before 1.1.0 stored them as ids.
const steps = list => Array.isArray(list) ? list.map(step => retired(step) ? currentId(step) : retired(step?.id) ? { ...step, id: currentId(step.id) } : step) : list;
const each = (object, change) => isObject(object) ? Object.fromEntries(Object.entries(object).map(([name, value]) => [name, change(value)])) : object;
// An object with one entry for each tool. Entries of a removed tool are joined with those of its successor.
function keyed(object, join) {
  if (!isObject(object) || !Object.keys(object).some(retired)) return object;
  const result = Object.fromEntries(Object.entries(object).filter(([id]) => !retired(id)));
  for (const [id, value] of Object.entries(object)) if (retired(id)) {
    const successor = currentId(id);
    result[successor] = Object.hasOwn(result, successor) ? join(value, result[successor]) : value;
  }
  return result;
}
const PREFERENCES = {
  pinnedTools: ids,
  defaultTools: value => each(value, currentId),
  collections: value => each(value, ids),
  dropRules: rows,
  watchRules: list => Array.isArray(list) ? list.map(rule => retired(rule?.action?.slice?.(5)) && rule.action.startsWith('tool:') ? { ...rule, action: 'tool:' + currentId(rule.action.slice(5)) } : rule) : list,
  recipes: list => Array.isArray(list) ? list.map(recipe => isObject(recipe) ? { ...recipe, steps: steps(recipe.steps) } : recipe) : list,
};
const KEYS = {
  favorites: ids,
  history: ids,
  usage: value => keyed(value, (old, current) => (Number(old) || 0) + (Number(current) || 0)),
  presets: value => keyed(value, (old, current) => ({ ...old, ...current })),
  recent: rows,
  'your-files': rows,
  'result-gallery': rows,
  preferences: value => isObject(value) ? { ...value, ...Object.fromEntries(Object.entries(PREFERENCES).filter(([name]) => value[name] != null).map(([name, change]) => [name, change(value[name])])) } : value,
  'recipe-draft': value => isObject(value) ? { ...value, steps: steps(value.steps) } : value,
};
// A stored value with the ids of removed tools replaced. `name` is the key without 'localkit:' and profile.
export const currentIds = (name, value) => value != null && Object.hasOwn(KEYS, name) ? KEYS[name](value) : value;
