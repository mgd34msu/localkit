import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

// Fills a tool's form, presses Run and returns what the page shows.
const run = async (open, tool, values) => (await open()).runTool(tool, values);

// The text Poppler finds inside the A4 page of a result's PDF.
function pageText(result, ...options) {
  assert.equal(result.error, undefined);
  return execFileSync('pdftotext', [...(options.length ? options : ['-layout', '-x', '0', '-y', '0', '-W', '595', '-H', '842']), '-', '-'], { input: result.files[0].bytes }).toString();
}
const paginate = async (open, values) => run(open, 'text-pagination', { title: 'Notes', ...values });

export const checks = [
  {
    tool: 'thread-splitter',
    name: 'LK-237 a thread keeps line breaks',
    async run({ open }) {
      const result = await run(open, 'thread-splitter', { input: 'Title line\n\n- item one\n- item two' });
      assert.equal(result.text, '1/1 Title line\n\n- item one\n- item two');
    },
  },
  {
    tool: 'social-character-counter',
    name: 'LK-650 X and text message counts of Chinese, emoji and links',
    async run({ open }) {
      const result = await run(open, 'social-character-counter', { input: '你'.repeat(200) });
      const rows = Object.fromEntries(result.table.map(([platform, limit, left]) => [platform, [limit, left]]));
      assert.deepEqual(rows['X post'], ['280', '-120']);
      assert.deepEqual(rows['SMS (Unicode)'], ['70', '-130']);
      const link = await run(open, 'social-character-counter', { input: 'https://x.org/' + 'a'.repeat(306) });
      assert.equal(link.table[0][2], '257');
    },
  },
  {
    tool: 'thread-splitter',
    name: 'LK-650 posts of Chinese text fit on X',
    async run({ open }) {
      const result = await run(open, 'thread-splitter', { input: '我喜欢学习中文。今天天气很好。'.repeat(30) });
      const posts = result.text.split('\n\n---\n\n');
      assert.ok(posts.length > 3);
      for (const post of posts) assert.ok([...post].reduce((sum, c) => sum + (c.codePointAt(0) > 4351 ? 2 : 1), 0) <= 280, post);
    },
  },
  {
    tool: 'thread-splitter',
    name: 'LK-650 a link that touches Chinese text stays whole',
    async run({ open }) {
      const sentence = '我喜欢学习中文。今天天气很好。', link = 'https://example.com/a/long/path/article?id=12345';
      const result = await run(open, 'thread-splitter', { input: sentence.repeat(9) + link + ' 再见' });
      const posts = result.text.split('\n\n---\n\n');
      assert.ok(posts.some((post) => post.includes(link)), result.text);
      for (const post of posts) assert.ok([...post.replace(link, 'x'.repeat(23))].reduce((sum, c) => sum + (c.codePointAt(0) > 4351 ? 2 : 1), 0) <= 280, post);
      const counted = await run(open, 'social-character-counter', { input: 'https://例え.jp/x' });
      assert.equal(counted.table[0][2], '257');
    },
  },
  {
    tool: 'thread-splitter',
    name: 'LK-650 a thread keeps Japanese hashtags and quotation marks with their words',
    async run({ open }) {
      const session = await open();
      const sentence = '今日は東京タワーに行きました。とても楽しかったです。';
      const result = await session.runTool('thread-splitter', { input: sentence.repeat(5) + ' #東京タワー #旅行日記' });
      for (const tag of ['#東京タワー', '#旅行日記']) assert.ok(result.text.includes(tag), result.text);
      // And every post fits on X, where these characters count 2.
      for (const post of result.text.split('\n\n---\n\n')) assert.ok([...post].reduce((sum, c) => sum + (c.codePointAt(0) > 4351 ? 2 : 1), 0) <= 280, post);
      const quoted = await session.runTool('thread-splitter', { input: '今天天气很好 "东京塔" 今天天气很好', limit: 20 });
      for (const post of quoted.text.split('\n\n---\n\n')) assert.ok(!/"$/.test(post) || /"东京塔"$/.test(post), quoted.text);
    },
  },
  {
    tool: 'thread-splitter',
    name: 'LK-650 a mail address between Japanese text stays whole',
    async run({ open }) {
      // 1.1.0 kept the address whole, as it split at spaces only, but made posts longer than X allows.
      const text = '今日は東京タワーに行きました。\n'.repeat(8) + 'お問い合わせはinfo@example.comまで。';
      const result = await run(open, 'thread-splitter', { input: text });
      assert.ok(result.text.includes('info@example.com'), result.text);
      for (const post of result.text.split('\n\n---\n\n')) assert.ok([...post].reduce((sum, c) => sum + (c.codePointAt(0) > 4351 ? 2 : 1), 0) <= 280, post);
    },
  },
  {
    tool: 'extract-dates',
    name: 'LK-485 an offset stays whole in front of the slash of an interval',
    async run({ open }) {
      const result = await run(open, 'extract-dates', { input: 'Call 2024-01-05T10:30+05:30/2024-01-05T12:00+05:30' });
      assert.equal(result.text, '2024-01-05T10:30+05:30\n2024-01-05T12:00+05:30');
    },
  },
  {
    tool: 'extract-emails',
    name: 'LK-658 a line in capitals inside a quoted string is no Windows folder',
    async run({ open }) {
      const result = await run(open, 'extract-emails', { input: '{"m":"REPORT\\nSent to\\nbob@x.com"}' });
      assert.equal(result.text, 'bob@x.com');
    },
  },
  {
    tool: 'nato-phonetic',
    name: 'LK-665 a no-break space between words comes back as a space',
    async run({ open }) {
      const session = await open();
      const written = await session.runTool('nato-phonetic', { input: 'go\u00a0home\u3000now' });
      assert.equal((await session.runTool('nato-phonetic', { mode: 'NATO to text', input: written.text })).text, 'go home now');
    },
  },
  {
    tool: 'text-redactor',
    name: 'LK-658 ranges of amounts stay, numbers with fixed spaces and names behind folders are read whole',
    async run({ open }) {
      const session = await open();
      const amounts = 'Budget 2\u00a0500-3500 €\n1\u00a0250-1500 kg';
      assert.equal((await session.runTool('text-redactor', { input: amounts })).text, amounts);
      assert.equal((await session.runTool('text-redactor', { input: '1\u00a0800\u00a0555-0199' })).text, '[phone]');
      const paths = 'C:\\temp\\rob@x.org\n{"a":"Hi\\nbob@x.com"}';
      assert.equal((await session.runTool('extract-emails', { input: paths })).text, 'rob@x.org\nbob@x.com');
    },
  },
  {
    tool: 'caption-formatter',
    name: 'LK-651 hashtags with vowel signs move whole',
    async run({ open }) {
      const result = await run(open, 'caption-formatter', { input: 'नमस्ते दोस्तों #हिन्दी #भारत', hashtags: true });
      assert.equal(result.text, 'नमस्ते दोस्तों\n\n#हिन्दी #भारत');
    },
  },
  {
    tool: 'caption-formatter',
    name: 'LK-652 a link keeps the part behind "#"',
    async run({ open }) {
      const result = await run(open, 'caption-formatter', { input: 'Read https://example.com/docs#install today', hashtags: true });
      assert.equal(result.text, 'Read https://example.com/docs#install today');
    },
  },
  {
    tool: 'diff-checker',
    name: 'LK-484 an unchanged last line stays unmarked, also in pinned results',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('diff-checker', { before: 'a\nb', after: 'a\nb\nc' });
      assert.deepEqual([result.stats.Added, result.stats.Removed], ['1', '0']);
      const page = await session.openTool('reverse-lines');
      await page.locator('#tool-form [name="input"]').fill('b\na');
      await page.locator('#tool-form #run').click();
      await page.locator('#result .text-output').waitFor();
      await page.locator('[data-action="pin-result"]').click();
      await page.locator('#tool-form [name="input"]').fill('c\nb\na');
      await page.locator('#tool-form #run').click();
      const host = page.locator('#pinned-diff pre');
      await host.waitFor({ state: 'attached' });
      assert.equal(await host.locator('.removed').count(), 0);
      assert.equal((await host.locator('.added').textContent()).trim(), 'c');
    },
  },
  {
    tool: 'braille-translator',
    name: 'LK-246 digits read back as written',
    async run({ open }) {
      const session = await open();
      const written = await session.runTool('braille-translator', { input: '2026' });
      assert.equal(written.text, '⠼⠃⠚⠃⠋');
      assert.equal((await session.runTool('braille-translator', { mode: 'Braille to Text', input: written.text })).text, '2026');
    },
  },
  {
    tool: 'braille-translator',
    name: 'LK-664 line breaks, capitals and quotes survive',
    async run({ open }) {
      const session = await open();
      const input = 'Room 123\nIt\'s (OK) "yes"';
      const written = await session.runTool('braille-translator', { input });
      assert.ok(!written.text.includes('⍰'), written.text);
      assert.equal((await session.runTool('braille-translator', { mode: 'Braille to Text', input: written.text })).text, input);
    },
  },
  {
    tool: 'nato-phonetic',
    name: 'LK-665 spaces and lines come back',
    async run({ open }) {
      const session = await open();
      const written = await session.runTool('nato-phonetic', { input: 'go home\nnow' });
      assert.equal((await session.runTool('nato-phonetic', { mode: 'NATO to text', input: written.text })).text, 'go home\nnow');
    },
  },
  {
    tool: 'bulk-replace-csv',
    name: 'LK-663 quoted pairs work and a single word deletes nothing',
    async run({ open }) {
      const result = await run(open, 'bulk-replace-csv', { input: 'Hello, World! foo', pairs: '"Hello, World","Bye"\nfoo' });
      assert.equal(result.text, 'Bye! foo');
      assert.match(result.content, /Not used: line 2 \(foo\)/);
    },
  },
  {
    tool: 'text-pagination',
    name: 'LK-670 Cyrillic, Greek, arrows and emoji are printed, and characters that the device lacks are named',
    async run({ open }) {
      const result = await paginate(open, { input: 'Привет мир → Ελληνικά Łódź 😀\n\u0378', title: 'Добрый день' });
      const text = pageText(result);
      for (const part of ['Добрый день', 'Привет мир → Ελληνικά Łódź 😀', '?']) assert.ok(text.includes(part), part + '\n' + text);
      assert.match(result.content, /do not have: U\+0378\. Characters that the bundled fonts do not have are in the file as pictures\./);
    },
  },
  {
    tool: 'text-pagination',
    name: 'LK-671 lines and indentation are kept',
    async run({ open }) {
      const input = 'def f():\n    return 1\n  - item one';
      const text = pageText(await paginate(open, { input }));
      assert.match(text, /def f\(\):\n +return 1\n +- item one/);
      const joined = pageText(await paginate(open, { input: 'one\ntwo\n\nthree', join: true }));
      assert.match(joined, /one two\n\s*three/);
    },
  },
  {
    tool: 'text-pagination',
    name: 'LK-672 every line stays on a page with 120 lines per page',
    async run({ open }) {
      const result = await paginate(open, { input: Array.from({ length: 200 }, (_, i) => `line${i + 1}.`).join('\n'), lines: 120 });
      const text = pageText(result);
      assert.equal(new Set(text.match(/line\d+\./g)).size, 200);
      assert.equal(result.stats.Pages, '2');
      // The page holds as many lines as asked for: 1.1.0 put two fewer on it.
      const ten = await paginate(open, { input: Array.from({ length: 20 }, (_, i) => `row${i + 1}.`).join('\n'), lines: 10 });
      assert.equal(ten.stats.Pages, '2');
    },
  },
  {
    tool: 'text-pagination',
    name: 'LK-935 a long address is broken inside the margins',
    async run({ open }) {
      const result = await paginate(open, { input: 'https://example.com/' + 'x'.repeat(300) + 'END' });
      const boxes = [...pageText(result, '-bbox').matchAll(/xMax="([\d.]+)"[^>]*>([^<]*)</g)];
      assert.ok(boxes.some(([, , word]) => word.endsWith('END')));
      for (const [, right, word] of boxes) assert.ok(Number(right) <= 540 || word === '1', `${word} ends at ${right}`);
    },
  },
  {
    tool: 'recipe-scaler',
    name: 'LK-250 mixed numbers, ranges and joined units are scaled whole',
    async run({ open }) {
      const result = await run(open, 'recipe-scaler', { recipe: '1 ½ cups milk\n1 to 2 kg\n200g flour\n1½ cups\nbake at 180 °C', factor: 2 });
      assert.equal(result.text, '3 cups milk\n2 to 4 kg\n400g flour\n3 cups\nbake at 180 °C');
      assert.equal(result.stats['Not scaled'], '1');
      const words = await run(open, 'recipe-scaler', { recipe: '1 à 2 oignons\n1 a 2 cebollas\n1 and 1/2 cups\n1 & 1/2 cups', factor: 2 });
      assert.equal(words.text, '2 à 4 oignons\n2 a 4 cebollas\n3 cups\n3 cups');
    },
  },
  {
    tool: 'recipe-scaler',
    name: 'LK-250 no amount is scaled in part, ranges with units are scaled at both ends',
    async run({ open }) {
      const result = await run(open, 'recipe-scaler', { recipe: '1 1/2-pound chicken\n1 ½-inch piece ginger\n200 g to 250 g flour\n1 cup plus 2 tablespoons milk', factor: 2 });
      assert.equal(result.text, '1 1/2-pound chicken\n1 ½-inch piece ginger\n400 g to 500 g flour\n2 cup plus 2 tablespoons milk');
      assert.equal(result.stats['Not scaled'], '2');
      assert.match(result.content, /Only the first amount was scaled in “1 cup plus 2 tablespoons milk”/);
    },
  },
  {
    tool: 'recipe-scaler',
    name: 'LK-674 small amounts are not 0 and decimals stay',
    async run({ open }) {
      const session = await open();
      assert.equal((await session.runTool('recipe-scaler', { recipe: '1 g yeast', factor: 0.01 })).text, '0.01 g yeast');
      assert.equal((await session.runTool('recipe-scaler', { recipe: '1.02 kg beef', factor: 1 })).text, '1.02 kg beef');
      assert.equal((await session.runTool('recipe-scaler', { recipe: '1/6 tsp\n1/16 tsp\n⅐ cup', factor: 1 })).text, '1/6 tsp\n1/16 tsp\n1/7 cup');
    },
  },
  {
    tool: 'phone-formatter',
    name: 'LK-251 trunk prefixes, Italian landlines and US national form',
    async run({ open }) {
      const session = await open();
      const us = await session.runTool('phone-formatter', { input: '1-555-123-4567', defaultCountry: 'US / Canada (+1)' });
      assert.equal(us.stats.E164, '+15551234567');
      assert.ok(us.text.includes('National: (555) 123-4567'), us.text);
      assert.equal((await session.runTool('phone-formatter', { input: '+44 (0)20 7946 0018' })).stats.E164, '+442079460018');
      assert.equal((await session.runTool('phone-formatter', { input: '06 6982 1234', defaultCountry: 'Italy (+39)' })).stats.E164, '+390669821234');
      assert.equal((await session.runTool('phone-formatter', { input: '+39 (0)6 6982 1234' })).stats.E164, '+390669821234');
      assert.equal((await session.runTool('phone-formatter', { input: 'Fax: 22334455', defaultCountry: 'Norway (+47)' })).stats.E164, '+4722334455');
    },
  },
  {
    tool: 'string-obfuscator',
    name: 'LK-675 short lines are masked whole',
    async run({ open }) {
      const session = await open();
      assert.equal((await session.runTool('string-obfuscator', { input: 'abc\n1234' })).text, '***\n****');
      assert.equal((await session.runTool('string-obfuscator', { input: 'abcdefgh', keepFirst: 5, keepLast: 5 })).text, '********');
    },
  },
  {
    tool: 'string-escape',
    name: 'LK-676 Hex and Octal come back unchanged',
    async run({ open }) {
      const session = await open();
      const input = 'price €9 日本 😀';
      for (const format of ['Hex', 'Octal']) {
        const written = await session.runTool('string-escape', { input, format, mode: 'Escape' });
        assert.equal((await session.runTool('string-escape', { input: written.text, format, mode: 'Unescape' })).text, input);
      }
    },
  },
  {
    tool: 'string-escape',
    name: 'LK-677 JSON strings are valid and lose their quotes again',
    async run({ open }) {
      const session = await open();
      const page = await session.openTool('string-escape'), odd = 'a\u0001b\b';
      // Typed by Playwright, the text would lose its control characters in Firefox.
      await page.evaluate((text) => { Object.assign(document.querySelector('#tool-form [name="input"]'), { value: text }).dispatchEvent(new Event('input', { bubbles: true })); }, odd);
      await page.selectOption('#tool-form [name="format"]', 'JSON string');
      await page.selectOption('#tool-form [name="mode"]', 'Escape');
      await page.click('#run');
      const written = await page.waitForFunction(() => document.querySelector('#result .text-output')?.textContent).then((shown) => shown.jsonValue());
      assert.equal(JSON.parse(written), odd);
      assert.equal((await session.runTool('string-escape', { input: '"hello \\"w\\""', format: 'JSON string', mode: 'Unescape' })).text, 'hello "w"');
    },
  },
  {
    tool: 'numeronym-generator',
    name: 'LK-936 accented words and contractions are shortened whole',
    async run({ open }) {
      const result = await run(open, 'numeronym-generator', { input: "Zürich café don't" });
      assert.equal(result.text, 'Z4h c2é d3t');
    },
  },
  {
    tool: 'pdf-compare',
    name: 'LK-484 an unchanged last line of two PDFs stays unmarked',
    async run({ open }) {
      const { PDFDocument } = await import('pdf-lib');
      const file = async (name, lines) => {
        const doc = await PDFDocument.create(), page = doc.addPage([300, 300]);
        lines.forEach((line, i) => page.drawText(line, { x: 40, y: 250 - i * 20, size: 12 }));
        return { name, mimeType: 'application/pdf', buffer: Buffer.from(await doc.save()) };
      };
      const result = await run(open, 'pdf-compare', { files: await file('a.pdf', ['alpha', 'beta']), other: await file('b.pdf', ['alpha', 'beta', 'gamma']), mode: 'Text' });
      assert.equal(result.text, 'alpha\nbeta\ngamma');
    },
  },
];
