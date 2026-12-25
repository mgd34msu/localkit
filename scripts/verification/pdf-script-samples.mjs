// PDF files with text as programs really store it: Arabic and Hebrew drawn letter by letter from the left, letters in two
// signs with their meaning beside them (/ActualText), and radicals in place of Japanese letters. qpdf and Poppler read them.
import { pdfFile } from './pdf-samples.mjs';

const utf16 = (text) => Array.from({ length: text.length }, (_, i) => text.charCodeAt(i).toString(16).padStart(4, '0')).join('');
export const stated = (text) => `/Span << /ActualText <FEFF${utf16(text)}> >> BDC`;

// Pages of lines that are read from the left or the right. Every line is a list of words in reading order, and a word is a
// text or { shown, says, tag }: what its signs are called in the font, what the file says it means, and how it says so.
// Every sign is half a letter size wide, and there is a third of one between two words.
export function writtenPdf(pages, { size = 12, more = {} } = {}) {
  const codes = new Map(), code = (char) => { if (!codes.has(char)) codes.set(char, codes.size + 33); return codes.get(char).toString(16).padStart(2, '0'); };
  const named = [], forms = {};
  const isRight = (text) => /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/.test(text);
  const contents = pages.map((lines) => lines.map(({ right = false, words, left = 72, leading = 24 }, row) => {
    const y = 760 - row * leading;
    let x = left;
    // Latin words in an Arabic line follow each other from the left.
    const drawn = right ? words.reduce((list, word) => { const latin = /^[A-Z]/i.test(word) && /^[A-Z]/i.test(list[0]?.at(-1)); if (latin) list[0].push(word); else list.unshift([word]); return list; }, []).flat() : words;
    return drawn.map((word) => {
      const { shown, says, tag = 'inline' } = typeof word === 'string' ? { shown: word } : word;
      const signs = isRight(shown) ? [...shown].reverse() : [shown], marks = [];
      for (const sign of signs) {
        marks.push(`1 0 0 1 ${x.toFixed(2)} ${y} Tm <${[...sign].map(code).join('')}> Tj`);
        x += [...sign].length * size / 2;
      }
      x += size / 3;
      const text = `BT /W ${size} Tf ${marks.join('\n')} ET`;
      if (says === undefined) return text;
      if (tag === 'inline') return `${stated(says)}\n${text}\nEMC`;
      if (tag === 'form') { const name = `Fm${Object.keys(forms).length}`; forms[name] = `${stated(says)}\n${text}\nEMC`; return `/${name} Do`; }
      named.push(says);
      return `/Span /P${named.length - 1} BDC\n${text}\nEMC`;
    }).join('\n');
  }).join('\n'));
  const list = [...codes], count = contents.length, names = Object.keys(forms);
  // A sign that is called "?" has no letter in the font, like the dots that some programs draw apart from their letter.
  const map = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Own def /CMapType 2 def 1 begincodespacerange <00> <FF> endcodespacerange ${list.filter(([char]) => char !== '?').map(([char, n]) => `1 beginbfchar <${n.toString(16)}> <${utf16(char)}> endbfchar`).join('\n')} endcmap end end`;
  return pdfFile({
    1: '<< /Type /Catalog /Pages 2 0 R >>',
    2: `<< /Type /Pages /Count ${count} /Kids [${contents.map((_, i) => `${100 + i} 0 R`).join(' ')}] /MediaBox [0 0 595 842] /Resources 3 0 R >>`,
    3: `<< /Font << /W 4 0 R >> /Properties << ${named.map((says, i) => `/P${i} << /ActualText <FEFF${utf16(says)}> >>`).join(' ')} >> /XObject << ${names.map((name, i) => `/${name} ${50 + i} 0 R`).join(' ')} >> >>`,
    4: `<< /Type /Font /Subtype /TrueType /BaseFont /Helvetica /FirstChar 33 /LastChar ${32 + list.length} /Widths [${list.map(() => 500).join(' ')}] /ToUnicode 5 0 R /Encoding /WinAnsiEncoding >>`,
    5: ['<< >>', map],
    ...Object.fromEntries(names.map((name, i) => [50 + i, ['<< /Type /XObject /Subtype /Form /BBox [0 0 595 842] /Resources 3 0 R >>', forms[name]]])),
    ...Object.fromEntries(contents.map((_, i) => [100 + i, `<< /Type /Page /Parent 2 0 R /Contents ${200 + i} 0 R >>`])),
    ...Object.fromEntries(contents.map((content, i) => [200 + i, ['<< >>', content]])),
    ...more,
  });
}

// Lines that are read from the right and one each from Japanese, French and English. scriptLines is what they say.
export const scriptLines = [
  'مرحبا بالعالم 2024 (اختبار)', 'שלום עולם 1.5.2024 עד 24/12', 'فتح LocalKit Studio الآن', '日本語の本文', 'Name: محمد عبد', 'une fleur office', 'Total 3.50',
];
export const scriptsText = () => writtenPdf([[
  { right: true, words: [{ shown: 'ﻣﺮﺣ?ﺎ', says: 'مرحبا' }, { shown: '?ﺎﻟﻌﺎﻟﻢ', says: 'بالعالم', tag: 'named' }, '2024', { shown: ')ﺎ??ﺎر(', says: '(اختبار)' }] },
  { right: true, words: ['שלום', 'עולם', '1.5.2024', 'עד', '24/12'] },
  { right: true, words: ['فتح', 'LocalKit', 'Studio', { shown: 'ﺍﻵﻥ', says: 'الآن', tag: 'form' }] },
  { words: ['⽇⽊語の⽂⽂'].map((shown) => ({ shown, says: '日本語の本文' })) },
  { words: ['Name:', 'عبد', 'محمد'] },
  { words: ['une', { shown: '?eur', says: 'fleur' }, 'office'] },
  { words: ['Total', '3.50'] },
]]);
