// Bytes to text: finds the encoding of a file, decodes it and counts characters that were lost.
// Also reads mail headers: folded lines, encoded words (RFC 2047) and parameters (RFC 2231).
// file-routing.js reads texts with this module. The two call each other only when a file is opened.
import { readTypes } from './file-routing.js';

// Windows-1252 characters for the bytes 80 to 9f. The other bytes equal their character code.
const HIGH_1252 = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';
export const LABELS = { 'utf-8': 'UTF-8', 'utf-16le': 'UTF-16 LE', 'utf-16be': 'UTF-16 BE', 'utf-32le': 'UTF-32 LE', 'utf-32be': 'UTF-32 BE', 'windows-1252': 'Windows-1252' };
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
  let blanks = 0, round = 0, kana = 0, basic = 0;
  for (const char of text) {
    const code = char.codePointAt(0), low = code & 255;
    if (code < 256) basic++;
    if (/[ \t\r\n\u3000]/.test(char)) { blanks++; continue; }
    count(scripts, scriptOf(char)); count(highs, code >> 8); count(lows, low);
    // Basic letters read the other way round, such as U+6100 for "a"
    if (!low && char !== '\u4e00') round++;
    if (code > 0x3040 && code < 0x3100) kana++;
  }
  let letters = 0;
  for (const number of scripts.values()) letters += number;
  return { basic, score: most(scripts) + most(highs) - most(lows) - round + 2 * blanks, oneScript: most(scripts) >= letters * 0.9, varied: most(lows) < letters / 2, marks: Math.max(...[9, 44, 59, 124].map(byte => lows.get(byte) || 0)) > letters / 2, kana: kana > letters / 5 };
}
// How many characters no text has: unassigned ones, single halves of a pair and control characters.
const badCharacters = text => text.match(/[\p{Cn}\p{Co}\p{Cs}\ufffd]|(?![\t\n\f\r])\p{Cc}/gu)?.length ?? 0;
// How many of them can only come from bytes that were read in a wrong way. Texts of programs do hold control characters:
// colors of a terminal, and signs between the fields of a list.
const wrongCharacters = text => text.match(/[\p{Cn}\p{Co}\p{Cs}\ufffd]/gu)?.length ?? 0;
const CONTROL = /(?![\t\n\f\r])\p{Cc}/gu;
// Whether a text that was read with two or four bytes for each character is one. When more than a hundredth of it are control
// characters, the rest has to be written text: at least half of it, with words or numbers between its signs. Lists of small
// numbers, as programs store them, look like random signs and control characters of many kinds. `strictly` asks for that
// however few control characters there are.
function isWritten(text, strictly = false) {
  if (badCharacters(text) <= (strictly ? 0 : text.length / 100)) return true;
  if (wrongCharacters(text) > text.length / 100) return false;
  const rest = text.replace(CONTROL, '\n').replace(/\n+/g, '\n').trim(), signs = rest.replace(/\n/g, '').length;
  const controls = text.match(CONTROL);
  if (signs < 2 || signs < controls.length || new Set(controls).size > 2 + signs / 6) return false;
  const letters = rest.match(/(?!\p{Extended_Pictographic})[^\0-\xff]/gu) ?? [], pictures = rest.match(/(?=\p{Extended_Pictographic})[^\0-\xff]/gu)?.length ?? 0, scripts = new Set(letters.filter(char => /\p{L}/u.test(char)).map(scriptOf));
  if (scripts.size > 3 || letters.length && !scripts.size && letters.length > signs / 10) return false;
  // Bits for each character: basic ones have about 4 in written text and 7 in a row of random signs. Letters of several scripts
  // have to stand in words of their own, because each change inside of a word adds to what oddness() finds.
  const many = letters.filter(char => ['East Asian', 'Korean'].includes(scriptOf(char))).length;
  return oddness(rest, true) < 12 + 5.5 * (rest.length - letters.length - pictures) + 14 * (many + pictures) + 7.5 * (letters.length - many);
}
// Finds UTF-16 or UTF-32 without a mark. Returns { encoding, certain } or undefined. The right reading
// has almost no unassigned or control characters and looks most like text. `certain` is false when
// another byte order is possible as well.
function wideEncoding(bytes, candidates) {
  const sample = bytes.subarray(0, 65536), found = [];
  for (const encoding of candidates) {
    if (bytes.length % (encoding.startsWith('utf-32') ? 4 : 2)) continue;
    const text = decodeAs(sample, encoding);
    if (text && isWritten(text)) found.push({ encoding, ...textScore(text), pictures: encoding.startsWith('utf-32') && /^(?:\p{Extended_Pictographic}|[\s\u200d\ufe0f])+$/u.test(text) });
  }
  // The bytes 30 00 are the digit 0 and not a wide space. Emoji alone in UTF-32 look like rare letters in UTF-16.
  found.sort((a, b) => b.pictures - a.pictures || sample.length === 2 && b.basic - a.basic || b.score - a.score);
  return found.length ? { ...found[0], certain: found.length < 2 || found[0].pictures || found[1].score < found[0].score * 0.75 } : undefined;
}
// UTF-8 with a few broken places is still UTF-8 when most of its special characters are intact.
const mostlyIntact = text => {
  const lost = (text.match(/\ufffd/g) || []).length;
  return (text.match(/[^\0-\x7f]/gu) || []).length - lost > lost;
};
// In how many of the standards of China, Japan and Taiwan a Chinese character is one of everyday use.
let everyday;
function standardsWith(char) {
  if (!everyday) {
    everyday = new Map([['瘾', 1]]);
    for (const [name, from, to] of [['gbk', 0xb0, 0xd7], ['shift_jis', 0x88, 0x98], ['big5', 0xa4, 0xc6]]) {
      const pairs = [];
      for (let first = from; first <= to; first++) for (let second = 0x40; second < 0xff; second++) if (second !== 0x7f && (name !== 'gbk' || second > 0xa0)) pairs.push(first, second);
      for (const found of new Set(decodeAs(Uint8Array.from(pairs), name))) everyday.set(found, (everyday.get(found) ?? 0) + 1);
    }
  }
  return everyday.get(char) ?? 0;
}
// The thousand or so characters of everyday words, in the forms of China, Taiwan and Japan.
const COMMON = '尊杯刊堡盧卢森泰铢的一是不了人我在有他这中大来上个国到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理美点月明其种声全工己话儿者向情部正名定女问力机给等几很业最间新什打便位因重被走电四第门相次东政海口使教西再平真听世气信北少关并内加化由却代军产入先山五太水万市眼体别处总才场师书比住员九笑性通目华报立马命张活难神数件安表原车白应路期叫死常提感金何更反合放做系计或司利受光王果亲界及今京务制解各任至清物台象记边共风战干接它许八特觉望直服毛林题建南度统色字请交爱让认算论百吃义科怎元社术结六功指思非流每青管夫连远资队跟带花快条院变联言权往展该领传近留红治决周保达办运武半候七必城父强步完革深区即求品士转量空甚众技轻程告江语英基派满式李息写呢识极令黄德收脸钱党倒未持取设始版双历越史商千片容研像找友孩站广改议形委早房音火际则首单据导影失拿网香似斯专石若兵弟谁校读志飞观争究包组造落视济喜离虽坏兴切存且吧吗哪谢昨午秒岁您答案词句符号码密页图频乐游戏软硬盘脑键标屏幕印复粘贴删除添修闭消确登录注册退搜索查载档错误警败状态默选择买卖价格店超菜饭茶咖啡牛奶鸡蛋米肉鱼酒药医母妈爸哥姐妹男狗猫鸟草树河湖桥街船票护照厨厕窗桌椅床灯衣鞋帽裤蓝绿黑紫灰春夏秋冬雨雪云晴热冷州津庆港澳湾汉韩俄玩睡醒坐跑借送寄付费额账户卡址邮箱编姓籍贯龄备称介绍链刷帮助返继续播停止暂栏列项类型测试验证签评欢忙累饿渴痛病康健危险静慢旧贵宜够零亿晚末假节礼祝福贺個來們為這國時說學對會過後麼開無現長樣動經頭還進種從與關點當實體機電話謝見書買賣錢車東門問間師愛歡樂請讓認識誰語讀寫聽號碼檔儲設錯誤貓魚鳥馬飛氣風雲陽熱燈飯麵雞產業務員區縣灣臺華將應發處數兩張幾裡邊帶網頁圖畫視頻檢測試驗記錄選擇輸標題項類別總價備註編輯刪複製貼閉啟確結束戶帳單據費額稅貨運歲週節禮醫藥麗龍萬億變際優質導圍黨軍戰議論調計訊資訂聯絡蘭紅綠藍黃銀鐵難覺聲歷歐亞義線組織給級約紙終統繼續術衛裝觀觸詞該詳誌課談譯護讚贈趙達違遠適遲鄉釋針鐘鎮陳陸隊階隨雙離雖靜順須預領願顯食養館髮鬥麥番考敗阪乳卵駅円値段税込様広売読駐禁営休図画検変追削戻録済申対応発支払収積庫単価総氏歳県町村郵歩降朝昼夜曜木土毎私彼僕俺君妻娘犬野塩砂糖薬歯気曇幹旅屋鍵窓靴傘克拉尔爾尼亚巴罗羅兰瓦塔布莱萊圣聖维維鲁魯埃塞苏蘇诺諾墨摩洛阿根廷葡萄牙挪威瑞典丹麦芬荷奥捷匈希腊臘伦倫敦黎柏纽约杭宁寧波濟連島岛';
let common;
const isCommon = char => (common ??= new Set(COMMON)).has(char);
// A byte that no text in an old encoding or UTF-8 has: a control byte other than those of line breaks, terminals and old
// programs.
const isControl = byte => byte > 0 && byte < 32 && !(byte >= 7 && byte <= 13) && byte !== 27;
// The 2,350 Korean syllables of the old standard, which are those in use.
let korean;
const isUsualKorean = char => (korean ??= new Set(decodeAs(Uint8Array.from({ length: 25 * 94 * 2 }, (_, i) => i % 2 ? 0xa1 + (i >> 1) % 94 : 0xb0 + Math.floor(i / 188)), 'euc-kr'))).has(char);
// The syllables of everyday Korean words. They make up nearly every text, and a text of others alone is most likely Chinese,
// Japanese or Korean in an old encoding.
const KOREAN = '가각간갈감갑값강같개객갱거걱건걸검것게겨격견결겸경계고곡곤골곳공과곽관광괜괴교구국군굴권귀규균그극근글금급기긴길김까깨꺼께꼭꽃끝나낙난날남납낮내냉너널넓네녀년념노녹논놀농높놓누눈뉴는늘능니닉님다단달담답당대댁더덕던데도독돈돌동되된두둘뒤드득든들등디따때떠떤또뜻라락란랄람랍랑래랜량러런럼럽렇레렌려력련렬령례로록론료루류륙률르른름리린림립마막만많말망맞매맥맨머먹먼메면명모목몰못몽무묵문물뭐미민믿밀바박밖반받발밤밥방배백버번벌법베벨벽변별병보복본볼봄봉부북분불브블비빈빌빛빠뻐사삭산살삼상새색샌생샤서석선설섭성세센셀셔션소속손솔송쇄쇼수숙순술숨쉬스슬습승시식신실심십싱싸쓰씨아악안않알암압앙앞애액야약양어억언얼엄업없엇었에엔엘여역연열염영예오옥온올옷와완왔왕왜외요욕용우욱운울움원월웨위윗유육윤율으은을음응의이익인일임입있잉자작잔잘잠잡장재쟁저적전절점접정제젝져조족존졸종좋좌죄주죽준줄중즈즉즐증지직진질짐집징짜째쪽차착찬찰참창찾채책처척천철첨첫청체초촌총최추축춘출충취측층치칙친칠침카칸칼캐커컨컴케코콘콜쿄쿠크큰클키타탁탄탈탐태택터털테텍텐토톤통퇴투트특튼틀티팀파판팔패퍼페편평폐포폭표푸품풍프플피필하학한할함합항해핵했행향허헌험혁현혈협형혜호혹혼홍화확환활황회획횟효후훈휴흐흑흥희히힌힘갔났됐였갖겠겼굿궁꾸끼냐넘넣눌느늦닌닫닭덤덧떨똑뜨렸롭룹링맛멀멕몸믹밑벤뷰뿐셨숫싫쌍썼옆옮워읽잃잊젊젠줬찌찍켜켰콩큐킨킹탕튜튀펴펼풀헬혀홈휘흔횡';
let everydayKorean;
const isEverydayKorean = char => (everydayKorean ??= new Set(KOREAN)).has(char);
// Short words of European languages, names of settings and abbreviations, which stand alone in lists and small files.
const SHORT = new Set(`a i x y z id ok no yes on off new now not net nov non nor neu nil nur nan null nas nr nb name none note nein next ny nu ne ni na noi nos nous en ein
  eine un une uno der die das den des dem und le la les los las el al il lo gli di da de do du dos et est es ist is it in im ins of or and the to at by
  for from if as an are was be been but can has had he her his me my we you our out all any one two six ten how who why what when with this that than
  then them they their there here have will would where which about over also more some your only its up down end sum tag day key map set get put add del
  run log bin tmp usr etc var lib dev src app api url uri http https www com org txt csv xml json html css js ts py sh md pdf png jpg gif svg mp3 mp4 zip
  tar gz pid uid gid pwd path home user root pass port host file data date time size type mode test true false foo bar baz big old red blue menu open
  save stop start load abc xyz edit view help quit exit back item list text line page row col min max avg sec hour week year mon tue wed thu fri sat sun jan feb
  mar apr may mai juin jun jul aug sep okt oct dec dez km cm mm kg mg mb gb tb kb ml pm am hi hello mr mrs dr st ab mit von zum zur auf aus bei bis ich er sie
  wir ihr ja nie nun wie wo wer war hat man nach noch vor oui que qui pas par sur pour avec dans son ses mes tes ton ma sa ce ces ou au aux sin con por
  para una sus mas muy hoy san sol rey nao sim um uma os mais og av til ikke som har kan ett och att det jag vi han hon med ei joo sen se te tak ned niet
  naar maar ook wel een het van dit dat deze zijn bij uit op nl fr pt dk fi pl cz hu ro tr uk us eu usa bbc ibm ups dns vpn ssh tcp udp usb cpu ram gpu
  ssd hdd wifi lan wan ip ipv4 ipv6 nginx paris rome roma oslo lima cuba peru kuba sar irsk iran irak iraq mali chad togo oman`.split(/\s+/));
const UNITS = /^(?:[kmcdµ]?m|[km]?g|m?l|[KMGT]i?B|[kM]?W|kWh|[km]?[AV]|k?Hz|h|s|mins?|minutes?|hours?|days?|sec|am|pm|AM|PM|x|st|nd|rd|th|kmh?|mph|px|pt|em|ft|in|yd|oz|lbs?|pcs|[eE]uros?|USD|EUR|INR|a|b|c|A|B|C)$/;
// Letters by how often they stand in a text, and the vowels of the Latin alphabet.
const LETTER_BITS = Object.fromEntries([...'etaoinsrhldcumfpgwybvkxjqz'].map((letter, i) => [letter, i < 9 ? 3.8 : i < 17 ? 5 : i < 22 ? 6 : 8.5]));
const VOWEL = /[aeiouy\xe0-\xe6\xe8-\xef\xf2-\xf6\xf8-\xfd\u0100-\u0105\u0112-\u011b\u0128-\u0131\u014c-\u0153\u0168-\u0173\u01a1\u01b0\u1ea0-\u1ef9]/;
function wordBits(typed) {
  // A letter that is repeated, as in xxxxx, tells little.
  const word = typed.replace(/(.)\1{3,}/g, '$1$1$1'), lower = word.toLowerCase(), { length } = word;
  if (UNITS.test(word)) return length === 1 ? 8 : 9;
  const capitals = word.replace(/[^\p{Lu}]/gu, '').length, inCapitals = capitals === length, title = capitals === 1 && /^\p{Lu}/u.test(word);
  const form = !capitals ? 0 : title ? 1 : inCapitals ? 2 : 2 + 5 * (word.match(/\p{Ll}(?=\p{Lu})/gu)?.length ?? 0) + (/\p{Lu}{2}\p{Ll}/u.test(word) ? 5 : 0);
  if (SHORT.has(lower)) return form + (length === 1 ? 7 : 8);
  let bits = 1 + form + typed.length - length + (inCapitals ? length * 0.4 : 0) + (length < 4 ? 4 : 0);
  for (const letter of lower) bits += LETTER_BITS[letter] ?? (letter <= '\xff' ? 7.5 : letter < '\u0180' || /[\u0300-\u036f\u1ea0-\u1eff]/.test(letter) ? 9 : 15);
  // Every language has a vowel in nearly every word, and few consonants or vowels in a row.
  if (length > 1 && !VOWEL.test(lower)) bits += inCapitals ? 1 : 5;
  else if (length > 3 && (!capitals || title || inCapitals)) bits -= (length - 3) * 0.8;
  if (/[bcdfghjklmnpqrstvwxz]{5}|[aeiou]{4}/.test(lower)) bits += 6;
  // Any basic letters can stand together in a code or an abbreviation.
  return /^[A-Za-z]?(?:[a-z]+|[A-Z]+)$/.test(word) ? Math.min(bits, 6 + 6 * length) : bits;
}
const isIndian = char => /^[\u0900-\u0dff]/.test(char);
// Scripts and signs up to a character number: [number, script or 0, bits, characters that are used more often, their bits]
const RANGES = [
  [0x100, 0, 9, /[\xa0\xa3\xa7\xa9\xab\xb0\xb7\xbb]/, 7], [0x370, 0, 15], [0x400, 3, 11, /[\u0386-\u03ce]/, 5], [0x530, 4, 11, /[\u0401-\u045f\u0490\u0491]/, 5],
  [0x590, 5, 5.5], [0x600, 6, 9, /[\u05d0-\u05ea]/, 5], [0x700, 7, 9, /[\u0621-\u064a\u067e\u0686\u06a9\u06af\u06cc\u060c\u061f\u0660-\u0669\u06f0-\u06f9]/, 5], [0x900, 8, 15],
  // Each script of India has 128 places, with its signs and rare letters at the same ones.
  [0xe00, 9, 6.5, /\p{Nd}/u, 6], [0x1000, 0, 5.5], [0x10a0, 10, 6.5], [0x1100, 11, 6], [0x1200, 12, 17], [0x1400, 13, 8], [0x1780, 14, 17], [0x1800, 15, 6.5], [0x1f00, 16, 17], [0x2000, 3, 11],
  [0x20d0, 0, 20, /[\u2009-\u2015\u202f\u2018-\u201e\u2022\u2026\u20ac]/, 7], [0x2c00, 0, 20, /[\u2122\u2190-\u2193\u2212\u221a\u221e\u2248\u2260-\u2265\u25a0-\u25cf\u2605\u2606\u2713\u2714]/, 11], [0x3000, 0, 24],
  [0x3040, 0, 15, /[\u3000-\u3002\u3005\u3008-\u3011]/, 6], [0x3100, 0x30, 10, /[ぁ-ゖァ-ヺー](?<![ぁぃぅぇぉゎゐゑゔゕゖァィゥェォヮヰヱヴヵヶヷヸヹヺ])/, 5.8], [0x3130, 0x30, 18], [0x3190, 18, 18], [0x3400, 0x30, 22], [0xa000, 0x30, 22],
  [0xac00, 17, 22], [0xd7a4, 18, 21], [0xff00, 19, 18], [0x10000, 0, 9, /[\uff01-\uff20]/, 6], [Infinity, 0, 22, /\p{Extended_Pictographic}/u, 11],
];
// The script of a character, or 0 for a sign, and how unlikely the character is there.
function characterBits(char, code) {
  const [, script, bits, usual, fewer] = RANGES.find(([end]) => code < end);
  if (script === 0x30 && code > 0x33ff) return [script, isCommon(char) ? 9 : [bits, 17, 13, 13][standardsWith(char)]];
  if (script === 18 && code > 0xabff) return [script, isEverydayKorean(char) ? 9 : isUsualKorean(char) ? 15 : 26];
  if (script === 9) return [code >> 7, (code >= 0xde6 && code < 0xdf0 ? 14 : usual.test(char) ? fewer : [0, 4, 12].includes(code & 127) || (code & 127) > 0x4f && ![0x64, 0x65].includes(code & 127) ? 14 : bits) - (code < 0x980 ? 1 : 0)];
  return [script || (code > 0xdff && code < 0x1000 ? code >> 7 : 0), usual?.test(char) ? fewer : bits];
}
// Words, numbers, single signs and characters
const PARTS = /(?<!\w)(?=[A-F]*\d)(?=\d*[A-F])[\dA-F]{4,}(?!\w)|[A-Za-z\xaa\xb5\xba\xc0-\xd6\xd8-\xf6\xf8-\u024f\u1e00-\u1eff][A-Za-z\xaa\xb5\xba\xc0-\xd6\xd8-\xf6\xf8-\u024f\u1e00-\u1eff\u0300-\u036f]*|\d+|\r\n|[^]/gu;
// In 8-bit text also codes such as x1A0B0. Read as single letters and digits they would look very unlikely.
const CODE = /^(?:[A-Za-z]+\d+[A-Za-z]|\d+[A-Za-z]+\d)/, PLAIN_PARTS = new RegExp('(?<![\\dA-Za-z\\x80-\\u024f])(?=[\\dA-Za-z]{4})(?:[A-Za-z]+\\d+[A-Za-z]|\\d+[A-Za-z]+\\d)[\\dA-Za-z]*(?![\\x80-\\u024f])|' + PARTS.source, PARTS.flags);
// 8-bit text that is not UTF-8. Runs of high bytes are Chinese, Japanese or Korean, or words of another alphabet, in an old
// encoding, or a heading in front of cells with one digit each. OLD stands for such a byte, KANA for one of Japanese
// letters, whose pairs all begin with the same byte.
const OLD = '\ue000', KANA = '\ue001', KANA_RUNS = /((?:\x82[\x9f-\xf1]){2,}|(?:\x83[\x40-\x96]){2,}|(?:[\xa4\xa5][\xa1-\xf6]){2,})/, OLD_RUNS = /(?<![A-Za-z\x80-\xff])((?:[\xa1-\xfe]{2})+(?![A-Za-z\x80-\xff])|(?:[\x81-\x9f\xe0-\xef][\x40-\xfe]){4,}|[\x80-\xaf\xe0-\xef]{6,}(?![A-Za-z\x80-\xff])|(?:[\x81-\x9f\xa4-\xfe][\x40-\xfe]){2,}(?=(?:\0\d){2}))/;
const plainText = bytes => bytesToBinary(bytes).split(OLD_RUNS).map((piece, i) => i % 2 ? piece.split(KANA_RUNS).map((run, k) => (k % 2 ? KANA : OLD).repeat(run.length)).join('') : piece.replace(/[\x80-\x9f]/g, char => windows1252Char(char.charCodeAt(0)))).join('');
// How unlikely a text is, in bits: a rough measure of how often its letters, words and signs are used, and which of them
// stand next to each other. A text whose bytes were read in a wrong way holds rare characters, letters of several scripts
// and words that no language has. `wide` tells whether it was read as UTF-16, where a zero byte is no character.
function oddness(text, wide) {
  // `kind` is 0 behind a sign, 1 behind a Latin word and otherwise the script of the character in front.
  let bits = 0, before = '', kind = 0, script = 0, zeros = 0, cells = 0, words = 0, letters = 0, same = true, letter = 0;
  for (const { 0: part, index } of text.matchAll(wide ? PARTS : PLAIN_PARTS)) {
    const code = part.codePointAt(0), behind = text.slice(index + part.length, index + part.length + 3), afterIndian = isIndian(before), afterDigit = /^\p{Nd}/u.test(before);
    const alone = !wide && before === '\0' && /^(?:\0|$)/.test(behind);
    let now = 0;
    // A row of single digits with a zero byte between them. What repeats tells little, or a long row would outweigh the
    // words in front of it: read as UTF-16 it is one number.
    const cell = !wide && /^\d$/.test(part) && before === '\0' && /^(?:[\0\r\n]|$)/.test(behind);
    if (cell) cells++;
    if (!wide && part === OLD) bits += before === OLD ? 5.7 : 8.7;
    else if (!wide && part === KANA) bits += before === KANA ? 3.2 : 9;
    else if (/^(?=\D*\d)(?=.*[A-F])[\dA-F]{4,}$/.test(part)) bits += 2 + 4.2 * part.length;
    else if (!wide && CODE.test(part)) {
      now = 1;
      bits += 6 + 6.2 * part.length;
    } else if (cell && cells > 2) bits += 3.3;
    else if (/^\d/.test(part)) bits += 1 + 3.3 * part.length + (before === '%' ? 8 : kind === 1 ? 1 : 0) + (afterIndian ? afterDigit ? 6 : 10 : 0);
    else if (code < 0x250 && /\p{L}/u.test(part[0]) || code >= 0x1e00 && code < 0x1f00) {
      now = 1;
      words++;
      bits += wordBits(part);
      // T-N and O'Y
      if (part.length === 1 && /^(?:\p{L}-|\p{Lu}'(?!\p{Ll}))/u.test(text.slice(Math.max(0, index - 2), index + 1))) bits -= 4;
      // The first items of a list with zero bytes between its items. Many single letters in a row are UTF-16.
      if (alone && zeros < 4) bits -= 3;
      if (afterIndian) bits += afterDigit && UNITS.test(part) ? 0 : 14;
      else if (kind > 1) bits += 5;
      else if (afterDigit && !UNITS.test(part)) bits += 2;
    } else if (!code) bits += wide ? 25 : (zeros++ ? cells && /^\d(?:[\0\r\n]|$)/.test(behind) ? 0 : 3 : before ? 6 : 8) + (/^[\n\t] $/.test(text.slice(Math.max(0, index - 2), index)) ? 3 : 0);
    else if (code < 128) {
      const inWord = kind === 1 && (part === '-' || part === "'" && /^(?:\p{Lu}|[sdtm](?!\p{L})|ll|re|ve)/u.test(behind));
      bits += part === ' ' ? 2.5 : code === 10 || part.length > 1 || inWord ? 3 : code === 9 ? 4 : code === 13 ? 7 : code === 27 ? 10 : code < 4 ? 10 : code < 32 || code === 127 ? 14 : /[.,:;\-/'"()=_!?%]/.test(part) ? 5.5 : /[\\^`~]/.test(part) ? 11 : 8;
      if (alone && code > 31 || /^(?:\t(?: |\r?\n)| \t)$/.test(before + part) || part === ' ' && !before) bits += 3;
    } else if (code < 160 || /[\p{Cn}\p{Co}\p{Cs}\ufffd]/u.test(part)) bits += code < 160 ? 20 : 40;
    else {
      const [found, cost] = characterBits(part, code);
      bits += cost;
      // A wide space at the end is nearly always the digit 0 with a zero byte.
      if (code === 0x3000 && !behind) bits += 8;
      if (!found) { if (part === '°' && afterDigit) bits -= 3; else if (!wide && code > 0x2000) bits += 2; }
      else {
        if (kind !== found) {
          bits += kind > 1 ? afterIndian && isIndian(part) ? 15 : 9 : script === found ? 1 : script ? 6 : 3;
          // No word begins with a vowel sign or a small kana.
          if (/[\p{M}ぁぃぅぇぉっゃゅょァィゥェォッャュョ]/u.test(part)) bits += 11;
        }
        if (isIndian(part) && (kind === 1 || /^\d/.test(before))) bits += /\p{Nd}/u.test(part) && kind === 1 && !/^[a-z]$/.test(before) ? 3 : 10;
        else if (kind === 1) bits += 3;
        if (letters++ && part !== before) same = false;
        script ||= found;
        letter = code;
        now = found;
      }
    }
    kind = now;
    before = part;
  }
  // One character is little evidence, above all one of kana or a rare one that has the bytes of two basic letters or
  // digits. The same kana again and again is little as well.
  if (letters === 1) {
    const digits = /\d/.test(text), basic = (letter & 255) < 127 && letter >> 8 < 127;
    if (basic && script === 0x30 && letter < 0x3400) return bits + (digits ? 10 : 12);
    return bits + (words || digits || !basic ? 4 : script !== 0x30 ? 6 : isCommon(String.fromCodePoint(letter)) ? 7 : 12);
  }
  return letters && same ? bits + (/[ぁ-ヿ]/.test(text) ? 12 : 1) : bits;
}
// Basic letters or digits directly beside Chinese or Japanese ones, as other bytes give them by chance
const MIXED = /[\dA-Za-z][\u3040-\u9fff]|[\u3040-\u9fff][\dA-Za-z]/;
const WIDE_32 = ['utf-32le', 'utf-32be'], WIDE_16 = ['utf-16le', 'utf-16be'];
// Any two bytes can stand for one of the letters that India writes with. In real words a vowel sign follows a letter.
const isIndianWord = text => /^[\u0900-\u0dff\u200c\u200d]+$/.test(text) && new Set([...text].filter(isIndian).map(char => char.charCodeAt(0) >> 7)).size < 2
  && !/(?<![\p{L}\p{M}\u200c\u200d])\p{M}/u.test(text) && /\p{M}[^]*\p{M}/u.test(text);
// Digits that stand alone in their lines are a list of numbers, although their bytes make letters of the Punjab as well.
const isColumn = bytes => bytes.every((byte, i) => i % 2 ? byte === 10 || byte === 13 : byte > 47 && byte < 58);
// Looks for UTF-16 or UTF-32 without a mark. Returns { wide, possible }: `wide` is { encoding, certain }, or undefined for
// other text, and `possible` lists the encodings that would make sense as well. Nearly every such text has bytes that no 8-bit
// text needs: zero bytes in blanks, line breaks and basic letters, or control bytes. Without them, only a word of an Indian
// language, or what is no UTF-8 at all, counts as UTF-16, and other text is only possible in both ways.
function guessWide(bytes) {
  const sample = bytes.subarray(0, 65536), first = sample.findIndex(byte => !byte || isControl(byte)), none = { possible: [] };
  if (first >= 0 && sample.includes(0)) {
    const found = wideEncoding(bytes, WIDE_32);
    // One or two characters of four bytes each are more likely words between zero bytes, unless they are emoji.
    if (found && (bytes.length > 8 || found.pictures || /[\0-\xff]/.test(decodeAs(bytes, found.encoding)))) return { wide: found, possible: found.certain ? [] : WIDE_32.filter(encoding => encoding !== found.encoding) };
  }
  if (bytes.length % 2 || !bytes.length) return none;
  const from = Math.max(0, first - 1024) & ~1, part = sample.subarray(from, from + 3072), utf8 = decodeAs(part, 'utf-8');
  const inUtf8 = isUtf8(part) || mostlyIntact(utf8);
  const plain = Math.min(...(utf8.includes('\ufffd') ? [utf8, plainText(part)] : [utf8]).map(text => oddness(text, false)));
  const readings = WIDE_16.map(encoding => {
    const text = decodeAs(part, encoding);
    return { encoding, text, bits: isWritten(text) ? 2 + oddness(text, true) : Infinity };
  }).sort((a, b) => a.bits - b.bits), [best, other] = readings;
  if (first >= 0) {
    if (best.bits >= plain) return { possible: readings.filter(({ text, bits }) => isIndian(text) && bits < plain + 6).map(({ encoding }) => encoding) };
    // Bytes that are no UTF-8 could be words of an old encoding too, above all when no basic character is among them. And
    // basic letters that stand together by chance make Chinese characters, but seldom only common ones.
    const enough = !inUtf8 ? /[\0-\x7f]/.test(best.text) ? 13 : 40 : MIXED.test(best.text) || (best.text.match(/[\u3400-\u9fff]/g) ?? []).some(char => !isCommon(char)) ? 13 : 6;
    const certain = Math.min(plain, other.bits) - best.bits > enough;
    return { wide: { encoding: best.encoding, certain }, possible: certain || other.bits - best.bits > enough ? [] : [other.encoding] };
  }
  const kana = inUtf8 ? undefined : onlyKana(bytes, sample);
  if (kana) return { wide: kana, possible: [] };
  if (isColumn(part)) return none;
  const possible = readings.filter(({ text, bits }) => bits < plain + (isIndian(text) || !inUtf8 || /[\x07\b\v\x1b]/.test(utf8) ? 6 : -6)).map(({ encoding }) => encoding);
  if (possible[0] === best.encoding && isIndianWord(best.text) && plain - best.bits > 13) return { wide: { encoding: best.encoding, certain: false }, possible: possible.slice(1) };
  return { possible };
}
const unmarkedWide = bytes => guessWide(bytes).wide;
// Whether bytes without a mark are UTF-32, or UTF-16 of at least 16 characters, also when they hold control characters. Two
// bytes of a program nearly always make some letter, so all of what is read as UTF-16 has to look like written text.
export const isWide = bytes => { const { encoding = '' } = unmarkedWide(bytes) ?? {}; return encoding.startsWith('utf-32') || bytes.length > 31 && encoding.startsWith('utf-16') && isWritten(decodeAs(bytes, encoding), true); };
// Only Japanese in UTF-16 without a blank or sign lacks zero and control bytes. There every second byte is 30, but that is the
// digit 0 too.
function onlyKana(bytes, sample) {
  let plain = 0;
  const zeros = [0, 0], half = sample.length / 2;
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 48) zeros[i % 2]++;
    if (sample[i] > 31 && sample[i] < 127 || [9, 10, 13].includes(sample[i])) plain++;
  }
  const lines = sample.includes(10) || sample.includes(13);
  if (Math.max(...zeros) <= half / 2 || Math.min(...zeros) >= half / 4 || lines && plain > 0.9 * sample.length) return undefined;
  if (strict(bytes, 'utf-8') !== null || mostlyIntact(decodeAs(sample, 'utf-8'))) return undefined;
  const found = wideEncoding(bytes, WIDE_16);
  return found?.oneScript && found.kana && !found.marks && (found.varied || !lines) ? found : undefined;
}
export const isUtf8 = bytes => strict(bytes, 'utf-8') !== null;
function detect(bytes) {
  const { wide, possible } = guessWide(bytes), text = strict(bytes, 'utf-8'), partly = text ?? decodeAs(bytes, 'utf-8'), isPlain = text !== null || mostlyIntact(partly);
  if (wide) return { ...wide, others: wide.certain ? [] : [...possible, isPlain ? 'utf-8' : 'windows-1252'] };
  return isPlain ? { encoding: 'utf-8', certain: !possible.length, text: partly, others: possible } : { encoding: 'windows-1252', certain: false, others: possible };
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
//   certain   false when the bytes make sense in another encoding as well, or Windows-1252 was only assumed
//   others    then the other encodings that are likely
//   lost      number of places that could not be read and hold U+FFFD
export function decodeText(bytes, declared = '') {
  const [marked, bom] = byteOrderMark(bytes);
  const body = bytes.subarray(bom);
  let encoding = marked, certain = true, others = [], text;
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
    if (!encoding) ({ encoding, certain, others, text } = detect(body));
  }
  text ??= decodeAs(body, encoding);
  return { text, encoding, label: labelOf(encoding), bom, certain, others, lost: lostIn(text, body, encoding) };
}
const labelOf = encoding => LABELS[encoding] || encoding.toUpperCase();
const lostIn = (text, bytes, encoding) => text.includes('\ufffd') && strict(bytes, encoding) === null ? (text.match(/\ufffd/g) || []).length : 0;
// The same for a file. XML and HTML files name their encoding, but files that were saved as UTF-8 later often keep the old name.
export function decodeNamed(bytes) {
  const start = bytesToBinary(bytes.subarray(0, 1024));
  const [, declared = ''] = start.match(/^(?:\xef\xbb\xbf)?\s*<\?xml[^>]{0,200}?\sencoding\s*=\s*["']([\w.:-]+)["']/)
    || (/^\s*</.test(start) && start.match(/<meta\s[^>]*?charset\s*=\s*["']?([\w.:-]+)/i)) || [];
  return decodeText(bytes, declared && (/2022/.test(declared) || !isUtf8(bytes)) ? declared : '');
}
export const decodeFile = bytes => decodeNamed(bytes).text;
export const readText = async file => decodeFile(new Uint8Array(await file.arrayBuffer()));

// ---- The encoding of a chosen file ----
// Where the bytes do not decide, the user does. The answer belongs to the file, so every tool and Studio that reads it follows.
const chosen = new WeakMap(), readings = new WeakMap();
export const chooseEncoding = (file, encoding) => { chosen.set(file, encoding); };
export const chosenEncoding = file => chosen.get(file) ?? '';
// How a file was read last, for showEncodings() in encoding-choice.js: { encoding, label, others, note, chosen, usual, sample },
// or undefined when there is nothing to ask.
export const readingOf = file => readings.get(file);
export const forgetReading = file => { if (!originals.has(file)) readings.delete(file); };
// A part of the bytes with the first letters that are not basic ones, to show how they look in another encoding.
function sampleOf(bytes) {
  const at = bytes.findIndex(byte => byte > 126 || byte < 32 && byte !== 10 && byte !== 13), from = Math.max(0, at - 16) & ~3;
  return bytes.slice(from, from + 160);
}
export function noteReading(file, found, bytes = found.sample) {
  if (originals.has(file)) return found;
  const { encoding, label, others = [], certain, lost, bom, chosen } = found;
  if (bom || !chosen && certain && !lost) readings.delete(file);
  else readings.set(file, { encoding, label, others, note: found.note ?? encodingNote(found), chosen, usual: found.usual ?? encoding, sample: found.sample ?? sampleOf(bytes) });
  return found;
}
// A copy of a file in UTF-8, read in the encoding that the user has chosen. For a Studio that stores the file, where the choice
// would be gone after a reload. The question stays with the copy, and another answer goes back to the file itself.
const originals = new WeakMap();
export async function convertFile(file, encoding) {
  const source = originals.get(file) ?? file, bytes = new Uint8Array(await source.arrayBuffer()), copy = new File(['\ufeff' + decodeAs(bytes, encoding)], file.name, { type: file.type });
  originals.set(copy, source);
  readings.set(copy, { ...readings.get(file), encoding, label: labelOf(encoding), note: '', chosen: true });
  chosen.delete(file);
  return copy;
}
// How the first letters of a file look in an encoding.
export const sampleIn = ({ sample }, encoding) => [...decodeAs(sample, encoding).replace(/^\ufffd+|\ufffd+$/g, '').replace(/[\s\p{Cc}]+/gu, ' ').trim()].slice(0, 24).join('').toWellFormed();
// Decodes the bytes of a file as the user has chosen, or else as `read` finds it.
export function decodeChosen(file, bytes, read = decodeText) {
  const encoding = byteOrderMark(bytes)[0] ? '' : chosenEncoding(file);
  if (!encoding) return noteReading(file, read(bytes), bytes);
  const text = decodeAs(bytes, encoding), usual = read(bytes);
  return noteReading(file, { text, encoding, label: labelOf(encoding), bom: 0, certain: true, lost: lostIn(text, bytes, encoding), others: usual.others, usual: usual.encoding, chosen: true }, bytes);
}
// Reads a chosen text file: the result of decodeText() with the `bytes`. Fails if it is no text.
export async function readFileText(file, read) {
  const bytes = await textBytes(file);
  return { ...decodeChosen(file, bytes, read), bytes };
}
// The encoding of a file for a tool that only changes the ends of lines. Every one with a single byte for a line break gives the same
// result, so there is only something to ask or to say where UTF-16 or UTF-32 is one of the possible ones. The start tells enough:
// a file can be longer than the longest text of a browser.
export function readForLines(file, bytes) {
  const found = decodeChosen(file, bytes.subarray(0, 65536 + bytes.length % 4));
  const isOpen = (found.chosen || !found.certain) && [found.encoding, found.usual, ...found.others ?? []].some(encoding => WIDE_16.includes(encoding) || WIDE_32.includes(encoding));
  if (!isOpen) readings.delete(file);
  return { encoding: found.encoding, note: isOpen ? encodingNote({ ...found, lost: 0 }) : '' };
}
// A sentence for the user when characters were lost or the encoding was only assumed, else ''.
export function encodingNote({ encoding, label, certain, lost, others = [], text = '' }) {
  if (lost) return `${lost === 1 ? '1 character' : lost + ' characters'} could not be read as ${label} and ${lost === 1 ? 'is' : 'are'} shown as \ufffd.`;
  if (certain) return '';
  const wide = encoding !== 'utf-8' && encoding.startsWith('utf-');
  if (others.length && encoding !== 'windows-1252' && (!wide || isIndianWord(text))) return `The file does not name its encoding. It was read as ${label}, but its bytes also make sense as ${others.map(labelOf).join(' or ')}.`;
  if (wide) return `The file does not say in which order its bytes are stored, so it was read as ${label}. If the text makes no sense, the order is the other one, or it is plain text with zero bytes.`;
  return `The text is not valid UTF-8 and does not name its encoding, so it was read as ${label}.${others.length ? ` Its bytes also make sense as ${others.map(labelOf).join(' or ')}.` : ''}`;
}
// Whether a file that readTypes() does not know is text all the same. One is text apart from its zero bytes, as a list
// divided by them: in a short file a single zero byte is already a large part. The other is short UTF-16 without a mark,
// whose letters outside the basic ones have bytes like those of control characters.
function isOtherText(bytes) {
  if (!bytes.some(isControl) && bytes.reduce((sum, byte) => sum + !byte, 0) <= bytes.length / 2) return true;
  if (!unmarkedWide(bytes)?.encoding.startsWith('utf-16')) return false;
  // Small numbers of two bytes each make letters too, but of several scripts.
  const text = decodeFile(bytes), scripts = new Set((text.match(/\p{L}/gu) ?? []).map(scriptOf).filter(script => script !== scriptOf('a')));
  return !badCharacters(text) && scripts.size < 2 && !/(?:^|[^\p{L}\p{M}])\p{M}/u.test(text);
}
// The bytes of a text file in any encoding. A picture, a PDF or an archive is no text, also when its name says so.
export async function textBytes(file) {
  const types = file.size ? await readTypes(file) : ['txt'], isText = types.includes('txt'), read = async part => new Uint8Array(await part.arrayBuffer());
  const refuse = () => { throw new Error(`${file.name} is not a text file.`); };
  // A film can be larger than what the browser can read at once, so the start of the file has to look like text first.
  if (!isText && (types.length || !isOtherText(await read(file.slice(0, 65536))))) refuse();
  const bytes = await read(file);
  if (!isText && !isOtherText(bytes)) refuse();
  return bytes;
}
// For a tool with the text box "input" and an "Open file" field. run() gets the text of a chosen file as `input`, whatever
// its encoding is, and the result says when characters were lost or the encoding was only assumed.
export const withFileText = run => async (values, ...rest) => {
  const file = values.files?.[0];
  if (!file) return run(values, ...rest);
  const found = await readFileText(file, decodeNamed), note = encodingNote(found);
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
//   encoding      the one that the user has chosen for a file without a byte order mark
// Returns { bytes, lf, crlf, cr } with the number of line endings that were found.
export function rewriteLines(bytes, { ending, trim = false, finalNewline = false, encoding: known = '' }) {
  const [marked, bom] = byteOrderMark(bytes);
  const encoding = marked || known || unmarkedWide(bytes)?.encoding || '';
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
// values by lower-case name, with folded lines joined but encoded words untouched. `unnamed` is the encoding of letters that
// stand there without one.
export function readMailHeaders(head, unnamed = '') {
  const headers = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const match = line.match(/^([^:\s]+)[ \t]*:[ \t]*(?![ \t])(.*)$/);
    if (match) headers[match[1].toLowerCase()] = /[\x80-\xff]/.test(match[2]) ? decodeText(binaryToBytes(match[2]), isUtf8(binaryToBytes(match[2])) ? '' : unnamed).text.trim() : match[2].trim();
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
  return { value: first.replace(/\((?<!\([^)]*?\()[^)]*\)/g, '').trim().toLowerCase(), params: plain };
}

// Encodings of old subtitle files, for a list to choose from. The files do not name theirs.
export const subtitleEncodings = [
  ['Automatic', 'Western European (Windows-1252)'], ['windows-1250', 'Central European (Windows-1250)'], ['windows-1251', 'Cyrillic (Windows-1251)'], ['koi8-r', 'Cyrillic (KOI8-R)'],
  ['windows-1253', 'Greek (Windows-1253)'], ['windows-1254', 'Turkish (Windows-1254)'], ['windows-1255', 'Hebrew (Windows-1255)'], ['windows-1256', 'Arabic (Windows-1256)'], ['windows-1257', 'Baltic (Windows-1257)'],
  ['windows-1258', 'Vietnamese (Windows-1258)'], ['windows-874', 'Thai (Windows-874)'], ['gbk', 'Simplified Chinese (GBK)'], ['big5', 'Traditional Chinese (Big5)'], ['shift_jis', 'Japanese (Shift JIS)'], ['euc-kr', 'Korean (EUC-KR)'],
];
