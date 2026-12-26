import { icon } from './icons.js';
import { makeAutosaver } from './autosave.js';
import { drawChart as paintChart } from './shared/charts.js';
import { readableChart } from './shared/chart-reading.js';
import { asKind, columnName as colLetter, createCalculator, ERROR_NOTES, fitNumber, keepUsed, moveReferences, numberIn, readFormula, removing, reordering, showValue, sortNumbers, takeFormulas } from './shared/formulas.js';
import { isInDigits } from './shared/dates.js';
import { readDelimited, readSeparated, withoutOuterBlanks, writeDelimited } from './shared/delimited.js';
import { loadProblem, pageBuild } from './shared/loading.js';
import { decimalMarks, decimalNote, extent, meanNumbers, sumNumbers, withMarks } from './shared/numbers.js';
import { markdownTable } from './shared/render.js';
import { nameInQuery, otherNumbers, previewText, resultTexts, sheetColumns, textHint } from './shared/sheet-sql.js';
import { showEncodings } from './shared/encoding-choice.js';
import { columnsWithText, excelFormula, readTableText, readWorkbook, workbookKind, writeWorkbook } from './shared/sheets.js';
import { keptContext } from './shared/canvas.js';
import { bindMenus, bindShortcuts, createHistory, esc, fileLinks, fileOffer, goneNote, isGone, makeDialog, onEnter, onFiles, oneStop, reasonOf, showAcross, showPresets, undoKeys } from './shared/studio.js';
import { repeatedNote } from './shared/repeated-keys.js';
import { jsonCells, recordsText } from './shared/table-files.js';
import { sortedIndexes } from './shared/tables.js';
import { fileName } from './shared/words.js';
// Data Studio: a spreadsheet-grade table workbench in the house editor
// chrome. Open CSV, TSV, JSON, NDJSON, or XLSX (all sheets become tabs),
// edit cells with a formula bar (=SUM, cell refs, ranges, arithmetic),
// sort by column or header click, filter, find and replace, dedupe, clean,
// pivot (non-destructive preview or into the grid), draw canvas charts with
// PNG export, run DuckDB SQL over the grid as table `data`, watch live
// column statistics, and export to CSV, TSV, JSON, Markdown, HTML, or XLSX.
// The number that statistics, pivot tables and charts use, or null. Dates and times are no amounts.
const amountIn = value => value?.kind === 'date' || value?.kind === 'time' ? null : numberIn(value);
const LINE_BREAK = /\r\n?|\n/g;
const EXPONENT = /^-?\d(?:\.\d+)?e[-+]?\d{1,3}$/i; // 4.28571428571429e-7, as programs write it
const OWN_TEXT = 'application/x-localkit-cell'; // on the clipboard: the text of one cell, which can have several lines
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const countOf = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const sizeOf = (rows, headers) => `${countOf(rows.length, 'row')} × ${countOf(headers.length, 'column')}`;
const MENUS = [
  ['File', [['New workbook', 'new-book'], ['New sheet…', 'create'], ['Close sheet', 'close-sheet'], ['Open data…', 'open'], ['Add row', 'add-row'], ['Add column', 'add-col'], ['Open / export…', 'doc-panel'], ['Export CSV', 'exp:csv'], ['Export TSV', 'exp:tsv'], ['Export JSON', 'exp:json'], ['Export Markdown', 'exp:md'], ['Export HTML', 'exp:html'], ['Export XLSX', 'exp:xlsx']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Delete selected row', 'del-row'], ['Delete selected column', 'del-col'], ['Show all rows', 'clear-filter']]],
  ['Transform', [['Sort A to Z', 'sort:asc'], ['Sort Z to A', 'sort:desc'], ['Filter rows…', 'tool:filter'], ['Find and replace…', 'tool:find'], ['Remove duplicate rows', 'dedupe'], ['Trim and drop empty', 'clean'], ['Build pivot…', 'tool:pivot']]],
  ['Analyze', [['Draw chart…', 'tool:chart'], ['Run SQL…', 'tool:sql'], ['Download chart PNG', 'chart-png']]],
  ['View', [['Grid zoom 100%', 'zoom:100'], ['Grid zoom 125%', 'zoom:125'], ['Grid zoom 150%', 'zoom:150']]],
  ['Help', [['Keyboard shortcuts', 'shortcuts'], ['About Data Studio', 'about']]],
];

export function mountDataStudio(host) {
  host.innerHTML = `<div class="widget-panel data-studio data-editor">
    <div class="editor-menubar" data-menubar>
      ${MENUS.map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('')}
      <span class="spacer"></span>
      <span data-export-result></span>
      <button type="button" class="button primary-button" data-export="csv">Export CSV</button>
    </div>
    <div class="editor-contextbar" data-contextbar>
      <span data-selected-cell>—</span>
      <span class="formula-bar"><textarea data-formula-bar rows="1" aria-label="Formula bar" spellcheck="false" autocapitalize="off"></textarea></span>
      <button type="button" class="button secondary-button" data-undo-btn>Undo</button>
      <button type="button" class="button secondary-button" data-redo-btn>Redo</button>
      <label style="margin:0">Grid <input type="range" min="80" max="160" value="100" data-grid-zoom aria-label="Grid zoom"> <span data-grid-zoom-pct>100%</span></label>
    </div>
    <p role="status">Open a CSV, TSV, JSON, NDJSON, or XLSX file, or create a new sheet.</p>
    <div class="encoding-choices" data-encodings hidden></div>
    <div class="data-ribbon" role="toolbar" aria-label="Data tools">
      <button type="button" class="button button-ghost" data-data-tool="select" aria-pressed="true" title="Select cells and view statistics">${icon('cursor', 20)}<span>Select</span></button>
      <button type="button" class="button button-ghost" data-data-tool="sort" aria-pressed="false" title="Sort rows by a column">${icon('sort', 20)}<span>Sort</span></button>
      <button type="button" class="button button-ghost" data-data-tool="filter" aria-pressed="false" title="Filter rows containing text">${icon('filter', 20)}<span>Filter</span></button>
      <button type="button" class="button button-ghost" data-data-tool="find" aria-pressed="false" title="Find and replace text">${icon('search', 20)}<span>Find</span></button>
      <button type="button" class="button button-ghost" data-data-tool="pivot" aria-pressed="false" title="Pivot table builder">${icon('pivot', 20)}<span>Pivot</span></button>
      <button type="button" class="button button-ghost" data-data-tool="chart" aria-pressed="false" title="Chart builder">${icon('chart', 20)}<span>Chart</span></button>
      <button type="button" class="button button-ghost" data-data-tool="sql" aria-pressed="false" title="DuckDB SQL console">${icon('data', 20)}<span>SQL</span></button>
    </div>
    <div class="data-studio-layout">
      <div class="data-center-col">
        <div class="sheet-tabs" data-sheet-tabs role="tablist" aria-label="Sheets"></div>
        <p class="muted" data-stats></p>
        <div class="grid-scroll" data-grid-scroll tabindex="-1" role="group" aria-label="Table"><table class="data-grid"><thead data-grid-head></thead><tbody data-grid-body></tbody></table></div>
        <div class="editor-group" data-pivot-result hidden><strong>Pivot result</strong>
          <div class="grid-scroll" style="max-height:240px"><table class="data-grid"><thead data-pivot-head></thead><tbody data-pivot-body></tbody></table></div>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-pivot-load>Load pivot into grid</button>
            <button type="button" class="button secondary-button" data-pivot-close>Close pivot</button>
          </div>
        </div>
        <div class="editor-group" data-chart-panel hidden><strong>Chart</strong>
          <canvas data-chart width="760" height="340" role="img" aria-label="Chart"></canvas>
          <div class="widget-controls"><button type="button" class="button secondary-button" data-chart-png>Download chart PNG</button></div>
        </div>
      </div>
      <div class="data-side">
        <div class="editor-group" style="margin-top:0"><strong>Statistics</strong>
          <div data-stats-panel class="muted">No data yet.</div>
        </div>
        <div class="editor-group"><strong>Tools</strong>
          <div data-opt-data="select">
            <p class="hint">Click cells to edit. Arrow keys, Page Up and Page Down move, Enter moves down. F2 or a double-click lets the arrow keys move inside the text, and Escape takes back what was typed. Formulas and cells with several lines are edited in the formula bar above. Header buttons sort.</p>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-add-row>Add row</button>
              <button type="button" class="button secondary-button" data-add-col>Add column</button>
              <button type="button" class="button secondary-button" data-del-row>Delete selected row</button>
              <button type="button" class="button secondary-button" data-del-col>Delete selected column</button>
            </div>
          </div>
          <div data-opt-data="sort" hidden>
            <label>Sort by <select data-sort-col></select></label>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-sort-asc>Sort A to Z</button>
              <button type="button" class="button secondary-button" data-sort-desc>Sort Z to A</button>
            </div>
            <p class="hint">Numbers and dates come first, in their order, then text in alphabetical order. Empty cells stay at the end.</p>
          </div>
          <div data-opt-data="filter" hidden>
            <label>Filter contains <input type="text" data-filter-text placeholder="text"></label>
            <label>In column <select data-filter-col><option value="-1">Any column</option></select></label>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-filter>Filter rows</button>
              <button type="button" class="button secondary-button" data-clear-filter>Show all rows</button>
            </div>
            <p class="hint">Filtering only changes the view. Exports always include every row.</p>
          </div>
          <div data-opt-data="find" hidden>
            <label>Find <input type="text" data-find-text></label>
            <label>Replace <input type="text" data-replace-text></label>
            <label class="switch"><input type="checkbox" data-replace-col><span></span> Selected column only</label>
            <div class="widget-controls"><button type="button" class="button secondary-button" data-replace-all>Replace all</button></div>
          </div>
          <div data-opt-data="pivot" hidden>
            <label>Group by <select data-pivot-group></select></label>
            <label>Values from <select data-pivot-value></select></label>
            <label>Aggregate <select data-pivot-agg><option>sum</option><option>count</option><option>avg</option><option>min</option><option>max</option></select></label>
            <label class="switch"><input type="checkbox" data-pivot-replace><span></span> Replace grid with pivot</label>
            <div class="widget-controls"><button type="button" class="button secondary-button" data-pivot>Build pivot</button></div>
            <p class="hint">By default the pivot previews below the grid. Load it into the grid from there, or tick Replace to swap the grid directly (Undo restores).</p>
          </div>
          <div data-opt-data="chart" hidden>
            <label>Chart title <input type="text" data-chart-title placeholder="(no title)"></label>
            <label>Type <select data-chart-type><option value="bar">Bar</option><option value="line">Line</option><option value="pie">Pie</option></select></label>
            <label>Categories <select data-chart-cat></select></label>
            <label>Values <select data-chart-val></select></label>
            <label>Bar and line color <input type="color" data-chart-color value="#d3f578"></label>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-chart-draw>Draw chart</button>
              <button type="button" class="button secondary-button" data-chart-show>Show chart</button>
            </div>
          </div>
          <div data-opt-data="sql" hidden>
            <label>Example <select data-sql-example>
              <option value="">Custom query…</option>
              <option value="all">All rows (first 100)</option>
              <option value="count">Row count</option>
              <option value="group">Count by first column</option>
              <option value="sum">Sum of first numeric column</option>
            </select></label>
            <label>Query over the current grid as table <code>data</code> <textarea data-sql rows="4" spellcheck="false" style="width:100%">SELECT * FROM data LIMIT 100</textarea></label>
            <label class="switch"><input type="checkbox" data-sql-replace checked><span></span> Replace grid with result</label>
            <p class="hint" data-sql-columns></p>
            <div class="widget-controls"><button type="button" class="button secondary-button" data-sql-run>Run SQL</button></div>
            <pre class="text-output" data-sql-out hidden></pre>
          </div>
        </div>
        <div class="editor-group"><strong>Sheet</strong>
          <label>Name <input type="text" data-sheet-name></label>
          <button type="button" class="button secondary-button" data-sheet-rename>Rename sheet</button>
          <p class="muted" data-sheet-info>—</p>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-dedupe>Remove duplicate rows</button>
            <button type="button" class="button secondary-button" data-clean>Trim and drop empty</button>
          </div>
        </div>
        <div class="editor-group"><strong>Document</strong>
          <label>Open data <input type="file" accept=".csv,.tsv,.txt,.json,.ndjson,.jsonl,.xlsx" data-open></label>
          <label>Separator in text files <select data-separator>
            <option value="">Find automatically</option>
            <option value=",">Comma</option>
            <option value=";">Semicolon</option>
            <option value="&#9;">Tab</option>
            <option value="|">Vertical bar</option>
          </select></label>
          <label>Export base name <input type="text" data-export-name value="data-studio"></label>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-create-open>New sheet…</button>
            <button type="button" class="button secondary-button" data-export="csv">CSV</button>
            <button type="button" class="button secondary-button" data-export="tsv">TSV</button>
            <button type="button" class="button secondary-button" data-export="json">JSON</button>
            <button type="button" class="button secondary-button" data-export="md">Markdown</button>
            <button type="button" class="button secondary-button" data-export="html">HTML</button>
            <button type="button" class="button secondary-button" data-export="xlsx">XLSX</button>
          </div>
          <span data-export-links></span>
        </div>
      </div>
    </div>
    <div class="create-dialog data-create-dialog" data-create-dialog hidden>
      <div class="create-panel" role="dialog" aria-label="Create new sheet">
        <div class="create-head"><strong>New sheet</strong><button type="button" class="icon-button" data-create-close aria-label="Close">✕</button></div>
        <div class="create-body"><div>
          <div class="create-tabs" role="tablist">
            <button type="button" role="tab" data-create-tab="templates" aria-selected="true">Templates</button>
            <button type="button" role="tab" data-create-tab="blank" aria-selected="false">Blank sheet</button>
          </div>
          <div class="create-presets" data-create-presets></div>
          <p class="hint" data-create-summary></p>
        </div>
        <div>
          <label>Sheet name <input type="text" data-create-name value="Sheet1"></label>
          <label>Template <select data-create-template>
            <option value="blank">Blank grid</option>
            <option value="sales">Sample sales data</option>
            <option value="contacts">Sample contacts</option>
          </select></label>
          <label>Rows <input type="number" data-create-rows min="1" max="1000" step="1" value="3"></label>
          <label>Columns <input type="number" data-create-cols min="1" max="52" step="1" value="3"></label>
          <p class="hint">Blank sheets start with letter headers (A, B, C…). Templates include ready sample rows you can edit, chart, and export.</p>
          <button type="button" class="button button-primary" data-create-go>Create sheet</button>
        </div></div>
      </div>
    </div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const status = host.querySelector('[role=status]');
  const say = text => { status.textContent = oneStop(text); };
  // The Open & export dialog is mostly closed, so the menu bar shows the link as well.
  const links = fileLinks(), offer = fileOffer(links, $('[data-export-links]'), $('[data-export-result]'));
  // The sheets, their headers and their rows are replaced and never changed in place, so that Undo can keep them as they were.
  // A row can end before the last column. The cells that it lacks are empty, and a sheet with one cell far to the right stays small.
  // A sheet from a file with decimal commas has `marks`, see decimalMarks(). One from an Excel file can have `formats`, the
  // number formats of its formulas, see takeFormulas(). They move with the cells.
  let sheets = [{ name: 'Sheet1', headers: ['Column A'], rows: [['']] }];
  let activeSheet = 0;
  let headers = sheets[0].headers;
  let rows = sheets[0].rows;
  let viewRows = null; // the rows that the filter shows, in ascending order
  let sel = { r: 0, c: 0 };
  let sortState = null; // {c, dir}
  let pivotData = null; // of the open sheet
  let chart = null; // the chart that was drawn last: its settings, and the headers and rows that it shows
  const syncSheet = () => { const s = sheets[activeSheet]; if (s && (s.headers !== headers || s.rows !== rows)) sheets = sheets.with(activeSheet, { ...s, headers, rows }); };
  const isTable = state => Array.isArray(state.sheets) && state.sheets.length > 0 && state.sheets.every(s => s && Array.isArray(s.headers) && Array.isArray(s.rows));
  // The file behind the links: `stale` gives the reason why it no longer holds the work as it is now, or ''.
  let offered = null;
  const offerFile = (blob, name, stale, again) => { offered = { stale, again }; offer.show(blob, name); };
  // Follows every change. The message stays when the change has none of its own.
  const checkOffer = () => {
    const why = offered?.stale();
    if (!why) return;
    offer.clear();
    say(`${why}. ${offered.again}`);
    offered = null;
  };
  const autosave = makeAutosaver('autosave-data', {
    host, say,
    capture: () => { syncSheet(); return { sheets, activeSheet }; },
    title: state => isTable(state) ? state.sheets.map(sheet => sheet.name).join(', ') : '',
    restore(state) {
      if (!isTable(state)) return;
      // Version 1.1.0 stored the name of a column without a header as null. adoptSheets() makes it an empty text.
      adoptSheets(state.sheets, 'Restored your autosaved spreadsheet.', state.activeSheet);
    },
  });

  // ---- Undo. A step holds all sheets, and for the place where the change was made the sheet, the cell, the filter and
  // the sort arrow before and after it.
  const place = () => ({ sheet: activeSheet, r: sel.r, c: sel.c, view: viewRows, sort: sortState });
  const weighed = new WeakSet();
  const isNew = list => !weighed.has(list) && Boolean(weighed.add(list));
  // Roughly the memory that the sheets take and that no earlier step has counted.
  const newBytes = () => {
    let bytes = 0;
    for (const { rows: list } of sheets) if (isNew(list)) {
      bytes += list.length * 8;
      for (const row of list) if (isNew(row)) for (const cell of row) bytes += 24 + (cell?.length || 0);
    }
    return bytes;
  };
  const calculators = new WeakMap(); // rows -> their calculator
  let change = {}, shownStep = null, position = 0;
  // Undo steps keep rows for long, and the results that belong to them would take more memory than the rows.
  const dropResults = shown => { for (const { rows: list } of shown) if (!sheets.some(sheet => sheet.rows === list)) calculators.delete(list); };
  const history = createHistory({
    capture() {
      if (shownStep) dropResults(shownStep.table.sheets);
      return shownStep = { table: { historyBytes: newBytes(), sheets, ...change } };
    },
    same: () => false,
    restore(step, { index }) {
      const { before, after, still } = (index < position ? shownStep : step).table, to = index < position ? before : after;
      const stays = to.sheet === activeSheet, shown = sheets;
      [shownStep, position] = [step, index];
      ({ sheets } = step.table);
      dropResults(shown);
      if (!stays || !still) [viewRows, sortState] = stays && viewRows ? [to.view, to.sort] : [null, to.sort];
      if (viewRows && !viewRows.includes(to.r)) viewRows = null;
      if (!stays || shown.length !== sheets.length) closePivot(); // it belongs to another sheet
      if (!stays) forgetChart();
      activeSheet = to.sheet;
      ({ headers, rows } = sheets[activeSheet]);
      if (sortState?.c >= headers.length) sortState = null;
      sel = { r: to.r, c: to.c };
      renderSheetTabs();
      renderGrid();
      showCell(to.r, to.c);
    },
    onChange: ({ canUndo, canRedo }) => { checkOffer(); $('[data-undo-btn]').disabled = !canUndo; $('[data-redo-btn]').disabled = !canRedo; },
  });
  const resetHistory = () => { change = {}; history.reset(); position = history.index; };
  // Makes the change that was just made one step. With `still`, every row and column has stayed in its place.
  const commit = (label, before, { still = false, after = place() } = {}) => {
    syncSheet();
    change = { before, after, still };
    history.commit(label);
    position = history.index;
    autosave.schedule();
  };
  // Runs a change of the open sheet and shows the result. `run` returns the message for the user.
  const edit = (label, run, options) => {
    storeTyping(); // a step of its own
    const before = place(), old = [headers, rows], message = run();
    if (headers !== old[0] || rows !== old[1]) {
      sel = { r: clampN(sel.r, 0, rows.length - 1), c: clampN(sel.c, 0, headers.length - 1) };
      commit(label, before, options);
    }
    renderGrid();
    showCell(sel.r, sel.c);
    say(message);
  };

  // ---- Calculating. Every list of rows has its own calculator, so results never belong to other rows.
  const calculatorOf = ({ headers: names, rows: list, marks = '', formats }) => {
    if (!calculators.has(list)) calculators.set(list, createCalculator(list, names.length, marks, formats));
    return calculators.get(list);
  };
  const marksHere = () => sheets[activeSheet]?.marks || '';
  const formatsHere = () => sheets[activeSheet]?.formats;
  const setFormats = formats => { if (formats !== formatsHere()) sheets = sheets.with(activeSheet, { ...sheets[activeSheet], formats }); };
  const openTable = () => ({ headers, rows, marks: marksHere(), formats: formatsHere() });
  const calc = () => calculatorOf(openTable());
  const rawAt = (r, c) => String(rows[r]?.[c] ?? '');
  // The cells as texts for other programs, or as they are `shown` here.
  const computedRows = (sheet = openTable(), { shown = false } = {}) => {
    const own = calculatorOf(sheet), read = shown ? own.shown : own.exact;
    return sheet.rows.map((row, r) => row.map((_, c) => read(r, c)));
  };
  // The columns with a cell that is not empty.
  const usedColumns = () => {
    const used = new Set();
    for (const row of rows) for (let c = 0; c < row.length; c++) if (row[c] !== '') used.add(c);
    return used;
  };
  const filledUp = list => list.map(row => row.length < headers.length ? headers.map((_, c) => row[c] ?? '') : row);
  // Rows for an .xlsx file: formulas that give the same in Excel stay formulas, with their result. The others become their
  // result, and a formula that needs itself is written as it was typed.
  const workbookRows = sheet => {
    const own = calculatorOf(sheet);
    return sheet.rows.map((row, r) => row.map((cell, c) => {
      const text = String(cell ?? '');
      if (!own.isFormula(r, c)) return text;
      const value = own.value(r, c), result = typeof value === 'number' ? value : value.kind === 'time' && value.number < 0 ? value.number : value.iso && isInDigits(value.text) ? value.iso : showValue(value);
      if (result === '#CYCLE!') return text;
      const formula = own.countsCodes(r, c) ? null : excelFormula(text), format = typeof result === 'number' && sheet.formats?.[r]?.[c];
      return formula || format ? { formula, result, format } : result;
    }));
  };
  // Every column of a table through all changes of its name and its place, and the column that the user chose in each list of
  // columns: headers -> { columns, picked }. Undo brings the same headers back, and with them what belongs to them.
  const followed = new WeakMap();
  const columnsOf = list => followed.get(list) ?? followed.set(list, { columns: list.map(() => ({})), picked: {} }).get(list);
  // Gives the open table other headers. from[c] is the place that column c had before. Those beyond the last one are new.
  const changeHeaders = (next, from = [...next.keys()]) => {
    const { columns, picked } = columnsOf(headers);
    followed.set(next, { columns: from.map(c => columns[c] ?? {}), picked });
    headers = next;
  };
  // Where column c of the headers `before` is now, or -1. In another table that has taken the place of theirs, such as the
  // result of a query, it is the column with the same name.
  const columnNow = (before, c) => {
    const old = columnsOf(before), now = columnsOf(headers), name = before[c];
    if (old.picked === now.picked) return now.columns.indexOf(old.columns[c]);
    if (before.slice(0, c + 1).every((text, i) => text === headers[i])) return c;
    return headers.indexOf(name) === headers.lastIndexOf(name) ? headers.indexOf(name) : -1;
  };
  const toCsv = (hdrs, data, delim = ',') => writeDelimited([hdrs, ...data], delim, hdrs.length);
  // A table with more columns than this has only those in view on the page, and the lists of its columns are made when their
  // tool is used.
  const MANY = 200;
  const LISTS = { sort: ['sort-col'], filter: ['filter-col'], pivot: ['pivot-group', 'pivot-value'], chart: ['chart-cat', 'chart-val'] };
  const listed = {}; // the headers in each list
  // Keeps the choice in a list, which the user made or drew a chart or built a pivot table with.
  const pick = name => { const { columns, picked } = columnsOf(listed[name]); picked[name] = columns[$(`[data-${name}]`).value]; };
  const isPicked = name => { const { columns, picked } = columnsOf(headers); return columns.includes(picked[name]); };
  let dataTool = 'select';
  const refreshSelects = (tools = headers.length > MANY ? [dataTool] : Object.keys(LISTS)) => {
    const names = tools.flatMap(tool => LISTS[tool] ?? []).filter(name => listed[name] !== headers);
    const opts = names.length && headers.map((h, i) => `<option value="${i}">${colLetter(i)} · ${esc(h)}</option>`).join('');
    const { columns, picked } = columnsOf(headers);
    for (const name of names) {
      const before = listed[name], other = before && columnsOf(before), at = other && !(name in picked) ? other.columns.indexOf(other.picked[name]) : -1, now = at < 0 ? -1 : columnNow(before, at);
      if (now >= 0) picked[name] = columns[now]; // chosen in another sheet or table
      const select = $(`[data-${name}]`);
      select.innerHTML = (name === 'filter-col' ? '<option value="-1">Any column</option>' : '') + opts;
      if (isPicked(name)) select.value = columns.indexOf(picked[name]);
      listed[name] = headers;
    }
    suggestColumns();
  };
  // Chooses the columns for a chart or a pivot table until the user does: the first one with numbers for the values, and the
  // first column of all for their names. The first column gives the values only when no other has numbers.
  const suggestColumns = (tool = dataTool) => {
    if (tool !== 'chart' && tool !== 'pivot') return;
    const [names, values] = LISTS[tool], namesList = $(`[data-${names}]`), valuesList = $(`[data-${values}]`);
    if (!isPicked(values)) {
      const own = calc(), used = isWide() && usedColumns(), taken = isPicked(names) ? Number(namesList.value) : -1;
      const others = [...headers.keys()].slice(1).concat(0).filter(c => c !== taken), filled = used ? others.filter(c => used.has(c)) : others;
      // Dates are no amounts, and neither are codes such as 007.
      const isMostlyAmounts = c => {
        let cells = 0, amounts = 0;
        for (const value of own.column(c)) if (value !== null && value !== '') { cells++; if (value.kind !== 'code' && amountIn(value) !== null) amounts++; }
        return amounts > cells / 2;
      };
      valuesList.value = filled.find(isMostlyAmounts) ?? filled.find(c => own.column(c).some(value => amountIn(value) !== null)) ?? others[0] ?? 0;
    }
    if (!isPicked(names)) namesList.value = valuesList.value === '0' && headers.length > 1 ? 1 : 0;
  };
  for (const name of Object.values(LISTS).flat()) $(`[data-${name}]`).addEventListener('change', () => { pick(name); suggestColumns(); });
  const chosenColumn = name => { const tools = Object.keys(LISTS).filter(tool => LISTS[tool].includes(name)); refreshSelects(tools); suggestColumns(tools[0]); return Number($(`[data-${name}]`).value || 0); };
  let counted = {}; // the statistics shown last
  const columnStats = c => {
    if (counted.rows === rows && counted.c === c) return counted;
    const own = calc(), values = own.column(c), numeric = [], days = [], distinct = new Set();
    let empty = 0;
    values.forEach((value, r) => {
      const text = own.shown(r, c), amount = amountIn(value);
      if (!text.trim()) { empty++; return; }
      distinct.add(text);
      if (amount !== null) numeric.push(amount); else if (numberIn(value) !== null) days.push(value);
    });
    const sorted = Float64Array.from(numeric).sort(), middle = sorted.length >> 1;
    const byTime = days.sort((a, b) => a.number - b.number);
    counted = {
      rows, c, empty,
      distinct: distinct.size,
      numericCount: numeric.length,
      textCount: rows.length - empty - numeric.length - days.length,
      sum: Number(sumNumbers(numeric)),
      avg: Number(meanNumbers(numeric)),
      min: sorted[0],
      max: sorted.at(-1),
      median: sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2,
      days: days.length ? `Dates and times: ${days.length} · ${showValue(byTime[0])} to ${showValue(byTime.at(-1))}` : '',
      // Whether 3/5/2024 is in March or in May.
      order: days.filter(({ text }) => isInDigits(text)).slice(0, 1).map(({ text, iso }) => `${text} is read as ${iso.slice(0, 10)}`).join(''),
    };
    return counted;
  };
  const updateStats = () => {
    const st = columnStats(sel.c), { write } = calc();
    $('[data-stats]').textContent = `${sheets[activeSheet]?.name || ''} · ${sizeOf(rows, headers)}` +
      (viewRows ? ` · filter showing ${countOf(viewRows.length, 'row')}` : '') +
      (sortState ? ` · sorted by ${colLetter(sortState.c)} ${sortState.dir > 0 ? 'ascending' : 'descending'}` : '');
    const panel = $('[data-stats-panel]');
    if (!rows.length) { panel.textContent = 'No data yet.'; return; }
    const lines = [
      `Selected column ${colLetter(sel.c)} · ${headers[sel.c] || ''}`,
      `Values: ${rows.length} · empty: ${st.empty} · distinct: ${st.distinct}`,
      `Numeric: ${st.numericCount} · text: ${st.textCount}`,
    ];
    if (st.numericCount) lines.push(`Sum ${write(st.sum)} · avg ${write(st.avg)} · median ${write(st.median)}`, `Min ${write(st.min)} · max ${write(st.max)}`);
    if (st.days) lines.push(st.days);
    if (st.order) lines.push(st.order);
    panel.innerHTML = lines.map(l => `<div>${esc(l)}</div>`).join('');
    $('[data-sheet-info]').textContent = `Sheet "${sheets[activeSheet]?.name}" · ${rows.length}×${headers.length}${viewRows ? ` · ${viewRows.length} visible` : ''}`;
  };
  const renderSheetTabs = () => {
    const bar = $('[data-sheet-tabs]'), focused = bar.contains(document.activeElement);
    bar.innerHTML = sheets.map((s, i) => `<span role="presentation" class="sheet-tab ${i === activeSheet ? 'is-active' : ''}"><button type="button" role="tab" data-sheet-tab="${i}" aria-selected="${i === activeSheet}" title="${esc(s.name)}">${esc(s.name)}</button>${sheets.length > 1 ? `<button type="button" data-sheet-close="${i}" title="Close sheet ${esc(s.name)}" aria-label="Close sheet ${esc(s.name)}">×</button>` : ''}</span>`).join('') +
      '<button type="button" class="sheet-tab sheet-tab-add" data-sheet-add aria-label="Add sheet">+</button>';
    bar.querySelectorAll('[data-sheet-tab]').forEach((tab, i) => {
      tab.addEventListener('click', () => switchSheet(i));
      tab.addEventListener('keydown', event => { if (event.key === 'Delete' && !event.repeat) { event.preventDefault(); closeSheet(i); } });
    });
    bar.querySelectorAll('[data-sheet-close]').forEach((button, i) => button.addEventListener('click', () => closeSheet(i)));
    bar.querySelector('[data-sheet-add]').addEventListener('click', openCreateDialog);
    if (focused) bar.querySelector('[aria-selected=true]').focus();
    $('[data-sheet-name]').value = sheets[activeSheet].name;
  };
  const closePivot = () => { pivotData = null; $('[data-pivot-result]').hidden = true; };
  // Shows a sheet from its first cell on.
  const openSheet = i => {
    closePivot();
    forgetChart();
    activeSheet = i;
    ({ headers, rows } = sheets[i]);
    checkOffer();
    viewRows = null;
    sortState = null;
    sel = { r: 0, c: 0 };
    renderSheetTabs();
    renderGrid();
    scroller.scrollLeft = 0;
    drawColumns();
    showCell(0, 0);
  };
  const switchSheet = i => {
    if (i === activeSheet || i < 0 || i >= sheets.length) return;
    syncSheet();
    openSheet(i);
    say(`Sheet "${sheets[i].name}" — ${sizeOf(rows, headers)}.`);
  };
  const closeSheet = i => {
    if (sheets.length <= 1) { say('Keep at least one sheet.'); return; }
    syncSheet();
    const { name } = sheets[i], before = i === activeSheet ? place() : { sheet: i, r: 0, c: 0, view: null, sort: null };
    sheets = sheets.filter((_, other) => other !== i);
    if (i === activeSheet) openSheet(Math.min(i, sheets.length - 1));
    else { if (i < activeSheet) activeSheet--; renderSheetTabs(); }
    commit('Close sheet', before);
    say(`Closed sheet "${name}".`);
  };

  // ---- The grid. Only the rows in view are on the page, and a few above and below them. Empty rows as high as all the
  // others keep the scroll bar right. The row with the focus stays on the page, so that nothing typed is lost. In a table
  // with many columns the same holds for them: `slots` are the columns that every row on the page shows, as { c }, and the
  // empty cells in the place of the others, as { gap } with their width.
  const scroller = $('[data-grid-scroll]'), gridHead = $('[data-grid-head]'), gridBody = $('[data-grid-body]'), bar = $('[data-formula-bar]');
  const AHEAD = 10;
  const drawn = new Map(); // row -> its <tr>
  let rowHeight = 33, blankRow = null, shownHead = null, drawing = false;
  let slots = [], places = new Map(), headSlots = null, columnsShown = 0, columnWidth = 124; // places: column -> its place among the slots
  const rowCount = () => viewRows ? viewRows.length : rows.length;
  // The place of a row in the view, or -1 when the filter hides it.
  const positionOf = r => {
    if (!viewRows) return r < rows.length ? r : -1;
    let low = 0, high = viewRows.length;
    while (low < high) { const middle = (low + high) >> 1; if (viewRows[middle] < r) low = middle + 1; else high = middle; }
    return viewRows[low] === r ? low : -1;
  };
  const inputAt = (r, c) => places.has(c) ? drawn.get(r)?.cells[places.get(c) + 1]?.firstElementChild : undefined;
  // Whether a text fits into a cell of a column. measureCells() finds out how much room there is, in pixels.
  const ruler = document.createElement('canvas').getContext('2d');
  let rooms = [], room = Infinity, digitsWide = 0; // room: for columns without their own, which are as wide as each other
  const fits = (text, c) => text.length < 8 || text.length < 1000 && ruler.measureText(text).width <= (rooms[c] ?? room);
  const filled = new WeakMap(); // field -> the text that was put into it
  const isTyped = input => filled.has(input) && input.value !== filled.get(input);
  // Fills the field of a cell. A number that has no room there is shown with fewer digits, but not while it is edited.
  // A cell with several lines cannot be edited in a field with one line, which would drop the line breaks.
  const fillCell = (input, r, c) => {
    const own = calc(), text = own.shown(r, c), several = /[\r\n]/.test(text), line = several ? text.replace(LINE_BREAK, ' ↵ ') : text;
    const whole = fits(line, c), value = whole ? null : own.value(r, c), formula = own.isFormula(r, c);
    const shown = typeof value === 'number' && (formula || EXPONENT.test(text) && input !== document.activeElement) ? withMarks(fitNumber(value, text => fits(text, c)), marksHere()) : line;
    if (input.value !== shown) input.value = shown;
    filled.set(input, input.value);
    input.readOnly = several;
    input.title = several ? 'Several lines: edit this cell in the formula bar' : formula && ERROR_NOTES[text] ? `${text}: ${ERROR_NOTES[text]}` : whole ? '' : text;
  };
  const fillField = (input, r, c) => {
    input.dataset.cellR = r;
    input.dataset.cellC = c;
    fillCell(input, r, c);
    input.setAttribute('aria-label', `Cell ${colLetter(c)}${r + 1}`);
    input.classList.toggle('is-selected', r === sel.r && c === sel.c);
  };
  const fillRow = (line, r) => {
    line.cells[0].textContent = r + 1;
    slots.forEach(({ c }, i) => { if (c !== undefined) fillField(line.cells[i + 1].firstElementChild, r, c); });
  };
  const refreshCells = () => { for (const [r, line] of drawn) if (r < rows.length) fillRow(line, r); };
  // Browsers draw nothing below 17 to 33 million pixels, which is less than a million rows. In a longer table the scroll bar
  // stands for more than its length, except near both ends. carry() turns a scroll position into the place in the table
  // that it stands for, and back with `from` and `to` exchanged. Both are the largest scroll positions, see reach().
  const TALLEST = 15e6, EDGE = 5000;
  const carry = (at, from, to) => from === to || at <= EDGE ? at : at >= from - EDGE ? at + to - from : EDGE + (at - EDGE) * (to - 2 * EDGE) / (from - 2 * EDGE);
  const reach = () => { const all = rowCount() * rowHeight, rest = gridHead.offsetHeight - scroller.clientHeight; return [Math.min(all, TALLEST) + rest, all + rest]; };
  const scrolledTo = () => carry(scroller.scrollTop, ...reach());
  const scrollTable = top => { scroller.scrollTop = carry(top, ...reach().reverse()); };
  const gapRow = height => {
    const line = document.createElement('tr'), cell = line.insertCell();
    line.className = 'grid-gap';
    line.setAttribute('aria-hidden', 'true');
    cell.colSpan = slots.length + 1;
    cell.style.height = height + 'px';
    return line;
  };
  // Makes `wanted` the children of a node. Those that stay are not moved, because that would take the focus away.
  const arrange = (parent, wanted) => {
    const kept = new Set(wanted);
    drawing = true; // the browser reports a change when a cell with the focus goes away
    for (const child of [...parent.children]) if (!kept.has(child)) child.remove();
    drawing = false;
    let at = parent.firstChild;
    for (const child of wanted) if (child === at) at = at.nextSibling; else parent.insertBefore(child, at);
  };
  const markup = html => { const line = document.createElement('tr'); line.innerHTML = html; return line.firstChild; };
  const isWide = () => headers.length > MANY;
  const wide = c => isWide() ? ` aria-colindex="${c + 2}"` : '';
  // The line between two columns takes one pixel.
  const gapCell = ({ gap }, tag) => `<${tag} class="grid-side" aria-hidden="true"><div style="width:${gap - 1}px"></div></${tag}>`;
  const cellMarkup = slot => slot.gap ? gapCell(slot, 'td') : `<td${wide(slot.c)}><input></td>`;
  const headMarkup = slot => {
    if (slot.gap) return gapCell(slot, 'th');
    const { c } = slot, h = headers[c], attributes = `data-header="${c}" aria-label="Header ${colLetter(c)}"`, several = /[\r\n]/.test(h);
    return `<th${wide(c)}>${several ? `<textarea rows="1" ${attributes}>\n${esc(h)}</textarea>` : `<input value="${esc(h)}" ${attributes}>`}<button type="button" class="header-sort" data-sort-head="${c}" title="Sort by column ${colLetter(c)}" aria-label="Sort by column ${colLetter(c)}"></button></th>`;
  };
  // The columns in view, a few beside them, the one with the focus and `also`.
  const wantedSlots = also => {
    if (!isWide()) return headers.map((_, c) => ({ c }));
    const field = document.activeElement, held = gridBody.contains(field) ? field.dataset.cellC : gridHead.contains(field) ? field.dataset.header ?? field.dataset.sortHead : undefined;
    const step = 4, from = scroller.scrollLeft / columnWidth, to = from + (scroller.clientWidth || innerWidth) / columnWidth;
    const first = clampN(Math.floor(from / step - 1) * step, 0, headers.length - 1), last = clampN(Math.ceil(to / step + 1) * step, first + 1, headers.length);
    const wanted = new Set([held, also].filter(c => c !== undefined && headers[c] !== undefined).map(Number));
    for (let c = first; c < last; c++) wanted.add(c);
    const list = [];
    let end = 0;
    for (const c of [...wanted].sort((a, b) => a - b)) {
      if (c > end) list.push({ gap: (c - end) * columnWidth });
      list.push({ c });
      end = c + 1;
    }
    if (end < headers.length) list.push({ gap: (headers.length - end) * columnWidth });
    return list;
  };
  // Brings the columns in view onto the page. Fields that stay keep what is typed in them.
  const drawColumns = also => {
    const next = wantedSlots(also);
    if (blankRow && next.length === slots.length && next.every(({ c, gap }, i) => c === slots[i].c && gap === slots[i].gap)) return;
    slots = next;
    places = new Map(slots.flatMap(({ c }, i) => c === undefined ? [] : [[c, i]]));
    blankRow = document.createElement('tr');
    blankRow.innerHTML = '<th></th>' + slots.map(cellMarkup).join('');
    for (const [r, line] of drawn) {
      const old = new Map([...line.cells].map(cell => [cell.firstElementChild?.dataset.cellC, cell])), added = [];
      arrange(line, [line.cells[0], ...slots.map(slot => {
        const there = slot.gap ? null : old.get(String(slot.c));
        if (there) return there;
        const cell = markup(cellMarkup(slot));
        if (!slot.gap && r < rows.length) added.push([cell.firstElementChild, slot.c]);
        return cell;
      })]);
      for (const [input, c] of added) fillField(input, r, c);
    }
    renderHead();
  };
  const drawRows = () => {
    const count = rowCount(), height = Math.max(scroller.clientHeight, innerHeight * .6), top = scrolledTo(), shift = top - scroller.scrollTop;
    const last = Math.min(count, Math.ceil((top + height) / rowHeight) + AHEAD);
    const first = clampN(Math.floor(top / rowHeight) - AHEAD, 0, Math.max(0, last - 2 * AHEAD));
    const wanted = Array.from({ length: last - first }, (_, i) => first + i);
    const field = document.activeElement, held = gridBody.contains(field) ? positionOf(Number(field.dataset.cellR)) : -1;
    if (held >= last) wanted.push(held); else if (held >= 0 && held < first) wanted.unshift(held);
    const lines = [];
    let end = 0; // of the lines so far, in pixels
    const leaveGap = to => { if (to - end >= 1) { lines.push(gapRow(to - end)); end = to; } };
    for (const position of wanted) {
      const r = viewRows ? viewRows[position] : position, place = position * rowHeight;
      leaveGap(position < first || position >= last ? carry(place, ...reach().reverse()) : place - shift);
      if (!drawn.has(r)) { drawn.set(r, blankRow.cloneNode(true)); fillRow(drawn.get(r), r); }
      drawn.get(r).setAttribute('aria-rowindex', position + 2);
      lines.push(drawn.get(r));
      end += rowHeight;
    }
    leaveGap(Math.min(count * rowHeight, TALLEST));
    arrange(gridBody, lines);
    const kept = new Set(lines);
    for (const [r, line] of drawn) if (!kept.has(line)) drawn.delete(r);
  };
  const measureCells = () => {
    const fields = [...gridBody.querySelector('tr:not(.grid-gap)')?.querySelectorAll('input') ?? []], [input] = fields;
    if (!input?.clientWidth || isTyped(document.activeElement)) return;
    const { fontStyle, fontWeight, fontSize, fontFamily, paddingLeft, paddingRight } = getComputedStyle(input), before = [rooms, room, digitsWide].join();
    ruler.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
    digitsWide = ruler.measureText('-0123456789.e').width;
    // Safari keeps one more pixel free in a field, for the text cursor.
    const padding = parseFloat(paddingLeft) + parseFloat(paddingRight) + 1.5;
    if (isWide()) [rooms, room] = [[], input.clientWidth - padding];
    else [rooms, room] = [fields.map(field => field.clientWidth - padding), Infinity];
    if ([rooms, room, digitsWide].join() !== before) refreshCells();
  };
  const measureColumns = () => {
    const at = slots.findIndex(({ c }, i) => c !== undefined && slots[i + 1]?.c !== undefined), cells = gridHead.rows[0]?.cells;
    if (!isWide() || at < 0 || !scroller.offsetHeight) return;
    const [left, right] = [cells[at + 1], cells[at + 2]].map(cell => cell.getBoundingClientRect().left);
    const width = (right - left) * scroller.offsetHeight / scroller.getBoundingClientRect().height;
    if (!width || Math.abs(width - columnWidth) < .05) return;
    const from = scroller.scrollLeft / columnWidth;
    columnWidth = width;
    drawColumns();
    scroller.scrollLeft = from * columnWidth;
    drawColumns();
  };
  const measureRows = () => {
    measureColumns();
    measureCells();
    const line = [...gridBody.children].find(node => node.nextSibling && !node.matches('.grid-gap') && !node.nextSibling.matches('.grid-gap'));
    if (!line || !scroller.offsetHeight) return;
    // The page itself may be zoomed, and positions on the screen are not.
    const scale = scroller.getBoundingClientRect().height / scroller.offsetHeight;
    const height = (line.nextSibling.getBoundingClientRect().top - line.getBoundingClientRect().top) / scale;
    if (!height || Math.abs(height - rowHeight) < .1) return;
    const top = scrolledTo() / rowHeight;
    rowHeight = height;
    drawRows();
    scrollTable(top * rowHeight);
    drawRows();
  };
  // The largest row number stands unseen in the first cell of the head, so the columns keep their width in every part of the
  // table. Safari scrolls back to the field with the focus when its width changes.
  const renderHead = () => {
    if (shownHead !== headers || !gridHead.rows.length) {
      drawing = true; // as in arrange()
      gridHead.innerHTML = '<tr aria-rowindex="1"><th><span class="grid-numbers" aria-hidden="true"></span></th>' + slots.map(headMarkup).join('') + '</tr>';
      drawing = false;
    } else if (headSlots !== slots) {
      const [line] = gridHead.rows, old = new Map([...line.cells].map(cell => [cell.firstElementChild?.dataset.header, cell]));
      arrange(line, [line.cells[0], ...slots.map(slot => slot.gap ? markup(headMarkup(slot)) : old.get(String(slot.c)) ?? markup(headMarkup(slot)))]);
    }
    [shownHead, headSlots] = [headers, slots];
    gridHead.querySelector('.grid-numbers').textContent = rows.length;
    gridHead.querySelectorAll('[data-sort-head]').forEach(button => {
      const dir = sortState?.c === Number(button.dataset.sortHead) ? sortState.dir : 0;
      button.textContent = '⇅' + (dir > 0 ? ' ↑' : dir < 0 ? ' ↓' : '');
      button.parentElement.classList.toggle('is-sorted', dir !== 0);
    });
  };
  const renderGrid = () => {
    syncSheet();
    refreshSelects();
    if (columnsShown !== headers.length) { columnsShown = headers.length; drawn.clear(); }
    drawColumns();
    renderHead();
    const table = gridHead.parentElement;
    table.setAttribute('aria-rowcount', rowCount() + 1);
    if (isWide()) table.setAttribute('aria-colcount', headers.length + 1); else table.removeAttribute('aria-colcount');
    refreshCells();
    drawRows();
    measureRows();
    showSelection();
    showSqlColumns();
    autosave.schedule();
  };
  const drawView = () => { drawColumns(); drawRows(); };
  scroller.addEventListener('scroll', drawView, { passive: true });
  // A phone has no room for the long hint.
  const hintInBar = () => { bar.placeholder = bar.clientWidth < 460 ? 'Text or =A1*2' : 'Cell content. Type =SUM(A1:A3) or =B2*1.2 to compute.'; };
  hintInBar();
  const onResize = () => { measureCells(); drawView(); hintInBar(); };
  addEventListener('resize', onResize);
  document.fonts.addEventListener('loadingdone', measureCells);

  // ---- The selected cell
  // While it is used, the formula bar grows with its text, over what is below it. Nothing on the page moves by that.
  const fitBar = () => {
    bar.rows = 1;
    if (document.activeElement !== bar) { bar.scrollTop = 0; return; }
    const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(bar);
    bar.rows = clampN(Math.round((bar.scrollHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)) / parseFloat(lineHeight)) || 1, 1, 6);
  };
  const showSelection = () => {
    const hidden = positionOf(sel.r) < 0;
    $('[data-selected-cell]').textContent = hidden ? '—' : colLetter(sel.c) + (sel.r + 1);
    bar.disabled = hidden;
    bar.value = hidden ? '' : rawAt(sel.r, sel.c);
    fitBar();
    updateStats();
  };
  const selectCell = (r, c) => {
    inputAt(sel.r, sel.c)?.classList.remove('is-selected');
    sel = { r: clampN(r, 0, Math.max(0, rows.length - 1)), c: clampN(c, 0, Math.max(0, headers.length - 1)) };
    inputAt(sel.r, sel.c)?.classList.add('is-selected');
    showSelection();
  };
  // Scrolls to a row, below the header that stays in view.
  const revealRow = r => {
    const top = positionOf(r) * rowHeight, head = gridHead.offsetHeight;
    if (top < 0) return;
    if (top < scrolledTo()) scrollTable(top);
    else if (head + top + rowHeight > scrolledTo() + scroller.clientHeight) scrollTable(head + top + rowHeight - scroller.clientHeight);
    drawRows();
  };
  const showCell = (r, c) => { selectCell(r, c); revealRow(sel.r); };
  const focusCell = (r, c) => {
    revealRow(r);
    if (!places.has(c)) {
      const left = c * columnWidth, all = left + columnWidth + gridHead.rows[0].cells[0].offsetWidth;
      scroller.scrollLeft = left < scroller.scrollLeft ? left : all - scroller.clientWidth;
      drawColumns(c);
    }
    const input = inputAt(r, c);
    if (!input) return;
    input.focus();
    input.select();
    // On a busy computer Firefox goes back to where the table was in the picture before, and the cell would be out of view.
    let isMoved = false;
    const moves = new AbortController();
    for (const type of ['wheel', 'pointerdown']) scroller.addEventListener(type, () => { isMoved = true; }, { passive: true, signal: moves.signal });
    requestAnimationFrame(() => requestAnimationFrame(() => {
      moves.abort();
      if (isMoved || document.activeElement !== input) return;
      revealRow(r);
      showAcross(input);
    }));
  };
  // Gives the focus to the table, when the button that had it can no longer be used. On a phone or tablet the focus in a cell
  // would open the keyboard of the screen. The filter can hide the selected cell. With `stay` nothing is scrolled, so only a
  // cell that can be seen gets the focus.
  const enterTable = ({ stay = false } = {}) => {
    const input = inputAt(sel.r, sel.c), { x, y, width, height } = input?.getBoundingClientRect() ?? {};
    const isSeen = input && document.elementFromPoint(x + width / 2, y + height / 2) === input;
    if (matchMedia('(hover: none) and (pointer: coarse)').matches || positionOf(sel.r) < 0 || stay && !isSeen) scroller.focus({ preventScroll: true });
    else if (stay) { input.focus({ preventScroll: true }); input.select(); }
    else focusCell(sel.r, sel.c);
  };

  // ---- Editing cells
  // Stores the text of a cell. The other cells stay on the page, because the next one may just have been clicked.
  const storeCell = (r, c, text) => {
    const own = calc(), at = { ...place(), r, c }, name = colLetter(c) + (r + 1);
    calculators.delete(rows);
    // As in Excel, another formula keeps the number format of the cell. Any other text ends it.
    const list = formatsHere(), line = list?.[r];
    if (line?.[c] && !(own.isFormula(r, c) && readFormula(text))) { const { [c]: _, ...others } = line; setFormats(list.with(r, others)); }
    rows = rows.with(r, Array.from({ length: Math.max(rows[r].length, c + 1) }, (_, i) => i === c ? text : rows[r][i] ?? ''));
    own.edited(rows, r, c, formatsHere());
    calculators.set(rows, own);
    commit('Edit ' + name, at, { still: true, after: at });
    refreshCells();
    showSelection();
    suggestColumns();
    if (own.isFormula(r, c)) {
      const shown = own.shown(r, c);
      say(`${name} = ${shown}` + (ERROR_NOTES[shown] ? `: ${ERROR_NOTES[shown]}.` : ''));
    } else if (text.startsWith('=')) say(`${name} is kept as text, because it is not a formula that Data Studio can calculate. It knows + - * / and SUM, AVERAGE, MIN, MAX, COUNT and COUNTA.`);
  };
  const storeInput = input => {
    const r = Number(input.dataset.cellR), c = Number(input.dataset.cellC);
    if (r < rows.length && !input.readOnly && isTyped(input)) storeCell(r, c, input.value);
  };
  const storeBar = () => {
    if (!bar.disabled && bar.value !== rawAt(sel.r, sel.c).replace(LINE_BREAK, '\n')) storeCell(sel.r, sel.c, bar.value);
  };
  const storeHeader = field => {
    const c = Number(field.dataset.header);
    if (field.value === headers[c].replace(LINE_BREAK, '\n')) return;
    changeHeaders(headers.with(c, field.value));
    shownHead = headers; // the field shows it already
    const at = { ...place(), c };
    commit('Rename column', at, { still: true, after: at });
    refreshSelects();
    updateStats();
  };
  // Stores what is typed in the field with the focus. The browser reports a change only when the field is left.
  const storeTyping = () => {
    const field = document.activeElement;
    if (field === bar) storeBar();
    else if (gridBody.contains(field)) storeInput(field);
    else if (gridHead.contains(field) && field.dataset.header) storeHeader(field);
  };
  // The same in the middle of typing, when something else is about to happen. The field keeps the text as typed, also of a
  // formula, whose result would otherwise take its place.
  const storeWhileTyping = () => {
    const field = document.activeElement, isCell = gridBody.contains(field) && isTyped(field), { value: typed, selectionStart, selectionEnd } = field, before = rows;
    storeTyping();
    if (!isCell || rows === before) return;
    if (field.value !== typed) { field.value = typed; field.setSelectionRange(selectionStart, selectionEnd); }
    filled.set(field, typed);
    typingStored();
  };
  // After code has stored and filled the field with the focus: from here Ctrl+Z belongs to the history again, not to the
  // browser, which can undo only what was typed since. An input event without a type says so, see watchTyping().
  const typingStored = () => document.activeElement.dispatchEvent(new Event('input', { bubbles: true }));
  // Goes on in the formula bar: with everything selected, as a cell is after an arrow key, or at the same place in the text.
  const allSelected = input => input.selectionStart === 0 && input.selectionEnd === input.value.length;
  // The cell in which the arrow keys move inside the text, after F2 or a double-click. Its text is there from the first to
  // the last letter, so formulas and cells with several lines go to the formula bar.
  let editing = null;
  const editInCell = input => {
    const [r, c] = cellOf(input);
    if (input.readOnly || calc().isFormula(r, c) && !isTyped(input)) { input.setSelectionRange(input.value.length, input.value.length); editInBar(input); return; }
    editing = input;
    say(`Editing ${colLetter(c)}${r + 1}. The arrow keys move inside the text. Enter ends it, and Escape takes back what was typed.`);
  };
  const editInBar = input => {
    const all = allSelected(input), text = calc().shown(...cellOf(input)), isText = bar.value === text.replace(LINE_BREAK, '\n');
    const [from, to] = [input.selectionStart, input.selectionEnd].map(at => isText ? takeOut(text, 0, at)[0].replace(LINE_BREAK, '\n').length : bar.value.length);
    bar.focus();
    if (all) bar.select(); else bar.setSelectionRange(from, to);
  };
  gridHead.addEventListener('change', event => { if (!drawing) storeHeader(event.target); });
  gridHead.addEventListener('click', event => {
    const c = Number(event.target.closest('[data-sort-head]')?.dataset.sortHead ?? -1);
    if (c >= 0) sortByCol(c, sortState?.c === c && sortState.dir > 0 ? -1 : 1);
  });
  const cellOf = input => [Number(input.dataset.cellR), Number(input.dataset.cellC)];
  for (const type of ['focusin', 'focusout']) gridBody.addEventListener(type, ({ target }) => {
    if (drawing || !target.dataset.cellR) return;
    editing = null;
    if (type === 'focusin') selectCell(...cellOf(target));
    if (!isTyped(target)) fillCell(target, ...cellOf(target));
  });
  gridBody.addEventListener('change', event => { if (!drawing) storeInput(event.target); });
  gridBody.addEventListener('dblclick', ({ target }) => { if (target.dataset.cellR) editInCell(target); });
  gridHead.addEventListener('keydown', event => {
    const field = event.target;
    if (event.key !== 'Escape' || event.isComposing || !field.dataset.header) return;
    const text = headers[Number(field.dataset.header)].replace(LINE_BREAK, '\n');
    if (field.value === text) return;
    event.preventDefault();
    field.value = text;
    field.select();
    typingStored();
  });
  // Takes a part out of the line that stands for a text with several lines. Returns that part and the rest, both with their line breaks.
  const takeOut = (text, from, to) => {
    let taken = '', rest = '', at = 0;
    text.split(/(\r\n?|\n)/).forEach((piece, i) => {
      const isBreak = i % 2 > 0, length = isBreak ? 3 : piece.length, start = clampN(from - at, 0, length), end = clampN(to - at, 0, length);
      at += length;
      if (isBreak) { if (end > start) taken += piece; else rest += piece; return; }
      taken += piece.slice(start, end);
      rest += piece.slice(0, start) + piece.slice(end);
    });
    return [taken, rest];
  };
  // The browser itself would copy the line that stands for several lines or a number without the digits that have no room.
  // It cuts nothing from a cell with several lines.
  for (const type of ['copy', 'cut']) gridBody.addEventListener(type, event => {
    const input = event.target, { selectionStart: from, selectionEnd: to } = input, text = calc().shown(...cellOf(input));
    if (from === to || !input.readOnly && (!allSelected(input) || isTyped(input) || input.value === text)) return;
    const [taken, rest] = input.readOnly ? takeOut(text, from, to) : [text, ''];
    event.clipboardData.setData('text/plain', taken);
    event.clipboardData.setData(OWN_TEXT, '1');
    event.preventDefault();
    if (type === 'copy') return;
    storeCell(...cellOf(input), rest);
    input.setSelectionRange(from, from);
    typingStored();
  });
  // The browser's own menu offers Cut and Paste only for a field that can be edited while the menu is made.
  gridBody.addEventListener('contextmenu', ({ target }) => {
    if (!target.readOnly) return;
    target.readOnly = false;
    setTimeout(() => { target.readOnly = true; });
  });
  // Puts a block of cells into the grid, with its first cell at row r and column c. Row -1 is the header. Rows that the
  // filter hides are left alone, and rows and columns that are missing are added.
  const pasteBlock = (r, c, block) => edit('Paste', () => {
    const width = extent([1, ...block.map(line => line.length)])[1], names = [...headers];
    while (names.length < c + width) names.push('Column ' + colLetter(names.length));
    const filled = (row, line) => Array.from({ length: Math.max(row.length, c + width) }, (_, k) => k >= c && k < c + width ? line[k - c] ?? '' : row[k] ?? '');
    const cells = r < 0 ? block.slice(1) : block, start = r < 0 ? 0 : positionOf(r), next = [...rows];
    const added = []; // rows that the filter shows
    cells.forEach((line, i) => {
      const to = (viewRows ? viewRows[start + i] : start + i) ?? next.length;
      if (to >= next.length) added.push(next.length);
      next[to] = filled(next[to] ?? [], line);
    });
    if (viewRows && added.length) viewRows = [...viewRows, ...added];
    if (r < 0 || names.length > headers.length) changeHeaders(r < 0 ? filled(names, block[0]) : names);
    rows = next;
    if (r >= 0) sel = { r, c };
    return `Pasted ${block.length} row${block.length === 1 ? '' : 's'} × ${width} column${width === 1 ? '' : 's'}.`;
  });
  // The cells on the clipboard, or null for text that belongs into one cell. Spreadsheets put a cell with line breaks in quotes.
  const copiedBlock = data => {
    const text = data.getData('text/plain').replace(/\r?\n$/, '');
    if (data.getData(OWN_TEXT) || !/[\t\r\n]/.test(text)) return null;
    return readDelimited(data.getData('text/plain'), '\t', { pasted: true });
  };
  gridBody.addEventListener('paste', event => {
    const input = event.target, block = copiedBlock(event.clipboardData), [r, c] = cellOf(input);
    const isOne = block?.length === 1 && block[0].length === 1, pasted = isOne ? block[0][0] : event.clipboardData.getData('text/plain').replace(/\r?\n$/, '');
    // A field with one line would put spaces in the place of the line breaks.
    if (!block && !input.readOnly && !/[\r\n]/.test(pasted)) return;
    event.preventDefault();
    const text = input.readOnly ? calc().shown(r, c) : input.value, { selectionStart: from, selectionEnd: to } = input;
    storeTyping(); // a step of its own
    if (block && !isOne) { pasteBlock(r, c, block); focusCell(r, c); }
    else {
      const start = takeOut(text, 0, from)[0] + pasted;
      storeCell(r, c, start + takeOut(text, to, Infinity)[0]);
      const at = start.replace(LINE_BREAK, input.readOnly ? ' ↵ ' : '\n').length;
      input.setSelectionRange(at, at);
    }
    typingStored();
  });
  gridHead.addEventListener('paste', event => {
    const block = event.target.dataset.header && copiedBlock(event.clipboardData);
    if (!block) return;
    const field = event.target, c = Number(field.dataset.header), { value, selectionStart, selectionEnd } = field;
    // One cell goes into the text of the header, and more of them take the place of the header and of the cells below.
    const isOne = block.length === 1 && block[0].length === 1, start = value.slice(0, selectionStart) + block[0][0];
    const cells = isOne ? [[start + value.slice(selectionEnd)]] : block;
    event.preventDefault();
    storeTyping();
    pasteBlock(-1, c, cells);
    const shown = gridHead.querySelector(`[data-header="${c}"]`), at = start.replace(LINE_BREAK, '\n').length;
    shown.focus();
    if (isOne) shown.setSelectionRange(at, at);
    typingStored();
  });
  for (const type of ['input', 'focus', 'blur']) bar.addEventListener(type, fitBar);
  bar.addEventListener('change', storeBar);
  bar.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.isComposing) {
      event.preventDefault();
      bar.value = rawAt(sel.r, sel.c);
      focusCell(sel.r, sel.c);
      return;
    }
    if (event.key !== 'Enter' || event.isComposing || event.shiftKey) return;
    event.preventDefault();
    if (event.altKey) {
      bar.setRangeText('\n', bar.selectionStart, bar.selectionEnd, 'end');
      bar.dispatchEvent(new Event('input', { bubbles: true }));
      return;
    }
    storeBar();
    focusCell(sel.r, sel.c);
  });
  const travel = (go, done, nothing) => {
    const field = document.activeElement, inGrid = gridBody.contains(field), header = gridHead.contains(field) && field.dataset.header;
    say(go() ? done : nothing);
    if (inGrid) focusCell(sel.r, sel.c); else if (field.disabled) enterTable(); else if (header) gridHead.querySelector(`[data-header="${header}"]`)?.focus();
  };
  const undo = () => travel(history.undo, 'Undone.', 'Nothing to undo.');
  const redo = () => travel(history.redo, 'Redone.', 'Nothing to redo.');
  $('[data-undo-btn]').addEventListener('click', undo);
  $('[data-redo-btn]').addEventListener('click', redo);

  // ---- Moving rows and columns
  const follow = moves => row => row.some(text => String(text).startsWith('=')) ? row.map(text => moveReferences(String(text), moves)) : row;
  // Puts the rows into a new order, or leaves some out: row order[i] becomes row i. Formulas and the filter follow. The
  // selection keeps its place in the view.
  const moveRows = order => {
    const places = new Array(rows.length).fill(-1), selected = positionOf(sel.r);
    order.forEach((from, to) => { places[from] = to; });
    const removed = places.flatMap((to, from) => to < 0 ? [from] : []);
    rows = order.map(from => rows[from]).map(follow({ rows: removed.length ? removing(removed) : reordering(order) }));
    const formats = formatsHere();
    if (formats) setFormats(order.map(from => formats[from]));
    viewRows &&= viewRows.map(r => places[r]).filter(r => r >= 0).sort((a, b) => a - b);
    if (viewRows?.length) sel.r = viewRows[clampN(selected, 0, viewRows.length - 1)];
  };
  const keepColumns = kept => {
    const stays = new Set(kept), removed = headers.map((_, c) => c).filter(c => !stays.has(c));
    changeHeaders(kept.map(c => headers[c]), kept);
    rows = rows.map(row => row.filter((_, c) => stays.has(c))).map(follow({ columns: removing(removed) }));
    const formats = formatsHere();
    if (formats) { const places = new Map(kept.map((from, to) => [String(from), to])); setFormats(formats.map(line => line && Object.fromEntries(Object.entries(line).filter(([c]) => places.has(c)).map(([c, format]) => [places.get(c), format])))); }
    sortState = kept.includes(sortState?.c) ? { ...sortState, c: kept.indexOf(sortState.c) } : null;
  };
  const sortByCol = (c, dir) => edit('Sort', () => {
    const own = calc(), order = sortedIndexes(rows.map((_, r) => own.shown(r, c)), { descending: dir < 0, marks: marksHere(), numbers: sortNumbers(own.column(c)) });
    if (order.some((from, to) => from !== to)) moveRows(order);
    sortState = { c, dir };
    return `Sorted ${dir > 0 ? 'A to Z' : 'Z to A'} by ${headers[c]}.`;
  });
  const sortBy = dir => sortByCol(chosenColumn('sort-col'), dir);
  $('[data-sort-asc]').addEventListener('click', () => sortBy(1));
  $('[data-sort-desc]').addEventListener('click', () => sortBy(-1));
  $('[data-add-row]').addEventListener('click', () => edit('Add row', () => {
    rows = [...rows, ['']];
    sel = { r: rows.length - 1, c: sel.c };
    if (viewRows) viewRows = [...viewRows, sel.r];
    return 'Row added.';
  }));
  $('[data-add-col]').addEventListener('click', () => edit('Add column', () => {
    changeHeaders([...headers, 'Column ' + colLetter(headers.length)]);
    rows = [...rows]; // for a calculator of its own
    return 'Column added.';
  }, { still: true }));
  const selectionHidden = () => {
    if (positionOf(sel.r) >= 0) return false;
    say('No row is selected, because the filter hides every row. Show all rows first.');
    return true;
  };
  $('[data-del-row]').addEventListener('click', () => {
    if (rows.length <= 1) { say('Keep at least one row.'); return; }
    if (selectionHidden()) return;
    edit('Delete row', () => {
      const at = sel.r;
      moveRows(rows.map((_, r) => r).filter(r => r !== at));
      return `Row ${at + 1} deleted.`;
    });
  });
  $('[data-del-col]').addEventListener('click', () => {
    if (headers.length <= 1) { say('Keep at least one column.'); return; }
    if (selectionHidden()) return;
    edit('Delete column', () => {
      const at = sel.c;
      keepColumns(headers.map((_, c) => c).filter(c => c !== at));
      return `Column ${colLetter(at)} deleted.`;
    });
  });
  $('[data-filter]').addEventListener('click', () => {
    const typed = $('[data-filter-text]').value.trim(), needle = typed.toLowerCase();
    const col = chosenColumn('filter-col'), own = calc();
    const matches = (r, c) => own.shown(r, c).toLowerCase().includes(needle);
    viewRows = needle ? rows.map((_, r) => r).filter(r => col >= 0 ? matches(r, col) : rows[r].some((_, c) => matches(r, c))) : null;
    renderGrid();
    showCell(positionOf(sel.r) < 0 ? viewRows[0] ?? sel.r : sel.r, sel.c);
    say(!needle ? 'Showing all rows.' : rowCount() === 1 ? `1 row matches "${typed}".` : `${rowCount()} rows match "${typed}".`);
  });
  $('[data-clear-filter]').addEventListener('click', () => { viewRows = null; $('[data-filter-text]').value = ''; renderGrid(); showCell(sel.r, sel.c); say('Showing all rows.'); });
  $('[data-replace-all]').addEventListener('click', () => {
    const find = $('[data-find-text]').value;
    const repl = $('[data-replace-text]').value;
    if (!find) { say('Type a find text first.'); return; }
    const colOnly = $('[data-replace-col]').checked ? sel.c : -1;
    edit('Replace', () => {
      let count = 0;
      const replaced = rows.map(row => row.map((v, c) => {
        const parts = colOnly >= 0 && c !== colOnly ? [] : String(v ?? '').split(find);
        if (parts.length < 2) return v;
        count += parts.length - 1;
        return parts.join(repl);
      }));
      if (count) rows = replaced;
      return `Replaced ${count} occurrences${colOnly >= 0 ? ' in column ' + colLetter(colOnly) : ''}.`;
    }, { still: true });
  });
  $('[data-dedupe]').addEventListener('click', () => edit('Remove duplicates', () => {
    const before = rows.length, seen = new Set(), own = calc();
    const wanted = rows.map((_, r) => r).filter(r => {
      const cells = rows[r].map((_, c) => own.shown(r, c)), key = JSON.stringify(cells.slice(0, cells.findLastIndex(Boolean) + 1));
      return !seen.has(key) && Boolean(seen.add(key));
    });
    const order = wanted.length < before ? keepUsed(rows, wanted) : wanted, stay = order.length - wanted.length;
    if (order.length < before) moveRows(order);
    const gone = before - order.length, removed = `Removed ${countOf(gone, 'duplicate row')}.`;
    return !stay ? removed : `${gone ? `${removed} ${stay} more` : countOf(stay, 'duplicate row')} ${stay === 1 ? 'stays, because formulas use it' : 'stay, because formulas use them'}.`;
  }));
  $('[data-clean]').addEventListener('click', () => edit('Trim and drop empty', () => {
    const trimmed = rows.map(row => row.some(v => String(v ?? '').trim() !== v) ? row.map(v => String(v ?? '').trim()) : row);
    if (trimmed.some((row, r) => row !== rows[r])) rows = trimmed;
    const wanted = rows.map((_, r) => r).filter(r => rows[r].some(v => v !== '')), stay = [];
    if (!wanted.length) { [headers, rows, viewRows, sortState] = [['Column A'], [['']], null, null]; setFormats(); }
    else {
      const used = usedColumns(), wantedColumns = headers.map((_, c) => c).filter(c => used.has(c));
      const columns = wantedColumns.length < headers.length ? keepUsed(rows, wantedColumns, { columns: headers.length }) : wantedColumns, order = wanted.length < rows.length ? keepUsed(rows, wanted) : wanted;
      if (order.length > wanted.length) stay.push(countOf(order.length - wanted.length, 'empty row'));
      if (columns.length > wantedColumns.length) stay.push(countOf(columns.length - wantedColumns.length, 'empty column'));
      if (order.length < rows.length) moveRows(order);
      if (columns.length < headers.length) keepColumns(columns);
    }
    const one = stay.length === 1 && stay[0].startsWith('1 ');
    return 'Trimmed cells and dropped empty rows and columns.' + (stay.length ? ` ${stay.join(' and ')} ${one ? 'stays' : 'stay'}, because formulas use ${one ? 'it' : 'them'}.` : '');
  }));
  const buildPivotData = () => {
    const g = chosenColumn('pivot-group'), v = chosenColumn('pivot-value'), agg = $('[data-pivot-agg]').value;
    const groups = new Map(), own = calc(), names = own.column(g), values = own.column(v);
    const isFilled = r => own.shown(r, v).trim() !== '';
    // Dates and times are calculated only in a column that has nothing else to calculate with.
    const kinds = new Set(values.filter(value => numberIn(value) !== null).map(value => value.kind === 'date' || value.kind === 'time' ? value.kind : 'number'));
    const kind = kinds.size === 1 ? [...kinds][0] : 'number', canAdd = kind !== 'date' || agg !== 'sum';
    let left = 0;
    values.forEach((value, r) => {
      const key = own.shown(r, g);
      if (!groups.has(key)) groups.set(key, { name: names[r], count: 0, nums: [] });
      if (!isFilled(r)) return;
      const group = groups.get(key), number = kind === 'number' ? amountIn(value) : value.kind === kind ? value.number : null;
      group.count++;
      if (number !== null && canAdd) group.nums.push(number); else left++;
    });
    const list = [...groups], order = sortedIndexes(list.map(([key]) => key), { marks: marksHere(), numbers: sortNumbers(list.map(([, { name }]) => name)) });
    const outRows = order.map(i => list[i]).map(([key, { count, nums }]) => {
      if (agg === 'count') return [key, String(count)];
      if (!nums.length) return [key, '']; // nothing to calculate with is not zero
      const number = Number(agg === 'sum' ? sumNumbers(nums) : agg === 'avg' ? meanNumbers(nums) : extent(nums)[agg === 'min' ? 0 : 1]);
      return [key, own.write(asKind(number, kind))];
    });
    LISTS.pivot.forEach(pick);
    const note = agg === 'count' || !left ? '' : canAdd ? ` ${left} cell${left === 1 ? '' : 's'} without a number ${left === 1 ? 'is' : 'are'} left out.` : ' Dates cannot be added up. Choose count, avg, min or max.';
    return { headers: [headers[g] || 'Group', `${agg}(${headers[v] || 'value'})`], rows: outRows, agg, g, v, note };
  };
  // Puts another table in the place of the open sheet.
  const replaceTable = (label, table, message) => edit(label, () => {
    ({ headers, rows } = table);
    setFormats();
    viewRows = null;
    sortState = null;
    return message;
  });
  // Moves the page to a panel that is out of sight, and says whether it did.
  const showPanel = panel => {
    const { top } = panel.getBoundingClientRect(), covered = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    if (top >= covered - 1 && top <= innerHeight - 160) return false;
    panel.scrollIntoView({ block: 'start' });
    return true;
  };
  // The preview of a pivot table or a chart. It stands above the tools where the Studio is one column.
  const showResult = panel => { if (matchMedia('(max-width: 1100px)').matches) showPanel(panel); };
  const PIVOT_ROWS = 1000; // in the preview
  const renderPivotResult = () => {
    if (!pivotData) return;
    $('[data-pivot-head]').innerHTML = '<tr>' + pivotData.headers.map(h => `<th>${esc(h)}</th>`).join('') + '</tr>';
    $('[data-pivot-body]').innerHTML = pivotData.rows.slice(0, PIVOT_ROWS).map(r => '<tr>' + r.map(v => `<td>${esc(v)}</td>`).join('') + '</tr>').join('');
    $('[data-pivot-result]').hidden = false;
  };
  $('[data-pivot]').addEventListener('click', () => {
    const pd = buildPivotData();
    if ($('[data-pivot-replace]').checked) {
      closePivot(); // an earlier one
      replaceTable('Load pivot', pd, `Pivot loaded into grid: ${pd.agg} by ${colLetter(pd.g)}. Undo restores the source grid.${pd.note}`);
    } else {
      pivotData = pd;
      renderPivotResult();
      showResult($('[data-pivot-result]'));
      const many = pivotData.rows.length > PIVOT_ROWS ? ` It shows the first ${PIVOT_ROWS.toLocaleString('en')}.` : '';
      say(`Pivot built: ${pivotData.agg} of ${colLetter(pivotData.v)} by ${colLetter(pivotData.g)} (${pivotData.rows.length} groups). Preview below the grid.${many}${pivotData.note}`);
    }
  });
  $('[data-pivot-load]').addEventListener('click', () => {
    if (!pivotData) return;
    const pd = pivotData;
    closePivot();
    replaceTable('Load pivot', pd, 'Pivot loaded into grid. Undo restores the source grid.');
    enterTable();
  });
  $('[data-pivot-close]').addEventListener('click', () => { closePivot(); enterTable({ stay: true }); });
  // Draws a chart of the open sheet and says whether it could.
  const drawChart = ({ type, catC, valC, title, color }) => {
    const own = calc(), values = own.column(valC).map(amountIn), labels = rows.map((_, r) => own.shown(r, catC));
    const column = headers[valC] || 'Column ' + colLetter(valC), negative = values.findIndex(value => value < 0);
    if (values.every(value => value === null)) { say(`No chart was drawn, because "${column}" has no numbers. Choose another column for the values.`); return false; }
    if (type === 'pie' && negative >= 0) { say(`No pie chart was drawn, because "${column}" has values below zero, such as ${own.write(values[negative])} in row ${negative + 1}, and a slice cannot show them. Choose Bar or Line.`); return false; }
    if (type === 'pie' && !values.some(value => value > 0)) { say(`No pie chart was drawn, because every value in "${column}" is zero.`); return false; }
    $('[data-chart-panel]').hidden = false;
    // On a narrow screen the picture is shown smaller, so its letters are larger.
    const canvas = $('[data-chart]'), size = clampN(Math.round(11 * canvas.width / (canvas.clientWidth || canvas.width)), 11, 20);
    const slices = paintChart(keptContext(canvas), { type, labels, values, title, color, write: own.write, size });
    const said = `${type} of ${headers[valC]} by ${headers[catC]}`, filled = values.flatMap((value, r) => value === null ? [] : [`${labels[r]} ${own.write(value)}`]), left = values.length - filled.length;
    canvas.setAttribute('aria-label', `Chart: ${title && title + ', '}${said}. ${filled.slice(0, 30).join(', ')}${filled.length > 30 ? ` and ${filled.length - 30} more` : ''}`);
    readableChart(canvas);
    const others = slices?.at(-1).others;
    const note = (left ? ` ${left} row${left === 1 ? ' has' : 's have'} no number there and ${left === 1 ? 'is' : 'are'} left out.` : '') + (others ? ` The ${others} smallest values are one slice.` : '');
    chart = { type, catC, valC, title, color, headers, rows, note };
    checkOffer();
    say(`Chart drawn: ${said}.${note}`);
    return true;
  };
  // Draws the chart from the table as it is now. Its columns may have other names and places.
  const renewChart = () => {
    const [catC, valC] = [chart.catC, chart.valC].map(c => columnNow(chart.headers, c));
    const lost = chart.headers[catC < 0 ? chart.catC : chart.valC], isOther = columnsOf(chart.headers).picked !== columnsOf(headers).picked;
    if ((catC < 0 || valC < 0) && isOther && headers.includes(lost)) { say(`${lost.trim() ? `More than one column is called "${lost}"` : 'More than one column has no name'}, so it is not clear which one belongs to this chart. Choose it again and press “Draw chart”.`); return false; }
    if (catC < 0 || valC < 0) { say('The columns of this chart were renamed or taken out of the table. Choose them again and press “Draw chart”.'); return false; }
    return drawChart({ ...chart, catC, valC });
  };
  // The chart of a sheet that is no longer in view.
  const forgetChart = () => {
    const canvas = $('[data-chart]');
    chart = null;
    keptContext(canvas).clearRect(0, 0, canvas.width, canvas.height);
    canvas.height = canvas.baseHeight ?? canvas.height;
    canvas.chartMarks = null;
    readableChart(canvas);
    canvas.setAttribute('aria-label', 'Chart');
    $('[data-chart-panel]').hidden = $('[data-opt-data="chart"]').hidden;
  };
  $('[data-chart-draw]').addEventListener('click', () => {
    const settings = { type: $('[data-chart-type]').value, catC: chosenColumn('chart-cat'), valC: chosenColumn('chart-val'), title: $('[data-chart-title]').value.trim(), color: $('[data-chart-color]').value };
    if (!drawChart(settings)) return;
    LISTS.chart.forEach(pick);
    showResult($('[data-chart-panel]'));
  });
  $('[data-chart-show]').addEventListener('click', () => { $('[data-chart-panel]').hidden = false; });
  const downloadChartPng = () => {
    if (!chart) { say('Draw a chart first.'); return; }
    const isOld = chart.rows !== rows || chart.headers !== headers;
    if (isOld && !renewChart()) return;
    const made = chart, stale = () => chart !== made ? 'Another chart was drawn' : made.rows !== rows || made.headers !== headers ? 'The table was changed' : '';
    $('[data-chart]').toBlob(blob => {
      if (!blob) { say('The browser could not make an image of the chart.'); return; }
      const why = stale(), again = 'Press “Download chart PNG” again.';
      if (why) { say(`${why} while the picture was being made. ${again}`); return; }
      offerFile(blob, 'chart.png', stale, again);
      say('Chart PNG ready.' + (isOld ? ` The chart was drawn again, because the table was changed.${made.note}` : ''));
    }, 'image/png');
  };
  $('[data-chart-png]').addEventListener('click', downloadChartPng);

  // ---- SQL, over a copy of the open sheet
  let sqlTable = {}, sqlRun = null, duck = null, loaded = null; // the engine and the columns that it has as the table
  // Only one statement that surely just reads leaves the table as it is.
  const CHANGES = /\b(?:alter|attach|begin|copy|create|delete|drop|insert|merge|set|truncate|update|use)\b|;\s*\S/i, READS = /^[\s(]*(?:select|from|with|values|table|describe|show|summarize|pivot|unpivot|explain)\b/i;
  const sqlColumns = () => {
    if (sqlTable.rows !== rows || sqlTable.headers !== headers) {
      const own = calc(), used = usedColumns(), all = sheetColumns(headers, own.column, own.shown, used);
      // DuckDB runs out of memory with thousands of columns, and those between a table and a far cell hold nothing.
      const columns = isWide() ? all.filter((_, c) => used.has(c) || headers[c].trim()) : all;
      sqlTable = { rows, headers, columns: columns.length ? columns : all.slice(0, 1) };
    }
    return sqlTable.columns;
  };
  const showSqlColumns = () => {
    if ($('[data-opt-data="sql"]').hidden) return;
    const columns = sqlColumns(), odd = columns.filter(column => column.odd !== null).slice(0, 3), failed = columns.filter(({ errors }) => errors).slice(0, 3), short = text => text.length > 30 ? text.slice(0, 30) + '…' : text;
    $('[data-sql-columns]').textContent = `Columns: ${columns.slice(0, 40).map(({ name, words }) => `${nameInQuery(name)} (${words})`).join(', ')}${columns.length > 40 ? ` and ${columns.length - 40} more` : ''}.${columns.length < headers.length ? ' Columns without a name and without cells are left out.' : ''}` +
      odd.map(column => ` ${nameInQuery(column.name)} is text because of cells such as ${short(column.odd)}.`).join('') + failed.map(({ name, errors }) => ` ${nameInQuery(name)} has ${errors} cell${errors === 1 ? '' : 's'} with an error, which count${errors === 1 ? 's' : ''} as empty.`).join('');
  };
  $('[data-opt-data="sql"]').addEventListener('focusin', showSqlColumns);
  $('[data-sql-example]').addEventListener('change', e => {
    const kind = e.target.value, columns = sqlColumns(), quoted = column => '"' + column.name.replaceAll('"', '""') + '"';
    const isNumeric = ({ type }) => type.sql === 'BIGINT' || type.sql === 'DOUBLE', numeric = columns.find(isNumeric) || columns.find(column => column.odd !== null);
    if (kind === 'sum' && !numeric) { say('No column has numbers to add up.'); return; }
    const query = {
      all: 'SELECT * FROM data LIMIT 100',
      count: 'SELECT COUNT(*) AS rows FROM data',
      group: `SELECT ${quoted(columns[0])} AS grp, COUNT(*) AS n FROM data GROUP BY 1 ORDER BY n DESC`,
      sum: numeric && `SELECT SUM(${isNumeric(numeric) ? quoted(numeric) : `TRY_CAST(${quoted(numeric)} AS DOUBLE)`}) AS total FROM data`,
    }[kind];
    if (query) $('[data-sql]').value = query;
  });
  const runSql = async button => {
    storeTyping();
    const source = [rows, headers], columns = sqlColumns(), marks = marksHere(), query = $('[data-sql]').value.trim(), limit = 1000000, out = $('[data-sql-out]');
    if (!query) { say('Type a query first.'); return; }
    const run = sqlRun = new AbortController();
    button.textContent = 'Stop';
    say('Loading DuckDB…');
    let explain = String;
    const print = text => { out.hidden = false; out.textContent = text; };
    try {
      const { cellText, duckProblem, keepDuckDB, loadTable } = await import('./shared/duck-tables.js');
      explain = duckProblem;
      duck ??= keepDuckDB();
      let refused = false; // whether something that a query left behind keeps the sheet from becoming the table
      const answer = () => duck.run(async (engine, isNew) => {
        if (isNew || loaded !== columns) {
          loaded = null;
          try { await loadTable(engine, columns, source[0].length, { again: !isNew }); } catch (error) { refused = !isNew; duck.close(); throw error; }
        }
        loaded = CHANGES.test(query) || !READS.test(query) ? null : columns;
        say('Running the query…');
        const result = await engine.read(query, limit);
        return { ...result, others: await otherNumbers(result.sql ?? query, result.headers, result.rows, columns, engine.query) };
      }, { signal: run.signal, seconds: 600, late: 'The query was still running after 10 minutes and was stopped.' });
      const { headers: names, rows: found, more, others, results } = await answer().catch(error => { if (refused && !run.signal.aborted) return answer(); throw error; });
      const texts = resultTexts(names, found, columns, cellText, { others, write: value => withMarks(showValue(value), marks) }), cut = (more ? ' Only the first 1,000,000 rows were read. Add LIMIT to the query to choose others.' : '') + (results.length > 1 ? ` The query gave ${results.length} results, and this is the last one.` : '');
      print(`${sizeOf(texts, names)}\n` + previewText(names, found, texts));
      if ($('[data-sql-replace]').checked) storeWhileTyping();
      if (!$('[data-sql-replace]').checked) say(`SQL returned ${countOf(texts.length, 'row')}. Grid unchanged; result shown in the SQL panel.${cut}`);
      else if (!names.length) say('The query returned no table. The grid stays as it is.');
      else if (rows !== source[0] || headers !== source[1]) say(`SQL returned ${countOf(texts.length, 'row')}. The grid stays as it is, because you changed the table or the sheet in the meantime.${cut}`);
      else replaceTable('Run SQL', { headers: names, rows: texts.length ? texts : [Array(names.length).fill('')] }, `SQL returned ${countOf(texts.length, 'row')}. Grid updated (Undo restores).${cut}`);
    } catch (error) {
      if (run.signal.aborted) { say('The query was stopped.'); return; }
      const message = loadProblem(error, pageBuild().leftOut) || explain(reasonOf(error)), hint = textHint(message, columns);
      print(hint ? `${hint}\n\n${message}` : message);
      say('SQL failed: ' + (hint ? hint : message.length > 160 ? message.slice(0, 160) + '…' : message));
    } finally {
      sqlRun = null;
      button.textContent = 'Run SQL';
    }
  };
  $('[data-sql-run]').addEventListener('click', event => { if (sqlRun) sqlRun.abort(); else runSql(event.target); });
  const exportName = extension => {
    const typed = $('[data-export-name]').value.trim();
    return fileName(typed.toLowerCase().endsWith('.' + extension) ? typed.slice(0, -extension.length - 1) : typed, { fallback: 'data-studio' }) + '.' + extension;
  };
  // The fewest characters that an empty cell takes in the formats that write it.
  const EMPTY = { md: 3, html: 9, json: 13 };
  // The longest text of this browser: nearly 2 ** 29 characters in Chromium and 2 ** 30 in Firefox. Safari has longer ones,
  // but its page ends for lack of memory with them. A text that is put together from two others takes no memory until it is read.
  const longestText = () => {
    try {
      let text = 'a'.repeat(1024);
      while (text.length < 2 ** 29) text += text;
      return 2 ** 30;
    } catch { return 2 ** 29; }
  };
  const exportGrid = async kind => {
    const file = (content, type) => new Blob([content].flat(), { type });
    if (kind === 'xlsx') {
      syncSheet();
      return file(await writeWorkbook(sheets.map(sheet => ({ name: sheet.name, headers: sheet.headers, rows: workbookRows(sheet), marks: sheet.marks }))), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }
    // Tables to look at show cells as the grid does. The other files hold what programs read.
    const short = computedRows(undefined, { shown: kind === 'md' || kind === 'html' });
    if (kind === 'csv') return file(toCsv(headers, short, marksHere() ? ';' : ','), 'text/csv'); // so that 1,25 stays a number
    if (kind === 'tsv') return file(toCsv(headers, short, '\t'), 'text/tab-separated-values');
    const lacking = rows.reduce((count, row) => count + headers.length - row.length, 0);
    const tooLong = (why = 'The file would be longer than the browser allows.') => new Error(why + ' ' + (lacking ? 'This format writes the empty cells too. Use CSV or Excel, or remove empty columns with “Trim and drop empty” first.' : 'Use CSV or Excel.'));
    const longest = longestText();
    if (lacking * EMPTY[kind] > longest) throw tooLong();
    // The rows in several texts, because Firefox runs out of memory with a single long one.
    const inParts = write => {
      const parts = [];
      for (let from = 0, size = 0; from < short.length; from += 500) {
        parts.push(write(filledUp(short.slice(from, from + 500)), from));
        size += parts.at(-1).length;
        if (size > longest) throw tooLong();
      }
      return parts;
    };
    try {
      if (kind === 'json') {
        // An empty cell is written as "" in a column with text and as null in others. So each part begins with a row that
        // has text in the same columns as the whole table, and that row is cut off again.
        const marks = marksHere(), hasText = columnsWithText(short, marks), first = headers.map((_, c) => hasText[c] ? 'a' : ''), cut = recordsText(headers, [first], marks).length - 1;
        return file(['[', ...inParts((list, from) => (from ? ',' : '') + recordsText(headers, [first, ...list], marks).slice(cut, -2)), '\n]'], 'application/json');
      }
      const markdown = list => markdownTable(list, { aligned: false }), afterRule = text => text.slice(text.indexOf('\n', text.indexOf('\n') + 1));
      if (kind === 'md') return file([markdown([headers]), ...inParts(list => afterRule(markdown([[], ...list])))], 'text/markdown');
      const line = (cells, tag) => '<tr>' + cells.map(cell => `<${tag}>${esc(cell).replace(LINE_BREAK, '<br>')}</${tag}>`).join('') + '</tr>';
      return file([`<!doctype html><meta charset="utf-8"><title>Data</title><table><thead>${line(headers, 'th')}</thead><tbody>`, ...inParts(list => list.map(row => line(row, 'td')).join('')), '</tbody></table>'], 'text/html');
    } catch (error) {
      // Firefox has an InternalError for a text that is too long, and throws the words "out of memory" alone.
      throw error instanceof RangeError || error?.name === 'InternalError' ? tooLong() : error === 'out of memory' ? tooLong('The browser does not have enough memory for this file.') : error;
    }
  };
  // For a file that is begun now: a function that gives the reason why it no longer holds the table, or ''.
  const watchTable = kind => {
    syncSheet();
    const before = sheets, table = [headers, rows];
    if (kind !== 'xlsx') return () => headers === table[0] && rows === table[1] ? '' : 'The table was changed';
    return () => {
      if (sheets.length !== before.length) return 'A sheet was added or closed';
      const other = sheets.filter((sheet, i) => sheet !== before[i]);
      if (!other.length) return '';
      return other.every(sheet => before.some(({ headers: names, rows: list }) => names === sheet.headers && list === sheet.rows)) ? 'A sheet was renamed' : 'The table was changed';
    };
  };
  const doExport = async kind => {
    say('Building export…');
    try {
      // The name is the one that stands in its field at the end.
      const changed = watchTable(kind), blob = await exportGrid(kind), why = changed(), name = exportName(kind);
      if (why) { say(why + ' while the file was being made. Export it again.'); return; }
      offerFile(blob, name, () => changed() || (exportName(kind) === name ? '' : 'The file name was changed'), 'Export it again.');
      say('Export ready: ' + name);
    } catch (error) { say('Export failed. ' + (error?.message || '')); }
  };
  $('[data-export-name]').addEventListener('input', checkOffer);
  host.querySelectorAll('[data-export]').forEach(btn => btn.addEventListener('click', () => doExport(btn.dataset.export)));
  const whole = ({ name, headers: names, rows: data, marks, formats }) => {
    // Earlier versions kept the empty cells at the end of each row.
    const ended = row => row.length > MANY && !row.at(-1) ? row.slice(0, row.findLastIndex(cell => cell !== '' && cell !== null) + 1) : row;
    const text = row => row.length <= names.length && row.every(cell => typeof cell === 'string') ? row : Array.from(row.slice(0, names.length), cell => String(cell ?? ''));
    return { name, ...marks && { marks: String(marks) }, ...Array.isArray(formats) && { formats }, headers: names.map(header => String(header ?? '')), rows: data.map(row => text(ended(row))) };
  };
  // What was typed and chosen beside the grid belongs to the workbook that was there.
  const clearOptions = () => {
    for (const field of host.querySelectorAll(':is(.data-side, [data-dock-modal-body]) :is(input:not([type=file], [data-sheet-name]), select, textarea)')) {
      if (field.matches('select')) field.selectedIndex = 0; else if (field.type === 'checkbox') field.checked = field.defaultChecked; else field.value = field.defaultValue;
    }
    for (const name of Object.keys(listed)) delete listed[name]; // and with them what was chosen there
    $('[data-sql-out]').hidden = true;
  };
  // Shows another workbook in the place of this one.
  const adoptSheets = (list, label, active = 0) => {
    sheets = list.length ? list.map(whole) : [{ name: 'Sheet1', headers: ['Column A'], rows: [['']] }];
    clearOptions();
    opened = null;
    askEncoding();
    openSheet(clampN(active, 0, sheets.length - 1));
    resetHistory();
    say(label || `Loaded ${sizeOf(rows, headers)}.`);
  };
  const sheetFromRows = (name, all) => {
    const width = extent([1, ...all.map(r => r.length)])[1];
    const [first, ...others] = all.map(r => Array.from(r, cell => String(cell ?? '')));
    return { name, headers: first ? Array.from({ length: width }, (_, i) => first[i] ?? '') : ['Column A'], rows: others.length ? others : [['']] };
  };
  // Excel does not take two names that differ only in capital letters.
  const isTaken = (name, own = -1) => sheets.some((sheet, i) => i !== own && String(sheet.name).toLowerCase() === name.toLowerCase());
  const nameSheet = name => {
    let unique = name;
    for (let i = 2; isTaken(unique); i++) unique = `${name} ${i}`;
    return unique;
  };
  const freeName = () => { let i = 1; while (isTaken('Sheet' + i)) i++; return 'Sheet' + i; };
  const isEmptyBook = () => sheets.every(({ headers: names, rows: list }) => names.every((name, c) => ['', colLetter(c), 'Column ' + colLetter(c)].includes(name)) && list.every(row => row.every(cell => cell === '')));
  // Adds the sheets of a file behind those that are there, and Undo takes them away again. Only a workbook without any
  // content is replaced, and the result of the tool before this one in a chain, as long as nobody has changed it.
  const results = new WeakSet(); // every change of a sheet makes a new object of it
  const addSheets = (list, label, isResult) => {
    storeTyping();
    syncSheet();
    const before = place(), wasEmpty = isEmptyBook();
    const last = isResult && !wasEmpty ? sheets.findIndex(sheet => results.has(sheet)) : -1, first = wasEmpty ? 0 : last < 0 ? sheets.length : last;
    if (wasEmpty) sheets = []; else if (last >= 0) sheets = sheets.filter(sheet => !results.has(sheet));
    for (const [i, sheet] of list.entries()) sheets = sheets.toSpliced(first + i, 0, { ...whole(sheet), name: nameSheet(sheet.name) });
    if (isResult) sheets.slice(first, first + list.length).forEach(sheet => results.add(sheet));
    openSheet(first);
    if (wasEmpty && !history.canUndo) resetHistory(); else commit('Open file', before);
    say(label + (wasEmpty ? '' : last >= 0 ? ' It takes the place of the last result.' : ` Added as ${list.length === 1 ? 'a new sheet' : 'new sheets'}.`));
  };
  const newWorkbook = () => {
    storeTyping();
    const wasEmpty = isEmptyBook();
    autosave.startNew();
    adoptSheets([], wasEmpty ? 'New workbook.' : 'New workbook. The one before is listed under “Earlier project”.');
  };
  const NAMES = { ';': 'semicolons', '|': 'vertical bars' };
  // The sheet of a CSV or TSV file and the message for it.
  const separatedSheet = ({ file, text, note }) => {
    const chosen = $('[data-separator]').value, { rows: all, separator } = readSeparated(text, chosen || (/\.tsv$/i.test(file.name) ? '\t' : ''));
    if (!all.length) throw new Error('The file is empty.');
    const marks = separator === ';' ? decimalMarks(all.slice(1)) : '';
    return [{ ...sheetFromRows(baseName(file), all), marks }, [note, !chosen && NAMES[separator] && `Its columns are separated by ${NAMES[separator]}.`, decimalNote(all.slice(1).flat(), marks)]];
  };
  const baseName = file => file.name.replace(/\.[^.]+$/, '');
  const loadedText = (file, sheet, notes) => {
    const blank = sheet.rows.filter(row => row.every(cell => cell === '')).length;
    return [`Loaded ${file.name} — ${sizeOf(sheet.rows, sheet.headers)}.`, blank && `${blank === 1 ? '1 row is' : blank + ' rows are'} blank.`, ...notes].filter(Boolean).join(' ');
  };
  // The CSV or TSV file opened last. `read` has the rows and headers of each way in which it was split, because Undo and
  // Redo bring the same ones back.
  let closed = false, separated = null;
  const loadXlsx = async (file, bytes, isResult) => {
    const { sheets: found } = await readWorkbook(bytes, { written: true, short: true });
    if (closed) return;
    let fixed = 0, uncomputed = 0;
    const list = found.map(({ name, rows: all, formulas }) => {
      const above = Math.max(0, all.findIndex(row => row.some(cell => cell !== ''))), sheet = sheetFromRows(name, withoutOuterBlanks(all));
      const taken = takeFormulas(sheet.rows, formulas, above + 1);
      const unknown = new Set(formulas.filter(({ r, computed }) => r === above && !computed).map(({ c }) => c)); // in the header
      fixed += taken.fixed;
      uncomputed += taken.empty;
      return { ...sheet, headers: sheet.headers.map((text, c) => unknown.has(c) ? '' : text), rows: taken.rows, formats: taken.formats };
    });
    addSheets(list, `Loaded ${file.name} — ${list.length} sheet${list.length === 1 ? '' : 's'}.` +
      (fixed ? ` ${countOf(fixed, 'formula')} became ${fixed === 1 ? 'a fixed value' : 'fixed values'}, because Data Studio cannot calculate ${fixed === 1 ? 'it' : 'them'} like the file.` : '') +
      (uncomputed ? ` Empty cells: ${countOf(uncomputed, 'formula')} ${uncomputed === 1 ? 'was' : 'were'} saved without a result. Open the file in Excel or LibreOffice and save it again to get ${uncomputed === 1 ? 'it' : 'them'}.` : ''), isResult);
  };
  // The text file opened last, for the question about its encoding. `read` is that of `separated`.
  let opened = null;
  const askEncoding = () => showEncodings($('[data-encodings]'), opened ? [opened.file] : [], ([file]) => openData(file, opened.isResult, true));
  // Shows the sheet of a text file. After another answer about its encoding it takes the place of the one that was read before,
  // as long as nobody has changed that.
  const showText = (sheet, message, before) => {
    const at = before ? sheets.findIndex(other => before.read.get(other.rows) === other.headers) : -1;
    if (at < 0) { addSheets([sheet], message, opened.isResult); return; }
    const from = place();
    sheets = sheets.with(at, { ...whole(sheet), name: sheets[at].name });
    openSheet(at);
    commit('Change encoding', from);
    say(message);
  };
  const openData = async (file, isResult = false, again = false) => {
    const before = again ? opened : null;
    const ext = file.name.split('.').at(-1).toLowerCase();
    storeTyping();
    say(`Opening ${file.name}…`);
    opened = null;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (closed) return;
      if (ext === 'xlsx' || workbookKind(bytes)) { await loadXlsx(file, bytes, isResult); return; }
      if (String.fromCharCode(...bytes.subarray(0, 4)) === 'PAR1') throw new Error('It is a Parquet file. Parquet Viewer opens it and saves it as CSV, which Data Studio can read.');
      opened = { file, isResult, read: before?.read ?? new WeakMap() };
      const { text, note } = readTableText(bytes, file);
      if (['json', 'ndjson', 'jsonl'].includes(ext)) {
        const sheet = sheetFromRows(baseName(file), jsonCells(text, { byLine: ext !== 'json' }));
        storeTyping();
        syncSheet();
        showText(sheet, loadedText(file, sheet, [note, repeatedNote(text)]), before);
        opened.read.set(rows, headers);
        return;
      }
      const [sheet, notes] = separatedSheet({ file, text, note });
      storeTyping();
      syncSheet();
      showText(sheet, loadedText(file, sheet, notes), before);
      opened.read.set(rows, headers);
      separated = { file, text, note, read: opened.read };
    } catch (error) {
      const gone = await isGone(file);
      if (!closed) say(gone ? goneNote(file.name) : 'Could not open that file as table data.' + (error instanceof SyntaxError ? ' It is not valid JSON.' : error?.message ? ' ' + reasonOf(error) : ''));
    } finally { if (!closed) askEncoding(); }
  };
  onFiles($('[data-open]'), ([file]) => openData(file, $('[data-open]').hasAttribute('data-result')), { keep: true });
  // Splits the file opened last again, as long as its sheet is as it was read.
  $('[data-separator]').addEventListener('change', () => {
    storeTyping();
    syncSheet();
    const at = separated ? sheets.findIndex(sheet => separated.read.get(sheet.rows) === sheet.headers) : -1;
    if (at !== activeSheet) { say('The next CSV or TSV file is read with this separator.'); return; }
    const before = place(), [sheet, notes] = separatedSheet(separated);
    sheets = sheets.with(at, { ...whole(sheet), name: sheets[at].name });
    openSheet(at);
    commit('Change separator', before);
    separated.read.set(rows, headers);
    say(loadedText(separated.file, sheet, notes));
  });
  const TEMPLATES = {
    blank: null,
    sales: {
      headers: ['Month', 'Product', 'Units', 'Revenue'],
      rows: [
        ['Jan', 'Widget', '120', '2400'], ['Feb', 'Widget', '135', '2700'], ['Mar', 'Gadget', '98', '2940'],
        ['Apr', 'Gadget', '110', '3300'], ['May', 'Widget', '142', '2840'], ['Jun', 'Gadget', '121', '3630'],
        ['Jul', 'Widget', '158', '3160'], ['Aug', 'Gadget', '104', '3120'],
      ],
    },
    contacts: {
      headers: ['Name', 'Email', 'City', 'Age'],
      rows: [
        ['Ada Lovelace', 'ada@example.com', 'London', '36'], ['Alan Turing', 'alan@example.com', 'London', '41'],
        ['Grace Hopper', 'grace@example.com', 'New York', '85'], ['Edsger Dijkstra', 'edsger@example.com', 'Austin', '72'],
        ['Margaret Hamilton', 'margaret@example.com', 'Cambridge', '88'],
      ],
    },
  };
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const tmpl = $('[data-create-template]').value;
    showPresets(grid, Object.entries(TEMPLATES).map(([key, t]) => {
      const name = key === 'blank' ? 'Blank grid' : key === 'sales' ? 'Sample sales' : 'Sample contacts';
      const detail = t ? `${countOf(t.rows.length, 'row')} · ${t.headers.join(', ')}` : 'Letter headers, your row and column counts';
      const glyph = key === 'blank' ? '▦' : key === 'sales' ? '▭' : '▯';
      return `<button type="button" class="create-preset ${tmpl === key ? 'is-active' : ''}" data-template-preset="${key}"><span class="preset-glyph">${glyph}</span><strong>${name}</strong><small>${detail}</small></button>`;
    }).join(''));
    grid.querySelectorAll('[data-template-preset]').forEach(btn => btn.addEventListener('click', () => {
      $('[data-create-template]').value = btn.dataset.templatePreset;
      renderPresets(); updateCreateSummary();
    }));
  };
  // The rows and columns of a blank sheet. It has at least one of each.
  const blankSize = () => [['rows', 1, 1000], ['cols', 3, 52]].map(([name, usual, most]) => clampN(Math.round(Number($(`[data-create-${name}]`).value) || usual), 1, most));
  const updateCreateSummary = () => {
    const tmpl = $('[data-create-template]').value;
    const t = TEMPLATES[tmpl];
    $('[data-create-summary]').textContent = t ? `${countOf(t.headers.length, 'column')} × ${countOf(t.rows.length, 'sample row')}` :
      blankSize().map((count, i) => countOf(count, ['row', 'column'][i])).join(' × ');
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-name]', submit: '[data-create-go]' });
  const openCreateDialog = () => {
    $('[data-create-name]').value = freeName();
    renderPresets(); updateCreateSummary();
    createDialog.open();
  };
  const closeCreateDialog = createDialog.close;
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-selected', String(b === btn)));
    if (btn.dataset.createTab === 'blank') {
      $('[data-create-template]').value = 'blank';
      $('[data-create-presets]').style.display = 'none';
    } else {
      $('[data-create-presets]').style.display = '';
    }
    renderPresets(); updateCreateSummary();
  }));
  $('[data-create-template]').addEventListener('change', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-rows]').addEventListener('input', updateCreateSummary);
  $('[data-create-cols]').addEventListener('input', updateCreateSummary);
  $('[data-create-go]').addEventListener('click', () => {
    const tmplKey = $('[data-create-template]').value;
    const t = TEMPLATES[tmplKey];
    const name = nameSheet($('[data-create-name]').value.trim() || freeName());
    let hdrs, data;
    if (t) {
      hdrs = [...t.headers];
      data = t.rows.map(r => [...r]);
    } else {
      const [nrows, cols] = blankSize();
      hdrs = Array.from({ length: cols }, (_, i) => colLetter(i));
      data = Array.from({ length: nrows }, () => Array(cols).fill(''));
    }
    syncSheet();
    const before = place();
    sheets = [...sheets, { name, headers: hdrs, rows: data }];
    openSheet(sheets.length - 1);
    commit('New sheet', before);
    closeCreateDialog();
    say(`Created sheet "${name}" — ${countOf(rows.length, 'row')} × ${countOf(headers.length, 'column')}.`);
  });
  $('[data-sheet-rename]').addEventListener('click', () => {
    const name = $('[data-sheet-name]').value.trim();
    if (!name) { say('Type a sheet name first.'); return; }
    if (isTaken(name, activeSheet)) { say(`Another sheet is already called "${name}". Type a different name.`); return; }
    if (name !== sheets[activeSheet].name) {
      sheets = sheets.with(activeSheet, { ...sheets[activeSheet], name });
      commit('Rename sheet', place(), { still: true });
    }
    renderSheetTabs();
    updateStats();
    say(`Sheet renamed to "${name}".`);
  });
  onEnter($('[data-sheet-name]'), () => $('[data-sheet-rename]').click());
  onEnter($('[data-filter-text]'), () => $('[data-filter]').click());
  onEnter($('[data-replace-text]'), () => $('[data-replace-all]').click()); // in the field Find, Enter would delete every hit
  onEnter($('[data-chart-title]'), () => $('[data-chart-draw]').click());
  const setDataTool = next => {
    dataTool = next;
    host.querySelectorAll('[data-data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.dataTool === next)));
    host.querySelectorAll('[data-opt-data]').forEach(el => { el.hidden = el.dataset.optData !== next; });
    if (next === 'chart') $('[data-chart-panel]').hidden = false;
    refreshSelects();
    showSqlColumns();
  };
  // The same for the user, who then sees the settings of the tool. Select has none: it is used in the table.
  const openDataTool = next => {
    setDataTool(next);
    if (next === 'select') return;
    const options = $(`[data-opt-data="${next}"]`), panel = options.closest('.editor-group');
    if (panel.classList.contains('is-collapsed')) panel.querySelector('[data-dock-toggle]').click();
    if (!showPanel(panel)) return;
    // The next Tab goes to the first of them.
    options.tabIndex = -1;
    options.setAttribute('role', 'group');
    options.setAttribute('aria-label', $(`[data-data-tool="${next}"]`).textContent);
    options.focus({ preventScroll: true });
  };
  host.querySelectorAll('[data-data-tool]').forEach(btn => btn.addEventListener('click', () => openDataTool(btn.dataset.dataTool)));
  $('[data-grid-zoom]').addEventListener('input', e => {
    const v = Number(e.target.value);
    scroller.style.setProperty('--grid-zoom', v / 100);
    $('[data-grid-zoom-pct]').textContent = v + '%';
    measureRows();
    drawRows();
  });
  const cursorKeys = (key, page) => ({ Enter: [1, 0], ArrowDown: [1, 0], ArrowUp: [-1, 0], ArrowRight: [0, 1], ArrowLeft: [0, -1], PageDown: [page, 0], PageUp: [-page, 0] })[key];
  gridBody.addEventListener('keydown', e => {
    const t = e.target, mod = e.ctrlKey || e.metaKey;
    if (!t.dataset.cellR || e.isComposing) return;
    const r = Number(t.dataset.cellR), c = Number(t.dataset.cellC);
    if (e.key === 'Escape' && (isTyped(t) || editing === t)) {
      e.preventDefault();
      editing = null;
      if (isTyped(t)) { t.value = filled.get(t); typingStored(); say(`${colLetter(c)}${r + 1} is as it was before.`); }
      t.select();
      return;
    }
    if (e.key === 'F2' && !t.readOnly && !mod && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (editing !== t) t.setSelectionRange(t.value.length, t.value.length);
      editInCell(t);
      return;
    }
    // Shift, Ctrl and Alt with an arrow key mark text or move by a word, and so does the arrow key itself after F2.
    if (e.key.startsWith('Arrow') && (editing === t || e.shiftKey || mod || e.altKey)) return;
    // What is typed in a cell with several lines goes to the formula bar, which keeps the line breaks.
    if (t.readOnly && !mod && !e.altKey) {
      if (e.key === 'Delete' && e.shiftKey) return; // cuts
      if (e.key.length === 1) { editInBar(t); return; }
      if (['Backspace', 'Delete', 'F2'].includes(e.key)) {
        e.preventDefault();
        if (e.key !== 'F2' && allSelected(t)) storeCell(r, c, ''); else editInBar(t);
        return;
      }
    }
    const at = positionOf(r), end = rowCount() - 1;
    // Before and after the columns on the page there are others, so the browser does not know the next field.
    if (e.key === 'Tab' && isWide() && !mod && !e.altKey) {
      const step = e.shiftKey ? -1 : 1, isEnd = c + step < 0 || c + step >= headers.length, next = isEnd ? at + step : at;
      if (next < 0 || next > end) return;
      e.preventDefault();
      focusCell(viewRows ? viewRows[next] : next, isEnd ? (step > 0 ? 0 : headers.length - 1) : c + step);
      return;
    }
    const page = Math.max(1, Math.floor((scroller.clientHeight - gridHead.offsetHeight) / rowHeight) - 1);
    const move = mod && e.key === 'Home' ? [-at, -c] : mod && e.key === 'End' ? [end - at, headers.length - 1 - c] : cursorKeys(e.key, page);
    if (!move) return;
    e.preventDefault();
    const next = clampN(at + move[0], 0, end), column = clampN(c + move[1], 0, headers.length - 1);
    if (next !== at || column !== c) { focusCell(viewRows ? viewRows[next] : next, column); return; }
    // There is no cell to go to, and only leaving a cell makes the browser report the change.
    editing = null;
    t.dispatchEvent(new Event('change', { bubbles: true }));
    t.select();
  });
  const shortcuts = bindShortcuts(host, [
    { keys: 'Arrow keys', label: 'Move between cells' }, // handled by the grid
    { keys: 'Enter', label: 'Move down' },
    { keys: ['PageDown', 'PageUp'], label: 'Move one page' },
    { keys: ['Ctrl+Home', 'Ctrl+End'], label: 'First or last cell' },
    { keys: 'F2', label: 'Move inside the text of a cell' },
    { keys: 'Escape', label: 'Take back what is being typed' },
    { keys: 'Alt+Enter', label: 'New line in the formula bar' },
    { keys: 'Delete', label: 'Close the sheet, on its tab' },
    ...undoKeys(undo, redo, { inFields: field => field === bar || gridBody.contains(field) || gridHead.contains(field) }),
  ]);
  const dockModal = document.createElement('div');
  dockModal.className = 'create-dialog dock-dialog';
  dockModal.hidden = true;
  dockModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Open and export"><div class="create-head"><strong>Open &amp; export</strong><button type="button" class="icon-button" data-dock-close aria-label="Close">✕</button></div><div data-dock-modal-body></div></div>`;
  $('.data-editor').append(dockModal);
  dockModal.querySelector('[data-dock-modal-body]').append($('[data-export-name]')?.closest('.editor-group'));
  const openDockModal = makeDialog(dockModal, { closer: '[data-dock-close]' }).open;
  const runMenuAction = act => {
    if (act === 'doc-panel') openDockModal();
    else if (act === 'new-book') newWorkbook();
    else if (act === 'create') openCreateDialog();
    else if (act === 'close-sheet') closeSheet(activeSheet);
    else if (act === 'open') $('[data-open]')?.click();
    else if (act === 'add-row') $('[data-add-row]')?.click();
    else if (act === 'add-col') $('[data-add-col]')?.click();
    else if (act === 'del-row') $('[data-del-row]')?.click();
    else if (act === 'del-col') $('[data-del-col]')?.click();
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'clear-filter') $('[data-clear-filter]')?.click();
    else if (act === 'dedupe') $('[data-dedupe]')?.click();
    else if (act === 'clean') $('[data-clean]')?.click();
    else if (act.startsWith('sort:')) sortBy(act === 'sort:asc' ? 1 : -1);
    else if (act.startsWith('tool:')) openDataTool(act.slice(5));
    else if (act.startsWith('exp:')) doExport(act.slice(4));
    else if (act.startsWith('zoom:')) {
      const v = act.slice(5);
      $('[data-grid-zoom]').value = v;
      $('[data-grid-zoom]').dispatchEvent(new Event('input', { bubbles: true }));
    }
    else if (act === 'chart-png') downloadChartPng();
    else if (act === 'shortcuts') say(shortcuts.text() + ' Click a header sort button to sort that column.');
    else if (act === 'about') say('Data Studio: multi-sheet editable grid with formulas, pivot tables, charts, and DuckDB SQL, entirely in your browser. Files never leave this device.');
  };
  bindMenus($('[data-menubar]'), runMenuAction);
  setDataTool('select');
  openSheet(0);
  resetHistory();
  autosave.restore();
  return () => {
    closed = true; // a file that is still being read is not opened any more
    sqlRun?.abort();
    duck?.close();
    removeEventListener('resize', onResize);
    document.fonts.removeEventListener('loadingdone', measureCells);
    autosave.close(); shortcuts.dispose(); links.clear();
  };
}
