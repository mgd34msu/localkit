// What TeX needs and says: which file is the main one, a safe name for it, what is missing according to a log,
// and that log in plain words. The collections are the ones of texlyre-busytex 1.4.1. No page access.
import { chosenEncoding, decodeChosen, isUtf8, readText } from './decode.js';

const HERE = 'under “Open .tex files and dependencies”';
const LIBERTINE = 'add \\usepackage{libertine} to the preamble';
const OWN_FONT = 'open a font file that has them together with the document and choose it with \\usepackage{fontspec} and \\setmainfont{its file name}';
// Files that come with TeX. Others, such as pictures, chapters and .bib files, come from the user.
const FROM_TEX = /(\.(cls|sty|def|fd|clo|cfg|ldf|bst|bbx|cbx|lbx|tfm|lua|enc|pfb)|\.code\.tex)$/i;
const greekOrCyrillic = character => /[\p{Script=Greek}\p{Script=Cyrillic}]/u.test(character);
const LOST = '\ufffd'; // stands for bytes that are no character in the encoding of a file
const codePoint = code => 'U+' + code.toString(16).toUpperCase().padStart(4, '0');

// Files of a dropped folder keep their paths, so that \input{chapters/one} finds them.
export const pathOf = file => file.webkitRelativePath || file.name;
export const nameIn = path => path.slice(path.lastIndexOf('/') + 1);
// The main file is main.tex, else a .tex file with a \documentclass, else one with \begin{document}. A .ltx file
// comes next, since it is often read by the .tex file, and after it the first .tex file. In a folder, the files
// closest to its top count first.
const DOCUMENT_CLASS = /^[^%\n]*\\documentclass\b/m, DOCUMENT_BEGIN = /^[^%\n]*\\begin\s*\{document\}/m;
export async function mainFile(files) {
  const depth = file => pathOf(file).split('/').length;
  const sources = files.filter(file => /\.(tex|ltx)$/i.test(file.name)).sort((a, b) => depth(a) - depth(b));
  const tex = sources.filter(file => /\.tex$/i.test(file.name)), ltx = sources.filter(file => !tex.includes(file));
  const main = list => list.find(file => /^main\./i.test(nameIn(pathOf(file))));
  if (main(tex) || sources.length < 2) return main(tex) || sources[0];
  const content = new Map();
  for (const file of sources) content.set(file, await readText(file));
  const holding = (list, command) => list.find(file => command.test(content.get(file)));
  // A .ltx file with only a preamble is one that the document reads.
  return holding(tex, DOCUMENT_CLASS) || holding(tex, DOCUMENT_BEGIN)
    || main(ltx.filter(file => holding([file], DOCUMENT_CLASS))) || holding(ltx, DOCUMENT_BEGIN) || holding(ltx, DOCUMENT_CLASS)
    || tex[0] || sources[0];
}

// Commands that make pdfLaTeX read files in another encoding than UTF-8. Of several options the last one counts.
const INPUT_OPTIONS = [/\[(?<!\[[^\]]*?\[)([^\]]*)\]\s*\{[^{}]*\binputen[cx]\b[^{}]*\}/g, /\\PassOptionsToPackage\s*\{([^{}]*)\}\s*\{\s*inputen[cx]\s*\}/g];
const otherInput = text => /\\inputencoding\s*\{(?!\s*utf8)/.test(text) || INPUT_OPTIONS.flatMap(pattern => [...text.matchAll(pattern)]).some(([, options]) => {
  const parts = options.split(/\butf8\w*/);
  return parts.length === 1 || /\b(?:latin\d|ansinew|applemac|macce|cp\d|koi8)/.test(parts.at(-1));
});
const unicodeInput = text => /\\XeTeX(?:input|default)encoding|\{luainputenc\}/.test(text);
// Returns { contents, note }: what TeX gets for each .tex and .ltx file of a project. TeX expects UTF-8, so a file in another
// encoding is turned into it, unless the project says itself how pdfLaTeX has to read such files, which a style file or a
// class may do as well. Then its bytes stay as they are.
export async function texSources(files, engine) {
  const contents = new Map(), other = [];
  const sources = files.filter(file => /\.(?:tex|ltx)$/i.test(file.name));
  for (const file of sources) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isUtf8(bytes) && !chosenEncoding(file)) contents.set(file, new TextDecoder().decode(bytes)); else other.push({ file, bytes, ...decodeChosen(file, bytes) });
  }
  const states = text => (engine === 'pdfLaTeX' ? otherInput : unicodeInput)(text.replace(/(?<!\\)%.*/g, ''));
  let stated = [...contents.values(), ...other.map(({ text }) => text)].some(states);
  if (other.length && !stated) for (const file of files) {
    if (sources.includes(file)) continue;
    const bytes = new Uint8Array(await file.arrayBuffer());
    // Pictures, fonts and PDF files hold zero bytes, text does not.
    if (!bytes.includes(0) && states(new TextDecoder().decode(bytes))) { stated = true; break; }
  }
  for (const { file, bytes, text } of other) contents.set(file, stated ? bytes : text);
  const read = stated ? [] : other.flatMap(({ file, encoding, label, lost }) => {
    const name = nameIn(pathOf(file)), one = lost === 1;
    return [encoding !== 'utf-8' && `${name} is not in UTF-8 and was read as ${label}.`,
      lost && `${name} has ${one ? 'a place that is not' : `${lost} places that are not`} ${label}. ${one ? 'It was' : 'They were'} read as ${LOST}. Correct ${one ? 'it' : 'them'} in the file and save it as UTF-8.`];
  }).filter(Boolean);
  return { contents, note: read.join(' ') };
}

// TeX takes some characters in the name of the main file for commands or options, and its scripts take ".tex"
// inside a name for the ending. Returns the name to compile under. `others` are the names of the files beside the
// main file: the main file is written as .tex under the returned name, so none of them may have it.
export function jobName(name, others = []) {
  let job = name.replace(/[%~"\\\p{Cc}]|\^\^|\.(?=tex)/gu, '-').replace(/ {2,}/g, ' ').replace(/^[-&{.|=\s]+/, '') || 'main';
  while (others.includes(job + '.tex')) job += '-1';
  return job;
}

// The log without the line breaks that TeX puts after 79 characters.
const unwrap = log => String(log || '').replace(/^(.{79})\r?\n/gm, '$1');

export function missingFiles(log) {
  const found = unwrap(log).matchAll(/^! .*?[Ff]ile `(?<![Ff]ile `[^'\n]*?[Ff]ile `)([^'\n]+)' not found|^! I can't find file `([^'\n]+)'|^! Unable to load picture or PDF file '([^'\n]+)'|^I couldn't open (?:style|database) file (\S+)|ERROR - Cannot find '([^'\n]+)'|^!pdfTeX error: [^\n]*?\(file (?<!\(file [^)\n]*?\(file )([^)\n]+)\): cannot open /gm);
  return [...new Set([...found].map(match => match.slice(1).find(Boolean)))];
}
// The files that a larger collection may hold, each as a list of names of which one would do. `own` are the
// user's file names. The Cyrillic and Greek encodings are in no collection.
export function wantedFiles(log, own = []) {
  const text = unwrap(log);
  const wanted = missingFiles(text).filter(name => FROM_TEX.test(name) && !own.includes(name) && !/^((t2[abc]|x2|lgr)enc)\.def$/i.test(name)).map(name => [name]);
  const each = (pattern, names) => { for (const match of text.matchAll(pattern)) wanted.push(names(match[1])); };
  each(/The font "([^"\n]+)" cannot be found/g, name => [name, name + '.otf', name + '.ttf']);
  each(/=(?<!=\S[^\n]*?=)(\S+)(?!\S)[^\n]*not loadable: Metric \(TFM\) file/g, name => [name + '.tfm']);
  each(/Could not locate a virtual\/physical font for TFM "([^"\n]+)"/g, name => [name + '.tfm']);
  each(/did not find the tikz library '([^'\n]+)'/g, name => [`tikzlibrary${name}.code.tex`, `pgflibrary${name}.code.tex`]);
  each(/Error: Style '([^'\n]+)' not found/g, name => [name + '.bbx', name + '.cbx']);
  return wanted;
}

// babel has only English .ldf files here. Its other languages work through provide=*, under these names.
const BABEL_NAMES = { ngerman: 'german', naustrian: 'austrian', nswissgerman: 'swissgerman', germanb: 'german', francais: 'french', frenchb: 'french', russianb: 'russian', ukraineb: 'ukrainian', brazil: 'brazilian', portuges: 'portuguese' };

// One or two sentences on why a compilation failed, or '' if the log holds no error that is known here.
export function explainTeXError(log, { packages = 'Automatic' } = {}) {
  const text = unwrap(log);
  const limited = packages === 'Basic' || packages === 'Recommended';
  const collection = limited ? ' Set Package collection to Automatic.' : '';
  const unicode = text.match(/Error: Unicode character (?<!Error: Unicode character [^\n]*?Error: Unicode character )[^\n]*?\(U\+([0-9A-F]+)\)/);
  if (unicode) {
    const code = parseInt(unicode[1], 16), character = String.fromCodePoint(code);
    if (character === LOST) return `The document has a ${LOST} where a character could not be read, and TeX cannot set that sign. Correct the place in the .tex file.`;
    return `pdfLaTeX cannot set the character ${character} (${codePoint(code)}). Choose XeLaTeX or LuaLaTeX and ${greekOrCyrillic(character) ? LIBERTINE : OWN_FONT}.${collection}`;
  }
  if (/Encoding file `(t2[abc]|x2|lgr)enc\.def' not found/i.test(text)) return `pdfLaTeX has no Cyrillic or Greek fonts here. Remove the fontenc line, choose XeLaTeX or LuaLaTeX and ${LIBERTINE}.${collection}`;
  const language = text.match(/Package babel Error: (?:Unknown option [`']([^'\n]{1,1000})'|'([^'\n]{1,1000})' not valid with the)/);
  if (language) {
    const typed = language[1] || language[2], name = BABEL_NAMES[typed] || typed;
    const script = /^(russian|ukrainian|bulgarian|serbian\w*|belarusian|macedonian|greek|ancientgreek|polytonicgreek)$/.test(name);
    return `babel has no “${typed}” option here. Write \\usepackage[${name},provide=*]{babel}${script ? `, choose XeLaTeX or LuaLaTeX and ${LIBERTINE}` : ''}.${script ? collection : ''}`;
  }
  // pdfLaTeX and LuaLaTeX need a program to turn EPS into PDF, which cannot run here.
  if (/Unknown graphics extension: \.e?ps\b/i.test(text)) return epsAdvice('the picture');
  const font = text.match(/The font "([^"\n]+)" cannot be found/);
  if (font) return `TeX could not find the font “${font[1]}”. Open its file together with the document ${HERE} and name the file in the document, or use a font that is included: \\usepackage{libertine}.${collection}`;
  const files = missingFiles(text);
  if (files.length) {
    const name = files[0];
    const eps = name.match(/^(.+?)(?:-eps-converted-to\.pdf|\.eps)$/i);
    if (eps) return epsAdvice(eps[1] + '.eps');
    // XeTeX says this of a file that it has but cannot read.
    if (text.includes(`! Unable to load picture or PDF file '${name}'`)) return `TeX could not read the picture ${name}. Check that it is open with the document and is not damaged.`;
    if (!FROM_TEX.test(name)) return `TeX could not find ${name}. Open it together with the document ${HERE}.`;
    if (limited) return `TeX could not find ${name} in the ${packages} collection. Set Package collection to Automatic.`;
    return `TeX could not find ${name}. The TeX collections in LocalKit do not have it. Open it together with the document ${HERE}.`;
  }
  const metrics = text.match(/=(?<!=\S[^\n]*?=)(\S+)(?!\S)[^\n]*not loadable: Metric \(TFM\) file|Could not locate a virtual\/physical font for TFM "([^"\n]+)"/);
  if (metrics) return `A font that this document needs (${metrics[1] || metrics[2]}) is not included here.${collection || ' Use another font.'}`;
  // LuaLaTeX names the file that it cannot read, and the part of it that gave up.
  const [, unread, reason] = text.match(/^! error: +\(file (?:\.\/)?([^)\n]+)\) \([^)\n]*\): *(.+?)\.?$/m) || [];
  if (unread) return /\.(?:png|jpe?g|jp2|jb2|jbig2|pdf)$/i.test(unread) ? unusable(unread) : `TeX could not use the file ${unread}: ${reason}.`;
  const error = text.match(/^! (?!\s*==>|Emergency stop)(.+)$/m);
  if (!error) return explainStop(text);
  const at = text.slice(error.index).match(/^l\.(\d+) ?(.*)$/m);
  return `TeX stopped${at ? ' at line ' + at[1] : ''}: ${error[1].trim()}${at?.[2].trim() ? ` The line reads: ${at[2].trim()}` : ''}`;
}

const unusable = name => `TeX could not use the picture ${name}. Save it again as PNG, JPEG or PDF.`;
const epsAdvice = name => `TeX cannot use EPS pictures here. Convert ${name} to PDF or PNG, include that file and open it together with the document.`;

// Failures without a line that starts with "! " and names the cause.
function explainStop(text) {
  // pdfTeX writes its own errors without the space.
  const [, file, message] = text.match(/^!pdfTeX error: \S+ (?:\(file (?:\.\/)?([^)\n]+)\): )?(.+?)\.?$/m) || [];
  if (message) return file ? `TeX could not use the file ${file}: ${message}.` : `pdfTeX stopped: ${message}.`;
  if (/^\*\*\* \(job aborted, no legal \\end found\)/m.test(text)) return 'The document ends without \\end{document}.';
  // XeLaTeX leaves pictures to its second program, which names the one it cannot use.
  const picture = text.match(/^xdvipdfmx:fatal: Image inclusion failed for "([^"\n]+)"/m);
  if (picture) return /\.e?ps$/i.test(picture[1]) ? epsAdvice(picture[1]) : unusable(picture[1]);
  if (/^No pages of output\.|\(pdf backend\): no pages of output\./m.test(text)) return 'The document has no content, so TeX made no page.';
  // The engine itself gave up, for example on a picture that it cannot read.
  return /^Exception during compilation:/.test(text) ? 'The TeX engine stopped working. A damaged picture or font file can cause this.' : '';
}

// The note for a PDF that was made although something was missing: TeX and BibTeX only say so in the log.
export const missingNote = (log, settings) => [missingFileNote(log, settings), missingCharacterNote(log, settings)].filter(Boolean).join(' ');
function missingFileNote(log, settings) {
  const names = missingFiles(log);
  return names.length ? `${explainTeXError(log, settings)} The PDF was made without it.` : '';
}
function missingCharacterNote(log, { packages = 'Automatic' } = {}) {
  const codes = new Set(), text = unwrap(log);
  for (const [, code] of text.matchAll(/Missing character: There is no [^\n]{0,40}?\(U\+([0-9A-F]+)\)/g)) codes.add(parseInt(code, 16));
  // Zero width spaces and other marks without a shape are no loss.
  const lost = codes.delete(LOST.codePointAt(0)) ? `The PDF leaves out ${LOST}, which stands where a character could not be read. Correct the place in the .tex file.` : '';
  const characters = [...codes].map(code => String.fromCodePoint(code)).filter(character => !/\p{Cf}/u.test(character));
  if (lost) return [lost, characters.length && leftOutNote(characters, packages)].filter(Boolean).join(' ');
  if (!characters.length) return /Missing character: There is no \^\^/.test(text) ? 'The PDF leaves out characters that its font does not have. The log names them.' : '';
  return leftOutNote(characters, packages);
}
function leftOutNote(characters, packages) {
  const shown = characters.slice(0, 20).join(' ') + (characters.length > 20 ? ' …' : '');
  const advice = characters.every(greekOrCyrillic) ? LIBERTINE : OWN_FONT;
  const collection = advice === LIBERTINE && (packages === 'Basic' || packages === 'Recommended') ? ' Set Package collection to Automatic.' : '';
  return `The PDF leaves out ${characters.length === 1 ? 'a character' : `${characters.length} characters`} that its font does not have: ${shown}. To get ${characters.length === 1 ? 'it' : 'them'}, ${advice}.${collection}`;
}
