import { icon } from './icons.js';
import { makeAutosaver } from './autosave.js';
// Data Studio: a spreadsheet-grade table workbench in the house editor
// chrome. Open CSV, TSV, JSON, NDJSON, or XLSX (all sheets become tabs),
// edit cells with a formula bar (=SUM, cell refs, ranges, arithmetic),
// sort by column or header click, filter, find and replace, dedupe, clean,
// pivot (non-destructive preview or into the grid), draw canvas charts with
// PNG export, run DuckDB SQL over the grid as table `data`, watch live
// column statistics, and export to CSV, TSV, JSON, Markdown, HTML, or XLSX.
const mkCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const dl = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; return a; };
const colLetter = i => { let s = ''; i++; while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); } return s; };
const letterCol = s => { let n = 0; for (const ch of s.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };
const isNum = v => v !== '' && Number.isFinite(Number(v));
const fmtNum = n => (typeof n === 'number' && Number.isFinite(n)) ? String(Math.round(n * 10000) / 10000) : String(n);
const clampN = (v, a, b) => Math.min(b, Math.max(a, v));
const MENUS = [
  ['File', [['New sheet…', 'create'], ['Open data…', 'open'], ['Add row', 'add-row'], ['Add column', 'add-col'], ['Open / export…', 'doc-panel'], ['Export CSV', 'exp:csv'], ['Export TSV', 'exp:tsv'], ['Export JSON', 'exp:json'], ['Export Markdown', 'exp:md'], ['Export HTML', 'exp:html'], ['Export XLSX', 'exp:xlsx']]],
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
      <input type="text" data-formula-bar placeholder="Cell content. Type =SUM(A1:A3) or =B2*1.2 to compute." aria-label="Formula bar" style="flex:1;min-width:160px">
      <button type="button" class="button secondary-button" data-undo-btn>Undo</button>
      <button type="button" class="button secondary-button" data-redo-btn>Redo</button>
      <label style="margin:0">Grid <input type="range" min="80" max="160" value="100" data-grid-zoom aria-label="Grid zoom"> <span data-grid-zoom-pct>100%</span></label>
    </div>
    <p role="status">Open a CSV, TSV, JSON, NDJSON, or XLSX file, or create a new sheet.</p>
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
        <div class="grid-scroll" data-grid-scroll><table class="data-grid"><thead data-grid-head></thead><tbody data-grid-body></tbody></table></div>
        <p class="muted" data-grid-note></p>
        <div class="editor-group" data-pivot-result hidden><strong>Pivot result</strong>
          <div class="grid-scroll" style="max-height:240px"><table class="data-grid"><thead data-pivot-head></thead><tbody data-pivot-body></tbody></table></div>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-pivot-load>Load pivot into grid</button>
            <button type="button" class="button secondary-button" data-pivot-close>Close pivot</button>
          </div>
        </div>
        <div class="editor-group" data-chart-panel hidden><strong>Chart</strong>
          <canvas data-chart width="760" height="340" aria-label="Chart"></canvas>
          <div class="widget-controls"><button type="button" class="button secondary-button" data-chart-png>Download chart PNG</button></div>
        </div>
      </div>
      <div class="data-side">
        <div class="editor-group" style="margin-top:0"><strong>Statistics</strong>
          <div data-stats-panel class="muted">No data yet.</div>
        </div>
        <div class="editor-group"><strong>Tools</strong>
          <div data-opt-data="select">
            <p class="hint">Click cells to edit. Arrow keys move, Enter moves down. Header buttons sort.</p>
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
            <p class="hint">Numeric columns sort numerically; other columns sort alphabetically.</p>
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
            <label class="switch"><input type="checkbox" data-replace-col> Selected column only</label>
            <div class="widget-controls"><button type="button" class="button secondary-button" data-replace-all>Replace all</button></div>
          </div>
          <div data-opt-data="pivot" hidden>
            <label>Group by <select data-pivot-group></select></label>
            <label>Values from <select data-pivot-value></select></label>
            <label>Aggregate <select data-pivot-agg><option>sum</option><option>count</option><option>avg</option><option>min</option><option>max</option></select></label>
            <label class="switch"><input type="checkbox" data-pivot-replace> Replace grid with pivot</label>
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
            <label class="switch"><input type="checkbox" data-sql-replace checked> Replace grid with result</label>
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
            <button type="button" role="tab" data-create-tab="templates" aria-pressed="true">Templates</button>
            <button type="button" role="tab" data-create-tab="blank" aria-pressed="false">Blank sheet</button>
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
          <label>Rows <input type="number" data-create-rows min="0" max="1000" step="1" value="3"></label>
          <label>Columns <input type="number" data-create-cols min="1" max="52" step="1" value="3"></label>
          <p class="hint">Blank sheets start with letter headers (A, B, C…). Templates include ready sample rows you can edit, chart, and export.</p>
          <button type="button" class="button button-primary" data-create-go>Create sheet</button>
        </div></div>
      </div>
    </div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const status = host.querySelector('[role=status]');
  const say = text => { status.textContent = text; };
  let sheets = [{ name: 'Sheet1', headers: ['Column A'], rows: [['']] }];
  let activeSheet = 0;
  let headers = sheets[0].headers;
  let rows = sheets[0].rows;
  let viewRows = null;
  let sel = { r: 0, c: 0 };
  let undoStack = [], redoStack = [];
  let sortState = null; // {c, dir}
  let pivotData = null;
  let dataTool = 'select';
  const syncSheet = () => { const s = sheets[activeSheet]; if (s) { s.headers = headers; s.rows = rows; } };
  const autosave = makeAutosaver('autosave-data', () => { syncSheet(); return { sheets, activeSheet }; });
  const snapshot = () => { undoStack.push(JSON.stringify({ headers, rows })); if (undoStack.length > 25) undoStack.shift(); redoStack = []; syncHistBtns(); autosave.schedule(); };
  const syncHistBtns = () => { $('[data-undo-btn]').disabled = !undoStack.length; $('[data-redo-btn]').disabled = !redoStack.length; };
  const displayRows = () => viewRows ? viewRows.map(i => rows[i]) : rows;
  const cellAt = (r, c) => rows[r]?.[c] ?? '';
  const evalCell = (r, c, seen = new Set()) => {
    const key = r + ',' + c;
    if (seen.has(key)) return '#CYCLE!';
    const raw = String(cellAt(r, c));
    if (!raw.startsWith('=')) return raw;
    seen.add(key);
    try { return fmtNum(evaluate(raw.slice(1), seen)); }
    catch { return '#ERR!'; }
    finally { seen.delete(key); }
  };
  const numVal = (r, c, seen) => { const v = evalCell(r, c, seen); const n = Number(v); return Number.isFinite(n) ? n : 0; };
  const evaluate = (expr, seen) => {
    let pos = 0;
    const s = expr.trim();
    const skip = () => { while (pos < s.length && /\s/.test(s[pos])) pos++; };
    const parseExpr = () => {
      let v = parseTerm();
      for (;;) {
        skip();
        if (s[pos] === '+') { pos++; v += parseTerm(); }
        else if (s[pos] === '-') { pos++; v -= parseTerm(); }
        else break;
      }
      return v;
    };
    const parseTerm = () => {
      let v = parseFactor();
      for (;;) {
        skip();
        if (s[pos] === '*') { pos++; v *= parseFactor(); }
        else if (s[pos] === '/') { pos++; const d = parseFactor(); v = d === 0 ? NaN : v / d; }
        else break;
      }
      return v;
    };
    const parseRange = () => {
      const m = s.slice(pos).match(/^([A-Za-z]+)(\d+)(?::([A-Za-z]+)(\d+))?/);
      if (!m) throw new Error('bad ref');
      pos += m[0].length;
      const c1 = letterCol(m[1]), r1 = Number(m[2]) - 1;
      if (!m[3]) return { single: [r1, c1] };
      const c2 = letterCol(m[3]), r2 = Number(m[4]) - 1;
      return { range: [Math.min(r1, r2), Math.min(c1, c2), Math.max(r1, r2), Math.max(c1, c2)] };
    };
    const rangeValues = rng => {
      const [r1, c1, r2, c2] = rng;
      const out = [];
      for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) out.push(numVal(r, c, seen));
      return out;
    };
    const parseFactor = () => {
      skip();
      if (s[pos] === '(') { pos++; const v = parseExpr(); skip(); if (s[pos] !== ')') throw new Error('paren'); pos++; return v; }
      if (s[pos] === '-') { pos++; return -parseFactor(); }
      if (s[pos] === '+') { pos++; return parseFactor(); }
      const fn = s.slice(pos).match(/^(SUM|AVG|AVERAGE|MIN|MAX|COUNT|COUNTA)\s*\(/i);
      if (fn) {
        pos += fn[0].length;
        const vals = [];
        for (;;) {
          skip();
          const save = pos;
          try {
            const ref = parseRange();
            if (ref.range) vals.push(...rangeValues(ref.range));
            else vals.push(numVal(ref.single[0], ref.single[1], seen));
          } catch {
            pos = save;
            vals.push(parseExpr());
          }
          skip();
          if (s[pos] === ',') { pos++; continue; }
          if (s[pos] === ')') { pos++; break; }
          throw new Error('args');
        }
        const name = fn[1].toUpperCase();
        if (name === 'SUM') return vals.reduce((a, b) => a + b, 0);
        if (name === 'COUNT' || name === 'COUNTA') return vals.length;
        if (!vals.length) return 0;
        if (name === 'MIN') return Math.min(...vals);
        if (name === 'MAX') return Math.max(...vals);
        return vals.reduce((a, b) => a + b, 0) / vals.length;
      }
      const ref = s.slice(pos).match(/^[A-Za-z]+\d+/);
      if (ref) {
        const parsed = parseRange();
        return parsed.single ? numVal(parsed.single[0], parsed.single[1], seen) : rangeValues(parsed.range)[0] ?? 0;
      }
      const num = s.slice(pos).match(/^\d*\.?\d+/);
      if (num) { pos += num[0].length; return Number(num[0]); }
      throw new Error('token');
    };
    const value = parseExpr();
    skip();
    if (pos < s.length) throw new Error('trailing');
    return value;
  };
  const computedRows = () => rows.map((_, r) => headers.map((__, c) => evalCell(r, c)));
  const csvEscape = v => /[",\n]/.test(String(v)) ? '"' + String(v).replaceAll('"', '""') + '"' : String(v);
  const toCsv = (hdrs, data, delim = ',') => [hdrs, ...data].map(row => row.map(csvEscape).join(delim)).join('\n');
  const parseDelimited = (text, delim) => {
    const out = [];
    let row = [], cur = '', quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (quoted) {
        if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
        else if (ch === '"') quoted = false;
        else cur += ch;
      } else if (ch === '"' && cur === '') quoted = true;
      else if (ch === delim) { row.push(cur); cur = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cur); cur = '';
        out.push(row); row = [];
      } else cur += ch;
    }
    if (cur !== '' || row.length) { row.push(cur); out.push(row); }
    return out.filter(r => r.length > 1 || r[0] !== '');
  };
  const escAttr = v => String(v).replaceAll('"', '&quot;');
  const refreshSelects = () => {
    const opts = headers.map((h, i) => `<option value="${i}">${colLetter(i)} · ${String(h).replaceAll('<', '&lt;')}</option>`).join('');
    for (const selEl of ['[data-sort-col]', '[data-pivot-group]', '[data-pivot-value]', '[data-chart-cat]', '[data-chart-val]']) {
      $(selEl).innerHTML = opts;
    }
    const fc = $('[data-filter-col]');
    if (fc) fc.innerHTML = '<option value="-1">Any column</option>' + opts;
  };
  const columnStats = c => {
    const vals = rows.map(row => String(evalCell(rows.indexOf(row), c) ?? ''));
    const all = rows.map((_, r) => String(evalCell(r, c) ?? ''));
    const nonEmpty = all.filter(v => v !== '');
    const numeric = nonEmpty.filter(isNum).map(Number);
    const sorted = [...numeric].sort((a, b) => a - b);
    const median = sorted.length ? (sorted.length % 2 ? sorted[Math.floor(sorted.length / 2)] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : null;
    return {
      total: rows.length,
      empty: rows.length - nonEmpty.length,
      distinct: new Set(nonEmpty).size,
      numericCount: numeric.length,
      textCount: nonEmpty.length - numeric.length,
      sum: numeric.reduce((a, b) => a + b, 0),
      avg: numeric.length ? numeric.reduce((a, b) => a + b, 0) / numeric.length : null,
      min: numeric.length ? Math.min(...numeric) : null,
      max: numeric.length ? Math.max(...numeric) : null,
      median,
      vals,
    };
  };
  const updateStats = () => {
    const st = columnStats(sel.c);
    $('[data-stats]').textContent = `${sheets[activeSheet]?.name || ''} · ${rows.length} rows × ${headers.length} columns` +
      (viewRows ? ` · filter showing ${viewRows.length} rows` : '') +
      (sortState ? ` · sorted by ${colLetter(sortState.c)} ${sortState.dir > 0 ? 'ascending' : 'descending'}` : '');
    const panel = $('[data-stats-panel]');
    if (!rows.length) { panel.textContent = 'No data yet.'; return; }
    const lines = [
      `Selected column ${colLetter(sel.c)} · ${headers[sel.c] || ''}`,
      `Values: ${rows.length} · empty: ${st.empty} · distinct: ${st.distinct}`,
      `Numeric: ${st.numericCount} · text: ${st.textCount}`,
    ];
    if (st.numericCount) lines.push(`Sum ${fmtNum(st.sum)} · avg ${fmtNum(st.avg)} · median ${fmtNum(st.median)}`, `Min ${fmtNum(st.min)} · max ${fmtNum(st.max)}`);
    panel.innerHTML = lines.map(l => `<div>${l.replaceAll('<', '&lt;')}</div>`).join('');
    $('[data-sheet-info]').textContent = `Sheet "${sheets[activeSheet]?.name}" · ${rows.length}×${headers.length}${viewRows ? ` · ${viewRows.length} visible` : ''}`;
    $('[data-sheet-name]').value = sheets[activeSheet]?.name || '';
  };
  const renderSheetTabs = () => {
    const bar = $('[data-sheet-tabs]');
    bar.innerHTML = sheets.map((s, i) => `<button type="button" role="tab" class="sheet-tab ${i === activeSheet ? 'is-active' : ''}" data-sheet-tab="${i}" aria-pressed="${i === activeSheet}">${escAttr(s.name).replaceAll('<', '&lt;')}${sheets.length > 1 ? `<span data-sheet-close="${i}" title="Close sheet" aria-label="Close sheet ${escAttr(s.name)}">×</span>` : ''}</button>`).join('') +
      '<button type="button" class="sheet-tab sheet-tab-add" data-sheet-add aria-label="Add sheet">+</button>';
    bar.querySelectorAll('[data-sheet-tab]').forEach(btn => btn.addEventListener('click', event => {
      if (event.target.dataset.sheetClose != null) return;
      switchSheet(Number(btn.dataset.sheetTab));
    }));
    bar.querySelectorAll('[data-sheet-close]').forEach(x => x.addEventListener('click', event => {
      event.stopPropagation();
      closeSheet(Number(x.dataset.sheetClose));
    }));
    bar.querySelector('[data-sheet-add]')?.addEventListener('click', openCreateDialog);
  };
  const switchSheet = i => {
    if (i === activeSheet || i < 0 || i >= sheets.length) return;
    syncSheet();
    activeSheet = i;
    headers = sheets[i].headers;
    rows = sheets[i].rows;
    viewRows = null;
    sortState = null;
    sel = { r: 0, c: 0 };
    renderSheetTabs();
    renderGrid();
    selectCell(0, 0);
    say(`Sheet "${sheets[i].name}" — ${rows.length} rows × ${headers.length} columns.`);
  };
  const closeSheet = i => {
    if (sheets.length <= 1) { say('Keep at least one sheet.'); return; }
    syncSheet();
    const [removed] = sheets.splice(i, 1);
    if (activeSheet >= sheets.length) activeSheet = sheets.length - 1;
    else if (i < activeSheet) activeSheet--;
    headers = sheets[activeSheet].headers;
    rows = sheets[activeSheet].rows;
    viewRows = null;
    sel = { r: 0, c: 0 };
    renderSheetTabs();
    renderGrid();
    selectCell(0, 0);
    say(`Closed sheet "${removed.name}".`);
  };
  const focusCell = (r, c) => {
    const input = host.querySelector(`[data-cell-r="${r}"][data-cell-c="${c}"]`);
    if (input) { input.focus(); input.select?.(); }
  };
  const renderGrid = () => {
    syncSheet();
    refreshSelects();
    $('[data-grid-head]').innerHTML = '<tr><th></th>' + headers.map((h, c) => {
      const arrow = sortState?.c === c ? (sortState.dir > 0 ? ' ↑' : ' ↓') : '';
      return `<th class="${sortState?.c === c ? 'is-sorted' : ''}"><input value="${escAttr(h)}" data-header="${c}" aria-label="Header ${colLetter(c)}"><button type="button" class="header-sort" data-sort-head="${c}" title="Sort by ${colLetter(c)}" aria-label="Sort by column ${colLetter(c)}">⇅${arrow}</button></th>`;
    }).join('') + '</tr>';
    const list = displayRows();
    const cap = 300;
    $('[data-grid-body]').innerHTML = list.slice(0, cap).map((row, vi) => {
      const r = viewRows ? viewRows[vi] : vi;
      return `<tr><th>${r + 1}</th>` + headers.map((_, c) => {
        const raw = String(rows[r]?.[c] ?? '');
        const shown = raw.startsWith('=') ? evalCell(r, c) : raw;
        return `<td><input value="${escAttr(shown)}" data-cell-r="${r}" data-cell-c="${c}" class="${sel.r === r && sel.c === c ? 'is-selected' : ''}" aria-label="Cell ${colLetter(c)}${r + 1}"></td>`;
      }).join('') + '</tr>';
    }).join('');
    $('[data-grid-note]').textContent = list.length > cap ? `Showing first ${cap} of ${list.length} rows. Export includes every row.` : '';
    host.querySelectorAll('[data-header]').forEach(input => input.addEventListener('change', () => {
      snapshot();
      headers[Number(input.dataset.header)] = input.value;
      refreshSelects();
      updateStats();
    }));
    host.querySelectorAll('[data-sort-head]').forEach(btn => btn.addEventListener('click', () => {
      const c = Number(btn.dataset.sortHead);
      const dir = sortState?.c === c && sortState.dir > 0 ? -1 : 1;
      sortByCol(c, dir);
    }));
    host.querySelectorAll('[data-cell-r]').forEach(input => {
      input.addEventListener('focus', () => { input.dataset.prev = String(rows[Number(input.dataset.cellR)]?.[Number(input.dataset.cellC)] ?? ''); selectCell(Number(input.dataset.cellR), Number(input.dataset.cellC), false); });
      input.addEventListener('change', () => {
        const r = Number(input.dataset.cellR), c = Number(input.dataset.cellC);
        if (String(rows[r]?.[c] ?? '') !== input.value) snapshot();
        rows[r][c] = input.value;
        if (input.value.startsWith('=')) {
          const computed = evalCell(r, c);
          input.value = computed;
          say(`${colLetter(c)}${r + 1} = ${computed}`);
        }
        selectCell(r, c, true);
      });
    });
    updateStats();
    autosave.schedule();
  };
  const selectCell = (r, c, rerenderOnlySelection) => {
    sel = { r: clampN(r, 0, Math.max(0, rows.length - 1)), c: clampN(c, 0, Math.max(0, headers.length - 1)) };
    $('[data-selected-cell]').textContent = colLetter(sel.c) + (sel.r + 1);
    $('[data-formula-bar]').value = String(rows[sel.r]?.[sel.c] ?? '');
    host.querySelectorAll('[data-cell-r]').forEach(input => {
      input.classList.toggle('is-selected', Number(input.dataset.cellR) === sel.r && Number(input.dataset.cellC) === sel.c);
    });
    void rerenderOnlySelection;
    updateStats();
  };
  const setGrid = (hdrs, data, label) => {
    headers = hdrs?.length ? hdrs : ['Column A'];
    const width = headers.length;
    rows = (data.length ? data : [['']]).map(r => [...r, ...Array(Math.max(0, width - r.length)).fill('')].slice(0, width));
    viewRows = null;
    sortState = null;
    sel = { r: 0, c: 0 };
    undoStack = [];
    redoStack = [];
    syncSheet();
    renderGrid();
    selectCell(0, 0);
    say(label || `Loaded ${rows.length} rows × ${width} columns.`);
  };
  const withUndo = (label, fn, keepView = false) => { snapshot(); fn(); if (!keepView) viewRows = null; renderGrid(); selectCell(Math.min(sel.r, rows.length - 1), Math.min(sel.c, headers.length - 1)); say(label); };
  $('[data-formula-bar]').addEventListener('change', event => {
    if (String(rows[sel.r]?.[sel.c] ?? '') !== event.target.value) snapshot();
    rows[sel.r][sel.c] = event.target.value;
    renderGrid();
    selectCell(sel.r, sel.c);
    focusCell(sel.r, sel.c);
  });
  const applyUndoState = state => { headers = state.headers; rows = state.rows; viewRows = null; sortState = null; syncSheet(); renderGrid(); selectCell(clampN(sel.r, 0, rows.length - 1), clampN(sel.c, 0, headers.length - 1)); };
  $('[data-undo-btn]').addEventListener('click', () => {
    const prev = undoStack.pop();
    if (!prev) { say('Nothing to undo.'); return; }
    redoStack.push(JSON.stringify({ headers, rows }));
    applyUndoState(JSON.parse(prev));
    syncHistBtns();
    say('Undone.');
  });
  $('[data-redo-btn]').addEventListener('click', () => {
    const next = redoStack.pop();
    if (!next) { say('Nothing to redo.'); return; }
    undoStack.push(JSON.stringify({ headers, rows }));
    applyUndoState(JSON.parse(next));
    syncHistBtns();
    say('Redone.');
  });
  const sortByCol = (c, dir) => {
    withUndo(dir > 0 ? 'Sorted A to Z by ' + headers[c] + '.' : 'Sorted Z to A by ' + headers[c] + '.', () => {
      rows.sort((a, b) => {
        const av = String(a[c] ?? ''), bv = String(b[c] ?? '');
        const cmp = isNum(av) && isNum(bv) ? Number(av) - Number(bv) : av.localeCompare(bv);
        return cmp * dir;
      });
    });
    sortState = { c, dir };
    renderGrid();
  };
  const sortBy = dir => sortByCol(Number($('[data-sort-col]').value || 0), dir);
  $('[data-sort-asc]').addEventListener('click', () => sortBy(1));
  $('[data-sort-desc]').addEventListener('click', () => sortBy(-1));
  $('[data-add-row]').addEventListener('click', () => withUndo('Row added.', () => rows.push(Array(headers.length).fill(''))));
  $('[data-add-col]').addEventListener('click', () => withUndo('Column added.', () => {
    headers.push('Column ' + colLetter(headers.length));
    rows.forEach(r => r.push(''));
  }));
  $('[data-del-row]').addEventListener('click', () => {
    if (rows.length <= 1) { say('Keep at least one row.'); return; }
    withUndo('Row ' + (sel.r + 1) + ' deleted.', () => rows.splice(sel.r, 1));
  });
  $('[data-del-col]').addEventListener('click', () => {
    if (headers.length <= 1) { say('Keep at least one column.'); return; }
    withUndo('Column ' + colLetter(sel.c) + ' deleted.', () => {
      headers.splice(sel.c, 1);
      rows.forEach(r => r.splice(sel.c, 1));
    });
  });
  $('[data-filter]').addEventListener('click', () => {
    const needle = $('[data-filter-text]').value.trim().toLowerCase();
    const col = Number($('[data-filter-col]').value);
    viewRows = rows.map((row, i) => i).filter(i => {
      if (!needle) return true;
      if (col >= 0) return String(rows[i][col] ?? '').toLowerCase().includes(needle);
      return rows[i].some(v => String(v).toLowerCase().includes(needle));
    });
    renderGrid();
    say(viewRows.length + ' rows match "' + needle + '".');
  });
  $('[data-clear-filter]').addEventListener('click', () => { viewRows = null; $('[data-filter-text]').value = ''; renderGrid(); say('Showing all rows.'); });
  $('[data-replace-all]').addEventListener('click', () => {
    const find = $('[data-find-text]').value;
    const repl = $('[data-replace-text]').value;
    if (!find) { say('Type a find text first.'); return; }
    const colOnly = $('[data-replace-col]').checked ? sel.c : -1;
    let count = 0;
    withUndo('Replaced.', () => {
      rows = rows.map(row => row.map((v, c) => {
        if (colOnly >= 0 && c !== colOnly) return v;
        const s = String(v ?? '');
        const parts = s.split(find);
        count += parts.length - 1;
        return parts.join(repl);
      }));
    }, true);
    say(`Replaced ${count} occurrences${colOnly >= 0 ? ' in column ' + colLetter(colOnly) : ''}.`);
  });
  $('[data-dedupe]').addEventListener('click', () => {
    const before = rows.length;
    withUndo('Duplicates removed.', () => {
      const seen = new Set();
      rows = rows.filter(row => {
        const key = JSON.stringify(row);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
    });
    say(`Removed ${before - rows.length} duplicate rows.`);
  });
  $('[data-clean]').addEventListener('click', () => withUndo('Trimmed cells and dropped empty rows and columns.', () => {
    rows = rows.map(row => row.map(v => String(v ?? '').trim()));
    rows = rows.filter(row => row.some(v => v !== ''));
    const keepCols = headers.map((_, c) => rows.some(row => row[c] !== ''));
    headers = headers.filter((_, c) => keepCols[c]);
    rows = rows.map(row => row.filter((_, c) => keepCols[c]));
    if (!headers.length) headers = ['Column A'];
    if (!rows.length) rows = [Array(headers.length).fill('')];
  }));
  const buildPivotData = () => {
    const g = Number($('[data-pivot-group]').value || 0);
    const v = Number($('[data-pivot-value]').value || 0);
    const agg = $('[data-pivot-agg]').value;
    const groups = new Map();
    for (const row of rows) {
      const key = String(row[g] ?? '');
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(Number(row[v]));
    }
    const outRows = [...groups.entries()].map(([key, vals]) => {
      const nums = vals.filter(Number.isFinite);
      let val = 0;
      if (agg === 'count') val = vals.length;
      else if (agg === 'sum') val = nums.reduce((a, b) => a + b, 0);
      else if (agg === 'avg') val = nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
      else if (agg === 'min') val = nums.length ? Math.min(...nums) : 0;
      else if (agg === 'max') val = nums.length ? Math.max(...nums) : 0;
      return [key, fmtNum(val)];
    }).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
    return { headers: [headers[g] || 'Group', `${agg}(${headers[v] || 'value'})`], rows: outRows.length ? outRows : [['', '0']], agg, g, v };
  };
  const renderPivotResult = () => {
    if (!pivotData) return;
    $('[data-pivot-head]').innerHTML = '<tr>' + pivotData.headers.map(h => `<th>${escAttr(h).replaceAll('<', '&lt;')}</th>`).join('') + '</tr>';
    $('[data-pivot-body]').innerHTML = pivotData.rows.map(r => '<tr>' + r.map(v => `<td>${escAttr(v).replaceAll('<', '&lt;')}</td>`).join('') + '</tr>').join('');
    $('[data-pivot-result]').hidden = false;
  };
  $('[data-pivot]').addEventListener('click', () => {
    pivotData = buildPivotData();
    if ($('[data-pivot-replace]').checked) {
      snapshot();
      const pd = pivotData;
      pivotData = null;
      headers = pd.headers; rows = pd.rows; viewRows = null; sortState = null;
      renderGrid();
      say(`Pivot loaded into grid: ${pd.agg} by ${colLetter(pd.g)}. Undo restores the source grid.`);
    } else {
      renderPivotResult();
      say(`Pivot built: ${pivotData.agg} of ${colLetter(pivotData.v)} by ${colLetter(pivotData.g)} (${pivotData.rows.length} groups). Preview below the grid.`);
    }
  });
  $('[data-pivot-load]').addEventListener('click', () => {
    if (!pivotData) return;
    snapshot();
    headers = pivotData.headers; rows = pivotData.rows; viewRows = null; sortState = null;
    pivotData = null;
    $('[data-pivot-result]').hidden = true;
    renderGrid();
    say('Pivot loaded into grid. Undo restores the source grid.');
  });
  $('[data-pivot-close]').addEventListener('click', () => { pivotData = null; $('[data-pivot-result]').hidden = true; });
  const drawChart = () => {
    const type = $('[data-chart-type]').value;
    const catC = Number($('[data-chart-cat]').value || 0);
    const valC = Number($('[data-chart-val]').value || 0);
    const title = $('[data-chart-title]').value.trim();
    const color = $('[data-chart-color]').value;
    const labels = rows.map(r => String(r[catC] ?? ''));
    const values = rows.map(r => Number(evalCell(rows.indexOf(r), valC)) || 0);
    const canvas = $('[data-chart]');
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#10130f';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const max = Math.max(...values.map(v => Math.abs(v)), 1);
    const pad = 44;
    const plotW = canvas.width - pad * 2;
    const plotH = canvas.height - pad * 2 - (title ? 22 : 0);
    const top = pad * 0.4 + (title ? 22 : 0);
    ctx.strokeStyle = '#3a4038';
    ctx.strokeRect(pad, top, plotW, plotH);
    ctx.fillStyle = '#cfd6c8';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    if (title) {
      ctx.font = 'bold 15px sans-serif';
      ctx.fillText(title, canvas.width / 2, 24);
      ctx.font = '11px sans-serif';
    }
    if (type === 'pie') {
      const total = values.reduce((a, b) => a + b, 0) || 1;
      let angle = -Math.PI / 2;
      const cx = canvas.width / 2, cy = canvas.height / 2 + (title ? 10 : 0), r = Math.min(plotW, plotH) / 2;
      values.forEach((v, i) => {
        const slice = Math.max(0, v) / total * Math.PI * 2;
        ctx.fillStyle = `hsl(${Math.round(80 + i * 47 % 280)} 65% 55%)`;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.arc(cx, cy, r, angle, angle + slice);
        ctx.closePath();
        ctx.fill();
        angle += slice;
      });
    } else if (type === 'line') {
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.beginPath();
      values.forEach((v, i) => {
        const x = pad + (values.length <= 1 ? plotW / 2 : i * plotW / (values.length - 1));
        const y = top + plotH - ((v / max) * 0.5 + 0.5) * plotH;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      });
      ctx.stroke();
      ctx.fillStyle = color;
      values.forEach((v, i) => {
        const x = pad + (values.length <= 1 ? plotW / 2 : i * plotW / (values.length - 1));
        const y = top + plotH - ((v / max) * 0.5 + 0.5) * plotH;
        ctx.beginPath();
        ctx.arc(x, y, 3, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.strokeStyle = '#3a4038';
      ctx.beginPath(); ctx.moveTo(pad, top + plotH / 2); ctx.lineTo(pad + plotW, top + plotH / 2); ctx.stroke();
    } else {
      const bw = Math.min(56, plotW / Math.max(1, values.length) * 0.7);
      const midY = top + plotH / 2;
      values.forEach((v, i) => {
        const x = pad + (i + 0.5) * plotW / Math.max(1, values.length) - bw / 2;
        const norm = v / max;
        const h = Math.abs(norm) * plotH / 2;
        ctx.fillStyle = color;
        if (norm >= 0) ctx.fillRect(x, midY - h, bw, h);
        else ctx.fillRect(x, midY, bw, h);
      });
      ctx.strokeStyle = '#5a6257';
      ctx.beginPath(); ctx.moveTo(pad, midY); ctx.lineTo(pad + plotW, midY); ctx.stroke();
    }
    if (type !== 'pie') {
      ctx.fillStyle = '#cfd6c8';
      const step = Math.max(1, Math.floor(labels.length / 8));
      labels.forEach((label, i) => {
        if (i % step) return;
        const x = type === 'line' ? pad + (values.length <= 1 ? plotW / 2 : i * plotW / (values.length - 1)) : pad + (i + 0.5) * plotW / Math.max(1, values.length);
        ctx.fillText(String(label).slice(0, 10), x, canvas.height - 12);
      });
    }
    $('[data-chart-panel]').hidden = false;
    say('Chart drawn: ' + type + ' of ' + headers[valC] + ' by ' + headers[catC] + '.');
  };
  $('[data-chart-draw]').addEventListener('click', drawChart);
  $('[data-chart-show]').addEventListener('click', () => { $('[data-chart-panel]').hidden = false; });
  const downloadChartPng = () => {
    const canvas = $('[data-chart]');
    canvas.toBlob(blob => {
      if (!blob) { say('Draw a chart first.'); return; }
      const a = dl(blob, 'chart.png');
      a.textContent = 'Download chart.png';
      a.className = 'button primary-button';
      const holder = $('[data-export-links]');
      holder.innerHTML = '';
      holder.append(a);
      const visible = $('[data-export-result]');
      if (visible) { visible.innerHTML = ''; visible.append(a.cloneNode(true)); }
      say('Chart PNG ready.');
    }, 'image/png');
  };
  $('[data-chart-png]').addEventListener('click', downloadChartPng);
  let duckDb = null;
  const loadDuckDb = async () => {
    if (duckDb) return duckDb;
    const [{ AsyncDuckDB, ConsoleLogger, selectBundle, createWorker }, { default: wasmUrl }, { default: workerUrl }, { default: ehWasmUrl }, { default: ehWorkerUrl }] = await Promise.all([
      import('@duckdb/duckdb-wasm'),
      import('@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url'),
      import('@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url'),
      import('@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url'),
      import('@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url'),
    ]);
    const bundle = await selectBundle({
      mvp: { mainModule: new URL(wasmUrl, location.href).href, mainWorker: new URL(workerUrl, location.href).href },
      eh: { mainModule: new URL(ehWasmUrl, location.href).href, mainWorker: new URL(ehWorkerUrl, location.href).href },
    });
    const worker = await createWorker(bundle.mainWorker);
    const db = new AsyncDuckDB(new ConsoleLogger(), worker);
    await db.instantiate(bundle.mainModule);
    await db.open({});
    duckDb = db;
    return db;
  };
  $('[data-sql-example]').addEventListener('change', e => {
    const kind = e.target.value;
    const first = String(headers[0] || 'col').replaceAll('"', '""');
    const numericIdx = headers.findIndex((_, c) => rows.some(r => isNum(String(r[c] ?? ''))));
    const numCol = String(headers[numericIdx >= 0 ? numericIdx : 0] || 'col').replaceAll('"', '""');
    if (kind === 'all') $('[data-sql]').value = 'SELECT * FROM data LIMIT 100';
    else if (kind === 'count') $('[data-sql]').value = 'SELECT COUNT(*) AS rows FROM data';
    else if (kind === 'group') $('[data-sql]').value = `SELECT "${first}" AS grp, COUNT(*) AS n FROM data GROUP BY 1 ORDER BY n DESC`;
    else if (kind === 'sum') $('[data-sql]').value = `SELECT SUM(CAST("${numCol}" AS DOUBLE)) AS total FROM data`;
  });
  $('[data-sql-run]').addEventListener('click', async () => {
    say('Loading DuckDB…');
    try {
      const db = await loadDuckDb();
      const conn = await db.connect();
      try {
        const csvText = toCsv(headers, computedRows());
        await db.registerFileText('data.csv', csvText);
        await conn.query(`CREATE OR REPLACE VIEW data AS SELECT * FROM read_csv_auto('data.csv', header=true, all_varchar=true)`);
        const result = await conn.query($('[data-sql]').value);
        const cols = result.schema.fields.map(f => f.name);
        const outRows = result.toArray().map(row => cols.map(c => {
          const v = row[c];
          return v === null || v === undefined ? '' : String(v);
        }));
        const out = $('[data-sql-out]');
        out.hidden = false;
        out.textContent = `${outRows.length} rows × ${cols.length} columns\n` + [cols.join(' | '), ...outRows.slice(0, 20).map(r => r.join(' | '))].join('\n');
        if ($('[data-sql-replace]').checked) {
          snapshot();
          headers = cols;
          rows = outRows.length ? outRows : [Array(cols.length).fill('')];
          viewRows = null;
          sortState = null;
          renderGrid();
          say(`SQL returned ${outRows.length} rows. Grid updated (Undo restores).`);
        } else {
          say(`SQL returned ${outRows.length} rows. Grid unchanged; result shown in the SQL panel.`);
        }
      } finally { await conn.close(); }
    } catch (error) { say('SQL failed: ' + (error.message || error).toString().slice(0, 160)); }
  });
  const exportBase = () => ($('[data-export-name]').value.trim() || 'data-studio').replace(/[^\w\- ]+/g, '').trim() || 'data-studio';
  const exportGrid = async kind => {
    const computed = computedRows();
    const name = exportBase();
    if (kind === 'csv') { const a = dl(new Blob([toCsv(headers, computed)], { type: 'text/csv' }), name + '.csv'); a.textContent = ''; return a; }
    if (kind === 'tsv') return dl(new Blob([toCsv(headers, computed, '\t')], { type: 'text/tab-separated-values' }), name + '.tsv');
    if (kind === 'json') {
      const objs = computed.map(row => Object.fromEntries(headers.map((h, i) => [h || ('col' + i), row[i] ?? ''])));
      return dl(new Blob([JSON.stringify(objs, null, 2)], { type: 'application/json' }), name + '.json');
    }
    if (kind === 'md') {
      const lines = ['| ' + headers.join(' | ') + ' |', '| ' + headers.map(() => '---').join(' | ') + ' |', ...computed.map(r => '| ' + r.map(v => String(v).replaceAll('|', '\\|')).join(' | ') + ' |')];
      return dl(new Blob([lines.join('\n')], { type: 'text/markdown' }), name + '.md');
    }
    if (kind === 'html') {
      const esc = v => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;');
      const table = '<table><thead><tr>' + headers.map(h => `<th>${esc(h)}</th>`).join('') + '</tr></thead><tbody>' +
        computed.map(r => '<tr>' + r.map(v => `<td>${esc(v)}</td>`).join('') + '</tr>').join('') + '</tbody></table>';
      return dl(new Blob([`<!doctype html><title>Data</title>${table}`], { type: 'text/html' }), name + '.html');
    }
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    for (const s of sheets) {
      const isActive = s === sheets[activeSheet];
      const hdrs = isActive ? headers : s.headers;
      const data = isActive ? computed : s.rows.map((_, r) => hdrs.map((__, c) => s.rows[r]?.[c] ?? ''));
      const ws = wb.addWorksheet((s.name || 'Sheet').slice(0, 31));
      ws.addRows([hdrs, ...data]);
    }
    if (!sheets.length) { const ws = wb.addWorksheet('Data'); ws.addRows([headers, ...computed]); }
    const buf = await wb.xlsx.writeBuffer();
    return dl(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), name + '.xlsx');
  };
  const doExport = async kind => {
    say('Building export…');
    try {
      const link = await exportGrid(kind);
      link.className = 'button primary-button';
      link.textContent = 'Download ' + link.download;
      const holder = $('[data-export-links]');
      holder.innerHTML = '';
      holder.append(link);
      const visible = $('[data-export-result]');
      if (visible) { visible.innerHTML = ''; visible.append(link.cloneNode(true)); }
      say('Export ready: ' + link.download);
    } catch { say('Export failed.'); }
  };
  host.querySelectorAll('[data-export]').forEach(btn => btn.addEventListener('click', () => doExport(btn.dataset.export)));
  const adoptSheets = (list, label) => {
    sheets = list.length ? list : [{ name: 'Sheet1', headers: ['Column A'], rows: [['']] }];
    activeSheet = 0;
    headers = sheets[0].headers;
    rows = sheets[0].rows;
    viewRows = null;
    sortState = null;
    sel = { r: 0, c: 0 };
    undoStack = [];
    redoStack = [];
    pivotData = null;
    $('[data-pivot-result]').hidden = true;
    renderSheetTabs();
    renderGrid();
    selectCell(0, 0);
    say(label || `Loaded ${rows.length} rows × ${headers.length} columns.`);
  };
  const sheetFromRows = (name, all) => {
    const width = Math.max(1, ...all.map(r => r.length));
    const padded = all.map(r => [...r, ...Array(width - r.length).fill('')]);
    return { name, headers: padded[0] || ['Column A'], rows: padded.slice(1).length ? padded.slice(1) : [Array(width).fill('')] };
  };
  const loadXlsx = async file => {
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    const list = wb.worksheets.map(ws => {
      const all = [];
      ws.eachRow({ includeEmpty: false }, row => all.push(row.values.slice(1).map(v => {
        if (v && typeof v === 'object') return v.text ?? v.result ?? (v instanceof Date ? v.toISOString() : '');
        return String(v ?? '');
      })));
      return sheetFromRows(ws.name, all);
    });
    adoptSheets(list, `Loaded ${file.name} — ${list.length} sheet${list.length === 1 ? '' : 's'}.`);
  };
  $('[data-open]').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    const ext = file.name.split('.').at(-1).toLowerCase();
    try {
      if (ext === 'xlsx') { await loadXlsx(file); return; }
      const text = await file.text();
      let sheet;
      if (ext === 'json') {
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed) && parsed.every(r => Array.isArray(r))) {
          sheet = sheetFromRows(file.name.replace(/\.[^.]+$/, ''), parsed.map(r => r.map(v => String(v ?? ''))));
        } else if (Array.isArray(parsed)) {
          const keys = [...new Set(parsed.flatMap(r => r && typeof r === 'object' ? Object.keys(r) : []))];
          const hdrs = keys.length ? keys : ['value'];
          sheet = { name: file.name.replace(/\.[^.]+$/, ''), headers: hdrs, rows: parsed.map(r => hdrs.map(k => String(r?.[k] ?? ''))) };
        } else throw new Error('JSON must be an array');
      } else if (ext === 'ndjson' || ext === 'jsonl') {
        const objs = text.split('\n').filter(Boolean).map(line => JSON.parse(line));
        const keys = [...new Set(objs.flatMap(r => Object.keys(r)))];
        sheet = { name: file.name.replace(/\.[^.]+$/, ''), headers: keys.length ? keys : ['value'], rows: objs.map(r => keys.map(k => String(r[k] ?? ''))) };
      } else {
        const delim = ext === 'tsv' || text.split('\n')[0]?.includes('\t') ? '\t' : ',';
        const parsed = parseDelimited(text, delim);
        if (!parsed.length) throw new Error('empty');
        sheet = sheetFromRows(file.name.replace(/\.[^.]+$/, ''), parsed);
      }
      adoptSheets([sheet], `Loaded ${file.name} — ${sheet.rows.length} rows × ${sheet.headers.length} columns.`);
    } catch { say('Could not open that file as table data.'); }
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
    grid.innerHTML = Object.entries(TEMPLATES).map(([key, t]) => {
      const name = key === 'blank' ? 'Blank grid' : key === 'sales' ? 'Sample sales' : 'Sample contacts';
      const detail = t ? `${t.rows.length} rows · ${t.headers.join(', ')}` : 'Letter headers, your row and column counts';
      const glyph = key === 'blank' ? '▦' : key === 'sales' ? '▭' : '▯';
      return `<button type="button" class="create-preset ${tmpl === key ? 'is-active' : ''}" data-template-preset="${key}"><span class="preset-glyph">${glyph}</span><strong>${name}</strong><small>${detail}</small></button>`;
    }).join('');
    grid.querySelectorAll('[data-template-preset]').forEach(btn => btn.addEventListener('click', () => {
      $('[data-create-template]').value = btn.dataset.templatePreset;
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    const tmpl = $('[data-create-template]').value;
    const t = TEMPLATES[tmpl];
    $('[data-create-summary]').textContent = t ? `${t.headers.length} columns × ${t.rows.length} sample rows` :
      `${clampN(Math.round(Number($('[data-create-rows]').value) || 0), 0, 1000)} rows × ${clampN(Math.round(Number($('[data-create-cols]').value) || 3), 1, 52)} columns`;
  };
  const openCreateDialog = () => {
    dialog.hidden = false;
    const n = sheets.length + 1;
    if (!sheets.some(s => s.name === 'Sheet1') || sheets.length === 1) $('[data-create-name]').value = 'Sheet' + n;
    renderPresets(); updateCreateSummary();
    $('[data-create-name]')?.focus();
  };
  const closeCreateDialog = () => { dialog.hidden = true; };
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  $('[data-create-close]').addEventListener('click', closeCreateDialog);
  dialog.addEventListener('pointerdown', e => { if (e.target === dialog) closeCreateDialog(); });
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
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
    let name = $('[data-create-name]').value.trim() || ('Sheet' + (sheets.length + 1));
    if (sheets.some(s => s.name === name)) {
      let i = 2;
      while (sheets.some(s => s.name === `${name} ${i}`)) i++;
      name = `${name} ${i}`;
    }
    let hdrs, data;
    if (t) {
      hdrs = [...t.headers];
      data = t.rows.map(r => [...r]);
    } else {
      const cols = clampN(Math.round(Number($('[data-create-cols]').value) || 3), 1, 52);
      const nrows = clampN(Math.round(Number($('[data-create-rows]').value) || 0), 0, 1000);
      hdrs = Array.from({ length: cols }, (_, i) => colLetter(i));
      data = nrows ? Array.from({ length: nrows }, () => Array(cols).fill('')) : [Array(cols).fill('')];
    }
    syncSheet();
    sheets.push({ name, headers: hdrs, rows: data });
    activeSheet = sheets.length - 1;
    headers = hdrs; rows = data;
    viewRows = null; sortState = null; sel = { r: 0, c: 0 };
    undoStack = []; redoStack = [];
    renderSheetTabs();
    renderGrid();
    selectCell(0, 0);
    closeCreateDialog();
    say(`Created sheet "${name}" — ${rows.length} rows × ${headers.length} columns.`);
  });
  $('[data-sheet-rename]').addEventListener('click', () => {
    const name = $('[data-sheet-name]').value.trim();
    if (!name) { say('Type a sheet name first.'); return; }
    sheets[activeSheet].name = name;
    renderSheetTabs();
    updateStats();
    say(`Sheet renamed to "${name}".`);
  });
  const setDataTool = next => {
    dataTool = next;
    host.querySelectorAll('[data-data-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.dataTool === next)));
    host.querySelectorAll('[data-opt-data]').forEach(el => { el.hidden = el.dataset.optData !== next; });
    if (next === 'chart') $('[data-chart-panel]').hidden = false;
  };
  host.querySelectorAll('[data-data-tool]').forEach(btn => btn.addEventListener('click', () => setDataTool(btn.dataset.dataTool)));
  $('[data-grid-zoom]').addEventListener('input', e => {
    const v = Number(e.target.value);
    $('[data-grid-scroll]').style.fontSize = v + '%';
    $('[data-grid-zoom-pct]').textContent = v + '%';
  });
  const gridBody = $('[data-grid-body]');
  gridBody.addEventListener('keydown', e => {
    const t = e.target;
    if (!t.dataset?.cellR) return;
    const r = Number(t.dataset.cellR), c = Number(t.dataset.cellC);
    let nr = r, nc = c;
    if (e.key === 'ArrowDown' || e.key === 'Enter') nr = r + 1;
    else if (e.key === 'ArrowUp') nr = r - 1;
    else if (e.key === 'ArrowRight') nc = c + 1;
    else if (e.key === 'ArrowLeft') nc = c - 1;
    else return;
    e.preventDefault();
    const list = displayRows();
    const targetRow = viewRows ? viewRows.indexOf(clampN(nr, 0, rows.length - 1)) : nr;
    if (e.key === 'Enter' || e.key === 'ArrowDown') {
      const nextIdx = list.indexOf(rows[r]) + 1;
      if (nextIdx >= 0 && nextIdx < list.length) focusCell(viewRows ? viewRows[nextIdx] : nextIdx, c);
      else if (!viewRows) focusCell(nr, c);
    } else if (e.key === 'ArrowUp') {
      const prevIdx = list.indexOf(rows[r]) - 1;
      if (prevIdx >= 0) focusCell(viewRows ? viewRows[prevIdx] : prevIdx, c);
    } else {
      focusCell(r, clampN(nc, 0, headers.length - 1));
    }
    void targetRow;
  });
  const onEditorKeys = e => {
    const t = e.target;
    if (!t || (!host.contains(t) && t !== document.body)) return;
    const mod = e.ctrlKey || e.metaKey;
    const k = e.key.toLowerCase();
    if (mod && k === 'z') {
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
      e.preventDefault();
      if (e.shiftKey) $('[data-redo-btn]').click(); else $('[data-undo-btn]').click();
    } else if (mod && k === 'y') {
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
      e.preventDefault();
      $('[data-redo-btn]').click();
    }
  };
  document.addEventListener('keydown', onEditorKeys);
  const dockModal = document.createElement('div');
  dockModal.className = 'create-dialog dock-dialog';
  dockModal.hidden = true;
  dockModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Open and export"><div class="create-head"><strong>Open &amp; export</strong><button type="button" class="icon-button" data-dock-close aria-label="Close">✕</button></div><div data-dock-modal-body></div></div>`;
  $('.data-editor').append(dockModal);
  dockModal.querySelector('[data-dock-modal-body]').append($('[data-export-name]')?.closest('.editor-group'));
  const openDockModal = () => { dockModal.hidden = false; };
  dockModal.querySelector('[data-dock-close]').addEventListener('click', () => { dockModal.hidden = true; });
  dockModal.addEventListener('pointerdown', e => { if (e.target === dockModal) dockModal.hidden = true; });
  const menubar = $('[data-menubar]');
  const closeMenus = () => menubar.querySelectorAll('.menu-list').forEach(el => { el.hidden = true; });
  host.addEventListener('pointerdown', e => { if (!e.target.closest('.menu')) closeMenus(); });
  const runMenuAction = act => {
    if (act === 'doc-panel') openDockModal();
    else if (act === 'create') openCreateDialog();
    else if (act === 'open') $('[data-open]')?.click();
    else if (act === 'add-row') $('[data-add-row]')?.click();
    else if (act === 'add-col') $('[data-add-col]')?.click();
    else if (act === 'del-row') $('[data-del-row]')?.click();
    else if (act === 'del-col') $('[data-del-col]')?.click();
    else if (act === 'undo') $('[data-undo-btn]')?.click();
    else if (act === 'redo') $('[data-redo-btn]')?.click();
    else if (act === 'clear-filter') $('[data-clear-filter]')?.click();
    else if (act === 'dedupe') $('[data-dedupe]')?.click();
    else if (act === 'clean') $('[data-clean]')?.click();
    else if (act.startsWith('sort:')) sortBy(act === 'sort:asc' ? 1 : -1);
    else if (act.startsWith('tool:')) setDataTool(act.slice(5));
    else if (act.startsWith('exp:')) doExport(act.slice(4));
    else if (act.startsWith('zoom:')) {
      const v = act.slice(5);
      $('[data-grid-zoom]').value = v;
      $('[data-grid-zoom]').dispatchEvent(new Event('input', { bubbles: true }));
    }
    else if (act === 'chart-png') downloadChartPng();
    else if (act === 'shortcuts') say('Shortcuts: Arrow keys move between cells · Enter moves down · Ctrl+Z undo · Ctrl+Y redo. Click a header sort button to sort that column.');
    else if (act === 'about') say('Data Studio: multi-sheet editable grid with formulas, pivot tables, charts, and DuckDB SQL, entirely in your browser. Files never leave this device.');
  };
  menubar.addEventListener('click', event => {
    const head = event.target.closest('[data-menu]');
    if (head) { const list = head.parentElement.querySelector('.menu-list'); const was = list.hidden; closeMenus(); list.hidden = !was; return; }
    const act = event.target.closest('[data-menu-action]');
    if (act) { closeMenus(); runMenuAction(act.dataset.menuAction); }
  });
  setDataTool('select');
  syncHistBtns();
  const savedData = autosave.load();
  if (savedData && Array.isArray(savedData.sheets) && savedData.sheets.length
    && savedData.sheets.every(s => s && Array.isArray(s.headers) && Array.isArray(s.rows))) {
    autosave.setRestoring(true);
    sheets = savedData.sheets;
    activeSheet = Math.min(Math.max(0, savedData.activeSheet || 0), sheets.length - 1);
    headers = sheets[activeSheet].headers;
    rows = sheets[activeSheet].rows;
    autosave.setRestoring(false);
    say('Restored your autosaved spreadsheet.');
  }
  renderSheetTabs();
  renderGrid();
  selectCell(0, 0);
  return () => { document.removeEventListener('keydown', onEditorKeys); };
}
