// Bytes to text: finds the encoding of a file, decodes it and counts characters that were lost.
// Also reads mail headers: folded lines, encoded words (RFC 2047) and parameters (RFC 2231).

// Windows-1252 characters for the bytes 80 to 9f. The other bytes equal their character code.
const HIGH_1252 = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';
const LABELS = { 'utf-8': 'UTF-8', 'utf-16le': 'UTF-16 LE', 'utf-16be': 'UTF-16 BE', 'utf-32le': 'UTF-32 LE', 'utf-32be': 'UTF-32 BE', 'windows-1252': 'Windows-1252' };
// Names used in mails and old files that browsers do not know.
const ALIASES = { cp932: 'shift_jis', cp936: 'gbk', cp949: 'euc-kr', cp950: 'big5', 'cp-1252': 'windows-1252', utf8mb4: 'utf-8', cp65001: 'utf-8', cp50220: 'iso-2022-jp', cp50221: 'iso-2022-jp', 'iso-2022-jp-ms': 'iso-2022-jp' };

// The byte that Windows-1252 (or Latin-1) uses for a character, or -1.
export function windows1252Byte(char) {
  const at = HIGH_1252.indexOf(char);
  if (at >= 0) return at + 128;
  const code = char.codePointAt(0);
  return code <= 255 ? code : -1;
}
export const windows1252Char = byte => HIGH_1252[byte - 128] || String.fromCharCode(byte);
// One character per byte and back, for formats that mix text and raw bytes.
export function bytesToBinary(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 8192) out += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return out;
}
export function binaryToBytes(value) {
  const bytes = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) bytes[i] = value.charCodeAt(i);
  return bytes;
}
function decodeUtf32(bytes, littleEndian) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  const parts = [];
  let run = '';
  for (let i = 0; i + 4 <= bytes.length; i += 4) {
    const code = view.getUint32(i, littleEndian);
    run += code > 0x10ffff || (code >= 0xd800 && code < 0xe000) ? '\ufffd' : String.fromCodePoint(code);
    if (run.length > 65536) { parts.push(run); run = ''; }
  }
  return parts.join('') + run + (bytes.length % 4 ? '\ufffd' : '');
}
function decodeAs(bytes, encoding, fatal = false) {
  if (encoding.startsWith('utf-32')) {
    const text = decodeUtf32(bytes, encoding === 'utf-32le');
    if (fatal && text.includes('\ufffd')) throw new TypeError('Not valid ' + encoding);
    return text;
  }
  // Joined pieces of ISO-2022-JP hold two switches between character sets in a row, which browsers
  // count as an error. Only the last one has an effect.
  if (encoding === 'iso-2022-jp') bytes = binaryToBytes(bytesToBinary(bytes).replace(/(?:\x1b(?:\([BJI]|\$[@B]))+(?=\x1b(?:\([BJI]|\$[@B]))/g, ''));
  return new TextDecoder(encoding, { fatal, ignoreBOM: true }).decode(bytes);
}
const strict = (bytes, encoding) => { try { return decodeAs(bytes, encoding, true); } catch { return null; } };
// Encoding and length of the byte order mark, or ['', 0].
export function byteOrderMark(b) {
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return ['utf-8', 3];
  if (b[0] === 0xff && b[1] === 0xfe && b[2] === 0 && b[3] === 0 && b.length % 4 === 0) return ['utf-32le', 4];
  if (b[0] === 0 && b[1] === 0 && b[2] === 0xfe && b[3] === 0xff) return ['utf-32be', 4];
  if (b[0] === 0xff && b[1] === 0xfe) return ['utf-16le', 2];
  if (b[0] === 0xfe && b[1] === 0xff) return ['utf-16be', 2];
  return ['', 0];
}
// How much a reading looks like text. In real text most characters come from one script and share
// the high byte of their number, the low bytes differ, and there are spaces and line breaks.
function textScore(text) {
  const scripts = new Map(), highs = new Map(), lows = new Map();
  const count = (map, key) => map.set(key, (map.get(key) || 0) + 1), most = map => Math.max(0, ...map.values());
  let blanks = 0, round = 0, kana = 0, hindi = 0, indic = 0, breaks = 0, words = 0, last = 0, basic = 0;
  for (const char of text) {
    const code = char.codePointAt(0), high = code >> 8, low = code & 255, joined = high === last >> 8;
    last = code;
    if (code < 256) basic++;
    if (/[ \t\r\n\u3000]/.test(char)) { blanks++; continue; }
    count(scripts, scriptOf(char)); count(highs, high); count(lows, low);
    // Basic letters read the other way round, such as U+6100 for "a"
    if (!low && char !== '\u4e00') round++;
    // Letters of Gurmukhi, Gujarati, Malayalam and Sinhala, or a line break and the byte beside it. Only
    // letters stand next to each other or have a second byte that no cell of a table holds.
    if (high === 9 || high === 10 || high === 13) indic++;
    if (high === 10 || high === 13) { if (joined || (low < 32 && ![9, 10, 13].includes(low)) || low > 126) words++; else breaks++; }
    if (code > 0x3040 && code < 0x3100) kana++;
    else if (code >= 0x900 && code < 0x980) hindi++;
  }
  let letters = 0;
  for (const number of scripts.values()) letters += number;
  return { basic, score: most(scripts) + most(highs) - most(lows) - round + 2 * blanks, oneScript: most(scripts) >= letters * 0.9, varied: most(lows) < letters / 2, marks: Math.max(...[9, 44, 59, 124].map(byte => lows.get(byte) || 0)) > letters / 2, round: round > letters / 5, mostlyRound: round > letters / 2, breaks: breaks > 1 && words < breaks / 4, kana: kana > letters / 5, mostlyKana: kana > 2 && kana > letters / 2, hindi: hindi > letters / 3, indic: indic > letters / 2 };
}
// Counts what tells UTF-16 from other text: shares of basic characters and of control bytes that no
// text uses, and whether every second byte is 30 (`kana`) or 09 (`hindi`). Those are the high bytes of
// Japanese kana and of Hindi, but also the digit 0 and the tab, as in a table of single digits. `indic`
// is the same for 0a (Gurmukhi, Gujarati) and 0d (Malayalam, Sinhala), which are also line breaks.
// `cells` means ordinary characters with zero bytes at even and odd places between them.
function byteSigns(sample) {
  const half = sample.length / 2, at = { 0: [0, 0], 48: [0, 0], 9: [0, 0], 10: [0, 0], 13: [0, 0] }, paired = ([a, b]) => Math.max(a, b) > half / 2 && Math.min(a, b) < half / 4;
  let plain = 0, controls = 0;
  for (let i = 0; i < sample.length; i++) {
    const byte = sample[i];
    if ((byte >= 32 && byte < 127) || byte === 9 || byte === 10 || byte === 13) plain++;
    else if (byte < 32 && !(byte >= 7 && byte <= 12) && byte !== 26 && byte !== 27) controls++;
    if (at[byte]) at[byte][i % 2]++;
  }
  const [even, odd] = at[0], cells = Math.min(even, odd) > Math.max(even, odd) / 5 && plain + even + odd > sample.length * 0.9;
  return { cells, plain: plain / sample.length, controls: controls / sample.length, kana: paired(at[48]) || (controls >= sample.length * 0.02 && Math.max(...at[48]) > half / 5 && Math.min(...at[48]) < half / 20), hindi: paired(at[9]), indic: paired(at[10]) || paired(at[13]) };
}
// Finds UTF-16 or UTF-32 without a mark. Returns { encoding, certain } or undefined. The right reading
// has almost no unassigned or control characters and looks most like text. `certain` is false when
// another byte order is possible as well.
function wideEncoding(bytes, candidates) {
  const sample = bytes.subarray(0, 65536), found = [];
  for (const encoding of candidates) {
    if (bytes.length % (encoding.startsWith('utf-32') ? 4 : 2)) continue;
    const text = decodeAs(sample, encoding);
    const bad = (text.match(/[\p{Cn}\p{Co}\p{Cs}\ufffd]|(?![\t\n\f\r])\p{Cc}/gu) || []).length;
    if (text && bad <= text.length / 100) found.push({ encoding, ...textScore(text) });
  }
  // The bytes 30 00 are the digit 0 and not a wide space.
  found.sort((a, b) => sample.length === 2 && b.basic - a.basic || b.score - a.score);
  return found.length ? { ...found[0], certain: found.length < 2 || found[1].score < found[0].score * 0.75 } : undefined;
}
// UTF-8 with a few broken places is still UTF-8 when most of its special characters are intact.
const mostlyIntact = text => {
  const lost = (text.match(/\ufffd/g) || []).length;
  return (text.match(/[^\0-\x7f]/gu) || []).length - lost > lost;
};
// The Chinese characters in everyday use, from the first levels of the standards of China, Japan and Taiwan.
let everyday;
function isEveryday(char) {
  everyday ??= new Set([['gbk', 0xb0, 0xd7], ['shift_jis', 0x88, 0x98], ['big5', 0xa4, 0xc6]].flatMap(([name, from, to]) => {
    const pairs = [];
    for (let first = from; first <= to; first++) for (let second = 0x40; second < 0xff; second++) if (second !== 0x7f && (name !== 'gbk' || second > 0xa0)) pairs.push(first, second);
    return [...decodeAs(Uint8Array.from(pairs), name)];
  }).concat('瘾'));
  return everyday.has(char);
}
// The thousand or so characters of everyday words, in the forms of China, Taiwan and Japan. Two of them next to each other
// hardly ever come out of 8-bit text.
const COMMON = '的一是不了人我在有他这中大来上个国到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理美点月明其种声全工己话儿者向情部正名定女问力机给等几很业最间新什打便位因重被走电四第门相次东政海口使教西再平真听世气信北少关并内加化由却代军产入先山五太水万市眼体别处总才场师书比住员九笑性通目华报立马命张活难神数件安表原车白应路期叫死常提感金何更反合放做系计或司利受光王果亲界及今京务制解各任至清物台象记边共风战干接它许八特觉望直服毛林题建南度统色字请交爱让认算论百吃义科怎元社术结六功指思非流每青管夫连远资队跟带花快条院变联言权往展该领传近留红治决周保达办运武半候七必城父强步完革深区即求品士转量空甚众技轻程告江语英基派满式李息写呢识极令黄德收脸钱党倒未持取设始版双历越史商千片容研像找友孩站广改议形委早房音火际则首单据导影失拿网香似斯专石若兵弟谁校读志飞观争究包组造落视济喜离虽坏兴切存且吧吗哪谢昨午秒岁您答案词句符号码密页图频乐游戏软硬盘脑键标屏幕印复粘贴删除添修闭消确登录注册退搜索查载档错误警败状态默选择买卖价格店超菜饭茶咖啡牛奶鸡蛋米肉鱼酒药医母妈爸哥姐妹男狗猫鸟草树河湖桥街船票护照厨厕窗桌椅床灯衣鞋帽裤蓝绿黑紫灰春夏秋冬雨雪云晴热冷州津庆港澳湾汉韩俄玩睡醒坐跑借送寄付费额账户卡址邮箱编姓籍贯龄备称介绍链刷帮助返继续播停止暂栏列项类型测试验证签评欢忙累饿渴痛病康健危险静慢旧贵宜够零亿晚末假节礼祝福贺個來們為這國時說學對會過後麼開無現長樣動經頭還進種從與關點當實體機電話謝見書買賣錢車東門問間師愛歡樂請讓認識誰語讀寫聽號碼檔儲設錯誤貓魚鳥馬飛氣風雲陽熱燈飯麵雞產業務員區縣灣臺華將應發處數兩張幾裡邊帶網頁圖畫視頻檢測試驗記錄選擇輸標題項類別總價備註編輯刪複製貼閉啟確結束戶帳單據費額稅貨運歲週節禮醫藥麗龍萬億變際優質導圍黨軍戰議論調計訊資訂聯絡蘭紅綠藍黃銀鐵難覺聲歷歐亞義線組織給級約紙終統繼續術衛裝觀觸詞該詳誌課談譯護讚贈趙達違遠適遲鄉釋針鐘鎮陳陸隊階隨雙離雖靜順須預領願顯食養館髮鬥麥番考敗阪乳卵駅円値段税込様広売読駐禁営休図画検変追削戻録済申対応発支払収積庫単価総氏歳県町村郵歩降朝昼夜曜木土毎私彼僕俺君妻娘犬野塩砂糖薬歯気曇幹旅屋鍵窓靴傘克拉尔爾尼亚巴罗羅兰瓦塔布莱萊圣聖维維鲁魯埃塞苏蘇诺諾墨摩洛阿根廷葡萄牙挪威瑞典丹麦芬荷奥捷匈希腊臘伦倫敦黎柏纽约杭宁寧波濟連島岛';
let common;
const isCommon = char => (common ??= new Set(COMMON)).has(char);
// A character with a byte that no basic text holds, as in \u0b95 or \u4e00, but not in \u4e2d, which is "-N".
const unlikePair = code => [code >> 8, code & 255].some(byte => byte > 126 || byte < 32 && ![9, 10, 13].includes(byte));
// A byte that no text in an old encoding or UTF-8 has: a control byte other than those of line breaks, terminals and old
// programs.
const isControl = byte => byte > 0 && byte < 32 && !(byte >= 7 && byte <= 13) && byte !== 27;
// UTF-8 whose special characters are all letters of one alphabet. Korean in UTF-16 is such UTF-8 only by chance.
function isPlainUtf8(sample) {
  const letters = strict(sample, 'utf-8')?.match(/[^\0-\x7f]/gu) ?? [];
  return letters.length > 0 && ['Latin', 'Cyrillic', 'Greek', 'Hebrew', 'Armenian'].includes(scriptOf(letters[0])) && letters.every(char => /\p{L}/u.test(char) && scriptOf(char) === scriptOf(letters[0]));
}
// UTF-16 whose zero bytes all belong to blanks and other basic characters, between at least two letters of one kind: of an
// alphabet, where every second byte is the same, of kana and everyday Chinese characters, or of Korean. So short texts need
// no more than a line break, or than a digit or sign when the letters have bytes that basic text does not have.
function shortWide(sample) {
  if (sample.length % 2) return undefined;
  const basic = () => bytesToBinary(sample).replace(/[\0\s]/g, '');
  // Whether the bytes are words of small or of capital letters, as in 8-bit text, without signs that Windows-1252 lacks
  // or that hardly stand in a text.
  const inWords = between => bytesToBinary(sample).split(between).every(word => /^[^A-Za-zÀ-ÿ]*(?:(?:[A-ZÀ-Þ]?[a-zß-ÿ]+|[A-ZÀ-Þ]+)[^A-Za-zÀ-ÿ]*)?$/.test(word) && !/[\x81\x83\x86-\x89\x8b\x8d\x8f\x90\x98\x9b\x9d]/.test(word));
  // Whether nearly all bytes are letters in words of three or more, with at most one accent for each two basic letters.
  const isWriting = () => {
    const text = bytesToBinary(sample).replace(/[\0-\x20]/g, ''), runs = text.match(/[A-Za-zÀ-ÿ]+/g) ?? [];
    return runs.join('').length >= text.length - runs.length && runs.some(run => run.length > 3) && runs.every(run => /^(?:[A-ZÀ-Þ]?[a-zß-ÿ]+|[A-ZÀ-Þ]+|[a-z]+[A-Z][a-z]+)$/.test(run) && run.replace(/[^À-ÿ]/g, '').length <= run.length / 3);
  };
  // Whether the bytes are nothing but words with an accented letter, such as baskír in Windows-1252 and KRÍ in UTF-8.
  const isAccented = () => {
    const text = bytesToBinary(sample), utf8 = strict(sample, 'utf-8');
    const areWords = text => /[À-ſ]/.test(text) && text.match(/[^\0-\x20]+/g).every(run => /^[!-@]*(?:\p{Lu}?\p{Ll}{2,}|\p{Lu}{3,})[!-@]*$/u.test(run) && !/[^\0-ſ]/.test(run) && (!/[Ā-ſ]/.test(run) || /\p{L}{4}/u.test(run)));
    return utf8 !== null ? areWords(utf8) : areWords(text) && isWriting();
  };
  return ['utf-16le', 'utf-16be'].find(encoding => {
    let high = 0, letters = 0, blanks = 0, signs = 0, stops = 0, unlike = 0, pairs = 0, everydays = 0, controls = 0, odd = 0, commons = 0, besideBreak = false, breaks = false, low = -1, varied = false, inWord = false;
    for (const char of decodeAs(sample, encoding)) {
      const code = char.codePointAt(0);
      if (/[\t\n\r \u00a0]/.test(char)) { blanks++; inWord = false; continue; }
      if (/[\p{Cc}\p{Cn}\p{Co}\p{Cs}\ufffd\u3020-\u303f]/u.test(char)) return false;
      if (code < 256 || /[\u200b-\u201f\u2022\u2026\u3000-\u301f\uff01-\uff20]/.test(char)) { if (code < 128) signs++; else if (/[、。！，：；？]/.test(char)) stops++; inWord = false; continue; }
      if (code > 0xffff && /\p{Extended_Pictographic}/u.test(char)) { signs++; odd++; inWord = false; continue; }
      // No word begins with a small kana, but the text A0B0 is two of them.
      if (code > 0xffff || !inWord && /[ぁぃぅぇぉっゃゅょァィゥェォッャュョ]/.test(char)) return false;
      // Ethiopic has two high bytes, 12 and 13.
      const chinese = code > 0x30ff && isEveryday(char), kind = chinese || code >> 8 === 0x30 ? 0x30 : code >= 0xac00 && code < 0xd7a4 ? 0xac : code >> 7 === 0x26 ? 0x12 : code >> 8;
      if (letters++ && kind !== high) return false;
      high = kind;
      if (low >= 0 && (code & 255) !== low) varied = true;
      low = code & 255;
      if (chinese) everydays++;
      if (chinese && isCommon(char)) commons++;
      // 上, 三 and 不 are an N beside a tab or line break.
      if (code === 0x4e0a || code === 0x4e09 || code === 0x4e0d) besideBreak = true;
      if (/[\t\n\r]/.test(String.fromCharCode(code >> 8, code & 255))) breaks = true;
      if (unlikePair(code)) unlike++; else if (chinese) pairs++;
      if (unlikePair(code) && code & 255) odd++;
      if (isControl(code >> 8) || isControl(code & 255)) controls++;
      inWord = true;
    }
    if (letters < 2 || !blanks && !((signs || stops) && (odd || commons === letters)) && !(controls && varied)) return false;
    // The second byte of Gurmukhi and Malayalam is a line break, as in a list of digits.
    if (high === 10 || high === 13) return unlike > 0;
    if (high === 0xac) return !isPlainUtf8(sample);
    if (high !== 0x30) return high > 2 && high < 0x18 && (blanks || signs || letters > 2);
    // Kana can look like a hexadecimal number and Chinese like a word of six letters.
    if (!everydays) return unlike > 0 || !/^[\dA-F]+$/.test(basic());
    const words = inWords(controls ? /[\0-\x20-]+/ : /[\0-\x20]+/);
    if (commons === letters && (besideBreak || !words || !/[A-Za-z]{3}/.test(bytesToBinary(sample)))) return true;
    if (commons < letters / 2 && isWriting() || commons < letters && isAccented()) return false;
    // In 8-bit text an N stands next to a blank line or tab here, and all other bytes would make everyday characters. Two
    // characters are enough with another such letter or sign too, as in \u5229\u5f0a and \u520a\u7269. Only a few words are likely there.
    if ((besideBreak || breaks && letters === 2 && (commons || !words || /[!-@[-`{-~]/.test(basic()))) && everydays === letters) return !/^(?:\s(?:N(?:ew|ow|ot|et|or|ov|il|ur|aN)|[A-Za-z](?:ag|id|eg))|\tN(?:on|eu))\s\0(?:\s\0)*$/.test(bytesToBinary(sample));
    if ((blanks || !words) && (controls && everydays === letters || unlike && unlike >= pairs / 2)) return true;
    return everydays === letters && (commons || odd) && letters > (odd && !blanks ? 1 : 2) && !words;
  });
}
// Whether the characters outside of the basic ones are mostly such that 8-bit text with a few zero bytes makes: rare Chinese
// ones or signs, as "aa" is \u6161, those with a zero byte, and next to other scripts a single letter of a script whose
// second byte is a tab or line break. Between other letters, the Korean syllables outside of the standard for everyday use
// and the scripts from Yi to Ethiopic extensions count as rare too.
let korean;
const isUsualKorean = char => (korean ??= new Set(decodeAs(Uint8Array.from({ length: 25 * 94 * 2 }, (_, i) => i % 2 ? 0xa1 + (i >> 1) % 94 : 0xb0 + Math.floor(i / 188)), 'euc-kr'))).has(char);
function madeOfPairs(text) {
  const kinds = new Set(), highOf = char => char ? char.charCodeAt(0) >> 8 : -1;
  let letters = 0, rare = 0, lone = 0, chinese = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i), high = code >> 8;
    if (code < 256 || /\s/.test(text[i])) continue;
    letters++;
    kinds.add(code > 0x2fff && code < 0xa000 ? 0x30 : high >= 0xac && high < 0xd8 ? 0xac : high);
    if (code > 0x20ff && code < 0x3000 || code > 0x301f && code < 0x3040) { if (!unlikePair(code) && !/[≠-≧]/.test(text[i])) rare++; }
    else if (!(code & 255) && !isEveryday(text[i]) && !isUsualKorean(text[i])) rare += 3;
    else if (code > 0x30ff && code < 0xa000) { if (!isEveryday(text[i]) && (high < 0x4e || !unlikePair(code) || !(code & 255))) rare++; }
    else if (high >= 0xac && high < 0xd8) { if (!isUsualKorean(text[i])) rare++; }
    else if (high > 0x9f && high < 0xac) lone++;
    if (code > 0x33ff && code < 0xa000 && !unlikePair(code)) chinese++;
    if ([9, 10, 13].includes(high) && highOf(text[i - 1]) !== high && highOf(text[i + 1]) !== high) lone++;
  }
  // Words such as foo and bar, each with a zero byte behind it, make a Chinese character and a letter each. Of real Chinese
  // characters only a few have the bytes of two basic letters.
  if (chinese > 1 && chinese === letters && /^(?:(?:[^\0-\xff]+[!-~]){2,}|(?:[!-~][^\0-\xff]+){2,})$/.test(text)) return true;
  // One digit or letter in a text of basic characters is no such pair: beside a blank, as in "Room ५" and "५th floor",
  // with a line break of Windows, among many other characters, in quotes or brackets, in a short line such as "५/7" and
  // "A५", in front of a unit or sign, as in "५km" and "५%", or as the number of a list, as in "क) ". Neither is a digit
  // whose byte is no basic letter.
  const basic = text.length - letters, isText = basic >= 6 * lone || /[!-~] | [!-~]|\r\n|"[^\0-\xff]"|\([^\0-\xff]\)/.test(text);
  if (!isText && (kinds.size > 1 || letters === 1 && !/(?:^|[\s(])(?:[^\0-\xff](?: |[.)] )|\p{Nd}(?<=[^\0-\xff])(?:[%+°.):,-]|[KMGTk]i?B|[ckm]m|k[gWV]|m[lg]|min|st|nd|rd|th|\/\d{1,4})(?:\s|$))|(?:^|\s)(?:\p{Nd}(?<=[^\0-\xff])[!-~]{1,6}|[!-~]{1,6}\p{Nd}(?<=[^\0-\xff]))\r?\n|[০-৯૦-૯]/u.test(text))) rare += lone;
  return rare > 0 && rare >= letters / 2;
}
// Whether text in an 8-bit encoding with zero bytes between its parts can have these bytes.
const isAlsoPlain = sample => !sample.some(byte => byte && byte < 32 && ![9, 10, 13].includes(byte));
// UTF-16 without a mark shows by its zero bytes. A line without spaces has none, but in most
// languages it has other bytes that no text uses, and all its characters are of one script.
// Text made up mostly of ordinary characters is only UTF-16 if every second byte is the one of kana,
// Hindi or a script with the bytes of line breaks and the text then reads as such. Kana without punctuation shows by nothing else. With line
// breaks in it, it is a table when it has few other characters or, as 0|0|0, repeats one pair of them.
// Without line breaks it is one when most characters hold the same tab or other mark between cells.
// Bytes that form whole UTF-8 characters are not UTF-16, even with zero bytes between them. Three ordinary characters
// for each zero byte are text with a stray zero byte, as in "a\0b\n", unless the zero bytes make basic letters or line
// breaks when the text is read as UTF-16, or it then consists mostly of kana.
function unmarkedWide(bytes) {
  const sample = bytes.subarray(0, 65536), zeros = sample.includes(0), { plain, controls, kana, hindi, indic, cells } = byteSigns(sample);
  const short = (zeros || sample.some(isControl)) && shortWide(sample);
  const plainToo = zeros && isAlsoPlain(sample);
  if (short) {
    const text = decodeAs(sample, short);
    // Other letters than those of everyday Chinese words could also be 8-bit text with zero bytes.
    if (!plainToo || /[\t\n\r ]|[ぁ-ヿ]{3}/.test(text) || (text.match(/\p{L}/gu) ?? []).every(isCommon)) return { encoding: short, certain: true };
    if (!madeOfPairs(text)) return { encoding: short, certain: false };
  }
  const signs = zeros || controls >= 0.02, byLetters = !signs || (plain > 0.75 && !indic), lines = sample.includes(10) || sample.includes(13);
  if (byLetters && !kana && !(hindi && signs)) return undefined;
  if (byLetters && lines && plain > 0.9) return undefined;
  if (!signs && strict(bytes, 'utf-8') !== null) return undefined;
  if (mostlyIntact(decodeAs(sample, 'utf-8'))) return undefined;
  const found = wideEncoding(bytes, zeros ? ['utf-32le', 'utf-32be', 'utf-16le', 'utf-16be'] : ['utf-16le', 'utf-16be']);
  if (found && zeros && plain >= 0.75 && !(kana && found.mostlyKana) && found.basic < ((hindi || indic) && found.indic ? 1 : 2)) return undefined;
  if (found && plainToo && madeOfPairs(decodeAs(sample.subarray(0, 8192), found.encoding))) return undefined;
  // Short words of an old encoding with zero bytes between them. A line break and the digit or letter
  // behind it then look like single characters of Gurmukhi or Malayalam.
  if (found && zeros && ((cells && found.round) || found.mostlyRound || found.breaks)) return undefined;
  if (!found || (byLetters && (((lines || (hindi && sample.length > 16)) && !found.varied) || found.marks || !((kana && found.kana) || (hindi && found.hindi))))) return undefined;
  if (!zeros) return found.oneScript ? found : undefined;
  const text = decodeAs(sample, found.encoding);
  // One or two characters of four bytes each are more likely words between zero bytes.
  if (found.encoding.startsWith('utf-32') && [...text].length < 3 && !/[\0-\xff]/.test(text)) return undefined;
  // Letters that zero bytes between words could have made, and texts as short as "a\0b\0", are only likely. Kana and
  // basic words around a few other characters are not made that way.
  const sure = !plainToo || (/[^\0-\xff]/.test(text) ? found.mostlyKana || (found.basic > text.length / 2 && /[a-z\xc0-\xff]{3}/i.test(text)) : sample.length > 5);
  return sure ? found : { ...found, certain: false };
}
export const isUtf8 = bytes => strict(bytes, 'utf-8') !== null;
function detect(bytes) {
  const wide = unmarkedWide(bytes);
  if (wide) return wide;
  const text = strict(bytes, 'utf-8');
  if (text !== null) return { encoding: 'utf-8', certain: true, text };
  const partly = decodeAs(bytes, 'utf-8');
  return mostlyIntact(partly) ? { encoding: 'utf-8', certain: true, text: partly } : { encoding: 'windows-1252', certain: false };
}
// The name browsers use for an encoding, or '' when it is not known.
function encodingName(declared) {
  const name = String(declared || '').trim().replace(/^["']|["']$/g, '').toLowerCase();
  if (/^utf-?32(le|be)$/.test(name)) return name.replace(/^utf-?/, 'utf-');
  try { return new TextDecoder(ALIASES[name] || name).encoding; } catch { return ''; }
}
// Decodes a file. `declared` is the encoding the file or mail names, if any. A byte order mark
// counts more than that name, and a name that does not fit the bytes is ignored.
//   text      without a byte order mark
//   encoding  name for TextDecoder ('utf-32le' and 'utf-32be' are only known here)
//   label     name to show, such as 'UTF-16 LE'
//   bom       length of the byte order mark in bytes
//   certain   false when Windows-1252 or the byte order of UTF-16 was only assumed
//   lost      number of places that could not be read and hold U+FFFD
export function decodeText(bytes, declared = '') {
  const [marked, bom] = byteOrderMark(bytes);
  const body = bytes.subarray(bom);
  let encoding = marked, certain = true, text;
  if (!encoding) {
    const name = encodingName(declared);
    const asked = String(declared).trim().toLowerCase();
    if (/^(utf-?16|unicode|ucs-?2)$/.test(asked)) encoding = wideEncoding(body, ['utf-16be', 'utf-16le'])?.encoding || 'utf-16be';
    else if (name && !/^(us-)?ascii$|^ansi_x3/.test(asked)) {
      text = strict(body, name) ?? undefined;
      if (text !== undefined) encoding = name;
      else {
        // Damaged ISO-2022-JP is still valid UTF-8, because it uses basic characters only.
        const basic = name === 'iso-2022-jp' && !body.some(byte => byte > 127);
        if (basic || (name !== 'utf-8' && strict(body, 'utf-8') === null)) {
          text = decodeAs(body, name);
          if (basic || mostlyIntact(text)) encoding = name;
          else text = undefined;
        }
      }
    }
    if (!encoding) ({ encoding, certain, text } = detect(body));
  }
  text ??= decodeAs(body, encoding);
  const lost = text.includes('\ufffd') && strict(body, encoding) === null ? (text.match(/\ufffd/g) || []).length : 0;
  return { text, encoding, label: LABELS[encoding] || encoding.toUpperCase(), bom, certain, lost };
}
// The same for a file. XML and HTML files name their encoding, but files that were saved as UTF-8 later often keep the old name.
export function decodeNamed(bytes) {
  const start = bytesToBinary(bytes.subarray(0, 1024));
  const [, declared = ''] = start.match(/^(?:\xef\xbb\xbf)?\s*<\?xml[^>]{0,200}?\sencoding\s*=\s*["']([\w.:-]+)["']/)
    || (/^\s*</.test(start) && start.match(/<meta\s[^>]*?charset\s*=\s*["']?([\w.:-]+)/i)) || [];
  return decodeText(bytes, declared && (/2022/.test(declared) || !isUtf8(bytes)) ? declared : '');
}
export const decodeFile = bytes => decodeNamed(bytes).text;
export const readText = async file => decodeFile(new Uint8Array(await file.arrayBuffer()));
// A sentence for the user when characters were lost or the encoding was only assumed, else ''.
export function encodingNote({ encoding, label, certain, lost }) {
  if (lost) return `${lost === 1 ? '1 character' : lost + ' characters'} could not be read as ${label} and ${lost === 1 ? 'is' : 'are'} shown as \ufffd.`;
  if (certain) return '';
  if (encoding.startsWith('utf-')) return `The file does not say in which order its bytes are stored, so it was read as ${label}. If the text makes no sense, the order is the other one, or it is plain text with zero bytes.`;
  return `The text is not valid UTF-8 and does not name its encoding, so it was read as ${label}.`;
}
// For a tool with the text box "input" and an "Open file" field. run() gets the text of a chosen file as `input`, whatever
// its encoding is, and the result says when characters were lost or the encoding was only assumed.
export const withFileText = run => async (values, ...rest) => {
  const file = values.files?.[0];
  if (!file) return run(values, ...rest);
  const found = decodeNamed(new Uint8Array(await file.arrayBuffer())), note = encodingNote(found);
  const result = await run({ ...values, input: found.text }, ...rest);
  return note ? { ...(typeof result === 'string' ? { text: result } : result), notes: [note, result.notes ?? []].flat() } : result;
};

// The opposite of decodeText(): writes a text in the encoding that a file had. `bom` adds a byte order mark.
// `missing` lists characters that Windows-1252 does not have. They are written as "?".
export function encodeText(text, { encoding = 'utf-8', bom = false } = {}) {
  if (encoding === 'windows-1252') {
    const missing = new Set(), plain = new Uint8Array(text.length);
    let at = 0;
    for (const char of text) {
      const code = char.codePointAt(0), byte = code < 128 ? code : code < 160 && !HIGH_1252.includes(char) ? -1 : windows1252Byte(char);
      if (byte < 0) missing.add(char);
      plain[at++] = byte < 0 ? 63 : byte;
    }
    return { bytes: plain.slice(0, at), missing: [...missing] };
  }
  const wide = encoding.match(/^utf-(16|32)(le|be)$/);
  if (bom) text = '\ufeff' + text;
  if (!wide) return { bytes: new TextEncoder().encode(text), missing: [] };
  const units = wide[1] === '32' ? Array.from(text, char => char.codePointAt(0)) : text, size = wide[1] / 8, little = wide[2] === 'le';
  const bytes = new Uint8Array(units.length * size), view = new DataView(bytes.buffer);
  for (let i = 0; i < units.length; i++) if (size === 2) view.setUint16(i * 2, text.charCodeAt(i), little); else view.setUint32(i * 4, units[i], little);
  return { bytes, missing: [] };
}

// Changes line endings without decoding the text, so that a file keeps its encoding, its byte
// order mark and every other byte. `ending` is '\n', '\r\n' or '\r'.
//   trim          remove spaces and tabs at the end of each line
//   finalNewline  end the file with exactly one line break
// Returns { bytes, lf, crlf, cr } with the number of line endings that were found.
export function rewriteLines(bytes, { ending, trim = false, finalNewline = false }) {
  const [marked, bom] = byteOrderMark(bytes);
  const encoding = marked || unmarkedWide(bytes)?.encoding || '';
  const width = encoding.startsWith('utf-32') ? 4 : encoding.startsWith('utf-16') ? 2 : 1;
  const count = Math.floor((bytes.length - bom) / width);
  const Units = { 1: Uint8Array, 2: Uint16Array, 4: Uint32Array }[width];
  let units = bytes.subarray(bom, bom + count * width);
  if (width > 1) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + bom);
    const read = width === 2 ? 'getUint16' : 'getUint32';
    units = new Units(count);
    for (let i = 0; i < count; i++) units[i] = view[read](i * width, encoding.endsWith('le'));
  }
  const found = { lf: 0, crlf: 0, cr: 0 };
  for (let i = 0; i < count; i++) {
    if (units[i] === 13) { if (units[i + 1] === 10) { found.crlf++; i++; } else found.cr++; }
    else if (units[i] === 10) found.lf++;
  }
  const mark = [...ending].map(char => char.charCodeAt(0));
  const out = new Units(count + found.lf + found.cr + 2);
  let size = 0, lineStart = 0;
  const trimLine = () => { if (trim) while (size > lineStart && (out[size - 1] === 32 || out[size - 1] === 9)) size--; };
  const endLine = () => { for (const unit of mark) out[size++] = unit; lineStart = size; };
  for (let i = 0; i < count; i++) {
    if (units[i] !== 13 && units[i] !== 10) { out[size++] = units[i]; continue; }
    if (units[i] === 13 && units[i + 1] === 10) i++;
    trimLine();
    endLine();
  }
  trimLine();
  if (finalNewline) {
    while (size >= mark.length && mark.every((unit, i) => out[size - mark.length + i] === unit)) size -= mark.length;
    endLine();
  }
  const rest = bytes.subarray(bom + count * width);
  const result = new Uint8Array(bom + size * width + rest.length);
  result.set(bytes.subarray(0, bom));
  if (width === 1) result.set(out.subarray(0, size), bom);
  else {
    const view = new DataView(result.buffer);
    const write = width === 2 ? 'setUint16' : 'setUint32';
    for (let i = 0; i < size; i++) view[write](bom + i * width, out[i], encoding.endsWith('le'));
  }
  result.set(rest, bom + size * width);
  return { bytes: result, ...found };
}

// Repairs UTF-8 text that was read as Windows-1252 or Latin-1 ("cafÃ©", "Donâ€™t"). Only runs
// that form a valid UTF-8 character are changed. Text that was damaged twice is repaired twice.
//
// Correct text can hold such runs too: an accented letter at the end of a word with the quote, dash
// or no-break space after it ("CAFÉ”", "« café »"), or two letters as in "NÍŽE". Those stay, unless
// the text around them shows that they are damaged as well.
const JOINERS = '\u00a0\u00ad…–—', CLOSERS = '«»‹›‘’“”', MARKS = '™†‡®²³¹°·´';
const OPENERS = { '»': '«»', '«': '»', '›': '‹›', '‹': '›', '”': '“„”', '“': '„', '’': '‘‚’', '‘': '‚' };
const isLetter = char => /^[\p{L}\p{M}]/u.test(char), isLower = char => /^\p{Ll}/u.test(char), isUpper = char => /^\p{Lu}/u.test(char);
function scriptOf(char) {
  const code = char.codePointAt(0);
  if (code < 0x370 || (code >= 0x1e00 && code < 0x1f00)) return 'Latin';
  if (code < 0x530) return code < 0x400 ? 'Greek' : 'Cyrillic';
  if ((code >= 0x2e80 && code < 0xa000) || (code >= 0xf900 && code < 0xfb00) || code >= 0xff00) return 'East Asian';
  return code >= 0xac00 && code < 0xd800 ? 'Korean' : code >= 0x600 && code < 0x700 ? 'Arabic' : code >= 0x590 && code < 0x600 ? 'Hebrew' : 'block ' + (code >> 7);
}
// Whether a run also makes sense as it stands. `before` holds the characters in front of it and
// opened(char) tells whether a quote that `char` can close was used earlier.
function readsAsWritten([lead, first, second, third], before, next, opened) {
  const previous = before.at(-1) || '', inCapitals = isUpper(previous) && isUpper(before.at(-2) || '');
  if (third) return [first, second, third].every(char => (JOINERS + CLOSERS + MARKS).includes(char));
  if (second) {
    if (lead === 'â' && !isLetter(previous)) return false;
    // Most Korean characters begin with one of these. None is a word, except "í" in Icelandic, but a
    // text can name the letter in quotes.
    if (!isLetter(previous) && (lead === 'í' ? /\d/.test(previous) : 'êëì'.includes(lead)) && !(CLOSERS.includes(first) && opened(first))) return false;
    if (first === '\u00a0') return true;
    if ('–—'.includes(first)) return (JOINERS + '«“‘„‚‹').includes(second);
    if ('šžŠŽ'.includes(first) ? !'áéíä'.includes(lead) : !(JOINERS + CLOSERS + '™®²³¹°').includes(first)) return false;
    if (lead === 'á' && first === '»' && !opened(first)) return false;
    return JOINERS.includes(second) || second === '’' || (CLOSERS.includes(second) && !isLetter(next) && !(first === '»' && '«‹›“‘'.includes(second)));
  }
  if (isUpper(lead) && isLower(previous)) return false;
  if ('ŠŽ'.includes(first)) return 'ÉÍ'.includes(lead);
  if ('šž'.includes(first)) return 'ÉÍ'.includes(lead) && !isLetter(previous) && isLower(next);
  if (!'ÃÄÅÆ'.includes(lead)) {
    // No word consists of one of these letters alone, but a text can name the letter in quotes.
    if ('ÎÏÐÑ'.includes(lead) && !isUpper(previous) && !(CLOSERS.includes(first) && opened(first))) return false;
    if (first === '™') return inCapitals;
    if (MARKS.includes(first)) return isUpper(previous) && (!isLetter(next) || /[CF]/.test(next));
    return JOINERS.includes(first) || (CLOSERS.includes(first) && (first === '’' || opened(first) || !isLetter(next)));
  }
  // These four begin most damaged letters of the Latin script, so the signs have to be clearer.
  if (CLOSERS.includes(first)) return opened(first) && !isLetter(next);
  if (first === '\u00a0') return !/^[\s,.)'-]?$/.test(next) && (!isLetter(next) || (lead === 'Ä' && isUpper(previous)));
  if (first === '…') return !isLetter(next) && (lead !== 'Ã' || isUpper(previous));
  if (lead === 'Ã') return first === '—' && inCapitals;
  return '–—'.includes(first) && (inCapitals || lead !== 'Ä' || !isLower(next));
}
export function repairMojibake(text) {
  let repaired = 0;
  const pass = value => {
    const chars = [...value], runs = [];
    for (let i = 0; i < chars.length; i++) {
      const lead = windows1252Byte(chars[i]);
      const length = lead >= 0xc2 && lead < 0xe0 ? 2 : lead >= 0xe0 && lead < 0xf0 ? 3 : lead >= 0xf0 && lead < 0xf5 ? 4 : 0;
      const bytes = length ? chars.slice(i, i + length).map(windows1252Byte) : [];
      const char = bytes.length === length && length && bytes.slice(1).every(byte => byte >= 128 && byte < 192) ? strict(Uint8Array.from(bytes), 'utf-8') : null;
      if (char === null) continue;
      runs.push({ from: i, to: i + length, raw: chars.slice(i, i + length), char, script: scriptOf(char) });
      i += length - 1;
    }
    // Two neighbouring runs of one script are damage, and so is the rest of that script.
    const joined = new Set();
    for (const [n, run] of runs.entries()) if (n && runs[n - 1].to === run.from && runs[n - 1].script === run.script) { joined.add(run.script); run.joined = runs[n - 1].joined = true; }
    const quotes = new Set();
    const opened = char => [...OPENERS[char]].some(quote => quotes.has(quote));
    let at = 0, clear = 0, strays = 0;
    for (const [n, run] of [...runs, { from: chars.length }].entries()) {
      // Pieces of damaged characters that cannot be repaired do not count as correct characters.
      for (; at < run.from; at++) { quotes.add(chars[at]); if (!/[\0-\x7fÃÂâ€]/.test(chars[at])) strays++; }
      if (!run.raw) break;
      at = run.to;
      const { from, to, raw, char, script } = run, code = char.codePointAt(0);
      const before = runs[n - 1]?.to === from ? [runs[n - 1].char] : chars.slice(Math.max(0, from - 2), from);
      if (run.joined || raw.some(piece => /[\x80-\x9f]/.test(piece)) || (script !== 'Latin' && joined.has(script))) run.damaged = true;
      else if (raw[0] === 'Â') run.damaged = code > 159;
      // Single letters of these scripts hardly occur, but "3×½" and "Ø½" do.
      else if ((code >= 0x500 && code < 0x800) || (raw[0] !== 'ð' && /\p{Cn}/u.test(char))) run.damaged = false;
      else run.damaged = !readsAsWritten(raw, before, chars[to] || '', opened);
      if (run.damaged) clear++;
      else run.unlikely = code >= 0x500 && code < 0x800 || /\p{Cn}/u.test(char);
    }
    // One clearly damaged character of another script shows that the rest of that script is damaged.
    const proven = new Set(runs.filter(run => run.damaged && run.script !== 'Latin').map(run => run.script));
    for (const run of runs) if (!run.unlikely && proven.has(run.script)) run.damaged = true;
    // When every other special character is damaged, the doubtful ones are too.
    const all = clear > 0 && !strays;
    let out = '', done = 0;
    for (const { from, to, raw, char, damaged } of runs) {
      if (!damaged && !(all && 'ÃÄÅÆá'.includes(raw[0]))) continue;
      out += chars.slice(done, from).join('') + char;
      done = to; repaired++;
    }
    return out + chars.slice(done).join('');
  };
  for (let round = 0, before = null; round < 4 && before !== text; round++) { before = text; text = pass(text); }
  return { text, repaired };
}

// Base64 as it appears in mail: line breaks, missing padding and several joined pieces are fine.
// `damaged` is true when other characters or an incomplete group were found.
export function mailBase64(value) {
  const compact = value.replace(/\s+/g, '');
  const clean = compact.replace(/[^A-Za-z0-9+/=]/g, '');
  let damaged = clean.length !== compact.length;
  const parts = clean.split(/=+/).filter(Boolean).map(part => {
    if (part.length % 4 === 1) { damaged = true; part = part.slice(0, -1); }
    return atob(part);
  });
  return { bytes: binaryToBytes(parts.join('')), damaged };
}
const unescapeHex = (value, sign) => value.replace(new RegExp(sign + '([0-9A-Fa-f]{2})', 'g'), (_, hex) => String.fromCharCode(parseInt(hex, 16)));
// Decodes the encoded words in a header, such as =?utf-8?q?caf=C3=A9?=. Mail programs split long
// text into several words, sometimes inside a character, so neighbours are joined as bytes.
export function decodeMailWords(value) {
  const runs = [];
  let end = 0;
  for (const match of value.matchAll(/=\?([^?\s*]+)(?:\*[^?\s]*)?\?([bq])\?([^?]*)\?=/gi)) {
    const [whole, charset, kind, content] = match;
    const between = value.slice(end, match.index);
    const last = runs.at(-1);
    end = match.index + whole.length;
    const binary = kind.toLowerCase() === 'b' ? bytesToBinary(mailBase64(content).bytes) : unescapeHex(content.replaceAll('_', ' '), '=');
    const joins = last?.charset && !between.trim();
    if (between && !joins) runs.push({ binary: between });
    if (joins && last.charset === charset.toLowerCase()) last.binary += binary;
    else runs.push({ charset: charset.toLowerCase(), binary });
  }
  runs.push({ binary: value.slice(end) });
  return runs.map(run => run.charset ? decodeText(binaryToBytes(run.binary), run.charset).text : run.binary).join('');
}
// Reads the header lines of a mail or mail part from a binary string. Returns the complete
// values by lower-case name, with folded lines joined but encoded words untouched.
export function readMailHeaders(head) {
  const headers = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const match = line.match(/^([^:\s]+)[ \t]*:[ \t]*(.*)$/);
    if (match) headers[match[1].toLowerCase()] = /[\x80-\xff]/.test(match[2]) ? decodeText(binaryToBytes(match[2])).text.trim() : match[2].trim();
  }
  return headers;
}
// Splits a header such as Content-Type into { value, params }. Parameter names are lower case.
// Values are complete and decoded: quotes, name*=utf-8''caf%C3%A9 and name*0, name*1 pieces.
export function mailParameters(header) {
  const [, first, rest] = String(header || '').match(/^([^;]*)(.*)$/s);
  const plain = {}, pieces = {};
  for (const [, rawName, quoted, bare] of rest.matchAll(/;\s*([^=;\s]+)\s*=\s*(?:"((?:\\[\s\S]|[^"\\])*)"?|([^;]*))/g)) {
    const text = quoted === undefined ? bare.trim() : quoted.replace(/\\(["\\])/g, '$1');
    const [, name, index, encoded] = rawName.toLowerCase().match(/^([^*]*)(?:\*(\d+))?(\*)?$/) || [null, rawName.toLowerCase()];
    if (index === undefined && !encoded) plain[name] ??= decodeMailWords(text);
    else (pieces[name] ??= []).push({ index: Number(index || 0), encoded: Boolean(encoded), text });
  }
  for (const [name, list] of Object.entries(pieces)) {
    list.sort((a, b) => a.index - b.index);
    let charset = '';
    if (list[0].encoded) list[0].text = list[0].text.replace(/^([^']*)'[^']*'/, (_, found) => { charset = found; return ''; });
    if (!list.some(piece => piece.encoded)) { plain[name] = decodeMailWords(list.map(piece => piece.text).join('')); continue; }
    const binary = list.map(piece => piece.encoded ? unescapeHex(bytesToBinary(new TextEncoder().encode(piece.text)), '%') : bytesToBinary(new TextEncoder().encode(piece.text))).join('');
    plain[name] = decodeText(binaryToBytes(binary), charset).text;
  }
  return { value: first.replace(/\([^)]*\)/g, '').trim().toLowerCase(), params: plain };
}

// Encodings of old subtitle files, for a list to choose from. The files do not name theirs.
export const subtitleEncodings = [
  ['Automatic', 'Western European (Windows-1252)'], ['windows-1250', 'Central European (Windows-1250)'], ['windows-1251', 'Cyrillic (Windows-1251)'], ['koi8-r', 'Cyrillic (KOI8-R)'],
  ['windows-1253', 'Greek (Windows-1253)'], ['windows-1254', 'Turkish (Windows-1254)'], ['windows-1255', 'Hebrew (Windows-1255)'], ['windows-1256', 'Arabic (Windows-1256)'], ['windows-1257', 'Baltic (Windows-1257)'],
  ['windows-1258', 'Vietnamese (Windows-1258)'], ['windows-874', 'Thai (Windows-874)'], ['gbk', 'Simplified Chinese (GBK)'], ['big5', 'Traditional Chinese (Big5)'], ['shift_jis', 'Japanese (Shift JIS)'], ['euc-kr', 'Korean (EUC-KR)'],
];
