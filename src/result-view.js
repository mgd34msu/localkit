// How a result is shown: tables, notes, text that can be edited, trees, charts, files, problems and the buttons above it.
import { icon } from './icons.js';
import { packageFiles } from './tools/files.js';
import { saveToFolder } from './shared/folders.js';
import { drawResultChart } from './shared/result-chart.js';
import { readableChart } from './shared/chart-reading.js';
import { isNested, stringifyJSON } from './shared/numbers.js';
import { sortedIndexes, tableMarkup } from './shared/tables.js';
import { diffTextLines } from './shared/diff.js';
import { esc, setDisabled } from './shared/studio.js';
import { anyDate, dateText, resultText, resultNotes, standsInColumns } from './shared/results.js';
import { loadProblem } from './shared/loading.js';
import { prepareFilm } from './shared/film-player.js';
import { filmAddress } from './shared/touch-safari.js';
import { changesFont, showDirection } from './shared/direction.js';
import { cutLongTexts, cutPlace, easeLongWords } from './shared/shown-part.js';
import { fitDrawing, revokeURLs, resultURL, size, toast, copyText } from './page-parts.js';
import { say } from './shared/spoken.js';
import { passedOn, toolsForText, toolsForFiles } from './your-files.js';

// What this file needs from src/main.js. createResultView() receives it once, when the page starts.
let state, panes, paneOf, feedNextPane;
// src/main.js calls this once, before anything else here is used.
export function createResultView(page) {
  ({ state, panes, paneOf, feedNextPane } = page);
}

// Counts the parts that load without a wish of the user. When one of them is missing, the page stays as it is.
export let loadsUnasked = 0;
export const pinnedIn = pane => state.pinned?.pane === pane.index && state.pinned.tool === pane.item.id;
// Copy also offers the names of result files when there is nothing else to copy.
const copyableText = result => resultText(result) ?? (result?.files?.length && !result.html ? result.files.map(file => file.name).join('\n') : null);
const SHOWN_ROWS = 500, SHOWN_COLUMNS = 200;
// Decides where a cell of a result table may break: not inside dates, numbers, codes and shortened words, but inside
// very long words, such as addresses, which would make the table endlessly wide.
function cellClass(cell) {
  const text = String(cell ?? '');
  if (/\S{30}/.test(text)) return ' class="long-word"';
  return text.length <= 30 && /[\p{Nd}…]/u.test(text) && !/\p{Lo}|\p{L}\S*\s.*\p{L}/u.test(text) ? ' class="unbroken"' : '';
}
// Adds a filter, a row count and sorting by column to a table. `data` holds the rows of a result table, of which the
// page shows the first 500, or fewer when they are wide, and of those the first 200 cells. Without it the table is part of a shown document and all its rows are on the page.
function enhanceTable(table, data) {
  if (!data && !table.tBodies[0]?.rows.length) return;
  const nodes = data ? null : [...table.tBodies].flatMap(part => [...part.rows]);
  const rows = data ? data.rows : nodes.map(row => [...row.cells].map(cell => cell.textContent));
  const body = table.tBodies[0];
  const tools = document.createElement('div');
  tools.className = 'table-tools';
  tools.innerHTML = '<input type="search" data-table-filter placeholder="Filter rows…" aria-label="Filter table rows"><span data-table-count role="status"></span>';
  const box = table.closest('.table-wrap');
  (data ? box : table).before(tools);
  const count = tools.querySelector('[data-table-count]');
  const note = document.createElement('p');
  note.className = 'muted';
  if (data) box.after(note);
  const width = data ? rows.reduce((most, row) => Math.max(most, row.length), data.headers.length) : 0, columns = Math.min(width, SHOWN_COLUMNS), limit = Math.min(SHOWN_ROWS, Math.floor((width > SHOWN_COLUMNS ? 20000 : 50000) / Math.max(1, columns)));
  let order = rows.map((_, i) => i), query = '', texts;
  function draw() {
    // Cells are kept apart by a line break, which nobody can type into the filter.
    if (query) texts ??= rows.map(row => row.map(cell => cell ?? '').join('\n').toLowerCase());
    const found = query ? order.filter(i => texts[i].includes(query)) : order;
    count.textContent = `${found.length} of ${rows.length} rows`;
    if (data) {
      body.innerHTML = found.slice(0, limit).map(i => `<tr>${rows[i].slice(0, SHOWN_COLUMNS).map(cell => `<td${cellClass(cell)}>${esc(cell)}</td>`).join('')}</tr>`).join('');
      const parts = [found.length > limit && `${limit} ${query ? 'matching ' : ''}rows`, width > columns && `${columns} of ${width.toLocaleString('en')} columns`].filter(Boolean);
      note.hidden = !parts.length;
      note.textContent = note.hidden ? '' : `Preview shows the first ${parts.join(' and the first ')}.`;
      cutLongTexts(box);
      easeLongWords(box);
      box.scrollTop = 0;
    } else {
      const shown = new Set(found);
      nodes.forEach((row, i) => { row.hidden = !shown.has(i); });
    }
  }
  draw();
  tools.querySelector('input').addEventListener('input', event => {
    query = event.target.value.toLowerCase();
    draw();
  });
  const headings = [...table.querySelectorAll('thead th')];
  headings.forEach((cell, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'sort-button';
    button.title = 'Sort by this column';
    // A heading with a link in it gets a button of its own beside the link.
    if (cell.querySelector('a, button, input')) button.setAttribute('aria-label', 'Sort by ' + cell.textContent.trim());
    else {
      if (!cell.textContent.trim()) button.setAttribute('aria-label', `Column ${index + 1}`);
      button.append(...cell.childNodes);
    }
    cell.append(button);
    cell.dataset.sortable = 'true';
    // Reached with a click anywhere in the heading, and with Enter or Space on the button.
    cell.addEventListener('click', event => {
      if (event.target.closest('a, input')) return;
      const descending = cell.getAttribute('aria-sort') === 'ascending';
      for (const other of headings) other.removeAttribute('aria-sort');
      cell.setAttribute('aria-sort', descending ? 'descending' : 'ascending');
      order = sortedIndexes(rows.map(row => row[index]), { descending, marks: data?.marks });
      if (nodes) body.append(...order.map(i => nodes[i]));
      draw();
    });
  });
}
function notesMarkup(result, pane) {
  const { notes, skipped } = resultNotes(result);
  const shown = skipped.slice(0, 20);
  return notes.map(note => `<p class="result-note">${esc(note)}</p>`).join('') + (skipped.length
    ? `<div class="result-skipped"><p>${skipped.length === 1 ? 'One entry could not be read:' : `${skipped.length} entries could not be read:`}</p><ul>${shown.map(({ input, reason }) => `<li><code>${esc(input.length > 200 ? input.slice(0, 200) + '…' : input)}</code>${reason ? ` ${esc(reason)}` : ''}</li>`).join('')}</ul>${skipped.length > shown.length ? `<p>and ${skipped.length - shown.length} more</p>` : ''}</div>` : '')
    // A result of a recipe has no form that could be changed, and the form of an earlier result may hold another text by now.
    + (result.offer && pane.form && !pane.outdated ? `<p class="result-note"><button type="button" class="button secondary-button" data-action="take-offer">${esc(result.offer.label)}</button></p>` : '');
}
// The part that reads dates loads for the first result that seems to hold one, so the button may appear a moment later. The one
// of the result before goes at once.
let calendar;
async function offerCalendar(pane, text) {
  const button = pane.root.querySelector('.result-tools [data-action="ics-export"]');
  if (!button) return;
  const { output } = pane, seemsDated = Boolean(text) && anyDate.test(text), offer = () => { button.hidden = !(seemsDated && calendar?.holdsDates(text)); };
  offer();
  if (!seemsDated || calendar) return;
  loadsUnasked++;
  try { calendar = await import('./shared/ics.js'); } catch { /* The result itself is there. */ }
  loadsUnasked--;
  if (pane.output === output) offer();
}
function updateResultButtons(pane) {
  const text = resultText(pane.output);
  const files = pane.output?.files?.length || 0;
  const visible = {
    copy: text != null || copyableText(pane.output) != null, 'copy-rich': text != null, 'qr-result': text != null,
    'download-all': files > 1, 'save-folder': files > 1 && 'showDirectoryPicker' in window,
  };
  for (const [action, show] of Object.entries(visible)) {
    const button = pane.root.querySelector(`.result-tools [data-action="${action}"]`);
    if (button) button.hidden = !show;
  }
  offerCalendar(pane, text);
  const panel = pane.root.querySelector('#send-to-panel');
  if (panel) { panel.hidden = true; panel.innerHTML = ''; }
}
// Puts a text into its box. Columns stay in their order, other lines begin on the side where their letters belong.
function showText(box, text) {
  const inColumns = standsInColumns(text);
  box.className = inColumns ? 'text-output columns' : 'text-output';
  showDirection(box, inColumns ? '' : text);
  if (inColumns && changesFont(text)) box.style.fontFamily = 'monospace';
  const place = cutPlace(text);
  box.textContent = text.slice(0, place);
  if (place < text.length) hiddenPart.set(box, text.slice(place)); else hiddenPart.delete(box);
  if (box.parentNode) showHidden(box);
}
// The end of a very long text, which the box does not show. A line above the box says so.
const hiddenPart = new WeakMap();
function showHidden(box) {
  const rest = hiddenPart.get(box) ?? '';
  let note = box.previousElementSibling?.matches('[data-hidden-part]') ? box.previousElementSibling : null;
  if (!rest) { note?.remove(); return; }
  if (!note) {
    note = document.createElement('p');
    note.className = 'result-note';
    note.dataset.hiddenPart = '';
    note.innerHTML = '<span></span> <button type="button" class="text-button">Show more</button>';
    note.querySelector('button').addEventListener('click', () => {
      const rest = hiddenPart.get(box), place = cutPlace(rest);
      box.append(rest.slice(0, place));
      hiddenPart.set(box, rest.slice(place));
      showHidden(box);
    });
    box.before(note);
  }
  note.firstChild.textContent = `This text is too long to show at once. Its last ${rest.length.toLocaleString('en-US')} characters are not in the box, but copying, files and the next tool use all of it.`;
}
// A message as markup. The lines that show the place of a mistake with a ^ below it need letters of equal width.
export function messageMarkup(message) {
  const lines = String(message).split('\n'), mark = lines.findIndex((line, i) => i && /^[\s\d|│╵:>-]*\^/.test(line));
  if (mark < 0) return esc(message);
  let from = mark - 1, to = mark + 1;
  while (from > 1 && lines[from - 1].trim()) from--;
  // Behind the mark only lines with a number or a bar are quoted. Others are part of the message and break at the edge.
  while (to < lines.length && /^[\s>]*(?:\d+ *[:|│]|[|│╵])/.test(lines[to])) to++;
  const [before, quoted, after] = [lines.slice(0, from), lines.slice(from, to), lines.slice(to)].map(part => part.map(line => esc(line) + '\n').join(''));
  return `${before}<span class="quoted-lines">${quoted}</span>${after}`.replace(/\n$/, '').replace(/\n<\/span>$/, '</span>');
}
// Replaces a result with a message. `urgent` is for runs that the user started; it interrupts screen readers.
// `printed` is what the tool had to say before it failed.
export function showProblem(pane, message, urgent, look = 'error', printed = '') {
  revokeURLs(pane.urls);
  pane.output = null;
  pane.result.innerHTML = `<p class="${look}" ${urgent ? 'role="alert"' : ''}>${messageMarkup(message)}</p>`;
  cutLongTexts(pane.result);
  easeLongWords(pane.result);
  if (printed) {
    const text = document.createElement('pre');
    pane.result.prepend(text);
    showText(text, printed);
  }
  showOutdated(pane);
  updateResultButtons(pane);
}
// The panes from `index` on show results or errors for input that has changed since. A tool that is still working gets
// the note when it is done. `rest` is the message for the panes after the first of them.
export function markOutdated(index, message, rest = message) {
  for (const pane of panes.slice(index)) {
    pane.withdraw?.();
    const busy = Boolean(pane.form?.hasAttribute('aria-busy'));
    // Widgets and Studios have no result area.
    if (!pane.output && !pane.outdated && !busy && !pane.result?.querySelector(':scope > .error')) continue;
    pane.outdated = pane.index === index ? message : rest;
    if (!busy) showOutdated(pane);
  }
}
export function showOutdated(pane) {
  pane.result.classList.toggle('outdated', Boolean(pane.outdated));
  let note = pane.result.querySelector('[data-outdated]');
  if (!pane.outdated) return note?.remove();
  if (!note) {
    note = document.createElement('p');
    note.className = 'result-note';
    note.dataset.outdated = '';
    pane.result.prepend(note);
    say(pane.outdated, 1200);
  }
  if (note.textContent !== pane.outdated) note.textContent = pane.outdated;
}
// The result text can be edited. pane.output then holds the edited text, so that copying, passing on and all other
// actions use it, and files that held the same text get the new one. Returns a function that takes over the latest edits.
function followEdits(pane, box, original) {
  // Without pasted colours and fonts, where the browser offers that.
  try { box.contentEditable = 'plaintext-only'; } catch { /* Stays an ordinary editable box. */ }
  const text = String(original.text), files = original.files || [], sameText = new Set();
  let changed = false, compared = false, end = text.endsWith('\n') ? '\n' : '', timer;
  async function compare() {
    compared = true;
    const length = new Blob([text]).size;
    for (const file of files) if (file.blob.size === length && await file.blob.text() === text) sameText.add(file);
    if (sameText.size && pane.output !== original) { changed = true; take(); }
  }
  function take() {
    clearTimeout(timer);
    if (!changed || !box.isConnected) return;
    changed = false;
    let edited = box.innerText;
    // The box does not show the last line break of a text. Browsers add one to give the caret a place, or take it away.
    const rest = hiddenPart.get(box);
    if (edited !== text && !rest) edited = edited.replace(/\n$/, '') + end;
    if (!box.matches('.columns')) showDirection(box, edited);
    if (rest) edited += rest;
    const links = pane.result.querySelectorAll('.download-list a.download-link');
    pane.output = { ...original, text: edited, ...(files.length ? { files: files.map((file, i) => {
      if (!sameText.has(file)) return file;
      const blob = new Blob([edited], { type: file.blob.type }), before = links[i].getAttribute('href');
      URL.revokeObjectURL(before);
      pane.urls.delete(before);
      links[i].href = resultURL(blob, pane.urls);
      links[i].querySelector('small').textContent = size(blob.size);
      const picture = links[i].closest('.download-list > div').querySelector('img');
      if (picture) { picture.src = links[i].href; fitDrawing(picture, blob, pane.urls); }
      return { ...file, blob };
    }) } : {}) };
    offerCalendar(pane, edited);
    void feedNextPane(pane);
  }
  box.addEventListener('focus', () => { if (!compared) void compare(); });
  box.addEventListener('input', () => {
    changed = true;
    if ([...box.childNodes].every(node => /^\n?$/.test(node.textContent))) end = ''; // Everything was deleted.
    if (!compared) void compare();
    clearTimeout(timer);
    timer = setTimeout(take, 400);
  });
  return take;
}
export function showResult(pane, value) {
  const node = pane.result;
  revokeURLs(pane.urls);
  const result = typeof value === 'string' || typeof value === 'number' ? { text: String(value) } : value ?? {};
  pane.output = result;
  const pieces = [];
  pieces.push(notesMarkup(result, pane));
  if (result.stats) pieces.push(`<dl class="stats">${Object.entries(result.stats).map(([key, val]) => `<div><dt>${esc(key)}</dt><dd>${esc(val)}</dd></div>`).join('')}</dl>`);
  if (result.swatches) pieces.push(`<div class="swatches">${result.swatches.map(value => /^#[0-9a-f]{3,8}$/i.test(value) ? `<button data-copy-value="${esc(value)}" class="swatch" style="--swatch:${esc(value)}">${esc(value)}</button>` : '').join('')}</div>`);
  if (result.canvas) pieces.push('<div class="canvas-output"></div>');
  if (result.chart) pieces.push('<canvas class="chart" width="720" height="340" aria-label="Chart of the result"></canvas>');
  if (result.html) pieces.push(`<div class="prose-preview shown-document">${result.html}</div>`);
  const live = result.preview instanceof Element ? result.preview : null, place = pieces.length;
  if (result.preview) pieces.push(live ? '<div data-live></div>' : '<iframe class="preview-frame" sandbox title="Local preview"></iframe>');
  if (result.table) {
    pieces.push(`<div class="table-wrap" data-result-table><table><thead><tr>${result.table.headers.slice(0, SHOWN_COLUMNS).map(cell => `<th${cellClass(cell)}>${esc(cell)}</th>`).join('')}</tr></thead><tbody></tbody></table></div>`);
  }
  if (result.tree !== undefined) pieces.push('<div class="tree" data-result-tree></div>');
  if (result.diff) pieces.push(`<pre class="diff-output">${result.diff.map(part => `<span class="${part.added ? 'added' : part.removed ? 'removed' : ''}">${esc(part.value)}</span>`).join('')}</pre>`);
  if (result.text != null) pieces.push('<pre class="text-output" role="textbox" aria-multiline="true" contenteditable="true" spellcheck="false" aria-label="Result text. You can edit this copy before copying or downloading."></pre>');
  if (result.files?.length) pieces.push(`<div class="download-list">${result.files.map((file, index) => {
    const url = resultURL(file.blob, pane.urls);
    const filename = esc(file.name);
    const preview = file.blob.type.startsWith('image/') ? `<img src="${url}" alt="${filename}" loading="lazy">`
      : file.blob.type.startsWith('audio/') ? `<audio src="${url}" controls></audio>`
      : file.blob.type.startsWith('video/') ? `<video controls playsinline></video>` : '';
    const saveBack = 'showSaveFilePicker' in window ? `<button type="button" class="button secondary-button" data-action="save-back" data-save-index="${index}">Save to file…</button>` : '';
    return `<div>${preview}<div class="download-row"><a class="button secondary-button download-link" data-no-library download="${filename}" href="${url}">${icon('download', 17)} <span>${filename}</span><small>${size(file.blob.size)}</small></a>${saveBack}</div></div>`;
  }).join('')}</div>`);
  const pinned = pinnedIn(pane) ? state.pinned : null;
  if (pinned && resultText(result) != null) pieces.push('<div id="pinned-diff"></div>');
  if (live?.parentNode === node) {
    // Browsers load a frame again when it is moved, so the rest is put around it.
    for (const other of [...node.childNodes]) if (other !== live) other.remove();
    live.insertAdjacentHTML('beforebegin', pieces.slice(0, place).join(''));
    live.insertAdjacentHTML('afterend', pieces.slice(place + 1).join(''));
  } else {
    node.innerHTML = pieces.join('') || '<p class="result-note">No output.</p>';
    if (live) node.querySelector('[data-live]').replaceWith(live);
  }
  node.querySelectorAll(':scope > .download-list > div').forEach((row, i) => { const picture = row.querySelector(':scope > img'); if (picture) fitDrawing(picture, result.files[i].blob, pane.urls); });
  node.querySelectorAll(':scope > .download-list > div').forEach((row, i) => { const video = row.querySelector(':scope > video'); if (video) { prepareFilm(video, { type: result.files[i].blob.type, name: result.files[i].name }); video.src = filmAddress(row.querySelector('.download-link').href); } });
  const textNode = node.querySelector(':scope > .text-output'), diffNode = node.querySelector(':scope > .diff-output');
  if (textNode) showText(textNode, String(result.text));
  if (diffNode) showDirection(diffNode, diffNode.textContent);
  // Before anything asks for the size of a part, because that lays out all of them.
  cutLongTexts(node);
  easeLongWords(node);
  if (result.canvas) node.querySelector('.canvas-output').append(result.canvas);
  if (result.table) enhanceTable(node.querySelector('[data-result-table] table'), result.table);
  else if (result.html && node.querySelector('.shown-document table')) enhanceTable(node.querySelector('.shown-document table'));
  if (result.tree !== undefined) {
    const tree = node.querySelector('[data-result-tree]');
    showTree(tree, result.tree);
    cutLongTexts(tree);
    easeLongWords(tree);
  }
  pane.takeEdits = textNode ? followEdits(pane, textNode, result) : null;
  if (result.chart) drawResultChart(node.querySelector('canvas'), result.chart);
  for (const canvas of node.querySelectorAll(':scope > .chart, :scope > .canvas-output > canvas')) if (canvas.chartMarks) readableChart(canvas);
  if (result.preview && !live) node.querySelector('iframe').srcdoc = result.preview;
  result.follow?.(text => {
    if (pane.output !== result) return;
    result.text = text;
    let shown = node.querySelector(':scope > .text-output');
    if (!shown) {
      shown = document.createElement('pre');
      live.after(shown);
    }
    showText(shown, text);
    updateResultButtons(pane);
  });
  showOutdated(pane);
  updateResultButtons(pane);
  const copyable = resultText(result);
  if (pinned && copyable != null && pinned.text !== copyable) {
    const host = node.querySelector('#pinned-diff');
    // Long results that have little in common would keep the page busy for minutes.
    diffTextLines(pinned.text, copyable, { timeout: 2000 }).then(parts => {
      if (!host?.isConnected) return;
      if (!parts) host.innerHTML = '<p class="result-note">This result differs too much from the pinned one to list the changes.</p>';
      else {
        host.innerHTML = `<details><summary>Changes since pinned ${esc(pinned.tool)} run</summary><pre class="diff-output">${parts.map(part => `<span class="${part.added ? 'added' : part.removed ? 'removed' : ''}">${esc(part.value)}</span>`).join('')}</pre></details>`;
        showDirection(host.querySelector('pre'), copyable);
      }
    }).catch(error => {
      const problem = loadProblem(error);
      if (problem && host?.isConnected) host.innerHTML = `<p class="result-note">The changes since the pinned result are not listed. ${esc(problem)}</p>`;
    });
  }
}
const TREE_STEP = 250;
// The markup of a JSON value as nested lists. Long lists and deep levels end in a button, and `more` receives what is
// behind each of them.
function tree(value, more, name = 'Root', depth = 0, path = '$') {
  const key = `<b data-path="${esc(path)}" title="Copy JSONPath">${esc(name)}</b><button type="button" class="copy-path" data-path="${esc(path)}" aria-label="Copy the path ${esc(path)}" title="Copy the path ${esc(path)}"></button>`;
  if (value instanceof Date) value = dateText(value);
  if (!isNested(value)) return `<div>${key} ${esc(stringifyJSON(value) ?? 'null')}</div>`;
  // As in the copied JSON: a key without a value is left out, and in a list it is null.
  const isArray = Array.isArray(value), entries = Object.entries(value).filter(([, child]) => isArray || child !== undefined);
  const list = { entries, isArray, path, from: 0, depth: depth + 1 };
  return `<details ${depth < 2 ? 'open' : ''}><summary>${key} ${isArray ? 'Array' : 'Object'} · ${entries.length}</summary>${depth < 10 ? treeEntries(list, more) : moreEntries({ ...list, depth: 0 }, more)}</details>`;
}
function treeEntries({ entries, isArray, path, from, depth }, more) {
  const childPath = key => isArray ? `${path}[${key}]` : /^[A-Za-z_$][\w$]*$/.test(key) ? `${path}.${key}` : `${path}[${JSON.stringify(key)}]`;
  return entries.slice(from, from + TREE_STEP).map(([key, child]) => tree(child, more, key, depth, childPath(key))).join('') + moreEntries({ entries, isArray, path, from: from + TREE_STEP, depth }, more);
}
function moreEntries(list, more) {
  const { entries, isArray, from } = list, left = entries.length - from, kind = isArray ? ['item', 'items'] : ['key', 'keys'];
  if (left <= 0) return '';
  const next = Math.min(left, TREE_STEP);
  return `<div class="tree-more">${from ? `${left} more ${kind[left === 1 ? 0 : 1]} not shown. ` : ''}<button type="button" class="text-button" data-tree-more="${more.push(list) - 1}">Show ${from && next < left ? 'the next ' : ''}${next} ${kind[next === 1 ? 0 : 1]}</button></div>`;
}
function showTree(box, value) {
  const more = [];
  box.innerHTML = tree(value, more);
  box.addEventListener('click', event => {
    const button = event.target.closest('[data-tree-more]');
    if (!button) return;
    const row = button.parentElement, part = document.createElement('template');
    part.innerHTML = treeEntries(more[button.dataset.treeMore], more);
    const first = part.content.firstElementChild;
    row.replaceWith(part.content);
    (first.matches('details') ? first.firstElementChild : first.querySelector('button')).focus({ preventScroll: true });
  });
}
export function presentationControls(panel, form, goToPage) {
  const controls = document.createElement('div');
  controls.className = 'presentation-controls';
  controls.hidden = true;
  controls.setAttribute('role', 'group');
  controls.setAttribute('aria-label', 'PDF presentation controls');
  controls.innerHTML = `<button class="button secondary-button" data-prev>Previous</button>
    <span aria-live="polite"></span><button class="button secondary-button" data-next>Next</button>
    <button class="button secondary-button" data-fullscreen>Full screen</button>`;
  panel.querySelector('#result').before(controls);
  panel.tabIndex = -1;
  const label = controls.querySelector('span');
  const previous = controls.querySelector('[data-prev]');
  const next = controls.querySelector('[data-next]');
  const fullscreen = controls.querySelector('[data-fullscreen]');
  let current;
  function jump(page) {
    if (!current || page < 1 || page > current.pages || page === current.page) return;
    form.elements.namedItem('page').value = page;
    goToPage();
  }
  previous.addEventListener('click', () => jump(current.page - 1));
  next.addEventListener('click', () => jump(current.page + 1));
  const fills = () => document.fullscreenElement === panel || panel.classList.contains('fills-window');
  const showFills = () => { fullscreen.textContent = fills() ? 'Exit full screen' : 'Full screen'; };
  // iPhones show only videos on the full screen. There the page fills the window instead.
  const fillWindow = isOn => { panel.classList.toggle('fills-window', isOn); showFills(); };
  fullscreen.addEventListener('click', async () => {
    if (document.fullscreenElement === panel) { await document.exitFullscreen().catch(() => {}); return; }
    if (fills()) { fillWindow(false); return; }
    try { await panel.requestFullscreen(); } catch { fillWindow(true); }
    panel.focus();
  });
  panel.addEventListener('fullscreenchange', showFills);
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape' && panel.classList.contains('fills-window')) { event.preventDefault(); fillWindow(false); return; }
    if (!current || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === ' ' && event.target.closest('button')) return;
    const target = {
      ArrowRight: current.page + 1, ArrowDown: current.page + 1, PageDown: current.page + 1, ' ': current.page + 1,
      ArrowLeft: current.page - 1, ArrowUp: current.page - 1, PageUp: current.page - 1,
      Home: 1, End: current.pages,
    }[event.key];
    if (target == null) return;
    event.preventDefault();
    jump(target);
  });
  return (output, restored) => {
    current = output?.presentation;
    controls.hidden = !current;
    if (!current) return;
    if (restored) form.elements.namedItem('page').value = current.page;
    label.textContent = `Page ${current.page} of ${current.pages}`;
    setDisabled(previous, current.page <= 1);
    setDisabled(next, current.page >= current.pages);
  };
}
// The buttons of a result.
export async function resultAction(control) {
  switch (control.dataset.action) {
    case 'take-offer': {
      const pane = paneOf(control), { values } = pane.output.offer, ran = state.runHistory.find(({ output }) => output?.offer === pane.output.offer);
      // A name that was taken out of the result by hand would come back.
      if (ran && ran.output.text !== pane.output.text && !confirm('This runs the tool again with the text in the form. Your changes to the result are replaced. Go on?')) break;
      pane.fill(values);
      // The button goes away with this result, so the focus moves to the field that it has set.
      pane.form.elements.namedItem(Object.keys(values)[0])?.focus({ preventScroll: true });
      await pane.run({ pressed: true });
      break;
    }
    case 'copy-rich': {
      const { output } = paneOf(control), text = resultText(output);
      if (text == null) break;
      const markup = output.text == null && output.table ? tableMarkup(output.table.headers, output.table.rows) : '<pre>' + esc(text) + '</pre>';
      try {
        await navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([markup], { type: 'text/html' }), 'text/plain': new Blob([text], { type: 'text/plain' }) })]);
        toast('Copied as rich text.');
      } catch { copyText(text); }
      break;
    }
    case 'qr-result': {
      const text = resultText(paneOf(control)?.output);
      if (text == null) break;
      const tooLong = 'Result is too long for a QR code.';
      if (text.length > 1200) { toast(tooLong); break; }
      try {
        const { default: QRCode } = await import('qrcode');
        const url = await QRCode.toDataURL(text, { width: 320, margin: 2 });
        let qrDialog = document.querySelector('#qr-result-dialog');
        if (!qrDialog) {
          qrDialog = document.createElement('dialog');
          qrDialog.id = 'qr-result-dialog';
          qrDialog.className = 'search-dialog qr-dialog';
          qrDialog.innerHTML = '<img alt="QR code of the result"><div class="widget-controls"><button class="button secondary-button" data-close-qr>Close</button></div>';
          qrDialog.querySelector('[data-close-qr]').addEventListener('click', () => qrDialog.close());
          document.body.append(qrDialog);
        }
        qrDialog.querySelector('img').src = url;
        qrDialog.showModal();
      } catch (error) {
        // How many characters fit depends on the script, so the package decides.
        toast(/too big/.test(error?.message) ? tooLong : loadProblem(error) || 'Could not build the QR code.');
      }
      break;
    }
    case 'ics-export': {
      const text = resultText(paneOf(control)?.output);
      const { datesToEvents, writeCalendar } = await import('./shared/ics.js');
      const { events, skipped, unclear, unzoned, shifted, endless } = datesToEvents(text || '');
      const left = skipped.length ? ` Left out, because the calendar has no such date or time: ${skipped.slice(0, 3).join(', ')}${skipped.length > 3 ? ` and ${skipped.length - 3} more` : ''}.` : '';
      if (!events.length) { toast('No dates found in the result.' + left); break; }
      const link = document.createElement('a');
      link.href = resultURL(new Blob([writeCalendar(events, { product: 'Result Dates' })], { type: 'text/calendar' }));
      link.download = 'result-dates.ics';
      link.click();
      const notes = [
        unclear && ` Dates such as ${unclear} were read with the month first.`,
        unzoned && ` Times such as ${unzoned} were taken as local time, because their zone is not known.`,
        shifted && ` Times such as ${shifted} were read as one time with its offset from UTC, not as a time range.`,
        endless && ` Events such as ${endless} last one hour, because the zones of the start and the end are not both known.`,
      ].filter(Boolean).join('');
      toast(`Exported ${events.length} date(s) as result-dates.ics.${notes}${left}`);
      break;
    }
    case 'save-folder': {
      const files = paneOf(control)?.output?.files || [];
      if (!files.length) break;
      try {
        const directory = await window.showDirectoryPicker({ mode: 'readwrite' });
        const { saved, renamed, failed } = await saveToFolder(directory, files);
        if (failed.length) console.warn('Not saved to the folder', failed);
        const some = names => names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');
        toast(`Saved ${saved.length}${failed.length ? ` of ${files.length} files` : saved.length === 1 ? ' file' : ' files'} to the chosen folder.`
          + (renamed.length ? ` New names, because the old ones were taken: ${some(renamed)}.` : '') + (failed.length ? ` Not saved: ${some(failed.map(file => file.name))}.` : ''));
      } catch (error) { if (error?.name !== 'AbortError') toast('Could not save to that folder.'); }
      break;
    }
    case 'copy': {
      const pane = paneOf(control);
      copyText(copyableText(pane.output) ?? '');
      break;
    }
    case 'pin-result': {
      const pane = paneOf(control), text = resultText(pane.output);
      if (pinnedIn(pane)) {
        state.pinned = null;
        pane.result.querySelector('#pinned-diff')?.remove();
        toast('Pin removed.');
      } else if (text == null) toast('Run the tool first, then pin its result.');
      else {
        state.pinned = { tool: pane.item.id, pane: pane.index, text };
        toast('Pinned. Run again to see changes since this run.');
      }
      for (const open of panes) open.root.querySelector('[data-action="pin-result"]')?.setAttribute('aria-pressed', String(pinnedIn(open)));
      break;
    }
    case 'download-all': {
      const files = paneOf(control)?.output?.files || [];
      if (!files.length) break;
      const packed = await packageFiles(files, 'results');
      const url = resultURL(packed.blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = packed.name;
      link.click();
      if (packed.note) toast(packed.note);
      break;
    }
    case 'save-back': {
      const file = paneOf(control)?.output?.files?.[Number(control.dataset.saveIndex)];
      if (!file || !window.showSaveFilePicker) break;
      try {
        const handle = await window.showSaveFilePicker({ suggestedName: file.name });
        const writable = await handle.createWritable();
        await writable.write(file.blob);
        await writable.close();
        toast('Saved ' + file.name + '.');
      } catch (error) {
        if (error?.name !== 'AbortError') toast('Save failed: ' + (error?.message || 'unknown error'));
      }
      break;
    }
    case 'send-to': {
      const pane = paneOf(control);
      const panel = pane.root.querySelector('#send-to-panel');
      if (!panel.hidden) { panel.hidden = true; break; }
      const given = await passedOn(pane);
      if (!given) break;
      const { files, text } = given;
      const textTools = text != null ? toolsForText(text, pane.item) : [];
      const fileTools = files.length ? await toolsForFiles(files, pane.item) : [];
      panel.innerHTML = [
        ...textTools.map(tool => `<button type="button" class="button secondary-button" data-send-to="${esc(tool.id)}" data-kind="text">${esc(tool.name)}</button>`),
        ...fileTools.map(tool => `<button type="button" class="button secondary-button" data-send-to="${esc(tool.id)}" data-kind="files">${esc(tool.name)}</button>`),
      ].join('') || `<span class="result-note">${pane.output == null ? 'Run the tool first.' : 'This result holds no text or file that another tool could use.'}</span>`;
      panel.hidden = false;
      break;
    }
    case 'speak-result': {
      if (speechSynthesis.speaking) { speechSynthesis.cancel(); break; }
      const text = resultText(paneOf(control)?.output);
      if (!text) { toast('Nothing to read yet. Run the tool first.'); break; }
      speechSynthesis.cancel();
      speechSynthesis.speak(new SpeechSynthesisUtterance(text.slice(0, 5000)));
      break;
    }
    case 'print-result': {
      // With several tools on the page, only the one whose button was pressed is printed.
      const pane = control.closest('.second-tool');
      pane?.classList.add('is-printed');
      document.body.classList.toggle('print-pane', Boolean(pane));
      addEventListener('afterprint', () => { pane?.classList.remove('is-printed'); document.body.classList.remove('print-pane'); }, { once: true });
      window.print();
      break;
    }
  }
}
