// Shows a typed web page, with its scripts, in a frame that has no access to LocalKit, its storage or any network.
// The frame is public/preview-frame.html, whose policy server.mjs sets. Everything it reports is only shown as text.
import { createConsole, createLines } from './console-text.js';
import { cannotLoad } from './loading.js';
import { checkCSS, checkMarkup } from './markup-depth.js';
import { scriptEditor, typedCode } from './script-guard.js';

const BUSY = 5000; // Milliseconds a script may keep the page busy without a pause.
const LOADING = 20000;
const scriptName = 'script.js', OWN_LINE = 100000;
// For the saved file, which shows the same as the preview.
const filePolicy = "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'";

// Parts of a page that contact another computer although the policy of the frame allows no address: <link rel="prerender">
// and the like, and <meta http-equiv="refresh">. Returns { text, found }: the HTML without them and what they were.
// `parse` makes a document of HTML. Runs in the app and in the frame, and uses nothing from outside its own body.
function withoutContacts(text, parse) {
  // A closed shadow root would hide the frames inside it from closeContacts().
  text = text.replace(/(<template\b(?<!<template\b[^>]*?<template)[^>]*\bshadowrootmode\s*=\s*["']?)closed/gi, '$1open');
  if (!/<(?:link|meta)\b/i.test(text)) return { text, found: [] };
  const early = /(?:^|\s)(?:prerender|preconnect|dns-prefetch)(?=\s|$)/i;
  const search = root => [
    ...[...root.querySelectorAll('link[rel], meta[http-equiv]')].filter(node => node.localName === 'link' ? early.test(node.getAttribute('rel')) : /^\s*refresh\s*$/i.test(node.getAttribute('http-equiv'))),
    ...[...root.querySelectorAll('template')].flatMap(({ content }) => search(content)),
  ];
  const page = parse(text), nodes = search(page);
  const found = nodes.map(node => node.localName === 'link' ? `<link rel="${node.getAttribute('rel').trim()}">` : '<meta http-equiv="refresh">');
  if (!nodes.length) return { text, found };
  // The rest of the text stays as it was typed, unless the browser reads it in another way than this pattern.
  const shorter = text.replace(/<(?:link|meta)\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi, tag => tag.replace(/\b(?:prerender|preconnect|dns-prefetch)\b/gi, 'none').replace(/\bhttp-equiv(?=\s*=\s*(?!\s)["']?\s*refresh)/i, 'data-refresh'));
  if (!search(parse(shorter)).length) return { text: shorter, found };
  for (const node of nodes) node.remove();
  return { text: /<(?:html|head|body)\b/i.test(text) ? page.documentElement.outerHTML : page.head.innerHTML + page.body.innerHTML, found };
}

// Runs inside the frame, and inside every frame that the typed page makes. It closes the ways to other computers that
// the policy of the frame does not cover. `makeEditor` returns pageEditor(), for the typed page itself. It uses nothing
// from outside its own body.
function closeContacts(withoutContacts, print, makeEditor) {
  delete window.RTCPeerConnection;
  delete window.webkitRTCPeerConnection;
  // Text that got additions in the page around this one may still end up here.
  if (!makeEditor) Object.assign(window, { __guard() {}, __place: owner => owner });
  const report = found => { for (const what of found) print(`${what} was left out, because this preview has no network access.`); };
  // `before` gets the arguments of a method or a setter and returns those to use. `after` gets the result.
  const change = (owner, name, before, after) => {
    const found = owner && Object.getOwnPropertyDescriptor(owner, name), kind = found?.set ? 'set' : 'value', native = found?.[kind];
    if (native) Object.defineProperty(owner, name, { ...found, [kind]: { [name](...args) {
      const finish = after?.(this);
      const result = Reflect.apply(native, this, before ? before(this, args) : args);
      finish?.(result);
      return result;
    } }[name] });
  };
  // Browsers act on such a link or meta element as soon as it is on the page, so it never gets the word.
  const early = /(^|\s)(?:prerender|preconnect|dns-prefetch)(?=\s|$)/gi;
  const relation = value => {
    const kept = String(value).replace(early, '$1');
    if (kept !== String(value)) report([`<link rel="${String(value).trim()}">`]);
    return kept;
  };
  const refresh = value => {
    if (!/^\s*refresh\s*$/i.test(value)) return value;
    report(['<meta http-equiv="refresh">']);
    return '';
  };
  const rules = { rel: relation, 'http-equiv': refresh };
  const ruleFor = (node, name) => node instanceof HTMLLinkElement && /^rel$/i.test(name) ? relation : node instanceof HTMLMetaElement && /^http-equiv$/i.test(name) ? refresh : value => value;
  const lists = new WeakSet(), tokens = Object.getOwnPropertyDescriptor(HTMLLinkElement.prototype, 'relList');
  Object.defineProperty(HTMLLinkElement.prototype, 'relList', { ...tokens, get() { const list = tokens.get.call(this); lists.add(list); return list; }, set(value) { this.rel = value; } });
  for (const name of ['add', 'replace', 'toggle']) change(DOMTokenList.prototype, name, (list, args) => lists.has(list) ? args.map(value => typeof value === 'string' ? relation(value) || 'none' : value) : args);
  change(DOMTokenList.prototype, 'value', (list, args) => lists.has(list) ? args.map(relation) : args);
  change(HTMLLinkElement.prototype, 'rel', (_, [value]) => [relation(value)]);
  change(HTMLMetaElement.prototype, 'httpEquiv', (_, [value]) => [refresh(value)]);
  change(Element.prototype, 'setAttribute', (node, args) => args.length > 1 ? [args[0], ruleFor(node, args[0])(args[1])] : args);
  change(Element.prototype, 'setAttributeNS', (node, args) => args.length > 2 ? [args[0], args[1], ruleFor(node, args[1])(args[2])] : args);
  const checked = (_, args) => {
    const [node] = args, kept = node instanceof Attr && rules[node.name]?.(node.value);
    if (typeof kept === 'string' && kept !== node.value) node.value = kept;
    return args;
  };
  for (const name of ['setAttributeNode', 'setAttributeNodeNS']) change(Element.prototype, name, checked);
  for (const name of ['setNamedItem', 'setNamedItemNS']) change(NamedNodeMap.prototype, name, checked);
  const ofAttribute = (node, args) => node instanceof Attr && rules[node.name] ? args.map(rules[node.name]) : args;
  change(Attr.prototype, 'value', ofAttribute);
  for (const name of ['nodeValue', 'textContent']) change(Node.prototype, name, ofAttribute);
  // What was read as XML, where names may have a prefix and words may come from entities, is checked when it is ready.
  // It is not on the page then.
  const check = root => {
    for (const node of root?.querySelectorAll?.('link, meta, template') || []) {
      if (node instanceof HTMLLinkElement && node.rel) node.rel = node.rel;
      else if (node instanceof HTMLMetaElement && node.httpEquiv) node.httpEquiv = node.httpEquiv;
      else if (node instanceof HTMLTemplateElement) check(node.content);
    }
  };
  const ready = () => check;
  const { parseFromString } = DOMParser.prototype;
  change(DOMParser.prototype, 'parseFromString', null, ready);
  for (const name of ['transformToDocument', 'transformToFragment']) change(window.XSLTProcessor?.prototype, name, null, ready);
  const readyInXML = place => {
    const node = place.startContainer || place, page = node.ownerDocument || node, root = node.getRootNode();
    return page.contentType === 'text/html' ? null : result => check(result || root);
  };
  // Text that becomes part of the page, from innerHTML to document.write(), passes here where browsers offer it. Those
  // that do not offer it have no such links either.
  let clean = text => text, trusted = text => text, allowed = options => options;
  if (window.trustedTypes) {
    const plain = trustedTypes.createPolicy('localkit', { createHTML: text => text, createParserOptions: options => options });
    // In the policy named default, these would keep Chromium from asking it about HTML.
    if (plain.createParserOptions) allowed = options => options && typeof options === 'object' ? plain.createParserOptions(options) : options;
    const parse = html => parseFromString.call(new DOMParser(), trusted(html), 'text/html');
    // Scripts and handlers that the page adds later get the same additions as those that were typed.
    let made = null;
    const editor = () => {
      // A page may have a policy of its own that forbids the parser. Its code then stays as it is.
      try { return made ||= makeEditor(parse); } catch { return made = { script: text => text, html: text => text }; }
    };
    trusted = text => plain.createHTML(text);
    // The page in a frame of its own has no loop guard and no stand-in for its address.
    clean = (text, _, use = '') => {
      const { text: cleaned, found } = withoutContacts(String(text), parse);
      report(found);
      return makeEditor && !/srcdoc/i.test(use) ? editor().html(cleaned) : cleaned;
    };
    change(TrustedTypePolicyFactory.prototype, 'createPolicy', (_, [name, rules = {}]) => [name, { ...rules, ...rules.createHTML ? { createHTML: (...args) => clean(rules.createHTML(...args), ...args.slice(1)) } : {} }]);
    // Text for eval() and Function() has to stay as it is.
    const createScript = (text, _, use) => makeEditor && !/^(?:eval|Function)$/.test(use) ? editor().script(String(text)) : text;
    // The change above makes this policy, too, clean the HTML.
    trustedTypes.createPolicy('default', { createHTML: text => text, createScript, createScriptURL: text => text });
    // These elements hold only text, which is not HTML.
    change(Element.prototype, 'innerHTML', (node, args) => node instanceof HTMLElement && /^(?:script|style|textarea|title)$/.test(node.localName) ? [trusted(args[0] ?? '')] : args);
  }
  for (const [owner, name] of [[Element.prototype, 'innerHTML'], [Element.prototype, 'outerHTML'], [ShadowRoot.prototype, 'innerHTML'], [Element.prototype, 'insertAdjacentHTML'], [Range.prototype, 'createContextualFragment']]) change(owner, name, null, readyInXML);
  // The newer methods. Those that take the text in pieces put each piece on the page before the next one is there, so
  // they are left out.
  for (const owner of [Element.prototype, ShadowRoot.prototype, CharacterData.prototype, Document]) for (const name of Object.getOwnPropertyNames(owner)) {
    if (/^stream\w*HTML/.test(name)) delete owner[name];
    else if (/^(?:set|append|prepend|before|after|replaceWith|parse)HTML(?:Unsafe)?$/.test(name)) change(owner, name, (_, [text, ...options]) => [clean(text), ...name.endsWith('Unsafe') ? options.map(allowed) : options]);
  }
  // document.write() may get an element in several pieces. An unfinished one waits for the rest, as it does in browsers.
  const unfinished = /<(?:[a-z]{0,8}|(?:link|meta)\b(?<!<(?:link|meta)\b(?:[^"'>]|"[^"]*"|'[^']*')*?<(?:link|meta))(?:[^"'>]|"[^"]*"|'[^']*')*(?:"[^"]*|'[^']*)?|script\b(?<!<script\b(?:(?!<\/script[\s\/>])[^])*?<script)(?:(?!<\/script[\s\/>])[^])*)$/i, waiting = new WeakMap();
  const pieces = end => (page, args) => {
    const text = (waiting.get(page) || '') + args.join('') + end;
    const at = text.replace(/<!--(?<!<!(?=--)(?:(?!-->)[^])*?<!--)[^]*?-->/g, comment => comment.replace(/<(?!\/script)/gi, ' ')).search(unfinished);
    waiting.set(page, at < 0 ? '' : text.slice(at));
    return [at < 0 ? text : text.slice(0, at)];
  };
  const { write } = Document.prototype;
  change(Document.prototype, 'write', pieces(''));
  change(Document.prototype, 'writeln', pieces('\n'));
  change(Document.prototype, 'open', (page, args) => { waiting.delete(page); return args; });
  change(Document.prototype, 'close', (page, args) => { const rest = waiting.get(page); waiting.delete(page); if (rest) write.call(page, rest); return args; });
  // A frame inside the page is a window of its own. Its document is read later, after this observer ran.
  const { get: sourceOf } = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'srcdoc');
  const own = `<script data-closed>(${closeContacts})(${withoutContacts}, () => {}); document.currentScript.remove();/*closed*/</`.replaceAll('<!--', '<\\!--') + 'script>';
  const close = root => {
    for (const frame of root.querySelectorAll?.('iframe[srcdoc]') || []) closeFrame(frame);
    for (const node of root.querySelectorAll?.('*') || []) if (node.shadowRoot) watch(node.shadowRoot);
  };
  const closeFrame = frame => { const source = sourceOf.call(frame); if (!source.startsWith('<script data-closed>')) frame.srcdoc = trusted(own + clean(source, '', 'srcdoc')); };
  const watched = new WeakSet();
  const watch = root => {
    if (watched.has(root)) return;
    watched.add(root);
    new MutationObserver(changes => {
      for (const { type, target, addedNodes } of changes) {
        if (type === 'attributes') { if (target.localName === 'iframe' && target.hasAttribute('srcdoc')) closeFrame(target); continue; }
        for (const node of addedNodes) {
          if (node.localName === 'iframe' && node.hasAttribute('srcdoc')) closeFrame(node);
          if (node.shadowRoot) watch(node.shadowRoot);
          close(node);
        }
      }
    }).observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['srcdoc'] });
    close(root);
  };
  watch(document);
  const { attachShadow } = Element.prototype;
  Element.prototype.attachShadow = function (options) { const root = attachShadow.call(this, options); watch(root); return root; };
}

// Runs inside the frame before the typed page. It prints what the console gets and what goes wrong, ends endless loops
// and keeps the page in the frame. It uses nothing from outside its own body.
function frameScript({ createConsole, createLines, withoutContacts, closeContacts, scriptEditor, typedCode, pageEditor, parser, busy, scriptName, found, thrown, firstLine, linesBefore }) {
  const page = parent, post = page.postMessage.bind(page), now = performance.now.bind(performance), later = setTimeout.bind(window);
  const lines = createLines(), { previewWord: word } = window;
  delete window.previewWord;
  let waiting = false, settled = false;
  const send = extra => { waiting = false; post({ word, lines: lines.list(), settled, ...extra }, '*'); };
  // Browsers write parts of the code into their messages, with the additions, and sometimes from the middle of one.
  const asTyped = text => typedCode(text).replaceAll('__place(...).', '').replace(/__place\((?:window\)\.)?\/\*\]lk\*\//g, '');
  const print = text => { lines.add(asTyped(text)); if (!waiting) { waiting = true; later(send, 50); } };
  const { console: methods, inspect } = createConsole(print);
  Object.assign(console, methods);
  // document.open(), which document.write() calls on a page that is complete, removes all listeners.
  const listeners = [], listen = addEventListener.bind(window);
  const on = (...listener) => { listeners.push(listener); listen(...listener); };
  for (const name of ['open', 'write', 'writeln']) {
    const native = Document.prototype[name];
    Document.prototype[name] = { [name](...args) { try { return native.apply(this, args); } finally { if (this === document) for (const listener of listeners) listen(...listener); } } }[name];
  }

  // One task may take `busy` milliseconds. The message arrives when it has ended.
  const channel = new MessageChannel(), stop = new Error(`The script was still running after ${busy / 1000} seconds and was stopped. Look for a loop that never ends.`);
  let calls = 0, started = 0, stopped = false;
  channel.port1.onmessage = () => { started = 0; };
  Object.defineProperty(window, '__guard', { value: () => {
    if (stopped) throw stop;
    if (++calls & 63) return;
    if (!started) { started = now(); channel.port2.postMessage(0); }
    else if (now() - started > busy) { stopped = true; print(stop.message); throw stop; }
  } });
  // Reading a message box takes time too.
  for (const name of ['alert', 'confirm', 'prompt']) {
    const open = window[name].bind(window);
    window[name] = (...args) => { const from = now(); try { return open(...args); } finally { if (started) started += now() - from; } };
  }

  // Safari says only "Script error." about a mistake in a page without an origin. There the scripts hand over what they
  // throw, see scriptEditor(), and an event that says what happened takes the place of the empty one.
  // Its events about failed promises do not count as its own, too.
  const told = new WeakSet(), isReal = event => event.isTrusted || told.has(event) || thrown && event.type === 'unhandledrejection';
  // The name at the end of the typed script is not known yet when Chromium cannot read the lines before it.
  const { get: codeOf } = Object.getOwnPropertyDescriptor(HTMLScriptElement.prototype, 'text'), unreadable = new WeakSet();
  const isTyped = () => Boolean(document.currentScript) && codeOf.call(document.currentScript).endsWith('sourceURL=' + scriptName);
  if (thrown) {
    const dispatch = dispatchEvent.bind(window), { reportError: reportNative } = window;
    // Safari counts the lines of each script from its start. This one begins far down, so that its own calls stand out.
    const lineOf = error => String(error?.stack ?? '').split('\n').map(call => Number(/:(\d+):\d+$/.exec(call)?.[1])).find(line => line && line < firstLine) ?? 0;
    let known = null, forgets = false;
    const receive = named => (...args) => {
      const [error] = args;
      if (!args.length) known = null;
      // It passes through every function that is left. The first one is the closest to the mistake.
      else if (!known || known.error !== error) {
        known = { error, named, line: lineOf(error) || lineOf(new Error()) };
        if (!forgets) { forgets = true; later(() => { forgets = false; known = null; }); }
      }
      return error;
    };
    Object.defineProperty(window, thrown, { value: Object.assign(receive(false), { named: receive(true) }) });
    if (reportNative) window.reportError = { reportError(error) { known = null; receive(true)(error); reportNative.call(window, error); } }.reportError;
    // A script that the browser cannot read throws nothing. Function() reads the code once more, without running it, and
    // puts two lines in front of it.
    const mistakeIn = code => { try { new Function(code); } catch (error) { return { error, line: error.line - 2 }; } return null; };
    const unread = () => {
      const code = document.currentScript && codeOf.call(document.currentScript);
      if (code) {
        const found = mistakeIn(code), last = code.trimEnd().split('\n').length - 1;
        return found && { ...found, named: isTyped(), line: Math.max(1, Math.min(found.line, last)) };
      }
      for (const { attributes } of document.querySelectorAll('*')) for (const { name, value } of attributes) {
        const found = /^on\w/.test(name) && mistakeIn(value);
        if (found) return found;
      }
      return null;
    };
    on('error', event => {
      if (event.target !== window || !event.isTrusted || event.error) return;
      const mistake = known ?? unread();
      known = null;
      if (!mistake) return;
      const { error, named, line } = mistake;
      let message = event.message;
      try { message = asTyped(String(error)); } catch { /* An object without a text. */ }
      const full = new ErrorEvent('error', { message, filename: named && line ? scriptName : '', lineno: line, error, cancelable: true });
      told.add(full);
      event.stopImmediatePropagation();
      event.preventDefault();
      dispatch(full);
    }, true);
  }
  // The line of the typed script, or 0 for a mistake in another place. Firefox counts from the start of the page, and one more.
  const countsPage = 'lineNumber' in new Error();
  const lineIn = event => {
    const isNamed = event.filename.endsWith(scriptName) || unreadable.has(event);
    if (!countsPage) return isNamed ? event.lineno : 0;
    const stack = unreadable.has(event) ? '' : event.error?.stack, call = stack && String(stack).split('\n').map(line => line.split('@').at(-1).split(':')).find(([name]) => name === scriptName);
    return Math.max(0, (stack ? Number(call?.[1]) || 0 : isNamed ? event.lineno : 0) - linesBefore - 1);
  };
  const problem = (error, message, place = '') => { if (error !== stop) print('Uncaught ' + (error === undefined || error === null ? message : inspect(error)) + place); };
  const failures = {
    // The page is written by a script, which some browsers mention in their message about a mistake.
    error(event) {
      const line = lineIn(event), mistake = event.error instanceof SyntaxError && /^Failed to execute 'write' on 'Document': (.*)/s.exec(event.error.message);
      // Without a known mistake, Safari has not told it.
      if (thrown && !event.error && event.isTrusted) { print('A script of the page failed, and this browser does not say why.'); return; }
      problem(mistake ? null : event.error, mistake ? 'SyntaxError: ' + mistake[1] : String(event.message).replace(/^Uncaught /, ''), line ? ` (line ${line})` : '');
    },
    unhandledrejection: event => problem(event.reason, String(event.reason)),
  };
  // The page's own listeners come first, because they may handle the failure, which preventDefault() says. So this one
  // moves to the end whenever the page adds one.
  const shown = new WeakSet(), leave = removeEventListener.bind(window), handlers = {};
  const fail = event => {
    if (shown.has(event)) return;
    shown.add(event);
    if (!event.defaultPrevented) failures[event.type](event);
  };
  const last = type => { leave(type, fail); listen(type, fail); };
  for (const type of Object.keys(failures)) {
    const name = 'on' + type, handler = Object.getOwnPropertyDescriptor(window, name) || Object.getOwnPropertyDescriptor(Window.prototype, name);
    handlers[type] = null;
    if (handler?.configurable) Object.defineProperty(window, name, { ...handler, set(value) { handler.set.call(window, value); handlers[type] = window[name]; last(type); } });
    on(type, event => {
      if (event.target !== window || !isReal(event)) { shown.add(event); return; }
      if (type === 'error' && event.error instanceof SyntaxError && event.filename === location.href && isTyped()) unreadable.add(event);
      // <body onerror="..."> comes later without a notice. A listener may also keep the event from those after it.
      if (window[name] !== handlers[type]) leave(type, fail);
      later(() => { fail(event); last(type); });
    }, true);
    on(type, fail);
  }
  const { addEventListener: add } = EventTarget.prototype;
  EventTarget.prototype.addEventListener = { addEventListener(...args) { add.apply(this, args); if (this === window && Object.hasOwn(failures, args[0])) last(args[0]); } }.addEventListener;
  const notSent = 'The form was not sent, because this preview has no network access.';
  const blocked = new Set();
  on('securitypolicyviolation', ({ effectiveDirective, blockedURI }) => {
    const form = effectiveDirective === 'form-action';
    if (!form && blocked.has(blockedURI)) return;
    blocked.add(blockedURI);
    print(form ? notSent : `Not loaded: ${blockedURI} (this preview has no network access)`);
  });
  const makeEditor = parse => {
    const module = { exports: {} };
    try { new Function('module', 'exports', parser)(module, module.exports); } catch (error) { blocked.add('eval'); throw error; }
    return pageEditor(scriptEditor(module.exports.parsers.acorn.parse), parse, thrown);
  };
  closeContacts(withoutContacts, print, makeEditor);
  // Wherever the page reads code, its own or that of a frame inside it, it gets what was typed.
  const closed = /(?:<|&lt;)script data-closed(?:>|&gt;)(?<!script data-closed(?:>|&gt;)(?:(?!\/\*closed\*\/(?:<|&lt;)\/script(?:>|&gt;))[^])*?script data-closed(?:>|&gt;))[^]*?\/\*closed\*\/(?:<|&lt;)\/script(?:>|&gt;)/g;
  const typed = text => typedCode(text.includes(' data-closed') ? text.replace(closed, '') : text).replace(`\n//# sourceURL=${scriptName}`, '');
  const { get: rawData } = Object.getOwnPropertyDescriptor(CharacterData.prototype, 'data');
  const reads = (owner, ...names) => {
    for (const name of names) {
      const found = owner && Object.getOwnPropertyDescriptor(owner, name), kind = found?.get ? 'get' : 'value', native = found?.[kind];
      if (typeof native === 'function') Object.defineProperty(owner, name, { ...found, [kind]: { [name](...args) { const text = Reflect.apply(native, this, args); return typeof text === 'string' ? typed(text) : text; } }[name] });
    }
  };
  reads(Function.prototype, 'toString');
  reads(Node.prototype, 'textContent', 'nodeValue');
  reads(CharacterData.prototype, 'data', 'substringData');
  reads(Text.prototype, 'wholeText');
  reads(Attr.prototype, 'value');
  reads(Element.prototype, 'innerHTML', 'outerHTML', 'getHTML', 'getAttribute', 'getAttributeNS');
  reads(ShadowRoot.prototype, 'innerHTML', 'getHTML');
  reads(HTMLElement.prototype, 'innerText', 'outerText');
  reads(HTMLScriptElement.prototype, 'text', 'textContent', 'innerText');
  reads(HTMLIFrameElement.prototype, 'srcdoc');
  const { get: rawLength } = Object.getOwnPropertyDescriptor(CharacterData.prototype, 'length');
  // Only the text of a script can hold additions. Any other text answers without being read as a whole.
  Object.defineProperty(CharacterData.prototype, 'length', { ...Object.getOwnPropertyDescriptor(CharacterData.prototype, 'length'), get() { return this.parentNode instanceof HTMLScriptElement ? typed(rawData.call(this)).length : rawLength.call(this); } });
  for (const { prototype } of [HTMLAnchorElement, HTMLAreaElement]) reads(prototype, 'href', 'toString');
  for (const { prototype } of [Range, Selection]) reads(prototype, 'toString');
  reads(XMLSerializer.prototype, 'serializeToString');
  // A page may also show its scripts with a style. Browsers have read the code of a script before the next task.
  const restored = new WeakSet(), justRestored = new WeakSet();
  let restoring = false;
  // The page's own observers are not told that the typed text came back.
  const seen = records => records.filter(({ type, target }) => type !== 'characterData' || !justRestored.has(target));
  const Observer = MutationObserver, { takeRecords } = Observer.prototype;
  Observer.prototype.takeRecords = { takeRecords() { return seen(takeRecords.call(this)); } }.takeRecords;
  window.MutationObserver = Observer.prototype.constructor = new Proxy(Observer, { construct: (made, [run, ...rest], owner) => Reflect.construct(made, [typeof run === 'function' ? function (records, observer) {
    const told = seen(records);
    if (told.length) return Reflect.apply(run, this, [told, observer]);
  } : run, ...rest], owner) });
  const restore = () => {
    restoring = false;
    for (const script of document.scripts) {
      if (!script.firstChild || restored.has(script)) continue;
      restored.add(script);
      for (const part of script.childNodes) if (part instanceof Text) {
        const code = rawData.call(part), text = typed(code);
        if (text === code) continue;
        justRestored.add(part);
        part.data = text;
        later(() => justRestored.delete(part));
      }
    }
  };
  new Observer(() => { if (!restoring) { restoring = true; later(restore); } }).observe(document, { childList: true, subtree: true });
  for (const what of found) print(`${what} was left out, because this preview has no network access.`);

  // Another address would replace the page, so links, forms and scripts that ask for one get a message.
  const notOpened = address => print('The address was not opened, because this preview has no network access: ' + address);
  const again = () => { if (settled) send({ again: true }); else print('The page was not loaded again, because it was still loading.'); };
  const go = value => {
    const address = String(value), { href, hash } = new URL(address, document.baseURI), [here] = location.href.split('#');
    if (/^\s*javascript:/i.test(address)) location.href = address;
    else if (address.includes('#') && href.split('#')[0] === here) location.hash = hash;
    else if (href === here) again();
    else notOpened(address);
  };
  // The browser does not let anyone replace window.location. The typed scripts ask __place() for it instead.
  const place = Object.create(Location.prototype, { [Symbol.toStringTag]: { value: 'Location' } });
  const property = (name, get, set) => Object.defineProperty(place, name, { get, set, enumerable: true });
  property('href', () => location.href, go);
  property('hash', () => location.hash, value => { location.hash = value; });
  for (const name of ['protocol', 'host', 'hostname', 'port', 'pathname', 'search']) property(name, () => location[name], value => { const changed = new URL(location.href); changed[name] = value; go(changed.href); });
  property('origin', () => location.origin);
  for (const [name, value] of Object.entries({ assign: go, replace: go, reload: again, toString: () => location.href, valueOf() { return this; } })) Object.defineProperty(place, name, { value });
  const holder = { get location() { return place; }, set location(value) { go(value); } };
  Object.defineProperty(window, '__place', { value: owner => owner === window || owner === document ? holder : owner });
  window.open = address => { if (address) notOpened(address); return null; };
  const { go: move } = History.prototype;
  History.prototype.go = function go(steps) { if (Number(steps)) move.call(this, steps); else again(); };
  if (window.navigation) {
    const never = { committed: new Promise(() => {}), finished: new Promise(() => {}) };
    navigation.navigate = address => { go(address); return never; };
    navigation.reload = () => { again(); return never; };
  }
  const linkOf = event => event.composedPath().find(node => node instanceof Element && node.matches('a, area'));
  const asks = {
    click(event) {
      const link = linkOf(event), address = (link?.getAttribute('href') ?? link?.getAttribute('xlink:href'))?.trim();
      // With <base>, a link such as #top belongs to the other address.
      const inside = address?.startsWith('#') && (typeof link.href !== 'string' || link.href.split('#')[0] === location.href.split('#')[0]);
      return !address || inside || /^javascript:/i.test(address) ? '' : 'The link was not opened, because this preview has no network access: ' + address;
    },
    submit({ target, submitter }) {
      const said = (name, own) => submitter?.getAttribute(own) ?? target.getAttribute(name) ?? '';
      return /^dialog$/i.test(said('method', 'formmethod')) || /^\s*javascript:/i.test(said('action', 'formaction')) ? '' : notSent;
    },
  };
  // The page's own listeners come first, because they may prevent it themselves. When the event does not rise to the
  // window, the decision is made at the link or the form.
  const decide = event => {
    const message = !event.defaultPrevented && asks[event.type](event);
    if (!message) return;
    event.preventDefault();
    print(message);
    if (event.cancelable) return;
    // Such an event comes from a script. Without an address, the link does nothing.
    const link = linkOf(event), address = [...link.attributes].filter(({ localName }) => localName === 'href');
    for (const attribute of address) link.removeAttributeNode(attribute);
    queueMicrotask(() => { for (const attribute of address) link.setAttributeNode(attribute); });
  };
  const early = event => { if (event.cancelBubble || !event.bubbles) decide(event); };
  for (const type of ['click', 'submit']) {
    on(type, event => { const node = type === 'click' ? linkOf(event) : event.target; node?.removeEventListener(type, early); node?.addEventListener(type, early); }, true);
    on(type, decide);
  }
  // Links that are not part of the page, which is how scripts start downloads. Their events do not reach the window.
  for (const [owner, name] of [[HTMLElement.prototype, 'click'], [EventTarget.prototype, 'dispatchEvent']]) {
    const native = owner[name];
    owner[name] = { [name](...args) {
      const loose = this instanceof Element && !this.isConnected && this.closest('a, area');
      if (loose) loose.addEventListener('click', decide, { once: true });
      try { return native.apply(this, args); } finally { if (loose) loose.removeEventListener('click', decide); }
    } }[name];
  }
  const { submit } = HTMLFormElement.prototype;
  HTMLFormElement.prototype.submit = function () { const message = asks.submit({ target: this }); if (message) print(message); else submit.call(this); };
  // What is left are addresses that none of this sees. Then the app shows a message in place of the page.
  // An iPhone sends no 'beforeunload'.
  on('GestureEvent' in window && navigator.maxTouchPoints > 1 ? 'pagehide' : 'beforeunload', () => send({ left: true }));

  // A page without an origin has no storage. These forget everything when the preview is run again.
  const { prototype } = Storage, stored = new WeakMap();
  const own = (name, parts) => Object.defineProperty(prototype, name, { ...Object.getOwnPropertyDescriptor(prototype, name), ...parts });
  for (const [name, value] of Object.entries({
    getItem(key) { return stored.get(this).get(String(key)) ?? null; }, setItem(key, value) { stored.get(this).set(String(key), String(value)); }, removeItem(key) { stored.get(this).delete(String(key)); },
    clear() { stored.get(this).clear(); }, key(i) { return [...stored.get(this).keys()][Number(i) || 0] ?? null; },
  })) own(name, { value });
  own('length', { get() { return stored.get(this).size; } });
  for (const name of ['localStorage', 'sessionStorage']) {
    const values = new Map(), set = (key, value) => { values.set(key, String(value)); return true; };
    const isStored = (target, key) => values.has(key) && !(key in target);
    const storage = new Proxy(Object.create(prototype), {
      get: (target, key, receiver) => isStored(target, key) ? values.get(key) : Reflect.get(target, key, receiver),
      set: (target, key, value) => typeof key === 'symbol' ? Reflect.set(target, key, value) : set(key, value),
      has: (target, key) => values.has(key) || key in target,
      deleteProperty: (target, key) => values.delete(key) || Reflect.deleteProperty(target, key),
      ownKeys: target => [...values.keys(), ...Reflect.ownKeys(target)],
      getOwnPropertyDescriptor: (target, key) => values.has(key) ? { value: values.get(key), writable: true, enumerable: true, configurable: true } : Reflect.getOwnPropertyDescriptor(target, key),
      defineProperty: (target, key, { value }) => set(key, value),
    });
    stored.set(storage, values);
    Object.defineProperty(window, name, { value: storage, configurable: true });
  }
  on('load', () => later(() => { settled = true; send(); }, 40));
  document.currentScript.remove();
  // The policy stays in force without its element.
  for (const node of document.querySelectorAll('meta')) node.remove();
}

// Text that would end the element around it is written another way, which means the same inside quotes.
const insideScript = code => code.replace(/<(?=\/script)/gi, '<\\').replace(/<\/?script/i.test(code) ? /<!--/g : /(?!)/g, '<\\!--');
// The app's own policy complains about handlers even in a document that is only read, so they get another name.
const parseHTML = html => new DOMParser().parseFromString(html.replace(/([\s"'\/])on(?=\w+\s*=)/gi, '$1localkit-on'), 'text/html');
/**
 * Adds the guard and the address to scripts, to handlers such as onclick="..." and to javascript: links. `edit` is the
 * function that scriptEditor() returns, `parse` makes a document of HTML. Returns { script, html }, which return their
 * text with the additions, or as it is when it has a mistake. Runs in the app, for the typed page, and in the frame, for
 * what its scripts add. `thrown` names the function that receives what scripts throw, where the browser hides it. It uses
 * nothing from outside its own body.
 */
function pageEditor(edit, parse, thrown = '') {
  const added = { guard: '__guard', place: '__place' };
  // Other code needs no additions.
  const matters = /\b(?:for|while|do|function|class|get|set|location)\b|=>|\)\s*\{/;
  const script = (code, isModule, by = thrown) => !by && !matters.test(code) ? code : (isModule ? null : edit(code, { ...added, thrown: by })) ?? edit(code, { ...added, module: true }) ?? code;
  // `parse` may give attributes that start with on another name. In a value, where "once = 1" looks the same, the o is written as a code.
  const readAttribute = text => parse(`<p title="${text.replaceAll('"', '&quot;')}">`.replace(/(?<=[\s"'\/])o(?=n\w+\s*=)/gi, letter => `&#${letter.charCodeAt()};`)).querySelector('p').title;
  const isScript = type => /^\s*(?!\s)(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|module)?\s*$/i.test(type);
  // The start tags of a page: { name, attributes: [{ name, value, from, to }], end, content }. `from` and `to` are the
  // place of the value with its quotes. `content` is the text of elements that hold only text. Comments are left out.
  function* startTags(html) {
    const next = /<!--(?:-?>|[^]*?(?:--!?>|$))|<([a-z][^\s\/>]*)/gi;
    const attribute = /[\s\/]*([^\s\/>][^\s\/>=]*)(?:\s*=\s*("[^"]*(?:"|$)|'[^']*(?:'|$)|[^\s>]*))?/y;
    for (let match; (match = next.exec(html));) {
      if (!match[1]) continue;
      const name = match[1].toLowerCase(), attributes = [];
      let end = next.lastIndex;
      for (let part; attribute.lastIndex = end, (part = attribute.exec(html));) {
        end = attribute.lastIndex;
        if (part[2]) attributes.push({ name: part[1].toLowerCase(), value: part[2].replace(/^(["'])([^]*?)\1?$/, '$2'), from: end - part[2].length, to: end });
      }
      end = html.indexOf('>', end) + 1;
      if (!end) return;
      let content = null;
      if (/^(?:script|style|textarea|title|xmp|iframe|noembed|noframes|noscript)$/.test(name)) {
        const closing = new RegExp(`</${name}(?=[\\s/>])`, 'gi');
        closing.lastIndex = end;
        const last = closing.exec(html)?.index ?? html.length;
        content = html.slice(end, last);
        next.lastIndex = last;
      } else next.lastIndex = end;
      yield { name, attributes, end, content };
    }
  }
  const html = text => {
    if (!/\bon\w+\s*=|javascript:|<script/i.test(text)) return text;
    let page = '', from = 0;
    const replace = (start, end, part) => { page += text.slice(from, start) + part; from = end; };
    for (const { name: tag, attributes, end, content } of startTags(text)) {
      for (const { name, value, from: start, to } of attributes) {
        if (!thrown && !matters.test(value) || !/^on\w/.test(name) && !/^\s*javascript:/i.test(value)) continue;
        const code = readAttribute(value), [scheme] = name.startsWith('on') ? [''] : /^\s*javascript:/i.exec(code) || [];
        if (scheme === undefined || scheme && code.includes('%')) continue;
        const edited = scheme + script(code.slice(scheme.length));
        if (edited !== code) replace(start, to, `"${edited.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;')}"`);
      }
      if (tag !== 'script') continue;
      const type = readAttribute(attributes.find(({ name }) => name === 'type')?.value ?? '');
      if (!isScript(type)) continue;
      const edited = script(content, /module/i.test(type));
      if (edited !== content) replace(end, end + content.length, edited);
    }
    return page + text.slice(from);
  };
  return { script, html };
}
// Only Safari hides the mistakes of the frame, and only there do errors have a property "line".
const hidesMistakes = () => 'line' in new Error();
/**
 * Returns { page, file }: the page as the frame gets it, and the page to save, without additions. The typed HTML may be
 * a whole document: browsers ignore a second doctype or head and take over the attributes of html and body.
 */
export async function previewPages({ html, css = '', script = '' }) {
  checkCSS(css);
  checkMarkup(html);
  const style = css.trim() ? `<style>${css.replace(/<(?=\/style)/gi, '<\\')}</style>` : '';
  // Without anything to show, the script would become part of the head and find no document.body.
  const body = parseHTML(html).body?.hasChildNodes() ? '' : '<body>';
  const code = text => script.trim() ? `${body}<script>${insideScript(text)}</script>` : '';
  const { text, found } = withoutContacts(html, parseHTML);
  const [{ parsers }, { default: parserText }] = await Promise.all([import('prettier/plugins/acorn'), import('prettier/plugins/acorn.js?raw')]);
  const thrown = hidesMistakes() ? '__thrown' : '', editor = pageEditor(scriptEditor(parsers.acorn.parse), parseHTML, thrown);
  const own = lines => insideScript(`(${frameScript})({ createConsole: ${createConsole}, createLines: ${createLines}, withoutContacts: ${withoutContacts}, closeContacts: ${closeContacts}, scriptEditor: ${scriptEditor}, typedCode: ${typedCode}, pageEditor: ${pageEditor}, parser: ${JSON.stringify(parserText)}, busy: ${BUSY}, scriptName: '${scriptName}', found: ${JSON.stringify(found)}, thrown: '${thrown}', firstLine: ${OWN_LINE}, linesBefore: ${lines} })`);
  const shown = editor.html(text.replaceAll('localkit-on', 'on')), front = lines => `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="require-trusted-types-for 'script'"><script>${thrown && '\n'.repeat(OWN_LINE)}${own(lines)}</script>${style}${shown}`;
  return {
    page: `${front(front(0).split(/\r\n?|\n/).length - 1)}${code(`${editor.script(script, false, thrown && thrown + '.named')}\n//# sourceURL=${scriptName}`)}`,
    file: `<!doctype html>\n<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="${filePolicy}">\n${style && style + '\n'}${html}${script.trim() && '\n' + code(script)}\n`,
  };
}

// One listener serves all frames, so nothing is left over from those that are gone. Each frame gets a word that nobody
// else knows, because Chromium 153 does not say whose message it is when the page has left by the time it arrives.
const frames = new WeakMap(), words = new WeakMap();
let listening = false;
function listen() {
  if (listening) return;
  listening = true;
  addEventListener('message', ({ source, data }) => {
    if (!data || typeof data !== 'object') return;
    const frame = [...document.querySelectorAll('iframe[data-live-preview]')].find(one => source ? one.contentWindow === source : words.get(one) === data.word);
    if (frame) frames.get(frame)?.(data);
  });
  // Safari refuses the other address without a word to the page, which then never ends its loading. Its last lines still arrive.
  if (hidesMistakes()) document.addEventListener('securitypolicyviolation', ({ effectiveDirective }) => {
    if (effectiveDirective !== 'frame-src') return;
    for (const frame of document.querySelectorAll('iframe[data-live-preview]')) setTimeout(() => frames.get(frame)?.({ refused: true }), 200);
  });
}
const leftText = 'The page opened another address, which this preview cannot show, because it has no network access.';
const leftPage = `<!doctype html><meta charset="utf-8"><p style="font: 1rem system-ui; margin: 1rem">${leftText} Run it again to see it.</p>`;
/**
 * Shows a page from previewPages() and waits until it is loaded and its scripts ran. Returns { element, lines, follow }.
 * `stage` puts the frame into the page. The frame has to stay there, because browsers load a moved frame again.
 * Without `stage` the page runs out of sight and is gone afterwards.
 */
export async function runPreview(page, { signal, stage } = {}) {
  listen();
  const element = document.createElement('iframe'), address = '/preview-frame.html';
  element.className = 'preview-frame';
  element.title = 'Preview';
  element.dataset.livePreview = '';
  // The policy of the frame's document takes its origin away. The attribute "sandbox" would do the same, but then
  // browsers do not ask the service worker for the document, and the preview would not work offline.
  element.src = address;
  const word = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
  words.set(element, word);
  let hidden = null, latest = [], followed = () => {}, answered = false, finished = false, reloads = false;
  // To the app, the frame is on another origin. This is one of the few things that are allowed there.
  const load = () => element.contentWindow.location.replace(address);
  // Some browsers put their own page about the blocked address in the place of this one, so this asks again until the frame answers.
  const replace = (pause = 300) => { if (reloads && element.isConnected) { load(); if (pause < 5000) setTimeout(replace, pause, pause * 2); } };
  const loaded = new Promise((resolve, reject) => {
    const timer = setTimeout(() => done(new Error(answered ? 'The page did not finish loading and was stopped. Look for a script that never ends.' : cannotLoad('The preview'))), LOADING);
    const abort = () => done(new Error('Stopped.'));
    function done(error) {
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) { element.remove(); reject(error); } else resolve();
    }
    signal?.addEventListener('abort', abort, { once: true });
    frames.set(element, data => {
      if (data.ready) { answered = true; reloads = false; element.contentWindow.postMessage({ page, word }, '*'); return; }
      if (data.refused) { if (page === leftPage) return; data = { lines: latest, left: true }; }
      if (!Array.isArray(data.lines) || reloads) return;
      latest = data.lines.slice(0, 1001).map(String);
      if (data.again && finished) { reloads = true; load(); return; }
      // Lines that the page sent while it was leaving may still arrive.
      if (data.left) { reloads = true; latest.push(leftText); page = leftPage; replace(); }
      if (data.settled || data.left) done();
      followed(latest);
    });
    if (signal?.aborted) abort();
  });
  if (stage) stage(element);
  else {
    hidden = document.createElement('div');
    hidden.style.cssText = 'position:fixed;inset:0 auto auto 0;width:800px;height:600px;opacity:0;pointer-events:none;z-index:-1';
    hidden.inert = true;
    hidden.append(element);
    document.body.append(hidden);
  }
  try { await loaded; } finally { hidden?.remove(); }
  return { element, lines: latest, follow: change => { followed = change; } };
}
