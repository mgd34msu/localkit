// Business, social and everyday tools. Sums worked out by hand, papers read back with Poppler, codes with ZXing.
import assert from 'node:assert/strict';
import { insidePaper, near, paperLines, sameWords } from '../compare.mjs';
import { BarcodeFormat, decodeCode } from '../downloads.mjs';
import { readEntries } from '../images.mjs';

const items = 'Design,2,100.50\nHosting,3,25';
const today = () => new Date().toLocaleDateString('sv');
// 201.00 + 75.00 = 276.00, less 5 % or 13.80, plus 10 % tax on the rest
const bill = (title) => ({
  input: { identifier: 'A-7', date: '2026-01-05', items, discount: 5, tax: 10 },
  stats: { Items: '2', Total: '$288.42' },
  varies: ['place'],
  check: ({ files }, tools) =>
    paperLines(files[0].bytes, [title, '#A-7 · 2026-01-05', 'Item Qty Unit amount Amount', 'Design 2 $100.50 $201.00', 'Hosting 3 $25.00 $75.00', 'Subtotal $276.00', 'Discount $13.80', 'Tax $26.22', 'Total $288.42'], tools),
});
const socialPicture = {
  async check({ stats, files }, tools) {
    const { sample, run, values } = tools;
    const [width, height] = stats.Dimensions.split(' × ').map(Number);
    const shape = files[0].name.startsWith('profile') ? ['-crop', '200x100+156+20', '+repage'] : ['-crop', `${width}x${Math.floor(height * 0.4)}+0+0`, '+repage'];
    // The picture fills the frame and is cut off evenly at both sides.
    const wanted = run('magick', ['-', '-resize', `${width}x${height}^`, '-gravity', 'center', '-extent', `${width}x${height}`, '-gravity', 'northwest', ...shape, '-depth', '8', 'rgb:-'], await sample('chart.png'));
    const shown = run('magick', ['-', '-background', 'black', '-alpha', 'remove', ...shape, '-depth', '8', 'rgb:-'], files[0].bytes);
    assert.equal(shown.length, wanted.length);
    assert.ok(wanted.reduce((sum, value, i) => sum + Math.abs(value - shown[i]), 0) / wanted.length < 2, 'The picture is not the sample, fitted to the frame');
    // White letters with a dark outline in the middle. The sample is nowhere near white.
    const [left, top, right, bottom] = await sameWords(run('magick', ['-', '-background', 'black', '-alpha', 'remove', 'png:-'], files[0].bytes), values.caption, tools);
    near((left + right) / 2, width / 2, width / 60, 'Middle of the caption, across');
    near((top + bottom) / 2, height / 2, height / 12, 'Middle of the caption, down');
  },
};
// RFC 5545: the lines around the events, and the time at which the file was made
const framed = (text) => {
  const lines = text.trimEnd().split(/\r?\n/);
  assert.deepEqual([lines[0], lines[1], lines.at(-2), lines.at(-1)], ['BEGIN:VCALENDAR', 'VERSION:2.0', 'END:VEVENT', 'END:VCALENDAR']);
  assert.ok(lines.some((line) => /^PRODID:-\/\/LocalKit\/\/.+\/\/EN$/.test(line)), 'PRODID');
  assert.equal(lines.filter((line) => line === 'BEGIN:VEVENT').length, lines.filter((line) => line === 'END:VEVENT').length);
};
const madeNow = ({ DTSTAMP, UID }) => {
  const [, date, time] = DTSTAMP.match(/^(\d{8})T(\d{6})Z$/);
  const made = Date.parse(`${date.replace(/(....)(..)(..)/, '$1-$2-$3')}T${time.replace(/(..)(..)(..)/, '$1:$2:$3')}Z`);
  assert.ok(Math.abs(made - Date.now()) < 120000, `Made at ${DTSTAMP}`);
  assert.match(UID, /^[^@\s]{8,}@/);
};
const events = (text) =>
  text.replaceAll('\r\n ', '').split('BEGIN:VEVENT').slice(1).map((event) =>
    Object.fromEntries([...event.matchAll(/^([A-Z]+)[^:\n]*:(.*?)\r?$/gm)].map((match) => [match[1], match[2]])),
  );
const utc = (local) => new Date(local).toISOString().replaceAll(/[-:]|\.000/g, '');

export const exact = {
  // Men's sizes as in the published charts of the large makers
  'shoe-size-converter': [
    { stats: { US: '7', UK: '6', EU: '40', CM: '25.0' }, table: [['7', '6', '40', '25.0']] },
    { input: { from: 'EU', size: '44' }, stats: { US: '10', UK: '9', EU: '44' } },
  ],
  'clothing-size-converter': { stats: { US: 'M', UK: 'M', EU: '48-50', Chest: '38-41 in' }, table: [['M', 'M', '48-50', '38-41']] },
  'ics-generator': {
    varies: [/UID:/],
    check({ text, files }) {
      for (const source of [text, files[0].bytes.toString()]) {
        const [event] = events(source);
        assert.deepEqual(
          [event.SUMMARY, event.DESCRIPTION, event.DTSTART, event.DTEND],
          ['Team sync', 'Weekly sync.', utc('2026-01-15T09:00'), utc('2026-01-15T10:00')],
        );
        madeNow(event);
        framed(source);
      }
    },
  },
  'ics-parser': {
    stats: { Events: '1' },
    check({ table: [[title, start, end]], text }) {
      assert.equal(title, 'Fixture meeting');
      const digits = (value) => value.replaceAll(/\D/g, '').slice(0, 12);
      assert.deepEqual([start, end].map(digits), ['202601021000', '202601021100']);
      assert.match(text, /^20260102T?100000Z\s+Fixture meeting$/);
    },
  },
  'meeting-window-finder': [
    { input: { date: '2026-01-15' }, stats: { Windows: '0' }, text: /^No overlapping window on 2026-01-15/ },
    {
      // London 9 to 17, New York 14 to 22, Paris 8 to 16, all in UTC: 14 to 16
      input: { date: '2026-01-15', zoneC: 'Europe/Paris' },
      table: [['14:00–16:00 UTC', '14:00–16:00', '09:00–11:00', '15:00–17:00']],
      check({ text }) {
        for (const time of ['14:00', '9:00', '15:00', '16:00']) assert.ok(text.includes(time), `${time} is missing in ${text}`);
      },
    },
  ],
  'race-splits-generator': {
    stats: { Splits: '43', 'Pace per km': /^0?4:59$/ },
    check({ table, files }) {
      const pace = (210 * 60) / 42.195;
      const points = [...Array(42).keys()].map((i) => `${i + 1} km`);
      assert.deepEqual(table.map((row) => row[0]).slice(0, 42), points);
      assert.deepEqual(table[42].slice(0, 2), ['Finish', '3:30:00']);
      table.slice(0, 42).forEach(([, , split], i) => assert.match(split, /^0?4:59$/, `Kilometre ${i + 1}`));
      const [head, ...rows] = files[0].bytes.toString().trim().split(/\r?\n/);
      assert.match(head, /^Point,Clock,\w/);
      assert.deepEqual(rows.map((row) => row.split(',')[0].replaceAll('"', '')), [...points, 'Finish']);
      for (const [i, source] of [table, rows.map((row) => row.replaceAll('"', '').split(','))].entries()) {
        const seconds = source.map((row) => row[1].split(':').reduce((sum, part) => sum * 60 + Number(part), 0));
        seconds.forEach((value, at) => near(value, pace * Math.min(at + 1, 42.195), 0.51, `Clock in row ${at + 1} of the ${i ? 'file' : 'table'}`));
      }
    },
  },
  // Cycles of 90 minutes and 15 minutes to fall asleep
  'sleep-calculator': {
    stats: { Anchor: 'Wake up at 07:00' },
    // Cycles of 90 minutes, and 15 minutes to fall asleep
    table: [['6 cycles (9.0 h)', '21:45'], ['5 cycles (7.5 h)', '23:15'], ['4 cycles (6.0 h)', '00:45'], ['3 cycles (4.5 h)', '02:15'], ['2 cycles (3.0 h)', '03:45']],
  },
  // AWG 12 has 5.211 ohms for 1000 m: 2 × 25 m × 10 A
  'voltage-drop-calculator': {
    check({ stats }) {
      near(stats['Voltage drop (V)'], 2.6055, 0.002, 'Voltage drop');
      near(stats['Drop (%)'], 21.71, 0.02, 'Drop in percent');
      assert.equal(stats['Wire (AWG)'], '12');
      assert.equal(stats.Verdict, 'Over 5%; choose thicker wire');
      // 3% of 12 V is 0.36 V. AWG 4 drops 0.41 V, AWG 2 drops 0.26 V.
      assert.equal(stats['Thinnest wire within 3% (AWG)'], '2');
    },
  },
  'bandwidth-calculator': {
    // 25 Mbit/s for 90 minutes
    check({ stats, table }) {
      near(stats['File size (MB)'], 16875, 0.5, 'MB');
      near(stats['File size (GiB)'], 16.875e9 / 2 ** 30, 0.001, 'GiB');
      assert.deepEqual(table.map((row) => row[0]), [10, 25, 50, 100, 500, 1000].map((speed) => `${speed} Mbps`));
      const seconds = table.map(([, time]) => Number.parseFloat(time) * (time.includes('h') ? 3600 : time.includes('min') ? 60 : 1));
      [13500, 5400, 2700, 1350, 270, 135].forEach((wanted, i) => near(seconds[i], wanted, table[i][1].includes('h') ? 180 : 0.5, table[i][0]));
      near(stats['File size (GB)'], 16.875, 0.0005, 'GB');
    },
  },
  'cooking-converter': {
    // A US cup holds 236.588 ml or 16 tablespoons, flour weighs 0.53 to 0.6 g for each ml.
    stats: { Cups: '2', Tablespoons: '32', Milliliters: '473', Ingredient: 'Flour (plain)' },
    check({ stats }) {
      near(stats.Grams, 267, 17, 'Grams');
      near(stats.Ounces, Number(stats.Grams) / 28.3495, 0.06, 'Ounces');
    },
  },
  'qr-label-sheet': {
    stats: { Labels: '2', Columns: '4' },
    async check({ files }, { save, run }) {
      const path = await save('labels.pdf', files[0].bytes);
      assert.equal(run('pdftotext', [path, '-']).toString().match(/Sample caption/g).length, 2);
      const page = run('pdftoppm', ['-r', '200', '-png', path]);
      const [width, height] = run('magick', ['-', '-format', '%w %h', 'info:'], page).toString().split(' ').map(Number);
      const codes = [0, 1].map((i) => {
        const quarter = `${Math.floor(width / 4)}x${Math.floor(height / 4)}+${Math.floor((width / 4) * i)}+0`;
        return decodeCode(run('magick', ['-', '-crop', quarter, '+repage', 'png:-'], page), BarcodeFormat.QR_CODE);
      });
      assert.deepEqual(codes, ['https://example.local/a', 'https://example.local/b']);
    },
  },
  'invoice-generator': bill('Invoice'),
  'receipt-generator': bill('Receipt'),
  'quote-generator': bill('Quote'),
  'bill-generator': bill('Bill'),
  'expense-report': bill('Expense report'),
  'purchase-order': bill('Purchase order'),
  'proforma-invoice': bill('Pro forma invoice'),
  'credit-note': bill('Credit note'),
  'packing-slip': {
    input: { items: 'Lamp,2\nCable,15', identifier: '5', date: '2026-01-05' },
    stats: { Items: '2' },
    varies: ['place'],
    check: ({ files }, tools) => paperLines(files[0].bytes, ['Packing slip', '#5 · 2026-01-05', 'Item Qty', 'Lamp 2', 'Cable 15'], tools),
  },
  'invoice-hours': {
    input: { tax: 19 },
    stats: { Items: '1', Total: '$2,380.00' },
    varies: ['place'],
    check: ({ files }, tools) =>
      paperLines(files[0].bytes, ['Invoice', `#001 · ${today()}`, 'Item Qty Unit amount Amount', 'Billable work 25 $80.00 $2,000.00', 'Subtotal $2,000.00', 'Discount $0.00', 'Tax $380.00', 'Total $2,380.00'], tools),
  },
  'late-fee-calculator': {
    // 1200 × 8 % × 45 / 365
    stats: { 'Days charged': '45', 'Late fee': '11.84', Total: '1211.84', 'Fee text': '$11.84 at 8% per year' },
  },
  'recurring-invoice-pack': {
    input: { startMonth: '2026-11', count: 3, tax: 10 },
    stats: { Invoices: '3', 'Pack total': '$495.00' },
    varies: ['place'],
    async check({ files }, tools) {
      const papers = await readEntries(files[0].bytes);
      assert.deepEqual([...papers.keys()], ['INV-2026-11.pdf', 'INV-2026-12.pdf', 'INV-2027-01.pdf']);
      for (const [name, bytes] of papers) {
        const month = name.slice(4, -4);
        const lines = ['Invoice', `INV-${month} · ${month}-01`, 'To', 'Example client', 'Item Qty Unit amount Amount', 'Hosting and maintenance 1 $150.00 $150.00', 'Subtotal $150.00', 'Tax $15.00', 'Total $165.00'];
        await paperLines(bytes, lines, tools, name);
      }
    },
  },
  'bank-statement-normalizer': {
    input: { balanceCol: 'Balance' },
    stats: { Rows: '2', Credits: '1000', Debits: '-4.5' },
    table: [['2026-01-01', 'Opening balance', '1000', /^1000(\.00)?$/], ['2026-01-02', 'Coffee', '-4.5', /^995\.50?$/]],
  },
  'billable-report': {
    stats: { Clients: '2', 'Total billable': '$475.00' },
    table: [['Ada', '2', '3.5', '$280.00'], ['Lin', '1', '3', '$195.00']],
    // Amounts as numbers, so that a spreadsheet can add them up
    files: { 'billable-summary.csv': /^Client,Entries,Hours,Amount[^\n]*\r?\nAda,2,3\.5,280\.00\r?\nLin,1,3,195\.00\s*$/ },
  },
  'address-labels': {
    stats: { Labels: '2', Pages: '1' },
    varies: ['place'],
    async check({ files }, { save, run }) {
      // Side by side
      await paperLines(files[0].bytes, ['Ada Lovelace Lin Tech', '12 Analytical Way PO Box 4', 'London Oslo'], { save, run });
    },
  },
  ...Object.fromEntries(
    [
      ['social-image-maker', '1080 × 1080'],
      ['social-image-resizer', '1080 × 1080'],
      ['instagram-post-image', '1080 × 1080'],
      ['instagram-story-image', '1080 × 1920'],
      ['x-post-image', '1600 × 900'],
      ['x-header-image', '1500 × 500'],
      ['linkedin-post-image', '1200 × 627'],
      ['linkedin-banner-image', '1584 × 396'],
      ['youtube-thumbnail-image', '1280 × 720'],
      ['youtube-banner-image', '2560 × 1440'],
      ['og-image-maker', '1200 × 630'],
      ['profile-picture-maker', '512 × 512'],
    ].map(([id, Dimensions]) => [id, { stats: { Dimensions }, ...socialPicture }]),
  ),
  // 28 characters for each post, four of them for its number
  'thread-splitter': { stats: { Posts: '3' }, text: '1/3 The first part of the\n\n---\n\n2/3 post has three more\n\n---\n\n3/3 parts for a local test.' },
  'hashtag-analytics': {
    stats: { Hashtags: '5', Unique: '4' },
    table: [['#offline', '2'], ['#pdf', '1'], ['#images', '1'], ['#privacy', '1']],
    text: '#offline #pdf #images #privacy',
  },
  'alt-text-checker': {
    stats: { Images: '3', Problems: '2' },
    table: [['1', 'chart.png', 'Missing alt'], ['2', 'logo.png', 'LocalKit logo'], ['3', 'photo.jpg', 'Empty alt']],
  },
  'link-in-bio-generator': {
    async check({ text, preview }, { sample }) {
      const chart = (await sample('chart.png')).toString('base64');
      for (const page of [text, preview]) {
        const links = [...page.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([^<]*)</g)].map((match) => [match[1], match[2].trim()]);
        assert.deepEqual(links, [['https://example.local', 'Website'], ['https://github.com/example', 'Code']]);
        for (const part of ['<title>Ada Lovelace</title>', '@ada', 'Building offline tools.', '#7c5cff', chart])
          assert.ok(page.includes(part), `Missing ${part.slice(0, 40)}`);
      }
    },
  },
  'content-calendar': {
    stats: { Posts: '3', Platforms: '3' },
    table: [
      ['2026-01-05', 'Instagram', 'Post the offline reel'],
      ['2026-01-07', 'X', 'Thread: five tools'],
      ['2026-01-12', 'LinkedIn', 'Launch note'],
    ],
    check({ files }) {
      framed(files[0].bytes.toString());
      const list = events(files[0].bytes.toString());
      list.forEach(madeNow);
      assert.equal(files[0].bytes.toString().match(/^DT(START|END);VALUE=DATE:\d{8}\r?$/gm)?.length, 6, 'Events for whole days');
      assert.deepEqual(list.map((event) => [event.DTSTART, event.SUMMARY]), [
        ['20260105', 'Instagram: Post the offline reel'],
        ['20260107', 'X: Thread: five tools'],
        ['20260112', 'LinkedIn: Launch note'],
      ]);
      // RFC 5545: DTEND is the first day after the event.
      assert.deepEqual(list.map((event) => event.DTEND), ['20260106', '20260108', '20260113'], 'End of the events');
      // The first 32 digits of sha256sum for ["2026-01-05","Instagram","Post the offline reel"] and so on. They have to stay
      // as they are: a calendar takes a post with another id for a new event.
      const ids = ['6fba6b2e31e350a9a77b82147c0f3792', '55475fd58b87ea909399116928e77af4', 'aa4588888e92ead7652fc3af74a9ad75'];
      assert.deepEqual(list.map((event) => event.UID), ids.map((id) => id + '@localkit'));
    },
  },
  'latex-editor': {
    // The log of the TeX engine
    varies: ['text'],
    text: /This is pdfTeX/,
    async check({ text, files }, { save, run }) {
      const path = await save('main.pdf', files[0].bytes);
      insidePaper(run, path);
      assert.match(run('pdftotext', [path, '-']).toString(), /^1?\s*LocalKit\s+Compile LaTeX using the TeX Live engine in your browser\.[\s\S]*x2 dx =/);
      assert.ok(text.includes(`Output written on main.pdf (1 page, ${files[0].bytes.length} bytes)`), 'The log is of another run');
    },
  },
  // The limits that the services publish
  'social-character-counter': {
    table: [
      ['X post', 280],
      ['Instagram caption', 2200],
      ['LinkedIn post', 3000],
      ['TikTok caption', 2200],
      ['YouTube title', 100],
      ['YouTube description', 5000],
      ['SEO description', 160],
      ['SMS (GSM-7)', 160],
    ].map(([name, limit]) => [name, String(limit), String(limit - 'Two words.'.length)]),
  },
};
