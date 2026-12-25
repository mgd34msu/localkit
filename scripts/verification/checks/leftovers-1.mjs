// Small faults in the text, date, file and developer tools that turned up while others were fixed.
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Uint8ArrayReader, ZipReader } from '@zip.js/zip.js';

const upload = (name, value = name, mimeType = 'application/octet-stream') => ({ name, mimeType, buffer: Buffer.from(value) });
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAADAQMAAACDJEzCAAAAA1BMVEX/AAAZ4gk3AAAAC0lEQVQI12NgAAEAAAYAAWb0yWwAAAAASUVORK5CYII=', 'base64');
const u32 = (value) => { const bytes = Buffer.alloc(4); bytes.writeUInt32LE(value); return bytes; };
// Camera data with nothing but the date of the picture.
function cameraData(date) {
  const entry = (tag, type, count, value) => Buffer.concat([Buffer.from([tag & 255, tag >> 8, type, 0]), u32(count), u32(value)]);
  return Buffer.concat([Buffer.from('II*\0'), u32(8), Buffer.from([1, 0]), entry(0x8769, 4, 1, 26), u32(0), Buffer.from([1, 0]), entry(0x9003, 2, 20, 44), u32(0), Buffer.from(date + '\0')]);
}
function webp(date) {
  const data = cameraData(date), body = Buffer.concat([Buffer.from('WEBPEXIF'), u32(data.length), data]);
  return Buffer.concat([Buffer.from('RIFF'), u32(body.length), body]);
}
// Presses a button below a result that saves a file, and returns the file.
async function saved(page, action) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-action="${action}"]`).first().click()]);
  const parts = [];
  for await (const part of await file.createReadStream()) parts.push(part);
  return Buffer.concat(parts).toString();
}

export const checks = [
  {
    tool: 'text-redactor',
    name: 'two phone numbers in one line are hidden whole, rows of ordinary numbers stay',
    async run({ open }) {
      const session = await open();
      const hide = async (input) => (await session.runTool('text-redactor', { input })).text;
      assert.equal(await hide('337-883-9510 874-670-6059\n576 972 0957 407 724 7192 272 844 6625\n4111 1111 1111 1111 337-883-9510'), '[phone] [phone]\n[phone] [phone] [phone]\n[card] [phone]');
      const rows = '8080 8443 9090\nports 8080 8443 9090\n  415  1402 10253 src/app.js\n   57   512  2891 src/b.js';
      assert.equal(await hide(rows), rows);
    },
  },
  {
    tool: 'text-redactor',
    name: 'phone numbers of other countries and in columns are hidden whole, an account number is one piece',
    async run({ open }) {
      const session = await open();
      const hide = async (input) => (await session.runTool('text-redactor', { input })).text;
      assert.equal(await hide('49 176 12 34 56 78\n812 3456 7890\n11 9 1234 5678\n91234 5678\n6 12345678\nAnna  161 496 0000  42\nAnna  49 171 1234567  42'), '[phone]\n[phone]\n[phone]\n[phone]\n[phone]\nAnna  [phone]  42\nAnna  [phone]  42');
      assert.equal(await hide('GB29 NWBK 6016 1331 9268 19\nDE89 3704 0044 0532 0130 00\nFR14 2004 1010 0505 0001 3M02 606\nKartennummer 1234 5678 9012 3456'), '[account]\n[account]\n[account]\nKartennummer [card]');
      await session.page.getByLabel('Card and bank account numbers').waitFor();
    },
  },
  {
    tool: 'text-redactor',
    name: 'phone numbers and cards behind words such as "ports" and behind an amount are hidden whole, sentences with an address stay',
    async run({ open }) {
      const session = await open();
      const hide = async (input) => (await session.runTool('text-redactor', { input })).text;
      assert.equal(await hide('True Colors 555 123 4567\nAnna, shirt size 38 555 123 4567\nPort 6 12 34 56 78\nPixel 8 612 345 678\nColor 49 171 1234567\ncolor 4111 1111 1111 1112\n$45.00 612 345 625  07700 978047'), 'True Colors [phone]\nAnna, shirt size [phone]\nPort [phone]\nPixel [phone]\nColor [phone]\ncolor [card]\n$45.00 [phone]  [phone]');
      const kept = 'ports 8080 8443 9090\nsizes 256 512 1024\nrgb 255 255 255 128\nWe live at 10 Park Road on Monday\nWe meet at 13 Hill Lane 1848 1376';
      assert.equal(await hide(kept), kept.replace('1848 1376', '[phone]'));
    },
  },
  {
    tool: 'text-redactor',
    name: 'an amount, a room number and a year beside a phone number uncover no part of it',
    async run({ open }) {
      const session = await open();
      const cases = {
        'Paid $1,050 415 555 0132': 'Paid $1,050 [phone]', 'Paid $26,050 469 925 4423': 'Paid $26,050 [phone]', '$12,500 812 3456 7890': '$12,500 [phone]', 'EUR 37,02 07 33 80 70 55': 'EUR 37,02 [phone]', '25,00 06 12 34 56 78': '25,00 [phone]', 'EUR 8,098 06 8477 7247': 'EUR 8,098 [phone]', 'EUR 404 812 4410 1400': 'EUR 404 [phone]',
        'Ada,$450,312-555-0147': 'Ada,$450,[phone]', 'Ada,42,06 12 34 56 78': 'Ada,42,[phone]', 'Room 5 9 1234 5678': 'Room 5 [phone]', '2 6 12 34 56 78': '2 [phone]', 'Unit 7 (33 6 62 54 02 63)': 'Unit 7 ([phone])', 'Suite 404 812 4410 1400': 'Suite [phone]', '512 083 295 2024': '[phone]', 'Tel. 612 34567': 'Tel. [phone]',
        'Numbers: 3 7 12 23 34 45': 'Numbers: 3 7 12 23 34 45', '1 2 3 4 5 6 7 8': '1 2 3 4 5 6 7 8', '325  19113': '325  19113',
      };
      assert.equal((await session.runTool('text-redactor', { input: Object.keys(cases).join('\n') })).text, Object.values(cases).join('\n'));
      const { text } = await session.runTool('extract-phone-numbers', { input: 'Paid $1,050 415 555 0132\nPaid $2,000 212 555 0133\nRoom 5 9 1234 5678' });
      assert.equal(text, '415 555 0132\n212 555 0133\n9 1234 5678');
    },
  },
  {
    tool: 'extract-phone-numbers',
    name: 'numbers in the columns of a table are listed without their neighbours, accounts and sizes are not listed',
    async run({ open }) {
      const session = await open();
      const input = 'Anna  161 496 0000  42\nBob   6 12 34 56 78  42\n49 176 12 34 56 78\nDE89 3704 0044 0532 0130 00\n  415  1402 10253 src/app.js\n8080 8443 9090';
      assert.equal((await session.runTool('extract-phone-numbers', { input })).text, '161 496 0000\n6 12 34 56 78\n49 176 12 34 56 78');
    },
  },
  {
    tool: 'exif-date-renamer',
    name: 'the date of a WebP photo is found, and a photo without a date is named',
    async run({ open }) {
      const session = await open();
      const photos = [upload('dated.webp', webp('2001:02:03 04:05:06'), 'image/webp'), upload('plain.png', PNG, 'image/png')];
      const result = await session.runTool('exif-date-renamer', { files: photos, fallback: 'Keep original name' });
      assert.deepEqual(result.table, [['dated.webp', '20010203_040506_dated.webp'], ['plain.png', 'plain.png']]);
      assert.equal(result.stats['Without capture date'], '1');
      assert.match(result.content, /No capture date was found in plain\.png\. The name was kept\./);
      const all = await session.runTool('exif-date-renamer', { files: photos, fallback: 'Use file date' });
      assert.match(all.content, /The date of the file was used/);
    },
  },
  {
    tool: 'folder-compare',
    name: 'a damaged copy with the same size and date is not called the same, and the switch finds it',
    async run({ open }) {
      const root = await mkdtemp(join(tmpdir(), 'localkit-leftovers-')), date = new Date('2024-05-05T10:00:00Z');
      try {
        for (const [name, value] of [['one/data/sub/changed.txt', 'one'], ['one/data/kept.txt', 'kept'], ['two/data/sub/changed.txt', 'two'], ['two/data/kept.txt', 'kept']]) {
          await mkdir(join(root, name, '..'), { recursive: true });
          await writeFile(join(root, name), value);
          await utimes(join(root, name), date, date);
        }
        const session = await open(), folders = { folderA: join(root, 'one', 'data'), folderB: join(root, 'two', 'data') };
        const states = (result) => result.table.map((row) => [row[0], row[3]]);
        const quick = await session.runTool('folder-compare', folders);
        assert.deepEqual(states(quick), [['kept.txt', 'Same size and date'], ['sub/changed.txt', 'Same size and date']]);
        assert.deepEqual(quick.stats, { 'Only in A': '0', 'Only in B': '0', Changed: '0', 'Same contents': '0', 'Same size and date': '2' });
        assert.match(quick.content, /the contents were not read/);
        const complete = await session.runTool('folder-compare', { ...folders, contents: true });
        assert.deepEqual(states(complete), [['kept.txt', 'Same contents'], ['sub/changed.txt', 'Changed']]);
        assert.equal(complete.stats.Changed, '1');
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
  },
  {
    tool: 'perceptual-duplicate-finder',
    name: 'a file that cannot be read is named and not counted as an image',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('perceptual-duplicate-finder', { files: [upload('bad.jpg', 'no picture', 'image/jpeg'), upload('plain.png', PNG, 'image/png'), upload('copy.png', PNG, 'image/png')] });
      assert.deepEqual(result.stats, { Images: '2', 'Not read': '1', 'Similar pairs': '1' });
      assert.match(result.content, /Not compared, because this file could not be read: bad\.jpg\./);
      const none = await session.runTool('perceptual-duplicate-finder', { files: upload('bad.jpg', 'no picture', 'image/jpeg') });
      assert.match(none.error, /could not be read as an image: bad\.jpg/);
    },
  },
  {
    tool: 'extract-dates',
    name: 'a time range with seconds is not cut in the middle',
    async run({ open }) {
      const session = await open();
      assert.equal((await session.runTool('extract-dates', { input: '2026-01-05 10:30:00-11:30:00' })).text, '2026-01-05 10:30:00');
      assert.equal((await session.runTool('extract-dates', { input: '2024-01-05T10:30+05:30-2024-01-06' })).text, '2024-01-05T10:30+05:30\n2024-01-06');
    },
  },
  {
    tool: 'text-cleaner',
    name: 'exported dates keep a short offset, and rare zones are named',
    async run({ open }) {
      const session = await open({ context: { timezoneId: 'America/New_York' } }), { page } = session;
      await session.runTool('text-cleaner', { input: 'Call 2026-01-05 10:30 +5:30' });
      assert.match(await saved(page, 'ics-export'), /DTSTART:20260105T050000Z/);
      await session.runTool('text-cleaner', { input: 'Call 1/5/2026 10:30 EST/EDT' });
      await saved(page, 'ics-export');
      await page.getByText(/as local time/).first().waitFor();
      assert.match(await page.locator('body').innerText(), /10:30 EST\/EDT/);
    },
  },
  {
    tool: 'extract-emails',
    name: 'pictures are no addresses, and a written line break is no letter of one',
    async run({ open }) {
      const session = await open();
      const input = '<img src="logo@2x.png">\nf"INFO\\n{x}\\nbob@x.com"\n{"m":"DRIVE C:\\nina@corp.com"}\nann@2x.com';
      assert.equal((await session.runTool('extract-emails', { input })).text, 'bob@x.com\nina@corp.com\nann@2x.com');
    },
  },
  {
    tool: 'recipe-scaler',
    name: 'both numbers of a range are scaled when the unit or thing stands between them',
    async run({ open }) {
      const session = await open();
      const result = await session.runTool('recipe-scaler', { recipe: '1 cup to 2\n1 egg to 2 eggs\n1 onion or 2 shallots\n1 cup to 4 people', factor: 2 });
      assert.equal(result.text, '2 cup to 4\n2 egg to 4 eggs\n2 onion or 2 shallots\n2 cup to 4 people');
      assert.match(result.content, /Only the first amount was scaled in “1 onion or 2 shallots”, “1 cup to 4 people”/);
    },
  },
  {
    tool: 'string-escape',
    name: 'the comparison with a pinned result takes a line that ends as on Windows for the same line',
    async run({ open }) {
      const session = await open(), { page } = session;
      const values = (input) => ({ mode: 'Unescape', input });
      await session.runTool('string-escape', values('a\\r\\nb'));
      await page.locator('[data-action="pin-result"]').first().click();
      await page.locator('#tool-form [name="input"]').fill('a\\r\\nb\\r\\nc');
      await page.locator('#tool-form #run').click();
      await page.locator('#pinned-diff summary').click();
      const shown = await page.locator('#pinned-diff span').evaluateAll((parts) => parts.map((part) => [part.className, part.textContent.trim()]));
      assert.deepEqual(shown.filter(([kind]) => kind), [['added', 'c']]);
    },
  },
  {
    tool: 'yaml-formatter',
    name: 'reading many YAML keys takes time in proportion to their number, and a repeated key is named',
    async run({ open }) {
      const session = await open(), { page } = session;
      const client = await session.context.newCDPSession(page);
      // Processor time of the page, which other work on a busy computer hardly changes.
      await client.send('Performance.enable', { timeDomain: 'threadTicks' });
      const spent = async () => (await client.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'TaskDuration').value;
      const format = async (input) => {
        await page.locator('#tool-form [name="input"]').evaluate((field, text) => { field.value = text; field.dispatchEvent(new Event('input', { bubbles: true })); }, input);
        const before = await spent();
        await page.locator('#tool-form #run').click();
        await page.waitForFunction(() => !document.querySelector('#tool-form').hasAttribute('aria-busy'));
        return { seconds: await spent() - before, content: await page.locator('#result').textContent() };
      };
      const keys = (count) => Array.from({ length: count }, (_, i) => `k${i}: v`).join('\n');
      await session.openTool('yaml-formatter');
      await format(keys(100));
      const small = await format(keys(5000)), large = await format(keys(20000));
      assert.ok(large.content.includes('k19999: v'));
      // Four times as many keys. Version 1.1.0 took thirteen times as long for them.
      assert.ok(large.seconds < 8 * small.seconds, `${small.seconds} and ${large.seconds} seconds`);
      assert.match((await format('a: 1\nb: 2\na: 3')).content, /Map keys must be unique at line 3, column 1/);
    },
  },
  {
    tool: 'regex-explainer',
    name: 'an emoji has one row',
    async run({ open }) {
      const { table } = await (await open()).runTool('regex-explainer', { input: 'é😀' });
      assert.deepEqual(table, [['é', 'Literal "é"'], ['😀', 'Literal "😀"']]);
    },
  },
  {
    tool: 'phone-formatter',
    name: 'the international form has the groups that were typed',
    async run({ open }) {
      const session = await open();
      for (const [input, expected] of [['+55 11 91234-5678', '+55 11 91234-5678'], ['+44 (0)20 7946 0958', '+44 20 7946 0958'], ['+39 06 69821234', '+39 06 69821234'], ['+442079460958', '+44 2079460958']]) {
        assert.ok((await session.runTool('phone-formatter', { input })).text.split('\n').includes('International: ' + expected), input);
      }
    },
  },
  {
    tool: 'gallery',
    name: 'the library backup numbers repeated names like the file tools and keeps the time of each file',
    async run({ open }) {
      const session = await open(), { page } = session;
      for (const [i, input] of ['[1]', '[2]', '[3]'].entries()) {
        await session.runTool('json-formatter', { input });
        await page.waitForFunction((count) => JSON.parse(localStorage.getItem('localkit:your-files') || '[]').length === count, i + 1);
      }
      // As if the files had been made on other days
      const made = await page.evaluate(() => {
        const rows = JSON.parse(localStorage.getItem('localkit:your-files'));
        rows.forEach((row, i) => { row.time = new Date(2025, 2 + i, 4 + i, 5, 6, 8).getTime(); });
        localStorage.setItem('localkit:your-files', JSON.stringify(rows));
        return rows.map(({ time }) => { const at = new Date(time); return [at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes(), at.getSeconds()].join(); });
      });
      await page.goto('about:blank');
      await page.goto(`${session.origin}/#/gallery`);
      const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="backup-gallery"]').click()]);
      const parts = [];
      for await (const part of await file.createReadStream()) parts.push(part);
      const entries = await new ZipReader(new Uint8ArrayReader(new Uint8Array(Buffer.concat(parts))), { useWebWorkers: false }).getEntries();
      assert.deepEqual(entries.map((entry) => entry.filename).sort(), ['data-2.json', 'data-3.json', 'data.json']);
      assert.deepEqual(entries.map(({ rawLastModDate: raw }) => [(raw >>> 25) + 1980, (raw >>> 21 & 15) - 1, raw >>> 16 & 31, raw >>> 11 & 31, raw >>> 5 & 63, (raw & 31) * 2].join()), made);
    },
  },
  {
    tool: 'settings',
    name: 'a tap on the notification of a finished tool shows its tab',
    async run({ open }) {
      const { context, origin, page } = await open({ context: { serviceWorkers: 'allow', permissions: ['notifications'] } });
      const visit = async (tab, hash) => { await tab.goto(`${origin}/${hash}`); await tab.waitForFunction(() => navigator.serviceWorker.controller); };
      await visit(page, '#/settings');
      await visit(await context.newPage(), '#/tool/hash-text');
      await page.bringToFront();
      // A tap cannot be made here, so the worker gets its event. Browsers move a tab to the front only after a real tap.
      const tapped = await context.serviceWorkers()[0].evaluate(async () => {
        const shown = [];
        WindowClient.prototype.focus = async function () { shown.push(new URL(this.url).hash); return this; };
        await self.registration.showNotification('LocalKit: Hash Text finished', { tag: 'localkit-hash-text' });
        const [notification] = await self.registration.getNotifications();
        self.dispatchEvent(new NotificationEvent('notificationclick', { notification }));
        for (let i = 0; i < 600 && !shown.length; i++) await new Promise((done) => { setTimeout(done, 50); });
        return { shown, left: (await self.registration.getNotifications()).length };
      });
      assert.deepEqual(tapped, { shown: ['#/tool/hash-text'], left: 0 });
    },
  },
  ...[320, 390, 768].map((width) => ({
    tool: 'metadata-scrubber',
    name: `words and headings of result tables stay whole at ${width} pixels, and the page does not move sideways`,
    async run({ open }) {
      const session = await open({ viewport: { width, height: 844 } }), { page } = session;
      const scan = 'State Recv-Q Send-Q Local Address:Port Peer Address:Port Process\nLISTEN 0 128 [2001:0db8:85a3:0000:0000:8a2e:0370:7334]:22 [::]:* users:(("sshd",pid=1,fd=3))';
      for (const [id, values] of [
        ['metadata-scrubber', { files: upload('mine.txt') }], ['network-scan-parser', { input: scan }], ['dockerfile-linter', {}], ['secret-scanner', {}], ['openapi-explorer', {}], ['cookie-inspector', {}],
        ['batch-rename', { files: [upload('mine.docx'), upload('Quarterly report.docx')], prefix: '2026-' }],
      ]) {
        await session.runTool(id, values);
        for (const theme of ['dark', 'light']) {
          const seen = await page.evaluate((theme) => {
            document.documentElement.dataset.theme = theme;
            const broken = [];
            // Firefox may begin a new line behind the slash of a path.
            for (const cell of document.querySelectorAll('#result .table-wrap :is(th, td)')) {
              const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
              for (let node = walker.nextNode(); node; node = walker.nextNode()) for (const { 0: word, index } of node.data.matchAll(/[^\s/-]+\/?/g)) {
                if (word.length >= 30) continue;
                const range = document.createRange();
                range.setStart(node, index);
                range.setEnd(node, index + word.length);
                if (new Set([...range.getClientRects()].filter((box) => box.width).map((box) => Math.round(box.top))).size > 1) broken.push(word);
              }
            }
            return { broken, tables: document.querySelectorAll('#result .table-wrap').length, page: document.documentElement.scrollWidth, box: document.querySelector('#result .table-wrap')?.getBoundingClientRect().right };
          }, theme);
          if (id === 'metadata-scrubber' && !seen.tables) continue;
          assert.deepEqual(seen.broken, [], `${id}, ${theme}`);
          assert.ok(seen.tables === 1 && seen.page <= width && seen.box <= width, `${id}: ${JSON.stringify(seen)}`);
        }
      }
    },
  })),
];
