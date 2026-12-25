// Letters of other scripts that look like a Latin letter or a digit, and the scripts that a word is written in. No page access.

// The first character of each group is the one that the others look like. From confusables.txt of Unicode 17 (security
// data, UTS #39), with ε, κ, μ, τ and χ added. Left out are characters that normalize('NFKC') turns into a plain one, and
// scripts such as Arabic or Devanagari, where a single letter resembles a Latin one but no word does.
const TABLE = `0𑣠 1𐌠 2ƧϨᒿꙄꛯꝚ 3ƷȜЗӠⲜⳄⳌꝪꞫ𑣊𖼻 4Ꮞ𑢯 5Ƽ𑢻 6ϬбᏮⳒⳓⳜ𑣕 7𐓒𑣆 8Ȣȣ𐌚 9ⳊⳋꝮ𑢬𑣌𑣖 AΑАᎪᗅꓮ𐊠𖽀 BΒВᏴᗷⲂꓐꞴ𐊂𐊡𐌁 CϹСᏟⲤꓚ𐊢𐌂𐐕𐔜𑣩𑣲 DᎠᗞᗪꓓ EΕЕᎬⴹꓰ𐊆𑢦𑢮 FϜᖴꓝꞘ𐊇𐊥𐔥𑢢𑣂 GԌᏀᏳꓖ HΗНᎻᕼⲎꓧ𐋏 IƖΙІӀᛁⲒꓲ𐊊𐌉𖼨
  JͿЈᎫᒍꓙꞲ KΚКᏦᛕⲔꓗ𐔘 LᏞᒪⳐꓡ𐐛𐔦𑢣𑢲𖼖 MΜϺМᎷᗰᛖⲘꓟ𐊰𐌑 NΝⲚꓠ𐔓 OΟОՕⲞⵔꓳ𐊒𐊫𐐄𐓂𐔖𑢵 PΡРᏢᑭⲢⳎꓑ𐊕 Qⵕ RƦᎡᏒᖇꓣ𐒴𖼵 SЅՏᏕᏚꓢ𐊖𐐠𖼺 TΤТᎢⲦꓔ𐊗𐊱𐌕𑢼𖼊 UՍᑌꓴ𐓎𑢸𖽂 VѴᏙᐯⴸꓦꛟ𐔝𑢠𖼈 WԜᎳᏔꓪ𑣦𑣯 XΧХᚷⲬⵝꓫꞳ𐊐𐊴𐌗𐌢𐔧𑣬
  YΥϒУҮᎩᎽⲨꓬ𐊲𑢤𖽃 ZΖᏃꓜ𐋵𑢩𑣥 aɑαа bƄЬᏏᑲᖯ cϲсᴄⲥꮯ𐐽 dԁᏧᑯꓒ eеҽ℮ꬲε fƒքẝꞙꬵ gƍɡցᶃ hһհᏂ iıɩɪιіւᎥιⲓꙇꭵ𑣃 jϳј kκ lǀӏⵏ m𑣣 nոռ oοσϭоօჿᴏᴑⲟꬽ𐐬𐓪𑣈𑣗 pþƿρϱϸрⲣⳏ qԛգզ rгᴦⲅꭇꭈꮁ sƽѕꜱꮪ𐑈𑣁
  tτ uʋυսᴜꞟꭎꭒ𐓶𑣘μ vνѵᴠꮩ𑣀 wɯшѡԝաᴡⲽꮃ xхᕁᕽχ yɣʏγуүყᶌỿⲩꭚ𑣜 zᴢꮓ𑣄`;
const alike = new Map(TABLE.split(/\s+/).flatMap(group => { const [plain, ...others] = group; return others.map(char => [char, plain]); }));
// Ordinary signs in many languages, not letters in disguise.
const ORDINARY = 'ªºµℹ';
function plainLetter(char) {
  if (alike.has(char)) return alike.get(char);
  if (char < '\x80' || ORDINARY.includes(char) || !/[\p{Lu}\p{Ll}\p{Lt}\p{Lo}\p{Nl}\p{Nd}\p{So}]/u.test(char)) return char;
  const folded = char.normalize('NFKC');
  // Letters in a circle or square, and several letters in one character such as ﬁ or Ⅳ. Signs such as ™ and ㎏ stay.
  return /^[A-Za-z\d]$/.test(folded) || /^\p{Script=Latin}{2,}$/u.test(folded) && !/\p{So}/u.test(char) ? folded : alike.get(folded) ?? char;
}
const known = new Map();
/** What a character looks like: "a" for а, "ë" for ё, the character itself when it looks like nothing else. */
export function looksLike(char) {
  if (char < '\x80') return char;
  if (!known.has(char)) {
    // An accent stays when the letter below it has a double.
    const parts = [...char.normalize('NFD')], plain = parts.map(plainLetter), same = char.normalize('NFC');
    // The Kelvin sign is another character for K itself.
    known.set(char, plain.some((part, i) => part !== parts[i]) ? plain.join('').normalize('NFC') : /^\p{Script=Latin}$/u.test(same) ? same : char);
  }
  return known.get(char);
}
// Chinese, Japanese and Korean letters and their punctuation
const asian = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\u3000-\u303f\uff00-\uffef]/u;
// Signs that pass for the slash, dot or colon of an address.
const signs = new Map([...'⁄∕╱⟋⧸／'].map(char => [char, '/']).concat([...'․．𝅭ꓸ'].map(char => [char, '.']), [...'ː˸∶꞉：'].map(char => [char, ':'])));
// A letter in a circle or square that belongs to a word or an address. Alone, or among Chinese or Japanese characters, it is
// a sign for itself: the Ⓜ of a station, or Ⓐ before the first of several points.
const CIRCLED = String.raw`[\u24b6-\u24e9\u{1f12b}\u{1f12c}\u{1f130}-\u{1f149}]`;
const IN_WORD = String.raw`(?:${CIRCLED}|(?![\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}])[\p{L}\p{N}])`;
const circled = new RegExp(CIRCLED, 'u'), circledInWords = new RegExp(String.raw`(?<=${IN_WORD}\ufe0f?[.@:/-]?)${CIRCLED}|${CIRCLED}(?=\ufe0f?[.@:/-]?${IN_WORD})`, 'gu');
/**
 * Every look-alike of a text as { at, char, like }, with `at` counted in characters, and the text with all of them replaced.
 * Signs count behind a letter or digit that is or looks Latin, behind another such sign, and behind ":" or "/". Behind Chinese
 * and Japanese characters they are ordinary signs.
 */
export function findLookAlikes(text) {
  const found = [], plain = [];
  const inWords = new Set(Array.from(text.matchAll(circledInWords), ({ index }) => index));
  let at = 0, index = 0, last = '', wasSign = false, inAsian = false;
  for (const char of text) {
    const isSign = signs.has(char) && (wasSign || /[A-Za-z\d]/.test(last) || /[:/]/.test(last) && !inAsian);
    const like = isSign ? signs.get(char) : char > '\u24b5' && circled.test(char) && !inWords.has(index) ? char : looksLike(char);
    if (like !== char) found.push({ at, char, like });
    plain.push(like);
    last = like;
    wasSign = isSign;
    if (!/[:/]/.test(like)) inAsian = asian.test(like);
    index += char.length;
    at++;
  }
  return { found, plain: plain.join('') };
}

const SCRIPTS = ['Latin', 'Cyrillic', 'Greek', 'Armenian', 'Georgian', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Bopomofo', 'Hebrew', 'Arabic', 'Syriac', 'Thaana', 'Nko', 'Devanagari', 'Bengali', 'Gurmukhi', 'Gujarati', 'Oriya', 'Tamil', 'Telugu', 'Kannada', 'Malayalam', 'Sinhala', 'Thai', 'Lao', 'Tibetan', 'Myanmar', 'Khmer', 'Mongolian', 'Ethiopic', 'Cherokee', 'Coptic', 'Lisu', 'Tifinagh', 'Runic', 'Vai', 'Yi', 'Bamum', 'Osage', 'Deseret', 'Miao', 'Warang_Citi', 'Canadian_Aboriginal', 'Old_Italic', 'Carian', 'Lycian', 'Elbasan']
  .map(name => [name.replace('_', ' '), new RegExp(`\\p{Script=${name}}`, 'u')]);
const scripts = new Map();
/** The script of a character by its Unicode property. Digits, signs and combining accents belong to none: "Common". */
export function scriptOf(char) {
  if (!scripts.has(char)) scripts.set(char, /[\p{Script=Common}\p{Script=Inherited}]/u.test(char) ? 'Common' : SCRIPTS.find(([, pattern]) => pattern.test(char))?.[0] ?? 'Other');
  return scripts.get(char);
}
// Chinese, Japanese and Korean use several scripts, and Latin letters among them, without spaces.
const together = [['Latin', 'Han', 'Hiragana', 'Katakana'], ['Latin', 'Han', 'Hangul'], ['Latin', 'Han', 'Bopomofo']];
/** The scripts of a word when they do not belong together, or an empty list. */
export function mixedScripts(word) {
  const used = new Set(Array.from(word, scriptOf));
  used.delete('Common');
  const names = [...used];
  return names.length > 1 && !together.some(group => names.every(name => group.includes(name))) ? names : [];
}
