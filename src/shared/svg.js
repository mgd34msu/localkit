// Cleaning and shrinking SVG files. readSVG() keeps what the picture needs, including style blocks, style
// attributes, reused shapes and embedded pictures, and takes out scripts, embedded HTML and everything that
// points outside the file. openSVG() does the same for programs that work with the elements of the file. cleanCSS(),
// styleRules(), specificity(), declarations(), idsOf(), withoutForbidden() and withRemovedNotes() can be tested in Node.
import { decodedSVG, drawingSize, parseDrawing, svgText } from './pictures.js';
import { pieceReader, withoutOpen } from './pieces.js';
import { inTurns } from './turns.js';
export { removedNote } from './removed-notes.js';
export { svgText };

const SVG = 'http://www.w3.org/2000/svg', XLINK = 'http://www.w3.org/1999/xlink', XML = 'http://www.w3.org/XML/1998/namespace';
const animations = new Set(['animate', 'animateMotion', 'animateTransform', 'set', 'mpath']);
const listed = text => text.trim().split(/\s+/);

// CSS may spell any character as an escape, so a check for links has to look at the decoded text.
const unescapeCSS = text => text.replace(/\\(?:([\da-f]{1,6})\s?|([^\n]))/gi, (_, hex, char) => {
  if (!hex) return char;
  const code = parseInt(hex, 16);
  return code && code < 0x110000 ? String.fromCodePoint(code) : '';
});
const unquoted = value => unescapeCSS(value.trim().replace(/^(["'])([\s\S]*)\1$/, '$2')).trim();
const insideFile = (link, fonts) => link.startsWith('#') || (fonts ? /^data:/i : /^data:image\//i).test(link);
const outsideNames = /@import|url\(|image-set\(|cross-fade\(|\bsrc\(/gi;
const bareAddress = /\s*[^\s"']/y;
const closing = { '(': ')', '[': ']', '{': '}' };
// Returns the place behind the piece of CSS that starts at `at`: a comment, a quoted text, an escaped character, a
// bracket with everything in it, or one other character. A bracket that is never closed reaches to the end of the text.
function pieceEnd(text, at) {
  const open = [];
  do {
    const char = text[at];
    if (char === '\\') at += 2;
    else if (char === '"' || char === "'") {
      for (at++; at < text.length && text[at] !== char && text[at] !== '\n'; at++) if (text[at] === '\\') at++;
      at++;
    } else if (char === '/' && text[at + 1] === '*') {
      const end = text.indexOf('*/', at + 2);
      at = end < 0 ? text.length : end + 2;
    } else {
      if (char === open.at(-1)) open.pop();
      else if (closing[char]) open.push(closing[char]);
      at++;
      // An address without quotes may hold quotes and brackets that mean nothing.
      bareAddress.lastIndex = at;
      if (char === '(' && /url\($/i.test(text.slice(Math.max(0, at - 4), at)) && bareAddress.test(text)) {
        while (at < text.length && text[at] !== ')') at += text[at] === '\\' ? 2 : 1;
      }
    }
  } while (open.length && at < text.length);
  return Math.min(at, text.length);
}
// Splits CSS at a character, but not inside quotes and brackets.
function splitCSS(text, mark) {
  const parts = [];
  let from = 0;
  for (let at = 0; at < text.length;) {
    const end = pieceEnd(text, at);
    if (text[at] === mark) { parts.push(text.slice(from, at)); from = end; }
    at = end;
  }
  return [...parts, text.slice(from)].map(part => part.trim()).filter(Boolean);
}
// Takes comments, @import and links that leave the file out of CSS. Returns { css, removed }.
export function cleanCSS(source) {
  let text = String(source), removed = 0;
  // Function names written with escapes only serve to hide a link, so such CSS is decoded first.
  if (text.includes('\\') && (unescapeCSS(text).match(outsideNames)?.length ?? 0) !== (text.match(outsideNames)?.length ?? 0)) text = unescapeCSS(text);
  const special = /\\[^a-z]|["']|\/\*|@namespace\b|@import|((?:-webkit-)?(?:url|image-set|cross-fade)|\bsrc)\(/gi;
  let css = '', at = 0;
  for (let match; (special.lastIndex = at, match = special.exec(text));) {
    const [token, name] = match, start = match.index;
    let end = start + token.length;
    css += text.slice(at, start);
    if (token === '/*') { end = pieceEnd(text, start); css += ' '; }
    else if (token[0] === '@') {
      while (end < text.length && !/[;{]/.test(text[end])) end = pieceEnd(text, end);
      if (text[end] === '{') end = pieceEnd(text, end); else if (text[end] === ';') end++;
      if (/^@namespace/i.test(token)) css += text.slice(start, end); else removed++;
    } else if (name) {
      end = pieceEnd(text, end - 1);
      const link = text.slice(start + token.length, end).replace(/\)$/, '');
      if (name.toLowerCase() === 'url' && insideFile(unquoted(link), /@font-face/i.test(text.slice(text.lastIndexOf('}', start) + 1, start)))) css += text.slice(start, end);
      else { removed++; css += 'none'; }
    } else { end = pieceEnd(text, start); css += text.slice(start, end); }
    at = end;
  }
  return { css: css + text.slice(at), removed };
}
// Splits 'a:1;b:url(x;y)' into [['a', '1', important], ...].
export function declarations(css) {
  return splitCSS(css, ';').flatMap(part => {
    const at = part.indexOf(':');
    if (at < 1) return [];
    const name = part.slice(0, at).trim(), value = part.slice(at + 1).trim();
    const important = /(?<!\s)\s*!\s*important$/i.test(value);
    return [[name.startsWith('--') ? name : name.toLowerCase(), value.replace(/(?<!\s)\s*!\s*important$/i, ''), important]];
  });
}
// Splits a style sheet without comments into [selector or @name, block] pairs, spelled as in the file.
export function styleRules(css) {
  const rules = [];
  let from = 0;
  for (let at = 0; at < css.length;) {
    const end = pieceEnd(css, at), start = () => css.slice(from, at).replace(/^(?:\s|<!--|-->)+/, '').trimEnd();
    if (css[at] === '{') { rules.push([start(), css.slice(at, end)]); from = end; }
    else if (css[at] === ';' && start().startsWith('@')) { rules.push([start(), ';']); from = end; }
    at = end;
  }
  return rules;
}
const DOUBLE = String.raw`"(?:\\[^]|[^"\\])*`, SINGLE = String.raw`'(?:\\[^]|[^'\\])*`;
const quotedText = pieceReader(closed => `${closed(DOUBLE, '"')}|${closed(SINGLE, "'")}`);
// The weight of one CSS selector as a single number: ids count 10000, classes 100, elements 1.
export function specificity(selector) {
  let total = 0;
  let rest = quotedText.replace(selector, '').replace(/\\(?:[\da-f]{1,6}\s?|[^\n])/gi, 'x').replace(/\[(?<!\[[^\]]*?\[)[^\]]*\]/g, '.x');
  const inner = /:(not|is|has|matches|-webkit-any|where|nth-child|nth-last-child)\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/i;
  for (let match; (match = rest.match(inner)); rest = rest.replace(inner, ' ')) {
    const name = match[1].toLowerCase(), parts = name.startsWith('nth') ? match[2].split(/\bof\b/i).slice(1).join('of') : match[2];
    if (name.startsWith('nth')) total += 100;
    if (name !== 'where') total += Math.max(0, ...splitCSS(parts, ',').map(specificity));
  }
  const count = pattern => { let found = 0; rest = rest.replace(pattern, () => { found++; return ' '; }); return found; };
  return total + count(/#[^\s>+~.:#[|*]+/g) * 10000 + count(/::[\w-]+/g) + count(/\.[^\s>+~.:#[|*]+/g) * 100 + count(/:[\w-]+(?:\((?<!:[\w-]+\([^)]*?\()[^)]*\))?/g) * 100 + count(/[^\s>+~|*,]+/g);
}

// Escaped signs and quoted texts, #id and [id=...]
const idSigns = pieceReader(closed => String.raw`\\[\da-f]{1,6}\s?|\\[^\n]|${closed(DOUBLE, '"')}|${closed(SINGLE, "'")}|#((?:\\[\da-f]{1,6}\s?|\\[^\n]|[^\s>+~.:#[|*()\\,&])+)|`
  + closed(String.raw`\[\s*id\s*([~|^$*]?)=\s*(${closed(DOUBLE, '"')}|${closed(SINGLE, "'")}|[^\s\]]+(?![^\s\]]))\s*(i?)[^\]]*`, '\\]', String.raw`\[\s*id\s*[~|^$*]?=(?![^\]]*\])`), 'i');
// Lets every rule for an id count for the copies of its element as well, `copies` being a Map of ids to lists of new ids.
// '#a' becomes ':is(#a,#a-2)', which weighs the same and is also right inside of ':not()'. With `asked`, a Set, the new ids
// that rules name are added to it.
export function withCopiedIds(css, copies, asked) {
  const each = ids => { for (const id of ids) asked?.add(id); return ids; };
  const selector = text => idSigns.replace(text, (all, id, sign, quoted, isLoose) => {
    if (id) { const ids = each(copies.get(unescapeCSS(id)) ?? []); return ids.length ? `:is(${[all.trimEnd(), ...ids.map(name => '#' + CSS.escape(name))].join()})` : all; }
    if (!quoted) return all;
    const plain = text => isLoose ? text.toLowerCase() : text, value = plain(unquoted(quoted));
    const matches = name => value && ({ '^': name.startsWith(value), $: name.endsWith(value), '*': name.includes(value), '|': name === value || name.startsWith(value + '-') })[sign] || name === value;
    const ids = each([...copies].flatMap(([name, others]) => matches(plain(name)) ? others : []));
    return ids.length ? `:is(${[all, ...ids.map(name => `[id="${CSS.escape(name)}"]`)].join()})` : all;
  });
  let result = '', from = 0;
  for (let at = 0; at < css.length;) {
    const end = pieceEnd(css, at);
    if (css[at] === ';') { result += css.slice(from, end); from = end; }
    else if (css[at] === '{') {
      const start = css.slice(from, at), isRule = !/^\s*(?:@|--)/.test(start), holdsRules = isRule || /^\s*@(?:media|supports|layer|container|scope|starting-style|(?:-moz-)?document)\b/i.test(start);
      const close = css[end - 1] === '}' ? end - 1 : end;
      result += (isRule || /^\s*@scope\b/i.test(start) ? selector(start) : start) + '{' + (holdsRules ? withCopiedIds(css.slice(at + 1, close), copies, asked) : css.slice(at + 1, close)) + css.slice(close, end);
      from = end;
    }
    at = end;
  }
  return result + css.slice(from);
}

// Limits rules to what lies in elements of a class, so that they do not reach other parts of the page. `:root` becomes the
// elements right below. `renamed` lists new names of ids, as { id: new id }: rules for the old ones count for these too.
// `reused` is the class of the elements that a <use> shows, see reusedInClass(). Rules begin at these and in them as well.
export function limitedCSS(css, className, renamed = [], reused = '') {
  if (renamed.length) {
    const copies = new Map();
    for (const names of renamed) for (const [id, name] of Object.entries(names)) copies.set(id, [...copies.get(id) ?? [], name]);
    return limitedCSS(withCopiedIds(css, copies), className, [], reused);
  }
  const near = `.${className}`;
  // Every selector weighs one class more than before, so all of them stay as they are to each other.
  const limited = selector => {
    const lead = selector.match(/^((?:\\[\s\S]|[^\s>+~\\:([]|:(?!root\b)[\w-]*(?![\w-])|\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])*):root\b/i);
    if (!lead) {
      const own = selector.replace(/:root\b/gi, `${near}>*`);
      return [`${near} ${own}`, ...reused ? [`.${reused} ${own}`, own.replace(/^(?:(?:(?:\\[\s\S]|[\w-]|[^\0-\x7f])+|\*)?\|)?(?:(?:\\[\s\S]|[\w-]|[^\0-\x7f])+|\*)?/, type => `${type}.${reused}`)] : []].join(',');
    }
    const rest = selector.slice(lead[0].length), more = rest.match(/^(?:\\[\s\S]|[^\s>+~\\([]|\((?:[^()]|\([^()]*\))*\)|\[[^\]]*\])*/)[0];
    return `${near}${near}>${lead[1] + more || '*'}${rest.slice(more.length)}`;
  };
  return styleRules(css).map(([start, body]) => {
    if (body === ';') return start + body;
    if (/^@(?:media|supports|layer|container|starting-style|(?:-moz-)?document)\b/i.test(start)) return `${start}{${limitedCSS(body.slice(1, body.endsWith('}') ? -1 : undefined), className, [], reused)}}`;
    if (/^@scope\b/i.test(start)) return start.replace(/^(@scope\s*\()([^)]*)/i, (_, before, limits) => before + splitCSS(limits, ',').map(limited).join(',')) + body;
    if (start[0] === '@') return start + body;
    return [...new Set(splitCSS(start, ','))].map(limited).join(',') + body;
  }).join('\n');
}
const entities = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const read = text => text.replace(/&(?:amp|lt|gt|quot|#39);/g, all => entities[all]), written = text => text.replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char]);
// The ids in a piece of SVG markup as browsers write it.
export const idsOf = markup => [...markup.matchAll(/<[a-z](?<!<[a-z][^>]*?<[a-z])[^>]*>/gi)].flatMap(([tag]) => [...tag.matchAll(/ id="([^"]*)"/g)].map(match => read(match[1])));
// Browsers style the copy that a <use> makes only by the copy itself and what is in it, so a class around it does not count.
// This gives a class to the elements that are reused. Returns the markup as it was if there are none.
export function reusedInClass(markup, className) {
  const wanted = new Set([...markup.matchAll(/<use\b(?<!<use\b[^>]*?<use)[^>]*>/g)].flatMap(([tag]) => [...tag.matchAll(/ (?:xlink:)?href="#([^"]*)"/g)].map(match => match[1])));
  if (!wanted.size) return markup;
  return markup.replace(/<[a-z](?<!<[a-z][^>]*?<[a-z])[^>]*>/gi, tag => {
    if (!wanted.has(tag.match(/ id="([^"]*)"/)?.[1])) return tag;
    return / class="/.test(tag) ? tag.replace(/ class="/, all => all + className + ' ') : tag.replace(/^<[^\s/>]+/, name => `${name} class="${className}"`);
  });
}
// Gives elements in such markup other ids, `names` being { id: new id }, and adapts what refers to them.
export function withOtherIds(markup, names) {
  const to = id => Object.hasOwn(names, id) ? names[id] : id;
  return markup.replace(/<[a-z](?<!<[a-z][^>]*?<[a-z])[^>]*>/gi, tag => tag.replace(/(?<![\w:-])([\w:-]+)="([^"]*)"/g, (all, key, value) => {
    let next = read(value);
    if (key === 'id') next = to(next);
    else if (/^(?:xlink:)?href$/.test(key)) next = next[0] === '#' ? '#' + to(next.slice(1)) : next;
    else if (/^aria-(?:labelledby|describedby|details|controls|owns|flowto|activedescendant)$/.test(key)) next = next.split(/\s+/).map(to).join(' ');
    else if (key === 'begin' || key === 'end') next = next.replace(/(?=[^\s;+-])(?:(?=\.)|(?<![^\s;+.-][^;.]*?))([^\s;+-][^;.]*)\.(?=[a-z])/gi, (part, id) => to(id) + '.');
    else if (next.includes('url(')) next = next.replace(/url\((?=\s*["']?#)(?<!url\(\s*#(?:\\.|[^"')\\])*?url\()\s*(?!\s)(["']?)#((?:\\.|[^"')\\])+)(?![^"')\\])\1\s*\)/g, (part, quote, id) => { const name = unescapeCSS(id); return to(name) === name ? part : `url(#${CSS.escape(to(name))})`; });
    return next === read(value) ? all : `${key}="${written(next)}"`;
  }));
}
// Characters that XML does not allow, such as those that come along with text from a PDF. No program opens a file with them.
export const withoutForbidden = text => text.replace(/[^\t\n\r\x20-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '');

function parseSVG(source) {
  const text = withoutForbidden(String(source).replace(/^\uFEFF/, '')).trim();
  const parsed = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = parsed.documentElement;
  if (root.localName === 'svg' && root.namespaceURI === SVG && !parsed.getElementsByTagNameNS('*', 'parsererror').length) return root;
  // Markup copied from a web page may lack the namespace or closing tags. The HTML reader accepts it.
  return new DOMParser().parseFromString(text, 'text/html').querySelector('svg');
}

// What can be seen of a drawing, or changes how it looks
const SEEN = 'path, rect, circle, ellipse, line, polyline, polygon, text, tspan, textPath, image, use, foreignObject, linearGradient, radialGradient, stop, pattern, mask, clipPath, filter, filter > *, marker, symbol, style, animate, animateMotion, animateTransform, set';
// Whether readSVG() can give only a part of a drawing: it is cut off or damaged, or the HTML reader ended it at a tag such as <br> or <b> that
// stands between the shapes, in a text or in front of a gradient.
export function isPartOnly(source) {
  const whole = parseDrawing(source), read = whole && (parseSVG(source) ?? whole);
  const words = root => [...root.querySelectorAll('text')].reduce((sum, { textContent }) => sum + textContent.replace(/\s+/g, '').length, 0);
  return !whole || whole.querySelectorAll(SEEN).length > read.querySelectorAll(SEEN).length || words(whole) > words(read);
}

// Parts of selectors that look at the address of a link, up to the name of the attribute. Quoted texts and escaped
// characters come first, to pass over them.
const linkParts = /\\[\s\S]|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|:(?:(?:-webkit-)?any-)?link(?![\w-])|\[\s*(?:([\w*-]*)\|)?href\s*(?=[\]=~|^$*])/gi;
const linkMark = 'data-link-rule';
// The elements that such a part matches, or null when the browser cannot read it. querySelectorAll() knows no prefixes.
function linkedNodes(source, part, prefix, css) {
  try {
    if (part.startsWith(':')) return [...source.querySelectorAll('a[*|href]')];
    if (!prefix || prefix === '*') return [...source.querySelectorAll(part)];
    const space = css.match(new RegExp(`@namespace\\s+${prefix}\\s+(?:url\\(\\s*)?["']?([^"')\\s;]+)`, 'i'))?.[1];
    if (!space) return null;
    const plain = part.replace(/^\[\s*[\w-]+\|/, '['), probe = source.ownerDocument.createElementNS(SVG, 'a');
    return [...source.querySelectorAll('[*|href]')].filter(node => {
      if (!node.hasAttributeNS(space, 'href')) return false;
      probe.setAttribute('href', node.getAttributeNS(space, 'href'));
      return probe.matches(plain);
    });
  } catch { return null; }
}
// Links lose their address and browsers do not match :link in pictures. So the elements that such a part of a selector
// matches get a mark, and the selector looks for the mark, which weighs the same.
function markLinks(source, sheets) {
  const parts = new Map(), marks = new Map();
  for (const [style, sheet] of sheets) {
    let css = '', at = 0;
    for (let match; (linkParts.lastIndex = at, match = linkParts.exec(sheet.css));) {
      const [start, prefix = ''] = match, bracket = start[0] === '[';
      const end = bracket ? pieceEnd(sheet.css, match.index) : linkParts.lastIndex, part = sheet.css.slice(match.index, end);
      // A bracket that is never closed takes in all the rest.
      if (bracket && end === sheet.css.length) break;
      let text = part;
      if (bracket || start[0] === ':') {
        const key = prefix && prefix !== '*' ? part + sheet.css.match(/@namespace[^;]*/gi) : part;
        if (!parts.has(key)) {
          const nodes = linkedNodes(source, part, prefix, sheet.css);
          parts.set(key, nodes && parts.size + 1);
          for (const node of nodes ?? []) marks.set(node, [...marks.get(node) ?? [], parts.size]);
        }
        if (parts.get(key)) text = `[${linkMark}~="${parts.get(key)}"]`;
      }
      css += sheet.css.slice(at, match.index) + text;
      at = end;
    }
    sheets.set(style, { ...sheet, css: css + sheet.css.slice(at) });
  }
  return marks;
}
// Works off a function* in one go. inTurns() does it in short turns that let the page do other things in between.
function inOneGo(steps) {
  for (;;) { const { done, value } = steps.next(); if (done) return value; }
}
// Rebuilds a tree without namespace prefixes, editor data and links that leave the file. It works through a list
// and does not call itself, because files with thousands of nested groups exist.
const copyTree = (...input) => inOneGo(copySteps(...input));
function* copySteps(source, target, context) {
  const sheets = context.sheets = new Map([...source.getElementsByTagNameNS(SVG, 'style')].map(node => [node, cleanCSS(node.textContent)]));
  // Rules that count positions or look at neighbours need something in the place of every element that is left out.
  const counted = context.counted = [...sheets.values()].some(({ css }) => /:(?:nth|first|last|only)-|:empty|[+~]/i.test(css));
  context.marks = markLinks(source, sheets);
  const root = copyElement(source, target, context);
  const open = [[source, root]];
  for (let next; (next = open.pop());) {
    const [node, copy] = next;
    for (const child of node.childNodes) {
      yield;
      if (child.nodeType === 3 || child.nodeType === 4) copy.append(target.createTextNode(child.data));
      else if (child.nodeType === 1) {
        const inner = child.namespaceURI === SVG ? copyElement(child, target, context) : null;
        if (inner) {
          copy.append(inner);
          if (inner.localName !== 'style') open.push([child, inner]);
        } else if (counted && copy.localName !== 'switch') copy.append(target.createElementNS(SVG, 'metadata'));
      }
    }
  }
  return root;
}
// Copies one element with its attributes. Only a style block is copied with its contents.
function copyElement(node, target, { removed, still, depth, sheets, marks }) {
  const name = node.localName;
  if (name === 'script') { removed.add('scripts'); return null; }
  if (/^foreignobject$/i.test(name)) { removed.add('embedded HTML'); return null; }
  if (name === 'metadata' || still && animations.has(name)) return null;
  const copy = target.createElementNS(SVG, name);
  for (const { namespaceURI: space, localName, name: full, value } of node.attributes) {
    if (/^on/i.test(localName)) { removed.add('scripts'); continue; }
    if (space && space !== XLINK && space !== XML || full.startsWith('xmlns') || !space && full.includes(':')) continue;
    let clean = value;
    if (localName === 'href') {
      clean = embedded(value.trim(), /^(image|feImage)$/.test(name), { removed, still, depth });
      if (clean === null && name === 'a') {
        // A link stays as an element without a target, so that its position and colors still apply to what is in it.
        // A picture has no links, so nothing is missing there.
        if (!still && !depth && value.trim()) removed.add('link addresses');
        continue;
      }
      if (clean === null) { removed.add(name === 'image' || name === 'feImage' ? 'pictures from outside the file' : 'links to other files'); continue; }
    } else if (localName === 'style' || !space && value.includes('(') || value.includes('\\')) {
      const result = cleanCSS(value);
      if (result.removed) {
        removed.add('links to other files');
        if (localName !== 'style') continue;
      }
      if (localName === 'style') clean = result.css;
    }
    if (animations.has(name) && localName === 'attributeName' && /^(?:.*:)?href$|(?:^|:)on/i.test(value.trim())) return null;
    if (space === XLINK) copy.setAttributeNS(XLINK, 'xlink:' + localName, clean);
    else if (space === XML) copy.setAttributeNS(XML, 'xml:' + localName, clean);
    else copy.setAttributeNS(null, full, clean);
  }
  if (name === 'style') {
    const type = node.getAttribute('type');
    if (type && !/^text\/css\b/i.test(type.trim())) return null;
    const result = sheets.get(node);
    if (result.removed) removed.add('links to other files');
    copy.textContent = result.css.trim();
    return copy.textContent ? copy : null;
  }
  if (marks.has(node)) copy.setAttributeNS(null, linkMark, marks.get(node).join(' '));
  return copy;
}
// Returns the link when it stays inside the file, or null.
function embedded(link, picture, { removed, still, depth }) {
  if (link.startsWith('#')) return link;
  if (!picture || !/^data:image\//i.test(link)) return null;
  const comma = link.indexOf(',');
  if (comma < 0) return null;
  if (!/^data:image\/svg/i.test(link)) return link;
  if (depth > 3) return null;
  try {
    const body = /;\s*base64\s*$/i.test(link.slice(0, comma)) ? decodedSVG(Uint8Array.from(atob(decodeURIComponent(link.slice(comma + 1)).replace(/\s/g, '')), char => char.charCodeAt(0))) : decodeURIComponent(link.slice(comma + 1));
    const inner = parseSVG(body);
    const doc = document.implementation.createDocument(SVG, 'svg');
    return 'data:image/svg+xml,' + encodeURIComponent(new XMLSerializer().serializeToString(copyTree(inner, doc, { removed, still, depth: depth + 1 })));
  } catch { return null; }
}
// Counts what the browser has to draw: { size, levels } with every reused shape as often as it is used.
function drawingLoad(root) {
  const byId = new Map([...root.querySelectorAll('[id]')].map(node => [node.id, node]));
  const partsOf = node => {
    const target = node.localName === 'use' && byId.get((node.getAttribute('href') ?? node.getAttributeNS(XLINK, 'href') ?? '').slice(1));
    return target ? [...node.children, target] : [...node.children];
  };
  // Every element is met twice: first its parts are put on the list, then their sizes are added up.
  const sizes = new Map(), levels = new Map(), added = new Set(), open = [root];
  while (open.length) {
    const node = open.at(-1), parts = partsOf(node);
    if (!sizes.has(node)) {
      sizes.set(node, 0);
      for (const part of parts) if (!sizes.has(part)) open.push(part);
    } else {
      open.pop();
      if (!added.has(node)) {
        sizes.set(node, parts.reduce((total, part) => total + sizes.get(part), 1));
        levels.set(node, parts.reduce((most, part) => Math.max(most, levels.get(part) ?? 0), 0) + 1);
      }
      added.add(node);
    }
  }
  return { size: sizes.get(root), levels: levels.get(root) };
}
// Takes out groups that change nothing, and merges a group that only moves another group with it. A group that is shown
// again elsewhere or animated from there keeps the transform that it has.
function mergeGroups(root) {
  const named = new Set([...root.querySelectorAll('[*|href]')].map(node => linkIn(node).slice(1)));
  const animated = node => [...node.children].some(child => animations.has(child.localName));
  for (const group of root.querySelectorAll('g')) {
    if (!/^(svg|g)$/.test(group.parentNode.localName) || animated(group)) continue;
    if (group.attributes.length) {
      const child = group.firstElementChild;
      if (group.getAttributeNames().join() !== 'transform' || group.childElementCount !== 1 || child.localName !== 'g' || animated(child) || named.has(child.id)
        || ['style', 'transform-origin', 'transform-box'].some(name => child.hasAttribute(name))) continue;
      const both = [group, child].map(node => `matrix(${matrixOf(node.getAttribute('transform'))})`);
      child.setAttribute('transform', `matrix(${matrixOf(both.join(' '))})`);
    }
    while (group.firstChild) group.before(group.firstChild);
    group.remove();
  }
}
// Shapes that reuse shapes that reuse shapes can grow without limit and freeze the browser. For every level of a drawing
// the browser calls itself: Chromium 156 on Debian crashes with 3000 of them and Chromium 158 on Arch draws 4900. Safari
// leaves out what lies deeper than 512, without an error. Only its engine knows GestureEvent. Vector Studio puts up to
// three groups around the parts of a file.
const isSafari = 'GestureEvent' in globalThis, LEVELS = isSafari ? 500 : 2000;
// Returns the load of a drawing, whose groups are merged when they are too deep.
function lighter(root) {
  const load = drawingLoad(root);
  if (load.levels <= LEVELS || root.querySelector('style')) return load;
  mergeGroups(root);
  return drawingLoad(root);
}
function checkLoad(root) {
  const { size, levels } = lighter(root);
  if (size > 1000000) throw new Error('This SVG reuses its shapes more than a million times, which is too much for a browser to draw.');
  if (levels > LEVELS) throw new Error(`This SVG has ${levels} levels of elements inside each other. ${isSafari ? 'Safari leaves out what lies deeper than 512, so it was not opened. Chrome and Firefox draw up to 2000.' : `Browsers can crash when they draw more than ${LEVELS}, so it was not opened.`}`);
}
const moreAttributes = listed(`from to requiredextensions limitingconeangle pointsatx pointsaty pointsatz fr marker font cursor side calcmode unicode-bidi
  white-space text-overflow glyph-orientation-vertical glyph-orientation-horizontal enable-background mix-blend-mode isolation inline-size
  font-kerning font-feature-settings font-variation-settings line-height text-align`);

const named = document => [...document.childNodes].some(node => node.nodeType === 7 && node.target === 'xml-stylesheet') ? ['linked style sheets'] : [];
// Returns { markup, removed }: clean SVG text and plain names for what had to be left out. `still` also drops animations.
export async function readSVG(source, { still = false } = {}) {
  const parsed = parseSVG(source);
  if (!parsed) throw new Error('Enter a valid SVG document.');
  const { default: purifier } = await import('dompurify');
  const removed = new Set(named(parsed.ownerDocument));
  const target = document.implementation.createDocument(SVG, 'svg');
  const context = { removed, still, depth: 0 };
  const copy = copyTree(parsed, target, context);
  // Safari copies no more than 1024 levels, so the purifier would get only a part.
  if (isSafari) lighter(copy);
  const cleaner = context.counted ? purifier(window) : purifier;
  if (context.counted) cleaner.addHook('uponSanitizeElement', (node, { tagName, allowedTags }) => {
    if (node.nodeType === 1 && node.namespaceURI === SVG && !allowedTags[tagName]) node.before(node.ownerDocument.createElementNS(SVG, 'metadata'));
  });
  const body = cleaner.sanitize(copy, {
    USE_PROFILES: { svg: true, svgFilters: true },
    ADD_TAGS: ['use', 'style', 'metadata', ...[...animations].map(name => name.toLowerCase())],
    ADD_ATTR: moreAttributes,
    ADD_DATA_URI_TAGS: ['image', 'feimage'],
    FORBID_TAGS: ['foreignobject', 'script'],
    FORBID_ATTR: ['src', 'srcset', 'xml:base'],
    KEEP_CONTENT: false,
    SANITIZE_DOM: false, // The result is a file and never part of this page, so ids such as "title" do no harm.
    RETURN_DOM: true,
  });
  const root = body.firstElementChild;
  if (root?.localName !== 'svg') throw new Error('Enter a valid SVG document.');
  checkLoad(root);
  if ([...root.querySelectorAll('*')].some(node => node.hasAttributeNS(XLINK, 'href'))) root.setAttributeNS('http://www.w3.org/2000/xmlns/', 'xmlns:xlink', XLINK);
  return { markup: withoutForbidden(new XMLSerializer().serializeToString(root)), removed: [...removed] };
}
const LENGTH = /^\s*\+?(\d+(?:\.\d*)?|\.\d+)(e[+-]?\d+)?(px|pt|pc|in|cm|mm|q|r?em|r?ex|ch)?\s*$/i;
const viewSize = root => (root.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number).slice(2);
// Without a width and height in the file, browsers draw an SVG at the size of the canvas, so that parts cut from it are
// wrong. This gives such markup the size of its viewBox. Small ones, such as icons of 24 × 24, get the size at which
// browsers show them, as large as fits into 300 × 150, and huge ones what fits on a canvas.
export function withSize(markup) {
  const root = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement;
  if (['width', 'height'].some(side => LENGTH.test(root.getAttribute(side)))) return markup;
  const { width, height } = drawingSize({ viewBox: root.getAttribute('viewBox') });
  const scale = Math.min(Math.max(1, Math.min(300 / width, 150 / height)), 8192 / Math.max(width, height), Math.sqrt(64000000 / (width * height)));
  root.setAttribute('width', Math.max(1, Math.round(width * scale)));
  root.setAttribute('height', Math.max(1, Math.round(height * scale)));
  // Whole pixels change the proportions a little. The drawing still has to reach all edges.
  if (!root.hasAttribute('preserveAspectRatio')) root.setAttribute('preserveAspectRatio', 'none');
  return new XMLSerializer().serializeToString(root);
}
// A drawing without a viewBox grows with its area only when it has both a width and a height. This gives other such markup
// a viewBox of the size that the browser reports for it.
export function withViewBox(markup, width, height) {
  const root = new DOMParser().parseFromString(markup, 'image/svg+xml').documentElement, view = viewSize(root);
  if (root.localName !== 'svg' || (view[0] > 0 && view[1] > 0) || ['width', 'height'].every(side => LENGTH.test(root.getAttribute(side)))) return markup;
  for (const [name, value] of Object.entries({ viewBox: `0 0 ${width} ${height}`, width, height })) root.setAttribute(name, value);
  return new XMLSerializer().serializeToString(root);
}

const presentation = new Set(listed(`alignment-baseline baseline-shift clip-path clip-rule color color-interpolation color-interpolation-filters
  color-rendering cursor direction display dominant-baseline fill fill-opacity fill-rule filter flood-color flood-opacity font-family font-size
  font-size-adjust font-stretch font-style font-variant font-weight image-rendering letter-spacing lighting-color marker-end marker-mid marker-start
  mask mask-type opacity overflow paint-order pointer-events shape-rendering stop-color stop-opacity stroke stroke-dasharray stroke-dashoffset
  stroke-linecap stroke-linejoin stroke-miterlimit stroke-opacity stroke-width text-anchor text-decoration text-rendering unicode-bidi vector-effect
  visibility word-spacing writing-mode`));
const shorthands = { font: listed('font-style font-variant font-weight font-stretch font-size font-family'), marker: listed('marker-start marker-mid marker-end') };
const isPlain = (name, value) => presentation.has(name) && !/\bvar\(/.test(value);
const withoutEffect = { 'mix-blend-mode': 'normal', isolation: 'auto', 'text-indent': '0px', 'text-align': 'start', 'text-transform': 'none', 'text-orientation': 'mixed', 'line-height': '' };

// Whether a selector asks for the neighbors of an element, for its position among them or for what is in it.
const asksAround = selector => /[+~]|:(?:nth|first|last|only)-|:has\(/i.test(withoutOpen(selector, '[', ']').replace(/\\[\s\S]|"[^"]*"|'[^']*'|\[[^\]]*\]/g, ''));
const drawnParts = new Set(listed('svg g a switch rect circle ellipse line polyline polygon path text image use'));
const selectorParts = pieceReader(closed => String.raw`:[\w-]+(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))?|${closed(String.raw`\[[^\]]*`, '\\]')}|\\[^]|[^:[\\]+`);
// The elements whose parts have to stay together, so that such a selector still matches the same ones in a part of the
// drawing. What it asks for is left out of the search, because a part could also match by mistake once it stands alone.
function neighborParents(document, selector) {
  if (!asksAround(selector)) return [];
  const root = document.documentElement, steps = [{ sign: ' ', text: '' }], path = [], wanted = [];
  for (let at = 0; at < selector.length;) {
    const code = selector[at] === '\\' && selector.slice(at, at + 8).match(/^\\[\da-f]{1,6}\s?/i), end = code ? at + code[0].length : pieceEnd(selector, at), piece = selector.slice(at, end), last = steps.at(-1);
    at = end;
    if (!/^[\s>+~]$/.test(piece)) last.text += piece;
    else if (last.text) steps.push({ sign: piece.trim() || ' ', text: '' });
    else if (piece.trim()) last.sign = piece;
  }
  for (const { sign, text } of steps) {
    const parts = Array.from(selectorParts.all(text), ([part]) => part), asking = parts.filter(part => part[0] === ':' && asksAround(part));
    // Something like :not(g:first-child rect) can be about any group around the element.
    if (asking.some(part => /^:(?!has\b|nth-)/i.test(part) && /[^\s,(][\s>+~]+[^\s,)]/.test(part.replace(/:nth-[\w-]+\((?<!:nth-[\w-]+\([^)]*?\()[^)]*\)/gi, ':nth').replace(/(?:(?<!\s)\s+)?,\s*/g, ',')))) return [root];
    const own = parts.filter(part => !asking.includes(part) && !/^:.*(?:hover|focus|active|target|visited|link)/i.test(part)).join('') || '*';
    path.push(/[+~]/.test(sign) ? path.pop().replace(/[^ >][^]*$/, () => own) : sign + own);
    if (asking.length || /[+~]/.test(sign)) wanted.push({ path: path.join(''), holds: asking.some(part => /:has\(/i.test(part)) });
  }
  try {
    const around = new Set(), found = new Set();
    for (const node of document.querySelectorAll(path.join(''))) for (let outer = node.parentNode; outer && !around.has(outer); outer = outer.parentNode) around.add(outer);
    for (const { path, holds } of wanted) for (const node of document.querySelectorAll(path)) {
      const parent = node === root ? node : node.parentNode;
      if (drawnParts.has(node.localName) && around.has(parent) && (holds || node !== root && parent.children.length > 1)) found.add(parent);
    }
    return [...found];
  } catch { return [root]; }
}

const pointed = ':(?:hover|focus(?:-within|-visible)?|active|target|visited|link|any-link)\\b', isPointed = new RegExp(pointed + '$', 'i'), holding = /^@(?:media|supports|layer|container|starting-style|scope|(?:-moz-)?document)\b/i;
// The rules of a style sheet without any in each other, as [selector, declarations], [start of an at-rule, list of such rules]
// or [other at-rule, its text].
function flatRules(css, around = '') {
  const flat = [], own = [];
  let from = 0;
  const finish = () => { if (own.length) flat.push([around, own.splice(0).join(';')]); };
  for (let at = 0; at < css.length;) {
    const end = pieceEnd(css, at), start = css.slice(from, at).trim();
    if (css[at] === '{') {
      const inner = css.slice(at + 1, css[end - 1] === '}' ? end - 1 : end);
      if (start.startsWith('--')) own.push(`${start}{${inner}}`);
      else {
        finish();
        if (start[0] === '@') flat.push([start, holding.test(start) ? flatRules(inner, around) : `{${inner}}`]);
        else flat.push(...flatRules(inner, !around ? start : splitCSS(start, ',').map(part => part.includes('&') ? part.replaceAll('&', `:is(${around})`) : `:is(${around}) ${part}`).join()));
      }
    } else if (css[at] === ';') { if (start[0] === '@') flat.push([start, ';']); else if (start) own.push(start); }
    if (css[at] === '{' || css[at] === ';') from = end;
    at = end;
  }
  if (around && css.slice(from).trim()) own.push(css.slice(from).trim());
  finish();
  return flat;
}
// Rules about the neighbors of an element do not find what they mean where the element stands alone, as a definition does in
// the picture of one part. This finds it in the whole document. Returns { css, marks }: `marks` has a list of numbers for each
// element that such rules match, or is null when there are none. With these in the attribute `mark` an element looks anywhere as it does in the document, and
// the rules weigh the same. All others in such a place need the attribute as well, without a number. What a <use> shows has
// nothing around it in browsers, so there the rules count as they are.
export function markedRules(css, document, mark) {
  const marks = new Map();
  let number = 0;
  const written = (rules, scopes) => rules.map(([start, body]) => {
    if (Array.isArray(body)) {
      let inside = scopes;
      if (/^@scope/i.test(start)) try { inside = [...document.querySelectorAll(start.match(/^@scope\s*\(((?:[^()]|\((?:[^()]|\([^()]*\))*\))*)\)/i)?.[1] ?? ':root')]; } catch { inside = []; }
      return `${start}{${written(body, inside)}}`;
    }
    if (start[0] === '@') return start + body;
    const selectors = splitCSS(start, ',').flatMap(selector => {
      if (!asksAround(selector)) return selector;
      let own = selector, state = '';
      for (let last; (last = own.slice(-20).match(isPointed)?.[0]); own = own.slice(0, -last.length)) state = last + state;
      const still = own.replace(new RegExp(pointed, 'g'), ':not(_)');
      let nodes;
      try { nodes = new Set((/:scope\b/.test(still) && scopes || [document]).flatMap(scope => [...scope.querySelectorAll(still)])); } catch { return selector; }
      number++;
      for (const node of nodes) marks.set(node, [...marks.get(node) ?? [], number]);
      const weight = specificity(own), pad = ':not(#_)'.repeat(weight / 10000) + ':not(._)'.repeat(weight % 10000 / 100) + ':not(_)'.repeat(weight % 100);
      // Selectors in a scope begin at it, and the root of the document lies outside.
      const place = scopes ? ':where(:scope,:scope *)' : ':where(:root) ';
      return [`${own}:where(:not(:root [${mark}]))${state}`, ...nodes.size ? [`${place}:where([${mark}~="${number}"])${pad}${state}`] : []];
    });
    return `${selectors.join()}{${body}}`;
  }).join('\n');
  const text = written(flatRules(css));
  return { css: text, marks: number ? marks : null };
}

// The rules in a piece of CSS that count only for some screens, for the pointer or in some browsers, with the elements that
// they can change, and as `parents` those whose parts have to stay together for them. `document` has a window here. Without
// a selector that it can read, `nodes` holds the root.
function heldRules(document, css, read) {
  const found = [], sheet = new document.defaultView.CSSStyleSheet();
  try { sheet.replaceSync(css); } catch { return found; }
  const open = [...sheet.cssRules].map(rule => ({ rule, around: '', isLow: false })).reverse();
  while (open.length) {
    const { rule, around, isLow } = open.pop(), kind = rule.cssText.match(/^@[\w-]+/)?.[0].toLowerCase() ?? '';
    // Steps of an animation and pages have rules of their own, for no element.
    if (/keyframes$|^@(?:page|font-)/.test(kind)) continue;
    let own = around;
    if (rule.selectorText) {
      const inner = rule.selectorText;
      own = !around ? inner : inner.includes('&') ? inner.replaceAll('&', `:is(${around})`) : `:is(${around}) ${inner}`;
    }
    if (rule.style && own) {
      const values = new Map(read(rule.style.cssText).map(([name, , important]) => [name, important]));
      if (values.size) for (const selector of splitCSS(own, ',')) {
        let nodes;
        try { nodes = [...document.querySelectorAll(selector.replace(new RegExp(pointed, 'g'), ':not(_)'))]; }
        catch { nodes = [document.documentElement]; }
        // Rules in a layer count less than all others, and more when they are important.
        found.push({ nodes, parents: neighborParents(document, selector), values, weight: specificity(selector), isLow });
      }
    }
    open.push(...[...rule.cssRules ?? []].map(inner => ({ rule: inner, around: own, isLow: isLow || kind === '@layer' })).reverse());
  }
  return found;
}
// Whether two properties set the same thing, such as a shorthand and one of its parts.
const sameProperty = (a, b) => a === b || a === 'all' || b === 'all' || a.startsWith(b + '-') || b.startsWith(a + '-');
const linkIn = node => node.getAttribute('href') ?? node.getAttributeNS(XLINK, 'href') ?? '';
// What a <use> shows is styled as if nothing were around it: '#icons .a' does not reach a shape there that lies in
// <defs id="icons">. For documents with such selectors this returns a copy of each reused element in a place of its own,
// as [{ target, nodes, scope, twins }], for the rules to be matched there too.
const RELATIVE = /[^\s>+~,][\s>+~]+[^\s>+~,]|:(?:root|not|is|where|nth-|first-|last-|only-)/i;
function reusedCopies(document, blocks) {
  const uses = [...document.querySelectorAll('use')];
  if (!uses.length || !blocks.some(block => [...styleRules(block.textContent)].some(([start]) => RELATIVE.test(start.trim())))) return [];
  const targets = new Set(uses.map(node => document.getElementById(linkIn(node).slice(1))).filter(target => target && target !== document.documentElement)), copies = [];
  let room = 50000; // Uses of groups with uses in them could be copied without end.
  for (const target of targets) {
    const nodes = [target, ...target.querySelectorAll('*')];
    if ((room -= nodes.length) < 0) break;
    const scope = document.createDocumentFragment();
    scope.append(target.cloneNode(true));
    copies.push({ target, nodes, scope, twins: [...scope.querySelectorAll('*')] });
  }
  return copies;
}
// Puts those copies into the document that other rules reach than their originals. An original that is only there to be
// reused is replaced. Any other stays, and the copy gets an id of its own. Browsers draw nothing for a <use> that stands in
// what it refers to, also when other <use> elements lie between them. The copies must not change that, so elements that
// reuse each other in a circle get one copy for every way in which the circle can end. Returns the new ids of the copies as
// { id: [new ids] } in a Map. What is in a copy gets new ids only with `isNamed`, when rules stay that can ask for them.
function placeCopies(document, copies, matched, isNamed) {
  const renamed = new Map();
  const rulesOf = node => (matched.get(node) ?? []).map(({ order }) => order).join(), byTarget = new Map(copies.map(copy => [copy.target, copy]));
  const changed = new Set(copies.filter(({ nodes, twins }) => nodes.some((node, i) => rulesOf(node) !== rulesOf(twins[i]))));
  if (!changed.size) return renamed;
  const uses = [...document.querySelectorAll('use')], shown = new Map(uses.map(node => [node, byTarget.get(document.getElementById(linkIn(node).slice(1)))]));
  // What each one shows, and those of them that lead into a circle.
  const shows = new Map(copies.map(copy => [copy, new Set(copy.nodes.map(node => shown.get(node)).filter(Boolean))])), circling = new Set(copies);
  for (let before; before !== circling.size;) {
    before = circling.size;
    for (const copy of [...circling].reverse()) if (![...shows.get(copy)].some(inner => circling.has(inner))) circling.delete(copy);
  }
  const reached = new Map();
  const reachOf = copy => {
    if (!reached.has(copy)) {
      const found = new Set();
      for (const open = circling.has(copy) ? [copy] : []; open.length;) for (const inner of shows.get(open.pop())) if (circling.has(inner) && !found.has(inner)) { found.add(inner); open.push(inner); }
      reached.set(copy, found);
    }
    return reached.get(copy);
  };
  const around = (node, top) => [...circling].filter(({ target }) => target.contains(node) && (!top || top.contains(target)));
  const ids = new Map(), numbers = new Map(), placed = new Set(), open = [];
  let room = 10000;
  // The id to show for a <use> of a target that stands in the elements `outer`.
  const idFor = (copy, outer) => {
    const { target, nodes, twins } = copy, reach = reachOf(copy), ends = outer.filter(other => reach.has(other));
    if (!changed.has(copy) && (![...reach].some(inner => changed.has(inner)) || !ends.length && !around(target.parentNode).some(other => reach.has(other)))) return target.id;
    const key = [target, ...ends.map(end => end.target)].map(node => node.id).join(' ');
    if (ids.has(key)) return ids.get(key);
    let parts = twins;
    if (placed.has(copy)) {
      if ((room -= nodes.length) < 0) return target.id;
      const twin = twins[0].cloneNode(true);
      parts = [twin, ...twin.querySelectorAll('*')];
      parts.forEach((part, i) => { if (matched.has(twins[i])) matched.set(part, matched.get(twins[i]).map(rule => { rule.nodes?.push(part); return { ...rule }; })); });
    }
    placed.add(copy);
    const names = new Map();
    parts.forEach((part, i) => {
      const { id } = nodes[i];
      part.removeAttribute('id');
      if (!id || i && !isNamed) return;
      if (!names.has(id)) {
        let number = numbers.get(id) ?? 2;
        while (document.getElementById(`${id}-${number}`)) number++;
        numbers.set(id, number + 1);
        names.set(id, `${id}-${number}`);
        renamed.set(id, [...renamed.get(id) ?? [], names.get(id)]);
      }
      part.id = names.get(id);
    });
    ids.set(key, parts[0].id);
    const place = document.createElementNS(SVG, 'defs');
    place.append(parts[0]);
    document.documentElement.append(place);
    open.push({ copy, parts, ends });
    return parts[0].id;
  };
  const link = (node, id) => {
    if (id === null) for (const name of ['href', 'xlink:href']) node.removeAttribute(name);
    else if (node.hasAttribute('href')) node.setAttribute('href', '#' + id); else node.setAttributeNS(XLINK, 'xlink:href', '#' + id);
  };
  for (const copy of changed) {
    const { target, twins: [twin] } = copy;
    if (circling.has(copy) || !target.parentNode.closest('defs,symbol') || copies.some(other => other !== copy && (other.target.contains(target) || target.contains(other.target)))) continue;
    target.replaceWith(twin);
    changed.delete(copy);
    open.push({ copy, parts: copy.twins, ends: [] });
  }
  for (const node of uses) if (shown.get(node) && document.contains(node)) {
    const outer = around(node);
    if (!outer.includes(shown.get(node))) link(node, idFor(shown.get(node), outer));
  }
  for (let next; (next = open.pop());) next.parts.forEach((part, i) => {
    const inner = shown.get(next.copy.nodes[i]);
    if (!inner) return;
    const outer = [...new Set([...next.ends, ...around(next.copy.nodes[i], next.copy.target)])];
    link(part, outer.includes(inner) ? null : idFor(inner, outer));
  });
  return renamed;
}
// Turns style blocks and style attributes of a document into plain attributes. Returns the font rules to put back, and
// whether everything could be turned. Hover rules, media queries, animations and variables cannot, and nothing changes
// then. With `partly` everything else is turned, `rest` holds the rules that have to stay in a style block, and
// `changing` the elements that these can change. `together` holds the elements whose parts have to stay together, because
// these rules ask for neighbors.
function* styleSteps(document, partly = false) {
  const blocks = [...document.querySelectorAll('style')];
  const copies = reusedCopies(document, blocks), styled = [document, ...copies.map(({ scope }) => scope)].flatMap(scope => [...scope.querySelectorAll('[style]')]);
  const probe = new CSSStyleSheet();
  probe.insertRule('x{}');
  // The browser reads the values, so that mistakes are dropped as they are on screen. A style attribute of an SVG
  // element accepts lengths without a unit and a style block does not, so each is read in its own way.
  const read = (css, style = probe.cssRules[0].style) => {
    style.cssText = css;
    return declarations(style.cssText).flatMap(([name, value, important]) => (shorthands[name] || [name]).map(part => [part, shorthands[name] ? style.getPropertyValue(part) : value, important]));
  };
  const matched = new Map(), fonts = [], sheet = new CSSStyleSheet(), rest = [], spaces = [];
  const incomplete = { fonts: '', rest: '', complete: false };
  // The rules that stay are { order, css }, and `held` has those of each element.
  const held = new Map(), changing = new Set(), together = new Set();
  let order = 0, namespaces = '';
  const hold = css => { rest.push({ order: ++order, css, namespaces }); };
  for (const block of blocks) {
    const media = block.getAttribute('media')?.trim();
    namespaces = '';
    if (media && !/^(all|screen)$/i.test(media)) {
      if (!partly) return incomplete;
      hold(`@media ${media}{${block.textContent}}`);
      continue;
    }
    // Browsers return the selectors of such a sheet in lower case, which finds no linearGradient. So each rule is read
    // by itself and its selector is taken from the file. Prefixes have to be known to every rule.
    let known = 0;
    for (const [start, body] of styleRules(block.textContent)) {
      yield;
      sheet.replaceSync(namespaces + start + body);
      const rule = sheet.cssRules[known];
      if (!rule) continue;
      if (rule instanceof CSSFontFaceRule) { fonts.push(rule.cssText); continue; }
      if (!(rule instanceof CSSStyleRule)) {
        if (/^@namespace/i.test(rule.cssText) && (partly || rule.prefix || rule.namespaceURI === SVG)) { namespaces += start + body; known++; spaces.push(start + body); continue; }
        if (!partly) return incomplete;
        hold(start + body);
        continue;
      }
      if (rule.cssRules?.length || /:(?!root\b|not\(|is\(|where\(|nth-|first-|last-|only-|empty\b)/i.test(start.replace(/\\[\s\S]|"[^"]*"|'[^']*'/g, ''))) {
        if (!partly) return incomplete;
        hold(start + body);
        continue;
      }
      const values = read(rule.style.cssText);
      for (const selector of splitCSS(start, ',')) {
        const weight = specificity(selector);
        order++;
        // querySelectorAll() knows no namespace prefixes. The browser that shows the file does, so the block stays.
        let nodes;
        try { nodes = [document, ...copies.map(({ scope }) => scope)].flatMap(scope => [...scope.querySelectorAll(selector)]); }
        catch {
          if (!partly) return incomplete;
          hold(selector + body);
          continue;
        }
        const classes = [...selector.matchAll(/\.((?:\\[\da-f]{1,6}\s?|\\[^\n]|[^\s>+~.:#[|*()\\])+)/gi)].map(([, name]) => unescapeCSS(name));
        for (const node of nodes) {
          yield;
          if (!matched.has(node)) matched.set(node, []);
          matched.get(node).push({ weight, order, values, classes, selector, nodes });
        }
      }
    }
  }
  for (const node of styled) {
    yield;
    if (!matched.has(node)) matched.set(node, []);
    matched.get(node).push({ weight: Infinity, order: 0, values: read(node.getAttribute('style'), node.style) });
  }
  const renamed = placeCopies(document, copies, matched, rest.length > 0), asked = new Set();
  const forCopies = css => renamed.size ? withCopiedIds(css, renamed, asked) : css;
  for (const rule of rest) rule.css = forCopies(rule.css);
  for (const { order, css, namespaces } of rest) for (const { nodes, parents, ...rule } of heldRules(document, namespaces + css, read)) {
    for (const parent of parents) together.add(parent);
    for (const node of nodes) { changing.add(node); held.set(node, [...held.get(node) ?? [], { ...rule, order }]); }
  }
  let complete = !rest.length;
  // What an element gets: the last value of every property, and the rule that it comes from.
  const looks = new Map();
  const lookOf = node => {
    if (looks.has(node)) return looks.get(node);
    const rules = matched.get(node).sort((a, b) => a.weight === b.weight ? a.order - b.order : a.weight - b.weight), result = new Map();
    for (const wanted of [false, true]) for (const rule of rules) for (const [name, value, important] of rule.values) if (important === wanted) result.set(name, { value, important, rule });
    if (held.has(node)) looks.set(node, result);
    return result;
  };
  // Every rule in a style block counts more than a plain attribute, and less than a style attribute. So a value that wins
  // over the rules that stay goes into a style attribute, and one that loses into a plain one. A value between two of these
  // rules, or one that has no plain attribute, stays in the block as well. There it is a rule for more elements.
  const wins = ({ important, rule }, { weight, order: at, isLow, important: isHeld }) => important !== isHeld ? important
    : isLow ? !important : rule.weight === weight ? rule.order > at : rule.weight > weight;
  const between = new Set(), waiting = [...held.keys()].filter(node => matched.has(node));
  const against = (node, name) => (held.get(node) ?? []).flatMap(rule => [...rule.values].filter(([other]) => sameProperty(name, other)).map(([, important]) => ({ ...rule, important })));
  while (waiting.length) {
    yield;
    const node = waiting.pop();
    for (const [name, look] of lookOf(node)) {
      const { rule, value, important } = look, others = rule.weight < Infinity ? against(node, name).filter(other => other.from !== rule) : [];
      const beaten = others.filter(other => wins(look, other)).length;
      if (!others.length || beaten === others.length || !beaten && isPlain(name, value)) continue;
      const key = rule.order + ' ' + name;
      if (between.has(key)) continue;
      between.add(key);
      rest.push({ order: rule.order, css: forCopies(`${rule.selector}{${name}:${value}${important ? ' !important' : ''}}`) });
      for (const parent of neighborParents(document, rule.selector)) together.add(parent);
      for (const other of rule.nodes) {
        held.set(other, [...held.get(other) ?? [], { weight: rule.weight, order: rule.order, values: new Map([[name, important]]), from: rule }]);
        waiting.push(other);
      }
    }
  }
  for (const [node, rules] of matched) {
    yield;
    const others = [];
    for (const [name, look] of lookOf(node)) {
      const { value, important, rule } = look, plain = value.replace(/url\("(#[\w.:-]+)"\)/g, 'url($1)');
      const rivals = against(node, name), isAbove = rivals.length && (rule.weight === Infinity || rivals.every(rival => rival.from !== rule && wins(look, rival)));
      if (isAbove) others.push(`${name}:${plain}${important ? ' !important' : ''}`);
      else if (isPlain(name, value)) node.setAttribute(name, plain);
      else if (!rivals.length && (!(name in withoutEffect) || withoutEffect[name] && withoutEffect[name] !== value)) others.push(`${name}:${plain}`);
    }
    if (others.length) { node.setAttribute('style', others.join(';')); complete = false; }
    else node.removeAttribute('style');
    // Class names that did their work go. Others may be used by the page that will show the picture, or by the rest.
    if (!rest.length) node.classList.remove(...rules.flatMap(rule => rule.classes ?? []));
    if (!node.classList.length) node.removeAttribute('class');
  }
  // Such rules count the style blocks of the file as well.
  for (const block of blocks) if (together.size) block.replaceWith(document.createElementNS(SVG, 'metadata')); else block.remove();
  // The new ids of what is in a copy are of no use where no rule asks for them.
  const unasked = new Set(rest.length ? [...renamed.values()].flat().filter(name => !asked.has(name)) : []);
  if (unasked.size) for (const node of document.querySelectorAll('defs [id]')) if (unasked.has(node.id) && node.parentNode.parentNode !== document.documentElement) node.removeAttribute('id');
  const stays = rest.sort((a, b) => a.order - b.order).map(({ css }) => css).join('\n');
  if (complete || partly && !stays.includes(linkMark)) for (const node of document.querySelectorAll(`[${linkMark}]`)) node.removeAttribute(linkMark);
  return { fonts: fonts.join(''), rest: rest.length ? [...new Set(spaces), stays].join('\n') : '', complete, changing, together };
}
function inlineStyles(markup) {
  const document = new DOMParser().parseFromString(markup, 'image/svg+xml');
  if (!document.querySelector('style,[style]')) return { document, fonts: '', complete: true };
  if (/\bvar\(|(?:^|[;{\s])--[\w-]+\s*:/.test(markup)) return { document, fonts: '', complete: false };
  return { document, ...inOneGo(styleSteps(document)) };
}
// Reads an SVG file for a program that works with its elements. `target` is an SVG document, usually in a frame, so that
// the browser can tell sizes and colors. Its root becomes the drawing, without what readSVG() takes out, and with plain
// attributes in place of its styles. `fonts` and `rest` are the style rules that cannot be turned into attributes, for a
// style block, `changing` holds the elements that `rest` can change, and `together` those whose parts have to stay together
// for it. Large files are worked off in short turns, so that the page stays usable.
export async function openSVG(source, target) {
  const parsed = parseSVG(source);
  if (!parsed) throw new Error('Enter a valid SVG document.');
  await new Promise(resolve => setTimeout(resolve));
  const removed = new Set(named(parsed.ownerDocument)), context = { removed, still: false, depth: 0 };
  const root = await inTurns(copySteps(parsed, target, context));
  checkLoad(root);
  target.replaceChild(root, target.documentElement);
  const { fonts, rest, changing = new Set(), together = new Set() } = await inTurns(styleSteps(target, true));
  // Placeholders for elements that were left out, for rules that count elements.
  if (!rest) for (const node of [...root.querySelectorAll('metadata')]) node.remove();
  return { root, removed: [...removed], fonts, rest, changing, together };
}
function deepest(document) {
  const depths = new Map();
  let most = 0;
  for (const node of document.querySelectorAll('*')) {
    const depth = (depths.get(node.parentNode) ?? 0) + 1;
    depths.set(node, depth);
    if (depth > most) most = depth;
  }
  return most;
}

// svgo merges groups with what is in them. These values mean something else after that: sizes and weights that depend on
// the parent, and an opacity or a mask that applies twice.
const dependent = new Set(listed('font-size font-weight letter-spacing word-spacing stroke-width stroke-dasharray stroke-dashoffset'));
const depends = ([name, value]) => /^(?:inherit|unset|revert|revert-layer)$/i.test(value) || dependent.has(name) && /[\d.](?:em|ex|ch|cap|ic|lh|%)|^(?:larger|smaller|bolder|lighter)$/i.test(value);
// svgo does not know that a transform can have an origin of its own.
const hasOrigin = node => node.attributes?.['transform-origin'] != null;
const mergeable = node => ![node, ...node.children].some(hasOrigin) && ![node, ...node.children].some(part => Object.entries(part.attributes ?? {}).some(depends))
  && !(node.children.length === 1 && ['opacity', 'mask'].some(name => node.attributes[name] != null && node.children[0].attributes?.[name] != null));
const carefully = {
  collapseGroups: ({ exit }) => ({ exit: (node, parent) => { if (!Object.keys(node.attributes).length || mergeable(node)) exit(node, parent); } }),
  removeNonInheritableGroupAttrs: ({ enter }) => ({ enter: (node, parent) => { if (!hasOrigin(node)) enter(node, parent); } }),
  moveGroupAttrsToElems: ({ enter }) => ({ enter: (node, parent) => { if (![node, ...node.children].some(hasOrigin)) enter(node, parent); } }),
  // An element with an id may be shown elsewhere as well, where it does not get what this group would have for it.
  moveElemsAttrsToGroup: ({ exit }) => ({ exit: (node, parent) => { if (mergeable(node) && node.children.every(child => child.attributes?.id == null)) exit(node, parent); } }),
  // Takes out attributes that repeat a value of the parent, so it must not see these. It also knows no href on links, and
  // takes transform-origin for inherited. In an element with an id only the values that this element or one below it sets
  // are the same wherever it is shown.
  removeUnknownsAndDefaults: ({ enter, exit }) => {
    const around = [];
    const isElsewhere = name => {
      const from = around.findLastIndex(({ attributes }) => attributes.id != null);
      return from > 0 && presentation.has(name) && !around.slice(from).some(({ attributes }) => attributes[name] != null);
    };
    return {
      enter(node, parent) {
        const kept = Object.entries(node.attributes).filter(entry => depends(entry) || node.name === 'a' && entry[0] === 'href' || entry[0] === 'transform-origin' || isElsewhere(entry[0]));
        for (const [name] of kept) delete node.attributes[name];
        const answer = enter(node, parent);
        Object.assign(node.attributes, Object.fromEntries(kept));
        if (!answer) around.push(node);
        return answer;
      },
      exit(node, parent) { around.pop(); return exit?.(node, parent); },
    };
  },
};
// The matrix of a transform attribute, computed by the browser.
function matrixOf(value) {
  const shape = document.createElementNS(SVG, 'g');
  shape.setAttribute('transform', value ?? '');
  const { a = 1, b = 0, c = 0, d = 1, e = 0, f = 0 } = shape.transform.baseVal.consolidate()?.matrix ?? {};
  return [a, b, c, d, e, f];
}
// svgo gives the product of several transforms only as many digits as the numbers in it have, so matrix(1.5 0 0 1.5 0 0)
// times a rotation comes out turned and scaled wrongly. Where that is visible, the exact product is written instead.
function exactTransforms(node, enter, parent) {
  const before = ['transform', 'gradientTransform', 'patternTransform'].filter(name => node.attributes[name] != null).map(name => [name, node.attributes[name]]);
  const answer = enter(node, parent);
  for (const [name, value] of before) {
    const exact = matrixOf(value), made = matrixOf(node.attributes[name]), size = Math.max(...exact.slice(0, 4).map(Math.abs));
    if (exact.some((number, i) => Math.abs(number - made[i]) > (i < 4 ? size / 5000 : .01))) node.attributes[name] = `matrix(${exact.map((number, i) => Number(i < 4 ? number.toPrecision(6) : number.toFixed(3))).join(' ').replace(/\b0\./g, '.')})`;
  }
  return answer;
}
carefully.convertTransform = ({ enter }) => ({ enter: (node, parent) => exactTransforms(node, enter, parent) });
// svgo works transforms into the numbers of paths as soon as this plugin begins. Those with an origin are hidden from it.
function convertPathData(plugin, root, ...input) {
  const kept = [];
  for (const open = [root]; open.length;) for (const node of open.pop().children) {
    if (node.children) open.push(node);
    if (!hasOrigin(node) || node.attributes.transform == null) continue;
    kept.push([node, node.attributes.transform]);
    delete node.attributes.transform;
  }
  const visitor = plugin.fn(root, ...input);
  for (const [node, transform] of kept) node.attributes.transform = transform;
  return visitor;
}
const carefulPlugins = preset => preset.plugins.map(plugin => plugin.name === 'convertPathData' ? { name: plugin.name, fn: (...input) => convertPathData(plugin, ...input) } : !carefully[plugin.name] ? plugin : { name: plugin.name, fn: (...input) => {
  const visitor = plugin.fn(...input);
  return { ...visitor, element: { ...visitor.element, ...carefully[plugin.name](visitor.element) } };
} });

// Shrinks clean SVG text with svgo. svgo never gets a style block: it becomes extremely slow with some of them.
export async function shrinkSVG(markup) {
  // 'svgo/browser' is a finished bundle that holds older versions of its packages.
  const { builtinPlugins, optimize } = await import('../../node_modules/svgo/lib/svgo.js');
  const { document, fonts, complete } = inlineStyles(markup);
  const blocks = [...document.querySelectorAll('style')].map(block => {
    const { textContent } = block;
    block.textContent = '';
    return textContent;
  });
  const animated = document.querySelector([...animations].join());
  let depth = deepest(document);
  if (depth > 60 && complete && !animated) {
    mergeGroups(document);
    depth = deepest(document);
  }
  const input = new XMLSerializer().serializeToString(document.documentElement);
  // Steps that merge, move or rename elements need to know every style, and compare each element with all its parents.
  // svgo calls itself for every level, so it gets no file with more levels than a browser's call stack can take.
  const small = depth > 800 ? input : optimize(input, complete && !animated && depth <= 60 ? { multipass: true, plugins: carefulPlugins(builtinPlugins.find(({ name }) => name === 'preset-default')) } : { plugins: ['cleanupAttrs', 'convertColors', 'cleanupNumericValues'] }).data;
  if (!fonts && !blocks.length) return small;
  const result = new DOMParser().parseFromString(small, 'image/svg+xml');
  for (const [index, block] of [...result.querySelectorAll('style')].entries()) block.textContent = blocks[index].replace(/\s+/g, ' ');
  if (fonts) {
    const block = result.createElementNS(SVG, 'style');
    block.textContent = fonts;
    result.documentElement.prepend(block);
  }
  return new XMLSerializer().serializeToString(result.documentElement);
}
