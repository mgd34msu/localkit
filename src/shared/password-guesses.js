// Estimates how many guesses a password takes for somebody who tries common passwords, words, names, dates, keyboard rows,
// repeats and swapped characters before random ones. No page access.
//
//   await guessPassword(text)   -> { bits, pool, parts: [{ kind, text, bits }] }
//
// `bits` is the base-2 logarithm of the number of guesses. The password is cut into the pieces that together are guessed
// soonest. `kind` is common, word, swapped, letters, year, date, digits, keys, sequence, repeat, phrase, separator, ending or random.

const COMMON = `123456 password 123456789 12345678 12345 qwerty 1234567 111111 1234567890 123123 abc123 1234 password1 iloveyou 1q2w3e4r 000000 qwerty123 zaq12wsx dragon sunshine princess letmein
654321 monkey 1qaz2wsx 123321 qwertyuiop superman asdfghjkl trustno1 admin welcome football baseball master shadow ashley michael michelle jesus ninja mustang jordan jordan23 access hello charlie donald
passw0rd password123 qwerty1 qwe123 1q2w3e 666666 555555 7777777 888888 121212 112233 159753 987654321 aaaaaa zxcvbnm zxcvbn asdfgh asdf qazwsx qazwsxedc qwertz qwertzuiop azerty azertyuiop loveme lovely
liverpool chelsea arsenal barcelona juventus realmadrid starwars batman spiderman pokemon naruto minecraft fortnite computer internet samsung google facebook whatever freedom secret secret123 changeme default guest
root toor test test123 testing login administrator user pass system server temp temp123 demo support oracle cisco ubnt raspberry hunter hunter2 killer pepper cheese cookie chocolate banana orange purple summer winter
spring autumn flower butterfly angel angels family forever friends lovers london paris berlin newyork chicago dallas texas america canada australia germany hannah jessica jennifer amanda nicole daniel andrew joshua
thomas matthew robert william george anthony justin tigger snoopy buster ginger harley maggie bailey soccer hockey tennis golfer yankees cowboys eagles lakers steelers rangers corvette ferrari porsche mercedes
matrix phoenix midnight thunder silver golden diamond crystal rainbow unicorn blink182 nirvana metallica eminem beatles fuckyou fuckme asshole bitch pussy sexy money lucky happy babygirl 123qwe q1w2e3r4 q1w2e3r4t5
1q2w3e4r5t 147258369 147258 789456123 789456 159357 131313 232323 101010 696969 420420 123654 147852 741852963 11111111 00000000 88888888 99999999 123123123 a123456 aa123456 abcd1234 abcdef abc12345 pass123 pass1234
admin123 root123 user123 welcome1 welcome123 monkey123 dragon123 letmein1 iloveyou1 sunshine1 princess1 football1 baseball1 superman1 michael1 charlie1 passwort passwort1 hallo hallo123 schatz ficken geheim
contraseña contrasena hola tequiero amor motdepasse bonjour doudou loulou senha mudar123 wachtwoord welkom welkom01 haslo parola heslo salasana losenord qwer1234 1234qwer asdf1234 1111 0000 1212 7777 1004 2000 4444 2222 6969
9999 3333 5555 6666 1122 1313 8888 4321 2001 1010 jackson maverick phantom dolphin panther tiger scooter wizard falcon eagle bulldog rocket turtle gandalf merlin frodo bond007 james007 correcthorsebatterystaple opensesame`.split(/\s+/);
// More words and names. wordLists() joins them with a list of 2048 common English words, which has some of them too.
const WORDS = `staple example sample troubador troubadour qwerty office windows linux ubuntu apple android iphone twitter youtube amazon netflix microsoft adobe login logon signin account wifi router network private public
security secure safety welcome hello goodbye please thanks thank you the and for are but not with this that from have was were what when where who why how our their them they his her she him all can will just like over into
would could should there here then than been being more most some such only very much many monday tuesday wednesday thursday friday saturday sunday january february march april june july august september october november december
montag dienstag mittwoch donnerstag freitag samstag sonntag januar februar maerz mai juni juli oktober dezember sommer winter herbst fruehling hund katze maus haus liebe sonne mond stern blume garten schule arbeit
mary john james david richard joseph charles christopher steven kevin brian edward ronald timothy jason jeffrey ryan jacob gary nicholas eric jonathan stephen larry scott frank brandon raymond gregory samuel benjamin patrick
alexander jack dennis jerry tyler aaron henry douglas peter adam nathan zachary walter kyle harold carl jeremy keith roger arthur terry lawrence sean christian austin joe noah jesse albert bryan billy bruce willie dylan alan
ralph gabriel roy juan wayne eugene logan randy louis russell vincent philip bobby johnny bradley patricia linda barbara elizabeth susan sarah karen nancy lisa margaret betty sandra dorothy kimberly emily donna carol amanda
melissa deborah stephanie rebecca laura sharon cynthia kathleen amy angela shirley anna brenda pamela emma nicole helen samantha katherine christine debra rachel carolyn janet catherine maria heather diane ruth julie olivia
joyce virginia victoria kelly lauren christina joan evelyn judith megan andrea cheryl hannah jacqueline martha gloria teresa ann sara madison frances kathryn janice jean abigail alice julia judy sophia grace denise amber doris
marilyn danielle beverly isabella theresa diana natalie brittany charlotte marie kayla alexis lori lucas leon felix paul max moritz jonas luis finn elias julian tim jan stefan andreas markus sebastian martin wolfgang klaus uwe
petra sabine claudia monika birgit ursula lena mia lea sophie clara lukas marco giulia francesco paolo luca carlos jose miguel antonio manuel javier pedro sofia lucia carmen pierre michel jacques nicolas camille chloe ivan
sergey dmitri natasha olga tatiana ahmed mohammed muhammad ali omar fatima yusuf wang li zhang chen kim lee park nguyen singh kumar smith johnson williams jones brown miller davis garcia rodriguez wilson martinez anderson
taylor moore jackson white harris thompson robinson clark lewis walker hall allen young king wright hill green baker nelson mitchell roberts turner phillips campbell parker evans edwards collins stewart morris rogers reed cook
morgan bell murphy cooper richardson cox howard ward peterson gray watson brooks bennett wood mueller schmidt schneider fischer weber meyer wagner becker schulz hoffmann madrid rome roma milano wien vienna zurich hamburg
muenchen munich koeln frankfurt amsterdam brussels lisbon prague warsaw moscow tokyo beijing shanghai seoul sydney melbourne toronto boston seattle houston phoenix denver miami atlanta detroit california florida england scotland
ireland france spain italy austria switzerland holland belgium sweden norway denmark finland poland russia china japan india brazil mexico europe africa asia puppy kitty kitten bunny hamster horse chicken monkey lion bear wolf
fox shark whale snake spider elephant giraffe penguin parrot coffee pizza burger sushi whisky vodka beer wine bacon sugar honey cherry strawberry blueberry pineapple peanut hotdog guitar piano drummer music dance dancer
player gamer hacker pirate zombie vampire warrior knight soldier captain doctor teacher student engineer blue red black yellow pink violet star stars moon sunny cloudy rain snow storm lightning fire water earth heaven
hell devil demon god jesus christ church bible peace hope faith dream love loves loved lover baby babe honey sweetheart darling girl girls boy boys mommy daddy mother father sister brother grandma grandpa family house home
castle street school college university football basketball volleyball runner fishing hunting racing driver honda toyota nissan yamaha suzuki kawasaki audi bmw volkswagen tesla ford chevy jeep xbox playstation nintendo zelda
mario sonic tetris hobbit potter hogwarts vader yoda skywalker kirk spock enterprise simpson homer bart pikachu charizard goku sasuke ada eva ben tom sam dan leo amir noor battery mosaic lantern tundra quilt dagger flute hunter crystal castle candle pencil window kitchen garden mountain river ocean island forest`.split(/\s+/);

// The words of the phrases that version 1.1.0 made, such as fable-Velvet-Umber-Harbor-48.
export const OLD_WORDS = ['amber', 'basil', 'cobalt', 'dune', 'ember', 'fable', 'gale', 'harbor', 'iris', 'jade', 'keel', 'lunar', 'maple', 'nimbus', 'onyx', 'prairie', 'quartz', 'ridge', 'saffron', 'tide', 'umber', 'velvet', 'willow', 'xenon'];

// The commonest passwords in other scripts, the most frequent of each language first, and then more words and names.
const OTHER_COMMON = [
  `пароль привет йцукен любовь йцукенг люблю наташа максим марина андрей солнышко настя саша сергей дима кристина никита алексей александр светлана анастасия екатерина елена ольга ирина татьяна юлия анна дарья
  мария виктория артем денис роман игорь владимир дмитрий россия москва спартак зенит динамо привет1 пароль1 йцу фыва фывапролдж ячсмить админ гость секрет мама папа котик зайка лапочка малыш красотка танюша хуй пиздец`,
  `пароль привіт кохання україна київ слава слава_україні сонечко`,
  `κωδικοσ αγαπη σαγαπω ελλαδα γιωργοσ μαρια νικοσ ελενη κωστασ δημητρησ ολυμπιακοσ παναθηναικοσ αεκ παοκ καλημερα θεοσ ζωη`,
  `סיסמה שלום אהבה ישראל אמא אבא דוד משה יוסי חיים תודה ירושלים מכבי הפועל`,
  `كلمهالسر كلمةالسر السلام محمد الله احمد حبيبي مرحبا فاطمه فاطمة علي حب مصر السعوديه السعودية بسمالله قلبي عمر خالد سلام رمز سري`,
  `密码 密碼 我爱你 我愛你 你好 中国 中國 我的密码 北京 上海 生日快乐 恭喜发财 加油 宝贝 老婆 老公 朋友 妈妈 爸爸 台灣`,
  `パスワード ぱすわーど ありがとう さくら こんにちは だいすき あいしてる にほん 日本 東京 愛してる 秘密 ひみつ ドラえもん ポケモン ピカチュウ 桜 大好き まもる たろう`,
  `비밀번호 사랑해 사랑해요 안녕하세요 안녕 대한민국 한국 서울 엄마 아빠 행복 친구 감사합니다 화이팅 암호 관리자`,
].map(list => list.split(/\s+/));
const OTHER_WORDS = `пользователь система сервер компьютер интернет телефон работа школа институт университет учитель дом дома семья друг друзья подруга брат сестра бабушка дедушка сын дочь жена муж ребенок дети кошка кот собака волк тигр лев медведь
заяц лошадь птица рыба солнце луна звезда небо море река лес гора весна лето осень зима январь февраль март апрель май июнь июль август сентябрь октябрь ноябрь декабрь понедельник вторник среда четверг пятница суббота воскресенье
красный черный белый синий зеленый желтый футбол хоккей танк танки машина гитара музыка игра игрок победа удача счастье радость деньги свобода жизнь смерть мир война бог ангел демон дракон воин король принцесса королева чемпион
спасибо пожалуйста здравствуй пока один два три четыре пять шесть семь ромашка роза цветок яблоко банан клубника шоколад молоко хлеб чай кофе пиво водка сахар киев минск питер петербург казань самара сибирь украина беларусь
иван петр павел николай михаил антон виктор юрий олег евгений константин кирилл илья егор степан тимур руслан вадим валерий вячеслав борис григорий людмила галина надежда вера валентина тамара лариса алина алена полина ксения
софия яна диана карина маша даша катя лена оля таня юля аня света ира витя коля миша паша рома вова женя леша иванов петров сидоров смирнов кузнецов попов новиков любимая любимый моя мой меня тебя тебе что как это есть будет
σπιτι σκυλοσ γατα ηλιοσ θαλασσα οικογενεια αθηνα θεσσαλονικη ποδοσφαιρο καλησπερα ευχαριστω μουσικη ερωτασ παιδι φιλοσ μαμα μπαμπασ γιαννησ κατερινα βασιλησ παναγιωτησ χρηστοσ αννα σοφια
משפחה כלב חתול שמש ילד ילדה בית אברהם יצחק יעקב שרה רחל מיכאל דניאל תלאביב כדורגל אלוהים מלך
الحمدلله حبيبتي القدس الرياض القاهره القاهرة العراق فلسطين سوريا المغرب محمود يوسف ابراهيم عبدالله حسن حسين مريم زينب نور ليلى قمر شمس بيت مدرسه كره صديق
公司 电脑 手机 学校 老师 学生 家庭 快乐 幸福 平安 健康 发财 天使 太阳 月亮 星星 龙 小猫 小狗 春天 夏天 秋天 冬天 天空 大海 世界 和平 张伟 王芳 李娜 刘洋 美国 香港 广州 深圳 成都 生日 永远 爱情 电影 音乐 篮球 足球
ともだち かぞく ねこ いぬ はな そら うみ ほし つき はる なつ あき ふゆ がっこう せんせい 友達 家族 猫 犬 花 空 海 星 月 春 夏 秋 冬 学校 先生 大阪 京都 鈴木 佐藤 田中 高橋 野球 サッカー 音楽 太郎 花子 未来 夢 希望 ネコ アニメ ゲーム
사랑 우리 가족 학교 선생님 고양이 강아지 하늘 바다 별 달 봄 여름 가을 겨울 부산 축구 야구 음악 영화 생일 행운 희망 천사 김민수 이영희 철수 영희 민수 지훈 서연`.split(/\s+/);

const log2 = Math.log2;
const LEET = { '@': 'a', 4: 'a', 3: 'e', 0: 'o', $: 's', 5: 's', 7: 't', '+': 't', 8: 'b', 9: 'g', 6: 'g', '€': 'e', '|': 'l', '!': 'i', 1: 'i', 2: 'z' };
const UNSHIFT = Object.fromEntries([...'~!@#$%^&*()_+{}|:"<>?'].map((key, i) => [key, '`1234567890-=[]\\;\',./'[i]]));
const LAYOUTS = [['1234567890-=', 'qwertyuiop[]', "asdfghjkl;'", 'zxcvbnm,./'], ['1234567890ß´', 'qwertzuiopü+', 'asdfghjklöä', 'yxcvbnm,.-'], ['1234567890', 'azertyuiop', 'qsdfghjklm', 'wxcvbn,;:!'], ['789', '456', '123', '0'],
  // Russian, Ukrainian, Greek, Hebrew, Arabic and Korean
  ['1234567890-=', 'йцукенгшщзхъ', 'фывапролджэ', 'ячсмитьбю.'], ['1234567890-=', 'йцукенгшщзхї', 'фівапролджє', 'ячсмитьбю.'], ['1234567890-=', ';σερτυθιοπ[]', "ασδφγηξκλ'", 'ζχψωβνμ,./'],
  ['1234567890-=', "/'קראטוןםפ][", 'שדגכעיחלךף,', 'זסבהנמצתץ.'], ['1234567890-=', 'ضصثقفغعهخحجد', 'شسيبلاتنمكط', 'ئءؤرىةوزظ'], ['1234567890-=', 'ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔ', 'ㅁㄴㅇㄹㅎㅗㅓㅏㅣ', 'ㅋㅌㅊㅍㅠㅜㅡ']]
  .map((rows, number) => new Map(rows.flatMap((row, y) => [...row].map((key, x) => [key, [x, y]])).filter(([key]) => number < 4 || /[^ -/:-~]/.test(key))));
// How many letters each script has. Of the others, such as Chinese and Korean, people choose words and not signs, so they
// count like the 97 that remain in poolOf().
const SCRIPTS = Object.entries({ Cyrillic: 33, Greek: 25, Hebrew: 27, Arabic: 36, Hiragana: 80, Katakana: 80, Armenian: 38, Georgian: 33, Thai: 70, Devanagari: 64 })
  .map(([name, letters]) => ({ has: new RegExp(`\\p{Script=${name}}`, 'u'), all: new RegExp(`\\p{Script=${name}}`, 'gu'), capital: new RegExp(`(?=\\p{Script=${name}})\\p{Lu}`, 'u'), letters }));
// Alphabets for which `step` in wordLists() knows how letters follow each other: any letter, a small one, a
// capital, half the number of letters, the sign for the start of a word, and the bits a letter below which a text reads like a word
const ALPHABETS = [{ any: /[a-zA-Z]/, small: /[a-z]/, capital: /[A-Z]/, half: 13, start: '^', limit: 4.4 }, { any: /[а-яёіїєґ]/i, small: /[а-яёіїєґ]/, capital: /[А-ЯЁІЇЄҐ]/, half: 16.5, start: '^^', limit: 4.7 }];
// A small letter as the lists have it: without the accents and the final sigma of Greek, and with one form for ё and for alef.
const PLAIN = { ς: 'σ', ё: 'е', أ: 'ا', إ: 'ا', آ: 'ا' };
function plainLetter(char) {
  const lower = char.toLowerCase();
  return PLAIN[lower] || (/\p{Script=Greek}/u.test(lower) ? lower.normalize('NFD')[0] : lower);
}

let lists;
// The words with the bits each of them takes, and how likely one letter follows another in them.
async function wordLists() {
  if (lists) return lists;
  const { wordlist } = await import('@scure/bip39/wordlists/english.js');
  const words = new Map();
  for (const word of [...wordlist, ...WORDS, ...OLD_WORDS]) if (word.length > 1) words.set(word, 11.5);
  for (const [i, word] of COMMON.entries()) words.set(word, Math.min(words.get(word) ?? 99, log2(i + 2)));
  const plain = word => [...word].map(plainLetter).join('');
  for (const word of OTHER_WORDS) if (word.length > 1) words.set(plain(word), 11.5);
  // Three bits more, because the language has to be guessed too
  for (const list of OTHER_COMMON) for (const [i, word] of list.entries()) words.set(plain(word), Math.min(words.get(plain(word)) ?? 99, log2(i + 2) + 3));
  const next = {}, total = {};
  for (const word of words.keys()) if (/^(?:[a-z]{3,}|[а-яёіїєґ]{3,})$/.test(word)) for (let i = 0; i < word.length; i++) {
    const before = word[i - 1] || (/[a-z]/.test(word) ? '^' : '^^');
    (next[before] ??= {})[word[i]] = (next[before][word[i]] || 0) + 1;
    total[before] = (total[before] || 0) + 1;
  }
  const step = (before, letter, half) => -log2(((next[before]?.[letter] || 0) + 0.5) / ((total[before] || 0) + half));
  return lists = { words, step, longest: Math.max(...[...words.keys()].map(word => word.length)) };
}

// Extra bits for capital letters: one if only the first, the last or all letters are capitals, more for other mixtures.
function capitalBits(text) {
  const letters = [...text].filter(char => char.toLowerCase() !== char.toUpperCase()), upper = letters.filter(char => char !== char.toLowerCase()).length;
  if (!upper) return 0;
  if (upper === letters.length || /^\P{Lu}*\p{Lu}\P{Lu}*$/u.test(text) && (/^\P{L}*\p{Lu}/u.test(text) || /\p{Lu}\P{L}*$/u.test(text))) return 1;
  let ways = 0, choose = 1;
  for (let k = 1; k <= Math.min(upper, letters.length - upper); k++) { choose = choose * (letters.length - k + 1) / k; ways += choose; }
  return Math.max(2, log2(ways + 1));
}
function poolOf(text) {
  let rest = text, letters = 0;
  for (const script of SCRIPTS) if (script.has.test(text)) { rest = rest.replace(script.all, ''); letters += script.letters * (script.capital.test(text) ? 2 : 1); }
  const latin = (/[a-z]/.test(rest) ? 26 : 0) + (/[A-Z]/.test(rest) ? 26 : 0) + (/\d/.test(rest) ? 10 : 0), other = /[^\x00-\x7F]/.test(rest), symbols = /[^A-Za-z0-9]/.test(rest) ? 33 : 0;
  return latin + (letters || other ? Math.min(97, symbols + letters + (other ? 64 : 0)) : symbols);
}
const isDay = (day, month) => day >= 1 && day <= 31 && month >= 1 && month <= 12;
const isYear = year => year >= 1900 && year <= 2039;
function dateBits(text) {
  if (/^\d{4}$/.test(text) && isYear(Number(text))) return ['year', 7.2];
  if (/^1[0-8]\d\d$|^20\d\d$/.test(text)) return ['year', 10];
  const separated = text.match(/^(\d{1,4})([-./ ])(\d{1,2})\2(\d{1,4})$/);
  const parts = separated ? [separated[1], separated[3], separated[4]] : /^\d{8}$/.test(text) ? null : /^\d{6}$/.test(text) ? text.match(/../g) : undefined;
  if (parts === undefined) return null;
  const fits = (day, month, year) => isDay(Number(day), Number(month)) && (year.length === 2 || isYear(Number(year)));
  const orders = parts ? [parts] : [[text.slice(0, 2), text.slice(2, 4), text.slice(4)], [text.slice(6), text.slice(4, 6), text.slice(0, 4)]];
  return orders.some(([a, b, c]) => c.length > 1 && (fits(a, b, c) || fits(b, a, c)) || a.length > 1 && fits(c, b, a)) ? ['date', log2(366 * 100) + (separated ? 1.5 : 0)] : null;
}

const LIMIT = 256;
export async function guessPassword(text) {
  const all = [...String(text).normalize('NFC')], chars = all.slice(0, LIMIT), size = chars.length;
  const pool = poolOf(all.join('')), each = log2(pool || 1);
  const { words, step, longest } = await wordLists();
  const lower = chars.map(plainLetter), swapped = lower.map(char => LEET[char] || char);
  // With three of them the password is one of those phrases that was changed, so each of its words is one of 24.
  const oldWords = lower.join('').match(new RegExp(OLD_WORDS.join('|'), 'g')) || [], fromOld = new Set(oldWords.length > 2 ? oldWords : []);
  const best = [{ bits: 0 }];
  // Every piece costs two more bits, because its kind and length have to be guessed too.
  const offer = (from, to, kind, bits) => { const total = best[from].bits + bits + (kind === 'separator' ? 1 : 2); if (total < best[to].bits) best[to] = { bits: total, from, kind }; };
  for (let i = 1; i <= size; i++) best[i] = { bits: Infinity };
  for (let i = 0; i < size; i++) {
    const single = best[i].bits + each;
    if (single < best[i + 1].bits) best[i + 1] = { bits: single, from: i, kind: 'random' };
    const rest = size - i, slice = (list, length) => list.slice(i, i + length).join('');

    // Words, also with capitals, swapped characters or backwards
    for (let length = /[^\x00-\x7F]/.test(chars[i]) ? 2 : 3; length <= Math.min(rest, longest); length++) {
      const plain = slice(lower, length), capitals = capitalBits(slice(chars, length)), known = words.get(plain);
      if (fromOld.has(plain)) offer(i, i + length, 'word', log2(OLD_WORDS.length) + capitals);
      else if (known !== undefined) offer(i, i + length, known < 9 ? 'common' : 'word', known + capitals);
      if (length < 4) continue;
      const changed = slice(swapped, length), backwards = /\p{L}/u.test(plain) && words.get([...plain].reverse().join(''));
      if (backwards) offer(i, i + length, 'word', backwards + 1.5 + capitals);
      if (changed === plain || !/[a-z]/.test(plain)) continue;
      const read = words.get(changed) ?? words.get(changed.replace(/i/g, (letter, at) => (/[1!]/.test(lower[i + at]) ? 'l' : letter)));
      if (read !== undefined) offer(i, i + length, 'swapped', read + capitals + 1 + log2(new Set([...plain].filter((char, at) => char !== changed[at])).size + 1));
    }

    // Three or more words of version 1.1.0 in a row, with their number. What was changed by hand costs a little more:
    // capitals, separators and swapped characters.
    for (let count = 1, at = i, bits = 0; ; count++) {
      const word = OLD_WORDS.find(word => [...word].every((char, n) => [lower[at + n], swapped[at + n]].includes(char)));
      if (!word) break;
      const found = chars.slice(at, at += word.length).join(''), asMade = count > 1 ? word[0].toUpperCase() + word.slice(1) : word;
      bits += log2(OLD_WORDS.length) + (found.toLowerCase() === word ? 0 : 2) + (found[0] === asMade[0] && found.slice(1) === found.slice(1).toLowerCase() ? 0 : 1);
      if (count > 2) offer(i, at, 'phrase', bits);
      if (/[-_., /:+]/.test(chars[at])) { if (chars[at] !== '-') bits++; at++; }
      if (count > 2 && /^[1-9]\d$/.test(chars.slice(at, at + 2).join(''))) offer(i, at + 2, 'phrase', bits + log2(90));
    }

    // Letters that follow each other as in a word, and unknown words between other pieces
    const { any, small, capital, half, start, limit } = ALPHABETS.find(({ small }) => small.test(lower[i])) || ALPHABETS[0];
    let letters = 0, cost = 0;
    while (letters < rest && letters < 24 && small.test(lower[i + letters])) {
      cost += step(letters ? lower[i + letters - 1] : start, lower[i + letters], half);
      letters++;
      if (letters < 4) continue;
      const capitals = capitalBits(slice(chars, letters)), before = chars[i - 1], after = chars[i + letters];
      offer(i, i + letters, 'letters', cost + capitals);
      const alone = (!before || !any.test(before) || small.test(before) && capital.test(chars[i])) && (!after || !any.test(after) || capital.test(after) && small.test(chars[i + letters - 1]));
      if (alone && letters <= 14 && cost / letters < limit && chars.slice(i + 1, i + letters).every((char, at, rest) => capital.test(char) === (capital.test(rest[0]) && capital.test(chars[i])))) offer(i, i + letters, 'letters', Math.min(cost, 17) + capitals);
    }

    // Digits, years and dates
    let digits = 0;
    while (digits < rest && digits < 40 && /\d/.test(chars[i + digits])) { digits++; if (digits > 2) offer(i, i + digits, 'digits', digits * log2(10) + 1); }
    for (const length of [4, 6, 8, 9, 10]) if (length <= rest) { const date = dateBits(slice(chars, length)); if (date) offer(i, i + length, ...date); }

    // Rows such as abcd or 9876, and neighbours on the keyboard
    for (let length = 2, by; length <= rest; length++) {
      const now = lower[i + length - 1].codePointAt(0) - lower[i + length - 2].codePointAt(0);
      if (!/[a-z\d]|(?=[^\x00-\xFF])\p{L}/u.test(lower[i + length - 1]) || Math.abs(now) !== 1 || by && now !== by) break;
      by = now;
      if (length > 2) offer(i, i + length, 'sequence', (/[a19z0аяαωאתاي]/.test(lower[i]) ? 2 : 4.5) + log2(length) + capitalBits(slice(chars, length)));
    }
    for (const [number, layout] of LAYOUTS.entries()) {
      const place = char => layout.get(char) || layout.get(UNSHIFT[char]);
      const isShifted = char => (UNSHIFT[char] || /[A-Z]|(?=[\p{Script=Cyrillic}\p{Script=Greek}])\p{Lu}/u.test(char) ? 1 : 0);
      let way = '', walk = log2(40) + (number ? 1 : 0), shifted = isShifted(chars[i]);
      for (let length = 2; length <= Math.min(rest, 50); length++) {
        const a = place(lower[i + length - 2]), b = place(lower[i + length - 1]);
        if (!a || !b || a === b || Math.abs(a[0] - b[0]) > 1 || Math.abs(a[1] - b[1]) > 1) break;
        const turn = [b[0] - a[0], b[1] - a[1]].join();
        walk += turn === way ? 0.3 : 2.5;
        way = turn;
        shifted += isShifted(chars[i + length - 1]);
        if (length > 2) offer(i, i + length, 'keys', walk + (shifted === length || !shifted ? Math.sign(shifted) : 2));
      }
    }

    // A piece that stood there before. It may run into itself, as in abcabcabc.
    for (let back = 1; back <= i; back++) {
      let length = 0, change = 0; // One bit more if small and capital letters differ
      while (length < rest && lower[i + length] === lower[i + length - back]) {
        if (chars[i + length] !== chars[i + length - back]) change = 1;
        length++;
        if (length > (back === 1 ? 1 : 2)) offer(i, i + length, 'repeat', log2(i) + log2(length) + change);
      }
    }

    // Between two pieces, and at the end
    if (i && rest > 1 && /[-_., /:+]/.test(chars[i])) offer(i, i + 1, 'separator', chars.slice(0, i).includes(chars[i]) ? 0 : 2);
    if (i && rest === 1 && /[!1.?*#$]/.test(chars[i])) offer(i, i + 1, 'ending', 2);
  }
  const parts = [];
  for (let at = size; at > 0; at = best[at].from) {
    const { from, kind } = best[at], last = parts[0], bits = best[at].bits - best[from].bits, piece = chars.slice(from, at).join('');
    if (kind === 'random' && last?.kind === 'random') { last.text = piece + last.text; last.bits += bits; }
    else parts.unshift({ kind, text: piece, bits });
  }
  return { bits: best[size].bits, pool, parts, shortened: all.length > size };
}
