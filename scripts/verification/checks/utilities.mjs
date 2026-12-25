// Calculators and everyday tools in the page
import assert from 'node:assert/strict';
import { BarcodeFormat, decodeCode } from '../downloads.mjs';

export const checks = [];
const check = (tool, name, run) => checks.push({ tool, name, run });

check('scientific-calculator', 'log is base 10 in every calculator, and the result says so', async ({ open }) => {
  const session = await open({ plainHttp: true });
  for (const tool of ['scientific-calculator', 'scientific-calculator-pro', 'math-evaluator']) {
    const { stats, content } = await session.runTool(tool, { input: 'log(100) + 2²' });
    assert.equal(stats.Result, '6', tool);
    assert.match(content, /log is base 10; ln is the natural logarithm/, tool);
  }
});
check('math-evaluator', 'a function refuses values that it does not take, and lines have a result each', async ({ open }) => {
  const session = await open();
  assert.match((await session.runTool('math-evaluator', { input: 'sqrt(6,25)' })).error || '', /sqrt\(\) takes one value, not 2\. Write decimals with a point: 6\.25/);
  assert.match((await session.runTool('math-evaluator', { input: 'round(2.567,2)' })).error || '', /use roundTo/);
  assert.deepEqual((await session.runTool('math-evaluator', { input: '0.1 + 0.2\nsqrt(6.25)' })).table, [['0.1 + 0.2', '0.3'], ['sqrt(6.25)', '2.5']]);
});
check('relative-time', '"yesterday" and "last year" follow the calendar of the time zone', async ({ open }) => {
  const session = await open({ context: { timezoneId: 'Europe/Berlin' } });
  for (const [now, date, expected] of [['2026-12-25T05:10:00Z', '2026-12-23T18:30:00Z', '2 days ago'], ['2026-12-25T10:00:00Z', '2026-01-07T12:00:00Z', '12 months ago']]) {
    await session.page.clock.setFixedTime(new Date(now));
    assert.equal((await session.runTool('relative-time', { date })).text, expected, date);
  }
});
check('barcode-generator', 'Code 128 with letters such as ü is read as it was typed, and other text is refused', async ({ open }) => {
  const session = await open({ plainHttp: true });
  for (const input of ['Grüße', 'HELLO-123']) {
    const { files, content } = await session.runTool('barcode-generator', { input });
    assert.equal(decodeCode(files[0].bytes, BarcodeFormat.CODE_128), input);
    assert.equal(/Not every scanner reads letters such as ü/.test(content), input === 'Grüße');
  }
  assert.match((await session.runTool('barcode-generator', { input: '東京' })).error || '', /Code 128 has no sign for 東 京/);
  assert.match((await session.runTool('ean-barcode', { input: '5901234123450' })).error || '', /the check digit is 7, not 0/);
});
check('barcode-generator', 'the text below the bars keeps several spaces in a row', async ({ open }) => {
  const session = await open({ plainHttp: true }), widths = [];
  for (const input of ['ü   x', 'ü x']) {
    const { files } = await session.runTool('barcode-generator', { input });
    assert.equal(decodeCode(files[0].bytes, BarcodeFormat.CODE_128), input);
    widths.push(await session.page.evaluate((svg) => {
      const place = document.body.appendChild(document.createElement('div'));
      place.append(new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement);
      try { return place.querySelector('text').getComputedTextLength(); } finally { place.remove(); }
    }, Buffer.from(files[0].bytes).toString()));
  }
  assert.ok(Math.abs(widths[0] / widths[1] - 5 / 3) < .05, `Five signs are ${widths[0]} wide, three are ${widths[1]}`);
});
check('ean-barcode', 'the digits have their usual places, those of an extra code too', async ({ open }) => {
  const session = await open({ plainHttp: true });
  for (const [tool, input, format] of [['ean-barcode', '9783161484100 51234', BarcodeFormat.EAN_13], ['upc-barcode', '036000291452 51234', BarcodeFormat.UPC_A]]) {
    const { files } = await session.runTool(tool, { input });
    assert.equal(decodeCode(files[0].bytes, format), input.split(' ')[0]);
    // The first digit stands in front of the bars, so the bars begin further right than the picture has margin.
    const svg = Buffer.from(files[0].bytes).toString(), bars = [...svg.matchAll(/<path stroke="#000000"[^>]* d="([^"]*)"/g)].flatMap(([, d]) => [...d.matchAll(/M([\d.]+) /g)].map(([, x]) => Number(x)));
    const digits = [...svg.matchAll(/<path d="([^"]*)" fill="#000000"/g)].flatMap(([, d]) => [...d.matchAll(/M([\d.]+) ([\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)]));
    assert.ok(Math.min(...digits.map(([x]) => x)) < Math.min(...bars), 'No digit in front of the bars');
    assert.ok(digits.filter(([x, y]) => y < 80 && x > 300).length >= 5, 'No digits above the bars of the extra code');
  }
});
check('vcard-qr', 'a contact has a first and a last name and no empty lines', async ({ open }) => {
  const session = await open({ plainHttp: true });
  for (const [values, lines] of [
    [{ name: 'Ada Lovelace', email: 'ada@example.com' }, ['N:Lovelace;Ada;;;', 'FN:Ada Lovelace', 'EMAIL:ada@example.com']],
    // The reader for photos does not find this code.
    [{ name: 'Ludwig van Beethoven', email: '' }, ['N:van Beethoven;Ludwig;;;', 'FN:Ludwig van Beethoven']],
  ]) {
    const { files, content } = await session.runTool('vcard-qr', values);
    assert.match(content, /with the first name (?:Ada and the last name Lovelace|Ludwig and the last name van Beethoven)\./);
    const { text } = await session.runTool('qr-scanner', { files: { name: 'code.png', mimeType: 'image/png', buffer: files[0].bytes } });
    assert.deepEqual(text.trim().split(/\r?\n/), ['BEGIN:VCARD', 'VERSION:3.0', ...lines, 'END:VCARD']);
  }
});
check('vcard-qr', 'the last name is found in Turkish names and in names without spaces', async ({ open }) => {
  const session = await open({ plainHttp: true });
  for (const [name, last, lines] of [
    ['İpek Su Demir Kaya', 'Demir Kaya', ['N:Demir Kaya;İpek Su;;;', 'FN:İpek Su Demir Kaya']], ['毛泽东', '毛', ['N:毛;泽东;;;', 'FN:毛泽东']], ['', 'Lovelace', ['N:Lovelace;;;;', 'FN:Lovelace']],
    ['ガブリエル・ガルシア・マルケス', 'ガルシア・マルケス', ['N:ガルシア・マルケス;ガブリエル;;;', 'FN:ガブリエル・ガルシア・マルケス']], ['김철수'.normalize('NFD'), '김', ['N:김;철수;;;', 'FN:김철수']],
  ]) {
    const { files } = await session.runTool('vcard-qr', { name, last });
    const { text } = await session.runTool('qr-scanner', { files: { name: 'code.png', mimeType: 'image/png', buffer: files[0].bytes } });
    assert.deepEqual(text.trim().split(/\r?\n/).slice(2, -1), lines);
  }
  for (const [name, last, saved] of [['Nguyen, Ma', '', 'the first name Ma and the last name Nguyen.'], ['Jack Ma, MA', 'Ma', 'the first name Jack and the last name Ma. Behind the name: MA.']]) {
    const { content } = await session.runTool('vcard-qr', { name, last });
    assert.ok(content.includes(`The card is saved with ${saved}`), content);
  }
  assert.match((await session.runTool('vcard-qr', { name: ',', last: '' })).error || '', /Enter a name for the card\./);
});
check('average-calculator', 'a column of amounts is not split at the commas between thousands', async ({ open }) => {
  const session = await open(), input = '1,234.50\n2,000.00\n875.25';
  const { stats, content } = await session.runTool('average-calculator', { input });
  assert.deepEqual([stats.Count, stats.Median, stats.Minimum], ['3', '1234.5', '875.25']);
  assert.match(content, /Commas were read as thousands separators: 1,234\.50 is 1234\.50/);
  const weighted = await session.runTool('weighted-average', { input, weights: '1 1 2' });
  assert.equal(weighted.stats['Weighted average'], '1246.25');
  assert.match(weighted.content, /Numbers: Commas were read as thousands separators/);
});
check('percentage-change', 'a 0 is named by its field, and what can be calculated is shown', async ({ open }) => {
  const session = await open();
  const { stats, content } = await session.runTool('percentage-change', { from: '0', to: '5' });
  assert.deepEqual(stats, { Change: '5' });
  assert.match(content, /Enter a number other than 0 for Original to see the percent change\./);
  assert.match((await session.runTool('cagr-calculator', { first: '0' })).error || '', /Enter a number other than 0 for Starting value\./);
});
check('yaml-outline', 'keys that are whole numbers stay in their place', async ({ open }) => {
  const session = await open();
  assert.equal((await session.runTool('yaml-outline', { input: '!!omap\n- b: 1\n- 2024: 1\n- 2023: 2' })).text, 'b: 1\n2024: 1\n2023: 2');
  assert.equal((await session.runTool('toml-to-yaml', { input: 'b = 1\n2024 = 1\n2023 = 2' })).text.trim(), 'b: 1\n"2024": 1\n"2023": 2');
});
check('iban-validator', 'an unknown country or a wrong length is no valid IBAN, and the check digits are judged on their own', async ({ open }) => {
  const session = await open();
  for (const [input, message] of [['ZZ22370400440532013000', /ZZ is not in the IBAN registry/], ['IQ46NBIQ8501234567890', /21 characters instead of 23/], ['DE5137040044053201300', /21 characters instead of 22\. 1 character is missing/]]) {
    const { stats, text, content } = await session.runTool('iban-validator', { input });
    assert.equal(stats.Valid, 'No', input);
    assert.match(text, /^Mod-97: valid$/m, input);
    assert.match(content, message);
  }
  assert.equal((await session.runTool('iban-validator', { input: 'IQ98 NBIQ 8501 2345 6789 012' })).stats.Valid, 'Yes');
});
check('contrast-checker', 'a ratio that misses a limit is not shown as reaching it', async ({ open }) => {
  const session = await open();
  // 4.49750 and 4.49716
  for (const foreground of ['#975ebf', '#5f7b87']) {
    const { stats } = await session.runTool('contrast-checker', { foreground, background: '#ffffff' });
    assert.deepEqual([stats['Contrast ratio'], stats['AA normal text']], ['4.49:1', 'Fail']);
    assert.deepEqual((await session.runTool('palette-contrast-matrix', { input: `${foreground}\n#ffffff` })).table[0].slice(2), ['4.49', 'AA large only']);
  }
  assert.equal((await session.runTool('contrast-checker', { foreground: '#000000', background: '#ffffff' })).stats['Contrast ratio'], '21.00:1');
});
check('color-tools', 'a picked color that is not used is not passed over in silence', async ({ open }) => {
  const session = await open();
  const { content } = await session.runTool('color-tools', { picker: '#ff0000', source: 'CSS color field' });
  assert.match(content, /For #ff0000 from the picker, set Use color from to Picker/);
  assert.equal((await session.runTool('color-tools', { picker: '#ff0000', source: 'Picker' })).stats.HEX, '#ff0000');
});
check('percentage-calculator', 'a small share is not shown as 0, and a whole one has no zeros behind the point', async ({ open }) => {
  const session = await open();
  for (const [of, part, expected] of [['50000000', '1', '0.000002%'], ['250', '15', '6%']]) {
    assert.equal((await session.runTool('percentage-calculator', { of, part })).stats['Part as a percentage'], expected);
  }
});
check('logarithm-calculator', 'numbers below 0.000001 have a logarithm, 0 has none', async ({ open }) => {
  const session = await open();
  assert.equal((await session.runTool('logarithm-calculator', { value: '0.0000001' })).stats.Logarithm, '-7');
  assert.match((await session.runTool('logarithm-calculator', { value: '0' })).error, /Number: enter a value above 0/);
});
check('working-days', 'holidays may stand on one line and have names, and a wrong line is named', async ({ open }) => {
  const session = await open(), dates = { start: '2026-12-21', end: '2027-01-03' };
  for (const holidays of ['2026-12-25, 2027-01-01', '2026-12-25 Christmas\n2027-01-01 New Year']) {
    assert.equal((await session.runTool('working-days', { ...dates, holidays })).stats.Weekdays, '8');
  }
  assert.match((await session.runTool('working-days', { ...dates, holidays: '2026-12-25\nChristmas' })).error, /Holiday dates, line 2: "Christmas"/);
});
check('timezone-converter', 'lists of time zones have the present names, and links and drafts of 1.1.0 with an older name still work', async ({ open }) => {
  const session = await open({ plainHttp: true, context: { timezoneId: 'Europe/Berlin' } }), { page } = session;
  const chosen = (name) => page.locator(`#tool-form [name="${name}"]`).inputValue();
  for (const [tool, field] of [['timezone-converter', 'zone'], ['meeting-window-finder', 'zoneB']]) {
    await session.openTool(tool);
    const names = await page.locator(`#tool-form [name="${field}"] option`).evaluateAll((options) => options.map((option) => option.value));
    for (const name of ['Asia/Kolkata', 'Europe/Kyiv', 'Asia/Ho_Chi_Minh', 'Asia/Yangon', 'Asia/Kathmandu', 'America/Nuuk']) assert.ok(names.includes(name), name);
    assert.equal(names.filter((name) => ['UTC', 'Asia/Calcutta', 'Europe/Kiev'].includes(name)).join(), 'UTC');
    await page.goto(`${session.origin}/#/tool/${tool}?d=${Buffer.from(JSON.stringify({ [field]: 'Asia/Calcutta' })).toString('base64url')}`);
    await page.waitForFunction((name) => document.querySelector(`#tool-form [name="${name}"]`)?.value.startsWith('Asia/K'), field);
    assert.equal(await chosen(field), 'Asia/Kolkata');
  }
  await page.evaluate(() => localStorage.setItem('localkit:draft:meeting-window-finder', JSON.stringify({ zoneA: 'Europe/Kiev', zoneB: 'UTC', zoneC: 'America/Godthab' })));
  await session.openTool('meeting-window-finder');
  assert.deepEqual([await chosen('zoneA'), await chosen('zoneB'), await chosen('zoneC')], ['Europe/Kyiv', 'UTC', 'America/Nuuk']);
});
check('wifi-qr', 'a code for a network with a password is not made without it', async ({ open }) => {
  const session = await open({ plainHttp: true });
  for (const auth of ['WPA', 'WEP']) {
    const { error, files } = await session.runTool('wifi-qr', { ssid: 'Home', auth });
    assert.match(error || '', /Enter the network password/);
    assert.equal(files.length, 0);
  }
  for (const [values, expected] of [[{ auth: 'WPA', pass: 'a;long:pass' }, 'WIFI:T:WPA;S:Home;P:a\\;long\\:pass;H:false;;'], [{ auth: 'nopass' }, 'WIFI:T:nopass;S:Home;P:;H:false;;']]) {
    const { files } = await session.runTool('wifi-qr', { ssid: 'Home', ...values });
    const { text } = await session.runTool('qr-scanner', { files: { name: 'code.png', mimeType: 'image/png', buffer: files[0].bytes } });
    assert.equal(text.trim(), expected);
  }
});
check('ascii-art', 'common signs are drawn, letters lose only their accent, and what has no drawing is named', async ({ open }) => {
  const session = await open(), question = (await session.runTool('ascii-art', { input: '?' })).text;
  for (const input of ['@', '"', 'É']) assert.notEqual((await session.runTool('ascii-art', { input })).text, question, input);
  const { content } = await session.runTool('ascii-art', { input: 'É東' });
  assert.match(content, /É as E/);
  assert.match(content, /There is no drawing for 東/);
});
