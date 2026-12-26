// Reads the document inside an OpenDocument text file (.odt).
//
//   const { blocks, paragraphs, pictures, comments, deleted, hidden, struck, links } = readOdt(content, styles);   // blocks as in text-blocks.js
//   const { blocks, lost } = readOdt(content, styles, textStyles());   // their texts are marked, see text-styles.js
//
// `content` and `styles` are the parsed content.xml and styles.xml; styles may be missing. Footnotes become [1] in the text
// and are listed at the end. Text boxes follow their paragraph. `struck` counts pieces of
// struck-out text, `links` those links to other files that have no address in a PDF, and `lost` the links to places that the
// document does not have. No page access.
import { hasRight } from './bidi.js';
import { bulletChar, cellText, connectLinks, endPlaces, symbolChar, symbolFont } from './text-blocks.js';
import { linkTarget } from './text-styles.js';
import { roman } from './word-lists.js';

const spaces = {
  'urn:oasis:names:tc:opendocument:xmlns:text:1.0': 'text', 'urn:oasis:names:tc:opendocument:xmlns:office:1.0': 'office', 'urn:oasis:names:tc:opendocument:xmlns:table:1.0': 'table',
  'urn:oasis:names:tc:opendocument:xmlns:drawing:1.0': 'draw', 'urn:oasis:names:tc:opendocument:xmlns:style:1.0': 'style', 'urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0': 'svg',
  'urn:org:documentfoundation:names:experimental:office:xmlns:loext:1.0': 'loext', 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0': 'fo', 'http://www.w3.org/1999/xlink': 'xlink',
};
const uris = Object.fromEntries(Object.entries(spaces).map(([uri, name]) => [name, uri]));
const kindOf = node => (node.nodeType === 1 ? `${spaces[node.namespaceURI] || ''}:${node.localName}` : '');
const read = (node, name) => { const [space, local] = name.split(':'); return node.getAttributeNS(uris[space], local) || ''; };
const all = (root, name) => { const [space, local] = name.split(':'); return root ? Array.from(root.getElementsByTagNameNS(uris[space], local)) : []; };
const whole = (value, otherwise) => (/^\d+$/.test(value) ? Number(value) : otherwise);

// Settings, scripts and the patterns of generated lists.
const skipped = new Set(`office:annotation-end office:binary-data office:event-listeners office:forms office:scripts svg:title svg:desc text:alphabetical-index-source text:bibliography-source
  text:illustration-index-source text:number text:object-index-source text:script text:sequence-decls text:table-index-source text:table-of-content-source text:user-field-decls
  text:user-index-source text:variable-decls style:style table:table-column table:table-source`.split(/\s+/));

const letters = value => { let out = ''; for (; value > 0; value = Math.floor((value - 1) / 26)) out = String.fromCharCode(97 + (value - 1) % 26) + out; return out; };
const formats = {
  a: (count, together) => (together ? letters((count - 1) % 26 + 1).repeat(Math.ceil(count / 26)) : letters(count)), i: count => roman(count),
};
function numbered(count, format, together) {
  if (!format) return '';
  if (format === 'A' || format === 'I') return numbered(count, format.toLowerCase(), together).toUpperCase();
  return formats[format] && count > 0 && count < 4000 ? formats[format](count, together) : String(count).padStart(/^0+1$/.test(format) ? format.length : 0, '0');
}
// The font that text properties name. The name of a declared font can differ from that of its family: Wingdings1 for Wingdings.
const fontIn = (properties, families) => {
  const name = read(properties, 'style:font-name');
  return families.get(name) || name || read(properties, 'fo:font-family') || undefined;
};
// The formatting that text properties name, each undefined if they do not. `rise` is '' for text on the line.
const set = (properties, name, test) => { const value = read(properties, name); return value ? test(value) : undefined; };
const looks = {
  bold: node => set(node, 'fo:font-weight', value => /^(?:bold|[6-9]00)$/.test(value)), italic: node => set(node, 'fo:font-style', value => /^(?:italic|oblique)$/.test(value)),
  strike: node => set(node, 'style:text-line-through-style', value => value !== 'none') ?? set(node, 'style:text-line-through-type', value => value !== 'none'),
  underline: node => set(node, 'style:text-underline-style', value => value !== 'none') ?? set(node, 'style:text-underline-type', value => value !== 'none'),
  rise: node => set(node, 'style:text-position', value => (/^super|^\+?0*[1-9.]/.test(value) ? 'super' : /^sub|^-/.test(value) ? 'sub' : '')),
};
// Whether the properties of a paragraph, a table or a page say that it is read from the right. undefined if they leave it open
const fromRight = node => set(node, 'style:writing-mode', value => (/^rl/.test(value) ? true : /^(?:lr|tb)/.test(value) ? false : undefined));
// The numbering of lists and headings: name of the style => what its levels look like.
function listStyles(documents, families) {
  const found = new Map();
  for (const root of documents) for (const style of [...all(root, 'text:list-style'), ...all(root, 'text:outline-style')]) {
    const levels = [];
    for (const node of Array.from(style.childNodes)) {
      const kind = kindOf(node), level = whole(read(node, 'text:level'), 0);
      if (!level) continue;
      const font = all(node, 'style:text-properties')[0];
      levels[level - 1] = kind === 'text:list-level-style-bullet'
        ? { bullet: bulletChar(read(node, 'text:bullet-char'), (font && fontIn(font, families)) || '') }
        : kind === 'text:list-level-style-image' ? { bullet: '•' }
        : {
          format: read(node, 'style:num-format'), together: read(node, 'style:num-letter-sync') === 'true', before: read(node, 'style:num-prefix'), after: read(node, 'style:num-suffix'),
          pattern: read(node, 'loext:num-list-format'), start: whole(read(node, 'text:start-value'), 1), shown: whole(read(node, 'text:display-levels'), 1),
        };
    }
    found.set(kindOf(style) === 'text:outline-style' ? 'outline' : read(style, 'style:name'), levels);
  }
  return found;
}
function labelOf(levels, counts, level) {
  const own = levels?.[level] || (levels ? { format: '1', before: '', after: '.', start: 1, shown: 1 } : { bullet: '•' });
  if (own.bullet !== undefined) return own.bullet;
  const part = at => { const { format, together, start = 1 } = levels[at] || own; return numbered(counts[at] ?? start, at === level ? own.format : format, together); };
  if (own.pattern) return own.pattern.replace(/%(\d+)%/g, (_, at) => (Number(at) <= level + 1 ? part(Number(at) - 1) : '')).trim();
  if (!own.format) return (own.before + own.after).trim();
  const from = Math.max(0, level + 1 - own.shown);
  return (own.before + Array.from({ length: level + 1 - from }, (_, i) => part(from + i)).filter(Boolean).join('.') + own.after).trim();
}

export function readOdt(content, styles, marks) {
  const documents = [styles, content].filter(Boolean);
  const families = new Map(documents.flatMap(root => all(root, 'style:font-face')).map(face => [read(face, 'style:name'), read(face, 'svg:font-family')]));
  const lists = listStyles(documents, families), styleOf = new Map();
  const pageRight = documents.flatMap(root => all(root, 'style:page-layout-properties')).some(fromRight);
  for (const style of documents.flatMap(root => [...all(root, 'style:style'), ...all(root, 'style:default-style')])) {
    const family = read(style, 'style:family') + ' ', properties = all(style, 'style:text-properties');
    styleOf.set(family + read(style, 'style:name'), {
      parent: family + read(style, 'style:parent-style-name'), list: style.hasAttributeNS(uris.style, 'list-style-name') ? read(style, 'style:list-style-name') : undefined,
      right: [...all(style, 'style:paragraph-properties'), ...all(style, 'style:table-properties')].map(fromRight).find(value => value !== undefined),
      display: properties.map(node => read(node, 'text:display')).find(Boolean), font: properties.map(node => fontIn(node, families)).find(Boolean),
      ...Object.fromEntries(Object.entries(looks).map(([name, look]) => [name, properties.map(look).find(value => value !== undefined)])),
    });
  }
  // What the style of an element says, or the nearest style it is based on that says it.
  const fromStyle = (node, family, what) => {
    const seen = new Set();
    for (let style = styleOf.get(`${family} ${read(node, family === 'table' ? 'table:style-name' : 'text:style-name')}`); style && !seen.has(style); style = styleOf.get(style.parent)) {
      if (style[what] !== undefined) return style[what];
      seen.add(style);
    }
    return undefined;
  };
  // { direction: 'rtl' } for a paragraph or table with Hebrew or Arabic letters that the file reads from the right
  const sideOf = (node, family, text) => (hasRight(text) && (fromStyle(node, family, 'right') ?? styleOf.get(family + ' ')?.right ?? pageRight) ? { direction: 'rtl' } : {});
  // `around` tells whether the text around the element is hidden.
  const isHidden = (node, family, around = false) => { const display = fromStyle(node, family, 'display'); return display ? display === 'none' : around; };
  // The formatting of an element inside text that looks like `outer`
  const lookOf = (node, family, outer) => {
    const own = Object.keys(looks).map(name => [name, fromStyle(node, family, name)]).filter(([, value]) => value !== undefined);
    return own.length ? { ...outer, ...Object.fromEntries(own) } : outer;
  };
  const targets = [];
  const linked = (node, outer, hidden) => {
    const href = read(node, 'xlink:href'), link = linkTarget(href), seen = !hidden && /\S/.test(node.textContent);
    if (seen && link.startsWith('#')) targets.push(link.slice(1));
    if (seen && href && !link && !href.startsWith('#')) counts.links++;
    return link ? { ...outer, link } : outer;
  };
  const marked = (text, look) => (marks ? marks.mark(text, look) : text);
  // Letters and codes of a symbol font as the characters they show. Spaces and letters of other alphabets stay.
  const spelled = (text, font) => {
    const kind = font && symbolFont(font);
    return kind ? text.replace(/[!-~\xa1-\xff\uf000-\uf0ff]/g, char => symbolChar(kind, char.charCodeAt(0) & 255) || '\ufffd') : text;
  };
  // The list style of a paragraph. '' means no numbers.
  const listOfParagraph = node => fromStyle(node, 'paragraph', 'list');
  // A field can hide the paragraph it stands in.
  const hiddenByField = node => all(node, 'text:hidden-paragraph').some(field => {
    if (read(field, 'text:is-hidden') !== 'true') return false;
    let parent = field.parentNode;
    while (!['text:p', 'text:h'].includes(kindOf(parent))) parent = parent.parentNode;
    return parent === node;
  });
  const counts = { paragraphs: 0, pictures: 0, comments: 0, deleted: 0, hidden: 0, struck: 0, links: 0 };
  const notes = [], headings = [], listsById = new Map();
  // `places` holds the names of the bookmarks since the last paragraph, and what else connectLinks() can find.
  let lastList = null, places = [];
  const place = found => { if (marks) places.push(found); };
  // Reads a text of its own: the document, a footnote or a text box. The places around it are not in it.
  const ownText = read => {
    const around = places;
    places = [];
    const blocks = read();
    places = [...around, ...endPlaces(blocks, places)];
    return blocks;
  };

  // The text of a paragraph. White space in the file counts as one space; \x01, \x02 and \x03 stand for the spaces, tabs and
  // line breaks that are written as elements. `boxes` receives the blocks of text boxes. Hidden text can contain visible text.
  function inline(node, boxes, hidden, font, look) {
    let out = '';
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3 || child.nodeType === 4) {
        if (hidden) { if (child.data.trim()) counts.hidden++; continue; }
        if (look.strike && child.data.trim()) counts.struck++;
        out += marked(spelled(child.data, font), look);
        continue;
      }
      const kind = kindOf(child);
      if (!kind || skipped.has(kind)) continue;
      if (kind === 'text:span') out += inline(child, boxes, isHidden(child, 'text', hidden), fromStyle(child, 'text', 'font') || font, lookOf(child, 'text', look));
      else if (kind === 'text:a') out += inline(child, boxes, hidden, font, linked(child, lookOf(child, 'text', look), hidden));
      else if (kind === 'text:bookmark' || kind === 'text:bookmark-start') place(read(child, 'text:name'));
      else if (hidden && (/^text:(?:s|tab|line-break|note)$/.test(kind) || (kind.startsWith('draw:') && kind !== 'draw:a'))) { if (child.textContent.trim()) counts.hidden++; }
      else if (kind === 'text:s') out += '\x01'.repeat(Math.min(10000, whole(read(child, 'text:c'), 1)));
      else if (kind === 'text:tab') out += '\x02';
      else if (kind === 'text:line-break') out += '\x03';
      else if (kind === 'office:annotation') counts.comments++;
      else if (kind === 'text:note') {
        const number = notes.push([]);
        out += marked(`[${number}]`, { ...look, rise: 'super' });
        notes[number - 1] = ownText(() => all(child, 'text:note-body').slice(0, 1).flatMap(body => walk(body)));
      } else if (kind === 'text:ruby') {
        const [base] = all(child, 'text:ruby-base'), [reading] = all(child, 'text:ruby-text');
        const above = reading ? inline(reading, boxes, hidden, font, look) : '';
        out += (base ? inline(base, boxes, hidden, font, look) : '') + (above.trim() ? `(${above})` : '');
      } else if (kind.startsWith('draw:') && kind !== 'draw:a') boxes.push(...drawing(child));
      else out += inline(child, boxes, hidden, font, look);
    }
    return out;
  }
  const finish = text => text.replace(/[ \t\r\n]+/g, ' ').replace(/ ?([\x03]) ?/g, '$1').replace(/^ | $/g, '').replaceAll('\x01', ' ').replaceAll('\x02', '\t').replaceAll('\x03', '\n').replace(/^\n+/, '').trimEnd();
  // Text inside a drawing or a frame. One without text is a picture.
  function drawing(node) {
    const inside = ownText(() => { place({ kind: 'frame', name: read(node, 'draw:name') }); return walk(node, true); });
    if (!inside.length) counts.pictures++;
    return inside;
  }
  function paragraph(node, inList) {
    const heading = kindOf(node) === 'text:h' ? Math.max(1, Math.min(9, whole(read(node, 'text:outline-level'), 1))) : 0;
    if (hiddenByField(node)) { if (node.textContent.trim()) counts.hidden++; return []; }
    const boxes = [], text = finish(inline(node, boxes, isHidden(node, 'paragraph'), fromStyle(node, 'paragraph', 'font'), lookOf(node, 'paragraph', {})));
    let { marker = '', level } = inList;
    if (heading && level === undefined) {
      const levels = lists.get('outline');
      const plain = read(node, 'text:is-list-header') === 'true' || listOfParagraph(node) === '' || !text.trim();
      if (levels && !plain) {
        headings.length = Math.max(headings.length, heading);
        headings[heading - 1] = read(node, 'text:restart-numbering') === 'true' || headings[heading - 1] === undefined ? whole(read(node, 'text:start-value'), levels[heading - 1]?.start ?? 1) : headings[heading - 1] + 1;
        headings.length = heading;
        if (levels[heading - 1]) marker = labelOf(levels, headings, heading - 1);
      }
    }
    if (!text.trim() && !boxes.length) return boxes;
    const ids = places;
    places = [];
    if (!text.trim()) { if (ids.length) boxes[0].ids = [...ids, ...(boxes[0].ids || [])]; return boxes; }
    counts.paragraphs++;
    if (marks && heading) ids.push({ kind: 'outline', name: text, level: heading });
    return [{ text, ...sideOf(node, 'paragraph', text), ...(heading ? { heading } : {}), ...(marker ? { marker } : {}), ...(level !== undefined && !heading ? { level } : {}), ...(ids.length ? { ids } : {}) }, ...boxes];
  }
  function list(node, level, outer) {
    const items = Array.from(node.childNodes).filter(child => ['text:list-item', 'text:list-header'].includes(kindOf(child)));
    const firstParagraph = [...all(node, 'text:p'), ...all(node, 'text:h')][0];
    const style = read(node, 'text:style-name') || outer?.style || (firstParagraph && listOfParagraph(firstParagraph)) || '';
    const levels = lists.get(style);
    const goesOn = read(node, 'text:continue-numbering') === 'true', from = read(node, 'text:continue-list');
    let numbers = outer?.numbers;
    if (!numbers) numbers = [...((from ? listsById.get(from) : goesOn && lastList?.style === style ? lastList.numbers : null) || [])];
    else if (!goesOn) numbers.length = Math.min(numbers.length, level);
    const blocks = [];
    for (const item of items) {
      const start = whole(read(item, 'text:start-value'), 0);
      if (start) numbers[level] = start - 1;
      let marker, first = kindOf(item) === 'text:list-item';
      for (const child of Array.from(item.childNodes)) {
        const kind = kindOf(child);
        if (kind === 'text:list') { blocks.push(...list(child, level + 1, { style, numbers })); continue; }
        if (kind !== 'text:p' && kind !== 'text:h') { blocks.push(...walk(child, false, true)); continue; }
        if (first) {
          numbers[level] = (numbers[level] ?? (levels?.[level]?.start ?? 1) - 1) + 1;
          numbers.length = level + 1;
          marker = labelOf(levels, numbers, level);
        } else marker = '';
        first = false;
        blocks.push(...paragraph(child, { marker, level: Math.min(8, level) }));
      }
    }
    if (!outer) { lastList = { style, numbers }; listsById.set(node.getAttribute('xml:id') || read(node, 'text:id'), numbers); }
    return blocks;
  }
  function table(node) {
    const rows = [], ids = [];
    place({ kind: 'table', name: read(node, 'table:name') });
    const visit = parent => {
      for (const child of Array.from(parent.childNodes)) {
        const kind = kindOf(child);
        if (['table:table-header-rows', 'table:table-rows', 'table:table-row-group'].includes(kind)) visit(child);
        if (kind !== 'table:table-row') continue;
        const cells = [];
        let covered = 0;
        for (const cell of Array.from(child.childNodes)) {
          const type = kindOf(cell), repeated = Math.min(100, whole(read(cell.nodeType === 1 ? cell : child, 'table:number-columns-repeated'), 1));
          if (type === 'table:table-cell') {
            const span = Math.max(1, whole(read(cell, 'table:number-columns-spanned'), 1)), found = walk(cell), text = cellText(found);
            ids.push(...found.flatMap(block => block.ids || []));
            for (let i = 0; i < repeated; i++) cells.push({ text, span, ...(found[0]?.direction ? { direction: 'rtl' } : {}) });
            covered = span - 1;
          } else if (type === 'table:covered-table-cell') {
            for (let i = 0; i < repeated; i++) if (covered) covered--; else cells.push({ text: '', span: 1 });
          }
        }
        if (cells.some(({ text }) => text)) rows.push(cells);
      }
    };
    visit(node);
    return rows.length ? [{ rows, ...sideOf(node, 'table', rows.flat().map(({ text }) => text).join(' ')), ...(ids.length ? { ids } : {}) }] : [];
  }
  // LibreOffice also stores the condition of a section, and whether it hid the section when the file was saved.
  const hiddenSection = node => { const display = read(node, 'text:display'); return display === 'none' || (display === 'condition' && read(node, 'text:is-hidden') === 'true'); };
  // The blocks below an element, in the order of the document. `drawn` is set inside a drawing, where a picture is not counted
  // twice.
  function walk(parent, drawn = false, itself = false) {
    const blocks = [];
    for (const node of itself ? [parent] : Array.from(parent.childNodes)) {
      const kind = kindOf(node);
      if (!kind || skipped.has(kind)) continue;
      if (kind === 'text:p' || kind === 'text:h') blocks.push(...paragraph(node, {}));
      else if (kind === 'text:list') blocks.push(...list(node, 0));
      else if (kind === 'table:table') blocks.push(...table(node));
      else if (kind === 'text:tracked-changes') counts.deleted += all(node, 'text:deletion').length;
      else if (kind === 'office:annotation') counts.comments++;
      else if (kind === 'text:section' && hiddenSection(node)) { if (node.textContent.trim()) counts.hidden++; }
      else if (kind.startsWith('draw:') && !drawn) blocks.push(...drawing(node));
      else if (kind === 'text:section') { place({ kind: 'region', name: read(node, 'text:name') }); blocks.push(...walk(node, drawn)); }
      else blocks.push(...walk(node, drawn));
    }
    return blocks;
  }
  const blocks = ownText(() => walk(all(content, 'office:text')[0] || content.documentElement));
  notes.forEach((found, i) => {
    const [first, ...rest] = found;
    if (!first || first.rows) blocks.push({ text: `[${i + 1}]` }, ...found);
    else blocks.push({ text: `[${i + 1}] ${[first.marker, first.text.trim()].filter(Boolean).join(' ')}`, ...(first.ids ? { ids: first.ids } : {}) }, ...rest);
  });
  return { blocks, ...counts, ...(marks ? { lost: connectLinks(blocks, targets, marks) } : {}) };
}
