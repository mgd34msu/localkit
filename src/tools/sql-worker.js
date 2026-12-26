import Papa from 'papaparse';
import initSqlJs from 'sql.js';
import { columnNames, readTable, tableName } from '../shared/table-files.js';
import { chooseEncoding, readingOf } from '../shared/decode.js';
import { pieceReader } from '../shared/pieces.js';
import { asHex } from './schema.js';

const ROWS = 1000000;
// Texts, comments and names in quotes
const quotedParts = pieceReader(closed => `'(?:[^']|'')*'|--.*|${closed('/\\*[^*]*(?:\\*(?!/)[^*]*)*', '\\*/')}|${closed('\\[[^\\]]*', '\\]')}|\`[^\`]*\`|"((?:[^"]|"")*)"`);
const quoted = name => '"' + name.replaceAll('"', '""') + '"';
const cell = value => value === null || value === undefined ? '' : value instanceof Uint8Array ? '0x' + asHex(value) : String(value);
// Up to version 1.1.0 the column "first name" was called first_name, in every table. Stored queries may still use such
// names, so columns get their earlier name for each statement that cannot be read without it. Returns the statements of
// the query, one by one, and a function for the titles of result columns.
function acceptEarlierNames(db, query, tables, notes) {
  const word = name => new RegExp(`(?<!\\w)${name.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}(?!\\w)`, 'i'), found = new Map(), real = new Set();
  for (const { table, columns } of tables) {
    const names = columns.map((name, i) => ({ table, name, old: tableName(name, 'col' + (i + 1)) }));
    for (const column of names) {
      const key = column.old.toLowerCase();
      if (column.name.toLowerCase() === key) { real.add(key); continue; }
      if (names.some(other => other !== column && [other.name, other.old].some(name => name.toLowerCase() === key))) continue;
      if (!found.has(key)) found.set(key, { old: column.old, columns: [], used: false });
      found.get(key).columns.push(column);
    }
  }
  if (!found.size) return { statements: db.iterateStatements(query), title: name => name };
  const changes = [...found.values()], renamed = new Set(), mixed = new Map();
  for (const item of changes) {
    item.names = [...new Set(item.columns.map(({ name }) => name))];
    item.earlier = word(item.old);
    item.now = item.names.map(name => ({ name, pattern: word(name) }));
  }
  const all = sql => db.exec(sql)[0]?.values || [];
  const change = item => {
    // SQLite refuses to rename a column while a view or a trigger does not fit. They are read again afterwards.
    const readers = all("SELECT type, name, sql FROM sqlite_schema WHERE type IN ('view', 'trigger') ORDER BY rowid");
    for (const type of ['trigger', 'view']) for (const [kind, name] of readers) if (kind === type) db.run(`DROP ${type} ${quoted(name)}`);
    const back = renamed.delete(item);
    if (!back) renamed.add(item);
    for (const { table, name, old } of item.columns) {
      // The query may have removed or renamed the table or the column.
      const [from, to] = back ? [old, name] : [name, old], columns = all(`SELECT name FROM pragma_table_info('${table.replaceAll("'", "''")}')`).flat();
      if (columns.includes(from) && !columns.includes(to)) db.run(`ALTER TABLE ${quoted(table)} RENAME COLUMN ${quoted(from)} TO ${quoted(to)}`);
    }
    for (const [, , sql] of readers) db.run(sql);
  };
  // In double quotes, SQLite takes an unknown name for text, without an error. In backticks it does not.
  const ticks = name => '`' + name.replaceAll('`', '``') + '`', guarded = new Map(changes.flatMap(({ old, names }) => [old, ...names]).map(name => [name.toLowerCase(), name]));
  const strict = quotedParts.replace(query, (whole, name) => name !== undefined && guarded.has(name.replaceAll('""', '"').toLowerCase()) ? ticks(name.replaceAll('""', '"')) : whole);
  const spelled = (text, name, to) => text.replace(new RegExp(ticks(name).replace(/[.*+?^${}()|[\]\\/]/g, '\\$&'), 'gi'), () => to);
  // Without an error, a query inside another one would take a missing name for a column of the outer query, and
  // NATURAL JOIN would find nothing in common. A statement may also ask for such a query through a view.
  const quietly = statement => {
    let text = statement;
    if (/\b(?:select|with|insert|update|delete)\b/i.test(text)) for (const [name, sql] of all("SELECT name, sql FROM sqlite_schema WHERE type = 'view' ORDER BY rowid DESC")) if (name !== 'data' && word(name).test(text)) text += '\n' + sql;
    const nested = /\bselect\b[^]*\bselect\b/i.test(text), natural = /\bnatural\b/i.test(text);
    if (!nested && !natural) return [];
    return changes.filter(({ old, names, earlier, now }) => {
      const key = old.toLowerCase();
      return !now.some(({ pattern }) => pattern.test(text)) && (nested && real.has(key) && earlier.test(text) || natural && new Set(names.map(name => name.toLowerCase())).size + real.has(key) > 1);
    });
  };
  // Changes the names, or the text of the query, so that the statement which caused the error may work. Returns the text.
  const repair = (error, rest) => {
    const missing = changes.find(item => !renamed.has(item) && item.earlier.test(error.message));
    if (missing) { change(missing); return rest; }
    const hits = changes.flatMap(item => [...item.now, { name: item.old, pattern: item.earlier }].filter(({ pattern }) => pattern.test(error.message)).map(({ name }) => ({ item, name }))).sort((a, b) => b.name.length - a.name.length);
    for (const { item, name } of hits) {
      if (!rest.toLowerCase().includes(ticks(name).toLowerCase())) continue;
      // Either the statement uses both names of a column, or the quoted word is no column here and SQLite takes it for text.
      if (renamed.has(item) && name !== item.old) { if (!mixed.has(item)) mixed.set(item, rest); return spelled(rest, name, ticks(item.old)); }
      if (!mixed.has(item)) return spelled(rest, name, quoted(name));
      const text = mixed.get(item);
      mixed.delete(item);
      change(item);
      return [item.old, ...item.names].reduce((text, name) => spelled(text, name, quoted(name)), text);
    }
    throw error;
  };
  // Rows that are added one by one under the earlier names need no change in between.
  const alike = statement => /^\s*insert\b(?![^]*\bselect\b)/i.test(statement) && [...renamed].every(({ earlier, now }) => earlier.test(statement) && !now.some(({ pattern }) => pattern.test(statement)));
  function* statements() {
    let list = db.iterateStatements(strict);
    // Reads the rest of the query again, after the names were changed.
    const again = (text, items) => { list.return(); items.forEach(change); list = db.iterateStatements(text); };
    try {
      for (;;) {
        // Each statement starts with the names of the files. `old` says that those of the one before are still in use.
        let old = renamed.size > 0, checked = false, guesses = [], statement;
        while (!statement) {
          let next;
          try { next = list.next(); }
          catch (error) {
            const rest = list.getRemainingSQL();
            if (old) again(rest, [...renamed]);
            else if (guesses.length) again(rest, guesses);
            else again(repair(error, rest), []);
            old = false;
            guesses = [];
            continue;
          }
          if (next.done) return;
          const text = next.value.getSQL(), rest = () => text + list.getRemainingSQL();
          if (old && !alike(text)) { again(rest(), [...renamed]); old = false; continue; }
          if (!old && !checked) {
            checked = true;
            guesses = quietly(text).filter(item => !renamed.has(item));
            if (guesses.length) { again(rest(), guesses); continue; }
          }
          statement = next.value;
        }
        for (const item of renamed) item.used = true;
        mixed.clear();
        yield statement;
      }
    } finally {
      for (const { used, old, names } of changes) if (used) for (const name of names) notes.push(`The column "${name}" is called ${old} here, because the query does.`);
    }
  }
  // Without a name of its own, a result column is called like its part of the query.
  return { statements: statements(), title: name => strict === query ? name : name.replace(/`((?:[^`]|``)*)`/g, (whole, inner) => guarded.has(inner.replaceAll('``', '`').toLowerCase()) ? quoted(inner.replaceAll('``', '`')) : whole) };
}

self.onmessage = async ({ data: { files, encodings = [], query, wasmUrl } }) => {
  files.forEach((file, i) => { if (encodings[i]) chooseEncoding(file, encodings[i]); });
  const readings = () => files.map(readingOf);
  try {
    const SQL = await initSqlJs({ locateFile: () => wasmUrl });
    const db = new SQL.Database(), notes = [], tables = [];
    const names = columnNames(files.map((file, i) => tableName(file.name, 'data' + (i || ''))));
    for (const [i, file] of files.entries()) {
      const { columns, count, notes: found } = await readTable(file);
      notes.push(...found);
      if (columns.length > 2000) throw new Error(`"${file.name}" has ${columns.length} columns. SQLite can hold 2,000.`);
      tables.push({ table: names[i], columns: columns.map(({ name }) => name) });
      db.run(`CREATE TABLE ${quoted(names[i])} (${columns.map(({ name, type }) => `${quoted(name)} ${type}`).join(', ')})`);
      db.run('BEGIN');
      const statement = db.prepare(`INSERT INTO ${quoted(names[i])} VALUES (${columns.map(() => '?').join(', ')})`);
      for (let row = 0; row < count; row++) statement.run(columns.map(({ values }) => values[row]));
      statement.free();
      db.run('COMMIT');
    }
    if (!names.some(name => name.toLowerCase() === 'data')) db.run(`CREATE VIEW data AS SELECT * FROM ${quoted(names[0])}`);
    const { statements, title } = acceptEarlierNames(db, query, tables, notes);
    const results = [];
    let read = 0;
    try {
      for (const statement of statements) {
        let result = null;
        while (read < ROWS && statement.step()) {
          if (!result) results.push(result = { columns: statement.getColumnNames().map(title), rows: [] });
          result.rows.push(statement.get(null, { useBigInt: true }).map(cell));
          read++;
        }
        const columns = statement.getColumnNames().map(title);
        if (!result && columns.length) results.push({ columns, rows: [] });
        if (read >= ROWS) { notes.push(`Only the first ${ROWS.toLocaleString('en')} rows of the result were read. Add LIMIT to the query to choose others.`); break; }
      }
    } catch (error) { throw new Error('SQL error: ' + (error.message || error)); }
    const [first] = results;
    self.postMessage({ names, results, notes, readings: readings(), csv: first?.rows.length ? Papa.unparse([first.columns, ...first.rows]) : '' });
  } catch (error) { self.postMessage({ error: error.message || String(error), readings: readings() }); }
};
