import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse, print } from 'graphql';
import { tools } from '../../src/tools/developer.js';
import { assertEven } from './processor-time.mjs';

const run = async (id, values = {}) => {
  const fields = Object.fromEntries(tools[id].fields.map((field) => [field.id, field.type === 'files' ? [] : field.value]));
  const result = await tools[id].run({ ...fields, ...values });
  return typeof result === 'string' ? { text: result } : result;
};
const text = async (id, values) => (await run(id, values)).text;

test('LK-162 Bech32 reads Bitcoin addresses by the rules of BIP 173 and BIP 350', async () => {
  // Address and scriptPubKey, from the test vectors of BIP 350.
  const valid = [
    ['BC1QW508D6QEJXTDG4Y5R3ZARVARY0C5XW7KV8F3T4', '0014751e76e8199196d454941c45d1b3a323f1433bd6'],
    ['tb1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3q0sl5k7', '00201863143c14c5166804bd19203356da136c985678cd4d27a1b8c6329604903262'],
    ['bc1pw508d6qejxtdg4y5r3zarvary0c5xw7kw508d6qejxtdg4y5r3zarvary0c5xw7kt5nd6y', '5128751e76e8199196d454941c45d1b3a323f1433bd6751e76e8199196d454941c45d1b3a323f1433bd6'],
    ['BC1SW50QGDZ25J', '6002751e'],
    ['bc1zw508d6qejxtdg4y5r3zarvaryvaxxpcs', '5210751e76e8199196d454941c45d1b3a323'],
    ['tb1pqqqqp399et2xygdj5xreqhjjvcmzhxw4aywxecjdzew6hylgvsesf3hn0c', '5120000000c4a5cad46221b2a187905e5266362b99d5e91c6ce24d165dab93e86433'],
    ['bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0', '512079be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'],
  ];
  for (const [address, script] of valid) {
    const result = await run('bech32-decoder', { input: address });
    assert.equal(result.text, 'scriptPubKey: ' + script, address);
    assert.equal(result.stats.Hex, script.slice(4), address);
    const op = parseInt(script.slice(0, 2), 16);
    assert.equal(result.stats['Witness version'], op ? op - 0x50 : 0, address);
    assert.equal(result.stats['Payload bytes'], (script.length - 4) / 2, address);
  }
  for (const address of [
    'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd', 'tb1z0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqglt7rf',
    'BC1S0XLXVLHEMJA6C4DQV22UAPCTQUPFHLXM9H8Z3K2E72Q4K9HCZ7VQ54WELL', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kemeawh',
    'tb1q0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq24jc47', 'bc1p38j9r5y49hruaue7wxjce0updqjuyyx0kh56v8s25huc6995vvpql3jow4',
    'BC130XLXVLHEMJA6C4DQV22UAPCTQUPFHLXM9H8Z3K2E72Q4K9HCZ7VQ7ZWS8R', 'bc1pw5dgrnzv',
    'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7v8n0nx0muaewav253zgeav', 'BC1QR508D6QEJXTDG4Y5R3ZARVARYV98GJ9P',
    'tb1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vq47Zagq', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7v07qwwzcrf',
    'tb1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vpggkg4j', 'bc1gmk9yu',
  ]) await assert.rejects(run('bech32-decoder', { input: address }), address);
});

test('LK-162 Bech32 accepts every valid string of BIP 173 and BIP 350 and names binary data', async () => {
  for (const input of [
    'A12UEL5L', 'a12uel5l', 'an83characterlonghumanreadablepartthatcontainsthenumber1andtheexcludedcharactersbio1tt5tgs', 'abcdef1qpzry9x8gf2tvdw0s3jn54khce6mua7lmqqqxw',
    '11qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqc8247j', 'split1checkupstagehandshakeupstreamerranterredcaperred2y9e3w', '?1ezyfcl',
    'A1LQFN3A', 'a1lqfn3a', 'an83characterlonghumanreadablepartthatcontainsthetheexcludedcharactersbioandnumber11sg7hg6', 'abcdef1l7aum6echk45nj3s0wdvt2fg8x9yrzpqzd3ryx',
    '11llllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllllludsr8', 'split1checkupstagehandshakeupstreamerranterredcaperredlc445v', '?1v759aa',
  ]) assert.match((await run('bech32-decoder', { input })).stats.Variant, /^Bech32m?$/, input);
  for (const input of ['\u007f1axkwrx', '\u00801eym55h', 'pzry9x0s0muk', '1pzry9x0s0muk', 'x1b4n0q5v', 'li1dgmt3', 'A1G7SGD8']) await assert.rejects(run('bech32-decoder', { input }), input);
  const binary = await run('bech32-decoder', { input: 'a1lllq7zkdpq' });
  assert.deepEqual([binary.text, binary.stats.Hex], ['(binary data)', 'fffe']);
});

const has = (program) => spawnSync(program, ['--version'], { timeout: 20000 }).status === 0;
const translate = (mode, input) => run('cron-systemd-translator', { mode, input });
const toSystemd = async (input) => (await translate('Cron to systemd', input)).text;
const toCron = async (input) => (await translate('Systemd to cron', input)).text;

// The next five starts of a crontab, worked out here so that the tool's own reader takes no part in the check.
const cronNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const dayNames = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
function cronSet(field, min, max) {
  const values = new Set();
  const number = (text) => cronNames.includes(text) ? cronNames.indexOf(text) + 1 : dayNames.includes(text) ? dayNames.indexOf(text) : Number(text);
  for (const part of field.toLowerCase().split(',')) {
    const [range, step] = part.split('/');
    let [from, to] = range === '*' ? [min, max] : range.split('-').map(number);
    if (to === 0 && from > 0) to = 7; // FRI-SUN
    for (let value = from; value <= (to ?? (step ? max : from)); value += Number(step || 1)) values.add(value);
  }
  return values;
}
const base = Date.UTC(2026, 0, 1);
function cronStarts(crontab, count = 5) {
  const starts = new Set();
  for (const line of crontab.split('\n')) {
    const [minute, hour, day, month, weekday] = line.split(' ');
    const [minutes, hours, days, months] = [cronSet(minute, 0, 59), cronSet(hour, 0, 23), cronSet(day, 1, 31), cronSet(month, 1, 12)];
    const weekdays = new Set([...cronSet(weekday, 0, weekday === '*' ? 6 : 7)].map((value) => value % 7));
    const both = day.startsWith('*') || weekday.startsWith('*');
    let found = 0;
    for (let at = base; at < base + 40 * 366 * 864e5 && found < count; at += 864e5) {
      const date = new Date(at);
      const onDay = days.has(date.getUTCDate()), onWeekday = weekdays.has(date.getUTCDay());
      if (!months.has(date.getUTCMonth() + 1) || !(both ? onDay && onWeekday : onDay || onWeekday)) continue;
      for (const h of [...hours].sort((a, b) => a - b)) for (const m of [...minutes].sort((a, b) => a - b)) {
        const start = at + h * 36e5 + m * 6e4;
        if (start > base && found < count) { starts.add(start); found++; }
      }
    }
  }
  return [...starts].sort((a, b) => a - b).slice(0, count).map((start) => new Date(start).toISOString().slice(0, 16));
}
// The same from systemd, for a list of expressions in one call. Each entry may hold several OnCalendar= lines.
function systemdStarts(entries) {
  const lines = entries.map((entry) => entry.split('\n').map((line) => line.replace(/^OnCalendar=/, '')));
  const result = spawnSync('systemd-analyze', ['calendar', '--iterations=5', '--base-time=2026-01-01 00:00:00 UTC', ...lines.flat()], { encoding: 'utf8', env: { ...process.env, TZ: 'UTC' }, timeout: 60000, maxBuffer: 1 << 26 });
  assert.equal(result.status, 0, result.stderr);
  const blocks = result.stdout.split(/(?=^ *(?:Original form|Normalized form):)/m).filter((block) => /Next elapse:/.test(block) && /Normalized form:/.test(block));
  const starts = blocks.map((block) => [...block.matchAll(/(?:Next elapse|Iteration #\d+): \w{3} (\S+) (\d\d:\d\d):00 UTC/g)].map((match) => match[1] + 'T' + match[2]));
  assert.equal(starts.length, lines.flat().length, result.stdout.slice(0, 2000));
  let next = 0;
  return lines.map((group) => [...new Set(group.flatMap(() => starts[next++]))].sort().slice(0, 5));
}

// Repeatable random crontabs.
function randomCrontabs(count) {
  let seed = 7;
  const random = (limit) => (seed = (seed * 48271) % 2147483647) % limit;
  const part = (min, max, names) => {
    const a = min + random(max - min + 1), b = a + random(max - a + 1), step = 1 + random(12);
    const name = (value) => names && random(3) === 0 ? names[names === dayNames ? value % 7 : value - 1].toUpperCase() : value;
    return [() => '*', () => '*/' + step, () => name(a), () => `${a}-${b}`, () => `${a}-${b}/${step}`, () => `${a},${b}`, () => `${a}/${step}`][random(names === dayNames ? 6 : 7)]();
  };
  return Array.from({ length: count }, () => [part(0, 59), part(0, 23), part(1, 28), part(1, 12, cronNames), part(0, 6, dayNames)].join(' '));
}

test('LK-163 LK-537 cron schedules run at the same times after translation to systemd', { skip: !has('systemd-analyze') }, async () => {
  const crontabs = [
    '30 3 * * 1', '0 0 * * sun', '0 0 * jan mon', '0 0 13 * 5', '0 0 1 * 1', '*/5 * * * *', '0 0 */2 * 1', '0 0 13 * */2', '0 0 1-31 * 1', '15 4 * * FRI-SUN', '0 0 * * 0-7', '0 0 * * 5-7',
    '@daily', '@weekly', '@monthly', '@yearly', '@hourly', '0 12 1,15 JAN-MAR MON,thu', '0 0 29 2 *', '5/20 */6 * * *', ...randomCrontabs(250),
  ];
  const translated = [];
  for (const crontab of crontabs) translated.push(await toSystemd(crontab));
  const shortcuts = { '@daily': '0 0 * * *', '@weekly': '0 0 * * 0', '@monthly': '0 0 1 * *', '@yearly': '0 0 1 1 *', '@hourly': '0 * * * *' };
  const systemd = systemdStarts(translated);
  crontabs.forEach((crontab, i) => assert.deepEqual(systemd[i], cronStarts(shortcuts[crontab] || crontab), `${crontab} => ${translated[i]}`));
});

test('LK-164 OnCalendar values run at the same times after translation to cron', { skip: !has('systemd-analyze') }, async () => {
  const calendars = [
    '*-*-* *:00/15', '*:0/15', '*-*-* 12:15,45', '*-*-* 9:0/10', '02:30', 'Mon 02:30', 'Mon..Fri *-*-* 08..18/2:00', 'Mon-Fri 8:00', 'Sat,Sun 10:00', 'Fri..Sun 23:59', 'Monday,Thursday 6:05', 'Sat..Sun *-*-*',
    '*-*-01..07 03:00', '*-1,7-1 00:00', 'minutely', 'hourly', 'daily', 'weekly', 'monthly', 'quarterly', 'semiannually', 'yearly', 'annually', '*-12-25', '12-25 18:30:00', '*:5/20', '*:10..30/5', '8..17/3:30', '*-*-1/2 00:00', '*-*-2/10 5:00',
    '*-2/3-* 0:0', '*-*-31 0:0', '*:0..59', 'Mon *-*-* 00:00:00', 'OnCalendar=*-*-13 0:0\nOnCalendar=Fri *-*-* 0:0', 'OnCalendar=*-*-1,3 4:0\nOnCalendar=Mon..Sun 4:0', '*-*-1..15 4:0\n*-*-16..31 4:0', 'Mon 5:0\nTue 5:0', '6:00\n18:30', '*-*-1/2 1:0\nMon 1:0',
  ];
  const translated = [];
  for (const calendar of calendars) translated.push(await toCron(calendar));
  const systemd = systemdStarts(calendars);
  calendars.forEach((calendar, i) => assert.deepEqual(cronStarts(translated[i]), systemd[i], `${calendar} => ${translated[i]}`));
});

test('LK-163 LK-164 schedules that cannot be read or expressed are refused with the reason', async () => {
  for (const [input, reason] of [
    ['60 25 32 13 9', /minute field "60"/], ['a b c d e', /not a number/], ['*/0 * * * *', /step "0"/], ['0-59/0 * * * *', /step "0"/], ['99 * * * *', /minute/], ['* * * * mno', /weekday/], ['0 0 * foo *', /month field "foo"/],
    ['5-1 * * * *', /backwards/], ['* * *', /has 3/], ['@reboot', /OnBootSec/], ['*/-1 * * * *', /step/], ['0-999999999 * * * *', /minute/],
  ]) await assert.rejects(toSystemd(input), reason, input);
  for (const [input, reason] of [
    ['Fri *-*-13 00:00', /both the weekday and the day/], ['2026-01-01 00:00:00', /year/], ['*-*~1 00:00', /end of the month/], ['*-*-* 00:00:00 UTC', /time zone/], ['daily Europe/Berlin', /time zone/],
    ['*-*-* 00:00:30', /second 0/], ['*-*-* 00:00:0/10', /second 0/], ['*:0/0', /step/], ['*-*-* */10:00', /0\/10/], ['*-*-* 25:00', /hour/], ['*-13-01', /month/], ['Sun..Mon 1:00', /Monday towards Sunday/], ['Mo 1:00', /not a weekday/],
    ['*-*-* 9', /not an OnCalendar value/], ['soon', /weekday/], ['', /Enter an OnCalendar/],
  ]) await assert.rejects(toCron(input), reason, input);
});

test('LK-884 the cron helper reads names and shortcuts and refuses what cron refuses', async () => {
  const read = (input) => run('cron-helper', { input });
  assert.equal((await read('0 0 * * SUN')).stats['Day of week'], 'SUN');
  assert.equal((await read('0 0 * jan-mar *')).stats.Month, 'jan-mar');
  assert.equal((await read('@daily')).text, '0 0 * * *');
  assert.equal((await read('0 0 * * 7/2')).text, '0 0 * * 7/2');
  assert.equal((await read('*/15 * * * *')).stats.Minute, 'Every 15 values');
  assert.match((await read('0 0 13 * 5')).note, /either/);
  assert.equal((await read('0 8 * * 1-5')).note, undefined);
  assert.equal(await toSystemd('0 0 * * 7/2'), 'Sun *-*-* 0:0');
  for (const input of ['@reboot', '* * * * 8', '0 0 * * SUN-XYZ', '0 0 0 * *']) await assert.rejects(read(input), input);
});

test('LK-526 the User-Agent Inspector names the browser', async () => {
  const webkit = 'AppleWebKit/605.1.15 (KHTML, like Gecko)', blink = 'AppleWebKit/537.36 (KHTML, like Gecko)';
  const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) ' + webkit, android = 'Mozilla/5.0 (Linux; Android 10; K) ' + blink, windows = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ' + blink;
  for (const [userAgent, browser] of [
    [`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${webkit} Version/17.4 Safari/605.1.15`, 'Safari/17.4'],
    [`${phone} Version/26.0 Mobile/15E148 Safari/604.1`, 'Safari/26.0'],
    [`${phone} CriOS/143.0.7499.108 Mobile/15E148 Safari/604.1`, 'Chrome/143.0.7499.108'],
    [`${phone} FxiOS/146.0 Mobile/15E148 Safari/605.1.15`, 'Firefox/146.0'],
    [`${phone} Version/18.0 EdgiOS/131.2903.92 Mobile/15E148 Safari/604.1`, 'Edg/131.2903.92'],
    [`${windows} Chrome/143.0.0.0 Safari/537.36`, 'Chrome/143.0.0.0'],
    [`${windows} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`, 'Edg/143.0.0.0'],
    [`${windows} Chrome/134.0.0.0 Safari/537.36 OPR/119.0.0.0`, 'OPR/119.0.0.0'],
    [`${android} Chrome/143.0.0.0 Mobile Safari/537.36 EdgA/143.0.0.0`, 'Edg/143.0.0.0'],
    [`${android} SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36`, 'SamsungBrowser/28.0'],
    ['Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.6723.102 Mobile Safari/537.36', 'Chrome/130.0.6723.102'],
    ['Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0', 'Firefox/146.0'],
    ['curl/8.5.0', 'Unknown'],
  ]) assert.equal((await run('user-agent', { input: userAgent })).stats.Browser, browser, userAgent);
});

test('LK-527 the address tools take only addresses that mean one thing', async () => {
  const uses = [
    (address) => run('subnet-calculator', { cidr: address + '/24' }), (address) => run('cidr-splitter', { cidr: address + '/24' }),
    (address) => run('ip-range-to-cidr', { start: address, end: '255.255.255.255' }),
    (address) => run('ip-range-to-cidr', { start: '0.0.0.0', end: address }),
  ];
  // Python's ipaddress refuses each of these too.
  for (const address of ['192.168.1', '10', '010.0.0.1', '0x0a.0.0.1', '192.168.1.256', '1.2.3.4.5', '::ffff:192.168.1', '1::2::3', 'example.com']) {
    for (const use of uses) await assert.rejects(use(address), /./, address);
    // The converter also takes one whole number, which "10" is.
    if (address !== '10') await assert.rejects(run('ip-converter', { input: address }), /./, address);
  }
  await assert.rejects(run('subnet-calculator', { cidr: '192.168.1/24' }), /four numbers/);
  await assert.rejects(run('subnet-calculator', { cidr: '010.0.0.1/8' }), /octal/);
  for (const cidr of ['10.0.0.0', '10.0.0.0/33', '::/129', '10.0.0.0/255.0.0.0']) await assert.rejects(run('subnet-calculator', { cidr }), /./, cidr);
});

test('LK-527 the IP converter reads back the whole numbers it shows', async () => {
  for (const input of ['3232235777', '0xC0A80101', '0XC0A80101', ' 0xc0a80101 ']) {
    const { stats } = await run('ip-converter', { input });
    assert.deepEqual([stats.Address, stats.Decimal, stats.Hexadecimal], ['192.168.1.1', '3232235777', 'c0a80101'], input);
  }
  assert.equal((await run('ip-converter', { input: '0' })).stats.Address, '0.0.0.0');
  assert.equal((await run('ip-converter', { input: '4294967295' })).stats.Address, '255.255.255.255');
  for (const input of ['4294967296', '0x100000000', '010', '00', '-1', '1.5', '1e3', 'c0a80101', '192.168.1', '010.0.0.1'])
    await assert.rejects(run('ip-converter', { input }), /IPv4|from 0 to 255|octal/, input);
});

test('LK-527 the address tools agree with Python about good addresses', { skip: !has('python3') }, async () => {
  const blocks = ['192.168.1.77/24', '10.1.2.3/8', '0.0.0.0/0', '255.255.255.255/32', '172.16.5.4/31', '2001:db8:1234::5/48', '::1/128', '::ffff:192.168.1.1/120', 'fe80::1%eth0/64', '2001:DB8::/32', ' 192.168.1.0/024 '];
  const python = spawnSync('python3', ['-c', 'import ipaddress,json,sys\nfor t in json.loads(sys.argv[1]):\n a,p=t.strip().split("/")\n n=ipaddress.ip_network(a.split("%")[0]+"/"+str(int(p)),strict=False)\n print(json.dumps([int(n[0]),int(n[-1]),n.num_addresses]))', JSON.stringify(blocks)], { encoding: 'utf8', timeout: 30000 });
  const expected = python.stdout.trim().split('\n').map((line) => line.replace(/\d+/g, '"$&"')).map((line) => JSON.parse(line).map(BigInt));
  for (const [i, cidr] of blocks.entries()) {
    const { stats } = await run('subnet-calculator', { cidr });
    const value = async (address) => BigInt((await run('ip-converter', { input: address })).stats.Decimal);
    assert.deepEqual([await value(stats.First), await value(stats.Last), BigInt(stats.Addresses)], expected[i], cidr);
  }
  assert.equal((await run('ip-converter', { input: ' 2001:DB8::0001 ' })).stats.Address, '2001:db8::1');
  assert.equal((await run('ip-range-to-cidr', { start: '192.168.1.0', end: '192.168.1.255' })).text, '192.168.1.0/24');
});

test('LK-528 the HAR Viewer reads the chosen file under any name', async () => {
  const har = JSON.stringify({ log: { entries: [1, 2, 3].map((n) => ({ time: n, request: { method: 'GET', url: `https://mine.test/${n}` }, response: { status: 200 } })) } });
  const file = (name, contents) => new File([contents], name);
  for (const name of ['capture.har', 'capture.txt', 'session.har.txt', 'capture']) assert.equal((await run('har-viewer', { files: [file(name, har)] })).stats.Requests, 3, name);
  await assert.rejects(run('har-viewer', { files: [file('notes.txt', 'hello')] }), /notes\.txt is not valid JSON/);
  await assert.rejects(run('har-viewer', { files: [file('empty.har', '')] }), /empty\.har/);
  await assert.rejects(run('har-viewer', { input: '{"log":{"entries":[null]}}' }), /not a request/);
});

test('LK-529 the JWKS Viewer writes an RSA key as PEM that OpenSSL reads', { skip: !has('openssl') }, async () => {
  const openssl = (args, input) => {
    const result = spawnSync('openssl', args, { input, encoding: 'utf8', timeout: 60000 });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout;
  };
  for (const bits of ['2048']) {
    const key = openssl(['genpkey', '-algorithm', 'RSA', '-pkeyopt', 'rsa_keygen_bits:' + bits]);
    const modulus = openssl(['rsa', '-noout', '-modulus'], key).trim().split('=')[1];
    const jwk = { kty: 'RSA', n: Buffer.from(modulus, 'hex').toString('base64url'), e: 'AQAB' };
    const result = await run('jwks-viewer', { input: JSON.stringify({ keys: [{ kty: 'EC', crv: 'P-256', x: 'a', y: 'b' }, jwk] }), mode: 'RSA JWK to PEM (first key)' });
    assert.equal(result.text.replaceAll('\r', ''), openssl(['rsa', '-pubout'], key));
    assert.equal(Buffer.from(await result.files[0].blob.arrayBuffer()).toString(), result.text);
  }
  const inspected = await run('jwks-viewer');
  assert.equal(inspected.table.rows[0][4], 'NzbLsXh8uDCcd-6MNwXF4W_7noWXFZAfHkxZsRGC9Xs'); // RFC 7638, section 3.1
  assert.equal(inspected.text, undefined);
  for (const input of ['{"keys":[null]}', '{"keys":[{"kty":"RSA","e":"AQAB"}]}', '{"keys":[{"kty":"oct","k":"AA"}]}'])
    await assert.rejects(run('jwks-viewer', { input, mode: 'RSA JWK to PEM (first key)' }), /JWKS|"n"|RSA key/, input);
});

// Lockfiles written after the formats of npm 6 and 10, Yarn 1, Yarn 4 and pnpm 8, 9 and 5.
const lockfiles = {
  yarnClassic: `# THIS IS AN AUTOGENERATED FILE. DO NOT EDIT THIS FILE DIRECTLY.
# yarn lockfile v1


"@babel/code-frame@^7.0.0", "@babel/code-frame@^7.12.13":
  version "7.12.13"
  resolved "https://registry.yarnpkg.com/@babel/code-frame/-/code-frame-7.12.13.tgz#dcfc837e31908254321f9c1a7bbb6f7ea4d8a1d8"
  integrity sha512-HV1Cm0Q3ZrpCR93tkWOYiuYIgLxZXZFVG2VgK+MBWjUqZTundupbfx2aXarXuw5Ko5aMcjtJgbSs4vUGBS5v6g==
  dependencies:
    "@babel/highlight" "^7.12.13"
    version "^1.0.0"

lodash@^4.17.21:
  version "4.17.21"
  resolved "https://registry.yarnpkg.com/lodash/-/lodash-4.17.21.tgz#679591c564c3bffaae8454cf0b3df370c3d6911c"

"string-width-cjs@npm:string-width@^4.2.0":
  version "4.2.3"
`,
  yarnBerry: `# This file is generated by running "yarn install" inside your project.
# Manual changes might be lost - proceed with caution!

__metadata:
  version: 8
  cacheKey: 10c0

"@babel/code-frame@npm:^7.0.0":
  version: 7.12.13
  resolution: "@babel/code-frame@npm:7.12.13"
  dependencies:
    "@babel/highlight": "npm:^7.12.13"
  checksum: 10c0/abc
  languageName: node
  linkType: hard

"app@workspace:.":
  version: 0.0.0-use.local
  resolution: "app@workspace:."
  languageName: unknown
  linkType: soft

"left-pad@npm:^1.3.0":
  version: 1.3.0
  resolution: "left-pad@npm:1.3.0"
  languageName: node
  linkType: hard

"typescript@npm:^5.3.3":
  version: 5.3.3
  resolution: "typescript@npm:5.3.3"

"typescript@patch:typescript@npm%3A^5.3.3#optional!builtin<compat/typescript>":
  version: 5.3.3
  resolution: "typescript@patch:typescript@npm%3A5.3.3#optional!builtin<compat/typescript>::version=5.3.3&hash=e012d7"
`,
  pnpm9: `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      lodash:
        specifier: ^4.17.21
        version: 4.17.21

packages:

  '@babel/code-frame@7.12.13':
    resolution: {integrity: sha512-abc}

  lodash@4.17.21:
    resolution: {integrity: sha512-def}

  react-dom@18.3.1:
    resolution: {integrity: sha512-ghi}
    peerDependencies:
      react: ^18.3.1

snapshots:

  '@babel/code-frame@7.12.13': {}

  lodash@4.17.21: {}

  react-dom@18.3.1(react@18.3.1):
    dependencies:
      react: 18.3.1
`,
  pnpm8: `lockfileVersion: '6.0'

dependencies:
  lodash:
    specifier: ^4.17.21
    version: 4.17.21

packages:

  /@babel/code-frame@7.12.13:
    resolution: {integrity: sha512-abc}
    dev: false

  /react-dom@18.3.1(react@18.3.1):
    resolution: {integrity: sha512-def}
    dev: false

  github.com/owner/tool/0123abc:
    resolution: {tarball: https://codeload.github.com/owner/tool/tar.gz/0123abc}
    name: tool
    version: 1.10
    dev: false
`,
  pnpm5: `lockfileVersion: 5.4

packages:

  /@babel/code-frame/7.12.13:
    resolution: {integrity: sha512-abc}

  /react-dom/18.3.1_react@18.3.1:
    resolution: {integrity: sha512-def}
`,
  npm1: JSON.stringify({ name: 'app', version: '1.0.0', lockfileVersion: 1, requires: true, dependencies: { a: { version: '1.0.0', requires: { b: '^2' }, dependencies: { b: { version: '2.0.0' } } }, b: { version: '1.0.0' } } }, null, 2),
  npm3: JSON.stringify({ name: 'app', lockfileVersion: 3, requires: true, packages: { '': { name: 'app', workspaces: ['packages/*'] }, 'node_modules/@acme/ui': { resolved: 'packages/ui', link: true }, 'node_modules/wide': { name: 'string-width', version: '4.2.3', license: 'MIT' }, 'packages/ui': { name: '@acme/ui', version: '1.0.0' }, 'packages/ui/node_modules/lodash': { version: '4.17.21', license: 'MIT' } } }, null, 2),
};
const lockRows = {
  yarnClassic: ['@babel/code-frame 7.12.13', 'lodash 4.17.21', 'string-width 4.2.3'],
  yarnBerry: ['@babel/code-frame 7.12.13', 'left-pad 1.3.0', 'typescript 5.3.3'],
  pnpm9: ['@babel/code-frame 7.12.13', 'lodash 4.17.21', 'react-dom 18.3.1'],
  pnpm8: ['@babel/code-frame 7.12.13', 'react-dom 18.3.1', 'tool 1.10'],
  pnpm5: ['@babel/code-frame 7.12.13', 'react-dom 18.3.1'],
  npm1: ['a 1.0.0', 'b 2.0.0', 'b 1.0.0'],
  npm3: ['@acme/ui 1.0.0', 'lodash 4.17.21', 'string-width 4.2.3'],
};

test('LK-530 the Lockfile Analyzer reads Yarn, pnpm and npm lockfiles', async () => {
  for (const [kind, source] of Object.entries(lockfiles)) {
    for (const input of [source, source.replaceAll('\n', '\r\n'), '\uFEFF' + source]) {
      const { table, stats } = await run('lockfile-analyzer', { input });
      assert.deepEqual(table.rows.map((row) => `${row[0]} ${row[1]}`).sort(), [...lockRows[kind]].sort(), kind);
      assert.equal(stats.Packages, lockRows[kind].length, kind);
    }
  }
  // An excerpt without the header of the file.
  assert.equal((await run('lockfile-analyzer', { input: 'lodash@^4:\n  version "4.17.21"\n' })).stats.Packages, 1);
  assert.equal((await run('lockfile-analyzer', { input: '"a@npm:^1":\n  version: 1.0.0\n' })).stats.Packages, 1);
  // pnpm 7 with use-inline-specifiers-lockfile-format.
  const inline = lockfiles.pnpm5.replace(/^lockfileVersion: .*$/m, "lockfileVersion: 5.4-inlineSpecifiers");
  assert.notEqual(inline, lockfiles.pnpm5);
  assert.deepEqual((await run('lockfile-analyzer', { input: inline })).table.rows.map((row) => `${row[0]} ${row[1]}`).sort(), [...lockRows.pnpm5].sort());
  for (const input of ['hello', '# yarn lockfile v1\n', 'name: x\n', '{"name":"x"}']) await assert.rejects(run('lockfile-analyzer', { input }), /lockfile|package-lock/, input);
});

// The "packages" that npm 10 writes for workspaces. It leaves out "name" where the folder has the package's name.
const workspaces = { '': { name: 'root', version: '1.0.0', workspaces: ['packages/*', 'apps/*'] }, 'apps/web': { version: '0.1.0' }, 'node_modules/@me/b': { resolved: 'packages/b', link: true }, 'node_modules/a': { resolved: 'packages/a', link: true }, 'node_modules/web': { resolved: 'apps/web', link: true }, 'packages/a': { version: '1.2.0' }, 'packages/b': { name: '@me/b', version: '2.0.0' } };

test('LK-530 the Lockfile Analyzer names npm workspaces after their packages', async () => {
  for (const lockfileVersion of [2, 3]) {
    const { table } = await run('lockfile-analyzer', { input: JSON.stringify({ name: 'root', lockfileVersion, packages: workspaces }) });
    assert.deepEqual(table.rows.map((row) => `${row[0]} ${row[1]}`), ['@me/b 2.0.0', 'a 1.2.0', 'web 0.1.0']);
  }
});

test('LK-530 reading a large pnpm lockfile takes time in step with its size', async () => {
  const make = (count) => ({ count, input: "lockfileVersion: '9.0'\n\npackages:\n\n" + Array.from({ length: count }, (_, i) => `  pkg-${i}@1.0.0:\n    resolution: {integrity: sha512-a}\n`).join('') });
  // From 8,000 packages on, comparing every key with every other takes more time than anything else.
  await assertEven(make, async ({ count, input }) => assert.equal((await run('lockfile-analyzer', { input })).stats.Packages, count), 8000, 'packages', { doublings: 0 });
});

test('LK-531 the Changelog Generator keeps words that look like a short hash', async () => {
  const lines = ['added (experimental) dark mode', 'faced (again) a crash', 'face (x)', 'decade (x) of fixes', '2024 (Q1) summary', '* added (x) more', 'beef up', '* 2024 roadmap'];
  const { text } = await run('changelog-generator', { input: lines.join('\n') });
  assert.equal(text, '## Unreleased\n\n### Other\n\n' + lines.map((line) => '- ' + line).join('\n') + '\n');
  // Seven letters are read as a hash, as before, but the parenthesis behind them stays.
  assert.equal((await run('changelog-generator', { input: 'defaced (again) a crash' })).text, '## Unreleased\n\n### Other\n\n- (again) a crash\n');
});

test('LK-531 the Changelog Generator reads short hashes and the drawing of a many-branch merge', async () => {
  const input = [
    "*-.   0d394a7 Merge branches 'x', 'y' and 'z'", '|\\ \\  ', '| | * 5edd (z) fix: one', '*---.   3651 (HEAD -> main) Merge four', '* d49c (tag: v1) feat: two',
    'beef (HEAD -> main) feat: three', 'face (origin/main) fix: four', '1234 (tag: v2) docs: five', '4812 feat: six', 'a1b2 (side) seven', 'c0de eight', '| *-.   1a2b3c4 feat: nine',
  ].join('\n');
  const { text, stats } = await run('changelog-generator', { input });
  const section = (name) => new RegExp(`### ${name}\\n\\n([^#]*)`).exec(text)?.[1].trim().split('\n').map((line) => line.slice(2));
  assert.deepEqual(section('Added'), ['two', 'three', 'six', 'nine']);
  assert.deepEqual(section('Fixed'), ['one', 'four']);
  assert.deepEqual(section('Changed'), ['five']);
  assert.deepEqual(section('Other'), ["Merge branches 'x', 'y' and 'z'", 'Merge four', 'seven', 'eight']);
  assert.equal(stats.Commits, 11);
});

test('LK-531 the Changelog Generator ignores branch names, tags and graph lines in git output', async () => {
  const input = [
    '9f3a1b2 (HEAD -> main, tag: v1) feat: one', 'ae42cf0 (HEAD -> main, origin/main, origin/HEAD) docs: two', '512824c (tag: v1.1.0) fix: three', '1a2b (tag: v2) feat: four', '1a2b feat: five',
    '* 02bc991 feat: six', '|\\', '| * 77aa10c fix: seven', '|/', '* | 8b8b8b8 (grafted) chore: eight', 'beef up the tests', 'dead code removed', '0c0c0c0 (api) rework the server (part 2)', 'feat: nine (tag: v3)', '1234567 revert: (main) ten',
  ].join('\n');
  const { text, stats } = await run('changelog-generator', { input });
  const section = (name) => new RegExp(`### ${name}\\n\\n([^#]*)`).exec(text)?.[1].trim().split('\n').map((line) => line.slice(2));
  assert.deepEqual(section('Added'), ['one', 'four', 'five', 'six', 'nine (tag: v3)']);
  assert.deepEqual(section('Fixed'), ['three', 'seven']);
  assert.deepEqual(section('Changed'), ['two', 'eight']);
  assert.deepEqual(section('Removed'), ['(main) ten']);
  assert.deepEqual(section('Other'), ['beef up the tests', 'dead code removed', 'rework the server (part 2)']);
  assert.equal(stats.Commits, 13);
});

test('LK-531 the Changelog Generator tells a short hash from a word by the whole text', async () => {
  const other = async (...lines) => (await run('changelog-generator', { input: lines.join('\n') })).text.split('### Other\n\n')[1].trim().split('\n').map((line) => line.slice(2));
  // Every line starts with a hash, so the hashes of digits or letters only go, with the drawing in front of them.
  assert.deepEqual(await other('*   5470 Merge side', '* 1a2b (HEAD -> main) feat: x'), ['Merge side']);
  assert.deepEqual(await other('*   face Merge side', '|\\', '| * 0053 wip', '|/'), ['Merge side', 'wip']);
  assert.deepEqual(await other('face Merge side', 'c0de wip', 'beef more'), ['Merge side', 'wip', 'more']);
  // git makes a hash longer than the others only where the short one would be ambiguous.
  assert.deepEqual(await other('1a2b3 one', 'face two', '4812 three'), ['one', 'two', 'three']);
  // Messages without hashes, and one that was added by hand to the lines of a log.
  assert.deepEqual(await other('e2ee support for chats'), ['e2ee support for chats']);
  assert.deepEqual(await other('* e2ee support'), ['* e2ee support']);
  assert.deepEqual(await other('e2ee support', 'e2ee fixes'), ['e2ee support', 'e2ee fixes']);
  assert.deepEqual(await other('e2ee support', 'two words'), ['e2ee support', 'two words']);
  assert.deepEqual(await other('9f3a1b2 e2ee support', '77aa10c fine', 'added dark mode'), ['e2ee support', 'fine', 'added dark mode']);
  assert.deepEqual(await other('9f3a1b2 one', 'e2ee support'), ['one', 'e2ee support']);
});

test('LK-531 the Changelog Generator reads what git itself prints', { skip: !has('git') }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'lk531-'));
  // Fixed dates and no settings of this computer, so that git makes the same hashes in every run.
  let time = 1700000000;
  const env = () => ({ ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', GIT_DEFAULT_HASH: 'sha1', GIT_AUTHOR_DATE: `${time} +0000`, GIT_COMMITTER_DATE: `${time++} +0000` });
  try {
    const git = (...args) => {
      const result = spawnSync('git', ['-C', folder, '-c', 'user.name=a', '-c', 'user.email=a@example.com', ...args], { encoding: 'utf8', timeout: 30000, env: env() });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout;
    };
    git('init', '-q', '-b', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'feat: base');
    git('tag', 'v1');
    git('switch', '-q', '-c', 'side/x');
    git('commit', '-q', '--allow-empty', '-m', 'fix: side');
    git('switch', '-q', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'feat: main');
    git('merge', '-q', '--no-ff', '-m', 'Merge side', 'side/x');
    const { text, stats } = await run('changelog-generator', { input: git('log', '--oneline', '--graph', '--decorate') });
    assert.equal(stats.Commits, 4);
    assert.ok(text.includes('### Added\n\n- main\n- base\n'), text);
    assert.ok(text.includes('### Fixed\n\n- side\n') && text.includes('### Other\n\n- Merge side\n'), text);
    // A merge of three branches, and hashes of 4 characters.
    for (const name of ['x', 'y', 'z']) {
      git('switch', '-q', '-c', name, 'main');
      writeFileSync(join(folder, name), name);
      git('add', name);
      git('commit', '-q', '-m', 'fix: on ' + name);
    }
    git('switch', '-q', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'docs: on main');
    git('merge', '-q', '--no-ff', '-m', 'Merge three', 'x', 'y', 'z');
    const drawn = git('log', '--oneline', '--graph', '--decorate', '--abbrev=4');
    assert.match(drawn, /\*-/);
    // These dates give a hash of digits only to a commit that no branch names, which is the hardest one to tell.
    assert.match(drawn, /\b\d{4} Merge side$/m);
    const many = await run('changelog-generator', { input: drawn });
    assert.equal(many.stats.Commits, 9);
    assert.ok(many.text.includes('### Fixed\n\n- on z\n- on y\n- on x\n- side\n'), many.text);
    assert.ok(many.text.includes('### Changed\n\n- on main\n') && many.text.includes('- Merge three\n') && !/[*|]/.test(many.text), many.text);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('LK-532 LK-533 GraphQL formatting keeps every comment and minifying keeps the document', async () => {
  const documents = [
    '# owner: billing team\nquery Q {\n  # needed for invoice\n  user { id } # end\n}\n',
    '# note\n"""desc"""\ntype A implements B & C {\n  b(c: String = "x y"): Int # t\n}\n',
    'query Q($a: Int = -1, $b: [String!] = ["", "x", """\n  block\n"""]) { f(a: $a, b: $b, c: 1.5e3, d: {e: E, f: null}) ...F ... on T @x { y } }\nfragment F on T { z }\n',
    'mutation { a: b(n: 1) c }\nsubscription S { d }\nschema @k { query: Q }\ndirective @d(a: Int) repeatable on FIELD | OBJECT\nenum E { A B }\nunion U = | A | B\n',
  ];
  const meaning = (source) => print(parse(source));
  for (const input of documents) {
    const formatted = await text('graphql-formatter', { input });
    assert.equal(meaning(formatted), meaning(input), input);
    assert.deepEqual(formatted.match(/#.*/g), input.match(/#.*/g), input);
    assert.equal(await text('graphql-formatter', { input: formatted }), formatted);
    const minified = await text('graphql-formatter', { input, mode: 'Minify' });
    assert.equal(meaning(minified), meaning(input), minified);
    assert.ok(minified.length < input.length && !minified.includes('#'), minified);
  }
  assert.equal(await text('graphql-formatter'), 'query GetUser($id: ID!) {\n  user(id: $id) {\n    id\n    name\n    email\n    friends {\n      name\n    }\n  }\n}\n');
  assert.equal(await text('graphql-formatter', { mode: 'Minify' }), 'query GetUser($id:ID!){user(id:$id){id name email friends{name}}}');
  for (const mode of ['Format', 'Minify']) await assert.rejects(run('graphql-formatter', { input: 'query {', mode }), /GraphQL parse error/);
});

test('LK-534 the HMAC Signer writes the same digest as Python in all three encodings', { skip: !has('python3') }, async () => {
  const cases = [['SHA-256', 'sha256', 'k', 'LocalKit HMAC test'], ['SHA-512', 'sha512', 'längerer Schlüssel '.repeat(12), 'πρόβα\n']];
  for (const [algorithm, name, secret, message] of cases) {
    const python = spawnSync('python3', ['-c', 'import base64,hmac,sys\nd=hmac.new(sys.argv[1].encode(),sys.argv[2].encode(),sys.argv[3]).digest()\nprint(d.hex());print(base64.b64encode(d).decode());print(base64.urlsafe_b64encode(d).decode().rstrip("="))', secret, message, name], { encoding: 'utf8', timeout: 30000 });
    const expected = python.stdout.trim().split('\n');
    for (const [i, format] of ['Hex', 'Base64', 'Base64URL'].entries()) assert.equal(await text('hmac-signer', { input: message, secret, algorithm, format }), expected[i], `${algorithm} ${format}`);
  }
});

test('LK-535 the Punycode Converter converts only domain names', async () => {
  const to = (input) => run('punycode-converter', { input });
  const from = (input) => run('punycode-converter', { input, mode: 'Punycode to Unicode' });
  for (const [input, output] of [
    ['münchen.de', 'xn--mnchen-3ya.de'], ['münchen。de', 'xn--mnchen-3ya.de'], ['münchen．de｡', 'xn--mnchen-3ya.de.'], ['https://münchen.de/x', 'xn--mnchen-3ya.de'], ['https://user:pw@München.DE:8443/a?b=@c#d', 'xn--mnchen-3ya.de'],
    ['https://m%C3%BCnchen.de', 'xn--mnchen-3ya.de'], ['münchen.de bücher.example', 'xn--mnchen-3ya.de\nxn--bcher-kva.example'], ['例え.テスト', 'xn--r8jz45g.xn--zckzah'], ['straße.de', 'xn--strae-oqa.de'],
  ]) assert.equal((await to(input)).text, output, input);
  assert.match((await to('https://münchen.de/x')).note, /Only the domain name/);
  assert.equal((await to('münchen.de')).note, undefined);
  assert.equal((await from('http://xn--mnchen-3ya.de/x xn--r8jz45g｡xn--zckzah')).text, 'münchen.de\n例え.テスト');
  await assert.rejects(to('user@münchen.de'), /email address/);
  for (const input of ['münchen.de/x', 'münchen.de:80', 'a?b', 'a#b', 'a\\b', 'a%41.de', 'http://[::1]/', 'file:///x', 'mailto:a@b.de']) {
    await assert.rejects(to(input), input);
    await assert.rejects(from(input), input);
  }
});

test('LK-536 the Regex Explainer reads each group prefix as one token', async () => {
  const explain = async (input) => {
    const { stats, table } = await run('regex-explainer', { input });
    return { stats: [stats.Groups, stats.Alternations, stats.Quantifiers], rows: table.rows.map((row) => row.join(' = ')) };
  };
  const { stats, rows } = await explain('(?:ab)+(?<year>\\d{4})(?<=x)(?=a)(?!b)(?<!c)(d)\\k<year>');
  assert.deepEqual(stats, [2, 0, 2]);
  assert.deepEqual(rows.filter((row) => row.startsWith('(') || row.startsWith('\\k')), [
    '(?: = Non-capturing group', '(?<year> = Named group year, capturing group 1', '(?<= = Positive lookbehind', '(?= = Positive lookahead', '(?! = Negative lookahead', '(?<! = Negative lookbehind',
    '( = Capturing group 2', '\\k<year> = Backreference to the group named year',
  ]);
  assert.equal(rows.length, 25);
  assert.deepEqual((await explain('a*?b??c{2,}?[^]\\p{L}\\u0041\\x41\\12(?i:x)')).stats, [0, 0, 3]);
  assert.equal((await explain('a*?b??c{2,}?[^]\\p{L}\\u0041\\x41\\12(?i:x)')).rows.length, 14);
  assert.match((await run('regex-explainer', { input: '(?i)a' })).note, /JavaScript does not accept/);
  assert.doesNotMatch((await run('regex-explainer')).note, /does not accept/);
});

test('LK-885 Base58 writes "1" only for the zero bytes at the start', { skip: !has('python3') }, async () => {
  const samples = ['a\0b', 'a\0\0b', '\0ab', '\0\0', 'LocalKit', 'x\0', ' ünï ', ''];
  // Long numbers are worked out in halves, so lengths of every kind count.
  for (let length = 1; length < 60; length++) samples.push('\0'.repeat(length % 3) + Array.from({ length: length < 40 ? length : length * 37 }, (_, i) => String.fromCharCode(33 + i * i * 7 % 93)).join(''));
  const script = 'import json,sys\nA="123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"\nfor t in json.loads(sys.argv[1]):\n b=t.encode();n=int.from_bytes(b,"big");o=""\n while n: n,r=divmod(n,58);o=A[r]+o\n print("1"*(len(b)-len(b.lstrip(b"\\0")))+o)';
  const expected = spawnSync('python3', ['-c', script.replace('json.loads(sys.argv[1])', 'json.loads(sys.stdin.read())')], { input: JSON.stringify(samples), encoding: 'utf8', timeout: 30000 }).stdout.split('\n');
  for (const [i, input] of samples.entries()) {
    assert.equal(await text('base58-codec', { input }), expected[i], JSON.stringify(input));
    if (input.trim()) assert.equal(await text('base58-codec', { mode: 'Decode', input: expected[i] }), input);
  }
  await assert.rejects(text('base58-codec', { mode: 'Decode', input: 'abc0' }), /"0" is not in the Base58 alphabet\./);
  await assertEven((length) => 'Local kit '.repeat(length / 10), (input) => run('base58-codec', { input }), 4000, 'encode', { doublings: 3 });
  await assertEven((length) => '4K'.repeat(length / 2), (input) => run('base58-codec', { mode: 'Decode', input }), 4000, 'decode', { doublings: 3 });
});

test('LK-886 ASCII85 decodes what Python writes, including "z", and refuses other characters', { skip: !has('python3') }, async () => {
  const samples = ['\0\0\0\0abc', 'ab\0\0\0\0\0\0\0\0', '\0\0\0', '\0\0\0\0\0\0\0\0', 'Hello, World!', 'ünï€😀', 'a', ''];
  const python = spawnSync('python3', ['-c', 'import base64,json,sys\nfor t in json.loads(sys.stdin.read()): print(json.dumps([base64.a85encode(t.encode(),adobe=True).decode(),base64.a85encode(t.encode(),adobe=True,wrapcol=6).decode(),base64.a85encode(t.encode()).decode()]))'], { input: JSON.stringify(samples), encoding: 'utf8', timeout: 30000 });
  const expected = python.stdout.trim().split('\n').map((line) => JSON.parse(line));
  for (const [i, input] of samples.entries()) {
    for (const coded of expected[i]) assert.equal(await text('base85-codec', { mode: 'Decode', input: coded }), input, coded);
    assert.equal(await text('base85-codec', { mode: 'Decode', input: await text('base85-codec', { input }) }), input);
  }
  for (const [input, reason] of [['<~87c}~>', /"}" is not/], ['<~87c|~~>', /is not/], ['<~87cé~>', /"é" is not/], ['<~87cv~>', /is not/], ['<~87zcUR~>', /inside one/], ['<~s8W-"~>', /32 bits/], ['<~8~>', /mid-group/]])
    await assert.rejects(run('base85-codec', { mode: 'Decode', input }), reason, input);
});

test('LK-887 CSS specificity ignores comments and namespaces and counts the newer selectors', async () => {
  const input = ['a /* #x */', 'a /* , #y\n .z */', ':nth-child(1 of #x)', ':nth-last-child(2n+1 of .a, #b.c)', ':nth-child(2n+1)', '::slotted(.a)', ':host(.x)', ':host', ':host-context(#y)', 'svg|a', '*|a', '|a', 'svg|*', '[data-x="/*"] b', 'a[title="*/"] #id', '.a\\/* .b', 'col||td'].join('\n');
  const { table } = await run('css-specificity', { input });
  assert.deepEqual(table.rows.map((row) => [row[0], row[4]]), [
    ['a', '0-0-1'], ['a', '0-0-1'], [':nth-child(1 of #x)', '1-1-0'], [':nth-last-child(2n+1 of .a, #b.c)', '1-2-0'], [':nth-child(2n+1)', '0-1-0'], ['::slotted(.a)', '0-1-1'], [':host(.x)', '0-2-0'], [':host', '0-1-0'], [':host-context(#y)', '1-1-0'],
    ['svg|a', '0-0-1'], ['*|a', '0-0-1'], ['|a', '0-0-1'], ['svg|*', '0-0-0'], ['[data-x="/*"] b', '0-1-1'], ['a[title="*/"] #id', '1-1-1'], ['.a\\/* .b', '0-2-0'], ['col||td', '0-0-2'],
  ]);
});

test('LK-888 the Tailwind sorter reports only classes that set the same property', async () => {
  const conflicts = async (input) => (await run('tailwind-sorter', { input })).stats.Conflicts;
  for (const input of ['gap-x-2 gap-y-4', 'gap-2 gap-x-4', 'rounded-t-lg rounded-b-none', 'rounded-lg rounded-tl-none', 'rounded-s-md rounded-se-full', 'justify-center justify-self-end', 'justify-between justify-items-center', 'gap-2 [&:hover]:gap-4', 'bg-[url(a:b)] p-2'])
    assert.equal(await conflicts(input), 0, input);
  for (const input of ['gap-2 gap-4', 'gap-x-2 gap-x-4', 'rounded rounded-lg', 'rounded-sm rounded-xl', 'rounded-t-lg rounded-t-none', 'justify-center justify-between', 'justify-self-start justify-self-end', 'md:p-2 md:p-4', '[&:hover]:p-2 [&:hover]:p-4'])
    assert.equal(await conflicts(input), 1, input);
});

test('LK-888 the Tailwind sorter places a value with a colon and brackets by its utility', async () => {
  const sorted = await run('tailwind-sorter', { input: 'opacity-50 bg-[length:var(--x)] p-[length:var(--y)] md:border-[length:var(--z)] flex' });
  assert.equal(sorted.text, 'flex bg-[length:var(--x)] p-[length:var(--y)] opacity-50 md:border-[length:var(--z)]');
  assert.equal((await run('tailwind-sorter', { input: 'p-[length:var(--x)] p-4 supports-[selector(a:b)]:flex' })).stats.Conflicts, 1);
});

test('patch tools apply what diff -u and git diff write', { skip: !has('diff') || !has('git') }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'lk-patch-'));
  let seed = 11;
  const random = (limit) => (seed = (seed * 48271) % 2147483647) % limit;
  // Lines that look like parts of a diff, so that nothing is read by its look alone.
  const words = ['a', 'b', 'c', '', ' ', '-- x', '- y', '++ z', '@@ -1 +1 @@', 'diff --git', '\\ x', '-- '];
  const make = () => {
    const lines = Array.from({ length: random(14) }, () => words[random(words.length)]);
    return lines.length ? lines.join('\n') + (random(3) ? '\n' : '') : '';
  };
  const change = (source) => {
    const lines = source.split('\n');
    for (let n = 1 + random(4); n; n--) lines.splice(random(lines.length + 1), random(3), ...Array.from({ length: random(3) }, () => words[random(words.length)]));
    return lines.join('\n');
  };
  try {
    let compared = 0;
    for (let n = 0; n < 120; n++) {
      const before = make(), after = n % 9 === 0 ? '' : change(before);
      if (before === after) continue;
      writeFileSync(join(folder, 'a'), before);
      writeFileSync(join(folder, 'b'), after);
      for (const [program, args] of [['diff', ['-u', 'a', 'b']], ['diff', ['-U0', 'a', 'b']], ['git', ['diff', '--no-index', '--no-color', 'a', 'b']]]) {
        const patch = spawnSync(program, args, { cwd: folder, encoding: 'utf8', timeout: 30000 }).stdout;
        const result = await run('patch-applier', { input: before, patch });
        assert.equal(result.text, after, `${program} ${args[0]} ${JSON.stringify({ before, after, patch })}`);
        compared++;
      }
    }
    assert.ok(compared > 300);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('patch tools name the output file, count changes and refuse several files', async () => {
  const patch = '--- old.txt\t2026-01-01 10:00:00\n+++ new.txt\t2026-01-01 10:00:01\n@@ -1,2 +1,2 @@\n--- note\n+-- changed\n two\n-- \n2.55.0\n';
  const result = await run('patch-viewer', { input: '-- note\ntwo\n', patch });
  assert.deepEqual([result.text, result.files[0].name, result.stats.Added, result.stats.Removed], ['-- changed\ntwo\n', 'new.txt', 1, 1]);
  assert.deepEqual(result.table.rows, [['+', '-- changed'], ['-', '-- note']]);
  // Counts in the header that are too small, as after editing a patch by hand.
  assert.equal((await run('patch-applier', { input: 'x\ny\n', patch: '@@ -1 +1 @@\n x\n-y\n+z\n' })).text, 'x\nz\n');
  // Counts that are too large leave the final line break of the patch alone.
  assert.equal((await run('patch-applier', { input: 'x\ny\nz\n', patch: '@@ -1,3 +1,3 @@\n x\n-y\n+w\n' })).text, 'x\nw\nz\n');
  const two = '--- a\n+++ a\n@@ -1 +1 @@\n-x\n+y\n--- b\n+++ b\n@@ -1 +1 @@\n-x\n+y\n';
  await assert.rejects(run('patch-applier', { input: 'x\n', patch: two }), /more than one file/);
  await assert.rejects(run('patch-applier', { input: 'x\n', patch: '@@ -9 +9 @@\n-q\n+y\n' }), /has 1 line\b/);
  await assert.rejects(run('patch-applier', { input: 'x\n', patch: '@@ -1 +1 @@\n-z\n+y\n' }), /mismatch at line 1/);
});

test('patch tools read the file name that git quotes and writes in octal codes', { skip: !has('git') }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'patch-names-'));
  try {
    for (const name of ['für.txt', 'ünï cöde.txt', '日本.txt', 'say "hi".txt', 'back\\slash.txt']) {
      for (const [side, content] of [['a', 'a\n'], ['b', 'B\n']]) {
        mkdirSync(join(folder, side), { recursive: true });
        writeFileSync(join(folder, side, name), content);
      }
      const patch = spawnSync('git', ['-c', 'core.quotePath=true', 'diff', '--no-index', '--no-color', '--', 'a/' + name, 'b/' + name], { cwd: folder, encoding: 'utf8', timeout: 30000 }).stdout;
      assert.match(patch, /^\+\+\+ "/m, name);
      const result = await run('patch-applier', { input: 'a\n', patch });
      assert.deepEqual([result.files[0].name, result.text], [name, 'B\n'], patch);
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});

test('patch tools name the file that a patch deletes, never "null"', async () => {
  const name = async (patch) => (await run('patch-applier', { input: 'bye\n', patch })).files[0].name;
  const hunk = '@@ -1 +0,0 @@\n-bye\n';
  assert.equal(await name('diff --git a/dir/x.txt b/dir/x.txt\ndeleted file mode 100644\n--- a/dir/x.txt\n+++ /dev/null\n' + hunk), 'x.txt');
  assert.equal(await name('--- "a/y z.txt"\t2026-01-01\r\n+++ /dev/null\t1970-01-01\r\n' + hunk), 'y z.txt');
  assert.equal(await name('--- /dev/null\n+++ /dev/null\n' + hunk), 'patched.txt');
  assert.equal(await name('+++ /dev/null\n' + hunk), 'patched.txt');
  assert.equal(await name(hunk), 'patched.txt');
});
