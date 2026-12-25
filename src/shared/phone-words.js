// The words that stand beside phone numbers in many languages, as the source of a regular expression with the flags i and u.
// They stand alone ("Tel", "Mob") or are a part of another word where the language writes them that way ("Telefonnummer", "smartphone").

// A letter in front or behind makes these something else: "hotel", "mobility", "Geschäft".
const latin = ['t[ée]ls?', 'telf', 'tfno', 'tlf', 'tfn', 'tlm', 'ph', 'mob', 'fon', 'foon', 'fono', '(?:tele)?fa(?:x|ks)(?:e[ns]?|er|y)?', 'gsm', 'cep', 'msisdn', 'sms', 'whats ?app', 'viber',
  'mobiles?', 'mobil(?:telefon|ais|n[aeiyáéíý])?', 'mobiele?', 'mobiil', 'mobitel', 'm[oòó]vil(?:es)?', 'm[oò]bil', 'telem[oó]ve(?:l|is)', 'handys?', 'mobilfunk',
  'cell(?:s|ulars?|ular[ei]|phones?)?', 'cel', 'celular(?:es)?', 'cellulaire', 'portable', 'hotlines?', 'helplines?', 'landlines?', 'toll[ -]free', 'rufnummern?', 'durchwahl(?:en)?', 'zentrale', 'festnetz', 'telegram',
  'puh', '(?:matka)?puhelin(?:numerot?)?', '(?:matka)?puhelimet', 'k[äa]nnykk[äa]', 'kom[óo]rk[aio]', 'kom[óo]rkow[aey]', 'telepon', 'ponsel', 'no\\.? ?hp', 'đ(?:iện )?t(?:hoại)?', 'sđt', 'di động', 't[āa]lr(?:unis)?', 's[íi]mi', 'fón'];
// Written together with a word for a number: "Faxnummern", "TelNo", "cellNumber", "Mobilrufnummer", "mobilszám"
const numbered = '(?:(?:mobil|handy|(?:tele)?fa(?:x|ks)|mobilfunk|festnetz)?ruf|tel|telf|tlf|tlm|tfn|ph|mob|fono?|foon|(?:tele)?fa(?:x|ks)|gsm|sms|whats ?app|viber|mobile?|mobiel|mobilfunk|handy|cell?|cell?phone|festnetz|hotline|landline|telegram)'
  + '[_-]?(?:nummer(?:n|s|et|ene)?|nrn?|nos?|numbers?|numre(?:t|ne)?|n[uú]meros?|sz[aá]m(?:a|ai|ok)?|tlf)';
const cyrillic = ['тел(?:еф(?:он\\p{L}*)?)?', 'тлф', 'моб', 'моб[иі]л\\p{L}*', 'сот(?:ов\\p{L}*)?', 'факс\\p{L}*'];
const greek = ['τηλ(?:[εέ]φων\\p{L}*)?', 'κιν(?:ητ\\p{L}*)?', 'φαξ'];
const hebrew = ['[הב]?(?:טלפון|טל|נייד|סלולרי|פלאפון|פקס)'];
// With "and", "the" and the like in front and "my" or "his" behind
const arabic = ['[وبلك]?(?:ال)?(?:هاتف|تلفون|تليفون|تلفن|جوال|موبايل|موبایل|موبائل|محمول|نقال|همراه|واتساب|فاكس|فکس|فون)\\p{L}{0,3}'];
const others = ['ტელ\\p{L}*', 'მობ\\p{L}*', 'հեռ\\p{L}*', 'բջջ\\p{L}*'];
// Scripts without spaces, or with endings that are written together with the word
const anywhere = ['phone', 't[ée]l[ée](?:f|ph)[oóòôõöø]{1,2}n', '手机', '手機', '电话', '電話', '座机', '座機', '固话', '固話', '传真', '傳真', '热线', '熱線', '携帯', 'ファックス', 'ファクス', '전화', '휴대폰', '핸드폰', '연락처', '팩스',
  'โทร', 'มือถือ', 'แฟกซ์', 'फोन', 'फ़ोन', 'मोबाइल', 'दूरभाष', 'ফোন', 'মোবাইল', 'தொலைபேசி', 'கைபேசி', 'మొబైల్', 'ఫోన్', 'ಫೋನ್', 'ಮೊಬೈಲ್', 'ഫോൺ', 'മൊബൈൽ', 'ફોન', 'મોબાઇલ', 'ਫੋਨ', 'ਫ਼ੋਨ', 'ਮੋਬਾਈਲ', 'ဖုန်း', 'ទូរស័ព្ទ', 'ስልክ'];
export const PHONE_NAMES = `(?:${anywhere.join('|')}|(?<!\\p{L})(?:${[...latin, numbered, ...cyrillic, ...greek, ...hebrew, ...arabic, ...others].join('|')})(?!\\p{L}))`;
// "Phone no.", "电话号码", "Telefonnummer" and "numéro de téléphone" are found without these, "Tel. nr." and "Mobil number" need them.
export const NUMBER_WORDS = '(?:numbers?|nummer(?:n|s|et|ene)?|numre(?:t|ne)?|numer[oi]?|n[úu]m(?:eros?)?|num[ée]ros?|nos?|nrn?|nº|номер\\p{L}*|号码|號碼|番号|번호)';
