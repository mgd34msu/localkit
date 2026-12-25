// Changes single settings in the YAML block that a Markdown document can start with. No page access.
import { splitFrontmatter } from './frontmatter.js';
import { listNames, writeYAML } from './config-text.js';

// Sets the values of `changes` and adds those of `missing` that the block does not have. Everything else in the block
// stays as it is written, comments included. Returns { text, left }: `left` names the old settings that are not valid
// YAML, which had to be left out.
export async function setFrontmatter(source, changes, missing = {}) {
  const [data, body] = await splitFrontmatter(source);
  const head = data ? source.slice(0, source.length - body.length) : '';
  const block = head.replace(/^[^\n]*\n/, '').replace(/^(?:---|\.\.\.)[\t ]*(?:\r?\n|$)(?![\s\S])/m, '');
  const eol = /\r\n/.test(head) ? '\r\n' : '\n';
  // Every setting has to begin in the same column as the first one.
  const column = /^ *(?=[^\s#])/m.exec(block)?.[0] ?? '', inColumn = text => text.replace(/^(?=.)/gm, column);
  const written = async values => Object.keys(values).length ? (await writeYAML(values)).replaceAll('\n', eol) : '';
  const wrap = async (settings, names) => {
    const added = Object.fromEntries(Object.entries({ ...missing, ...changes }).filter(([name]) => !names.has(name)));
    // Title, author and tags stand in front of the date.
    const order = [...Object.keys(changes), ...Object.keys(missing)].filter(name => name in added);
    return `---${eol}${settings && !settings.endsWith('\n') ? settings + eol : settings}${inColumn(await written(Object.fromEntries(order.map(name => [name, added[name]]))))}---${eol}${body}`;
  };
  if (!block.trim()) return { text: await wrap('', new Set()), left: '' };
  const { parseDocument, isMap } = await import('yaml');
  const { parseYAML } = await import('./numbers.js');
  // Whether a text is a block of settings, and one that has all of `names`.
  const reads = async (text, names = []) => { try { const value = await parseYAML(text) ?? {}; return typeof value === 'object' && !Array.isArray(value) && names.every(name => Object.hasOwn(value, name)); } catch { return false; } };
  if (await reads(block)) {
    const document = parseDocument(block), map = document.contents;
    if (!isMap(map)) return { text: await wrap(block, new Set()), left: '' };
    const names = new Set(map.items.map(pair => String(pair.key?.value ?? pair.key)));
    if (map.flow) {
      // { title: A, draft: true } on one line.
      const { parse } = await import('yaml');
      for (const [name, value] of Object.entries({ ...Object.fromEntries(Object.entries(missing).filter(([name]) => !names.has(name))), ...changes })) document.set(name, document.createNode(parse(await writeYAML({ [name]: value }))[name]));
      return { text: `---${eol}${document.toString({ lineWidth: 0 }).replace(/\r?\n/g, eol)}---${eol}${body}`, left: '' };
    }
    let settings = block;
    for (const pair of [...map.items].reverse()) {
      const name = String(pair.key?.value ?? pair.key);
      if (!Object.hasOwn(changes, name)) continue;
      // "? title" and ": A" below it are the long form of "title: A".
      const long = /\?[\t ]+$/.exec(block.slice(0, pair.key.range[0]))?.[0].length ?? 0;
      const start = pair.key.range[0] - long, end = pair.value?.range?.[1] ?? pair.key.range[1] + /^[\t ]*:?/.exec(block.slice(pair.key.range[1]))[0].length;
      const old = block.slice(start, end), text = inColumn(await written({ [name]: changes[name] })).trim();
      // A list or a value of several lines cannot stand in front of a comment on the same line.
      const behind = old.endsWith('\n') ? '' : /^[\t ]*#[^\r\n]*/.exec(settings.slice(end))?.[0];
      settings = settings.slice(0, start) + (behind && text.includes('\n') ? behind.trim() + eol + column : '') + text + (/\n$/.test(old) ? eol : '') + settings.slice(behind && text.includes('\n') ? end + behind.length : end);
    }
    const result = await wrap(settings, names);
    // An anchor in an old value may be used further down. Then the block is written anew from its values.
    if (await reads(settings, Object.keys(changes).filter(name => names.has(name)))) return { text: result, left: '' };
    const values = document.toJS({ maxAliasCount: 1000 });
    return { text: await wrap(inColumn(await written({ ...values, ...changes })), new Set([...names, ...Object.keys(changes)])), left: '' };
  }
  // A block with mistakes is taken apart at its keys, and the settings that can be read stay.
  const parts = block.split(/^(?=#|[^\s#-][^\n]*?:(?:\s|$))/m), kept = [], left = [], names = new Set();
  for (const part of parts) {
    const name = /^(?:"([^"\n]*)"|'([^'\n]*)'|([^\s#-][^\n]*?)(?<![\t ]))[\t ]*:(?:\s|$)/.exec(part)?.slice(1).find(value => value !== undefined);
    if (name !== undefined && Object.hasOwn(changes, name)) { if (!names.has(name)) kept.push(await written({ [name]: changes[name] })); names.add(name); continue; }
    if ((name === undefined ? /^\s*(?:#.*(?:[\r\n\u2028\u2029]\s*|$))*$/.test(part) : !names.has(name)) && await reads(part)) { kept.push(part); if (name !== undefined) names.add(name); } else left.push(name ?? part.trim().split('\n')[0]);
  }
  const settings = kept.map(part => part.endsWith('\n') ? part : part + eol).join('');
  if (await reads(settings)) return { text: await wrap(settings, names), left: listNames(left) };
  return { text: await wrap('', new Set()), left: listNames(parts.filter(part => part.trim() && !/^#/.test(part)).map(part => part.split(':')[0])) };
}
