// Mail addresses, links, numbers, IP addresses and dates in texts, through the tools and Text Studio.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const check = (tool, name, run) => ({ tool, name, async run({ open }) { const session = await open({ plainHttp: true }); await run(async (values, other = tool) => (await session.runTool(other, values)).text.trim(), session); assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []); } });

export const checks = [
  check('text-redactor', 'hides mail addresses with a file ending, a footnote or a written sign beside them', async (run) => {
    const input = 'Open bob@example.com.csv, contact ann@example.org.2 and logo@2x.png\n关注@bob.smith@example.com\n{"from":"Bob \\u003cbob@x.com\\u003e","cc":"j\\u00fcrgen@x.com"}';
    assert.equal(await run({ input }), 'Open [email].csv, contact [email].2 and logo@2x.png\n关注@[email]\n{"from":"Bob \\u003c[email]\\u003e","cc":"[email]"}');
    assert.equal(await run({ input: '关注@bob.smith@example.com, bob@example.com.csv', redact: true }, 'pii-scanner'), '关注@[EMAIL], [EMAIL].csv');
  }),
  check('extract-emails', 'lists addresses without what stands beside them', async (run) => {
    assert.equal(await run({ input: 'bob@example.com.csv ann@example.org.2 react@18.2.0\n关注@bob.smith@example.com\n\\u003ccarol@x.com\\u003e %3Cdave@x.com%3E' }), 'bob@example.com\nann@example.org\nbob.smith@example.com\ncarol@x.com\ndave@x.com');
  }),
  check('extract-urls', 'keeps links in JSON whole, and stars that are no emphasis', async (run) => {
    assert.equal(await run({ input: '{"next":"https://api.example.com/items?page=2\\u0026limit=50","up":"https:\\/\\/a.com\\/x"}\nhttps://*.example.com/* **https://b.com/x**' }), 'https://api.example.com/items?page=2&limit=50\nhttps://a.com/x\nhttps://*.example.com/*\nhttps://b.com/x');
  }),
  check('markdown-link-extractor', 'lists links with very long addresses and pictures', async (run) => {
    const long = 'https://mermaid.live/edit#pako:' + 'eNpVjk'.repeat(900);
    assert.equal(await run({ input: `[diagram](${long}) and [b](c)\n[![logo](data:image/png;base64,${'QUJD'.repeat(1600)})](https://x.com)` }), `diagram\t${long}\nb\tc\nlogo\thttps://x.com`);
  }),
  check('extract-numbers', 'reads thousands of any length and cuts rows only at their signs', async (run) => {
    assert.equal(await run({ input: 'Population 8.234.567.890\ncodes 001,002,003\n1,234.567.8' }), '8.234.567.890\n001\n002\n003\n1,234\n567\n8');
  }),
  check('extract-ips', 'finds the addresses in the output of tcpdump', async (run, session) => {
    assert.deepEqual((await session.runTool('extract-ips', { input: '10:30:00.123 IP 10.0.0.1.51234 > 10.0.0.2.443: Flags [S]\nbuild 1.2.3.4.5' })).table, [['10.0.0.1', '1'], ['10.0.0.2', '1']]);
  }),
  check('text-cleaner', 'the calendar button takes 24:00 as midnight of the next day', async (run, { page }) => {
    for (const [input, start] of [['Ends 2026-01-05 24:00', 'DTSTART:20260106T000000'], ['2016-12-31T23:59:60Z', 'DTSTART:20170101T000000Z']]) {
      await run({ input });
      const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="ics-export"]').click()]);
      assert.ok((await readFile(await file.path(), 'utf8')).split('\r\n').includes(start), input);
      assert.doesNotMatch(await page.locator('#notice').textContent(), /Left out/);
    }
  }),
  check('text-suite', 'Text Studio lists the same addresses, links and numbers', async (run, session) => {
    const page = await session.openTool('text-suite');
    await page.locator('textarea[data-editor]').first().fill('bob@example.com.csv {"u":"https://a.com/?p=2\\u0026n=5"} total 8.234.567.890');
    for (const [kind, wanted] of [['emails', 'bob@example.com'], ['urls', 'https://a.com/?p=2&n=5'], ['numbers', '8.234.567.890']]) {
      await page.locator(`[data-extract="${kind}"]`).evaluate((button) => button.click());
      assert.ok((await page.locator('[data-extract-out]').textContent()).split('\n').includes(wanted), kind);
    }
  }),
];
