// Finds personal data in plain text: account numbers (IBAN), payment cards, mail addresses, US social security numbers,
// phone numbers and IP addresses. One pass for each kind, so that long logs stay fast. Tables of small
// numbers, 07 45 03, take about six times as long as a list of contacts: several seconds for 1 MB. No page access.
//
//   findPersonalData(text)   [{ type, value, start, end }] in order, without overlaps
//   findDoubtful(text, found)   the numbers beside these that could be phone numbers or cards as well
//
// The tool hides things before a text is passed on, so a number that stays readable is worse than one that is replaced in vain:
// - A number written like a card, with the first digits of a card and the right check digit, is one, whatever stands around it.
// - A tab, or three spaces, ends a cell of a table. Cells are judged one by one: what stands next to a phone number never
//   makes it an ordinary number.
// - Ten or eleven digits without any separator are a phone number only with a word such as "phone" next to them or above.
import { addMatches, cardGroups, cardIssuer, dumpStops, fileEnding, findAccountNumbers, findCardCandidates, findCardsAsBefore, findEmails, findIPs, findPhones, hasAccountCheck, hasCheckDigit, isIssued, lengthInFront, readCountry, sharedLength, ssn, withoutDumps, writtenOut } from './extract.js';
import { cardsAndPhones, plainDigits } from './extract-phones.js';
import { NUMBER_WORDS, PHONE_NAMES } from './phone-words.js';

// 078 05 1120 and 078051120 are social security numbers only next to the name of one.
const namedSsn = /(?<=\b(?:ssn|social security(?: (?:number|no|nr))?)\b[^\p{L}\p{N}\n]{1,6}(?:is[ \t]{1,3})?)(?!000|666|9)\d{3} ?(?!00)\d{2} ?(?!0000)\d{4}(?![\p{L}\p{N}])/giu;
const all = (text, pattern) => Array.from(text.matchAll(pattern), match => ({ index: match.index, text: match[0] }));
const findSsns = text => [...all(text, ssn), ...all(text, namedSsn)];
// In a longer row such as 219-09-9999-01, looked for when phone numbers are gone. "part 555-12-3456-7" is something else.
const partNumber = /(?<!\p{L})(?:parts?|sku|serial|items?|articles?|orders?|lot|batch|model|artikel)(?:[ _-]?(?:numbers?|nummer|no|nr))?[^\p{L}\d\n;,|\t]{0,4}$/iu;
const ssnInside = /(?<!\w)(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?!\w)/g;
const findSsnsInside = text => all(text, ssnInside).filter(({ index }) => !partNumber.test(text.slice(Math.max(0, index - 30), index)));

// Words that say that the number behind them is no card and no social security number.
const otherNumber = /(?<!\p{L})(?:orders?|tickets?|invoices?|tracking|parcel|shipment|cases?|ref(?:erence)?|serial|sku|part|item|article|batch|lot|id|uid|isbn|ean|upc|gtin|barcode|imei|imsi|iccid|meid|timestamp|ts|epoch|bytes|size|offset|version|auftrag|bestellung|rechnung|sendung|artikel|commande|facture|pedido|factura)(?:[ _-]?(?:numbers?|nummer|num|no|nr|id|code|#))?["'\]]?[^\p{L}\d\n]{0,5}$/iu;

// Chrome/120.0.0.0 and "version 1.2.3.4" are versions, 192.168.1.20 never is. The word
// stands in the same cell: below the heading "Version" or behind a wide gap, 93.184.216.34 is an address. Behind "release" and "driver" it is one as well.
const versionBefore = /(?:\b(?:version|ver|firmware)(?! {3})[ "':=.]{1,4}|\b(?:chrome|chromium|headlesschrome|crios|edga?|opr|opera|safari|version|firefox|vivaldi|yabrowser|samsungbrowser|electron|brave|trident|applewebkit)\/)$/i;

// Numbers that are written like a phone number or card but are something else: an SSN that was never given out or a part number,
// 2024-000123, 10.0.19041.1234, and a row of small numbers.
const notPhone = /^(?:\d{3}-\d{2}-\d{4}(?:-\d+)?|(?:19|20)\d\d-\d{4,6}|\d{1,3}\.\d{1,3}\.\d{4,5}\.\d+)$/;
const isRow = value => { const sizes = value.split(/\D+/).map(group => group.length); return sizes.length > 5 && new Set(sizes).size > 1; };

// Numbers in programs, drawings and tables: 4294967296, 92-68.5 130, +0400-045, 666 0 640. A number without a country code, a zero
// or brackets in front has to be written like one from North America or another country (see clearLayouts), have hyphens or full
// stops between three or more groups, or stand behind a word such as "phone".
const northAmerican = /^(?:1(?: - |[ .-])?)?[2-9]\d\d(?: - |[ .-])?[2-9]\d\d(?: - |[ .-])?\d{4}$/;
// Next to ten or eleven digits without separators, also in a list: "Phone 3125550147, 4155550132", and behind them: "3125550147 (cell)".
const PHONE_WORDS = `(?:${PHONE_NAMES}|(?<!\\p{L})(?:call|dial|ring|contact|(?:my|his|her|your|our|their|new|home|work|office|direct|text|reach)(?= (?:number|me|us|him|her|them)))(?![\\p{Ll}]))`;
const AND = 'or|and|und|oder|ou|et|o|y|e|en|of|eller|och|og|lub|или|и|або|または|和|或';
// The list may go on in the next lines, but "ID,Phone,Bytes" is a heading.
// "Phone 1:", "tel_2=", "Tel. nr. 2:" and "Mobile (3):" count the numbers of a person, "iPhone 15:" is a model.
const COUNTER = '(?:(?<!i-?phones?)\\.?[ _-]?(?:#|no\\.? ?|nr\\.? ?)?\\(?\\d{1,2}\\)?(?=[^\\p{L}\\d\\n]{0,2}[:=(：]))?';
const announced = new RegExp(`${PHONE_WORDS}${COUNTER}(?:[^\\n\\d]{0,14}(?:[\\d \\t+()./,;&|"'、，；\\\\\\[\\]-]|${AND})*|[^\\n\\d\\t,;|]{0,14}(?:[\\d\\s+()./,;&|"'、，；\\[\\]-]|${AND})*)$`, 'iu');
// What stands between two numbers of a list: "2123 4567 (office), 2123 4568", "555-0147 or 555-0199", '"555-0147", "555-0199"', or the end of a line
const SPACE = '(?:[ \\t\\r\\u00a0]|\\\\{1,3}[nrt])*', NOTE = '(?:[ \\u00a0]?\\([^()\\d\\n]{1,20}\\))?', CLOSING = '(?:\\\\{0,3}["\'”’)\\]]){0,2}', OPENING = '(?:\\\\{0,3}["\'“„‘(\\[]){0,2}';
const EXTENSION = '(?:[ \\u00a0]?(?:(?<=[ \\u00a0])x|#|ext(?:ension)?\\.?|extn\\.?|app(?:arat)?\\.?|durchwahl|dw|poste|int\\.?)[ \\u00a0]?\\d{1,5})?';
const listSign = new RegExp(`^${CLOSING}${EXTENSION}${NOTE}${SPACE}(?:(?:[,;/&|+、，；•·‧・]|(?<= )[-–—](?= )|\\n(?:[ \\t]*[-*•·])?|(?<!\\p{L})(?:${AND}|bzw\\.?|beziehungsweise|resp(?:\\.|ectively)?|sowie|plus)(?!\\p{L}))${SPACE}){1,3}${OPENING}$`, 'iu');
// With a word behind the number or in front of the next one, "555-0147 home, 555-0199 work", or only a gap between them, the next one is
// part of the list if it is written like the one before.
const WORDS = `(?:${SPACE}[\\p{L}\\p{M}][\\p{L}\\p{M}.'’-]{0,15}){0,2}`;
const looseSign = new RegExp(`^${CLOSING}${EXTENSION}(?:${WORDS}${NOTE}(?<=[^\\d\\s]|(?=[ \\u00a0]{2}|[ ]?\\t))(?:[ \\u00a0]{1,8}|[ ]?\\t{1,3}[ ]?)|${WORDS}${NOTE}${SPACE}(?:[,;/&|+、，；•·‧・]|[-–—](?= )|\\n(?:[ \\t\\r]*\\n)?|(?<!\\p{L})(?:${AND}|bzw\\.?)(?!\\p{L}))${SPACE}(?:[-*•·]${SPACE})?${WORDS}:?${SPACE})${OPENING}$`, 'iu');
const phoneBehind = new RegExp(`^["']?[ \\t]{0,3}(?:[([,/–-][ \\t]?(?:home|work|office|private|privat)(?!\\p{L})|[([,/–-]?[ \\t]?${PHONE_NAMES})`, 'iu');
const QUANTITIES = 'scores?|points?|marks?|grades?|results?|sizes?|ports?|col(?:umn)?s?|rows?|lines?|weights?|heights?|widths?|lengths?|depths?|values?|data|series|counts?|totals?|sums?|pages?|years?|steps?|rfcs?|rgb|colou?rs?|lotto|lottery|draw|bytes?|blocks?|sectors?|frames?|[pug]?ids?|temperatures?|speeds?|distances?|prices?|amounts?|offsets?|dimensions?|resolutions?|margins?|padding|coordinates?|samples?|ranges?|items?|levels?|votes?|reps|sets?|laps?|rooms?|slots?|averages?|mean|median|min|max|punkte|werte?|größen?|gewichte?|seiten?|zeilen?|spalten?|summe|zimmer|jahre?';
const phoneHeading = new RegExp(PHONE_WORDS, 'iu');
// "Phone", "Customer phone no." and "Handynummer (privat)" name the numbers below them. "Mobile" may stand above counts as well.
const headingNoise = /[^\p{L}\p{M}]+|(?<!\p{L})(?:home|work|office|business|company|private|personal|main|primary|secondary|other|new|old|my|your|his|her|their|our|customer|client|contact|emergency|direct|day|evening|daytime|mobile|cell|cellular|landline|de|do|da|del|di|du|der|des|la|le|the|of|and|und|et|e|y|or|privat|geschäftlich|dienstlich|büro|arbeit|haupt|notfall|kunde|kunden|kontakt|portable|bureau|domicile|casa|trabajo|trabalho|lavoro|ufficio)(?!\p{L})/giu;
// Read from one name to the next, and each place only once: 手机手机手机 can be divided in very many ways.
const nameEnds = [], namesOnly = name => {
  const letters = [...name], places = [0], reached = new Set([0]);
  for (const letter of letters) places.push(places.at(-1) + letter.length);
  for (const from of reached) for (let to = from + 1; to <= letters.length; to++) if (!reached.has(to)) {
    const part = nameEnds[to] ??= new RegExp(`(?:${PHONE_NAMES}\\p{L}{0,2}|${NUMBER_WORDS}(?!\\p{L})) ?(?<=^[^]{${to}})`, 'iuy');
    part.lastIndex = places[from];
    if (part.test(name)) reached.add(to);
  }
  return letters.length > 0 && reached.has(letters.length);
};
// "Sales phone" and "Test phone no.", but not "calls per phone"
const namesLast = new RegExp(`(?<!(?<!\\p{L})(?:per|by|pro|par|por|with|mit)) (${PHONE_NAMES}\\p{L}{0,2})(?: ?${NUMBER_WORDS}(?!\\p{L}))?$`, 'iu');
const mayCount = /^(?:mobiles?|mobil|mobiel|mobiil|mobitel|m[oòó]vil(?:es)?|telem[oó]ve(?:l|is)|cell?(?:s|ular(?:es|[ei])?|ulaire)?|sms|viber|whats ?app|i-?phone|моб\p{L}*|сот\p{L}*)$/iu;
// "iPhone 15 sizes", "Headphones test", "stem cells" and "Phone calls per day" say something else about the numbers below them.
const noPhoneName = /(?<!\p{L})(?:i-?phones?(?=[^\p{L}]*\p{L}|[^\p{L}]*\d)|(?:head|ear|micro|mega|saxo|xylo|gramo)(?:phone|fon)s?|cells)(?!\p{L})/giu;
const measured = new RegExp(`(?<!\\p{L})(?:${QUANTITIES}|calls|models?|screens?|displays?|sales|sold|users?|subscribers?|subscriptions?|usage|traffic|revenues?|incomes?|turnover|budgets?|spend(?:ing)?|expenses|penetration|minutes|hours|days|months?|per|costs?|tests?|lens(?:es)?|batter(?:y|ies)|cases|units?|stocks?|quantity|qty|shares?|percent|[kmg]b|anrufe|modelle?|verkäufe|verkauft|nutzer|minuten|pro|anzahl|appels|ventes|modèles?|tailles?|nombre|llamadas|ventas|modelos?|tamaños?|chiamate|vendite|modelli|chamadas|vendas)(?!\\p{L})`, 'iu');
// "Phone line", "Phone 24 hours", "Phone user" and "Phone, 2 per person" name phone numbers. "Phone users" are counted, but "Phone (users)" is not.
const besideName = 'lines?|hours|days|rooms?|user|unit|id|(?<!(?:mobile?|cell|cellular) )data|sales(?= team)|max|min|(?:per|pro) person|per user|zimmer|seite|minimum|maximum';
const besidePhone = new RegExp(`(?<!\\p{L})(?:${besideName})(?!\\p{L})`, 'giu'), besidePhoneInNote = new RegExp(`(?<!\\p{L})(?:${besideName}|users|units|ids|pages?|rows?|levels?|slots?)(?!\\p{L})`, 'giu');
const withoutNotes = heading => heading.replace(/\([^()]*\)?|(?<=\p{L}[^,]*), .*$/gu, note => note.replace(besidePhoneInNote, ' ')).replace(besidePhone, ' ');
const phoneWord = new RegExp(`(?:${PHONE_NAMES}${COUNTER}|(?<!\\p{L})(?:call|text|contact|dial|ring|number(?! of)|nr|no))[^\\n\\d]{0,14}$`, 'iu');
// "Tel.", "Telefon (Büro):" and "Phone no." right in front of a number: it is one, however it is written.
const phoneLabel = new RegExp(`${PHONE_NAMES}${COUNTER}[^\\p{L}\\d\\n]{0,4}(?:\\([^()\\d\\n]{1,20}\\)[^\\p{L}\\d\\n]{0,4}|${NUMBER_WORDS}(?!\\p{L})[^\\p{L}\\d\\n]{0,4})?$`, 'iu');
// "Call me at 98 87 76 91"
const called = /(?<!\p{L})(?:call|dial|sms|whatsapp|reach|phone|telefon)(?: (?:me|us|him|her|them|back|now|at|on|or|is|the|number|office|home|work|mobile|cell)){0,4}[^\p{L}\d\n]{0,3}$/iu;
// An area code, the number of a company, and the extension behind a hyphen: 089 123456-0, 089/123 456-12. In China 13800138000-12.
const withExtension = /^1[3-9]\d{9}-\d{1,4}$|^0[1-9]\d{1,4}(?: ?[/-] ?| )\d{2,}(?: \d{2,})*-\d{1,4}$/;
// An area code, and the rest grouped in another way: 0171-123 45 67, 08-123 456 78, 0532 123-45-67. "01-15 10 30 00" is a date and a time.
const withAreaCode = /^(?!0\d-[0-3]\d [0-5]\d(?: ?[0-5]\d){1,2}$)(?=(?:\D*\d){8})0[1-9]\d{0,4}(?:[ .-]| - )(?:\d{5,}|\d{2,4}(?:([ .-])\d{2,}(?:\1\d{2,})*)?)$/;
// Numbers in Russia and Kazakhstan with 8 or 7 in front, 8 (495) 123-45-67, 8 727 250-12-34 and 8 (4852) 12-34-56, in Belarus with 8 and a zero,
// 8 (029) 491-19-11, 8 029 491 19 11 and 8 0162 123456, towns with five digits, 8 (01512) 2-34-56 and 8 49624 23-456, and mobile numbers in Brazil,
// 11 91234-5678.
const withTrunkCode = /^(?:[78](?: ?\([34789]\d\d\) ?|[ -][34789]\d\d[ -])|8(?: ?\(0\d\d\) ?|[ -]0\d\d[ -]))\d{3}[ -]?\d\d[ -]?\d\d$|^8(?: ?\(0\d{3}\) ?| 0\d{3} )(?:\d\d([ -])\d\d\1\d\d|\d{6}|\d{3}[ -]\d{3})$|^[78] ?\([3489]\d{3,4}\) ?\d{1,2}([ -])\d\d\2\d\d$|^(?:8(?: ?\(0(?:1[5-7]|2[1-3])\d\d\) ?|[ -]0(?:1[5-7]|2[1-3])\d\d[ -])|[78](?: ?\([348]\d{4}\) ?|[ -][348]\d{4}[ -]))(?:\d([ -])\d\d\3\d\d|\d\d-\d{3}|\d{5})$|^[1-9]\d 9\d{4}-\d{4}$/;
// A mobile number in Brazil without its area code, 98765-4321, is written like an American postcode with nine digits. Those that begin with a 9 belong to
// the states on the Pacific and stand behind the name of one, a word such as "zip", or beside other postcodes.
const brazilian = /^9\d{4}-\d{4}$/, otherPostcode = /(?<![\d.,-])[0-8]\d{4}-\d{4}(?![\d-])/, postcodeWord = /(?<!\p{L})(?:zip|postal|post ?code|plz|cep)(?!\p{L})/iu;
const pacificState = /(?<!\p{L})(?:CA|OR|WA|AK|HI|GU|AS|MP|FM|MH|PW|AP|[Cc]alif(?:ornia|\.)?|CALIFORNIA|[Oo]regon|OREGON|[Ww]ashington|WASHINGTON|[Aa]laska|ALASKA|[Hh]awai['ʻ’]?i|HAWAII|[Gg]uam|GUAM)[^\p{L}\d]{0,6}$/u;
function isAmericanPostcode(text, index, lines) {
  const before = text.slice(Math.max(0, index - 80), index), after = text.slice(index + 10, index + 200);
  return pacificState.test(before) || postcodeWord.test(sameLine(before)) || otherNumber.test(sameCell(before)) || partNumber.test(sameCell(before)) || quantity.test(sameCell(before)) || unitBehind.test(after)
    || /^[^\p{L}\d]{0,4}(?:USA?|U\.S\.A?\.?|United States)(?!\p{L})/u.test(after) || otherPostcode.test(text.slice(Math.max(0, index - 200), index)) || otherPostcode.test(after) || noPhoneHeading.test(lines.heading(index));
}
const noPhoneHeading = /(?<!\p{L})(?:zip|postal|post ?code|plz|cep|sku|parts?|items?|articles?|artikel|orders?|serial|code|id)(?!\p{L})/iu;
// Turkish: 0 532 123 45 67
const separateZero = /^0 [2-5]\d\d \d{3} \d\d ?\d\d$/;
// 01 44 56 00 00. "01 00 00 00 05" are bytes.
const french = /^0[1-9]([ .-])(?!00)\d\d(?:\1\d\d){3}$/;
// Budapest: 06 1 234 5678
const hungarian = /^06([ -])1\1\d{3}\1\d{4}$/, hungarianStart = /(?<!\d)06([ -])1\1(?=00\d\1\d{4}(?!\d))/y;
// 4294967296 and 2147483647
const isLimit = value => Number.isInteger(Math.log2(Number(value))) || Number.isInteger(Math.log2(Number(value) + 1));
// Hours in a timetable: 0900-1230, 0530-0700 0800
const isTimetable = value => /^(?:[01]\d|2[0-3])[0-5]\d-\d{4}(?:[ -]\d{4})*$/.test(value) && value.split(/\D/).every((time, i, all) => /^(?:[01]\d|2[0-3])[0-5]\d$/.test(time) && (!i || time >= all[i - 1]));

// Rows such as "98 87 76 91 88", "100 200 300" and "8080 8443 9090" are scores, sizes and ports. With spaces between its groups and
// without a zero in front, a number is one of a phone only in the way that a country writes them. The clear layouts are rare among
// other numbers. The vague ones are not, so the words and numbers around them count as well.
const clearLayouts = [
  '(?:1 )?[2-9]\\d\\d \\d{3} \\d{4}', '[2-9]\\d\\d \\d{3} \\d\\d \\d\\d', '1[3-9]\\d \\d{4} \\d{4}', // North America, India, Italy, Greece; Russia, Turkey; China
  '9 \\d{4} \\d{4}', '[4-9]\\d\\d \\d\\d \\d\\d \\d\\d', '[1-9]\\d \\d{3} \\d\\d \\d\\d', '3\\d\\d \\d\\d \\d\\d \\d{3}', '[1-9][1-9] 9\\d{4} \\d{4}', // Chile; Spain; Poland, Switzerland; Italy; Brazil
  // The code of the country without its plus sign
  '33 [1-9](?: \\d\\d){4}', '34 [6-9]\\d\\d(?: \\d{3}){2}', '34 [6-9]\\d\\d(?: \\d\\d){3}', '(?:48|351|420) \\d{3} \\d{3} \\d{3}', '39 3\\d\\d \\d{3} \\d{3,4}', '41 \\d\\d \\d{3} \\d\\d \\d\\d',
  '44 (?:2\\d \\d{4} \\d{4}|1\\d\\d \\d{3} \\d{4}|7\\d{3} \\d{6}|7\\d{3} \\d{3} \\d{3})', '49 (?:1[567]\\d|[2-9]\\d{1,3}) (?:\\d{6,8}|\\d{3} \\d{4,5})', '55 [1-9][1-9] 9\\d{4} \\d{4}', '61 (?:[2378] \\d{4} \\d{4}|4\\d\\d \\d{3} \\d{3})', '86 1[3-9]\\d \\d{4} \\d{4}', '91 [6-9]\\d{4} \\d{5}',
];
const vagueLayouts = [
  '[2-9]\\d\\d \\d{3} \\d{3}', '[2-9]\\d \\d\\d \\d\\d \\d\\d', '[489]\\d\\d \\d\\d \\d{3}', '[1-9][1-9] [2-9]\\d{3} \\d{4}', // Spain, Portugal, Poland, Czechia; Denmark, Norway; Norway; Mexico, Brazil
  '(?:1[38]00|2[2-8]\\d\\d|[6-9]\\d{3}) \\d{3} \\d{3}', '[2-9]\\d \\d{3} \\d{4}', '[2-9]\\d{3} \\d{4}', '[6-9]\\d{4}[ -]\\d{5}', '8[1-9]\\d \\d{4} \\d{3,4}', // Australia, Greece, India; Hungary; Hong Kong, Singapore, Denmark, Norway; India; Indonesia
];
const clearLayout = new RegExp(`^(?:${clearLayouts.join('|')})$`), vagueLayout = new RegExp(`^(?:${vagueLayouts.join('|')})$`);
const layouts = `(?:${[...clearLayouts, ...vagueLayouts].join('|')}|0\\d[\\d ]{6,14}\\d)`;
const twoFours = /^[2-9]\d{3} \d{4}$/, isYear = group => /^(?:19|20)\d\d$/.test(group);
// 64.230.96.149 5616 5520 and 1410 x 3336 5423 are counts and sizes beside an address and a size.
// In "6194 8383 x12" the x stands for an extension.
const besideSize = (text, index, value) => /(?:(?:\.\d{1,3}){3}|\d ?[x×*]) $/.test(text.slice(Math.max(0, index - 14), index)) || /^(?! x\d{1,5}(?![\dx×*]| ?[x×*]))(?: ?[x×*] ?\d)/.test(text.slice(index + value.length, index + value.length + 10));
const isPairs = value => /^\d\d(?: \d\d)+$/.test(value);
const zeros = value => '\0'.repeat(value.length);
const evenSpaces = value => value.replace(/[\u00a0\u2009\u202f]/g, ' ');
const digitsBefore = (text, index) => evenSpaces(text.slice(Math.max(0, index - 80), index)), digitsAfter = (text, index) => evenSpaces(text.slice(index, index + 80));

// 22 33 44 55 is a phone number that is easy to remember, 01 23 45 67 89 one from an example.
const isDoubled = groups => groups.every(group => /^(\d)\1$/.test(group)) || groups.join('') === '0123456789';
// 10 20 30, 512 768 1024 and 1000 1013 1026: round numbers, sizes in a computer, and equal steps.
function isRegular(groups, round = 10, size = 16) {
  const large = groups.filter(group => group.length > 2), numbers = (large.length > 2 ? large : groups).map(Number), step = numbers[1] - numbers[0];
  return numbers.every(number => number % round === 0) || numbers.every(number => number % size === 0) || numbers.length > 2 && step !== 0 && !isDoubled(groups) && numbers.every((number, i) => !i || number - numbers[i - 1] === step);
}
// Phone numbers such as 610 230 450 are common enough. Those of pairs, 20 30 40 50, are not.
const isEven = groups => groups.every(group => group.length < 3) ? isRegular(groups) : isRegular(groups, 100, 64);
const isSorted = numbers => numbers.every((number, i) => !i || number > numbers[i - 1]) || numbers.every((number, i) => !i || number < numbers[i - 1]);
// "Scores", "Room", "Total 2024:" in front, or a unit behind
const quantity = new RegExp(`(?<!\\p{L})(?:${QUANTITIES})(?!\\p{L})[^\\p{L}\\d\\n]{0,4}(?:(?:19|20)\\d\\d[^\\p{L}\\d\\n]{1,3})?$`, 'iu');
const unitBehind = /^ ?(?:[%‰°€£]|(?:[kmµ]g|[kcmµ]m|px|pt|em|[mµn]s|sec|[kMGT]?Hz|[kKMGT]i?B|[kM]?bit|k?W|k?Wh|kcal|bytes?|bits?|EUR|USD|people|points?|times|Einwohner|Punkte|Stück)(?![\p{L}\p{N}]))/u;

// Gaps between the cells of a table are blanked out at the same length. With narrow, two spaces are such a gap as well, unless they
// stand behind an area code: "1  06 12 34 56 78  75001", but not "0171  123 45 67".
const cellGap = /(?<=[\d)])(?:[^\S\n]{2,}|\t)(?=[\d(+])/g;
const splitCells = (text, narrow) => text.replace(cellGap, (gap, index) => gap.length > 2 || gap.includes('\t')
  || narrow && !/(?:^|(?<!\d-)(?<![\d \u00a0]))[ \u00a0]*(?:\+\d{1,3}|\(?0\d{0,4}\)?|\(\d+\))$/.test(text.slice(Math.max(0, index - 12), index)) ? zeros(gap) : gap);

// A line of a list: "- 555-0147 home", "555-0199, work", "1. 0171 1234567", and with a name in front: "Ada 555-0147", "- home: 555-0147"
const BULLET = '^[ \\t]*(?:[-*•·]|\\d{1,2}[.)])?[ \\t]*', NAME = '\\p{L}[\\p{L}\\p{M}.-]*(?: \\p{L}[\\p{L}\\p{M}.-]*)?';
const LISTED = `[+(]?\\d(?=(?:[ ()./-]*\\d){6})[\\d ()./-]*`, listedNumber = new RegExp(`${BULLET}${LISTED}(?:(?:[-–:,][ \\t]|(?<=[ \\t]))\\(?${NAME}\\)?)?[ \\t\\r]*$`, 'u'), namedNumber = new RegExp(`${BULLET}${NAME}:?[ \\t]+${LISTED}[ \\t\\r]*$`, 'u');
const isListed = own => (listedNumber.test(own) || namedNumber.test(own) && !otherNumber.test(own.replace(/\d[\d ()./-]*\s*$/, ''))) && !measured.test(own);
// What stands on the lines above and below a number. source is the text before its cells were split.
function readLines(text, source) {
  const starts = [], rows = [], blocks = [], lists = [];
  const lineAt = index => {
    if (!starts.length) for (let at = 0; ; at++) { starts.push(at); at = text.indexOf('\n', at); if (at < 0) break; }
    let low = 0, high = starts.length - 1;
    while (low < high) { const middle = (low + high + 1) >> 1; if (starts[middle] <= index) low = middle; else high = middle - 1; }
    return low;
  };
  const lineText = (line, from = source) => from.slice(starts[line], Math.min((starts[line + 1] ?? text.length + 1) - 1, starts[line] + 1000));
  const rowOf = line => rows[line] ??= (lineText(line, text).slice(0, 300).match(/(?<![^\s\0|;,:("'])\d+(?:[^\S\n]+\d+)+(?![\p{L}\p{N}_])/gu) ?? [])
    .reduce((best, row) => { const count = row.split(/\s+/).length; return count > best.count ? { count, text: evenSpaces(row) } : best; }, { count: 0 });
  // Where a row begins that is a line of its own, or -1
  const placeOf = (line, row) => lineText(line, text).trimEnd() === row.text ? starts[line] : -1;
  // Where the lines without an empty one between them begin, and the line with words above a list of numbers
  const isEmpty = line => !lineText(line).trim(), hasWords = line => /\p{L}/u.test(lineText(line)) && !isListed(lineText(line));
  const lookUp = (known, line, goesOn) => {
    let at = line;
    while (at > 0 && known[at] === undefined && goesOn(at)) at--;
    const found = known[at] ?? at;
    for (; at <= line; at++) known[at] = found;
    return found;
  };
  // Below "Phone: 555-0147" a line such as "Zip: 90210-1234" is something else.
  const above = line => {
    const top = lookUp(lists, line, i => !hasWords(i) && !isEmpty(i)), found = top < line && !isEmpty(top) ? lineText(top) : '';
    return /\d/.test(found) && namedNumber.test(lineText(line)) ? '' : found;
  };
  const isColumn = own => /[\t;|,]| {2}/.test(own.trim().replace(/[,;]$/, '')) && !/^[^\t;|]*, \p{L}/u.test(isListed(own) ? own : '');
  return {
    // A row of as many numbers that is no phone number shows that all of them are a table.
    inTable(index, share, isOne) {
      const line = lineAt(index), { count } = rowOf(line);
      if (count < 2) return false;
      let same = 0, other = 0;
      for (const direction of [-1, 1]) for (let i = 1; i <= 100; i++) {
        const next = line + direction * i;
        if (next < 0 || next >= starts.length || !rowOf(next).count) break;
        const row = rowOf(next);
        if (row.count !== count) continue;
        if (row.isOne ??= isOne(row.text, placeOf(next, row))) same++; else if (++other > 1 && other >= 200 * share) return true;
      }
      return other > 1 && other >= (same + other) * share;
    },
    // Whether one of the lines beside has a row of nearly the same sizes in the same column
    isLikeNext(index, value) {
      const line = lineAt(index);
      if (index - starts[line] > 1000) return false;
      const sizes = value.split(' ').map(Number), columns = from => lineText(from, text).split(/[\0\t|;,]/), column = text.slice(starts[line], index).split(/[\0\t|;,]/).length - 1;
      return [line - 1, line + 1].some(next => {
        const [row, ...groups] = next >= 0 && next < starts.length && evenSpaces(columns(next)[column] ?? '').match(/(?<![\d.,])(\d{3,4}) (\d{3,4}) (\d{3,4})(?![\d.,])/) || [];
        return Boolean(row) && groups.every((group, i) => group < 4000 && sizes[i] < 4000 && Math.abs(group - sizes[i]) < sizes[i] / 4);
      });
    },
    // The line above a list in which a number stands alone or with a word behind it
    listHeading(index) { const line = lineAt(index); return isColumn(lineText(line)) ? '' : above(line); },
    // The heading of the column in which a number stands, or the line above a list
    heading(index) {
      const line = lineAt(index), own = lineText(line), at = index - starts[line];
      // A comma at the end of the line, as in a list in JSON, is no column.
      if (!isColumn(own)) return above(line);
      const first = lookUp(blocks, line, i => !isEmpty(i - 1)), mark = own.match(/[\t;|]|,(?! )/)?.[0];
      let column;
      for (let i = first; i < line && i < first + 3; i++) {
        const top = lineText(i);
        if (mark) column = top.includes(mark) ? top.split(mark)[own.slice(0, at).split(mark).length - 1] : '';
        // Columns with spaces between them: the words above the number
        else column = / {2}/.test(own) ? Array.from(top.matchAll(/\S+(?: \S+)*/g)).find(({ 0: { length }, index: start }) => start < at + 10 && start + length > at)?.[0] : '';
        if (column?.trim() && /\p{L}/u.test(column)) return column;
      }
      return '';
    },
  };
}
const sameLine = before => before.slice(before.lastIndexOf('\n') + 1);
// The part of a line that belongs to the same cell as what follows it
const sameCell = before => before.split(/[\0\t|;,]|[^\S\n]{3,}/).at(-1);
// Whether a number is the cell of a table or a list, so that the lines around it do not matter.
const isCell = (text, index, length) => /(?:[\0\t|;,"']|[^\S\n]{3})[^\S\n]*$/.test(text.slice(Math.max(0, index - 4), index)) || /^[^\S\n]*(?:[\0\t|;,"']|[^\S\n]{3})/.test(text.slice(index + length, index + length + 4));
const phonesOnly = new RegExp(`^(?:\\d{4,5} )?${layouts}(?: ${layouts})*(?: \\d{4,5})?$`);
// 6307 8557 5124 are three numbers, 2019 6307 8557 may be a year and a phone number.
const isPhoneRow = row => !/^(?!(?:19|20)\d\d)\d{4} \d{4} \d{4}$/.test(row) && phonesOnly.test(row) && !isEven(row.split(/\s+/)) || row === '123 456 789';

// What may stand next to the number in the same row: nothing, another phone number, a postcode (six digits in India) or year, or the end of a date.
const endsWithPhone = new RegExp(`(?<!\\d)${layouts} $`), startsWithPhone = new RegExp(`^ ${layouts}(?!\\d)`);
// $1,200 and EUR 450
const MONEY = '[$€£¥￥₹₩₽]|(?<!\\p{L})(?:EUR|USD|GBP|CHF|JPY|CNY|SEK|NOK|DKK|PLN|CZK|CAD|AUD|INR)', amountInFront = new RegExp(`(?:${MONEY}) ?\\d{1,3}(?:[.,]\\d{3})*(?:[.,]\\d\\d)? +$`, 'u');
const freeBefore = [/(?:^|[^\d ]) *(?:\d{4,5} +)?$/, /[\p{L}:.,/+#№-]\d+ +$/u, new RegExp(`(?:${MONEY}) ?\\d{1,3} +$`, 'u'), /(?:\d{4}-\d\d-\d\d|\d\d:\d\d) +\d{4,5} +$/], freeAfter = [/^(?: +(?:\d{4,5}|[1-8]\d{5}))?(?! *\d)/, /^ +\d+[.:/,-]\d/, /^ +24 ?(?:h|hrs?|hours?|std|stunden)(?!\p{L})/iu];
// 612 345 678 12: the 12 is an age, a day or the number of the next row. 612 345 678 123 may be an amount, unless the cell of a table begins there.
const nineDigits = /^[4-9]\d\d \d{3} \d{3}$/, shortBehind = /^ +\d{1,2}(?! *\d|[.,:/-]\d)/, threeBehind = /^ +\d{3}(?! *\d|[.,:/-]\d)/, inCell = /[\t|;,"'][^\S\n]*(?:\d{1,3} +)?$/;
const fewBefore = /(?:^|[^\d ]) *(?:\d{1,5} +)?$/, fewAfter = /^(?: +\d{1,5})?(?! *\d)/;
function isNational(text, index, value, lines, inRow) {
  // 312  555  0147 is written with two spaces everywhere.
  const clear = clearLayout.test(/^\d+(  )\d+(?:\1\d+)+$/.test(value) ? value.replaceAll('  ', ' ') : value), groups = value.split(/[ -]+/);
  if (!clear && !vagueLayout.test(value)) return false;
  const before = digitsBefore(text, index), after = digitsAfter(text, index + value.length);
  // 610 230 450 and 327 500 000
  if (!inRow && (isEven(groups) || /^\d{3} \d00 000$/.test(value)) && !phoneLabel.test(before) && !called.test(before) && !underPhoneHeading(lines, index, value)) return false;
  const isApart = nineDigits.test(value) && (shortBehind.test(after) || inCell.test(before) && threeBehind.test(after)) && !unitBehind.test(after.replace(/^ +\d+/, ''));
  const isLike = part => !isPairs(value) && (clear || part.trim()[0] === value[0] || /^[67]{2}/.test(part.trim()[0] + value[0]));
  const free = (patterns, phone, part) => patterns.some(pattern => pattern.test(part)) || isLike(part.match(phone)?.[0] ?? '');
  if (!inRow && (!free(clear ? [fewBefore, ...freeBefore.slice(1)] : freeBefore, endsWithPhone, before) || !free(clear ? [fewAfter, ...freeAfter.slice(1)] : freeAfter, startsWithPhone, after)
    && !isApart)) return false;
  if (clear) return true;
  // The 00 of the postcode in 500 419 331 00-712 is no number of a sorted row.
  const row = inRow ? [] : [...(before.match(/(?<![\d.,:/-])[\d ]*$/)?.[0] ?? '').split(' '), ...groups, ...isApart ? [] : after.match(/^(?: +\d+(?!\d|[.,:/-]\d))*/)[0].split(' ')].filter(Boolean).map(Number);
  if (!inRow && row.length > Math.max(3, groups.length) && isSorted(row) && !isDoubled(groups) || quantity.test(sameCell(before)) || unitBehind.test(after)) return false;
  // 842 1024 2048, 850 1230 1675 and 857 2016 2014 are sizes and years, not a number in Indonesia. Nor is 861 1333 1678 below 850 1230 1675.
  if (/^8\d\d \d{4} \d/.test(value) && (groups.some(isYear) || isRegular(groups.slice(1), 100, 64) || groups.slice(1).every(group => group % (groups[2].length > 3 ? 5 : 10) === 0 && group[0] !== '0' && group < 4000) || lines.isLikeNext(index, value))) return false;
  // 71234 71250 and 60000-65535 are ranges.
  if (groups.length === 2 && (groups.some(group => /^6553[4-6]$/.test(group)) || groups[1] - groups[0] >= 0 && groups[1] - groups[0] < (value.includes('-') ? 100 : 30) || value.includes('-') && groups[0] < groups[1] && groups[0][0] === groups[1][0])) return false;
  return isCell(text, index, value.length) || !lines.inTable(index, 0.05, isPhoneRow);
}

// Under a heading such as "Phone" a number is one, however it is written.
const isPlainNumber = (text, index, value, lines) => looksPlain(text, index, value, lines) && !(/^\d+(?:[ \u00a0-]\d+)+$/.test(value) && !isTimetable(value) && underPhoneHeading(lines, index, value));
// Below a heading that names nothing but phone numbers every number is one. Below another one with such a word it needs seven digits, and
// round numbers and those in groups of thousands that begin with one digit or a hundred are amounts: 77 800 000, 5 412 345, 107 412 345, but not 71 123 456.
function underPhoneHeading(lines, index, value) {
  const heading = lines.heading(index);
  if (heading.length > 39 || !phoneHeading.test(heading) || /^[^\p{L}]*numbers? of(?!\p{L})/iu.test(heading)) return false;
  const name = heading.replace(noPhoneName, '-').replace(headingNoise, ' ').trim(), last = name.match(namesLast)?.[1] ?? name;
  if ((last !== name || namesOnly(name)) && !mayCount.test(last)) return true;
  return phoneHeading.test(heading.replace(noPhoneName, '-')) && !measured.test(withoutNotes(heading))
    && value.replace(/\D/g, '').length > 6 && !/^(?:[1-9]|1\d\d)(?:\D\d{3})+$|^\d{2,3}(?:\D\d{3})*\D000$/.test(value);
}
// Two groups without a zero in front, 171 2431424, are written like two numbers. They are one of a phone if they are a mobile number in Germany or
// Britain, in no table of other rows, and nothing but a postcode or the end of a sentence or cell follows, or if the words around them say so:
// a room or building with its number in front, "Building 26 - 30 12345678", or a postcode and the name of its place behind.
const PLACES = 'rooms?|buildings?|bldg|offices?|suites?|apartments?|apt|flat|desk|gate|hall|floor|house|door|counter|shop|store|booth|ward|cabin|branch|zimmer|raum|büro|gebäude|haus|wohnung|tisch|etage|halle|tor|filiale|salle|chambre|bureau|bâtiment|appartement|étage|porte|sala|habitación|oficina|edificio|piso|apartamento|puerta|stanza|ufficio|appartamento';
const PLACE_NUMBER = '\\.?(?: ?(?:no\\.?|nr\\.?|#))? ?\\d{1,4}\\p{L}?(?: ?[-–—:,] | ?\\()$';
const behindPlace = new RegExp(`(?<!\\p{L})(?:${PLACES})${PLACE_NUMBER}`, 'iu');
const townBehind = /^,? (?:\p{Lu}{1,2}-)?\d{4,6},? \p{Lu}\p{Ll}/u, contactEnd = /^(?: \d{4,6})?(?:[^\S\n]*(?:$|[\n\0\t,;|)"'<]|[.!?](?!\d)|[(/] ?\p{L})| (?:or|and|und|oder|ou|et|o|y|e)(?!\p{L}))/u;
// What counts or names something else: "Population 171 2431424", "Bestellnummer 171 2431424", and a line such as "Files Bytes" above the numbers.
const COUNTED = 'files|bytes|[kmg]i?b|sizes?|rows|records|entries|counts?|totals?|sums?|amounts?|population|inhabitants|residents|views?|visits?|visitors?|clicks?|hits|downloads?|installs?|users|subscribers|followers|likes|votes?|units|pieces|items|quantity|qty|stock|distances?|lengths?|widths?|heights?|depths?|weights?|volumes?|offsets?|blocks?|sectors?|inodes?|words|characters|chars|tokens|packets|requests|errors|samples|steps|scores?|points|prices?|costs?|revenues?|turnover|profits?|budgets?|incomes?|balance|results?|values?|average|mean|median|min|max|minimum|maximum|einwohner|bevölkerung|besucher|aufrufe|zugriffe|klicks|dateien|zeilen|größe|anzahl|menge|summe|gesamt|insgesamt|umsatz|umsätze|gewinn|kosten|preise?|betrag|fläche|strecke|länge|breite|höhe|gewicht|werte?|ergebnis|stimmen|punkte|stück|bestand|habitants|visiteurs|vues|fichiers|octets|lignes|taille|nombre|quantité|somme|montant|prix|habitantes|población|visitas|archivos|tamaño|cantidad|suma|importe|precio';
const countedHeading = new RegExp(`(?<!\\p{L})(?:${COUNTED})(?!\\p{L})`, 'iu'), countedBefore = new RegExp(`(?<!\\p{L})(?:${COUNTED})(?: in)?[^\\p{L}\\d\\n]{0,4}(?:(?:19|20)\\d\\d[^\\p{L}\\d\\n]{1,3})?$`, 'iu');
const paperNumber = /(?:\p{L}(?<!kontakt|privat|dienst|büro|notfall|service|festnetz)(?:nummer|nr)|(?<!\p{L})(?:p\.?o|purchase order|jobs?|assets?|doc(?:ument)?s?|contracts?|patents?|drawings?|teile?|charge|lieferschein|vorgang|aktenzeichen|az|vertrag|bugs?|issues?|builds?|rev(?:ision)?|release|catalog(?:ue)?|katalog|products?|produkt|modell|types?|typ|pallets?|containers?|delivery|receipts?|beleg|quittung|transactions?|transaktion|payments?|che(?:que|ck)|scheck|licen[cs]es?|lizenz|permits?|vin|sensors?|meters?|zähler(?:stand)?|vouchers?|gutschein|referenz|réf(?:érence)?|contrat|dossier|devis|contrato|expediente|quotes?|angebot|reports?|bericht)(?:[ _-]?(?:numbers?|nummer|num|no|nr|id|code|#))?)[^\p{L}\d\n]{0,5}$/iu;
// "2024 March", "1024 Total" and "5000 Euro" behind a number are no postcode with its place.
const noTown = new RegExp(`^,? (?:19|20)\\d\\d,? \\p{L}|^,? \\d{4,6},? (?:${COUNTED}|euros?|dollars?|franken|pounds?|people|persons|orders?|sales|jan(?:uary|uar)?|feb(?:ruary|ruar)?|mar(?:ch)?|märz|apr(?:il)?|may|mai|june?|juni|july?|juli|aug(?:ust)?|sept?(?:ember)?|o[ck]t(?:ober)?|nov(?:ember)?|de[cz](?:ember)?)(?!\\p{L})`, 'iu');
const hasTown = after => townBehind.test(after) && !noTown.test(after);
const twoGroups = /^[1-9]\d{0,3}[ -]\d{6,8}$/, mobileAlone = /^(?:1(?:5[1-9]|6[0-3]|7\d)[ -]\d{7,8}|7[1-9]\d\d[ -]\d{6})$/, localNumber = /^[2-9]\d\d-\d{4}$/;
function isContact(text, index, value, lines) {
  const written = evenSpaces(value), isLocal = localNumber.test(written), isItalian = /^3[2-9]\d[ -]\d{7}$/.test(written), isTwo = twoGroups.test(written), isNative = !isTwo && vagueLayout.test(written) && !/^8\d\d \d{4} |\d00 000$/.test(written);
  if (!isLocal && !isTwo && !isNative) return false;
  const groups = written.split(/[ -]/), before = digitsBefore(text, index), after = digitsAfter(text, index + value.length), cell = sameCell(before);
  // 120 5000000, 512 1048576, 2024 123456 and 12 20240131 are counts, sizes, years and dates.
  if (/0000$/.test(groups.at(-1)) || isEven(groups) || isTwo && isLimit(groups[1]) || groups.some(isYear) || /^(?:19\d\d|20[0-4]\d)(?:0[1-9]|1[0-2])(?:[0-3]\d)?$/.test(groups[1])) return false;
  if (otherNumber.test(cell) || partNumber.test(cell) || /\d[ .,:/+-]?$/.test(before) || !contactEnd.test(after) && !hasTown(after)) return false;
  if (paperNumber.test(cell) || countedBefore.test(cell)) return false;
  const heading = lines.heading(index);
  if (countedHeading.test(heading) && !phoneHeading.test(heading)) return false;
  // "Store 12: 250 1245300" and a list of such lines are figures. Phone numbers in a list begin with the same area code.
  if (behindPlace.test(before)) return mobileAlone.test(written) || !(isTwo && /00$/.test(groups[1])) && !lines.inTable(index, 0.05, row => row.split(' ')[0] === groups[0] || mobileAlone.test(row) || isPhoneRow(row));
  return isTwo && !quantity.test(cell) && !/[(+]$/.test(before) && (hasTown(after) && !/00$/.test(groups[1]) || (isItalian || mobileAlone.test(written)) && !lines.inTable(index, 0.05, row => mobileAlone.test(row) || isPhoneRow(row))) && groups.join('').length > 7;
}
// 171 2431424 10115 and Room 12: 91368 42411 10115. Which of them the last group belongs to is open, so all of it is hidden, unless the name of a
// place stands behind it.
function contactIn(text, { index, text: value }, lines) {
  if (isContact(text, index, value, lines)) return [{ index, text: value }];
  const [, phone] = /^(\d+(?:[ \u00a0-]\d+){1,3})[ \u00a0]\d{4,6}$/.exec(value) ?? [], end = index + value.length;
  if (!phone || /^[ \u00a0.,:/-]?\d/.test(text.slice(end, end + 2)) || !isContact(text, index, phone, lines)) return [];
  return [{ index, text: hasTown(digitsAfter(text, index + phone.length)) ? phone : value }];
}
function looksPlain(text, index, value, lines) {
  if (/^\+0/.test(value) || (value.match(/\(/g) || []).length !== (value.match(/\)/g) || []).length) return true;
  if (/^[+(]/.test(value) || /(?<!\d)[2-9]\d\d(?:[ .-]|\) ?)[2-9]\d\d[.-]\d{4}(?!\d)/.test(value)) return false;
  const groups = value.split(/\D+/), before = text.slice(Math.max(0, index - 40), index);
  // A postcode in Brazil. In Turkey the word stands in front of phone numbers, which have ten digits.
  if (/(?<!\p{L})cep[^\p{L}\d\n]{1,6}$/iu.test(before) && /^\d{5}-?\d{3}$/.test(value)) return true;
  if (phoneLabel.test(before)) return false;
  if (isTimetable(value)) return true;
  // 3125550147 and 13492019200. No count begins with a zero, so 0171234567 is a phone number.
  if (/^[1-9]\d*$/.test(value)) {
    if (unitBehind.test(digitsAfter(text, index + value.length))) return true;
    // 13800138000-1234: findPhones() ends in front of an extension of four digits.
    if (/^1[3-9]\d{9}$/.test(value) && /^-\d{4}(?![\d-]|[.,]\d)/.test(text.slice(index + value.length, index + value.length + 7)) && !otherNumber.test(before)) return false;
    return !(called.test(before) || /(?<![\p{L}\d])wa\.me\/$/iu.test(before) || announced.test(digitsBefore(text, index)) || phoneBehind.test(text.slice(index + value.length, index + value.length + 20)) || phoneHeading.test(lines.heading(index)));
  }
  if (hungarian.test(value) || withExtension.test(value) || withAreaCode.test(value) && /[ .]/.test(value) && value.includes('-') || withTrunkCode.test(value)) return false;
  if (brazilian.test(value)) return isAmericanPostcode(text, index, lines);
  if (/\+\d[\d .()-]{1,16}[ -]$/.test(before)) return false; // The rest of a number that was cut in two
  if (new Set(value.match(/[ .-]/g)).size > 1 && !northAmerican.test(value) && !phoneWord.test(before)) return true;
  // 0.32180189, 8 336 817, 1 111 348 109, 1 1111 0010, 0123456789, and the colour 255 255 255
  if (/^\d\.\d+$|^[1-9](?:[ .]\d{3}){2,}$|^[1-9]\d?(?:[ \u00a0]\d{3}){2}$|^[1-8] \d{4} |^0?123456789\d?$/.test(value) || /^\d{1,3}(?:[ -]\d{1,3}){2}$/.test(value) && value.split(/\D/).every(part => Number(part) <= 255)) return true;
  if (groups.some((group, i) => i && group.length === 1)) return true;
  const spaced = evenSpaces(value);
  if (/^[1-9]\d*(?: +\d+){2,}$/.test(spaced) || /^[6-9]\d{4}[ -]\d{5}$/.test(spaced)) return !isNational(text, index, spaced, lines) && !(called.test(before) && !isRegular(groups));
  if (twoFours.test(spaced) && !phoneWord.test(before) && !called.test(before)) return groups.some(isYear) || besideSize(text, index, value) || !isNational(text, index, spaced, lines);
  if (separateZero.test(spaced)) return false;
  // 01 44 55 66 00 and 312 555 0000 are phone numbers, other rows with groups of zeros are not.
  const blanks = groups.filter((group, i) => i && /^00+$/.test(group)).length;
  // 00 45 22 14 00 84 has the code of Denmark and as many digits as a number there.
  if (blanks < 3 && /^00 \d\d [1-9]\d(?: \d\d)+$/.test(spaced) && isWholeAbroad(spaced.slice(3)) && !lines.inTable(index, 0.5, row => /^(?:\d+ )?00 \d\d [1-9]\d /.test(row))) return isRegular(groups, 10, 16);
  if (blanks > 1 && !(blanks === 2 && french.test(value)) || blanks && !northAmerican.test(value) && !(/^0[1-9]/.test(value) && groups.join('').length > 8)) return true;
  // 0 52914416 are two numbers in a table, 07 08 09 10 and 100-200-300 are rows.
  if (/^0 +\d/.test(spaced) || groups.length > 2 && !northAmerican.test(value) && (/^0/.test(value) ? isRegular(groups, 1000, 1024) && new Set(groups.map(group => group.length)).size === 1 : isEven(groups))) return true;
  if (groups.length === 2 && isLimit(groups[1])) return true;
  if (/^0/.test(value) && groups.length > 1 || phoneWord.test(before) || called.test(before)) return false;
  if (isContact(text, index, value, lines)) return false;
  // 333 1234567 is a mobile number in Italy.
  return groups.length < 3 && !northAmerican.test(value) && !/^0[1-9]|^3[2-9]\d[ -]\d{7}$/.test(value);
}

const isAddress = value => value.split('.').every(octet => Number(octet) < 256);
// 7053 8427 10115 in "+44 20 7053 8427 10115 Berlin", and +55 11 91234-5678 with a check digit that is right by chance
const isAbroad = (text, index, value) => text[index - 1] === '+' && value.replace(/\D/g, '').length < 16 && !/^\d{4}\D\d{6}\D/.test(value) || /\+\d[\d .()-]{0,7}$/.test(text.slice(Math.max(0, index - 10), index)) && !/^(?:\d{13,}|\d{4}(?:\D\d{4}){3})$/.test(value);
// 49 - 171 1234567, 33 - 6 12 34 56 78, 11 - 98765-4321: the code of a country or area, a hyphen between spaces, and as many digits as a number
// has there. In "Room 44 - 20 7946 0958" findPhones() leaves the 44 out. Behind a number filled up with a zero, as in 04507 - 11 1234 9842, any
// number of nine digits and more is one.
const placeName = /(?<!\p{L})(?:rooms?|rows?|lines?|pages?|ids?|zimmer|seiten?|zeilen?)[^\p{L}\d\n]{0,4}$/iu;
function isBehindCode(text, index, value, lines) {
  if (!/[-–] /.test(value) && !/[-–] $/.test(text.slice(Math.max(0, index - 2), index))) return false;
  const front = text.slice(Math.max(0, index - 12), index).match(/(?<![\d.,:/+(-]|[-–] )\d{1,5} [-–] $/)?.[0] ?? '', [whole, code, number] = (front + value).match(/^(\d{1,5}) [-–] (\d.*)$/) ?? [];
  if (!whole || !/^\d+(?:[ \u00a0-]\d+)+$/.test(number) || notPhone.test(number)) return false;
  const groups = number.split(/\D/), size = groups.join('').length, start = index - front.length, before = text.slice(Math.max(0, start - 40), start);
  if (/\d[.,:/ -]$/.test(before) && !/\d{4}-\d\d-\d\d $/.test(before)) return false;
  if (/^[1-9][1-9]$/.test(code) && /^9\d{4}-\d{4}$/.test(number)) return true;
  // Amounts, round numbers and pairs are judged without what stands in front of them.
  if (/^\d{1,3}(?:\D\d{3})+$/.test(number) || isPairs(number) || isEven(groups) || groups.filter(isYear).length > 1 || unitBehind.test(digitsAfter(text, index + value.length)) || quantity.test(sameCell(before)) && !placeName.test(before)) return false;
  if (/^0[1-9]\d{3}$/.test(code)) return size > 8 && size < 13;
  const land = readCountry(code + groups.join('')), fits = count => count >= Math.max(8, land.least) && count <= land.high;
  return code !== '1' && land?.known && land.code === code && fits(size) && !lines.inTable(start + whole.length - number.length, 0.5, row => fits(row.replace(/\D/g, '').length));
}
const isPhone = (text, { index, text: value }, lines) => !notPhone.test(value) && !(/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value) && isAddress(value))
  && (!(/^[1-9]/.test(value) && isRow(value) && !isNamed(value, text.slice(Math.max(0, index - 40), index))) && !isPlainNumber(text, index, value, lines) || isBehindCode(text, index, value, lines));
// Behind such a word what findPhones() gives as one number is one: Tel 33 - 6 12 34 56 78. With more digits than a number has, two numbers may lie in it.
const isNamed = (value, before) => value.replace(/\D/g, '').length < 14 && (phoneLabel.test(before) || called.test(before));
// A house number, a row number or a postcode next to a phone number: 5 0170-2902924, 0170-2902924 17. If the whole is no phone number,
// the part without it may be one. # is how such a part begins.
const besides = ['(?<=^[1-9]\\d{0,4}[ \\u00a0]+)#.*$', '^#.*?(?=[ \\u00a0]+(?:[1-9]\\d{0,4}|(?<=-\\d+[ \\u00a0]+)0\\d{1,4})$)', '(?<=^[1-9]\\d{0,4}[ \\u00a0]+)#.*?(?=[ \\u00a0]+(?:[1-9]\\d{0,4}|(?<=-\\d+[ \\u00a0]+)0\\d{1,4})$)']
  .map(pattern => new RegExp(pattern.replace('#', '(?:0[ (]{0,2}[1-9]|[78] ?\\([3489]|\\(?[1-9]\\d\\)? 9\\d{4}-|9\\d{4}-(?=\\d{4}(?!\\d)))')));
// 79 123 45 67 79 234 56 78: a row of phone numbers that are written alike.
const sideBySide = [...clearLayouts, ...vagueLayouts].map(layout => [new RegExp(`^${layout}(?: ${layout})+$`), new RegExp(layout, 'g'), vagueLayouts.includes(layout)]);
// 101 312 555 0147 60601: a row number, a phone number and a postcode.
const betweenNumbers = new RegExp(`^(?:[1-9]\\d{0,4} )??(${clearLayouts.join('|')})(?: \\d{1,5})?$`);
// 17 912 320 816 10115 Berlin: a vague one in front of a postcode with the name of a place is a phone number too.
const beforePlace = new RegExp(`^(?:[1-9]\\d{0,4} )??(${vagueLayouts.join('|')}) \\d{4,5}$`), place = /^\p{Lu}\p{Ll}/u;
// 350 612 34 56 78 is 350 612 34 56 and another number, or a number and 612 34 56 78. So is 460 020 7268 5939. Gives where the part begins and ends that belongs to
// one of them. start and end are those of the one that is known.
const anyLayout = new RegExp(`^(?:${[...clearLayouts, ...vagueLayouts].join('|')}|0[1-9]\\d{0,3}(?: \\d{2,8}){1,4})$`);
const oneLayout = new RegExp(`^(?:${[...clearLayouts, ...vagueLayouts].join('|')})$`);
function allReadings(row, start, end) {
  const first = row.indexOf(' ') + 1, last = row.lastIndexOf(' ');
  for (const [from, to] of [[0, row.length], [0, last], [first, row.length], [first, last]]) if (anyLayout.test(row.slice(from, to))) { start = Math.min(start, from); end = Math.max(end, to); }
  return [start, end];
}
// Where in 664-218-530 42 or 2018-050 123 9590 the part begins and ends that may be a phone number alone: it has the same sign in all of its
// gaps, and another one stands beside it.
function partsOf(value) {
  const parts = [];
  for (const [pattern, side] of [[/^(\d+([ -])\d+(?:\2\d+)+)([ -])\d{1,5}$/, 0], [/^\d{1,5}([ -])(\d+([ -])\d+(?:\3\d+)+)$/, 1]]) {
    const found = value.match(pattern);
    if (!found) continue;
    const part = found[side + 1], [inner, outer] = side ? [found[3], found[1]] : [found[2], found[3]];
    if (inner !== outer && !part.startsWith('00') && part.replace(/\D/g, '').length > 8) parts.push(side ? [value.length - part.length, value.length] : [0, part.length]);
  }
  // 2018-0171 1234567. 2018-01 is a month.
  if (/^\d{1,5}-0[1-9]\d{1,2} [1-9]\d{4,7}$/.test(value) && value.replace(/^\d+/, '').replace(/\D/g, '').length > 8) parts.push([value.indexOf('-') + 1, value.length]);
  // The amount behind 03-1234-4428-932.29
  const cents = value.match(/^(0\d+([ -])\d+(?:\2\d+)+)[ -]\d{1,5}\.\d+$/)?.[1];
  if (cents?.replace(/\D/g, '').length > 8) parts.push([0, cents.length]);
  // 00210 08-123 477 45: 002 10 is Egypt as well.
  const head = value.match(/^00\d{3}[ \u00a0-]{1,2}(?=0[1-9])/)?.[0].length;
  if (head && value.replace(/\D/g, '').length > 13) parts.push([head, value.length]);
  return parts;
}
// The steps of findPersonalData() need the phone numbers of the whole text several times, and between two of them only what was found has been
// blanked out. So findPhones() reads only the lines again that differ from the last text, and those whose surroundings do.
let lastRead = null;
function allPhones(text) {
  if (lastRead?.text === text) return lastRead.phones;
  const known = lastRead?.text.length === text.length ? lastRead : null, changed = known && changedLines(known.text, text);
  let phones = [], next = 0;
  if (!changed) phones = findPhones(text);
  else for (const { from, start, end, to } of [...changed, { start: text.length, end: text.length }]) {
    while (known.phones[next]?.index < start) phones.push(known.phones[next++]);
    while (known.phones[next]?.index < end) next++;
    if (start < end) for (const { index, text: value } of findPhones(text.slice(from, to))) if (from + index >= start && from + index < end) phones.push({ index: from + index, text: value });
  }
  lastRead = { text, phones };
  return phones;
}
// Where these lines are, or null if they are three quarters of the text. from is where findPhones() has to begin to read. A word in front of a
// number says what it is, also through a list of up to 400 characters without letters (see inFrontOfList() in extract-phones.js), and in front of
// the word 60 characters count. Without such a word a line stands for itself. In a dump the lines beside count as well, and beside
// the number of a row, 13 - 95811-4234, those of the two rows above and below, up to 200 characters away (see isNextRow() and isEighthRow() there).
const dumpAddress = /^[ \t>]{0,20}(?:0x)?(?:[\da-f]{6}|[\da-f]{4} {2}[\da-f]{2} )/i;
const rowNumber = /^[ \t>*-]*[1-9]\d{0,2}(?: [-–] |[ \u00a0-]{1,3}\(?0|\(0)/;
const twoLinesBehind = (text, end) => end + (/^[^\n]*\n?[^\n]*/.exec(text.slice(end, end + 200))[0].length);
function changedLines(before, text) {
  const changed = [], isDump = at => dumpAddress.test(before.slice(at, at + 32));
  let previous = 0, second = 0, changedTo = -1, word = -1, size = 0, below = 0;
  for (let start = 0, end; start < text.length; second = previous, previous = start, start = end) {
    end = text.indexOf('\n', start) + 1 || text.length;
    const line = before.slice(start, end), differs = line !== text.slice(start, end), needs = word >= 0 && start - word <= 400 ? Math.max(0, word - 60) : start;
    const number = rowNumber.exec(line)?.[0], isCovered = differs && number !== rowNumber.exec(text.slice(start, end))?.[0], first = isCovered ? second : differs && isDump(previous) ? previous : start;
    if (differs || changedTo > needs || changedTo === start && isDump(previous) || below > 0) {
      const to = number || isCovered ? twoLinesBehind(text, end) : end;
      // One of the two rows above may be in the list already.
      while (changed.at(-1)?.start > first) { const last = changed.pop(); size -= last.to - last.from; }
      const last = changed.at(-1);
      if (last?.end >= first) { size += end - last.end; last.end = end; last.to = Math.max(last.to, to); } else {
        const least = Math.min(needs, first === start ? start : Math.max(0, first - 460));
        // With the line break in front, which counts too
        const from = Math.max(0, Math.min(least && text.lastIndexOf('\n', least - 1), number ? Math.max(second - 1, start - 200) : start));
        changed.push({ from, start: first, end, to });
        size += to - from;
      }
      if (size > text.length * 0.75) return null;
    }
    if (differs) changedTo = end;
    below = isCovered ? 2 : below - 1;
    const letter = line.search(/\p{L}[^\p{L}]*$/u);
    if (letter >= 0) word = start + letter + 1;
  }
  return changed;
}
// Those that have characters between two places
function phonesBetween(phones, from, to) {
  let low = 0, high = phones.length;
  while (low < high) { const middle = (low + high) >> 1; if (phones[middle].index + phones[middle].text.length <= from) low = middle + 1; else high = middle; }
  const found = [];
  for (; phones[low]?.index < to; low++) found.push(phones[low]);
  return found;
}
// For findCardCandidates(): the phone numbers of a text in which nothing had to be left out for findPhones()
const knownPhones = text => () => ({ masked: text, between: (from, to) => phonesBetween(allPhones(text), from, to) });
// findPhones() takes the (11) in "0173-2095633 (11) 97748-3412" for the end of the first number. It is the area code of the second one.
function phonesOf(text, phones = findPhones(text)) {
  return phones.map((phone, i) => {
    const own = areaBehind(phone, phones[i + 1]), front = areaBehind(phones[i - 1], phone);
    if (front) phone = { index: phone.index - front, text: text.slice(phone.index - front, phone.index + phone.text.length) };
    return own ? { ...phone, text: phone.text.slice(0, -own) } : phone;
  });
}
const areaBehind = (phone, next) => phone && next && next.index === phone.index + phone.text.length + 1 && /^9\d{4}-\d{4}$/.test(next.text) && phone.text.replace(/\D/g, '').length > 9 ? (phone.text.match(/ (\([1-9][1-9]\)|(?<=\d-\d.*|^00.*)[1-9][1-9])$/)?.[1].length ?? -1) + 1 : 0;
const isDigit = char => char >= '0' && char <= '9';
const addressBehind = /^(?:\.\d{1,3}){3}(?!\d|\.\d)/;
const isRowChar = char => char === ' ' || isDigit(char) || char === '\u00a0' || char === '\u202f';
function readRow(text, index) {
  let start = index, end = index;
  while (isRowChar(text[start - 1])) start--;
  while (isRowChar(text[end])) end++;
  // 213 in "93.184.216.213 200 5120" and 89 in "612 345 67 89.1.2.3" belong to the address, 450 in "$450 020 7946 0958" to the amount.
  if (/(?:\d[.,]|[$€£¥￥₹₩₽])$/.test(text.slice(Math.max(0, start - 2), start))) while (start < index && isDigit(text[start])) start++;
  if (addressBehind.test(text.slice(end, end + 14))) while (end > index + 1 && isDigit(text[end - 1])) end--;
  const row = evenSpaces(text.slice(start, end)), written = row.trim(), layout = !isPairs(written) && sideBySide.find(([all]) => all.test(written));
  if (!layout) {
    // 621 340 520 2377 2368: numbers of two countries. Tables of other numbers hardly have rows of this kind.
    const [next] = isPairs(written) || /^[.,:/-]\d/.test(text.slice(end, end + 2)) || /[.,:/-]$/.test(text.slice(start - 1, start)) ? [] : [...written.matchAll(/ /g)].filter(({ index }) => [written.slice(0, index), written.slice(index + 1)].every(part => oneLayout.test(part) && !isEven(part.split(' ')) && !part.split(' ').some(isYear)));
    if (next) {
      const from = start + row.indexOf(written), middle = from + next.index;
      return { start, end, phones: [{ index: from, text: text.slice(from, middle) }, { index: middle + 1, text: text.slice(middle + 1, from + written.length) }] };
    }
    const phone = (written.match(betweenNumbers) ?? (place.test(text.slice(end, end + 2)) && !unitBehind.test(text.slice(end, end + 20)) && written.match(beforePlace)))?.[1];
    if (!phone || isEven(phone.split(' '))) return { start, end, among: written, phones: [] };
    const known = written.indexOf(phone), [from, to] = allReadings(written, known, known + phone.length), index = start + row.indexOf(written);
    return { start, end, among: written, phones: [{ index: index + from, text: text.slice(index + from, index + to), clear: true }] };
  }
  if (isEven(written.split(' '))) return { start, end, phones: [] };
  const phones = Array.from(row.matchAll(layout[1]), match => ({ index: start + match.index, text: text.substr(start + match.index, match[0].length) }));
  // The vague ones have to begin alike: 612 345 678 712 164 131
  return { start, end, phones: layout[2] && !phones.every(phone => phone.text[0] === phones[0].text[0]) && !phones.every(phone => /^[67]/.test(phone.text)) ? [] : phones };
}
const readRowAt = (text, index, lines) => lines.row?.start <= index && index < lines.row.end ? lines.row : lines.row = readRow(text, index);
// 254 712 345 678: the code of a country alone and as many digits as a number has there
function isWholeAbroad(value) {
  const [code, ...groups] = value.split(' '), size = groups.join('').length, land = readCountry(code + groups.join(''));
  return groups.length > 1 && !!land?.known && land.code === code && size >= land.least && size <= land.high;
}
function phoneInside(text, match, lines) {
  if (/^\d+(?:[ \u00a0\u202f]\d+)+$/.test(match.text)) {
    // 8 916 123 45 67 is one number, no row number and a phone number.
    if ((withTrunkCode.test(evenSpaces(match.text)) || evenSpaces(match.text) === readRowAt(text, match.index, lines).among) && isPhone(text, match, lines)) return [match];
    const phones = phonesBetween(readRowAt(text, match.index, lines).phones, match.index, match.index + match.text.length).filter(phone => phone.clear || isNational(text, phone.index, evenSpaces(phone.text), lines, true));
    if (phones.length) return phones;
  }
  if (isPhone(text, match, lines)) return [match];
  // Room 12 - 555-0147, Building 75 - 6123 4083 10115
  const room = match.text.match(/^\d{1,4} [-–] /)?.[0].length ?? 0;
  const [part] = contactIn(text, { index: match.index + room, text: match.text.slice(room) }, lines);
  if (part) return [part];
  // "7. 495 332 58 15" in a numbered list
  const marker = match.text.match(/^\d{1,3}[.)] +(?=[\d(])/)?.[0].length;
  if (marker) return phoneInside(text, { index: match.index + marker, text: match.text.slice(marker) }, lines);
  // 605 022 834 12 is 605 022 834 and another number, or 605 and 022 834 12.
  const nine = /^[4-9]\d\d 0\d\d \d{3}(?= \d{1,3}$)/.exec(evenSpaces(match.text))?.[0];
  if (nine && isNational(text, match.index, nine, lines)) return [match];
  for (const pattern of besides) {
    const inner = match.text.match(pattern);
    if (!inner || inner[0].replace(/\D/g, '').length < 8) continue;
    const part = { index: match.index + inner.index, text: inner[0] };
    if (isPhone(text, part, lines)) return [part];
  }
  // 00854 - 0772-685-886 and 00637  8 945 361-81-57: a customer number or postcode in front
  const customer = match.text.match(/^00\d{3}(?: ?[-–] ?|[ \u00a0]{1,2})(?=\d)/)?.[0].length;
  if (customer) {
    const index = match.index + customer, own = phonesOf(text.slice(index, index + 40).split(/[\n\0]/, 1)[0])[0];
    const part = { index, text: own?.index === 0 && own.text.length > match.text.length - customer ? own.text : match.text.slice(customer) };
    if (part.text.replace(/\D/g, '').length > 8 && isPhone(text, part, lines)) return [{ index: match.index, text: text.slice(match.index, index + part.text.length) }];
  }
  // Nobody knows whether the group beside such a part belongs to it, so all of it is hidden.
  for (const [from, to] of partsOf(match.text)) if (isPhone(text, { index: match.index + from, text: match.text.slice(from, to) }, lines)) return [match];
  // 74,00 - 20 38 73 56. In 34 - 612 345 678 the 34 is the code of a country.
  const dash = match.text.search(/ [-–] /);
  if (dash > 0) for (const [from, to] of [[dash + 3, match.text.length], [0, dash]]) {
    const part = { index: match.index + from, text: match.text.slice(from, to) };
    if ((/^\d+(?:[ \u00a0]\d+)+$/.test(part.text) || withTrunkCode.test(part.text) || brazilian.test(part.text)) && part.text.replace(/\D/g, '').length > 7 && isPhone(text, part, lines)) return [from && isWholeAbroad(evenSpaces(match.text).replace(/ [-–] /, ' ')) ? match : part];
  }
  // 014 259 52 00 0 532, 06 12 95 31 80 2.17.53: no number with a zero in front has more than twelve digits, so something else begins in it.
  if (/^0[1-9]\d*(?:-\d+)?(?:[ \u00a0]\d+){3,}(?:\.\d+)*$/.test(match.text) && match.text.replace(/\D/g, '').length > 12) for (const { index: end } of [...match.text.matchAll(/[ \u00a0]\d+/g)].slice(-2).reverse()) {
    const part = { index: match.index, text: match.text.slice(0, end) };
    if (isPhone(text, part, lines)) return [part];
  }
  // $1,200 6268 8841 10115: the amount shows that these are no three counts.
  if (/^[2-9]\d{3}[ \u00a0]\d{4}[ \u00a0]\d{5}$/.test(match.text) && amountInFront.test(digitsBefore(text, match.index))) {
    const part = { index: match.index, text: match.text.slice(0, 9) };
    if (isPhone(text, part, lines)) return [part];
  }
  // since 2019 6307 8557, Order 1234 6307 8557
  if (/^\d{4}[ \u00a0]\d{4}[ \u00a0]\d{4}$/.test(match.text)) {
    const part = { index: match.index + 5, text: match.text.slice(5) }, ofYear = isYear(match.text.slice(0, 4));
    if ((ofYear || otherNumber.test(sameCell(digitsBefore(text, match.index)))) && isPhone(text, part, lines)) return [ofYear ? match : part];
  }
  // 1997-09-06 612 345 678 804: the row begins behind the date. A table has more such lines.
  if (/^[679]\d\d(?:[ \u00a0]\d{3}){2}[ \u00a0]\d{1,3}$/.test(match.text) && /\d{4}-\d\d-\d\d +$/.test(digitsBefore(text, match.index)) && !/^ *[\d.,]/.test(digitsAfter(text, match.index + match.text.length))) {
    const groups = match.text.split(/\D/);
    if (!isEven(groups) && !isSorted(groups.map(Number)) && !lines.inTable(match.index, 0.05, isPhoneRow)) return [match];
  }
  // 9123 6436 271,86: the last group is the beginning of an amount. In "254 712 345 678,60601" it is the end of a whole number and the comma ends a cell.
  if (/^\d+([ \u00a0])\d+(?:\1\d+)*\1\d{1,3}$/.test(match.text) && /^[.,]\d/.test(text.slice(match.index + match.text.length, match.index + match.text.length + 2)) && !isWholeAbroad(evenSpaces(match.text))) {
    const part = { index: match.index, text: match.text.replace(/\D\d+$/, '') };
    if (part.text.replace(/\D/g, '').length > 7 && isPhone(text, part, lines)) return [part];
  }
  // 5 612 34 56 78 and 612 34 56 78 17
  const value = evenSpaces(match.text);
  if (/^[1-9]\d*(?: \d+){3,}$/.test(value)) for (const [from, to] of [[1, 0], [0, 1], [1, 1]]) {
    const start = from && value.indexOf(' ') + 1, end = to ? value.lastIndexOf(' ') : value.length, index = match.index + start;
    if (!isNational(text, index, value.slice(start, end), lines)) continue;
    if (isWholeAbroad(value)) return [match];
    // 254 712 345 678 12
    if (from && to && isWholeAbroad(value.slice(0, end)) && !/\d[/.:]$/.test(text.slice(Math.max(0, match.index - 2), match.index))) return [{ index: match.index, text: match.text.slice(0, end) }];
    const [first, last] = allReadings(value, start, end);
    return [{ index: match.index + first, text: match.text.slice(first, last) }];
  }
  // $1,200 6268 8841: the 200 is the end of the amount.
  const [amount] = /(?<!\d)\d{1,3}(?:[.,]\d{3})*[.,]$/.test(text.slice(Math.max(0, match.index - 16), match.index)) && /^\d{2,3}[ \u00a0]+(?=\d)/.exec(match.text) || [];
  return amount && match.text.replace(/\D/g, '').length > 9 && !/^[.,]\d/.test(text.slice(match.index + match.text.length, match.index + match.text.length + 2)) ? phoneInside(text, { index: match.index + amount.length, text: match.text.slice(amount.length) }, lines) : [];
}

// Four numbers of four digits are a card if the check digit is right. If it is not, they have to start like a card or stand behind
// a word such as "card": 1024 2048 4096 8192 are sizes.
const longCard = /^(?:4|5|6|2[2-7]|35|3[689]|8[12]|9792)/;
const cardWord = new RegExp('(?<!\\p{L})(?:(?<!(?<!\\p{L})(?:sim|sd|memory|flash|graphics?|video|sound|network|score|report|smart|id|gift|index|post|library)[ -])(?:(?:credit|debit|bank|payment|master|charge)[ -]?)?cards?|(?:kredit|debit|bank|giro|ec-?|zahl)?karten?|kreditkarten|carte|tarjeta|carta|(?:kredit|bank|betal)?kort|(?:bank|betaal|credit)?kaart|visa|amex|maestro|pan|cc)'
  + '(?:[ _-]?(?:numbers?|num|nummer|numéro|numero|número|no|nr))?(?!\\p{L})(?:[ (]{1,2}(?:ending|ends|with|in|is|was|on|file|used|details|info|endet|auf|mit|de|crédit[oe]?|credito|bancaire|bleue|bancaria|credit|debit|visa|mastercard|amex|maestro|numbers?|nummer|no|nr)(?!\\p{L})){0,4}[^\\p{L}\\d\\n]{0,6}$', 'iu');
const isCardRow = (row, at, text) => /^\d{4}(?: \d{4}){3}/.test(row) ? longCard.test(row) || hasCheckDigit(row.slice(0, 19).replace(/\D/g, '')) : findCardCandidates(row, undefined, phonesOfRow(row, at, text)).length > 0;
// The phone numbers of a row that is a line of its own below other numbers are known from the whole text. In front of others, and of seven
// digits without a space, may stand a word that says what they are.
function phonesOfRow(row, at, text) {
  if (at < 0 || /\d{7}/.test(row) || !/(?:^|\d\r?\n)$/.test(text.slice(Math.max(0, at - 3), at))) return undefined;
  return () => ({ masked: row, between: (from, to) => phonesBetween(allPhones(text), at + from, at + to).map(phone => ({ index: phone.index - at, text: phone.text })) });
}
const cardNear = /(?<!\p{L})(?:cards?|(?:kredit|bank)?karten?|visa|mastercard|amex|maestro|pan)(?!\p{L})/iu;
// Groups of four with one to three digits behind them, 4-6-5 and 4-6-4. The other layouts count only with the same sign in every gap.
const cardLayout = /^4-(?:4-4(?:-4)?(?:-[1-3])?|4-4-4|6-[45])$/, rareLayout = /^(?:4-4-(?:4-)?5|4-3-3-3|6-13)$/;
// Whether some of the groups are written like a card and have the first digits and the check digit of one. 9478 4111 1111 1111 1111 has
// the right check digit with and without its first group.
function holdsCard(value) {
  const groups = [...value.matchAll(/\d+/g)];
  return groups.some(({ index }, from) => groups.slice(from + 2, from + 5).some(last => {
    const part = value.slice(index, last.index + last[0].length), digits = part.replace(/\D/g, '');
    return cardGroups.test(part) && isIssued(digits);
  }));
}
// Numbers in the layout of a card, with the first digits and the check digit of one. Nothing around them makes them anything else.
// A phone number that shares digits with one, as in 0171 [4766 0947 5012 34], is covered as well: isPhone tells whether it is one.
const clearPhone = /^(?:[+(0]|(?:1[ .-])?[2-9]\d\d[ .-][2-9]\d\d[ .-]\d{4}$|1[3-9]\d \d{4} \d{4}$|[1-9][1-9] 9\d{4}-\d{4}$)/;
// Without a zero in Italy, Australia, Indonesia, China, India and North America: 97160 14196 [333 5525992]
const otherPhone = /^(?:3[2-9]\d \d{6,7}|1[38]00 \d{3} \d{3}|8[1-9]\d \d{4} \d{4}|1[3-9]\d \d{4} \d{4}|[6-9]\d{4} \d{5}|[2-9]\d\d-[2-9]\d\d-\d{4})(?!\d)/;
// The month in 12/27 and 2024-07-10
const isMonth = (digits, after) => /^(?:0?[1-9]|1[0-2])$/.test(digits) && /^(?: ?\/ ?|[.-])\d\d(?:\d\d)?(?![\d:]|[.-]\d)/.test(after);
// Where a phone number begins that ends directly in front of the card, if that is at index or before, or -1. The digits of the card are no part of what stands around it.
function phoneInFront(text, index, start, isPhone) {
  const from = Math.max(0, start - 80), front = text.slice(from, start), row = front.slice(-40).match(/(?<![\d.,:/])[+(]?\d[\d ()./\u00a0\u2009\u2011\u202f–-]*$/)?.[0] ?? '', phone = findPhones(row).at(-1);
  if (!phone || start - row.length + phone.index > index || /\d/.test(row.slice(phone.index + phone.text.length))) return -1;
  return isPhone({ index: front.length - row.length + phone.index, text: phone.text }, front) ? start - row.length + phone.index : -1;
}
function cardsInLayout(text, isPhone) {
  const found = [];
  let phones, next = 0;
  for (const { 0: row, index } of text.matchAll(/(?<!\d)\d+(?:[ \u00a0\u2009\u2011\u202f–-]\d+)+/g)) {
    if (row.length < 14) continue;
    const groups = [...row.matchAll(/\d+/g)].map(({ 0: digits, index: at }) => ({ digits, start: index + at, end: index + at + digits.length }));
    const cards = [];
    for (let from = 0; from < groups.length - 1; from++) {
      if (![4, 6].includes(groups[from].digits.length) || !cardIssuer.test(groups[from].digits)) continue;
      const { start } = groups[from], before = cards.at(-1);
      for (const count of [5, 4, 3, 2]) {
        const part = groups.slice(from, from + count), digits = part.map(group => group.digits).join('');
        if (part.length < count || digits.length < 13 || digits.length > 19) continue;
        const layout = part.map(group => group.digits.length).join('-'), { end } = part.at(-1), gaps = new Set(text.slice(start, end).match(/\D/g));
        if (!(cardLayout.test(layout) || rareLayout.test(layout) && gaps.size === 1) || !hasCheckDigit(digits)) continue;
        // The hyphen in Maestro-6759 belongs to the word, the one in 404-4123 to a number.
        const card = { start, end, torn: !gaps.has('-') && /(?<![\p{L}\p{N}])\d+-$/u.test(text.slice(Math.max(0, start - 8), start)) };
        const address = addressBehind.exec(text.slice(end, end + 14));
        // 4111 [4111 1111 1111 12]/27 is right by chance: it begins inside another card and ends with a month or the start of an address.
        if (before?.end > start && (address || isMonth(part.at(-1).digits, text.slice(end, end + 9)))) continue;
        // In 4111 1111 1111 1111 93.184.216.34 the last digits belong to the address if the card is one without them. If not, both are covered.
        if (address) { card.end += address[0].length; card.spare = true; }
        if (cards.at(-1)?.spare && cards.at(-1).start === start) cards.pop();
        else if (cards.at(-1)?.start === start) break;
        cards.push(card);
      }
    }
    // (312) 404-[4123 4111 1111 1111] 1111 is none when one that begins behind a space goes on behind it.
    for (const [i, card] of cards.entries()) {
      let { start, end } = card;
      if (card.torn && cards.slice(Math.max(0, i - 5), i + 6).some(other => !other.torn && other.start < end && other.end > end)) continue;
      // 06 1 136 [5726 {6011 8908 7734] 6005}: the first one is right by chance, and the phone number ends where the second one begins.
      // 2132 [4761 {5130 2822 6242] 9125} can be read in both ways, so all of it is one. In 9722 4722-4016-2669-5372 35 the hyphens hold the card together.
      const other = cards.slice(i + 1, i + 6).find(other => other.start > start && other.start < end && other.end > end && text[other.start - 1] !== '-' && phoneInFront(text, start - 1, other.start, isPhone) >= 0);
      if (other && phoneInFront(text, start - 1, start, isPhone) < 0) {
        const at = phoneInFront(text, start - 1, other.start, isPhone);
        if (/^[+(0]/.test(text[at]) || otherPhone.test(evenSpaces(text.slice(at, at + 20)))) continue;
        start = at;
      }
      if (row.length > end - start) {
        // 6475 [089 514 937 47], but not the month in 4222 012 345 670 12/27. Beside other numbers findPhones() may cut the row in another place.
        const isWide = /^\d{4}(\D)\d{3}(?:\1\d{3}){2}$/.test(text.slice(start, end)), second = isWide && text[start + 5] === '0' ? findPhones(text.slice(start + 5, start + 40).split('\n', 1)[0])[0] : null;
        const stop = second?.index === 0 ? start + 5 + second.text.length : 0;
        phones ??= allPhones(text).map(phone => ({ ...phone, end: phone.index + phone.text.length }));
        while (phones[next]?.end <= start) next++;
        for (let i = next; phones[i]?.index < end; i++) {
          // Digits behind the card count as the rest of a phone number only if they are most of it, or two groups: [4766 0947 5012 030] 1234567.
          const phone = phones[i], rest = text.slice(end, phone.end), isRest = phone.index < start || rest.replace(/\D/g, '').length > 5 || /^[ -]\d\d[ -]\d\d$/.test(rest) && phone.text[0] === '0'
            || isWide && phone.text[0] === '0' && !isMonth(rest.replace(/\D/g, ''), text.slice(phone.end, phone.end + 9));
          // The number in 812 [3497 2467 5188 5735] 8409 2737 is judged without the digits behind it.
          const isCut = phone.index < start && otherPhone.test(phone.text);
          // 850 and 380 in $1,850 [4111 1111 1111 1111] and $1,380 are no area codes, unless more groups stand behind the card.
          if (isCut && /^[18]\d\d \d{4} /.test(evenSpaces(phone.text)) && isWrittenCard(text.slice(start, end)) && !rareLayout.test(text.slice(start, end).replace(/\d+/g, group => group.length).replace(/\D/g, '-')) && !/^[ \u00a0-]\d{4}(?!\d)/.test(text.slice(end, end + 6))) continue;
          if (!isRest || !(isCut ? isPhone(phone) || isPhone({ index: Math.min(phone.index, 80), text: phone.text }, text.slice(Math.max(0, phone.index - 80), phone.end)) : clearPhone.test(phone.text) && isPhone(phone))) continue;
          // 1800 152 [161 4111 1111] 1111 1111: a whole phone number stands in front of the card.
          if (phone.index < start && phoneInFront(text, phone.index, start, isPhone) < 0) start = phone.index;
          end = Math.max(end, phone.end);
        }
        if (stop > end && !isMonth(text.slice(end, stop).replace(/\D/g, ''), text.slice(stop, stop + 9)) && isPhone({ index: start + 5, text: second.text })) end = stop;
      }
      // 090-[5042-7024-07385] and 812 [3468 8975 68602]: the layout is rare, and what stands in front belongs to a phone number.
      if (rareLayout.test(text.slice(start, end).replace(/\d+/g, group => group.length).replace(/\D/g, '-'))) start -= text.slice(Math.max(0, start - 8), start).match(/(?<![\p{L}\d.,:/-])(?:0[1-9]\d{0,3}-|8[1-9]\d )$/u)?.[0].length ?? 0;
      const before = found.at(-1);
      if (before && start < before.index + before.text.length) before.text = text.slice(before.index, Math.max(end, before.index + before.text.length));
      else found.push({ index: start, text: text.slice(start, end) });
    }
  }
  return found;
}
// The places behind a decimal point: 212.25662451639585
const decimalPoint = /(?<![\w.])\d{1,4}\.$/;
function isCard(text, index, value, lines) {
  if (/^\d+$/.test(value) && decimalPoint.test(text.slice(Math.max(0, index - 6), index)) && !cardNear.test(sameLine(text.slice(Math.max(0, index - 40), index)))) return false;
  if (value !== value.replace(/\D/g, '') && holdsCard(value)) return true;
  if (isRow(value) && /(?<!\d)\d{1,2}(?!\d)/.test(value)) return false;
  const digits = value.replace(/\D/g, ''), valid = hasCheckDigit(digits), written = cardGroups.test(value), single = digits === value;
  const before = digitsBefore(text, index), after = digitsAfter(text, index + value.length);
  if ((valid || written && !single && !isRegular(value.split(/\D+/), 100, 256)) && (cardWord.test(before) || cardWord.test(`${lines.heading(index)} `))) return true;
  if (valid && single) return !(otherNumber.test(sameCell(before)) && !cardNear.test(sameLine(before.slice(-40)))) && !/^ ?(?:bytes?|[kKMGT]i?B|[µmn]s|sec)(?![\p{L}\p{N}])/u.test(after);
  // 7098368  13484920832 are two numbers.
  if (isRegular(value.split(/\D+/)) && value.split(/\D+/).length > 3 || !written && (/\D{2}/.test(value) || betweenNumbers.test(evenSpaces(value)))) return false;
  const inTable = share => !isCell(text, index, value.length) && lines.inTable(index, share, (row, at) => isCardRow(row, at, text));
  if (valid) return !quantity.test(sameCell(before)) && !inTable(0.5);
  // Four other numbers have to begin like a card and be written like one: with hyphens, a date or code behind them, or a group twice.
  return written && longCard.test(value) && !quantity.test(sameCell(before)) && !inTable(0.25)
    && (value.includes('-') || /^[ ,;]{1,2}(?:(?:0?[1-9]|1[0-2]) ?[/-] ?\d\d|(?:0[1-9]|1[0-2])\d\d(?!\d)|exp|cv[cv]|valid)/i.test(after) || new Set(value.split(/\D/)).size < 4);
}

// Two numbers in "861607 - 4589108972991" have the right check digit together, but are no card. The second one is.
function cardInside(value, isOne) {
  const groups = [...value.matchAll(/\d+/g)];
  for (let count = groups.length - 1; count; count--) for (let from = 0; from + count <= groups.length; from++) {
    const { index } = groups[from], last = groups[from + count - 1], part = value.slice(index, last.index + last[0].length);
    if (cardGroups.test(part) && isIssued(part.replace(/\D/g, '')) && isOne(index, part)) return [{ index, text: part }];
  }
  return [];
}

// Digits in checksums, hex dumps and behind the request in the log of a web server ("GET /" 200 5120) are no numbers of people.
const uuid = /\b[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}\b/gi;
const noNumber = /(?<!\w|\+[\d ()-]{8,16})[\da-f]{16,}(?!\w|[\w.%+-]{0,64}@)|(?<!\w)[\da-f]{2}(?: {1,2}[\da-f]{2}){7,}(?!\w)|(?<=(?:HTTP\/\d(?:\.\d)?|-)" )[1-5]\d\d \d+(?= |$)/gim;
const blankNoNumber = value => /[a-f]/i.test(value) || /^\d{3} \d+$/.test(value) ? zeros(value) : value;

// The number of another country as it is dialled: 0033 6 12 34 56 78, 00 49 (0)30 123456, 0033612345678. The code of the country
// tells how many digits follow, so that a postcode behind the number stays.
const dialled = /(?<![\p{L}\p{N}_.:]|\d-)(?:0011|011|00)(?:[ \u00a0\u202f./()-]{0,3}\d){9,20}/gu;
// The first groups of a number: 089/, 06 63, 8 (941), 0 532 344 24, +33 6 84, 138
const insideNumber = /(?<![\p{L}\p{N}.,:/() -] {0,3})(?:(?:0[1-9]|0 |\+\d|[78] ?\()[\d .()/-]{0,16}|1[3-9]\d)[ \u00a0./-]$/u;
// 6124 3949 0033 6 83 48 31 54: findPhones() sees a number in front of the 00 and one that begins with it.
function isWholeBehind(front, whole) {
  const phones = phonesOf(front.trimStart() + whole), at = phones.findIndex(({ index }) => index === front.trimStart().length);
  return oneLayout.test(evenSpaces(front).trim()) || at > 0 && phones[at - 1].index === 0 && phones[at].text.replace(/\D/g, '').length > 10;
}
// Where a number dialled with 00 really ends. The code of its country allows several lengths, and the longest one may lie in the next number, as in
// 0049 30 9486448 11 91189-4464, or in front of the last digits, as in 00572 134 0877 3317, where 00572 is no code. least counts all digits.
function endOfDialled(text, end, least, isFixed) {
  const row = text.length === 90 ? text.replace(/\d+$/, '') : text, rest = row.slice(end), size = value => value.replace(/\D/g, '').length;
  if (!/^[ \u00a0./()–-]{1,4}\d/.test(rest)) return end;
  const area = /^\)? 9\d{4}-\d{4}(?!\d)/.test(rest) && row.slice(0, end).match(/[ -]\(?[1-9][1-9]$/)?.[0];
  if (area && size(row.slice(0, end)) - 2 >= least) return end - area.length;
  // 0049 89 8757050 85 06 11 39: the 85 begins the next number.
  const isCustomer = /^00\d{3}(?!\d)/.test(row);
  if (!isFixed && !isCustomer && /^[ \u00a0]\d/.test(rest)) for (const { index } of row.slice(0, end).matchAll(/ \d+/g)) {
    if (size(row.slice(0, index)) >= least && oneLayout.test(evenSpaces(row.slice(index + 1).match(/^\d+(?:[ \u00a0]\d+)*/)[0]))) return index;
  }
  const next = phonesOf(rest.length > 40 ? rest.slice(0, 40).replace(/\d+$/, '') : rest)[0];
  if (next && size(next.text) > 8 && !/^-|[\p{L}\p{N}]/u.test(rest.slice(0, next.index))) return end;
  // 011 1234-4795-011 1234-6959: the last group is the area code of the next number.
  // In 0033 8 56 43 13 08 1225 2024 the 08 ends the first number: numbers in France have nine digits.
  const code = !(isFixed && row.startsWith('00')) && row.slice(0, end).match(/(?<=\d[ -])0[1-9]\d{0,3}$/)?.index, behind = code && /^[ -]\d/.test(rest) && !/^ \d{4,5}(?![ \u00a0./()-]{0,2}\d)/.test(rest) && phonesOf(row.slice(code))[0];
  if (behind?.index === 0 && code + behind.text.length > end && size(behind.text) > 8) return code + behind.text.length;
  const phone = phonesOf(row).find(({ index, text: { length } }) => index < end && index + length >= end), last = phone?.index + phone?.text.length;
  if (!phone) return end;
  const isTorn = isCustomer || /^-\d/.test(rest) || /^0[1-9]/.test(phone.text) && size(phone.text) > 8;
  const front = row.slice(0, phone.index).replace(/\D+$/, '');
  if (last > end && !isFixed && size(front) >= least && size(phone.text) > 8) return front.length;
  if (last > end && !isTorn && (!phone.index || isFixed || size(rest.match(/^[\d ()./\u00a0–-]*/)[0]) < 7)) return end;
  return isFixed && !isTorn ? last : last + sharedLength(phone.text, row.slice(0, phone.index), row.slice(last));
}
function findDialled(source) {
  const found = [], text = source.replace(writtenOut, zeros).replace(cellGap, zeros), pattern = new RegExp(dialled);
  for (let match; match = pattern.exec(text);) {
    // A hyphen between spaces ends a number of ten digits or more: 011 1234-4196 - 912 366 177
    const { 0: whole, index } = match;
    pattern.lastIndex = index + 2;
    // In 089 008182-0 - 709 362 1305 the hyphen ends a number that began in front of the 00, in 07 0049 171 - 2143062 it does not.
    // 065 006 27 67 has no code of a country.
    const inside = insideNumber.exec(text.slice(Math.max(0, index - 24), index))?.[0];
    // 002 0100 123 4567 is a mobile number in Egypt with its zero.
    if (inside && /^00[2-689](?!\d)/.test(whole) && !/^002[ -]?01[0125](?:[ -]?\d){8}(?![ -]?\d)/.test(whole)) continue;
    // 089 003895-0 365 831 5893 is a number with an extension and another one.
    if (inside && /^00\d{3,6}-\d{1,2} \d/.test(whole) && withExtension.test(inside + whole.match(/^\d+-\d+/)[0])) continue;
    // Nor has a number of ten to twelve digits that goes over the 00: 0170 0064208 424 499 8164, 06 84 00 82 19 972-571-6182.
    const [across] = inside && inside[0] !== '+' && /^00(?:\d{3}| \d\d(?!\d))/.test(whole) ? findPhones(inside + whole) : [];
    if (across?.index === 0 && across.text.length > inside.length + 2 && (/^00\d{4}/.test(whole) ? /^(?:\D*\d){10,12}$/ : /^0[1-9](?: \d\d){4}$/).test(across.text)) continue;
    const row = whole.replace(inside && (!/^00\d\d(?!\d)/.test(whole) || inside[0] === '1' && /^00\d\d \d{4} [-–]/.test(whole)) ? / [-–] .*$/ : /(?<=^(?:\D*\d){10,}) [-–] .*$/, '');
    const written = row.replace(/\(0\)/, '').replace(/\D/g, '').slice(0, 14), prefix = /^(?:0011|011|00)/.exec(written)[0], land = readCountry(written.slice(prefix.length));
    // Not inside another number, as in +49 151 0098 9002 and 235 980 0053 361 208 5816. A date, a row number or a postcode may stand in front.
    const front = text.slice(Math.max(0, index - 24), index).match(/[+\d][\d .()/–-]*$/)?.[0] ?? '', digits = / [-–/] $/.test(front) ? 0 : front.replace(/\D/g, '').length;
    if (!land || isPairs(evenSpaces(row)) || digits < 9 && (digits && front[0] === '+' || digits > 5 && !/\d{4}-\d\d-\d\d +$|\d[./]\d\d?[./]\d{2,4} +$/.test(front) && !(/ $/.test(front) && isWholeBehind(front, whole)))) continue;
    // 06 1 002 6442 is a number in Budapest.
    hungarianStart.lastIndex = Math.max(0, index - 5);
    if (hungarianStart.test(text)) continue;
    // 4126 0082 3466 8015 is written like a card.
    if (/(?<!\d)\d{4}[ -]$/.test(front) && /^\d{4}([ -])\d{4}\1\d{4}(?!\d)/.test(row)) continue;
    // In 011 1234-2059 614 94 17 69 the 011 is the area code of Buenos Aires, as findPhones() reads it: nobody writes 1 234 205 9614 like that.
    const [local] = land.code === '1' && /^011\)?[ \u00a0-]1\d{3}[ \u00a0-]?\d{4}(?!\d|-\d{1,4}(?![ \u00a0-]?\d))/.exec(row) || [];
    if (local) {
      const start = local[3] === ')' && text[index - 1] === '(' ? index - 1 : index;
      found.push({ index: start, text: text.slice(start, index + local.length) });
      pattern.lastIndex = index + local.length;
      continue;
    }
    const { least, high } = land;
    let best = 0, count = -prefix.length - land.code.length;
    for (const { 0: digits, index: at } of row.matchAll(/\d+/g)) {
      // 0043 1 234567 0043 1 234568: the next number begins with a zero as well.
      if (count >= least && /^0\d\d/.test(digits) && text.slice(index + at, index + at + 20).match(/^[\d ./()-]*/)[0].replace(/\D/g, '').length > 7) break;
      // A North American number behind one of a country without a fixed length: 0043 1 588926 928-465-6612
      if (count >= least && /^[2-9]\d\d([.-])[2-9]\d\d\1\d{4}(?!\d)/.test(text.slice(index + at, index + at + 13))) break;
      // An address behind the number: 0043 1 234567 93.184.216.34
      if (count >= least && digits.length < 4 && addressBehind.test(text.slice(index + at + digits.length, index + at + digits.length + 14))) break;
      if (digits !== '0' || row[at - 1] !== '(' || row[at + 1] !== ')') count += digits.length;
      if (count > high) break;
      if (count >= least && !/[\p{L}\p{N}_]/u.test(text[index + at + digits.length] ?? '')) best = at + digits.length;
    }
    // 00184 06 12 34 56 78 is a postcode or customer number and a phone number, 00225 01 71 23 45 67 a number of another country.
    const head = best && /^00\d{3}[ \u00a0-]{1,2}(?=0[1-9])/.exec(whole)?.[0].length, own = head && findPhones(text.slice(index, index + 40))[0];
    if (own && own.index === head && head + own.text.length > best) continue;
    // Order numbers, and the places of 0,0033612345678
    if (!best || /^\d+$/.test(row.slice(0, best)) && (otherNumber.test(sameCell(digitsBefore(text, index))) || /(?<!\d)0,$/.test(text.slice(Math.max(0, index - 3), index)))) continue;
    best = endOfDialled(text.slice(index, index + 90).split(/[\n\0]/, 1)[0], best, prefix.length + land.code.length + least, land.known && least === high);
    const start = text[index - 1] === '(' && /^[^(]*\)/.test(row) ? index - 1 : index;
    found.push({ index: start, text: text.slice(start, index + best) });
    pattern.lastIndex = index + best;
  }
  // 918 [008 893 28662] is a number in Spain and a postcode, 003 421 35 40 [312] 555 0147 are two numbers.
  return withOtherReading(text, found, row => findPhones(row).filter(phone => oneLayout.test(evenSpaces(phone.text))));
}
// Whether a number is one of a list. On a line of its own nothing else may stand behind it, or a word as behind the one before: "555-0147 home\n555-0199 work".
// 5 628 629 is an amount.
const mayBeListed = (text, { index, text: value }, gap) => !notPhone.test(value) && !/^[1-9]\d?(?:[ \u00a0]\d{3}){2}$/.test(value) && !/^\d+\.\d+$/.test(value) && !isTimetable(value) && !(/^\d{1,3}(?:\.\d{1,3}){3}$/.test(value) && isAddress(value))
  && !unitBehind.test(digitsAfter(text, index + value.length)) && !(/^[^\p{L}]*\n/u.test(gap) && !/^[ \t\r]*(?:$|[\n,;/&|()"'”’\]])/.test(text.slice(index + value.length, index + value.length + 12)));
// 003 421 35 40 0170-0479765: behind two zeros findPhones() takes what follows for the rest of a long number.
function phonesBehind(text, { index, text: value }, next) {
  const from = index + value.length, end = Math.min(next?.index ?? Infinity, from + 60);
  const row = value.startsWith('00') ? text.slice(from, end).match(/^[ \u00a0./()-]{1,3}\d[\d \u00a0./()-]*/)?.[0] : '';
  return row?.replace(/\D/g, '').length > 8 ? findPhones(row).map(phone => ({ index: from + phone.index, text: phone.text })) : [];
}
// 5511912345678 behind "Phone 1:" or below "Phone": 13 digits and more, as many as the country allows. Behind "ts" or alone they are a time stamp.
const longNumber = /(?<![\p{L}\p{N}_.:/+-])[1-9]\d{12,14}(?![\p{L}\p{N}_]|[.:/-]\d)/gu;
function withLongNumbers(text, matches, lines) {
  const more = all(text, longNumber).filter(match => {
    const land = readCountry(match.text), count = match.text.length - land?.code.length;
    return land?.known && count >= land.least && count <= land.high && isPhone(text, match, lines);
  });
  return more.length ? addMatches(text, matches, more) : matches;
}
// +1 312 555-0147, also with a line break or tab between two groups.
const abroad = /\+\d{1,3}[\s-]?\(?\d{3}\)?[\s-]\d{3}[\s-]\d{4}/g;
const layoutOf = value => value.replace(/\d/g, '0');
function findAllPhones(text, source) {
  const found = all(text, abroad);
  let rest = text;
  for (const narrow of [true, false]) {
    const cells = splitCells(rest, narrow);
    if (!narrow && cells === splitCells(rest, true)) break;
    const lines = readLines(cells, rest), matches = withLongNumbers(cells, phonesOf(cells, allPhones(cells)), lines).flatMap((match, i, all) => [match, ...phonesBehind(cells, match, all[i + 1])]), hidden = matches.map(match => phoneInside(cells, match, lines));
    // findPhones() parts a row of digits in one way: "04313 912 345 612 70869" is 04313 912 345 and 612 70869. The number may be 912 345 612
    // as well, so what stands directly beside a phone number in such a row is hidden with it. Behind 415.555.0132 it is something else.
    // The numbers behind the first one of a list, as in "Tel: 2123 4567, 2123 4568". The one in front may be blanked out already, as in
    // "Tel: 0049 30 1234567, 2123 4568".
    const isNamed = index => { const before = rest.slice(Math.max(0, index - 40), index); return phoneLabel.test(before) || called.test(before) || phoneWord.test(before) || /\n[-*•·\s]*$/.test(before) && phoneHeading.test(lines.listHeading(index)); };
    let last = { start: 0, end: 0 };
    matches.forEach((match, i) => {
      const { index, text: { length } } = match, from = Math.max(last.end, index - 60), end = from + rest.slice(from, index).lastIndexOf('\0') + 1;
      if (end > from) {
        let start = end;
        while (rest[start - 1] === '\0') start--;
        last = end - start > 6 && isNamed(start) ? { start, end } : { start: 0, end: 0 };
      }
      const gap = last.end && index - last.end < 60 ? rest.slice(last.end, index) : '';
      const listed = Boolean(gap) && mayBeListed(cells, match, gap) && (listSign.test(gap)
        || looseSign.test(gap) && layoutOf(source.slice(last.start, last.end)) === layoutOf(match.text) && !otherNumber.test(gap) && !quantity.test(gap) && !partNumber.test(gap));
      // Tel: 0171-1234567  9876543210. Two spaces stand between two numbers of a list, or between the columns of a table.
      const isSecond = !listed && /^[ \u00a0]{2}$/.test(gap) && /^[1-9](?:[ \u00a0-]?\d){8,11}$/.test(match.text) && mayBeListed(cells, match, gap);
      if ((listed || isSecond) && !hidden[i].length) hidden[i] = [match];
      last = hidden[i].length && (listed || isSecond || isNamed(index)) ? { start: index, end: index + length } : { start: 0, end: 0 };
    });
    const touches = i => Boolean(matches[i] && matches[i + 1]) && /^(?:[ \u00a0]{1,2}|[ \u00a0]?[-–][ \u00a0]?)$/.test(cells.slice(matches[i].index + matches[i].text.length, matches[i + 1].index));
    // 200 5120 behind 415.555.0132 is something else.
    const isClear = i => !/^\d+(?: - |\D)?[\d \u00a0]+$/.test(matches[i].text) && hidden[i][0]?.text.length === matches[i].text.length;
    // 1 250 000 EUR, 1 250 000 and 120.50 behind a phone number and a hyphen between spaces
    const isAmount = i => (/ [-–] ?$/.test(cells.slice(Math.max(0, matches[i].index - 3), matches[i].index)) || /^ [-–] /.test(cells.slice(matches[i].index + matches[i].text.length, matches[i].index + matches[i].text.length + 3)))
      && (unitBehind.test(digitsAfter(cells, matches[i].index + matches[i].text.length)) && !/^[0(+]/.test(matches[i].text) || /^[1-9]\d?(?:[ .]\d{3})*[ .]\d\d0[ .]000$|^[1-9]\d*(?:[ .]\d{3})*[.,]\d\d(?![\d.,])/.test(matches[i].text));
    const isBeside = (i, step) => !isAmount(i) && touches(Math.min(i, i + step)) && (hidden[i + step].length ? !isClear(i + step) || matches[i].text.replace(/\D/g, '').length > 7
      : touches(Math.min(i + step, i + 2 * step)) && hidden[i + 2 * step].length > 0 && !isClear(i + 2 * step));
    const isHidden = i => hidden[i]?.length > 0 || isBeside(i, -1) || isBeside(i, 1);
    // 2020 089 350 421 41 2023, 2020 612 345 678 2023: findPhones() cuts the number between two years in two.
    matches.forEach((match, i) => {
      if (hidden[i].length || hidden[i + 1]?.length !== 0 || !touches(i)) return;
      const row = cells.slice(match.index, matches[i + 1].index + matches[i + 1].text.length), first = evenSpaces(row).match(/^\d{1,5} (?=[1-9]\d* \d+ \d|0[1-9])/)?.[0].length;
      for (const behind of first ? [/$/, / \d{1,5}$/] : []) {
        const part = { index: match.index + first, text: row.slice(first).replace(behind, '') };
        if (!anyLayout.test(evenSpaces(part.text)) || !/^(?:\D*\d){9,12}$/.test(part.text) || !isPhone(cells, part, lines)) continue;
        found.push(part);
        break;
      }
    });
    const covers = (i, at) => hidden[i].some(({ index, text }) => index <= at && at < index + text.length);
    matches.forEach((match, i) => {
      const { index, text: { length } } = match, after = index + length;
      if (!hidden[i].length) {
        if (isHidden(i)) found.push(match);
        return;
      }
      // 11 in 0170-1475692 11 90718-6874, between two of them
      if (touches(i) && !covers(i, after - 1) && isHidden(i + 1) || touches(i - 1) && !covers(i, index) && isHidden(i - 1)) found.push(match);
      const whole = hidden[i][0].index === index && hidden[i][0].text.length === length;
      const more = whole ? sharedLength(match.text, cells.slice(Math.max(0, index - 3), index), cells.slice(after, Math.min(after + 40, hidden[i + 1]?.[0]?.index ?? Infinity))) : 0;
      // 512 762 0171 4621191 can also be read as 512 762 0171 and a local number, 93718 06436 2024 as 93718 06436 and a year.
      // In 06 05 91 51 06 11 95396-6246 the 11 is the area code of the next number, so the 06 begins the first one.
      const before = whole && (!isPairs(evenSpaces(match.text)) || touches(i) && brazilian.test(matches[i + 1].text)) ? lengthInFront(match.text, cells.slice(Math.max(0, index - 20), index)) : 0;
      if (before) found.push({ index: index - before, text: cells.slice(index - before, after) });
      found.push(...hidden[i], ...more ? [{ index, text: cells.slice(index, after + more) }] : []);
    });
    rest = blankOut(rest, found);
  }
  // Two that overlap are one.
  const joined = [];
  for (const { index, text: { length } } of found.sort((a, b) => a.index - b.index)) {
    const last = joined.at(-1), end = index + length;
    if (last && index < last.index + last.text.length) last.text = text.slice(last.index, Math.max(end, last.index + last.text.length));
    else joined.push({ index, text: text.slice(index, end) });
  }
  return joined;
}
// The digits of a card and of a phone number beside it can have the check digit of a card together, and those of two phone numbers as well:
// 4538 8649 9550 8282 [333] 9198697, 138 [5441 5438 0438 695] 506. cardsAndPhones() says how far such a place goes. It gets the digits around the
// card. Cards in the layouts that most have, such as 4-4-4-4, end where they seem to end.
const withPhonesBeside = (text, cards) => withOtherReading(text, cards, cardsAndPhones, value => !/^(?:4-4-4-4|4-6-[45])$/.test(value.replace(/\d+/g, group => group.length).replace(/\D/g, '-')));
// Covers what another search finds in the same row of digits if that begins or ends inside of a place.
function withOtherReading(text, places, find, isOpen = () => true) {
  return addMatches(text, places, places.flatMap(({ index, text: value }) => {
    const end = index + value.length;
    if (!/\d[ \u00a0./()-]{1,2}$/.test(text.slice(Math.max(0, index - 3), index)) && !/^[ \u00a0./()-]{1,2}\d/.test(text.slice(end, end + 3)) || !isOpen(value)) return [];
    const front = text.slice(Math.max(0, index - 40), index).match(/[\d ()+./\u00a0-]*$/)[0].replace(/^\d+/, index > 40 ? zeros : '$&'), row = front + value + text.slice(end, end + 40).match(/^[\d ()+./\u00a0-]*/)[0], start = index - front.length;
    return find(row).map(match => ({ index: start + match.index, text: match.text })).filter(match => match.index < end && match.index + match.text.length > index);
  }));
}
// Two spaces end a number as well, unless all of its groups are written that way.
function findSureCards(text) {
  const cells = text.replace(cellGap, zeros), lines = readLines(cells, text);
  // In the text up to a card the number has to be one to its end.
  const cards = withPhonesBeside(cells, cardsInLayout(cells, (phone, part) => part ? phoneInside(part, phone, readLines(part, part)).some(({ index, text: { length } }) => index + length >= phone.index + phone.text.length) : phoneInside(cells, phone, lines).length > 0));
  // [4282 1734 6645 2246 86796] 20600: two readings of a card that reach into the number behind it
  return addMatches(cells, cards, cards.filter(({ text }) => /^\d{4}(?:\D\d{4}){3}\D\d{5}$/.test(text)).flatMap(card => phonesOver(cells, card)));
}
function findOtherCards(text) {
  const found = [], narrow = text.replace(cellGap, zeros);
  for (const split of narrow === text ? [splitCells] : [() => narrow, splitCells]) {
    const rest = blankOut(text, found), cells = split === splitCells ? splitCells(rest) : narrow, lines = readLines(cells, rest);
    const isOne = (index, value) => !isAbroad(cells, index, value) && isCard(cells, index, value, lines);
    // Several groups of digits in a row may lie over the same phone number.
    const known = new Map();
    const isKnown = phone => { const key = phone.index * 100 + phone.text.length; if (!known.has(key)) known.set(key, phoneInside(cells, phone, lines).length > 0); return known.get(key); };
    found.push(...findCardCandidates(cells, isKnown, knownPhones(cells)).flatMap(card => isOne(card.index, card.text) ? [card]
      : cardInside(card.text, (at, part) => isOne(card.index + at, part)).map(part => ({ index: card.index + part.index, text: part.text }))));
  }
  return withCutPhones(text, found);
}
const isWrittenCard = value => cardGroups.test(value) && isIssued(value.replace(/\D/g, ''));
// A phone number that begins in a card that is not written like one and ends behind it, 5830 [0532 530 30 16 9], or begins in front of it: 5430 0171 2345678
const phoneStart = /^(?:\(?0[1-9]|[78][ -]\(?[3489]\d\d|\(?[1-9][1-9]\)? 9 ?\d{4}-)/;
function phonesOver(text, { index, text: value }) {
  // 11 95028-[5665 0170 9631520]: a hyphen in front of a card with spaces belongs to a phone number, unless the card
  // is written as most are.
  const before = text.slice(Math.max(0, index - 18), index), isWritten = isWrittenCard(value);
  if (isWritten && !(/\d-$/.test(before) && !value.includes('-') && !/^\d{4}(?:\D\d{4}){3}$|^\d{4}\D\d{6}\D\d{4,5}$/.test(value))) return [];
  const front = /(?<!\d)(?:19|20)\d\d-\d\d-\d\d[ \u00a0]$/.test(before) ? '' : (before.match(/(?<![\d.,:/])0\d[ \u00a0]\d{1,3}[ \u00a0]\d{3}[ \u00a0]$/) ?? before.match(/(?<![\d.,:/])\(?\d{1,5}\)?[ \u00a0-](?:\d{1,5}[ \u00a0-])?$/))?.[0] ?? '', end = index + value.length;
  if (!front && !/^[ \u00a0-]\d/.test(text.slice(end, end + 2))) return [];
  const from = index - front.length, row = text.slice(from, end + 24).match(/^[\d ()\u00a0-]*\d/)[0], found = [];
  for (const { index: at } of row.matchAll(/(?<!\d)\(?\d/g)) {
    if (from + at >= end - 1) break;
    const own = evenSpaces(row.slice(at)).match(otherPhone)?.[0].length;
    if (!own && !phoneStart.test(row.slice(at))) continue;
    const phone = own ? { index: 0, text: row.substr(at, own) } : findPhones(row.slice(at))[0], last = from + at + phone?.text.length;
    if (phone?.index === 0 && last > index && (from + at < index || last > end && !isWritten)) found.push({ index: from + at, text: phone.text });
  }
  if (found.length || isWritten) return found;
  // 090-5042-7024-07385 and 11 94263-5494-00555, where findPhones() finds nothing
  return front && /^(?:0[1-9]\d{0,3}-|\(?[1-9][1-9]\)? 9 ?\d{4}-)/.test(row) ? [{ index: from, text: front + value }] : [];
}
// The digits of a phone number and of what stands beside it have the check digit of a card by chance: 44 [7700 943363 68049]. If the card
// begins or ends inside a phone number and is not written like one, both are covered. Behind digits that begin like a card, as in
// 4111 1111 11111111 12/27, stands more often its date.
function withCutPhones(text, cards) {
  cards = addMatches(text, cards, cards.flatMap(card => phonesOver(text, card)));
  const unsure = cards.filter(({ text: value }) => !isWrittenCard(value)).sort((a, b) => a.index - b.index);
  if (!unsure.length) return cards;
  let next = 0;
  const cut = allPhones(text).filter(({ index, text: { length } }, i, phones) => {
    while (unsure[next]?.index + unsure[next]?.text.length <= index) next++;
    const card = unsure[next];
    // Four digits and more behind the card are no month and no security number. Nor are three when the card begins with a whole phone number: [82040 48440 675 680] 082
    const front = phones[i - 1], isSecond = front && card?.index === front.index && front.index + front.text.length === index - 1 && [front, phones[i]].every(({ text: value }) => oneLayout.test(evenSpaces(value)) && value.replace(/\D/g, '').length > 8);
    return card?.index < index + length && (isSecond || index < card.index || !isIssued(card.text.replace(/\D/g, '')) || text.slice(card.index + card.text.length, index + length).replace(/\D/g, '').length > 3);
  });
  return addMatches(text, cards, cut);
}
// 192.168.001.020 with zeros in front, and 192.168.1.20.51234 with a port behind it, as tcpdump writes it
const findIPv4 = text => all(text, /(?<!\w|\d\.)\d{1,3}(?:\.\d{1,3}){3}(?=\.\d{1,5}(?!\w|\.\d)|(?!\w|\.\d))/g).filter(({ text: value }) => isAddress(value));
const isVersion = (source, index, value) => !/^(?:192\.168\.|127\.0\.0\.1$|172\.(?:1[6-9]|2\d|3[01])\.)/.test(value) && versionBefore.test(source.slice(Math.max(0, index - 24), index));
// ada@example.org.5 and ada@example..org, as version 1.1.0 found them. In the characters behind a row of a dump, |...i.c.@.G...cx.|, most full
// stops stand for bytes that are no characters. dumpStops() finds those.
const mail = /(?<![\w.%+-])[\w.%+-]+@[A-Za-z\d.-]+\.[A-Za-z]{2,}/g;
function findMails(text, source) {
  const plain = blankOut(text, dumpStops(source).map(index => ({ index, text: '.' }))), found = findEmails(plain);
  return [...found, ...all(blankOut(plain, found), mail).filter(({ text: value }) => !fileEnding.test(value))];
}

// In this order. What one has found is blanked out for the next ones.
const finders = [
  ['IBAN', findAccountNumbers],
  ['SSN', text => findSsns(text.replace(writtenOut, zeros))],
  ['Credit card', findSureCards],
  ['Phone', findDialled],
  ['Credit card', findOtherCards],
  ['Email', findMails],
  ['Phone', findAllPhones],
  ['IP address', (text, source) => [text.replace(writtenOut, zeros)].flatMap(plain => [...findIPs(plain), ...findIPv4(plain)]).filter(({ index, text: value }) => !isVersion(source, index, value))],
  ['SSN', text => findSsnsInside(text.replace(writtenOut, zeros))],
];
// Where a phone number in a row of digits begins and ends is often open: 3162 0244 2100 is 3162 0244 and a postcode, or a postcode and 0244 2100,
// and 659 007 500 2100 begins with 659 007 500 or with 007. Whatever rule found the number, the groups beside it are hidden too if they belong to it
// in the other reading: with them the row, or all of it but the last group, is written like a phone number. A year or an amount is none, nor
// is 01 at the beginning of a line, which counts the lines, nor the day in "le 05 06 28 60 64 47". 06 and 07 begin the mobile numbers of France.
const frontOf = /(?<![\d.,:/+(-])(?:0[1-9](?:[ \u00a0]\d\d){1,3}|\d{1,5})[ \u00a0]$/, behindOf = /^[ \u00a0]\d{1,5}(?!\d|[.,:/-]\d)/;
const noFront = /^(?:19\d\d|20[0-4]\d|0[1-589])\D$/, lineNumber = /(?:^|\n)[ \t]*0\d[ \u00a0]$/;
const wholeRow = new RegExp(`^(?:${[...clearLayouts, ...vagueLayouts].join('|')}|20 [378]\\d{3} \\d{4}|7[1-9]\\d\\d \\d{6}|0[1-9](?: \\d\\d){4}|0[1-9]\\d{1,3} \\d{6,8})$`);
function withNeighbors(text, found) {
  let last = 0;
  return found.map((match, i) => {
    const { type, index, text: value } = match, end = index + value.length, from = last;
    last = end;
    if (type !== 'Phone' && type !== 'Credit card' || !/^\d[\d \u00a0]*$/.test(value)) return match;
    const front = frontOf.exec(text.slice(Math.max(from, index - 13), index))?.[0];
    if (front && !noFront.test(front) && !lineNumber.test(text.slice(Math.max(0, index - 20), index))) {
      const row = evenSpaces(front + value), before = digitsBefore(text, index - front.length);
      if ([row, row.slice(0, row.lastIndexOf(' '))].some(part => wholeRow.test(part)) && !otherNumber.test(sameCell(before)) && !amountInFront.test(before + front)) return { type, index: index - front.length, text: front + value };
    }
    // Of 12 20 7823 7936 10115 some rules find 12 20 7823, which is no number.
    const behind = type === 'Phone' && /^[1-9]/.test(value) && !wholeRow.test(evenSpaces(value)) && behindOf.exec(text.slice(end, end + 8))?.[0];
    if (!behind || !wholeRow.test(evenSpaces(value + behind).replace(/^\d+ /, '')) || found[i + 1]?.index < end + behind.length) return match;
    last = end + behind.length;
    return { type, index, text: value + behind };
  });
}
export const personalDataTypes = ['IBAN', 'Credit card', 'Email', 'SSN', 'Phone', 'IP address'];
function blankOut(text, matches) {
  const pieces = [];
  let last = 0;
  for (const { index, text: { length } } of matches.sort((a, b) => a.index - b.index)) {
    if (index < last) continue;
    pieces.push(text.slice(last, index), '\0'.repeat(length));
    last = index + length;
  }
  return pieces.length ? pieces.join('') + text.slice(last) : text;
}

// Matches that overlap are one. One that begins or ends inside an IP address or social security number covers all of it, as in
// [5518812052-583]-18-1991, and one that lies in it is no other number: 12/27/81.[20.112.90]
function joinMatches(type, matches, whole, source) {
  const joined = [];
  let next = 0;
  for (const { index, text: { length } } of matches.sort((a, b) => a.index - b.index)) {
    let start = index, end = index + length;
    while (whole[next]?.index + whole[next]?.text.length <= start) next++;
    if (type !== 'IP address' && type !== 'SSN' && whole[next]?.index <= start && end <= whole[next].index + whole[next].text.length) continue;
    for (let i = next; whole[i]?.index < end; i++) { start = Math.min(start, whole[i].index); end = Math.max(end, whole[i].index + whole[i].text.length); }
    const last = joined.at(-1);
    if (last && start < last.end) last.end = Math.max(last.end, end); else joined.push({ start, end });
  }
  return joined.map(({ start, end }) => ({ index: start, text: source.slice(start, end) }));
}

// ---- The floor: what version 1.1.0 hid ----

// The patterns of version 1.1.0 for account numbers, cards, social security numbers and IP addresses, as they were there. Whatever the rules
// above make of a line, what these four find is hidden as well, so that nothing becomes readable that 1.1.0 hid. Left out are only its false
// alarms: versions (see isVersion), rows of a dump, the number of a part such as 555-12-3456-7, and those listed at findCardsAsBefore. The pattern for phone
// numbers is not here: it took dates, amounts and IDs for phone numbers.
const oldIban = /\b[A-Z]{2}\d{2}(?: ?[A-Z\d]{4}){3,7}(?: ?[A-Z\d]{1,3})?\b/g;
const oldSsn = /\b(?!000|666|9)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g;
const oldAddress = /\b\d{1,3}(?:\.\d{1,3}){3}\b/g;
function findAsBefore(source) {
  const ibans = all(source, oldIban).filter(({ text }) => hasAccountCheck(text.replaceAll(' ', '')));
  // An account number came before a card there: in "GB41 WEST 9015 8211 1552 54 07:57" the 07 belongs to neither.
  let next = 0;
  const cards = findCardsAsBefore(withoutDumps(source)).filter(({ index, text: { length } }) => {
    while (ibans[next]?.index + ibans[next]?.text.length <= index) next++;
    return !(ibans[next]?.index < index + length);
  });
  const isPart = ({ index, text: { length } }) => /^-\d/.test(source.slice(index + length, index + length + 2)) && partNumber.test(source.slice(Math.max(0, index - 30), index));
  const found = { IBAN: ibans, 'Credit card': cards, SSN: all(source, oldSsn).filter(match => !isPart(match)), 'IP address': all(source, oldAddress).filter(({ index, text }) => isAddress(text) && !isVersion(source, index, text)) };
  found['Credit card'] = addMatches(source, cards, cards.flatMap(card => phonesOver(source, card)));
  // One of a kind may overlap one of another kind, never one of its own.
  return Object.entries(found).map(([type, matches]) => matches.map(match => ({ type, ...match })));
}

// Version 1.1.0 took every row with the check digit of a card for one, also a phone number and what stood beside it. The row is no card, but the
// phone number in it stays hidden.
function findPhonesAsBefore(source, found) {
  const phones = [], lines = readLines(source, source);
  let next = 0;
  for (const { 0: row, index } of source.matchAll(/\b(?:\d[ -]?){13,19}\b/g)) {
    if (!/\d[ -]\d/.test(row) || !hasCheckDigit(row.replace(/\D/g, ''))) continue;
    const end = index + row.length;
    while (found[next]?.index + found[next]?.text.length <= index) next++;
    if (found[next]?.index <= index && found[next].index + found[next].text.length >= end) continue;
    const first = Math.max(0, index - 60), from = first + source.slice(first, index).lastIndexOf('\n') + 1, behind = source.slice(end, end + 60).split('\n', 1)[0];
    for (const { index: at, text } of findPhones(source.slice(from, end) + behind)) {
      const start = from + at, stop = start + text.length, groups = text.split(/\D+/).filter(Boolean), before = source.slice(Math.max(0, start - 40), start);
      if (start >= end || stop <= index || start < phones.at(-1)?.index + phones.at(-1)?.text.length || notPhone.test(text) || /^\d+$/.test(text) || isTimetable(text.replace(/^\d{1,3} /, ''))) continue;
      // #17 [912 320 816] 10115 Berlin, 9 [3645 4658 4505 46]: the rules have already said which part it is.
      let known = next;
      while (found[known]?.index < stop && (!(found[known].type === 'Phone' || isWrittenCard(found[known].text)) || found[known].index + found[known].text.length <= start)) known++;
      if (found[known]?.index < stop) continue;
      // Rows of small numbers, 7 425 689, 1225 2024 and 2020-02815 are none, whatever their check digit is.
      const isClear = [...text.matchAll(/(?<!\d)\(?\d/g)].some(({ index: at }) => phoneStart.test(text.slice(at)) && text.slice(at).replace(/\D/g, '').length > 8 && !isPairs(evenSpaces(text)));
      if (!isClear && (isRow(text) || isEven(groups) || lines.inTable(index, 0.05, isPhoneRow) || quantity.test(sameCell(before)) || /^\d{1,2}(?: \d{1,2}){4}|^\d{1,2}(?: \d{3}){2}(?!\d)|(?<!\d)(?:19|20)\d\d-\d{4,5}(?!\d)|^1\d{3} (?:19|20)\d\d$/.test(text))) continue;
      phones.push({ type: 'Phone', index: start, text });
    }
  }
  return phones;
}

// What findPersonalData() has left readable although it could be a phone number or card, as Text Redactor takes it for one: rows of small numbers,
// sizes, parts of longer numbers. The rules above have a reason in each case, but only who knows the text can tell. Not among them are numbers
// that nobody would take for one: part numbers, 114.61 0 256, 2026 -0400, 0000 0001 and 4294967295.
const isFigure = value => notPhone.test(value) || /\d\.\d.*[ \u00a0]|[ \u00a0].*\d\.\d|[ \u00a0]-\.?\d/.test(value) || /^[01\D]*$/.test(value) || isPowerOfTwo(value);
const isPowerOfTwo = value => /^\d{8,}$/.test(value) && [-1, 0, 1].some(more => Number.isInteger(Math.log2(Number(value) + more)));
// With `possible`, the result of findPossible(), only numbers that the choice "Hide uncertain numbers too" hides are named, so not the amount 8 313 577 kr.
export function findDoubtful(written, found, possible) {
  const text = blankOut(plainDigits(written), found.map(({ start, value }) => ({ index: start, text: value })));
  let next = 0;
  const isPossible = ({ index, text: { length } }) => {
    while (possible[next]?.end <= index) next++;
    return possible[next]?.start < index + length;
  };
  return [...new Set(addMatches(text, cardsAndPhones(text), findPhones(text)).filter(({ text: value }) => !isFigure(value)).filter(match => !possible || isPossible(match)).map(({ index, text: value }) => written.substr(index, value.length)))];
}
// written may have digits of other scripts: ４１１１, ٤١١١. The finders read them as 0 to 9, and the result shows what was written.
export function findPersonalData(written) {
  try { return findAllData(written); } finally { lastRead = null; }
}
function findAllData(written) {
  const source = plainDigits(written);
  let found = [];
  const plain = source.replace(writtenOut, zeros);
  const whole = [...findIPv4(plain).filter(({ index, text: value }) => !isVersion(source, index, value)), ...findSsnsInside(plain)].sort((a, b) => a.index - b.index);
  let text = source.replace(uuid, zeros);
  for (const [type, find] of finders) {
    const matches = joinMatches(type, find(text, source), whole, source);
    for (const { index, text: value } of matches) found.push({ type, index, text: value });
    text = blankOut(text, matches);
    if (type === 'IBAN') text = withoutDumps(text).replace(noNumber, blankNoNumber);
  }
  // What overlaps is one. The rules above name it if they found a part of it.
  for (const matches of findAsBefore(source)) found = addMatches(source, found, matches);
  found = withNeighbors(source, addMatches(source, found, findPhonesAsBefore(withoutDumps(source), found)));
  return found.map(({ type, index, text: value }) => ({ type, value: written.substr(index, value.length), start: index, end: index + value.length }));
}
