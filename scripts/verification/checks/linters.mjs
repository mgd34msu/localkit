// Dockerfile Linter, firewall rules and text encodings through the page.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const checks = [{
  tool: 'ufw-builder', name: 'LK-003: the rule advised for an address with several ports is accepted, and a wrong port is named',
  async run({ open }) {
    const session = await open({ plainHttp: true }), run = (rules) => session.runTool('ufw-builder', { rules });
    const { error } = await run('22/tcp\n192.168.1.10:6000-6007'), [, advised] = /Line 2: .*Write "(from [^"]*)"/.exec(error) ?? [];
    assert.equal(advised, 'from 192.168.1.10 to any port 6000:6007 proto tcp');
    assert.match((await run(advised)).text, /^ufw allow from 192\.168\.1\.10 to any port 6000:6007 proto tcp$/m);
    // The protocol and the port that were typed beside the address stay in the rule.
    for (const [typed, expected] of [['192.168.1.10:22-25 proto udp', 'from 192.168.1.10 to any port 22:25 proto udp'], ['deny 22/tcp 192.168.1.10', 'deny from 192.168.1.10 to any port 22 proto tcp'], ['to 192.168.1.5:80,443 proto udp', 'to 192.168.1.5 port 80,443 proto udp']]) {
      const [, rule] = /Write "([^"]*)"/.exec((await run(typed)).error) ?? [];
      assert.equal(rule, expected);
      assert.ok((await run(rule)).text.includes(`ufw ${expected.startsWith('deny') ? '' : 'allow '}${expected}`));
    }
    assert.match((await run('22/tcp or 80/tcp')).error, /Write each port on its own line/);
    assert.match((await run('10.0.0.1:99999')).error, /"99999" is not a port or range/);
    assert.match((await run('localhost:22')).error, /ufw takes no host names/);
    assert.match((await run('22/tcp laptop (192.168.1.10)')).error, /Write "from 192\.168\.1\.10 to any port 22 proto tcp".*"comment laptop"/);
    assert.match((await run('example.com proto tcp')).error, /Leave out "proto tcp"/);
  },
}, {
  tool: 'ufw-builder', name: 'LK-003: what stands behind an address stays in the advised rule, and services that begin with a digit are taken',
  async run({ open }) {
    const session = await open({ plainHttp: true }), run = (rules) => session.runTool('ufw-builder', { rules });
    for (const [typed, expected] of [['192.168.1.10 nginx', 'allow from 192.168.1.10 to any port nginx'], ['192.168.1.10 Nginx Full', "allow from 192.168.1.10 to any app 'Nginx Full'"], ['10.0.0.1 esp', 'allow from 10.0.0.1 proto esp'], ['192.168.1.10 deny', 'deny from 192.168.1.10'], ['any:22', 'allow to any port 22']]) {
      const [, rule] = /Write "([^"]*)"/.exec((await run(typed)).error) ?? [];
      const { text } = await run(rule);
      assert.ok(text.includes(`ufw ${expected}`), `${typed}: ${rule}: ${text}`);
    }
    assert.match((await run('22/tcp\n9pfs/tcp')).text, /^ufw allow 9pfs\/tcp$/m);
    assert.match((await run('192.168.1.* 22')).error, /ufw takes no \* in an address\. Write a network, such as 192\.168\.1\.0\/24\./);
    assert.match((await run('22/tcp 192.168.1.10-20')).error, /ufw takes no range of addresses/);
  },
}, {
  tool: 'ufw-builder', name: 'LK-003: one port with a remark and an address, an address that is to be kept out, and names in front of a port',
  async run({ open }) {
    const session = await open({ plainHttp: true }), run = (rules) => session.runTool('ufw-builder', { rules });
    for (const [typed, expected] of [['443/tcp https (192.168.1.0/24)', 'from 192.168.1.0/24 to any port 443 proto tcp'], ['22 laptop 2 (192.168.1.10)', 'from 192.168.1.10 to any port 22'], ['22/tcp except 192.168.1.10', 'deny from 192.168.1.10 to any port 22 proto tcp'], ['wireguard:51820/udp', '51820/udp']]) {
      const { error } = await run(typed), [, rule] = /Write[^"]*"([^"]*)"/i.exec(error) ?? [];
      assert.equal(rule, expected, error);
      assert.ok((await run(rule)).text.includes(`ufw ${expected.startsWith('deny') ? '' : 'allow '}${expected}`));
    }
    // The rule that keeps the address out stands in front of the other one.
    assert.match((await run('deny from 192.168.1.10 to any port 22 proto tcp\n22/tcp')).text, /ufw deny from 192\.168\.1\.10[^\n]*\n(?:[^\n]*\n)*?ufw allow 22\/tcp/);
    assert.match((await run('from MyHost:22')).error, /ufw takes no host names/);
    assert.match((await run('Example.com tcp')).error, /Leave out "tcp"/);
  },
}, {
  tool: 'encoding-converter', name: 'LK-002: short Chinese and Hindi files in UTF-16 without a mark, and words with a zero byte behind them, are read as they are',
  async run({ open }) {
    const session = await open({ plainHttp: true }), read = async (buffer) => (await session.runTool('encoding-converter', { files: { name: 'a.txt', mimeType: 'text/plain', buffer } })).text;
    for (const text of ['上升\n', '利弊\n', '५ km\n', '५km\n', 'Room ५\nThe quick brown fox\n', '५th floor\n', 'No ५', '中午\n', '映画\n', '为什么?', '星期?', '५€\n', '५am']) assert.equal((await read(Buffer.from(text, 'utf16le'))).trim(), text.trim());
    assert.match(await read(Buffer.from('baskír\n\0', 'latin1')), /^baskír/);
    assert.match(await read(Buffer.from('\n\0\nNew', 'latin1')), /New$/);
  },
}, {
  tool: 'encoding-detector', name: 'LK-002: a heading with single digits and zero bytes behind it, and codes beside zero bytes, are not read as UTF-16',
  async run({ open }) {
    const session = await open({ plainHttp: true }), detect = async (text) => (await session.runTool('encoding-detector', { files: { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from(text, 'latin1') } })).content;
    const table = await detect(['Müller', ...'12345678901'].join('\0'));
    assert.match(table, /Windows-1252 \(likely\)/);
    assert.doesNotMatch(table, /UTF-16/);
    for (const text of ['x1A0B0 \0', 'abc\t0\0', 'k=v\x000\0']) { const found = await detect(text); assert.doesNotMatch(found, /UTF-16/, text); assert.match(found, /UTF-8/, text); }
  },
}, {
  tool: 'encoding-detector', name: 'LK-002: a Chinese heading in GBK with number cells, and a code with one zero byte, are not read as UTF-16',
  async run({ open }) {
    const session = await open({ plainHttp: true }), detect = async (buffer) => (await session.runTool('encoding-detector', { files: { name: 'a.txt', mimeType: 'text/plain', buffer } })).content;
    for (const hex of ['d0d5c3fb00390038003300360037', 'c0ccb8a70039003000300031', '836883438363003100300030']) { const found = await detect(Buffer.from(hex, 'hex')); assert.match(found, /Windows-1252 \(likely\)/); assert.doesNotMatch(found, /UTF-16/, hex); }
    for (const text of ['B0\t\0', 'jb\x003']) { const found = await detect(Buffer.from(text)); assert.match(found, /UTF-8/); assert.doesNotMatch(found, /UTF-16/, text); }
    assert.match(await detect(Buffer.from('점수9001', 'utf16le')), /UTF-16 LE/);
  },
}, {
  tool: 'csv-to-json', name: 'linters: short tables in UTF-16 without a mark are read in every alphabet, and of a film with the name of a table only the start is read',
  async run({ open }) {
    const session = await open({ plainHttp: true }), run = (name, buffer) => session.runTool('csv-to-json', { files: { name, mimeType: 'text/csv', buffer } });
    for (const [text, key] of [['имя,1\nя,2\n', '"имя": "я"'], ['město,1\nx,2\n', '"město": "x"'], ['שם,1\nא,2\n', '"שם": "א"']]) for (const swap of [false, true]) {
      const bytes = Buffer.from(text, 'utf16le'), found = await run('a.csv', swap ? bytes.swap16() : bytes);
      assert.ok(found.text?.includes(key), JSON.stringify([text, found.error, found.text]));
    }
    // 3 GB, which no browser reads at once. The file takes no room on the disk.
    const folder = mkdtempSync(join(tmpdir(), 'localkit-linters-')), film = join(folder, 'film.csv');
    try {
      writeFileSync(film, Buffer.from('1a45dfa3010000000000001f4286810142f7810142f2810442f381084282886d6174726f736b61', 'hex'));
      truncateSync(film, 3 * 1024 ** 3);
      assert.match((await session.runTool('csv-to-json', { files: film })).error, /film\.csv is not a text file\./);
    } finally { rmSync(folder, { recursive: true }); }
  },
}, {
  tool: 'csv-to-json', name: 'rest-53 009: a picture or a PDF is not read as a table, and a table with a zero byte or in UTF-16 is',
  async run({ open }) {
    const session = await open({ plainHttp: true }), run = (name, buffer) => session.runTool('csv-to-json', { files: { name, mimeType: 'text/csv', buffer } });
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    assert.match((await run('renamed.csv', png)).error, /renamed\.csv is not a text file\./);
    assert.match((await run('contract.pdf', Buffer.from('%PDF-1.3\n1 0 obj\n<< >>\nendobj\n'))).error, /contract\.pdf is not a text file\./);
    assert.match((await run('zero.csv', Buffer.from('a,b\n1,\0\n'))).text, /"a": "?1/);
    assert.match((await run('wide.csv', Buffer.from('a,b\n1,2\n', 'utf16le'))).text, /"b": "?2/);
  },
}, {
  tool: 'text-suite', name: 'recheck text: a line break at the end begins no further line in the numbers of Text Studio',
  async run({ open }) {
    const session = await open({ plainHttp: true }), page = await session.openTool('text-suite');
    await page.locator('#tool-widget textarea').first().fill('One line of text.\n');
    await page.waitForFunction(() => /4 words · 1 sentence · 1 paragraph · 1 line ·/.test(document.querySelector('#tool-widget').textContent));
  },
}, {
  tool: 'dockerfile-linter', name: 'u-homelab 6: a mistyped or missing FROM is named, and an empty box asks for a Dockerfile',
  async run({ open }) {
    const session = await open({ plainHttp: true }), run = (input) => session.runTool('dockerfile-linter', { input });
    const { content } = await run('FORM alpine:3.20\nUSER app\nHEALTHCHECK CMD true');
    assert.match(content, /Line 1\s*Error\s*FORM is not a Dockerfile instruction\. Did you mean FROM\?/);
    assert.match(content, /File\s*Error\s*No FROM instruction\./);
    assert.doesNotMatch(content, /No USER|No HEALTHCHECK/);
    assert.match((await run('ONBUILD ARG a=1\nFROM a:1\nUSER a\nHEALTHCHECK NONE')).content, /Line 1\s*Error\s*ONBUILD stands in front of the first FROM/);
    assert.doesNotMatch((await run('FORM golang:1.22 AS build\nRUN go build\nFROM alpine:3.20\nUSER a\nHEALTHCHECK NONE')).content, /RUN stands in front/);
    assert.doesNotMatch((await run('FROM\nRUN x')).content, /No USER|No HEALTHCHECK/);
    assert.match((await run('')).error, /Paste a Dockerfile\./);
    // A command that ends with ; is complete.
    assert.match((await run('FROM a:1\nRUN find . -exec rm {} \\;\nCOPPY a b\nUSER a\nHEALTHCHECK NONE')).content, /Line 3\s*Error\s*COPPY is not a Dockerfile instruction\. Did you mean COPY\?/);
  },
}];
