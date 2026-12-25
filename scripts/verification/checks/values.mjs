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
  check('text-redactor', 'hides Windows accounts such as ub1234 whole', async (run) => {
    const input = 'LOGIN ok CORP\\ub1234@corp.com\n{"user":"CORP\\\\uc01234@corp.com"}\nCORP\\x5b@corp.com', wanted = (mark) => `LOGIN ok CORP\\${mark}\n{"user":"CORP\\\\${mark}"}\nCORP\\${mark}`;
    assert.equal(await run({ input }), wanted('[email]'));
    assert.equal(await run({ input, redact: true }, 'pii-scanner'), wanted('[EMAIL]'));
    assert.equal(await run({ input }, 'extract-emails'), 'ub1234@corp.com\nuc01234@corp.com\nx5b@corp.com');
  }),
  check('extract-emails', 'cuts %XX, the rest of a file name and line breaks in code from addresses', async (run) => {
    assert.equal(await run({ input: 'uri=%40bob@mastodon.social q=%27ann@x.com%27 %C3%BCnal@x.com %E2%80%9Ceve@x.com' }), 'bob@mastodon.social\nann@x.com\n%C3%BCnal@x.com\neve@x.com');
    assert.equal(await run({ input: 'bob@example.com_2024-01-05.csv ann@example.com-backup.csv' }), 'bob@example.com\nann@example.com');
    assert.equal(await run({ input: 'cout << "NAME\\nrob@x.com";\nConsole.WriteLine($"NAME\\nbob@x.com");\nprintf("a"\n  "NAME\\nann@x.com");' }), 'rob@x.com\nbob@x.com\nann@x.com');
  }),
  check('extract-urls', 'leaves the stars of bold text behind Chinese, an emoji or a line above', async (run) => {
    assert.equal(await run({ input: '请看**https://a.com/x**。\n\n**Read this:\nhttps://b.com/x**\n\n参见*https://c.com/x*\n\n👉**https://d.com/x** https://e.com/*' }), 'https://a.com/x\nhttps://b.com/x\nhttps://c.com/x\nhttps://d.com/x\nhttps://e.com/*');
  }),
  check('extract-ips', 'finds small ports of netstat and arrows, and no versions in tags', async (run, session) => {
    const list = async (input) => (await session.runTool('extract-ips', { input })).table?.map(([address]) => address) ?? [];
    assert.deepEqual(await list('udp4  0  0  10.0.0.5.123  *.*\nIP 10.0.0.1.80->10.0.0.2.90\n<version>1.2.3.4.5</version>\n> 1.2.3.4.6 is out\nFileVersion 1.2.3.7.5000'), ['10.0.0.5', '10.0.0.1', '10.0.0.2']);
  }),
  check('text-cleaner', 'the calendar button takes 24:00 as midnight of the next day', async (run, { page }) => {
    for (const [input, start] of [['Ends 2026-01-05 24:00', 'DTSTART:20260106T000000'], ['2016-12-31T23:59:60Z', 'DTSTART:20170101T000000Z']]) {
      await run({ input });
      const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="ics-export"]').click()]);
      assert.ok((await readFile(await file.path(), 'utf8')).split('\r\n').includes(start), input);
      assert.doesNotMatch(await page.locator('#notice').textContent(), /Left out/);
    }
  }),
  check('extract-emails', 'keeps the first letter of Windows accounts, and takes line breaks in code as such', async (run) => {
    assert.equal(await run({ input: 'user "CORP\\nina@corp.com" logged in\nprint(\'NAME\\nbob@x.com\')\n"see D:\\tim@x.com"' }), 'nina@corp.com\nbob@x.com\ntim@x.com');
    assert.equal(await run({ input: 'ada54@example.org-ada9@example.org Error in DB::add at line 5; Ace::Bad', redact: true }, 'pii-scanner'), '[EMAIL]-[EMAIL] Error in DB::add at line 5; Ace::Bad');
  }),
  check('markdown-link-extractor', 'lists the links that Markdown Preview shows, and none from code', async (run, session) => {
    const input = 'See [docs][d], <https://a.example/x> and `[not](a link)`.\n\n```\n[code](no)\n```\n\n- [a](https://b.example/b "say \\"hi\\"") [c](https://b.example/d "un)paired") [e](https://b.example/f\\_g) https://e.example/?a=1&b=2.\n\n<p><a href="https://h.example/?a=1&amp;b=2"><img src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Build"></a></p>\n\n| a |\n|---|\n| [t](https://t.example/) |\n\n    [n](o)\n\n[d]: https://d.example/\n';
    const rows = (await run({ input })).split('\n').map((row) => row.split('\t'));
    assert.deepEqual(rows, [['docs', 'https://d.example/'], ['https://a.example/x', 'https://a.example/x'], ['a', 'https://b.example/b'], ['c', 'https://b.example/d'], ['e', 'https://b.example/f_g'], ['https://e.example/?a=1&b=2', 'https://e.example/?a=1&b=2'], ['Build', 'https://h.example/?a=1&b=2'], ['t', 'https://t.example/']]);
    await session.runTool('markdown-preview', { input });
    const shown = await session.page.locator('.shown-document a[href]').evaluateAll((links) => links.map((link) => link.href));
    assert.deepEqual(rows.map(([, url]) => url), shown);
  }),
  check('extract-ips', 'leaves names in program code', async (run, session) => {
    assert.deepEqual((await session.runTool('extract-ips', { input: 'Error in DB::add at line 5, B::C and Ace::Bad from [abcd::beef]:80 and fe80::1' })).table, [['abcd::beef', '1'], ['fe80::1', '1']]);
  }),
  check('extract-dates', 'finds the short forms of Germany and Japan and month names of other languages', async (run) => {
    assert.equal(await run({ input: '2026-12-24, 24.12.2026, 12/24/2026, December 24, 2026, 2026/12/24\nAm 5. Januar 2024, 1er mars 2025, 3 de marzo de 2025, 11 listopada 2024' }), ['2026-12-24', '24.12.2026', '12/24/2026', 'December 24, 2026', '2026/12/24', '5. Januar 2024', '1er mars 2025', '3 de marzo de 2025', '11 listopada 2024'].join('\n'));
  }),
  check('text-cleaner', 'the calendar button reads dates with month names of other languages', async (run, { page }) => {
    await run({ input: 'Treffen am 5. Juni 2026 um 14:30 Uhr und am 24.12.2026, bis 2026-12-31' });
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="ics-export"]').click()]);
    assert.deepEqual((await readFile(await file.path(), 'utf8')).split('\r\n').filter((line) => line.startsWith('DTSTART')), ['DTSTART:20260605T143000', 'DTSTART:20261224T090000', 'DTSTART:20261231T090000']);
  }),
  check('text-suite', 'Text Studio lists the same addresses, links and numbers', async (run, session) => {
    const page = await session.openTool('text-suite');
    await page.locator('textarea[data-editor]').first().fill('bob@example.com.csv {"u":"https://a.com/?p=2\\u0026n=5"} total 8.234.567.890');
    for (const [kind, wanted] of [['emails', 'bob@example.com'], ['urls', 'https://a.com/?p=2&n=5'], ['numbers', '8.234.567.890']]) {
      await page.locator(`[data-extract="${kind}"]`).evaluate((button) => button.click());
      assert.ok((await page.locator('[data-extract-out]').textContent()).split('\n').includes(wanted), kind);
    }
  }),
  check('text-redactor', 'hides Windows accounts whole in brackets and behind the names of log fields', async (run) => {
    const input = 'locked ("CORP\\nina@corp.com")\nsrc_user="CORP\\tim@corp.com"\nTargetUserName="CORP\\rob@corp.com"\nprintf ("NAME\\nbob@x.com");\n\\u003cann@x.com\\u003e';
    assert.equal(await run({ input }), 'locked ("CORP\\[email]")\nsrc_user="CORP\\[email]"\nTargetUserName="CORP\\[email]"\nprintf ("NAME\\n[email]");\n\\u003c[email]\\u003e');
    assert.equal(await run({ input }, 'extract-emails'), 'nina@corp.com\ntim@corp.com\nrob@corp.com\nbob@x.com\nann@x.com');
  }),
  check('markdown-link-extractor', 'shows the texts and addresses of links as Markdown Preview does', async (run, session) => {
    const body = '[`co`](https://a.example/g) [n\\_m](https://a.example/o) [**B** &copy; &Zeta;](https://a.example/k) [z](https://a.example/x&ouml;) [`&copy;` \\&copy;](https://a.example/c) <a title="see href=x" href="https://y.example/">T &rarr; <b>u</b>v</a>\n';
    for (const start of ['', '---\n# comment\nurl: https://no.example/\n---\n', '---\nüberschrift: https://no.example/\n---\n', '---\nSee https://x.example/ and [y](https://y.example/)\n---\n']) {
      const input = start + body, rows = (await run({ input })).split('\n').map((row) => row.split('\t'));
      await session.runTool('markdown-preview', { input });
      const shown = await session.page.locator('.shown-document a[href]').evaluateAll((links) => links.map((link) => [link.textContent, link.href]));
      assert.ok(shown.length >= 6);
      assert.deepEqual(rows.map(([label, url]) => [label, new URL(url).href]), shown, start);
    }
  }),
  check('extract-dates', 'takes no English words and no numbers of versions for dates', async (run) => {
    assert.equal(await run({ input: 'GTA 6 out 2026\nThe board in Q3 set 2025 targets\nRyzen 5 Gen 2024\ntimer 2 set 1500\nMicrosoft Windows [Version 5.1.2600]\nVersion 1.2.2024\n24.12.2026\n9 set. 2025' }), '24.12.2026\n9 set. 2025');
  }),
  check('text-cleaner', 'the calendar button reads times as they are written in other languages', async (run, { page }) => {
    await run({ input: '2026-12-31 Treffen am 5. Januar 2026 um 14.30 Uhr, 6 janvier 2026 à 14h30, 7. Januar 2026 von 14 bis 16 Uhr. GTA 6 out 2026' });
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="ics-export"]').click()]);
    assert.deepEqual((await readFile(await file.path(), 'utf8')).split('\r\n').filter((line) => /^DT(?:START|END)/.test(line)), ['DTSTART:20260105T143000', 'DTEND:20260105T153000', 'DTSTART:20260106T143000', 'DTEND:20260106T153000', 'DTSTART:20260107T140000', 'DTEND:20260107T160000', 'DTSTART:20261231T090000', 'DTEND:20261231T100000']);
  }),
  check('text-cleaner', 'the calendar button ends a time range at its second, and leaves the next date and prices out of a time', async (run, { page }) => {
    const times = async (input) => {
      await run({ input });
      const [file] = await Promise.all([page.waitForEvent('download'), page.locator('[data-action="ics-export"]').click()]);
      return (await readFile(await file.path(), 'utf8')).split('\r\n').filter((line) => /^DT(?:START|END)/.test(line)).map((line) => line.split(':')[1]);
    };
    assert.deepEqual(await times('Meeting 2026-01-05 10:30:15 - 11:30:45'), ['20260105T103015', '20260105T113045']);
    assert.deepEqual(await times('Meeting 2026-01-05 10:00:00 - 10:00:07'), ['20260105T100000', '20260105T100007']);
    assert.deepEqual(await times('05.01.2026 14 Uhr - 06.01.'), ['20260105T140000', '20260105T150000']);
    assert.deepEqual(await times('Oil closed on January 5, 2026 at 12.50 per barrel'), ['20260105T090000', '20260105T100000']);
  }),
  check('extract-emails', 'keeps the first letter of an account behind words such as logged in, and reads console.log (...) as a program', async (run) => {
    assert.equal(await run({ input: 'User logged in ("CORP\\nina@corp.com")\nconsole.log ("Hi\\nbob@x.com")\n("Hi\\ntim@x.com") + x' }), 'nina@corp.com\nbob@x.com\ntim@x.com');
  }),
  check('extract-ips', 'leaves names in program code behind the number of a line', async (run, session) => {
    assert.deepEqual((await session.runTool('extract-ips', { input: 'grep a.rb:12:DB::add(x) at 5:DB::add Bad:DB::add\nfrom 2001:db8::1 and 10.0.0.1.443' })).table, [['2001:db8::1', '1'], ['10.0.0.1', '1']]);
  }),
  check('extract-ips', 'finds the addresses beside computers named build-host or localhost', async (run, session) => {
    const { table } = await session.runTool('extract-ips', { input: '10:30:00.123 IP build-host.example.com.22 > 10.0.0.5.51234: Flags [P.]\nbuild agent 10.0.0.1.5000 -> 10.0.0.2.443\nIP localhost.80 > 10.0.0.3.90: x\nfoo > 1.2.3.4.5' });
    assert.deepEqual(table.map(([address]) => address), ['10.0.0.5', '10.0.0.1', '10.0.0.2', '10.0.0.3']);
  }),
  check('extract-emails', 'reads written signs in JSON in front of digits and behind capitals', async (run) => {
    assert.equal(await run({ input: '{"text":"QQ \\u7ed912345@qq.com"}\n{"text":"EMAIL\\u7ed9bob@x.com"}\n{"user":"CORP\\\\ub1234@corp.com"}' }), '12345@qq.com\nbob@x.com\nub1234@corp.com');
  }),
  check('text-redactor', 'hides accounts whole behind another text, in brackets at the start of a line and behind %', async (run) => {
    const input = 'event="logon" "CORP\\nina@corp.com"\n("CORP\\tim@corp.com") logged in\n%Admin@x.com';
    assert.equal(await run({ input }), 'event="logon" "CORP\\[email]"\n("CORP\\[email]") logged in\n%[email]');
    assert.equal(await run({ input }, 'extract-emails'), 'nina@corp.com\ntim@corp.com\nAdmin@x.com');
  }),
  check('extract-urls', 'leaves the stars of bold text directly behind another link', async (run, session) => {
    const input = '<https://a.com/x>**https://b.com/y**\n\n\\*https://c.com/x*';
    assert.equal(await run({ input }), 'https://a.com/x\nhttps://b.com/y\nhttps://c.com/x*');
    const page = await session.openTool('text-suite');
    await page.locator('textarea[data-editor]').first().fill(input);
    await page.locator('[data-extract="urls"]').evaluate((button) => button.click());
    assert.ok((await page.locator('[data-extract-out]').textContent()).split('\n').includes('https://b.com/y'));
  }),
  check('extract-dates', 'finds the dates of Italian and Portuguese statements', async (run, session) => {
    assert.equal(await run({ input: '13 Gen 2024  Bonifico 100,00\n15 Mag 2024  Prelievo 50,00\n3 Lug 2024  Stipendio 900,00\n9 Set 2024  Affitto 700,00' }), '13 Gen 2024\n15 Mag 2024\n3 Lug 2024\n9 Set 2024');
    assert.equal(await run({ input: 'Comprado 9 set 2025 e pago 3 out 2025' }), '9 set 2025\n3 out 2025');
    assert.equal(await run({ input: 'GTA 6 out 2026\nThe board in Q3 set 2025 targets\nRyzen 5 Gen 2024\nIntel, 13 Gen 2024, 16GB\n24.12.2026' }), '24.12.2026');
    assert.match((await session.runTool('timestamp-converter', { value: '9 Set 2025' })).stats['ISO 8601'], /^2025-09-0[89]T/);
  }),
];
