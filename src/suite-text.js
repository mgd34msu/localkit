import { icon } from './icons.js';
import { makeAutosaver } from './autosave.js';
// Text Studio: a writing workbench in the house editor chrome. Line-numbered
// editor with live statistics and a heading outline, Markdown preview, line
// diff, find and replace with case and whole-word options, case and line
// transforms on the selection or document, extractors for URLs, emails,
// numbers, and colors, word frequency, templates, undo history, and
// open/save in txt, md, and html.
const dl = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; return a; };
const MENUS = [
  ['File', [['New document…', 'create'], ['Open text file…', 'open'], ['Document & save…', 'doc-panel'], ['Save .txt', 'save:txt'], ['Save .md', 'save:md'], ['Save .html', 'save:html'], ['Copy all', 'copy']]],
  ['Edit', [['Undo', 'undo'], ['Redo', 'redo'], ['Find next', 'find-next']]],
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

export function mountTextStudio(host) {
  host.innerHTML = `<div class="widget-panel text-studio text-editor">
    <div class="editor-menubar" data-menubar>
      ${MENUS.map(([name, items]) => `<div class="menu"><button type="button" data-menu="${name}" aria-haspopup="true">${name}</button><div class="menu-list" hidden>${items.map(([label, act]) => `<button type="button" data-menu-action="${act}">${label}</button>`).join('')}</div></div>`).join('')}
      <span class="spacer"></span>
      <span data-save-result></span>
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
            <pre class="gutter" data-gutter aria-hidden="true">1</pre>
            <textarea data-editor spellcheck="false" rows="18" placeholder="Start writing…"></textarea>
          </div>
          <div class="text-statusbar">
            <span data-cursor-pos>Ln 1, Col 1</span>
            <span data-stats></span>
            <span class="spacer"></span>
            <span data-mode-label>Markdown</span>
            <span>UTF-8</span>
          </div>
        </div>
        <div data-preview-view class="markdown-body" hidden></div>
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
          <label>Open text file <input type="file" accept=".txt,.md,.markdown,.json,.csv,.log,.html" data-open></label>
          <label>Insert template <select data-template>
            <option value="">Insert template…</option>
            <option value="notes">Meeting notes</option>
            <option value="letter">Letter</option>
            <option value="readme">README skeleton</option>
            <option value="changelog">Changelog</option>
            <option value="todo">Task list</option>
          </select></label>
          <label>File name <input type="text" data-save-name value="document"></label>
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
            <button type="button" role="tab" data-create-tab="templates" aria-pressed="true">Templates</button>
            <button type="button" role="tab" data-create-tab="blank" aria-pressed="false">Blank</button>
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
  const say = text => { status.textContent = text; };
  let past = [], future = [];
  let lastValue = '';
  let focusValue = '';
  let currentMode = 'edit';
  let fontSize = 13;
  let tabSize = 4;
  let typewriter = false;
  let previewTimer = null;
  let syncingScroll = false;
  const syncHistBtns = () => {};
  const flushTyping = () => {
    if (editor.value !== lastValue) {
      past.push(focusValue);
      if (past.length > 25) past.shift();
      future = [];
      lastValue = editor.value;
      syncHistBtns();
    }
  };
  const recordBefore = () => {
    flushTyping();
    past.push(editor.value);
    if (past.length > 25) past.shift();
    future = [];
    lastValue = editor.value;
    syncHistBtns();
  };
  const afterEdit = () => { lastValue = editor.value; focusValue = editor.value; syncStats(); updateFindCount(); autosave.schedule(); };
  const autosave = makeAutosaver('autosave-text', () => ({
    text: editor.value,
    name: $('[data-save-name]')?.value || '',
    wrap: $('[data-wrap-toggle]')?.checked !== false,
  }));

  const undo = () => {
    flushTyping();
    if (!past.length) { say('Nothing to undo.'); return; }
    future.push(editor.value);
    editor.value = past.pop();
    lastValue = editor.value;
    focusValue = editor.value;
    syncStats();
    syncHistBtns();
    autosave.schedule();
    say('Undone.');
  };
  const redo = () => {
    if (!future.length) { say('Nothing to redo.'); return; }
    past.push(editor.value);
    editor.value = future.pop();
    lastValue = editor.value;
    focusValue = editor.value;
    syncStats();
    syncHistBtns();
    autosave.schedule();
    say('Redone.');
  };
  editor.addEventListener('focus', () => { focusValue = editor.value; });
  editor.addEventListener('change', flushTyping);
  const stats = text => {
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const sentences = (text.match(/[.!?]+(?=\s|$)/g) || []).length;
    const paragraphs = text.split(/\n\s*\n/).filter(p => p.trim()).length;
    const lines = text ? text.split('\n').length : 0;
    return `${text.length} chars · ${words} words · ${sentences} sentences · ${paragraphs} paragraphs · ${lines} lines · ${Math.max(1, Math.round(words / 200))} min reading time`;
  };
  const syncGutter = () => {
    const n = editor.value.split('\n').length;
    $('[data-gutter]').textContent = Array.from({ length: n }, (_, i) => i + 1).join('\n');
    $('[data-gutter]').scrollTop = editor.scrollTop;
  };
  const updateCursor = () => {
    const s = editor.selectionStart;
    const before = editor.value.slice(0, s);
    const line = before.split('\n').length;
    const col = s - before.lastIndexOf('\n');
    const selLen = editor.selectionEnd - s;
    $('[data-cursor-pos]').textContent = `Ln ${line}, Col ${col}` + (selLen ? ` · ${selLen} selected` : '');
    const selInfo = $('[data-selection-info]');
    if (selInfo) selInfo.textContent = selLen ? `${selLen} chars selected (${stats(editor.value.slice(s, editor.selectionEnd))})` : 'Nothing selected. Transforms apply to the whole document.';
    if (typewriter && currentMode !== 'preview' && currentMode !== 'diff') {
      const lh = parseFloat(getComputedStyle(editor).lineHeight) || parseFloat(getComputedStyle(editor).fontSize) * 1.5;
      editor.scrollTop = Math.max(0, (line - 1) * lh - editor.clientHeight * 0.38);
    }
  };
  const renderOutline = () => {
    const box = $('[data-outline]');
    const lines = editor.value.split('\n');
    const heads = [];
    lines.forEach((line, i) => {
      const m = line.match(/^(#{1,6})\s+(.+)$/);
      if (m) heads.push({ line: i, level: m[1].length, text: m[2].trim() });
    });
    if (!heads.length) {
      box.innerHTML = '<p class="muted">No headings. Markdown headings (#) appear here.</p>';
      return;
    }
    box.innerHTML = heads.slice(0, 200).map(h => `<button type="button" class="outline-item" data-outline-line="${h.line}" style="padding-left:${8 + (h.level - 1) * 12}px">H${h.level} · ${h.text.replaceAll('<', '&lt;')}</button>`).join('');
    box.querySelectorAll('[data-outline-line]').forEach(btn => btn.addEventListener('click', () => gotoLine(Number(btn.dataset.outlineLine))));
  };
  const gotoLine = idx => {
    const lines = editor.value.split('\n');
    let start = 0;
    for (let i = 0; i < idx; i++) start += lines[i].length + 1;
    const end = start + (lines[idx]?.length || 0);
    editor.focus();
    editor.setSelectionRange(start, end);
    const lh = parseFloat(getComputedStyle(editor).lineHeight) || parseFloat(getComputedStyle(editor).fontSize) * 1.5;
    editor.scrollTop = Math.max(0, idx * lh - 40);
    updateCursor();
  };
  const updateStatsPanel = () => {
    const text = editor.value;
    const panel = $('[data-stats-panel]');
    if (!text.trim()) { panel.textContent = 'No text yet.'; return; }
    const words = text.trim().split(/\s+/);
    const unique = new Set(words.map(w => w.toLowerCase())).size;
    const sentences = (text.match(/[.!?]+(?=\s|$)/g) || []).length;
    const longest = Math.max(0, ...text.split('\n').map(l => l.length));
    const lines = [
      `${text.length} characters · ${words.length} words`,
      `${unique} unique words · avg ${(text.length / Math.max(1, words.length)).toFixed(1)} chars per word`,
      sentences ? `${sentences} sentences · avg ${Math.round(words.length / sentences)} words per sentence` : 'No sentences detected',
      `Longest line: ${longest} chars`,
    ];
    panel.innerHTML = lines.map(l => `<div>${l}</div>`).join('');
  };
  const syncStats = () => {
    $('[data-stats]').textContent = stats(editor.value);
    syncGutter();
    updateCursor();
    updateStatsPanel();
    renderOutline();
  };
  const schedulePreview = () => {
    if (currentMode !== 'split') return;
    clearTimeout(previewTimer);
    previewTimer = setTimeout(renderMarkdown, 250);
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
  editor.addEventListener('input', () => { syncStats(); updateFindCount(); schedulePreview(); autosave.schedule(); });
  editor.addEventListener('scroll', () => { syncGutter(); syncScrollTo('editor'); });
  $('[data-preview-view]').addEventListener('scroll', () => syncScrollTo('preview'));
  editor.addEventListener('keyup', updateCursor);
  editor.addEventListener('click', updateCursor);
  editor.addEventListener('select', updateCursor);
  editor.addEventListener('keydown', event => {
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (mod && key === 'b') { event.preventDefault(); formatInline('bold'); return; }
    if (mod && key === 'i') { event.preventDefault(); formatInline('italic'); return; }
    if (mod && key === 'k') { event.preventDefault(); formatInline('link'); return; }
    if (event.key === 'Tab') {
      event.preventDefault();
      const { selectionStart: s, selectionEnd: e } = editor;
      editor.setRangeText(' '.repeat(tabSize), s, e, 'end');
      syncStats();
      updateCursor();
      return;
    }
    if (event.key === 'Enter' && !mod && editor.selectionStart === editor.selectionEnd) {
      const s = editor.selectionStart;
      const lineStart = editor.value.lastIndexOf('\n', s - 1) + 1;
      const line = editor.value.slice(lineStart, s);
      const task = line.match(/^(\s*[-*+]\s+)\[(?: |x|X)\]\s+(.*)$/);
      const bullet = line.match(/^(\s*)([-*+])(\s+)(.*)$/);
      const numbered = line.match(/^(\s*)(\d+)([.)])(\s+)(.*)$/);
      const content = task ? task[2] : numbered ? numbered[5] : bullet ? bullet[4] : null;
      if (content !== null) {
        event.preventDefault();
        recordBefore();
        if (!content.trim()) {
          editor.setRangeText(task ? task[1].replace(/\s+$/, ' ') : numbered ? numbered[1] : bullet[1], lineStart, s, 'end');
        } else {
          const marker = task ? task[1] + '[ ] ' : numbered ? `${numbered[1]}${Number(numbered[2]) + 1}${numbered[3]}${numbered[4]}` : bullet[1] + bullet[2] + bullet[3];
          editor.setRangeText('\n' + marker, s, s, 'end');
        }
        afterEdit();
        updateCursor();
        return;
      }
    }
    if (mod && key === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo(); else undo();
    } else if (mod && key === 'y') {
      event.preventDefault();
      redo();
    }
  });
  const setMode = mode => {
    currentMode = mode;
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
    if (mode === 'preview' || mode === 'split') renderMarkdown();
  };
  $('[data-mode-edit]').addEventListener('click', () => setMode('edit'));
  $('[data-mode-split]').addEventListener('click', () => setMode('split'));
  $('[data-mode-preview]').addEventListener('click', () => setMode('preview'));
  $('[data-mode-diff]').addEventListener('click', () => setMode('diff'));
  const renderMarkdown = async () => {
    try {
      const [{ marked }, { default: purifier }] = await Promise.all([import('marked'), import('dompurify')]);
      const html = purifier.sanitize(await marked.parse(editor.value));
      $('[data-preview-view]').innerHTML = html || '<p class="muted">Nothing to preview.</p>';
    } catch { $('[data-preview-view]').textContent = editor.value; }
  };
  const formatInline = kind => {
    const { selectionStart: s, selectionEnd: e } = editor;
    const hadSel = s !== e;
    const sel = hadSel ? editor.value.slice(s, e) : '';
    recordBefore();
    if (kind === 'bold') wrapSelection('**', '**', sel || 'bold text');
    else if (kind === 'italic') wrapSelection('*', '*', sel || 'italic text');
    else if (kind === 'strike') wrapSelection('~~', '~~', sel || 'struck text');
    else if (kind === 'code') wrapSelection('`', '`', sel || 'code');
    else if (kind === 'link') {
      const label = sel || 'link text';
      editor.setRangeText(`[${label}](url)`, s, e, 'end');
      editor.setSelectionRange(s + label.length + 3, s + label.length + 6);
    } else if (kind === 'table') {
      const table = '\n\n| Column A | Column B |\n| --- | --- |\n| Cell | Cell |\n';
      editor.setRangeText(table, s, e, 'end');
      editor.setSelectionRange(s + table.length, s + table.length);
    } else if (kind === 'hr') {
      editor.setRangeText('\n\n---\n\n', s, e, 'end');
    }
    afterEdit();
    editor.focus();
    if (kind !== 'link' && !hadSel) {
      const open = kind === 'bold' || kind === 'strike' ? 2 : 1;
      editor.setSelectionRange(s + open, s + open + (sel || editor.value.slice(s + open, editor.selectionEnd)).length);
    }
    updateCursor();
  };
  const wrapSelection = (before, after, fallback) => {
    const { selectionStart: s, selectionEnd: e } = editor;
    const sel = editor.value.slice(s, e) || fallback;
    editor.setRangeText(before + sel + after, s, e, 'end');
    editor.setSelectionRange(s + before.length, s + before.length + sel.length);
  };
  const formatLines = kind => {
    const { selectionStart: s, selectionEnd: e } = editor;
    const lineStart = editor.value.lastIndexOf('\n', s - 1) + 1;
    let lineEnd = editor.value.indexOf('\n', e);
    if (lineEnd < 0) lineEnd = editor.value.length;
    const block = editor.value.slice(lineStart, lineEnd);
    const lines = block.split('\n');
    const prefix = kind === 'h1' ? '# ' : kind === 'h2' ? '## ' : kind === 'ul' ? '- ' : kind === 'task' ? '- [ ] ' : kind === 'quote' ? '> ' : null;
    recordBefore();
    let out;
    if (kind === 'ol') out = lines.map((l, i) => `${i + 1}. ${l.replace(/^\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '')}`).join('\n');
    else out = lines.map(l => (prefix + l.replace(/^(#{1,6}\s+|>\s?|[-*+]\s+(?:\[[ xX]\]\s+)?)/, ''))).join('\n');
    editor.setRangeText(out, lineStart, lineEnd, 'end');
    editor.setSelectionRange(lineStart, lineStart + out.length);
    afterEdit();
    editor.focus();
    updateCursor();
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
  const escHtml = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  $('[data-run-diff]').addEventListener('click', () => {
    const otherLines = $('[data-diff-other]').value.split('\n').length;
    const editorLines = editor.value.split('\n').length;
    const outBox = $('[data-diff-out]');
    if (otherLines > 1500 || editorLines > 1500) {
      outBox.textContent = 'Diff is limited to 1500 lines per side.';
      say('Diff too large. Split the texts first.');
      return;
    }
    const out = diffLines($('[data-diff-other]').value, editor.value);
    const added = out.filter(l => l.kind === 'add').length;
    const removed = out.filter(l => l.kind === 'del').length;
    outBox.innerHTML = out.length ? out.map(l => {
      const sign = l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : ' ';
      return `<span class="diff-line diff-${l.kind}">${sign} ${escHtml(l.text)}</span>`;
    }).join('') : 'Identical.';
    say(`Diff: ${added} added, ${removed} removed (- is the other version, + is the editor).`);
  });
  let findFrom = 0;
  const findOpts = () => ({ caseSensitive: $('[data-find-case]').checked, word: $('[data-find-word]').checked });
  const matchIndices = needle => {
    if (!needle) return [];
    const { caseSensitive, word } = findOpts();
    const hay = caseSensitive ? editor.value : editor.value.toLowerCase();
    const ndl = caseSensitive ? needle : needle.toLowerCase();
    const out = [];
    let i = 0;
    while (true) {
      const idx = hay.indexOf(ndl, i);
      if (idx < 0) break;
      if (word) {
        const before = idx > 0 ? editor.value[idx - 1] : '';
        const after = editor.value[idx + needle.length] || '';
        if (/[\w]/.test(before) || /[\w]/.test(after)) { i = idx + 1; continue; }
      }
      out.push(idx);
      i = idx + Math.max(1, needle.length);
    }
    return out;
  };
  const countMatches = needle => matchIndices(needle).length;
  const updateFindCount = () => {
    const needle = $('[data-find]')?.value || '';
    $('[data-find-count]').textContent = needle ? countMatches(needle) + ' matches' : '';
  };
  $('[data-find]').addEventListener('input', () => { findFrom = 0; updateFindCount(); });
  $('[data-find-case]').addEventListener('change', updateFindCount);
  $('[data-find-word]').addEventListener('change', updateFindCount);
  const findNext = () => {
    const needle = $('[data-find]').value;
    if (!needle) return -1;
    const idxs = matchIndices(needle);
    if (!idxs.length) return -1;
    const next = idxs.find(i => i >= findFrom) ?? idxs[0];
    editor.focus();
    editor.setSelectionRange(next, next + needle.length);
    findFrom = next + needle.length;
    updateCursor();
    return next;
  };
  $('[data-find-next]').addEventListener('click', () => { if (findNext() < 0) say('Not found: ' + $('[data-find]').value); });
  const selectionMatches = needle => {
    const { caseSensitive, word } = findOpts();
    const { selectionStart: s, selectionEnd: e } = editor;
    const sel = editor.value.slice(s, e);
    const eq = caseSensitive ? sel === needle : sel.toLowerCase() === needle.toLowerCase();
    if (!eq) return false;
    if (!word) return true;
    const before = s > 0 ? editor.value[s - 1] : '';
    const after = editor.value[e] || '';
    return !/[\w]/.test(before) && !/[\w]/.test(after);
  };
  $('[data-replace-one]').addEventListener('click', () => {
    const needle = $('[data-find]').value;
    const repl = $('[data-replace]').value;
    if (!needle) return;
    recordBefore();
    const { selectionStart: s, selectionEnd: e } = editor;
    if (selectionMatches(needle)) {
      editor.setRangeText(repl, s, e, 'end');
      findFrom = s + repl.length;
    } else {
      const idxs = matchIndices(needle);
      const idx = idxs.find(i => i >= findFrom) ?? idxs[0];
      if (idx === undefined) { say('Not found: ' + needle); return; }
      editor.setRangeText(repl, idx, idx + needle.length, 'end');
      findFrom = idx + repl.length;
    }
    afterEdit();
    editor.focus();
    $('[data-find-count]').textContent = countMatches(needle) + ' matches left';
  });
  $('[data-replace-all]').addEventListener('click', () => {
    const needle = $('[data-find]').value;
    if (!needle) return;
    const idxs = matchIndices(needle);
    if (!idxs.length) { say('Not found: ' + needle); return; }
    recordBefore();
    const repl = $('[data-replace]').value;
    let result = editor.value;
    for (let k = idxs.length - 1; k >= 0; k--) {
      result = result.slice(0, idxs[k]) + repl + result.slice(idxs[k] + needle.length);
    }
    editor.value = result;
    findFrom = 0;
    afterEdit();
    say(`Replaced ${idxs.length} occurrences.`);
  });
  const transforms = {
    'Uppercase': t => t.toUpperCase(),
    'Lowercase': t => t.toLowerCase(),
    'Title Case': t => t.replace(/\w\S*/g, w => w[0].toUpperCase() + w.slice(1).toLowerCase()),
    'Sentence case': t => t.toLowerCase().replace(/(^\s*\w|[.!?]\s*\w)/g, c => c.toUpperCase()),
    'Slugify': t => t.toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''),
    'Sort lines A-Z': t => t.split('\n').sort((a, b) => a.localeCompare(b)).join('\n'),
    'Sort lines Z-A': t => t.split('\n').sort((a, b) => b.localeCompare(a)).join('\n'),
    'Dedupe lines': t => [...new Set(t.split('\n'))].join('\n'),
    'Trim lines': t => t.split('\n').map(l => l.trim()).join('\n'),
    'Reverse lines': t => t.split('\n').reverse().join('\n'),
    'Join lines': t => t.split('\n').join(' '),
    'Lines to list': t => t.split('\n').filter(l => l.trim()).map(l => '- ' + l.trim()).join('\n'),
    'Remove extra spaces': t => t.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n'),
    'Number lines': t => t.split('\n').map((l, i) => `${i + 1}. ${l}`).join('\n'),
  };
  const applyTransform = name => {
    const fn = transforms[name];
    if (!fn) return;
    const { selectionStart: s, selectionEnd: e } = editor;
    const hadSel = s !== e;
    recordBefore();
    if (hadSel) editor.setRangeText(fn(editor.value.slice(s, e)), s, e, 'end');
    else editor.value = fn(editor.value);
    afterEdit();
    say('Applied: ' + name + (hadSel ? ' (selection)' : ' (whole document)') + '.');
  };
  const transformBox = $('[data-transforms]');
  transformBox.innerHTML = Object.keys(transforms).map(name => `<button type="button" class="button secondary-button" data-transform="${name}">${name}</button>`).join('');
  $('[data-quick-transforms]').innerHTML = ['Uppercase', 'Lowercase', 'Title Case', 'Sentence case'].map(name => `<button type="button" class="button secondary-button" data-transform="${name}">${name}</button>`).join('');
  host.querySelectorAll('[data-transform]').forEach(btn => btn.addEventListener('click', () => applyTransform(btn.dataset.transform)));
  const extractors = {
    urls: t => t.match(/https?:\/\/[^\s<>"')]+/gi) || [],
    emails: t => t.match(/[\w.+-]+@[\w-]+\.[\w.]+/gi) || [],
    numbers: t => t.match(/-?\d[\d,]*(?:\.\d+)?/g) || [],
    colors: t => [...new Set(t.match(/#[0-9a-fA-F]{3,8}\b/g) || [])],
    freq: t => {
      const counts = new Map();
      for (const w of t.toLowerCase().match(/[a-z][a-z'-]{1,30}/g) || []) counts.set(w, (counts.get(w) || 0) + 1);
      return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([w, n]) => `${n}× ${w}`);
    },
  };
  const runExtract = kind => {
    const found = [...new Set(extractors[kind](editor.value))];
    $('[data-extract-out]').textContent = found.length ? found.join('\n') : 'Nothing found.';
    say(found.length + ' results.');
  };
  host.querySelectorAll('[data-extract]').forEach(btn => btn.addEventListener('click', () => runExtract(btn.dataset.extract)));
  const doSave = async kind => {
    const base = ($('[data-save-name]').value.trim() || 'document').replace(/[^\w.-]+/g, '-');
    let blob, name;
    if (kind === 'txt') { blob = new Blob([editor.value], { type: 'text/plain' }); name = base + '.txt'; }
    else if (kind === 'md') { blob = new Blob([editor.value], { type: 'text/markdown' }); name = base + '.md'; }
    else {
      let html = editor.value.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
      try {
        const [{ marked }, { default: purifier }] = await Promise.all([import('marked'), import('dompurify')]);
        html = purifier.sanitize(await marked.parse(editor.value));
      } catch { /* plain pre fallback */ }
      blob = new Blob([`<!doctype html><html><head><meta charset="utf-8"><title>${base}</title></head><body>${html}</body></html>`], { type: 'text/html' });
      name = base + '.html';
    }
    const link = dl(blob, name);
    link.className = 'button primary-button';
    link.textContent = 'Download ' + name;
    const holder = $('[data-save-link]');
    holder.innerHTML = '';
    holder.append(link);
    // The Document group lives in the closed Document & save modal; mirror the
    // link into the menubar so menu-triggered saves are reachable.
    const visible = $('[data-save-result]');
    if (visible) { visible.innerHTML = ''; visible.append(link.cloneNode(true)); }
    say('Saved ' + name + '.');
  };
  host.querySelectorAll('[data-save]').forEach(saveBtn => saveBtn.addEventListener('click', () => doSave(saveBtn.dataset.save)));
  $('[data-copy-all]').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(editor.value); say('Copied all text.'); }
    catch { editor.select(); document.execCommand?.('copy'); say('Copied all text.'); }
  });
  $('[data-open]').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    recordBefore();
    editor.value = await file.text();
    $('[data-save-name]').value = file.name.replace(/\.[^.]+$/, '');
    afterEdit();
    say('Loaded ' + file.name + '.');
  });
  $('[data-template]').addEventListener('change', event => {
    const kind = event.target.value;
    event.target.value = '';
    if (!kind) return;
    recordBefore();
    const { selectionStart: s } = editor;
    editor.setRangeText(TEMPLATES[kind], s, s, 'end');
    afterEdit();
    editor.focus();
  });
  const setTextTool = next => {
    host.querySelectorAll('[data-text-tool]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.textTool === next)));
    host.querySelectorAll('[data-opt-text]').forEach(el => { el.hidden = el.dataset.optText !== next; });
    if (next === 'find') $('[data-find]')?.focus();
  };
  host.querySelectorAll('[data-text-tool]').forEach(btn => btn.addEventListener('click', () => setTextTool(btn.dataset.textTool)));
  const applyFontSize = v => {
    fontSize = Math.min(22, Math.max(11, v));
    editor.style.fontSize = fontSize + 'px';
    $('[data-gutter]').style.fontSize = fontSize + 'px';
    $('[data-font-size-value]').textContent = fontSize + 'px';
    syncGutter();
  };
  $('[data-font-dec]').addEventListener('click', () => applyFontSize(fontSize - 1));
  $('[data-font-inc]').addEventListener('click', () => applyFontSize(fontSize + 1));
  $('[data-font-family]').addEventListener('change', e => {
    const families = {
      mono: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      sans: 'system-ui, -apple-system, sans-serif',
      serif: 'Georgia, "Times New Roman", serif',
    };
    editor.style.fontFamily = families[e.target.value] || families.mono;
    $('[data-gutter]').style.fontFamily = editor.style.fontFamily;
    syncGutter();
  });
  $('[data-tab-size]').addEventListener('change', e => { tabSize = Number(e.target.value); });
  $('[data-line-numbers]').addEventListener('change', e => { $('[data-gutter]').hidden = !e.target.checked; });
  $('[data-spellcheck]').addEventListener('change', e => { editor.spellcheck = e.target.checked; });
  $('[data-typewriter]').addEventListener('change', e => { typewriter = e.target.checked; if (typewriter) updateCursor(); });
  $('[data-wrap-toggle]').addEventListener('change', e => { editor.wrap = e.target.checked ? 'soft' : 'off'; });
  const PRESETS = [['Blank page', 'blank', 'Start from an empty page'], ['Meeting notes', 'notes', 'Agenda, decisions, actions'], ['Letter', 'letter', 'Greeting and sign-off'], ['README', 'readme', 'Project skeleton'], ['Changelog', 'changelog', 'Added, changed, fixed'], ['Task list', 'todo', 'Checklist starter']];
  const dialog = $('[data-create-dialog]');
  const renderPresets = () => {
    const grid = $('[data-create-presets]');
    const tmpl = $('[data-create-template]').value;
    grid.innerHTML = PRESETS.map(([name, key, detail]) => `<button type="button" class="create-preset ${tmpl === key ? 'is-active' : ''}" data-template-preset="${key}"><span class="preset-glyph">${key === 'blank' ? '▭' : key === 'notes' ? '☰' : key === 'letter' ? '✉' : key === 'readme' ? '≣' : key === 'changelog' ? '↻' : '☑'}</span><strong>${name}</strong><small>${detail}</small></button>`).join('');
    grid.querySelectorAll('[data-template-preset]').forEach(btn => btn.addEventListener('click', () => {
      $('[data-create-template]').value = btn.dataset.templatePreset;
      renderPresets(); updateCreateSummary();
    }));
  };
  const updateCreateSummary = () => {
    const tmpl = $('[data-create-template]').value;
    $('[data-create-summary]').textContent = tmpl === 'blank' ? 'Empty document' : `${tmpl} template · ${TEMPLATES[tmpl].split('\n').length} lines`;
  };
  const openCreateDialog = () => { dialog.hidden = false; renderPresets(); updateCreateSummary(); $('[data-create-name]')?.focus(); };
  const closeCreateDialog = () => { dialog.hidden = true; };
  $('[data-create-open]').addEventListener('click', openCreateDialog);
  $('[data-create-close]').addEventListener('click', closeCreateDialog);
  dialog.addEventListener('pointerdown', e => { if (e.target === dialog) closeCreateDialog(); });
  host.querySelectorAll('[data-create-tab]').forEach(btn => btn.addEventListener('click', () => {
    host.querySelectorAll('[data-create-tab]').forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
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
    recordBefore();
    editor.value = TEMPLATES[tmpl] || '';
    $('[data-save-name]').value = name;
    setMode('edit');
    afterEdit();
    editor.focus();
    editor.setSelectionRange(0, 0);
    closeCreateDialog();
    say(`Created "${name}" from the ${tmpl} template.`);
  });
  const onEditorKeys = e => {
    const t = e.target;
    if (!t || (!host.contains(t) && t !== document.body)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'f' && t !== $('[data-find]')) {
      e.preventDefault();
      setTextTool('find');
      $('[data-find]')?.focus();
      $('[data-find]')?.select();
    }
  };
  document.addEventListener('keydown', onEditorKeys);
  const dockModal = document.createElement('div');
  dockModal.className = 'create-dialog dock-dialog';
  dockModal.hidden = true;
  dockModal.innerHTML = `<div class="create-panel" role="dialog" aria-label="Document and save"><div class="create-head"><strong>Document &amp; save</strong><button type="button" class="icon-button" data-dock-close aria-label="Close">✕</button></div><div data-dock-modal-body></div></div>`;
  $('.text-editor').append(dockModal);
  dockModal.querySelector('[data-dock-modal-body]').append($('[data-save-name]')?.closest('.editor-group'));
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
    else if (act.startsWith('save:')) doSave(act.slice(5));
    else if (act === 'copy') $('[data-copy-all]')?.click();
    else if (act === 'undo') undo();
    else if (act === 'redo') redo();
    else if (act === 'find-next') { setTextTool('find'); findNext(); }
    else if (act.startsWith('tf:')) applyTransform(act.slice(3));
    else if (act.startsWith('ex:')) { setTextTool('analyze'); runExtract(act.slice(3)); }
    else if (act.startsWith('mode:')) setMode(act.slice(5));
    else if (act === 'wrap') { const w = $('[data-wrap-toggle]'); w.checked = !w.checked; w.dispatchEvent(new Event('change', { bubbles: true })); }
    else if (act === 'font:+') applyFontSize(fontSize + 1);
    else if (act === 'font:-') applyFontSize(fontSize - 1);
    else if (act === 'shortcuts') say('Shortcuts: Ctrl+B bold · Ctrl+I italic · Ctrl+K link · Ctrl+F find · Ctrl+Z undo · Ctrl+Shift+Z or Ctrl+Y redo · Tab indents · Enter continues lists. Cursor position shows in the status bar.');
    else if (act === 'about') say('Text Studio: writing, find and replace, transforms, extraction, diff, and Markdown preview, entirely in your browser. Files never leave this device.');
  };
  const clampFont = v => Math.min(22, Math.max(11, v));
  menubar.addEventListener('click', event => {
    const head = event.target.closest('[data-menu]');
    if (head) { const list = head.parentElement.querySelector('.menu-list'); const was = list.hidden; closeMenus(); list.hidden = !was; return; }
    const act = event.target.closest('[data-menu-action]');
    if (act) { closeMenus(); runMenuAction(act.dataset.menuAction); }
  });
  setTextTool('select');
  syncHistBtns();
  syncStats();
  const savedText = autosave.load();
  if (savedText?.text) {
    autosave.setRestoring(true);
    editor.value = savedText.text;
    if (savedText.name) $('[data-save-name]').value = savedText.name;
    if (typeof savedText.wrap === 'boolean') {
      const w = $('[data-wrap-toggle]');
      if (w) { w.checked = savedText.wrap; w.dispatchEvent(new Event('change', { bubbles: true })); }
    }
    afterEdit();
    autosave.setRestoring(false);
    say('Restored your autosaved document.');
  }
  return () => { document.removeEventListener('keydown', onEditorKeys); };
}
