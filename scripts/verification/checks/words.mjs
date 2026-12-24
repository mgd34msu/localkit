import assert from 'node:assert/strict';

const family = '👨‍👩‍👧';
const usa = '🇺🇸';

// One run of a tool: the fields to fill in, and what the page has to show.
const cases = [
  ['LK-019 redactor removes names in any letter case and whole addresses', 'text-redactor', { input: 'smith@acme.com SMITH', names: 'smith' }, { text: '[email] [redacted]' }],
  ['LK-019 redactor accepts names with a hyphen', 'text-redactor', { input: 'mary-ann SMITH met Bob, mary-ann@x.com', names: 'Mary-Ann' }, { text: '[redacted] SMITH met Bob, [email]' }],
  ['LK-019 redactor finds names with an attached prefix in any place', 'text-redactor', { input: 'محمد، بمحمد. MOHAMMED', names: 'محمد, Mohammed' }, { text: '[redacted]، ب[redacted]. [redacted]' }],
  ['LK-019 redactor finds names inside Chinese and Japanese text, whole addresses and any letter case', 'text-redactor', { input: '我是ANNA的朋友, Annaさん, anna@x.com', names: 'Anna' }, { text: '我是[redacted]的朋友, [redacted]さん, [email]' }],
  ['LK-019 redactor finds names behind a line break written out in letters', 'text-redactor', { input: '{"note":"Dear all,\\nSMITH called\\tAnna"}', names: 'Anna, Smith' }, { text: '{"note":"Dear all,\\n[redacted] called\\t[redacted]"}' }],
  ['LK-238 title case keeps contractions and ordinals', 'title-case', { input: "DON'T STOP o'neil’s 3rd ANNUAL" }, { text: "Don't Stop O'Neil’s 3rd Annual" }],
  ['LK-238 case converter uses the same title case', 'case-converter', { input: "it's 1st", style: 'title-case' }, { text: "It's 1st" }],
  ['LK-238 list items and joined letters', 'title-case', { input: '1. ﬁrst ﬂoor isn’t' }, { text: '1. First Floor Isn’t' }],
  ['LK-238 sentence case keeps links and starts lettered items with a capital', 'sentence-case', { input: 'see https://x.com/a?v=b now\n- item\nb. second' }, { text: 'See https://x.com/a?v=b now\n- Item\nB. Second' }],
  ['LK-238 sentence case keeps the letters of a list in capitals', 'sentence-case', { input: 'A) ONE\nB) TWO' }, { text: 'A) One\nB) Two' }],
  ['LK-240 minus signs in Chinese text, thousands separators', 'extract-numbers', { input: '温度-5度 1,234 度' }, { text: '-5\n1,234' }],
  ['LK-240 numbers with separators and dates', 'extract-numbers', { input: '1,234,567.89 2024-01-05 3-5 -4.5' }, { text: '1,234,567.89\n2024\n01\n05\n3\n5\n-4.5' }],
  ['LK-240 grouped numbers of India and with fixed spaces', 'extract-numbers', { input: '12,34,567 and 1\u202f234\u202f567,89' }, { text: '12,34,567\n1\u202f234\u202f567,89' }],
  ['LK-242 redactor finds accented addresses', 'text-redactor', { input: "jürgen@müller.de o'brien@x.com" }, { text: '[email] [email]' }],
  ['LK-242 extractor finds accented addresses', 'extract-emails', { input: "jürgen@müller.de o'brien@x.com" }, { text: "jürgen@müller.de\no'brien@x.com" }],
  ['LK-242 unusual addresses stay whole next to accented ones', 'extract-emails', { input: 'taro..yamada@docomo.ne.jp root@my_host.example.com søren@bücher.de' }, { text: 'taro..yamada@docomo.ne.jp\nroot@my_host.example.com\nsøren@bücher.de' }],
  ['LK-243 Gunning fog', 'readability-scorer', { input: 'Interesting information considerably complicates everything.' }, { stats: { 'Gunning fog': '42' } }],
  ['LK-244 summarizer keeps decimals and abbreviations', 'text-summarizer', { input: 'Rates rose from 1.75 to 2.25 percent. Dr. Jones of the U.S. office agreed. See docs.example.org for version 3.2.1 details.' },
    { stats: { Sentences: '3' }, text: 'Rates rose from 1.75 to 2.25 percent. Dr. Jones of the U.S. office agreed. See docs.example.org for version 3.2.1 details.' }],
  ['LK-244 summarizer keeps links with a question mark', 'text-summarizer', { input: 'Watch https://x.com/watch?v=abc today. Cats are nice.' },
    { stats: { Sentences: '2' }, text: 'Watch https://x.com/watch?v=abc today. Cats are nice.' }],
  ['LK-244 summarizer keeps footnote marks', 'text-summarizer', { input: 'The sky is blue.[1] It is wide.[2] Birds fly there.' },
    { stats: { Sentences: '3' }, text: 'The sky is blue.[1] It is wide.[2] Birds fly there.' }],
  ['LK-244 summarizer keeps words that begin with a full stop', 'text-summarizer', { input: 'I use .NET every day. Save it as .PDF please.' }, { stats: { Sentences: '2' }, text: 'I use .NET every day. Save it as .PDF please.' }],
  ['LK-245 short IPv6 addresses, times and hardware addresses', 'extract-ips', { input: '2001:db8:85a3::8a2e:370:7334 2001:db8::1 ::1 09:15:00 00:1A:2B:3C:4D:5E' }, { text: '2001:db8:85a3::8a2e:370:7334\n2001:db8::1\n::1' }],
  ['LK-482 identifiers keep vowel signs', 'camel-case', { input: 'हिन्दी भाषा' }, { text: 'हिन्दीभाषा' }],
  ['LK-482 Hindi words are counted whole', 'word-counter', { input: 'हिन्दी भाषा बहुत सुन्दर है।' }, { stats: { Words: '5' } }],
  ['LK-482 hashtags keep vowel signs', 'extract-hashtags', { input: '#हिन्दी #ภาษาไทยที่' }, { text: '#हिन्दी\n#ภาษาไทยที่' }],
  ['LK-485 counts whole values', 'extract-ips', { input: '10.0.0.1 10.0.0.10 10.0.0.11' }, { stats: { 'Addresses found': '3' }, table: [['10.0.0.1', '1'], ['10.0.0.10', '1'], ['10.0.0.11', '1']] }],
  ['LK-485 hardware addresses after a label and in a firewall log', 'extract-mac-addresses', { input: 'mac:00:1a:2b:3c:4d:5e MAC=00:1a:2b:3c:4d:5f:ff:ee:dd:cc:bb:aa:08:00' }, { stats: { 'MAC addresses found': '3' }, text: '00:1a:2b:3c:4d:5e\n00:1a:2b:3c:4d:5f\nff:ee:dd:cc:bb:aa' }],
  ['LK-654 slugs keep Japanese and Russian letters', 'slug-generator', { input: 'がぎぐ Чайный Crème' }, { text: 'がぎぐ-чайный-creme' }],
  ['LK-655 Chinese words and sentences', 'word-counter', { input: '我喜欢学习中文。今天天气很好。' }, { stats: { Words: '7', Sentences: '2' } }],
  ['LK-655 titles and formatted numbers', 'word-counter', { input: 'Dr. Smith paid $1,000,000 in St. Louis.' }, { stats: { Words: '7', Sentences: '1' } }],
  ['LK-655 abbreviations and domain names are one word', 'sentence-counter', { input: 'Pi is 3.14 and e.g. $2,500,000 at example.com is big.' }, { stats: { Words: '10', Sentences: '1' } }],
  ['LK-655 a link with a question mark is part of one sentence', 'word-counter', { input: 'Watch https://x.com/watch?v=abc for $1,000 today.' }, { stats: { Words: '9', Sentences: '1' } }],
  ['LK-655 a word that begins with a full stop is part of one sentence', 'sentence-counter', { input: 'We moved to .NET. It costs $1,000.' }, { stats: { Words: '7', Sentences: '2' } }],
  ['LK-656 links with brackets', 'extract-urls', { input: 'https://en.wikipedia.org/wiki/Foo_(bar) https://a.org/x, https://a.org/x.' }, { text: 'https://en.wikipedia.org/wiki/Foo_(bar)\nhttps://a.org/x' }],
  ['LK-656 Markdown links with brackets', 'markdown-link-extractor', { input: '[M](https://en.wikipedia.org/wiki/Mercury_(planet)) [![build](b.svg)](https://ci.test)' }, { text: 'M\thttps://en.wikipedia.org/wiki/Mercury_(planet)\nbuild\thttps://ci.test' }],
  ['LK-658 redactor leaves dates, IP addresses and order numbers', 'text-redactor', { input: 'ip 192.168.100.200 date 2024-01-15 order 2024-01-05 123456789' }, { text: 'ip 192.168.100.200 date 2024-01-15 order 2024-01-05 123456789' }],
  ['LK-658 card numbers in any spacing, file names stay', 'text-redactor', { input: '4111  1111  1111  1111, 4111.1111.1111.1111, 2024 4111 1111 1111 1111, report_123456789.pdf' }, { text: '[card], [card], 2024 [card], report_123456789.pdf' }],
  ['LK-658 rows of a table with a time stamp', 'text-redactor', { input: '2024-01-05 10:30:00,5551234567,Bob\n2024-01-05 10:31:00,4111111111111111,Bob' }, { text: '2024-01-05 10:30:00,[phone],Bob\n2024-01-05 10:31:00,[card],Bob' }],
  ['LK-658 numbers in Chinese text behind a date', 'text-redactor', { input: '2024-01-05 卡号4111111111111111谢谢 电话是5551234567谢谢' }, { text: '2024-01-05 卡号[card]谢谢 电话是[phone]谢谢' }],
  ['LK-658 phone numbers next to a postcode or another phone number', 'text-redactor', { input: '+49 30 1234567 10115 Berlin, 0171 1234567 0171 7654321, 0171.1234567' }, { text: '[phone] 10115 Berlin, [phone] [phone], [phone]' }],
  ['LK-658 phone numbers behind tickets, orders and caller ID', 'text-redactor', { input: 'Tickets: 030 12345678, orders: 0800 123 4567, Caller ID: 5551234567, order (030) 12345678, ticket 987654321' }, { text: 'Tickets: [phone], orders: [phone], Caller ID: [phone], order [phone], ticket 987654321' }],
  ['LK-658 phone numbers next to list numbers and decimals, 011 numbers', 'text-redactor', { input: '1) 8 (916) 123-45-67\nBob 612 34 56 78 1.5\nLi 138 0013 8000 12\n1,234.50 0171 1234567\nDial 011 44 7700 900123' }, { text: '1) [phone]\nBob [phone] 1.5\nLi [phone] 12\n1,234.50 [phone]\nDial [phone]' }],
  ['LK-658 thousands with fixed spaces are no phone numbers', 'extract-phone-numbers', { input: 'CA 1\u202f234\u202f567,89 €, 1\u00a0234\u00a0567 km, (555) 123-4567' }, { text: '(555) 123-4567' }],
  ['LK-658 an amount of money stays', 'extract-phone-numbers', { input: '$1 000 000 000, 5551234567' }, { text: '5551234567' }],
  ['LK-658 phone numbers', 'extract-phone-numbers', { input: '2024-03-07 (555) 123-4567, 192.168.100.200' }, { text: '(555) 123-4567' }],
  ['LK-659 hidden characters', 'invisible-char-inspector', { input: 'a\u2066b\u2069c\u061cd\u{e0041}e' }, { stats: { Invisible: '4' }, text: 'abcde', file: 'abcde' }],
  ['LK-660 cleaned copy keeps emoji and Persian words', 'invisible-char-inspector', { input: `${family} می‌خواهم a\u200bb` }, { text: `${family} می‌خواهم ab`, file: `${family} می‌خواهم ab` }],
  ['LK-661 sentences and syllables', 'readability-scorer', { input: 'He paid $4.25 for the table. She lives in the U.S.A. now.' }, { stats: { Sentences: '2', Words: '12' } }],
  ['LK-661 syllables of words in -led', 'readability-scorer', { input: 'He handled the table.' }, { stats: { Syllables: '6' } }],
  ['LK-661 syllables of hundred and naked, table', 'readability-scorer', { input: 'hundred naked table' }, { stats: { Syllables: '6' } }],
  ['LK-662 joined dates and offsets after a space', 'extract-dates', { input: '12/03/2026-12/04/2026, 2024-01-05-10.30.00, 2024-01-06 10:30 +0200, March 45, 2024' }, { text: '12/03/2026\n12/04/2026\n2024-01-05\n2024-01-06 10:30 +0200' }],
  ['LK-662 two time stamps in one row of a table', 'extract-dates', { input: '2024-01-05 10:30:00,2024-01-05 10:45:00Z,21.5' }, { text: '2024-01-05 10:30:00\n2024-01-05 10:45:00Z' }],
  ['LK-662 time stamps and month names', 'extract-dates', { input: '2024-01-05T10:30:00Z 2024-01-05T10:30:00.123+02:00 decades 12, 2024' }, { text: '2024-01-05T10:30:00Z\n2024-01-05T10:30:00.123+02:00' }],
  ['LK-662 month names of other languages', 'extract-dates', { input: '15 juli 2024, 5 Januar 2024, 15 augustus 2024, Marching 5 2024' }, { text: '15 juli 2024\n5 Januar 2024\n15 augustus 2024' }],
  ['LK-931 negative numbers', 'sort-lines', { input: '10\n9\n-5\n-10' }, { text: '-10\n-5\n9\n10' }],
  ['LK-931 numeric choice', 'sort-lines', { input: '10 b\n9 c\n-5\nx', sort: 'Numeric' }, { text: '-5\n9 c\n10 b\nx' }],
  ['LK-932 upside-down flags and emoji', 'upside-down-text', { input: `${family} ${usa}a` }, { text: `ɐ${usa} ${family}` }],
  ['LK-932 struck-through emoji', 'strikethrough-text', { input: `${family}${usa}` }, { text: `${family}\u0336${usa}\u0336` }],
  ['LK-933 superscripts stay', 'fancy-to-plain-text', { input: 'E = mc² 10³ ½ ʜᴇʟʟᴏ 𝐇𝐢' }, { text: 'E = mc² 10³ ½ hello Hi' }],
  ['LK-933 double-struck and bracketed letters next to a superscript', 'fancy-to-plain-text', { input: 'ℂ𝕠𝕠𝕝² ⒜' }, { text: 'Cool² (a)' }],
  ['LK-933 upside-down text', 'fancy-to-plain-text', { input: 'pꞁɹoʍ oʃʃǝɥ'.replace('ꞁ', 'l').replaceAll('ʃ', 'l'), upsideDown: true }, { text: 'hello world' }],
];

export const checks = cases.map(([name, tool, values, wanted]) => ({
  tool,
  name,
  async run({ open }) {
    const session = await open({ plainHttp: true });
    const result = await session.runTool(tool, values);
    assert.equal(result.error, undefined);
    if (wanted.text !== undefined) assert.equal(result.text, wanted.text);
    if (wanted.table) assert.deepEqual(result.table, wanted.table);
    for (const [key, value] of Object.entries(wanted.stats || {})) assert.equal(result.stats[key], value, key);
    if (wanted.file !== undefined) assert.equal(result.files[0].bytes.toString(), wanted.file);
    assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
  },
}));

checks.push(
  {
    tool: 'readability-scorer',
    name: 'LK-661 no score without words',
    async run({ open }) {
      const session = await open();
      for (const input of ['', 'Привет мир.']) {
        const result = await session.runTool('readability-scorer', { input });
        assert.deepEqual(result.stats, {});
        assert.match(result.content, /English text/);
      }
    },
  },
  {
    tool: 'extract-ips',
    // Counts the passes over the whole text instead of measuring time, which depends on what else the computer does.
    name: 'LK-485 a log with many different addresses is read a few times, not once per address',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('extract-ips');
      const passes = await page.evaluate(async () => {
        let passes = 0;
        for (const name of ['split', 'match', 'matchAll', 'replace', 'replaceAll', 'search', 'indexOf', 'includes']) {
          const original = String.prototype[name];
          String.prototype[name] = function (...values) { if (this.length > 1e5) passes++; return original.apply(this, values); };
        }
        let log = '';
        for (let i = 0; i < 3000; i++) log += `2026-01-05T10:00:00Z INFO request from 10.0.${i >> 8}.${i & 255} answered, all fields complete\n`;
        const area = document.querySelector('#tool-form [name="input"]');
        area.value = log;
        document.querySelector('#tool-form #run').click();
        await new Promise((resolve) => { const wait = () => (/3000/.test(document.querySelector('#result .stats')?.textContent) ? resolve() : setTimeout(wait, 50)); wait(); });
        return passes;
      });
      assert.ok(passes > 0 && passes < 50, `The text was read ${passes} times`);
    },
  },
);
