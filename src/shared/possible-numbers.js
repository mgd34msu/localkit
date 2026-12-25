// The numbers that a text does not explain, for the tools that hide personal data. Without a word beside it nobody can tell whether 171 2431424 is a
// phone number or two counts, or 10115 a postcode or a price. When the person chooses to hide them all, this finds everything that could be a
// phone number, a card, a postcode or an ID. No page access.
//
//   findPossible(text)   [{ index, text }] in order. What is hidden already has to be \0 there, and what the person keeps, such as a mail
//                        address, \x01.
//
// Only the way it is written shows that a number is something else: a date with day, month and year, a time, an amount with a currency, a percent sign,
// a unit, commas between thousands or one or two decimals, and a size such as 1024x768. Of the others, up to three digits alone stay.
import { cardsAndPhones, findPhones, plainDigits } from './extract-phones.js';

const DAY = '(?:0?[1-9]|[12]\\d|3[01])', MONTH = '(?:0?[1-9]|1[0-2])', YEAR = '(?:1[89]|20)\\d\\d', ALONE = '(?<!\\d[ \\u00a0]?[-./,:]?|[+(#])', END = '(?!\\d|[-./,:]\\d)';
const MONTHS = '(?:jan(?:uary|uar|vier)?|jänner|enero|gennaio|janeiro|feb(?:ruary|ruar|rero|braio)?|févr(?:ier)?|fevereiro|mar(?:ch|s|zo|ço)?|märz|apr(?:il|ile)?|avril|abril|may|mai|mayo|maggio|maio|june?|juni|juin|junio|giugno|junho|july?|juli|juillet|julio|luglio|julho|aug(?:ust)?|août|agosto|sept?(?:ember|embre|iembre)?|settembre|setembro|o[ck]t(?:ober|obre|ubre)?|ottobre|outubro|nov(?:ember|embre|iembre)?|novembro|de[cz](?:ember|embre|iembre)?|déc(?:embre)?|dicembre|diciembre|dezembro)(?!\\p{L})';
const CURRENCY = '(?:[$€£¥￥₹₩₽₺₪₴฿]|(?<!\\p{L})(?:EUR|USD|GBP|CHF|JPY|CNY|SEK|NOK|DKK|PLN|CZK|CAD|AUD|INR|[Ee]uros?|[Dd]ollars?|[Ff]ranken|kr|zł|Kč)(?!\\p{L}))';
const UNIT = '(?:[%‰°]|(?:[kcmµ]?m[²³23]?|km/h|ha|[kmµ]?g|t|[cm]?l|[kMGT]?(?:i?B|bit|Wh?|Hz|V)|kcal|px|pt|m?s|h|min|bytes?|bits?|people|points?|times|Einwohner|Menschen|Personen|Punkte|Stück|personnes|personas)(?![\\p{L}\\p{N}]))';
const NUMBER = "(?:[1-9]\\d{0,2}(?:([ .,'’\\u00a0\\u2009\\u202f])\\d{3})(?:\\1\\d{3}){0,2}|\\d{1,9})(?:[.,]\\d{1,2})?";
const explained = [
  `(?<![\\d:.])(?:[01]?\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:[.,]\\d{1,9})?)?(?![\\d:])(?:Z| ?[+-](?:0\\d|1[0-4]):?[0-5]\\d(?! ?\\d))?`,
  `${ALONE}${YEAR}([-/.])${MONTH}\\1${DAY}${END}`, `${ALONE}(?:${DAY}([-/.])${MONTH}|${MONTH}([-/.])${DAY})(?:\\1|\\2)${YEAR}${END}`,
  `${ALONE}(?:${DAY}(?:st|nd|rd|th|er|\\.)?[ -](?:de |of )?)?(?<!\\p{L})${MONTHS}\\.?,?[ -](?:de )?(?:${DAY}(?:st|nd|rd|th)?,? )?${YEAR}(?!\\d|[ -./,:]\\d)`,
  `${CURRENCY} ?${NUMBER}(?!\\d|[ .,:/()-]\\d)`,
  // 1234 AB is a postcode in the Netherlands, also when it is 1024 MB.
  `${ALONE}(?<!\\p{L})(?![1-9]\\d{3} ?[A-Z]{2}(?!\\p{L}))${NUMBER}[ \\u00a0\\u202f]?(?:${CURRENCY}|${UNIT})`,
  `${ALONE}(?<!\\p{L})[1-9]\\d{0,2}(?:,\\d{3})+(?:\\.\\d{1,2})?(?!\\d|[ .,:/()-]\\d)`, `${ALONE}(?<!\\p{L})(?:0|[1-9]\\d{0,5})[.,]\\d{1,2}(?!\\d|\\p{L}|[ .,:/()-]\\d)`, `${ALONE}(?<!\\p{L})\\d\\.\\d{3,6}(?!\\d|\\p{L}|[ .,:/()-]\\d)`,
  `${ALONE}(?<!\\p{L})\\d{1,5}( ?)[x×]\\1\\d{1,5}(?:\\1[x×]\\1\\d{1,5})?(?![\\d\\p{L}]|[ .,:/()-]\\d)`, `(?<![\\d\\p{L}])(?:\\d{1,3}(?:st|nd|rd|th)|${YEAR}s)(?![\\d\\p{L}])`,
].map((pattern, i) => new RegExp(pattern, i === 3 ? 'giu' : 'gu'));

// Digits with a sign or a gap between them, 171 2431424, 12-34-56, (0)30.12. A comma or full stop with a space behind it ends a sentence or a value.
const row = /[+(]{0,3}\d(?:(?:[\p{Zs}\p{Cf}]{0,2}|\p{Zs}?[\p{Pd}\u2212/()[\]+*~\\_]{1,2}\p{Zs}?|\p{Zs}{0,2}\)\p{Zs}{0,2}|[.,:'’·•])\d)*\)?/gu;
// Letters and digits together, as in C01X00T47, AB-1234 and INV_2024_17
const mixed = /[\p{L}\d]+(?:[-_][\p{L}\d]+)*/gu;
const codes = [
  /(?<![\p{L}\p{N}])(?:[A-Z]{1,2}\d[A-Z\d]? ?\d[A-Z]{2}|[A-Z]\d[A-Z][ -]?\d[A-Z]\d|[A-Z]\d[\dW] ?[A-Z\d]{4}|[1-9]\d{3} ?[A-Z]{2}|[A-Z]{2} ?\d\d ?\d\d ?\d\d ?[A-D])(?![\p{L}\p{N}])/gu, // postcodes in Britain, Canada, Ireland and the Netherlands, and the British insurance number
  /(?<![\p{L}\p{N}.,])\d{3}(?= \p{Lu}\p{Ll}{2})/gu, // 101 Reykjavík
  /(?<![\p{L}\p{N}])#\d[\p{L}\d]*/gu,
  /(?<=(?<!\p{L})(?:id|no|nr|num|number|nummer|numéro|numero|número|n°|№|customer|client|account|acct|member|patient|student|employee|user|case|ticket|order|invoice|policy|passport|licen[cs]e|tax|kunde|konto|mitglied|ausweis|rechnung|auftrag|bestellung|commande|facture|pedido|cliente|cuenta)s?(?:[ _-]?(?:ids?|no|nr|numbers?|nummer|code))?\.?["'’)\]]?[ \t:=#"'’([-]{0,4})(?=[\p{L}_/-]*\d)[\p{L}\d]+(?:[-_/.][\p{L}\d]+)*/giu,
];
const digitsIn = value => value.match(/\d/g)?.length ?? 0;
const isCode = value => { const count = digitsIn(value); return count > 2 && /\p{L}/u.test(value) || count > 1 && value.match(/\d+|\p{L}+/gu).length > 3; };
// Beside something hidden: "[phone] 17" and the (312) in the line above one
const besideHidden = /(?<=\0[\p{Zs}./-]?)\d+|\d+(?=[\p{Zs}./()-]?\0)|(?:[+(]\d+\)?|(?<!\d)0\d+)(?=\s*\0)/gu;

export function findPossible(written) {
  // 𝟎𝟏𝟕𝟏 and other digits that take two characters each
  const text = plainDigits(written).replace(/[\u{10000}-\u{1ffff}]/gu, char => /\p{Nd}/u.test(char) ? '11' : char), marks = new Uint8Array(text.length);
  const mark = (index, length) => marks.fill(1, index, index + length);
  let rest = text;
  for (const pattern of explained) rest = rest.replace(pattern, value => '\x01'.repeat(value.length));
  for (const { index, text: { length } } of [...cardsAndPhones(text), ...findPhones(text)]) {
    // 612 345 678 h: an amount with nine digits and more in the groups of a phone number is one as well.
    if (/\d/.test(rest.slice(index, index + length)) || digitsIn(text.slice(index, index + length)) > 8) mark(index, length);
  }
  for (const { 0: value, index } of rest.matchAll(row)) if (digitsIn(value) > 3) mark(index, value.length);
  for (const { 0: value, index } of rest.matchAll(mixed)) if (isCode(value)) mark(index, value.length);
  for (const pattern of codes) for (const { 0: value, index } of rest.matchAll(pattern)) mark(index, value.length);
  const pieces = [];
  let last = 0;
  const spans = () => {
    const found = [];
    for (let start = marks.indexOf(1); start >= 0;) {
      const stop = marks.indexOf(0, start), end = stop < 0 ? marks.length : stop;
      found.push({ index: start, text: written.slice(start, end) });
      start = marks.indexOf(1, end);
    }
    return found;
  };
  for (const { index, text: { length } } of spans()) { pieces.push(rest.slice(last, index), '\0'.repeat(length)); last = index + length; }
  for (const { 0: value, index } of (pieces.join('') + rest.slice(last)).matchAll(besideHidden)) mark(index, value.length);
  // A bracket that belongs to the text around the number stays.
  return spans().map(({ index, text: value }) => {
    if (value.endsWith(')') && !value.includes('(')) value = value.slice(0, -1);
    return value.startsWith('(') && !value.includes(')') ? { index: index + 1, text: value.slice(1) } : { index, text: value };
  });
}

export const hiddenNote = (count, marker) => `${count === 1 ? 'One uncertain number was' : `${count ? count.toLocaleString('en') : 'No'} uncertain numbers were`} ${count ? `hidden as ${marker}` : 'found'}. Full dates, times, amounts with a currency or unit, and numbers of up to three digits stay.`;
