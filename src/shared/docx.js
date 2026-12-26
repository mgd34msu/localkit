// Turns Markdown into the parts of a Word document. Works without a browser.
import { splitFrontmatter } from './frontmatter.js';
import { lexMarkdown } from './long-words.js';
import { withoutOpenTags } from './pieces.js';

// Characters that XML 1.0 forbids would make Word refuse the file. Vertical tabs and form feeds end a line in Word and in PDF text.
const FORBIDDEN = /[\0-\x08\x0E-\x1F\uFFFE\uFFFF]|\p{Cs}/gu;
export const xmlText = value => String(value).replace(FORBIDDEN, '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', euro: '€', times: '×', deg: '°', middot: '·', bull: '•', larr: '←', rarr: '→' };
function decodeEntities(value) {
  return value.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z][a-z\d]*));/gi, (whole, decimal, hex, word) => {
    if (word) {
      if (typeof DOMParser === 'undefined') return named[word] ?? whole;
      return new DOMParser().parseFromString(whole, 'text/html').documentElement.textContent;
    }
    const code = decimal ? Number(decimal) : Number.parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '\uFFFD';
  });
}
const MARKUP = /<!--[\s\S]*?(?:-->|$)|<[!?][^>]*>|<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)|<(\/?)([a-z][\w:-]*)([^"'>]*(?:(?:"[^"]*"|'[^']*')[^"'>]*)*)>/gi;
const OWN_LINE = /^(?:address|article|aside|blockquote|center|dd|details|div|dl|dt|figcaption|figure|footer|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|summary|table|tr|ul)$/;
function attribute(tag, name) {
  for (const [, key, a, b, c] of tag.matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g)) if (key.toLowerCase() === name) return decodeEntities(a ?? b ?? c ?? '').trim();
  return '';
}
// Splits HTML into { text } with entities, { tag: 'a', close } and so on. Comments, scripts and styles are left out.
function* htmlParts(html) {
  let from = 0;
  for (const match of withoutOpenTags(html).matchAll(MARKUP)) {
    if (match.index > from) yield { text: html.slice(from, match.index) };
    from = match.index + match[0].length;
    if (match[3]) yield { tag: match[3].toLowerCase(), close: match[2] === '/', rest: html.slice(from - 1 - match[4].length, from - 1) };
  }
  if (from < html.length) yield { text: html.slice(from) };
}
const pictureWords = (words, address) => /^data:/i.test(address) ? words || 'Picture' : words && address ? `${words} (${address})` : words || address;

function run(value, { bold, italic, strike, code, link, size } = {}) {
  const props = [
    link ? '<w:rStyle w:val="Hyperlink"/>' : '', code ? '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>' : '',
    bold ? '<w:b/>' : '', italic ? '<w:i/>' : '', strike ? '<w:strike/>' : '', size ? `<w:sz w:val="${size}"/>` : '',
  ].join('');
  const content = value.split(/([\n\t\v\f])/).map(part => part === '\t' ? '<w:tab/>' : /^[\n\v\f]$/.test(part) ? '<w:br/>' : part && xmlText(part) ? `<w:t xml:space="preserve">${xmlText(part)}</w:t>` : '').join('');
  return content ? `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ''}${content}</w:r>` : '';
}
function paragraph(content, { style = '', indent = 0, hanging = 0, align = '', rule = false } = {}) {
  const props = [
    style ? `<w:pStyle w:val="${style}"/>` : '', rule ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr>' : '',
    indent ? `<w:ind w:left="${indent}"${hanging ? ` w:hanging="${hanging}"` : ''}/>` : '', align ? `<w:jc w:val="${align}"/>` : '',
  ].join('');
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${content}</w:p>`;
}

// Returns { files: { path: XML }, paragraphs }.
export async function markdownToDocx(source) {
  const { marked } = await import('marked');
  const links = [], out = [];
  let paragraphs = 0;
  const push = (content, options) => { out.push(paragraph(content, options)); paragraphs++; };
  const linkTo = address => {
    const target = address.startsWith('//') ? 'https:' + address : address;
    return /^(?:https?|mailto|tel):/i.test(target) && URL.canParse(target) ? 'link' + links.push(new URL(target).href) : '';
  };
  const hyperlink = (id, content) => content && `<w:hyperlink r:id="${id}">${content}</w:hyperlink>`;
  // Word cannot follow an address inside the Markdown's folder, so it stands behind the words.
  const aside = (address, words) => !address || address === words.trim() || /^(?:#|data:|javascript:)/i.test(address) ? '' : ` (${address})`;

  // HTML arrives one tag at a time, so an open <a> is remembered until its end, which may be in a later paragraph.
  let anchor = null;
  function write(value, format = {}) {
    if (anchor) anchor.words += value;
    return anchor?.id && !format.link ? hyperlink(anchor.id, run(value, { ...format, link: true })) : run(value, format);
  }
  function htmlTag({ tag, close, rest }, format) {
    if (tag === 'a') {
      const ended = anchor, address = close ? '' : attribute(rest, 'href');
      anchor = address ? { id: linkTo(address), address, words: '' } : null;
      return ended?.words.trim() && !ended.id ? run(aside(ended.address, ended.words), format) : '';
    }
    if (close) return '';
    if (tag === 'img') return write(pictureWords(attribute(rest, 'alt'), attribute(rest, 'src') || attribute(rest, 'srcset').split(/[\s,]/)[0]), format);
    if (/^(?:audio|video|source|iframe|embed)$/.test(tag)) {
      const address = attribute(rest, 'src'), id = !anchor && linkTo(address);
      if (/^data:/i.test(address)) return '';
      return id ? hyperlink(id, run(address, { ...format, link: true })) : write(address, format);
    }
    return '';
  }
  const inlineHtml = (html, format) => [...htmlParts(html)].map(part => part.text !== undefined ? write(decodeEntities(part.text), format)
    : part.tag === 'br' || part.close && OWN_LINE.test(part.tag) ? write('\n', format) : htmlTag(part, format)).join('');
  function blockHtml(html) {
    let content = '', gap = '', pre = false;
    const put = made => { if (made) { content += (content && run(gap)) + made; gap = ''; } };
    for (const part of htmlParts(html.replace(/(<pre\b(?<!<pre\b[^>]*?<pre)[^>]*>)\r?\n|\r?\n(<\/pre\s*>)/gi, '$1$2'))) {
      if (part.text !== undefined) {
        if (pre) { put(write(decodeEntities(part.text))); continue; }
        const words = part.text.replace(/[ \t\r\n\f]+/g, ' ');
        if (words.startsWith(' ')) gap ||= ' ';
        put(write(decodeEntities(words.replace(/^ | $/g, ''))));
        if (words.endsWith(' ')) gap ||= ' ';
      } else if (part.tag === 'br') gap = gap.replace(/[ \t]/g, '') + '\n';
      else if (OWN_LINE.test(part.tag)) { gap = gap.replace(/[ \t]/g, '') || '\n'; if (part.tag === 'pre') pre = !part.close; }
      else if (part.close && /^t[dh]$/.test(part.tag)) gap = gap.replaceAll(' ', '') + '\t';
      else put(htmlTag(part));
    }
    return content;
  }

  function inline(tokens = [], format = {}) {
    return tokens.map(token => {
      switch (token.type) {
        case 'strong': return inline(token.tokens, { ...format, bold: true });
        case 'em': return inline(token.tokens, { ...format, italic: true });
        case 'del': return inline(token.tokens, { ...format, strike: true });
        case 'codespan': return write(token.text.replaceAll('\n', ' '), { ...format, code: true });
        case 'br': return write('\n', format);
        case 'checkbox': return run(token.checked ? '☑ ' : '☐ ', format);
        case 'escape': return write(token.text, format);
        case 'image': return write(pictureWords(token.text, token.href), format);
        case 'link': {
          const id = linkTo(token.href);
          return id ? hyperlink(id, inline(token.tokens, { ...format, link: true })) : inline(token.tokens, format) + run(aside(token.href, token.text), format);
        }
        case 'html': return inlineHtml(token.text, format);
        default: return token.tokens ? inline(token.tokens, format) : write(decodeEntities(token.text ?? token.raw ?? '').replace(/(?<![ \r])[ \r]*\n/g, ' '), format);
      }
    }).join('');
  }
  function blocks(tokens, at = {}) {
    for (const token of tokens) {
      switch (token.type) {
        case 'space': case 'def': break;
        case 'heading': push(inline(token.tokens, { bold: true, size: Math.max(22, 40 - token.depth * 4) }), { ...at, style: 'Heading' + token.depth }); break;
        case 'code': for (const line of token.text.split('\n')) push(run(line, { code: true }), { ...at, style: 'Code' }); break;
        case 'hr': push('', { rule: true }); break;
        case 'blockquote': blocks(token.tokens, { ...at, indent: (at.indent || 0) + 480, style: 'Quote' }); break;
        case 'html': { const content = blockHtml(token.text); if (content) push(content, at); break; }
        case 'list': token.items.forEach((item, i) => {
          const indent = (at.indent || 0) + 360, marker = token.ordered ? `${Number(token.start) + i}.` : '•';
          const parts = item.tokens.filter(part => part.type !== 'space'), lead = parts[0]?.type === 'checkbox' ? [parts.shift()] : [];
          if (['text', 'paragraph'].includes(parts[0]?.type)) { const first = parts.shift(); lead.push(...(first.tokens || [first])); }
          push(run(marker + '\t') + inline(lead), { indent, hanging: 360 });
          blocks(parts, { indent });
        }); break;
        case 'table': {
          const rows = [token.header, ...token.rows];
          out.push(`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid>${token.header.map(() => '<w:gridCol/>').join('')}</w:tblGrid>${rows.map((row, y) =>
            `<w:tr>${y ? '' : '<w:trPr><w:tblHeader/></w:trPr>'}${row.map((cell, x) => { paragraphs++; return `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${paragraph(inline(cell.tokens, y ? {} : { bold: true }), { align: token.align[x] || '' })}</w:tc>`; }).join('')}</w:tr>`).join('')}</w:tbl>`, '<w:p/>');
          break;
        }
        default: push(token.tokens ? inline(token.tokens) : inline([token]), at);
      }
    }
  }
  const [, body] = await splitFrontmatter(source);
  blocks(lexMarkdown(marked.Lexer, body.replace(/^\uFEFF/, '')));
  if (!out.length) push('');

  const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main', r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', pkg = 'http://schemas.openxmlformats.org/package/2006';
  const type = 'application/vnd.openxmlformats-officedocument.wordprocessingml', head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const style = (id, label, body, kind = 'paragraph') => `<w:style w:type="${kind}" w:styleId="${id}"><w:name w:val="${label}"/>${kind === 'paragraph' ? '<w:basedOn w:val="Normal"/>' : ''}${body}</w:style>`;
  const border = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(side => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`).join('');
  return { paragraphs, files: {
    '[Content_Types].xml': `${head}<Types xmlns="${pkg}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="${type}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${type}.styles+xml"/></Types>`,
    '_rels/.rels': `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${r}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml': `${head}<w:document xmlns:w="${w}" xmlns:r="${r}"><w:body>${out.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    'word/styles.xml': `${head}<w:styles xmlns:w="${w}"><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:spacing w:after="120"/></w:pPr></w:style>${[1, 2, 3, 4, 5, 6].map(level => style('Heading' + level, 'heading ' + level, `<w:next w:val="Normal"/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${level - 1}"/></w:pPr>`)).join('')}${style('Quote', 'Quote', '<w:rPr><w:color w:val="555555"/></w:rPr>')}${style('Code', 'Code', '<w:pPr><w:spacing w:after="0"/></w:pPr><w:rPr><w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/></w:rPr>')}${style('Hyperlink', 'Hyperlink', '<w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr>', 'character')}${style('TableGrid', 'Table Grid', `<w:tblPr><w:tblBorders>${border}</w:tblBorders></w:tblPr>`, 'table')}</w:styles>`,
    'word/_rels/document.xml.rels': `${head}<Relationships xmlns="${pkg}/relationships"><Relationship Id="rId1" Type="${r}/styles" Target="styles.xml"/>${links.map((href, i) => `<Relationship Id="link${i + 1}" Type="${r}/hyperlink" Target="${xmlText(href)}" TargetMode="External"/>`).join('')}</Relationships>`,
  } };
}
