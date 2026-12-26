import { icon } from './icons.js';
import { makeAutosaver } from './autosave.js';
import { encodeText, encodingNote, readFileText } from './shared/decode.js';
import { showEncodings } from './shared/encoding-choice.js';
import { findEmails, findLinks, findNumbers } from './shared/extract.js';
import { readTypes, typeOf } from './shared/file-routing.js';
import { splitName } from './shared/file-names.js';
import { frontmatterNote, splitFrontmatter } from './shared/frontmatter.js';
import { findHexColors } from './shared/hex-colors.js';
import { exportMarkdown, showMarkdown } from './shared/render.js';
import { cutLongTexts, easeLongWords } from './shared/shown-part.js';
import { bindMenus, bindShortcuts, copyAndSay, esc, fileLinks, fileOffer, fileOpener, makeDialog, onEnter, onFiles, oneStop, showPresets, undoKeys } from './shared/studio.js';
import { applyEdit, continueList, createLineIndex, createTextHistory, findMatches, indentLines, markLines, markText, outdentLines, textEdit } from './shared/text-editing.js';
import { createTextCounter, outline } from './shared/text-statistics.js';
import { characters, fileName, READING_RATE, readingMinutes, sentenceCase, slug, titleCase, words } from './shared/words.js';
import { loadProblem } from './shared/loading.js';
import { cannotWrap, nextLongWord, showDirection, steadyFont } from './shared/direction.js';
// Text Studio: a writing workbench in the house editor chrome. Line-numbered
// editor with live statistics and a heading outline, Markdown preview, line
// diff, find and replace with case and whole-word options, case and line
// transforms on the selection or document, extractors for URLs, emails,
// numbers, and colors, word frequency, templates, undo history, and
// open/save in txt, md, and html.
const MENUS = [
  ['File', [['New document…', 'create'], ['Open text file…', 'open'], ['Document & save…', 'doc-panel'], ['Save .txt', 'save:txt'], ['Save .md', 'save:md'], ['Save .html', 'save:html'], ['Copy all', 'copy']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Bring back undone text', 'bring-back'], ['Find next', 'find-next']]],
  ['Transform', [['Uppercase', 'tf:Uppercase'], ['Lowercase', 'tf:Lowercase'], ['Title Case', 'tf:Title Case'], ['Sentence case', 'tf:Sentence case'], ['Slugify', 'tf:Slugify'], ['Sort lines A-Z', 'tf:Sort lines A-Z'], ['Dedupe lines', 'tf:Dedupe lines']]],
  ['Analyze', [['Extract URLs', 'ex:urls'], ['Extract emails', 'ex:emails'], ['Extract numbers', 'ex:numbers'], ['Extract hex colors', 'ex:colors'], ['Top words', 'ex:freq']]],
  ['View', [['Write mode', 'mode:edit'], ['Split mode', 'mode:split'], ['Markdown preview', 'mode:preview'], ['Diff mode', 'mode:diff'], ['Toggle word wrap', 'wrap'], ['Font bigger', 'font:+'], ['Font smaller', 'font:-']]],
  ['Help', [['Keyboard shortcuts', 'shortcuts'], ['About Text Studio', 'about']]],
];
const TEMPLATES = {
  blank: '',
  notes: '# Meeting notes\n\nDate: \nAttendees: \n\n## Agenda\n- \n\n## Decisions\n- \n\n## Actions\n- [ ] \n',
  letter: 'Dear …,\n\n\n\nKind regards,\n',
  readme: '# Project name\n\nOne-line summary.\n\n## Install\n\n## Usage\n\n## License\n',
  changelog: '# Changelog\n\n## Unreleased\n### Added\n- \n### Changed\n- \n### Fixed\n- \n',
  todo: '# Tasks\n\n- [ ] First task\n- [ ] Second task\n',
};
// How .txt and .md files are written: encoding, with "+bom" for a byte order mark, and line endings.
const ENCODINGS = [['utf-8', 'UTF-8'], ['utf-8+bom', 'UTF-8 with byte order mark'], ['utf-16le+bom', 'UTF-16 LE'], ['utf-16be+bom', 'UTF-16 BE'], ['windows-1252', 'Windows-1252']];
const RARE_ENCODINGS = { 'utf-16le': 'UTF-16 LE without byte order mark', 'utf-16be': 'UTF-16 BE without byte order mark', 'utf-32le': 'UTF-32 LE without byte order mark', 'utf-32be': 'UTF-32 BE without byte order mark', 'utf-32le+bom': 'UTF-32 LE', 'utf-32be+bom': 'UTF-32 BE' };
// Every kind of text: tools give most results a type such as text/yaml, and unpacked files only have their name.
const TEXT_FILES = 'text/*,application/json,application/xml,application/yaml,application/toml,application/javascript,application/sql,image/svg+xml,'
  + '.txt,.text,.md,.markdown,.rst,.adoc,.tex,.org,.log,.csv,.tsv,.json,.jsonl,.ndjson,.jsonld,.geojson,.xml,.svg,.rss,.gpx,.kml,.html,.htm,.css,.scss,.less,'
  + '.js,.mjs,.cjs,.ts,.tsx,.jsx,.vue,.py,.rb,.php,.java,.kt,.c,.h,.cpp,.hpp,.cs,.go,.rs,.swift,.lua,.pl,.r,.sql,.sh,.bash,.zsh,.fish,.ps1,.bat,.cmd,'
  + '.yaml,.yml,.toml,.ini,.conf,.cfg,.env,.properties,.service,.editorconfig,.gitignore,.tf,.ics,.vcf,.srt,.vtt,.ass,.lrc,.m3u,.m3u8,.diff,.patch,.pem,.pub,.crt,.key,.csr,.asc,.eml,'
  + '.mod,.sum,.work,.lock,.mts,.cts,.svelte,.sass,.dart,.scala,.gradle,.groovy,.proto,.graphql,.json5,.jsonc,.cmake,.mk,.bib,.desktop,.timer,.nix,.hcl,.tfvars,.xsd,.xsl,.opml,.po';
const ENDINGS = { LF: '\n', CRLF: '\r\n', CR: '\r' };
const LARGE = 50000; // characters. Texts above this are counted and searched after typing, not with every key.
const LONG_LINE = 200000; // characters. A browser takes long to lay out such a line, so that is avoided where it can be.
const count = (number, one, many = one + 's') => `${number} ${number === 1 ? one : many}`;
// The line endings of a file. The text box itself knows only line feeds.
function lineEndings(text) {
  const found = { LF: 0, CRLF: 0, CR: 0 };
  for (const [ending] of text.matchAll(/\r\n?|\n/g)) found[ending === '\n' ? 'LF' : ending === '\r' ? 'CR' : 'CRLF']++;
  const [most, times] = Object.entries(found).sort((a, b) => b[1] - a[1])[0];
  return { ending: times ? most : 'LF', mixed: Object.values(found).filter(Boolean).length > 1 };
}

export function mountTextStudio(host) {
  host.innerHTML = `<div class="widget-panel text-studio text-editor">
    <div class="editor-menubar" data-menubar>
      ${MENUS.map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('')}
      <span class="spacer"></span>
      <span data-save-result></span>
      <button type="button" class="button secondary-button" data-stop-work hidden>Stop</button>
      <button type="button" class="button secondary-button" data-mode-edit aria-pressed="true">Write</button>
      <button type="button" class="button secondary-button" data-mode-split aria-pressed="false">Split</button>
      <button type="button" class="button secondary-button" data-mode-preview aria-pressed="false">Markdown preview</button>
      <button type="button" class="button secondary-button" data-mode-diff aria-pressed="false">Diff</button>
    </div>
    <div class="editor-contextbar" data-contextbar>
      <label class="switch" style="margin:0"><input type="checkbox" data-wrap-toggle checked><span></span> Wrap</label>
      <span class="muted">Formatting toolbar sits above the editor. Font, tabs, and scroll options live in the Editor panel.</span>
    </div>
    <p role="status">Ready.</p>
    <div class="encoding-choices" data-encodings hidden></div>
    <div class="text-studio-layout">
      <div class="editor-toolbar text-toolbar" role="toolbar" aria-label="Text tools">
        <button type="button" class="button button-ghost" data-text-tool="select" aria-pressed="true" title="Write and select">${icon('pencil', 20)}<span class="sr-only">Write</span></button>
        <button type="button" class="button button-ghost" data-text-tool="find" aria-pressed="false" title="Find and replace (Ctrl+F)">${icon('search', 20)}<span class="sr-only">Find</span></button>
        <button type="button" class="button button-ghost" data-text-tool="transform" aria-pressed="false" title="Case and line transforms">${icon('transform', 20)}<span class="sr-only">Transform</span></button>
        <button type="button" class="button button-ghost" data-text-tool="analyze" aria-pressed="false" title="Extract URLs, emails, numbers, colors, word frequency">${icon('scan', 20)}<span class="sr-only">Analyze</span></button>
      </div>
      <div class="text-center-col">
        <div data-edit-view>
          <div class="text-format-bar" role="toolbar" aria-label="Markdown formatting">
            <button type="button" class="icon-button" data-format="bold" title="Bold (Ctrl+B)" aria-label="Bold">${icon('bold', 16)}</button>
            <button type="button" class="icon-button" data-format="italic" title="Italic (Ctrl+I)" aria-label="Italic">${icon('italic', 16)}</button>
            <button type="button" class="icon-button" data-format="strike" title="Strikethrough" aria-label="Strikethrough">${icon('strike', 16)}</button>
            <button type="button" class="icon-button" data-format="code" title="Inline code" aria-label="Inline code">${icon('code', 16)}</button>
            <span class="fmt-sep" aria-hidden="true"></span>
            <button type="button" class="icon-button fmt-text" data-format-line="h1" title="Heading 1" aria-label="Heading 1">H1</button>
            <button type="button" class="icon-button fmt-text" data-format-line="h2" title="Heading 2" aria-label="Heading 2">H2</button>
            <span class="fmt-sep" aria-hidden="true"></span>
            <button type="button" class="icon-button" data-format="link" title="Link (Ctrl+K)" aria-label="Link">${icon('link', 16)}</button>
            <button type="button" class="icon-button" data-format-line="ul" title="Bullet list" aria-label="Bullet list">${icon('list', 16)}</button>
            <button type="button" class="icon-button" data-format-line="ol" title="Numbered list" aria-label="Numbered list">${icon('listordered', 16)}</button>
            <button type="button" class="icon-button" data-format-line="task" title="Task list" aria-label="Task list">${icon('check', 16)}</button>
            <button type="button" class="icon-button fmt-text" data-format-line="quote" title="Blockquote" aria-label="Blockquote">»</button>
            <span class="fmt-sep" aria-hidden="true"></span>
            <button type="button" class="icon-button" data-format="table" title="Insert table" aria-label="Insert table">${icon('pivot', 16)}</button>
            <button type="button" class="icon-button fmt-text" data-format="hr" title="Horizontal rule" aria-label="Horizontal rule">—</button>
          </div>
          <div class="editor-with-gutter">
            <pre class="gutter" data-gutter aria-hidden="true"><span data-gutter-rows>1</span><i data-gutter-height></i></pre>
            <textarea data-editor spellcheck="false" rows="18" placeholder="Start writing…" aria-label="Text" aria-description="Tab indents. Press Escape, then Tab, to leave the editor."></textarea>
            <div class="match-mark" aria-hidden="true"><div data-match-mark></div></div>
            <div class="wrap-mirror" data-mirror aria-hidden="true"></div>
          </div>
          <div class="text-statusbar">
            <span data-cursor-pos>Ln 1, Col 1</span>
            <span data-stats title="Reading time at ${READING_RATE} words a minute"></span>
            <span class="spacer"></span>
            <span data-mode-label>Markdown</span>
            <span data-file-format>UTF-8 · LF</span>
          </div>
        </div>
        <div data-preview-view class="markdown-body shown-document" hidden></div>
        <div data-diff-view hidden>
          <label>Compare against <textarea data-diff-other rows="8" spellcheck="false" placeholder="Paste the other version here (the editor text is the new version)"></textarea></label>
          <button type="button" class="button secondary-button" data-run-diff>Run diff</button>
          <div class="text-output diff-output" data-diff-out></div>
        </div>
      </div>
      <aside class="text-side">
        <div class="editor-group" style="margin-top:0"><strong>Editor</strong>
          <label>Font <select data-font-family aria-label="Editor font family"><option value="mono">Monospace</option><option value="sans">Sans</option><option value="serif">Serif</option></select></label>
          <label>Size <span class="font-stepper"><button type="button" class="icon-button" data-font-dec aria-label="Decrease font size">−</button><span data-font-size-value>13px</span><button type="button" class="icon-button" data-font-inc aria-label="Increase font size">+</button></span></label>
          <label>Tab size <select data-tab-size aria-label="Tab size"><option>2</option><option selected>4</option><option>8</option></select></label>
          <label class="switch"><input type="checkbox" data-line-numbers checked><span></span> Line numbers</label>
          <label class="switch"><input type="checkbox" data-spellcheck><span></span> Spellcheck</label>
          <label class="switch"><input type="checkbox" data-typewriter><span></span> Typewriter scroll</label>
        </div>
        <div class="editor-group"><strong>Statistics</strong>
          <div data-stats-panel class="muted">No text yet.</div>
        </div>
        <div class="editor-group"><strong>Outline</strong>
          <div data-outline class="outline-list"><p class="muted">No headings. Markdown headings (#) appear here.</p></div>
        </div>
        <div class="editor-group"><strong>Tools</strong>
          <div data-opt-text="find">
            <div class="widget-controls">
              <label>Find <input type="text" data-find></label>
              <label>Replace <input type="text" data-replace></label>
            </div>
            <div class="widget-controls">
              <label class="switch"><input type="checkbox" data-find-case><span></span> Match case</label>
              <label class="switch"><input type="checkbox" data-find-word><span></span> Whole word</label>
            </div>
            <div class="widget-controls">
              <button type="button" class="button secondary-button" data-find-next>Find next</button>
              <button type="button" class="button secondary-button" data-replace-one>Replace one</button>
              <button type="button" class="button secondary-button" data-replace-all>Replace all</button>
              <span class="muted" data-find-count></span>
              <button type="button" class="icon-button" data-find-close title="Close Find" aria-label="Close Find">✕</button>
            </div>
          </div>
          <div data-opt-text="select" hidden><p class="hint" data-selection-info>Nothing selected.</p></div>
          <div data-opt-text="transform" hidden>
            <div class="widget-controls" data-quick-transforms></div>
            <p class="hint">Quick case tools. The full transform list is below.</p>
          </div>
          <div data-opt-text="analyze" hidden>
            <div class="widget-controls" data-extract-tools>
              <button type="button" class="button secondary-button" data-extract="urls">URLs</button>
              <button type="button" class="button secondary-button" data-extract="emails">Emails</button>
              <button type="button" class="button secondary-button" data-extract="numbers">Numbers</button>
              <button type="button" class="button secondary-button" data-extract="colors">Hex colors</button>
              <button type="button" class="button secondary-button" data-extract="freq">Top words</button>
            </div>
          </div>
        </div>
        <div class="editor-group"><strong>Transforms</strong>
          <p class="hint">Applies to the selection, or the whole document.</p>
          <div class="widget-controls" data-transforms></div>
        </div>
        <div class="editor-group"><strong>Analyze</strong>
          <pre class="text-output" data-extract-out>Extraction results appear here.</pre>
        </div>
        <div class="editor-group"><strong>Document</strong>
          <label>Open text file <input type="file" accept="${TEXT_FILES}" data-open></label>
          <label>Insert template <select data-template>
            <option value="">Insert template…</option>
            <option value="notes">Meeting notes</option>
            <option value="letter">Letter</option>
            <option value="readme">README skeleton</option>
            <option value="changelog">Changelog</option>
            <option value="todo">Task list</option>
          </select></label>
          <label>File name <input type="text" data-save-name value="document"></label>
          <label>Encoding of .txt and .md <select data-encoding>${ENCODINGS.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select></label>
          <label>Line endings of .txt and .md <select data-line-ending><option value="LF">LF (Linux, macOS)</option><option value="CRLF">CRLF (Windows)</option><option value="CR">CR (old Mac)</option></select></label>
          <div class="widget-controls">
            <button type="button" class="button secondary-button" data-create-open>New document…</button>
            <button type="button" class="button secondary-button" data-save="txt">Save .txt</button>
            <button type="button" class="button secondary-button" data-save="md">Save .md</button>
            <button type="button" class="button secondary-button" data-save="html">Save .html</button>
            <button type="button" class="button secondary-button" data-copy-all>Copy all</button>
            <span data-save-link></span>
          </div>
        </div>
      </aside>
    </div>
    <div class="create-dialog text-create-dialog" data-create-dialog hidden>
      <div class="create-panel" role="dialog" aria-label="Create new document">
        <div class="create-head"><strong>New document</strong><button type="button" class="icon-button" data-create-close aria-label="Close">✕</button></div>
        <div class="create-body"><div>
          <div class="create-tabs" role="tablist">
            <button type="button" role="tab" data-create-tab="templates" aria-selected="true">Templates</button>
            <button type="button" role="tab" data-create-tab="blank" aria-selected="false">Blank</button>
          </div>
          <div class="create-presets" data-create-presets></div>
          <p class="hint" data-create-summary></p>
        </div>
        <div>
          <label>Document name <input type="text" data-create-name value="Untitled"></label>
          <label>Template <select data-create-template>
            <option value="blank">Blank page</option>
            <option value="notes">Meeting notes</option>
            <option value="letter">Letter</option>
            <option value="readme">README skeleton</option>
            <option value="changelog">Changelog</option>
            <option value="todo">Task list</option>
          </select></label>
          <p class="hint">Creating replaces the current text. Undo brings it back.</p>
          <button type="button" class="button button-primary" data-create-go>Create document</button>
        </div></div>
      </div>
    </div>
  </div>`;
  const $ = sel => host.querySelector(sel);
  const editor = $('[data-editor]');
  const status = host.querySelector('[role=status]');
  const say = text => { status.textContent = oneStop(text); };
  // The Document group is in the closed Document & save dialog, so the menu bar shows the link as well.
  const links = fileLinks(), offer = fileOffer(links, $('[data-save-link]'), $('[data-save-result]'));
  let currentMode = 'edit';
  let fontSize = 13;
  let tabSize = 4;
  let typewriter = false;
  let previewTimer = null, previewStop = null, previewDelay = 250;
  let syncingScroll = false;
  const editing = () => currentMode === 'edit' || currentMode === 'split';
  const findBox = $('[data-opt-text=find]'), narrow = matchMedia('(max-width: 1100px)'); // as in text-studio.css
  const findAbove = () => narrow.matches && !findBox.hidden;

  // What can take long gets a signal, and a button beside the modes ends it.
  const works = new Set(), stopWork = $('[data-stop-work]');
  const work = async run => {
    const stop = new AbortController(), timer = setTimeout(() => { stopWork.hidden = false; }, 1000);
    works.add(stop);
    try { return await run(stop); } finally {
      clearTimeout(timer);
      works.delete(stop);
      if (!works.size) stopWork.hidden = true;
    }
  };
  stopWork.addEventListener('click', () => { for (const stop of works) stop.abort(); say('Stopped.'); });

  // ---- The text and its history
  const history = createTextHistory();
  const lines = createLineIndex();
  let known = ''; // the text that `lines` describes
  let saved = ''; // the text after the last step of the history
  let before = [0, 0]; // the selection before the change that is being made
  let composing = false; // an input method is putting a word together
  let applying = false; // the change comes from a command
  const selection = () => [editor.selectionStart, editor.selectionEnd];

  // Encoding, line endings and name belong to the file. Opening one replaces them, and Undo brings them back.
  const fileFormat = () => ({ name: $('[data-save-name]').value, encoding: $('[data-encoding]').value, lineEnding: $('[data-line-ending]').value });
  const showFormat = () => { $('[data-file-format]').textContent = `${$('[data-encoding]').selectedOptions[0].textContent} · ${$('[data-line-ending]').value}`; };
  const setFormat = ({ name, encoding = 'utf-8', lineEnding = 'LF' }) => {
    const select = $('[data-encoding]');
    if (RARE_ENCODINGS[encoding] && !select.querySelector(`[value="${encoding}"]`)) select.add(new Option(RARE_ENCODINGS[encoding], encoding));
    if (name !== undefined) $('[data-save-name]').value = name;
    select.value = encoding;
    if (!select.value) select.value = 'utf-8';
    $('[data-line-ending]').value = Object.hasOwn(ENDINGS, lineEnding) ? lineEnding : 'LF';
    showFormat();
  };
  $('[data-encoding]').addEventListener('change', showFormat);
  $('[data-line-ending]').addEventListener('change', showFormat);
  for (const name of ['save-name', 'encoding', 'line-ending']) $(`[data-${name}]`).addEventListener('input', offer.clear);

  // Puts what is new in the text box into the history. `own` makes it a step of its own, otherwise typing joins the
  // step before. Returns whether something was new.
  const record = ({ own = false, format } = {}) => {
    const text = editor.value;
    const edit = textEdit(saved, text, editor.selectionEnd);
    if (text !== known) lines.replace(known === saved ? edit : textEdit(known, text, editor.selectionEnd));
    known = saved = text;
    if (!edit && !format) return false;
    const step = { at: 0, removed: '', inserted: '', ...edit, before, after: selection(), format };
    if (own) history.add(step); else history.type(step);
    before = selection();
    return true;
  };
  // Changes the text box. In a long text only the browser's own typing command is quick, because everything else makes it
  // lay out the whole text again. That command in turn is slow with many line breaks.
  const put = (from, to, text) => {
    const edit = textEdit(editor.value.slice(from, to), text);
    if (!edit) return;
    [from, to, text] = [from + edit.at, from + edit.at + edit.removed.length, edit.inserted];
    if (known.length > LARGE && text.length < 2000 && text.split('\n').length < 5 && to - from < 20000 && editing()) {
      const focused = document.activeElement;
      editor.focus({ preventScroll: true });
      editor.setSelectionRange(from, to);
      applying = true;
      try { if (document.activeElement === editor && (text ? document.execCommand('insertText', false, text) : from === to || document.execCommand('delete'))) return; } finally {
        if (focused !== editor) { editor.blur(); focused?.focus({ preventScroll: true }); }
        applying = false;
      }
    }
    const { scrollTop, scrollLeft } = editor;
    editor.setRangeText(text, from, to);
    Object.assign(editor, { scrollTop, scrollLeft });
  };
  // The file that was opened last, as long as its text is as it was read, for the question about its encoding.
  let opened = null;
  const askEncoding = () => {
    if (opened && editor.value !== opened.text) opened = null;
    showEncodings($('[data-encodings]'), opened ? [opened.file] : [], ([file]) => openFile(file, true));
  };
  const afterChange = () => {
    offer.clear();
    if (opened) askEncoding();
    unmark();
    autosave.schedule();
    schedulePreview();
    updateCursor();
    updateNumbers();
  };
  // Every command goes through here: it is one step, and Undo brings back the text and the selection.
  const change = ({ from, to, insert, start, end = start }, { format } = {}) => {
    record();
    before = selection();
    insert = insert.replace(/\r\n?/g, '\n');
    put(from, to, insert);
    const old = format && fileFormat();
    if (format) setFormat(format);
    editor.setSelectionRange(start, end);
    if (record({ own: true, format: old && { before: old, after: format } })) afterChange(); else updateCursor();
  };
  const typed = event => {
    if (applying) return;
    if (composing) {
      // The input method still works on the word: it becomes one step when it is finished.
      const text = editor.value, edit = textEdit(known, text, editor.selectionEnd);
      if (edit) lines.replace(edit);
      known = text;
    } else record({ own: Boolean(event) && (!event.inputType || /^(?:insertFrom(?!Composition)|insertReplacement|deleteBy(?!Composition))/.test(event.inputType)) });
    afterChange();
  };

  const autosave = makeAutosaver('autosave-text', {
    host, say,
    capture: () => { const { name, encoding, lineEnding } = fileFormat(); return { text: editor.value, name, wrap: $('[data-wrap-toggle]').checked || unwrapped, encoding, lineEnding }; },
    title: ({ text, name }) => !/\S/.test(text) ? '' : name && name !== 'document' ? name : text.match(/\S.*/)[0],
    restore({ text, name, wrap, encoding, lineEnding }) {
      editor.value = typeof text === 'string' ? text : '';
      editor.setSelectionRange(0, 0);
      setFormat({ name: name || 'document', encoding, lineEnding });
      if (typeof wrap === 'boolean') {
        const w = $('[data-wrap-toggle]');
        w.checked = wrap;
        w.dispatchEvent(new Event('change', { bubbles: true }));
      }
      record();
      history.reset();
      afterChange();
      say('Restored your autosaved document.');
    },
  });

  // Goes through steps of the history and shows the place of the last one.
  const show = (steps, back) => {
    if (steps.length === 1) {
      const [{ at, removed, inserted }] = steps, [old, fresh] = back ? [inserted, removed] : [removed, inserted];
      put(at, at + old.length, fresh);
    } else if (steps.length) {
      put(0, known.length, steps.reduce((text, step) => applyEdit(text, step, back), known));
    }
    for (const step of steps) {
      if (step.format) {
        step.format[back ? 'after' : 'before'] = fileFormat();
        setFormat(step.format[back ? 'before' : 'after']);
      }
    }
    if (steps.length) editor.setSelectionRange(...steps.at(-1)[back ? 'before' : 'after']);
    const text = editor.value, edit = textEdit(known, text);
    if (edit) lines.replace(edit);
    known = saved = text;
    before = selection();
  };
  const undo = () => {
    record();
    const step = history.undo();
    if (!step) { say('Nothing to undo.'); return; }
    show([step], true);
    afterChange();
    reveal(...selection());
    say('Undone.');
  };
  const redo = () => {
    record();
    const step = history.redo();
    if (!step) { say(history.canBringBack ? 'Nothing to redo. Edit > Bring back undone text shows what was undone before the last change.' : 'Nothing to redo.'); return; }
    show([step], false);
    afterChange();
    reveal(...selection());
    say('Redone.');
  };
  const bringBack = () => {
    record();
    const way = history.bringBack();
    if (!way) { say('No undone text was cut off by later changes.'); return; }
    show(way.back, true);
    show(way.forth, false);
    afterChange();
    reveal(...selection());
    say('Brought back the text from before the undo. Choose this again to return.');
  };
  editor.addEventListener('beforeinput', event => {
    if (applying) return;
    // The browser's own undo, from its menu or a gesture, knows nothing about commands.
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') { event.preventDefault(); if (event.inputType === 'historyUndo') undo(); else redo(); return; }
    if (!composing) before = selection();
  });
  editor.addEventListener('compositionstart', () => { record(); before = selection(); composing = true; });
  editor.addEventListener('compositionend', () => { composing = false; typed(); });
  editor.addEventListener('input', typed);
  editor.addEventListener('blur', () => { if (applying) return; composing = false; if (record()) afterChange(); });

  // ---- Statistics, outline and number of matches
  // Short texts are counted at once. Long ones are counted in small portions when typing pauses.
  const counter = done => {
    const count = createTextCounter();
    let running = null, timer = null;
    const stop = () => { clearTimeout(timer); running?.return(); running = null; };
    const work = () => {
      const end = performance.now() + 8;
      let result;
      do result = running.next(); while (!result.done && performance.now() < end);
      if (!result.done) { timer = setTimeout(work); return; }
      running = null;
      done(result.value);
    };
    return {
      stop,
      start(text) {
        stop();
        running = count(text);
        if (text.length > LARGE) { timer = setTimeout(work, 500); return; }
        let result;
        do result = running.next(); while (!result.done);
        running = null;
        done(result.value);
      },
    };
  };
  const summary = n => `${count(n.characters, 'char')} · ${count(n.words, 'word')} · ${count(n.sentences, 'sentence')} · ${count(n.paragraphs, 'paragraph')} · ${count(n.lines, 'line')} · ${Math.max(1, readingMinutes(n.words))} min reading time`;
  const documentCounter = counter(n => {
    $('[data-stats]').textContent = summary(n);
    const panel = $('[data-stats-panel]');
    if (!n.paragraphs) { panel.textContent = 'No text yet.'; return; }
    panel.innerHTML = [
      `${count(n.characters, 'character')} · ${count(n.words, 'word')}`,
      `${count(n.unique, 'unique word')} · avg ${(n.letters / Math.max(1, n.words)).toFixed(1)} chars per word`,
      n.sentences ? `${count(n.sentences, 'sentence')} · avg ${Math.round(n.words / n.sentences)} words per sentence` : 'No sentences detected',
      `Longest line: ${count(n.longest, 'char')}`,
    ].map(line => `<div>${line}</div>`).join('');
  });
  let position = '', selected = { text: '', numbers: null };
  const showPosition = () => {
    const { text, numbers } = selected;
    $('[data-cursor-pos]').textContent = position + (numbers ? ` · ${numbers.characters} selected` : text ? ' · Text selected' : '');
    $('[data-selection-info]').textContent = numbers ? `${count(numbers.characters, 'char')} selected (${summary(numbers)})` : text ? 'Counting the selected text…' : 'Nothing selected. Transforms apply to the whole document.';
  };
  const selectionCounter = counter(numbers => { selected.numbers = numbers; showPosition(); });
  // A browser needs far longer for a word that goes on for hundreds of thousands of letters, such as the data of a picture, when lines
  // wrap: Safari about seven times. So they do not wrap while the text has such a word, unless the user wants them to.
  let unwrapped = false, insists = false;
  const wrapToggle = $('[data-wrap-toggle]');
  const longWord = () => {
    const word = nextLongWord(known, LONG_LINE);
    return word ? lines.lineAt(word[0]) + 1 : 0;
  };
  const setWrap = on => { wrapToggle.checked = on; editor.wrap = on ? 'soft' : 'off'; };
  // The font that the user has chosen, unless the lines would change it thousands of times
  let family = '';
  const setFamily = () => { const wanted = steadyFont(known) || family; if (editor.style.fontFamily !== wanted) editor.style.fontFamily = wanted; };
  function watchWords() {
    setFamily();
    const line = longWord(), held = line || cannotWrap(known);
    if (!held) { insists = false; if (unwrapped) { unwrapped = false; setWrap(true); } return; }
    if (!wrapToggle.checked || insists) return;
    unwrapped = true;
    setWrap(false);
    say(line ? `Wrap is off, because line ${line.toLocaleString('en-US')} has a word of more than ${LONG_LINE.toLocaleString('en-US')} letters.` : 'Wrap is off, because the text has a line or word that is too long for it.');
  }
  wrapToggle.addEventListener('change', () => { unwrapped = false; insists = wrapToggle.checked; setWrap(wrapToggle.checked); scheduleGutter(); });
  let numbersTimer = null;
  const updateNumbers = () => {
    clearTimeout(numbersTimer);
    documentCounter.start(known);
    watchWords();
    clearTimeout(aheadTimer);
    const rest = () => { renderOutline(); updateFindCount(); aheadTimer = setTimeout(findAhead); };
    if (known.length > LARGE) numbersTimer = setTimeout(rest, 500); else rest();
    // Laying out a very long text takes longer than the time between two keys, so that waits for the next frame.
    if (known.length > 500000) scheduleGutter(); else drawGutter();
  };

  // ---- Line numbers and places in the text
  // The text box does not tell where a line stands when lines wrap. So lines that may wrap are laid out in a hidden box of
  // the same width and font, `mirror`. `lines.rows` keeps the number of rows of each line. Only lines above the end of
  // the visible part are needed.
  const gutter = $('[data-gutter]'), mirror = $('[data-mirror]');
  const PADDING = 10;
  let layout = null; // { key, row: height of a row, fits: number of plain characters that never wrap, most: the most that fit in a row }
  const block = text => { const node = document.createElement('div'); node.textContent = text; return node; };
  const readLayout = () => {
    const style = getComputedStyle(editor), bar = editor.offsetWidth - editor.clientWidth;
    const key = [mirror.getBoundingClientRect().width, bar, style.fontSize, style.fontFamily, style.lineHeight, editor.wrap].join();
    if (layout?.key === key) return;
    lines.rows.fill(0);
    for (const node of [gutter, mirror]) Object.assign(node.style, { fontFamily: style.fontFamily, fontSize: style.fontSize, lineHeight: style.lineHeight });
    const wrapped = editor.wrap !== 'off';
    mirror.style.whiteSpace = wrapped ? 'pre-wrap' : 'pre';
    mirror.style.paddingRight = PADDING + bar + 'px';
    const tall = block('\n'.repeat(999) + '.'), wide = document.createElement('div');
    for (let code = 32; code < 127; code++) { const sample = document.createElement('span'); sample.textContent = String.fromCharCode(code).repeat(8); wide.append(sample, ' '); }
    mirror.replaceChildren(tall, wide);
    const widths = Array.from(wide.children, node => node.getBoundingClientRect().width / 8), width = tall.getBoundingClientRect().width;
    layout = { key, row: tall.offsetHeight / 1000, fits: wrapped ? Math.floor((width - 1) / Math.max(...widths)) : Infinity, most: width / Math.min(...widths) * 1.2 + 1 };
    mirror.replaceChildren();
  };
  const lineText = line => known.slice(lines.start(line), lines.end(line)), isLong = line => lines.end(line) - lines.start(line) > LONG_LINE;
  // The number of rows of the only line that is missing in `lines.rows`: those of the whole text without the others.
  const restOfRows = line => {
    const { rows, count } = lines;
    let others = 0;
    for (let i = 0; i < count; i++) if (i !== line) { if (!rows[i]) return 0; others += rows[i]; }
    return Math.max(0, Math.round((editor.scrollHeight - 2 * PADDING) / layout.row) - others);
  };
  // Lays out a text in `mirror`. A very long one stays there for a moment, because each command needs it several times.
  let laid = null, laidTimer;
  const layOut = text => {
    clearTimeout(laidTimer);
    if (laid?.text !== text || laid.key !== layout.key || laid.node.parentNode !== mirror) {
      laid = { text, key: layout.key, node: block(text) };
      mirror.replaceChildren(laid.node);
    }
    return laid.node;
  };
  const putAway = () => {
    if (laid?.text.length > LONG_LINE) laidTimer = setTimeout(() => { laid = null; mirror.replaceChildren(); }, 3000);
    else { laid = null; mirror.replaceChildren(); }
  };
  const measureRows = found => {
    found = found.filter(line => !isLong(line) || !(lines.rows[line] = restOfRows(line)));
    if (!found.length) return;
    const nodes = found.map(line => block(lineText(line)));
    mirror.replaceChildren(...nodes);
    nodes.forEach((node, i) => { lines.rows[found[i]] = Math.max(1, Math.round(node.offsetHeight / layout.row)); });
    mirror.replaceChildren();
  };
  // The number of rows if it can be told without a layout, otherwise 0.
  const plain = line => /^[ -~]*$/.test(lineText(line));
  const easyRows = line => {
    const length = lines.end(line) - lines.start(line);
    return !length || layout.fits === Infinity || (length <= layout.fits && plain(line)) ? 1 : 0;
  };
  // Finds the rows of the lines from the top up to a line or a row, whichever comes first. A line that surely goes on
  // beyond that row is not laid out, because one of 5 MB takes seconds. Neither is the last one. Their rows stay 0.
  const findRows = (lastLine, lastRow) => {
    for (;;) {
      const { rows } = lines, unknown = [];
      for (let line = 0, row = 0; line < lines.count && line <= lastLine && row <= lastRow; line++) {
        if (!rows[line] && !(rows[line] = easyRows(line))) {
          if (line === lines.count - 1 || ((lines.end(line) - lines.start(line)) / layout.most > lastRow - row + 1 && plain(line))) break;
          unknown.push(line);
        }
        row += rows[line] || 1;
      }
      if (!unknown.length) return;
      measureRows(unknown);
    }
  };
  // Undo, Find and the outline need the rows of all lines above their place. In a long text these are found in small
  // portions while nothing happens, so that nobody waits for them.
  let aheadTimer = null;
  const findAhead = (from = 0) => {
    if (!editing() || !editor.clientHeight) return;
    readLayout();
    const { rows } = lines, unknown = [], end = performance.now() + 8;
    let line = from;
    for (let size = 0; line < lines.count - 1 && size < 40000 && (line % 100 || performance.now() < end); line++) {
      if (rows[line] || (rows[line] = easyRows(line))) continue;
      if (isLong(line)) continue;
      unknown.push(line);
      size += lines.end(line) - lines.start(line);
    }
    if (unknown.length) measureRows(unknown);
    if (line < lines.count - 1) aheadTimer = setTimeout(findAhead, 0, line);
    else lines.rows.subarray(0, lines.count).forEach((found, i) => { if (!found && isLong(i)) lines.rows[i] = restOfRows(i); });
  };
  const drawGutter = () => {
    if (!editing() || !editor.clientHeight) return;
    // Every change of the page near a long text costs time, so nothing is written twice.
    const set = (target, name, value) => { if (target[name] !== value) target[name] = value; };
    set(gutter.style, 'minWidth', `max(44px, ${String(lines.count).length}ch + 14px)`);
    readLayout();
    if (gutter.hidden) return;
    const { row: height } = layout, visible = Math.ceil(editor.clientHeight / height), top = Math.floor(editor.scrollTop / height);
    const first = Math.max(0, top - visible), last = top + 2 * visible;
    findRows(Infinity, last);
    const { rows } = lines, shown = [];
    for (let line = 0, row = 0; line < lines.count && row <= last; line++) {
      const next = row + (rows[line] || Infinity);
      for (let at = Math.max(row, first); at < next && at <= last; at++) shown.push(at === row ? line + 1 : '');
      row = next;
    }
    const box = $('[data-gutter-rows]');
    set(box, 'textContent', shown.join('\n'));
    set(box.style, 'top', PADDING + first * height + 'px');
    set($('[data-gutter-height]').style, 'height', editor.scrollHeight + 'px');
    set(gutter, 'scrollTop', editor.scrollTop);
  };
  let gutterFrame = 0;
  const scheduleGutter = () => { gutterFrame ||= requestAnimationFrame(() => { gutterFrame = 0; drawGutter(); if (marked) markMatch(...marked); }); };
  const resized = new ResizeObserver(scheduleGutter);
  resized.observe(editor);
  // The height at which a line begins in the text box.
  const topOf = line => {
    readLayout();
    findRows(line - 1, Infinity);
    let row = 0;
    for (let i = 0; i < line; i++) row += lines.rows[i];
    return PADDING + row * layout.row;
  };
  // Where a character stands in the text box, in pixels from the start of the text.
  const placeOf = offset => {
    const line = lines.lineAt(offset), start = lines.start(line), text = lineText(line), top = topOf(line);
    let row = 0, left = 0;
    if (offset > start && (text.length > layout.fits || /[^ -~]/.test(text) || editor.wrap === 'off')) {
      const node = layOut(text), range = document.createRange();
      const at = Math.min(offset - start, text.length - 1);
      range.setStart(node.firstChild, at);
      range.setEnd(node.firstChild, at + 1);
      const box = node.getBoundingClientRect(), sign = range.getClientRects()[0] || range.getBoundingClientRect(), zoom = box.width / node.offsetWidth || 1;
      row = Math.max(0, Math.floor((sign.top + sign.height / 2 - box.top) / zoom / layout.row));
      left = (sign.left - box.left) / zoom;
      putAway();
    }
    return { top: top + row * layout.row, left };
  };
  // The browser shows the selection of a text box only while it has the focus. So a match that is found from elsewhere gets
  // a marker behind the text. `marked` is its place.
  let marked = null;
  const marks = $('[data-match-mark]');
  const moveMarks = () => { marks.style.transform = `translate(${-editor.scrollLeft}px, ${-editor.scrollTop}px)`; };
  const unmark = () => { marked = null; if (marks.firstChild) marks.replaceChildren(); };
  const markMatch = (start, end) => {
    unmark();
    if (start === end || !editing() || !editor.clientHeight) return;
    marked = [start, end];
    const line = lines.lineAt(start), from = lines.start(line), above = topOf(line), node = layOut(lineText(line)), range = document.createRange();
    range.setStart(node.firstChild, start - from);
    range.setEnd(node.firstChild, Math.min(end - from, node.firstChild.length));
    const box = node.getBoundingClientRect(), zoom = box.width / node.offsetWidth || 1;
    marks.replaceChildren(...Array.from(range.getClientRects(), ({ top, left, width, height }) => {
      const part = document.createElement('i');
      for (const [name, size] of Object.entries({ top: above + (top - box.top) / zoom, left: PADDING + (left - box.left) / zoom, width: width / zoom, height: height / zoom })) part.style[name] = size + 'px';
      return part;
    }));
    putAway();
    moveMarks();
  };
  // Scrolls the text box, and the page around it, so that a place in the text can be seen. `toTop` moves it up also when
  // it can be seen already.
  const reveal = (start, end = start, toTop = false) => {
    if (!editing()) return;
    const { top, left } = placeOf(start), { row } = layout;
    if (toTop) editor.scrollTop = top - 50;
    else if (top < editor.scrollTop || top + 2 * row > editor.scrollTop + editor.clientHeight) editor.scrollTop = top - editor.clientHeight / 3;
    if (editor.wrap === 'off' && start !== end) {
      const right = placeOf(end).left;
      if (left < editor.scrollLeft || right + 2 * PADDING > editor.scrollLeft + editor.clientWidth) editor.scrollLeft = left - editor.clientWidth / 3;
    }
    drawGutter();
    if (marked) moveMarks(); // the scroll event comes later
    // Where the text box is taller than the window or out of sight, the page has to move as well.
    const box = editor.getBoundingClientRect(), zoom = box.height / editor.offsetHeight;
    const y = box.top + (top - editor.scrollTop) * zoom;
    // The Find bar stays in view above the text. An open keyboard of a phone makes only the visual viewport smaller.
    const bar = Math.max(parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0, findAbove() ? parseFloat(getComputedStyle(findBox).top) * zoom + findBox.getBoundingClientRect().height : 0);
    const below = visualViewport ? Math.min(innerHeight, visualViewport.offsetTop + visualViewport.height) : innerHeight;
    if (y < bar || y + 2 * row * zoom > below) scrollBy(0, y - bar - Math.min(40, Math.max(0, below - bar - 3 * row * zoom)));
  };
  const updateCursor = () => {
    const [start, end] = selection();
    const line = lines.lineAt(start);
    position = `Ln ${line + 1}, Col ${start - lines.start(line) + 1}`;
    const text = known.slice(start, end);
    if (text !== selected.text) {
      selected = { text, numbers: null };
      if (text) selectionCounter.start(text); else selectionCounter.stop();
    }
    showPosition();
    if (typewriter && editing()) editor.scrollTop = Math.max(0, placeOf(start).top - PADDING - editor.clientHeight * 0.38);
  };
  let outlineRun = 0, outlineStop = null;
  const renderOutline = async () => {
    outlineStop?.abort();
    outlineStop = new AbortController();
    const run = ++outlineRun, text = known, [, body] = await splitFrontmatter(text, outlineStop).catch(() => [null, text]);
    if (run !== outlineRun || text !== known) return;
    const box = $('[data-outline]');
    const html = outline(text, { from: text.length - body.length }).map(h => `<button type="button" class="outline-item" data-outline-line="${lines.lineAt(h.index)}" style="padding-left:${8 + (h.level - 1) * 12}px">H${h.level} · ${esc(h.text)}</button>`).join('')
      || '<p class="muted">No headings. Markdown headings (#) appear here.</p>';
    if (box.dataset.shown === html) return;
    box.dataset.shown = html;
    box.innerHTML = html;
  };
  $('[data-outline]').addEventListener('click', event => {
    const item = event.target.closest('[data-outline-line]');
    if (item) gotoLine(Number(item.dataset.outlineLine));
  });
  const gotoLine = line => {
    if (line >= lines.count) return;
    if (!editing()) setMode('edit');
    editor.setSelectionRange(lines.start(line), lines.end(line));
    editor.focus({ preventScroll: true });
    reveal(lines.start(line), lines.end(line), true);
    updateCursor();
  };
  const schedulePreview = () => {
    if (currentMode !== 'split' && currentMode !== 'preview') return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderMarkdown, previewDelay);
  };
  const syncScrollTo = source => {
    if (currentMode !== 'split' || syncingScroll) return;
    const preview = $('[data-preview-view]');
    const src = source === 'editor' ? editor : preview;
    const dst = source === 'editor' ? preview : editor;
    const maxSrc = src.scrollHeight - src.clientHeight;
    const maxDst = dst.scrollHeight - dst.clientHeight;
    if (maxSrc <= 0 || maxDst <= 0) return;
    syncingScroll = true;
    dst.scrollTop = maxDst * (src.scrollTop / maxSrc);
    requestAnimationFrame(() => { syncingScroll = false; });
  };
  let scrolledTo = 0;
  editor.addEventListener('scroll', () => { if (editing()) scrolledTo = editor.scrollTop; drawGutter(); if (marked) moveMarks(); syncScrollTo('editor'); });
  $('[data-preview-view]').addEventListener('scroll', () => syncScrollTo('preview'));
  editor.addEventListener('focus', unmark);
  editor.addEventListener('keyup', updateCursor);
  editor.addEventListener('click', updateCursor);
  editor.addEventListener('select', updateCursor);
  // Escape and then Tab leaves the editor, for people who use the keyboard only.
  let tabLeaves = false;
  for (const name of ['blur', 'pointerdown']) editor.addEventListener(name, () => { tabLeaves = false; });
  editor.addEventListener('keydown', event => {
    // The input method uses this key, for example Enter to accept a word.
    if (event.isComposing || event.keyCode === 229) return;
    const mod = event.ctrlKey || event.metaKey || event.altKey;
    if (event.key === 'Tab' && !mod) {
      if (tabLeaves) return;
      event.preventDefault();
      change((event.shiftKey ? outdentLines : indentLines)(editor.value, ...selection(), tabSize));
      reveal(editor.selectionStart);
      return;
    }
    if (event.key === 'Escape') { tabLeaves = true; say('Press Tab to leave the editor.'); return; }
    if (event.key !== 'Shift') tabLeaves = false;
    if (event.key === 'Enter' && !mod && editor.selectionStart === editor.selectionEnd) {
      const next = continueList(editor.value, editor.selectionStart);
      if (!next) return;
      event.preventDefault();
      change(next);
      reveal(editor.selectionStart);
    }
  });
  const setMode = mode => {
    currentMode = mode;
    unmark();
    $('[data-mode-edit]').setAttribute('aria-pressed', String(mode === 'edit'));
    $('[data-mode-split]').setAttribute('aria-pressed', String(mode === 'split'));
    $('[data-mode-preview]').setAttribute('aria-pressed', String(mode === 'preview'));
    $('[data-mode-diff]').setAttribute('aria-pressed', String(mode === 'diff'));
    $('[data-edit-view]').hidden = mode === 'preview' || mode === 'diff';
    $('[data-preview-view]').hidden = mode !== 'preview' && mode !== 'split';
    $('[data-diff-view]').hidden = mode !== 'diff';
    $('.text-center-col')?.classList.toggle('is-split', mode === 'split');
    const label = $('[data-mode-label]');
    if (label) label.textContent = mode === 'split' ? 'Markdown · Split' : mode === 'preview' ? 'Markdown · Preview' : mode === 'diff' ? 'Diff' : 'Markdown';
    if (editing()) { editor.scrollTop = scrolledTo; scheduleGutter(); }
    if (mode === 'preview' || mode === 'split') renderMarkdown(); else previewStop?.abort();
  };
  $('[data-mode-edit]').addEventListener('click', () => setMode('edit'));
  $('[data-mode-split]').addEventListener('click', () => setMode('split'));
  $('[data-mode-preview]').addEventListener('click', () => setMode('preview'));
  $('[data-mode-diff]').addEventListener('click', () => setMode('diff'));
  const renderMarkdown = async () => {
    clearTimeout(previewTimer);
    previewStop?.abort();
    const began = performance.now(), box = $('[data-preview-view]'), text = editor.value;
    let stop;
    try {
      const [html, note] = await work(made => { stop = previewStop = made; return Promise.all([showMarkdown(text, stop), frontmatterNote(text, stop)]); });
      if (stop !== previewStop) return;
      box.innerHTML = (note && `<p class="result-note">${esc(note)}</p>`) + (html || '<p class="muted">Nothing to preview.</p>');
      cutLongTexts(box);
      easeLongWords(box);
    } catch (error) {
      if (stop !== previewStop || currentMode === 'edit' || currentMode === 'diff') return;
      // The text as it is, below the reason
      const reason = document.createElement('p'), plain = document.createElement('div'), problem = loadProblem(error);
      reason.className = 'result-note';
      reason.textContent = stop.signal.aborted ? 'The preview was stopped.' : problem || error.message;
      plain.textContent = text;
      box.replaceChildren(reason, plain);
      cutLongTexts(box);
      easeLongWords(box);
      if (problem) say(problem);
    }
    // The preview of a long text waits for a longer pause.
    previewDelay = Math.min(5000, Math.max(250, 2 * (performance.now() - began)));
  };
  // Code, tables and the like keep their text, so sometimes there is nothing to mark.
  const format = marked => { if (marked) change(marked); else say('Not changed: only code, a table, a rule or settings are selected, and marks would break them.'); };
  const formatInline = kind => {
    const [start, end] = selection(), sign = { bold: '**', italic: '*', strike: '~~', code: '`' }[kind];
    if (sign) {
      format(markText(editor.value, start, end, sign, { bold: 'bold text', italic: 'italic text', strike: 'struck text', code: 'code' }[kind]));
    } else if (kind === 'link') {
      const text = editor.value.slice(start, end) || 'link text';
      change({ from: start, to: end, insert: `[${text}](url)`, start: start + text.length + 3, end: start + text.length + 6 });
    } else {
      // Tables and rules go behind selected text, not in its place.
      const insert = kind === 'table' ? '\n\n| Column A | Column B |\n| --- | --- |\n| Cell | Cell |\n' : '\n\n---\n\n';
      change({ from: end, to: end, insert, start: end + insert.length });
    }
    editor.focus({ preventScroll: true });
    reveal(...selection());
  };
  const formatLines = kind => {
    format(markLines(editor.value, ...selection(), kind));
    editor.focus({ preventScroll: true });
    reveal(...selection());
  };
  host.querySelectorAll('[data-format]').forEach(btn => btn.addEventListener('click', () => formatInline(btn.dataset.format)));
  host.querySelectorAll('[data-format-line]').forEach(btn => btn.addEventListener('click', () => formatLines(btn.dataset.formatLine)));
  const diffLines = (a, b) => {
    const A = a.split('\n'), B = b.split('\n');
    const m = A.length, n = B.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
    const out = [];
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (A[i] === B[j]) { out.push({ kind: 'same', text: A[i] }); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ kind: 'del', text: A[i++] });
      else out.push({ kind: 'add', text: B[j++] });
    }
    while (i < m) out.push({ kind: 'del', text: A[i++] });
    while (j < n) out.push({ kind: 'add', text: B[j++] });
    return out;
  };
  $('[data-run-diff]').addEventListener('click', () => {
    const otherLines = $('[data-diff-other]').value.split('\n').length;
    const editorLines = editor.value.split('\n').length;
    const outBox = $('[data-diff-out]');
    if (otherLines > 1500 || editorLines > 1500) {
      outBox.textContent = 'Diff is limited to 1500 lines per side.';
      say('Diff too large. Split the texts first.');
      return;
    }
    if ($('[data-diff-other]').value === editor.value) {
      outBox.textContent = 'Identical.';
      say('Both texts are identical.');
      return;
    }
    const out = diffLines($('[data-diff-other]').value, editor.value);
    const added = out.filter(l => l.kind === 'add').length;
    const removed = out.filter(l => l.kind === 'del').length;
    outBox.innerHTML = out.map(l => {
      const sign = l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' ';
      return `<span class="diff-line diff-${l.kind}">${sign} ${esc(l.text)}</span>`;
    }).join('');
    showDirection(outBox, out.map(l => l.text).join('\n'));
    say(`Diff: ${added} added, ${removed} removed (- is the other version, + is the editor).`);
  });
  const matches = () => findMatches(editor.value, $('[data-find]').value, { caseSensitive: $('[data-find-case]').checked, word: $('[data-find-word]').checked });
  const notFound = () => { say($('[data-find]').value ? 'Not found: ' + $('[data-find]').value : 'Type the text to find first.'); };
  const updateFindCount = () => { $('[data-find-count]').textContent = $('[data-find]').value ? count(matches().length, 'match', 'matches') : ''; };
  let findTimer = null;
  const findChanged = () => {
    clearTimeout(findTimer);
    unmark();
    if (known.length > LARGE) findTimer = setTimeout(updateFindCount, 200); else updateFindCount();
  };
  $('[data-find]').addEventListener('input', findChanged);
  $('[data-find-case]').addEventListener('change', findChanged);
  $('[data-find-word]').addEventListener('change', findChanged);
  // The search goes on behind the selected match, or at the cursor, and starts again at the top.
  const nextMatch = found => {
    const [start, end] = selection(), selected = start < end && found.some(match => match.start === start && match.end === end);
    const next = found.findIndex(match => match.start >= (selected ? end : start));
    return Math.max(0, next);
  };
  // Enter in the Find bar leaves the focus there, so that it can be pressed again. So do the buttons where a touch counts
  // as pressing, because the focus in the text would open the keyboard over the match.
  const showFound = (start, end, stay) => {
    if (stay || matchMedia('(pointer: coarse)').matches) { if (document.activeElement !== editor) markMatch(start, end); } else editor.focus({ preventScroll: true });
    reveal(start, end);
  };
  const findNext = stay => {
    const found = matches();
    if (!found.length) { notFound(); return; }
    const next = nextMatch(found), { start, end } = found[next];
    if (!editing()) setMode('edit');
    editor.setSelectionRange(start, end);
    showFound(start, end, stay);
    updateCursor();
    say(`Match ${next + 1} of ${found.length}.`);
  };
  const replaceOne = stay => {
    const found = matches();
    if (!found.length) { notFound(); return; }
    const [from, to] = selection(), match = found.find(({ start, end }) => start === from && end === to) || found[nextMatch(found)];
    const insert = $('[data-replace]').value;
    change({ from: match.start, to: match.end, insert, start: match.start + insert.length });
    showFound(match.start, match.start + insert.length, stay);
    const left = count(matches().length, 'match', 'matches') + ' left';
    $('[data-find-count]').textContent = left;
    say(`Replaced 1 occurrence, ${left}.`);
  };
  $('[data-find-next]').addEventListener('click', () => findNext());
  $('[data-replace-one]').addEventListener('click', () => replaceOne());
  onEnter($('[data-find]'), () => findNext(true));
  onEnter($('[data-replace]'), () => replaceOne(true));
  $('[data-replace-all]').addEventListener('click', () => {
    const text = editor.value, found = matches(), fresh = $('[data-replace]').value;
    if (!found.length) { notFound(); return; }
    let last = 0, result = '', caret = editor.selectionStart;
    for (const { start, end } of found) {
      result += text.slice(last, start) + fresh;
      last = end;
      if (end <= editor.selectionStart) caret += fresh.length - (end - start);
    }
    result += text.slice(last);
    caret = Math.min(caret, result.length);
    change({ from: 0, to: text.length, insert: result, start: caret });
    say(`Replaced ${count(found.length, 'occurrence')}.`);
  });
  // Works on lines and keeps the line break at the end of the text at the end.
  const byLine = work => text => {
    const list = text.split('\n'), ended = list.length > 1 && list.at(-1) === '';
    if (ended) list.pop();
    return work(list).join('\n') + (ended ? '\n' : '');
  };
  const collator = new Intl.Collator();
  const transforms = {
    'Uppercase': t => t.toUpperCase(),
    'Lowercase': t => t.toLowerCase(),
    'Title Case': titleCase,
    'Sentence case': sentenceCase,
    'Slugify': t => slug(t),
    'Sort lines A-Z': byLine(list => list.sort(collator.compare)),
    'Sort lines Z-A': byLine(list => list.sort((a, b) => collator.compare(b, a))),
    'Dedupe lines': byLine(list => [...new Set(list)]),
    'Trim lines': t => t.split('\n').map(l => l.trim()).join('\n'),
    'Reverse lines': byLine(list => list.reverse()),
    'Join lines': byLine(list => [list.join(' ')]),
    'Lines to list': t => t.split('\n').filter(l => l.trim()).map(l => '- ' + l.trim()).join('\n'),
    'Remove extra spaces': t => t.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n'),
    'Number lines': byLine(list => list.map((l, i) => `${i + 1}. ${l}`)),
  };
  const applyTransform = name => {
    const fn = transforms[name];
    if (!fn) return;
    const [start, end] = selection(), hadSel = start !== end;
    const from = hadSel ? start : 0, to = hadSel ? end : editor.value.length;
    const source = editor.value.slice(from, to), insert = fn(source);
    if (!insert && source.trim()) { say('Not applied: ' + name + ' would leave nothing of this text.'); return; }
    // The changed text stays selected, so that the next transform works on it as well.
    change({ from, to, insert, start: hadSel ? from : Math.min(start, insert.length), end: hadSel ? from + insert.length : Math.min(start, insert.length) });
    say('Applied: ' + name + (hadSel ? ' (selection)' : ' (whole document)') + '.');
  };
  const transformBox = $('[data-transforms]');
  transformBox.innerHTML = Object.keys(transforms).map(name => `<button type="button" class="button secondary-button" data-transform="${name}">${name}</button>`).join('');
  $('[data-quick-transforms]').innerHTML = ['Uppercase', 'Lowercase', 'Title Case', 'Sentence case'].map(name => `<button type="button" class="button secondary-button" data-transform="${name}">${name}</button>`).join('');
  host.querySelectorAll('[data-transform]').forEach(btn => btn.addEventListener('click', () => applyTransform(btn.dataset.transform)));
  // The panel around this part, unfolded if it was closed.
  const openPanel = part => {
    const panel = part.closest('.editor-group');
    if (panel.classList.contains('is-collapsed')) panel.querySelector('[data-dock-toggle]').click();
    return panel;
  };
  const extractors = {
    urls: t => findLinks(t).map(found => found.text),
    emails: t => findEmails(t).map(found => found.address),
    numbers: t => findNumbers(t).map(found => found.text),
    colors: t => {
      // Each color once, as it is written first: #fff and #FFF are the same one.
      const found = new Map();
      for (const { text } of findHexColors(t)) if (!found.has(text.toLowerCase())) found.set(text.toLowerCase(), text);
      return [...found.values()];
    },
    freq: t => {
      const counts = new Map();
      for (const w of words(t.toLowerCase())) if (/\p{L}/u.test(w) && characters(w).length > 1) counts.set(w, (counts.get(w) || 0) + 1);
      return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([w, n]) => `${n}× ${w}`);
    },
  };
  const runExtract = kind => {
    const found = [...new Set(extractors[kind](editor.value))];
    const outBox = $('[data-extract-out]'), text = found.join('\n') || 'Nothing found.';
    outBox.textContent = text;
    showDirection(outBox, text);
    say(count(found.length, 'result') + '.');
    // The list stands far below the text and the menus, also in a wide window.
    const panel = openPanel(outBox), { top } = panel.getBoundingClientRect();
    if (top < 0 || top > innerHeight - 160) panel.scrollIntoView({ block: 'nearest' });
  };
  host.querySelectorAll('[data-extract]').forEach(btn => btn.addEventListener('click', () => runExtract(btn.dataset.extract)));
  const doSave = async kind => {
    const base = fileName($('[data-save-name]').value.trim().replace(new RegExp(`\\.${kind}$`, 'i'), ''), { fallback: 'document' }), name = `${base}.${kind}`;
    const since = offer.changes;
    let blob, note = '';
    if (kind !== 'html') {
      const { encoding, lineEnding } = fileFormat(), [charset, mark] = encoding.split('+'), type = kind === 'txt' ? 'text/plain' : 'text/markdown';
      const text = editor.value.replaceAll('\n', ENDINGS[lineEnding]);
      let { bytes, missing } = encodeText(text, { encoding: charset, bom: Boolean(mark) });
      if (missing.length) {
        ({ bytes } = encodeText(text));
        note = ` It is stored as UTF-8, because ${$('[data-encoding]').selectedOptions[0].textContent} has no “${missing.slice(0, 3).join('”, “')}”.`;
      } else if (encoding !== 'utf-8' || lineEnding !== 'LF') note = ` Encoding: ${$('[data-file-format]').textContent}.`;
      blob = new Blob([bytes], { type });
    } else {
      let html = `<pre>${esc(editor.value)}</pre>`, stop;
      try {
        const text = editor.value;
        [html, note] = await work(made => { stop = made; return Promise.all([exportMarkdown(text, stop), frontmatterNote(text, stop).then(note => note && ' ' + note)]); });
      } catch (error) {
        if (stop.signal.aborted) { say(`${name} was not saved.`); return; }
        const problem = loadProblem(error);
        if (problem) { say(`${name} was not saved. ${problem}`); return; }
        // Otherwise the plain text
      }
      blob = new Blob([`<!doctype html><html><head><meta charset="utf-8"><title>${esc(base)}</title></head><body>${html}</body></html>`], { type: 'text/html' });
    }
    offer.show(blob, name, { save: true, since });
    say('Saved ' + name + '.' + note);
  };
  host.querySelectorAll('[data-save]').forEach(saveBtn => saveBtn.addEventListener('click', () => doSave(saveBtn.dataset.save)));
  $('[data-copy-all]').addEventListener('click', () => copyAndSay(editor.value, say, 'Copied all text.'));
  // .mod, .ts and .mts are texts of a program or the films and sounds of other devices, so the content decides.
  const openText = fileOpener(async file => {
    if (file.size && /^(?:audio|video)\//.test(typeOf(file, await readTypes(file)))) throw new Error(`${file.name} holds a film or sound and no text.`);
    return readFileText(file);
  }, say);
  // `again` is set when the user has chosen another encoding for the file that is open.
  async function openFile(file, again) {
    const found = await openText(file);
    if (!found) return;
    const { ending, mixed } = lineEndings(found.text);
    record();
    if (!again) autosave.startNew();
    change({ from: 0, to: editor.value.length, insert: found.text, start: 0 }, { format: { name: splitName(file.name).stem, encoding: found.encoding + (found.bom ? '+bom' : ''), lineEnding: ending } });
    Object.assign(editor, { scrollTop: 0, scrollLeft: 0 });
    const plain = found.encoding === 'utf-8' && !found.bom && ending === 'LF';
    opened = { file, text: editor.value };
    askEncoding();
    const isOther = found.chosen && $('[data-encoding]').value !== found.encoding;
    say([again ? `Read ${file.name} again.` : `Loaded ${file.name}.`, isOther ? 'It is saved as UTF-8 unless you choose another encoding.' : plain ? '' : `Encoding: ${$('[data-file-format]').textContent}.`, encodingNote(found), mixed ? `Its line endings are mixed. Saving writes ${ending} everywhere.` : ''].filter(Boolean).join(' '));
  }
  onFiles($('[data-open]'), ([file]) => openFile(file), { keep: true });
  $('[data-template]').addEventListener('change', event => {
    const kind = event.target.value;
    event.target.value = '';
    if (!kind) return;
    const [start] = selection();
    change({ from: start, to: start, insert: TEMPLATES[kind], start: start + TEMPLATES[kind].length });
    editor.focus({ preventScroll: true });
    reveal(editor.selectionStart);
  });
  const setTextTool = next => {
    host.querySelectorAll('[data-text-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.textTool === next)));
    host.querySelectorAll('[data-opt-text]').forEach(el => { el.hidden = el.dataset.optText !== next; });
    if (next !== 'find') { unmark(); return; }
    if (narrow.matches) { if (!editing()) setMode('edit'); } else openPanel(findBox); // above the text it has no panel
    $('[data-find]').focus();
    findBox.scrollIntoView({ block: 'nearest' }); // the buttons as well
  };
  // The same for the user, who then sees the settings of the tool. Write has none, and Find comes into view by itself.
  const openTextTool = next => {
    setTextTool(next);
    if (next === 'select' || next === 'find') return;
    const options = $(`[data-opt-text=${next}]`), panel = openPanel(options);
    const { top, bottom } = panel.getBoundingClientRect(), covered = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    if (top >= covered - 1 && bottom <= innerHeight) return;
    panel.scrollIntoView({ block: narrow.matches ? 'start' : 'nearest' });
    // The next Tab goes to the first of them.
    options.tabIndex = -1;
    options.setAttribute('role', 'group');
    options.setAttribute('aria-label', $(`[data-text-tool=${next}]`).textContent);
    options.focus({ preventScroll: true });
  };
  // Where the panels stand below the text, Find stands above it and stays in view while the page moves to a match.
  const placeFind = () => {
    const focused = document.activeElement;
    findBox.classList.toggle('find-above', narrow.matches);
    if (narrow.matches) $('.editor-with-gutter').before(findBox); else $('[data-opt-text=select]').before(findBox);
    if (findBox.contains(focused)) focused.focus({ preventScroll: true });
  };
  narrow.addEventListener('change', placeFind);
  placeFind();
  $('[data-find-close]').addEventListener('click', () => { setTextTool('select'); $('[data-text-tool=select]').focus({ preventScroll: true }); });
  host.querySelectorAll('[data-text-tool]').forEach(btn => btn.addEventListener('click', () => openTextTool(btn.dataset.textTool)));
  const applyFontSize = v => {
    fontSize = Math.min(22, Math.max(11, v));
    editor.style.fontSize = fontSize + 'px';
    $('[data-font-size-value]').textContent = fontSize + 'px';
    scheduleGutter();
  };
  $('[data-font-dec]').addEventListener('click', () => applyFontSize(fontSize - 1));
  $('[data-font-inc]').addEventListener('click', () => applyFontSize(fontSize + 1));
  $('[data-font-family]').addEventListener('change', e => {
    const families = {
      mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      sans: 'system-ui, -apple-system, sans-serif',
      serif: 'Georgia, "Times New Roman", serif',
    };
    family = families[e.target.value] || families.mono;
    setFamily();
    scheduleGutter();
  });
  $('[data-tab-size]').addEventListener('change', e => { tabSize = Number(e.target.value); });
  $('[data-line-numbers]').addEventListener('change', e => { gutter.hidden = !e.target.checked; scheduleGutter(); });
  $('[data-spellcheck]').addEventListener('change', e => { editor.spellcheck = e.target.checked; });
  $('[data-typewriter]').addEventListener('change', e => { typewriter = e.target.checked; if (typewriter) updateCursor(); });
  const PRESETS = [['Blank page', 'blank', 'Start from an empty page'], ['Meeting notes', 'notes', 'Agenda, decisions, actions'], ['Letter', 'letter', 'Greeting and sign-off'], ['README', 'readme', 'Project skeleton'], ['Changelog', 'changelog', 'Added, changed, fixed'], ['Task list', 'todo', 'Checklist starter']];
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const tmpl = $('[data-create-template]').value;
    showPresets(grid, PRESETS.map(([name, key, detail]) => `<button type="button" class="create-preset ${tmpl === key ? 'is-active' : ''}" data-template-preset="${key}"><span class="preset-glyph">${key === 'blank' ? '▭' : key === 'notes' ? '☰' : key === 'letter' ? '✉' : key === 'readme' ? '≣' : key === 'changelog' ? '↻' : '☑'}</span><strong>${name}</strong><small>${detail}</small></button>`).join(''));
    grid.querySelectorAll('[data-template-preset]').forEach(btn => btn.addEventListener('click', () => {
      $('[data-create-template]').value = btn.dataset.templatePreset;
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    const tmpl = $('[data-create-template]').value;
    $('[data-create-summary]').textContent = tmpl === 'blank' ? 'Empty document' : `${tmpl} template · ${TEMPLATES[tmpl].split('\n').length} lines`;
  };
  const createDialog = makeDialog(dialog, { closer: '[data-create-close]', first: '[data-create-name]', submit: '[data-create-go]' });
  const openCreateDialog = () => { renderPresets(); updateCreateSummary(); createDialog.open(); };
  const closeCreateDialog = createDialog.close;
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-selected', String(b === btn)));
    if (btn.dataset.createTab === 'blank') {
      $('[data-create-template]').value = 'blank';
      $('[data-create-presets]').style.display = 'none';
    } else $('[data-create-presets]').style.display = '';
    renderPresets(); updateCreateSummary();
  }));
  $('[data-create-template]').addEventListener('change', () => { renderPresets(); updateCreateSummary(); });
  $('[data-create-go]').addEventListener('click', () => {
    const name = $('[data-create-name]').value.trim() || 'Untitled';
    const tmpl = $('[data-create-template]').value;
    record();
    autosave.startNew();
    change({ from: 0, to: editor.value.length, insert: TEMPLATES[tmpl] || '', start: 0 }, { format: { name } });
    setMode('edit');
    editor.focus();
    editor.scrollTop = 0;
    closeCreateDialog();
    say(`Created "${name}" from the ${tmpl} template.`);
  });
  const inEditor = target => target === editor;
  const writing = () => !$('[data-edit-view]').hidden; // not in preview or diff
  const shortcuts = bindShortcuts(host, [
    { keys: 'Ctrl+B', label: 'Bold', typing: inEditor, when: writing, run: () => formatInline('bold') },
    { keys: 'Ctrl+I', label: 'Italic', typing: inEditor, when: writing, run: () => formatInline('italic') },
    { keys: 'Ctrl+K', label: 'Link', typing: inEditor, when: () => document.activeElement === editor, run: () => formatInline('link') },
    { keys: 'Ctrl+F', label: 'Find', typing: target => !target.matches('[data-find]'), run: () => { setTextTool('find'); $('[data-find]')?.select(); } },
    ...undoKeys(undo, redo).map(row => ({ ...row, typing: inEditor })),
    { keys: 'Tab', label: 'Indent' }, // these keys belong to the editor
    { keys: 'Shift+Tab', label: 'Outdent' },
    { keys: 'Escape, Tab', label: 'Leave the editor' },
    { keys: 'Enter', label: 'Continue a list' },
  ]);
  const dockModal = document.createElement('div');
  dockModal.className = 'create-dialog dock-dialog';
  dockModal.hidden = true;
  dockModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Document and save"><div class="create-head"><strong>Document &amp; save</strong><button type="button" class="icon-button" data-dock-close aria-label="Close">✕</button></div><div data-dock-modal-body></div></div>`;
  $('.text-editor').append(dockModal);
  dockModal.querySelector('[data-dock-modal-body]').append($('[data-save-name]')?.closest('.editor-group'));
  const openDockModal = makeDialog(dockModal, { closer: '[data-dock-close]' }).open;
  const runMenuAction = act => {
    if (act === 'doc-panel') openDockModal();
    else if (act === 'create') openCreateDialog();
    else if (act === 'open') $('[data-open]')?.click();
    else if (act.startsWith('save:')) doSave(act.slice(5));
    else if (act === 'copy') $('[data-copy-all]')?.click();
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'bring-back') bringBack();
    else if (act === 'find-next') { setTextTool('find'); if ($('[data-find]').value) findNext(); else notFound(); }
    else if (act.startsWith('tf:')) applyTransform(act.slice(3));
    else if (act.startsWith('ex:')) { setTextTool('analyze'); runExtract(act.slice(3)); }
    else if (act.startsWith('mode:')) setMode(act.slice(5));
    else if (act === 'wrap') { const w = $('[data-wrap-toggle]'); w.checked = !w.checked; w.dispatchEvent(new Event('change', { bubbles: true })); }
    else if (act === 'font:+') applyFontSize(fontSize + 1);
    else if (act === 'font:-') applyFontSize(fontSize - 1);
    else if (act === 'shortcuts') say(shortcuts.text() + ' Cursor position shows in the status bar.');
    else if (act === 'about') say('Text Studio: writing, find and replace, transforms, extraction, diff, and Markdown preview, entirely in your browser. Files never leave this device.');
  };
  bindMenus($('[data-menubar]'), runMenuAction);
  setTextTool('select');
  updateCursor();
  updateNumbers();
  autosave.restore();
  return () => {
    record();
    for (const stop of works) stop.abort();
    outlineStop?.abort();
    narrow.removeEventListener('change', placeFind);
    autosave.close(); shortcuts.dispose(); links.clear(); openText.close(); resized.disconnect();
    documentCounter.stop(); selectionCounter.stop();
    [previewTimer, numbersTimer, findTimer, aheadTimer].forEach(clearTimeout);
  };
}
