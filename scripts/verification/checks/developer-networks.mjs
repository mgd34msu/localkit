// Network, schedule, key and checker tools in the page: they read addresses, schedules, lockfiles and encodings as
// the programs that use them do, and refuse what they cannot express.
import assert from 'node:assert/strict';

const check = (id, tool, name, run, options) => ({
  tool,
  name: id ? `LK-${id} ${name}` : name,
  async run({ open }) {
    const session = await open(options);
    await run((values, other = tool, settings) => session.runTool(other, values, settings), session);
    assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []);
  },
});

export const checks = [
  check('162', 'bech32-decoder', 'decodes Bitcoin addresses into version and program', async (run) => {
    const short = await run({ input: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' });
    assert.equal(short.text, 'scriptPubKey: 0014751e76e8199196d454941c45d1b3a323f1433bd6');
    const taproot = await run({ input: 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0' });
    assert.equal(taproot.stats.Hex, '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
    assert.equal(taproot.stats['Witness version'], '1');
    assert.equal((await run({ input: 'a1lllq7zkdpq' })).text, '(binary data)');
  }),
  check('163', 'cron-systemd-translator', 'keeps weekday and month names and refuses fields that do not fit', async (run) => {
    assert.equal((await run({ input: '0 0 * * sun' })).text, 'Sun *-*-* 0:0');
    assert.equal((await run({ input: '0 0 * jan mon' })).text, 'Mon *-1-* 0:0');
    assert.match((await run({ input: '60 25 32 13 9' })).error, /minute field "60"/);
    assert.match((await run({ input: '*/0 * * * *' }, undefined, { timeout: 6000 })).error, /step "0"/);
  }),
  check('164', 'cron-systemd-translator', 'translates steps and lists from systemd and refuses the rest', async (run) => {
    const mode = 'Systemd to cron';
    for (const [input, cron] of [['*-*-* *:00/15', '*/15 * * * *'], ['*-*-* 12:15,45', '15,45 12 * * *'], ['02:30', '30 2 * * *'], ['Mon..Fri *-*-* 9:0/10', '*/10 9 * * 1-5']])
      assert.equal((await run({ mode, input })).text, cron, input);
    assert.match((await run({ mode, input: '2026-01-01 00:00:00' })).error, /no year field/);
  }),
  check('537', 'cron-systemd-translator', 'keeps either day of month or weekday, in both directions', async (run) => {
    const lines = (await run({ input: '0 0 13 * 5' })).text;
    assert.equal(lines, 'OnCalendar=*-*-13 0:0\nOnCalendar=Fri *-*-* 0:0');
    assert.equal((await run({ mode: 'Systemd to cron', input: lines })).text, '0 0 13 * 5');
    assert.match((await run({ mode: 'Systemd to cron', input: 'Fri *-*-13 00:00' })).error, /either of them/);
  }),
  check('884', 'cron-helper', 'reads month and weekday names', async (run) => {
    assert.equal((await run({ input: '0 0 * * SUN' })).stats['Day of week'], 'SUN');
    assert.equal((await run({ input: '0 0 * JAN *' })).stats.Month, 'JAN');
  }),
  check('526', 'user-agent', 'names Safari and Chrome on iPhone', async (run) => {
    const webkit = 'AppleWebKit/605.1.15 (KHTML, like Gecko)';
    assert.equal((await run({ input: `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) ${webkit} Version/17.4 Safari/605.1.15` })).stats.Browser, 'Safari/17.4');
    assert.equal((await run({ input: `Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) ${webkit} CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1` })).stats.Browser, 'Chrome/126.0.6478.54');
  }),
  check('527', 'subnet-calculator', 'refuses shortened and octal IPv4 addresses', async (run) => {
    assert.match((await run({ cidr: '192.168.1/24' })).error, /four numbers/);
    assert.match((await run({ cidr: '010.0.0.1/8' })).error, /octal/);
    assert.match((await run({ cidr: '192.168.1/24', target: 26 }, 'cidr-splitter')).error, /four numbers/);
    assert.match((await run({ input: '192.168.1' }, 'ip-converter')).error, /four numbers/);
    assert.match((await run({ start: '192.168.1' }, 'ip-range-to-cidr')).error, /four numbers/);
    assert.equal((await run({ cidr: '2001:db8::7/48' }, 'ipv6-calculator')).stats.Network, '2001:db8::/48');
    for (const input of ['3232235777', '0xC0A80101']) assert.equal((await run({ input }, 'ip-converter')).stats.Address, '192.168.1.1', input);
  }),
  check('528', 'har-viewer', 'reads a chosen file whatever it is called', async (run) => {
    const entries = [1, 2, 3].map((n) => ({ time: n, request: { method: 'GET', url: `https://mine.test/${n}` }, response: { status: 200 } }));
    const result = await run({ files: { name: 'capture.txt', mimeType: 'text/plain', buffer: Buffer.from(JSON.stringify({ log: { entries } })) } });
    assert.equal(result.stats.Requests, '3');
  }),
  check('529', 'jwks-viewer', 'writes an RSA key as PEM and shows no empty box', async (run, { page }) => {
    const pem = await run({ mode: 'RSA JWK to PEM (first key)' });
    assert.match(pem.text, /^-----BEGIN PUBLIC KEY-----/);
    assert.equal(pem.files[0].name, 'jwks-public.pem');
    // The form keeps the last choice, so the mode is named again.
    await run({ mode: 'Inspect' });
    assert.equal(await page.locator('#result .text-output').count(), 0);
  }, { plainHttp: true }),
  check('530', 'lockfile-analyzer', 'reads Yarn and pnpm lockfiles', async (run) => {
    for (const input of ['# yarn lockfile v1\n\n\nlodash@^4.17.21:\n  version "4.17.21"\n', '__metadata:\n  version: 8\n\n"lodash@npm:^4.17.21":\n  version: 4.17.21\n  resolution: "lodash@npm:4.17.21"\n', "lockfileVersion: '9.0'\n\npackages:\n\n  lodash@4.17.21:\n    resolution: {integrity: sha512-a}\n"])
      assert.deepEqual((await run({ input })).table, [['lodash', '4.17.21', '—']], input);
  }, { plainHttp: true }),
  check('530', 'lockfile-analyzer', 'names npm workspaces after their packages', async (run) => {
    const packages = { '': { name: 'root' }, 'apps/web': { version: '0.1.0' }, 'node_modules/a': { resolved: 'packages/a', link: true }, 'node_modules/web': { resolved: 'apps/web', link: true }, 'packages/a': { version: '1.2.0' } };
    assert.deepEqual((await run({ input: JSON.stringify({ lockfileVersion: 3, packages }) })).table, [['a', '1.2.0', '—'], ['web', '0.1.0', '—']]);
  }),
  check('531', 'changelog-generator', 'ignores branch and tag names', async (run) => {
    assert.match((await run({ input: '9f3a1b2 (HEAD -> main, tag: v1) feat: x' })).text, /### Added\n\n- x\n/);
  }),
  check('531', 'changelog-generator', 'keeps words that look like a hash and removes the drawing of a large merge', async (run) => {
    const result = await run({ input: "added (experimental) dark mode\n*-.   0d394a7 Merge x, y and z\n* d49c (tag: v1) feat: one" });
    assert.equal(result.text, '## Unreleased\n\n### Added\n\n- one\n\n### Other\n\n- added (experimental) dark mode\n- Merge x, y and z\n');
  }),
  check('531', 'changelog-generator', 'tells a short hash from a word by the whole text', async (run) => {
    assert.equal((await run({ input: '*   5470 Merge side\n* 1a2b (HEAD -> main) feat: x' })).text, '## Unreleased\n\n### Added\n\n- x\n\n### Other\n\n- Merge side\n');
    assert.equal((await run({ input: 'e2ee support for chats' })).text, '## Unreleased\n\n### Other\n\n- e2ee support for chats\n');
  }),
  check('530', 'lockfile-analyzer', 'reads the pnpm 7 lockfile with inline specifiers', async (run) => {
    const input = 'lockfileVersion: 5.4-inlineSpecifiers\n\npackages:\n\n  /react-dom/18.2.0_react@18.2.0:\n    resolution: {integrity: sha512-a}\n';
    assert.deepEqual((await run({ input })).table, [['react-dom', '18.2.0', '—']]);
  }),
  check('532', 'graphql-formatter', 'minifies', async (run) => {
    assert.equal((await run({ mode: 'Minify' })).text, 'query GetUser($id:ID!){user(id:$id){id name email friends{name}}}');
  }),
  check('533', 'graphql-formatter', 'keeps comments when it formats', async (run) => {
    const result = await run({ input: '# owner: billing\nquery Q {\n  # needed\n  user { id }\n}' });
    assert.equal(result.text, '# owner: billing\nquery Q {\n  # needed\n  user {\n    id\n  }\n}\n');
  }, { plainHttp: true }),
  check('534', 'hmac-signer', 'writes Base64URL', async (run) => {
    // python3: hmac.new(b'k', b'LocalKit HMAC test', 'sha256'), URL-safe Base64 without "=".
    assert.equal((await run({ secret: 'k', format: 'Base64URL' })).text, 'e65BImSmtvgAfBfQ8HzkrTulx_AZIcpnx23VpQQH2zI');
  }, { plainHttp: true }),
  check('535', 'punycode-converter', 'converts the host of an address and refuses email addresses', async (run) => {
    assert.equal((await run({ input: 'https://münchen.de/x' })).text, 'xn--mnchen-3ya.de');
    assert.equal((await run({ input: 'münchen。de' })).text, 'xn--mnchen-3ya.de');
    assert.match((await run({ input: 'user@münchen.de' })).error, /email address/);
  }),
  check('536', 'regex-explainer', 'reads group prefixes as one token', async (run) => {
    const result = await run({ input: '(?:ab)+(?<year>\\d{4})' });
    assert.equal(result.stats.Groups, '1');
    assert.equal(result.stats.Quantifiers, '2');
    assert.deepEqual(result.table[0], ['(?:', 'Non-capturing group']);
  }),
  check('885', 'base58-codec', 'round-trips a zero byte inside text', async (run, session) => {
    const page = await session.openTool('base58-codec');
    // A form field cannot take a zero character from the keyboard, so it is set directly.
    await page.locator('#tool-form [name="input"]').evaluate((node) => { node.value = 'a\0b'; node.dispatchEvent(new Event('input', { bubbles: true })); });
    await page.locator('#tool-form #run').click();
    await page.locator('#result .text-output').waitFor();
    assert.equal(await page.locator('#result .text-output').textContent(), 'Zak1');
  }),
  check('886', 'base85-codec', 'decodes "z" and refuses other characters', async (run) => {
    assert.equal((await run({ mode: 'Decode', input: '<~z@:E^~>' })).text, '\0\0\0\0abc');
    assert.match((await run({ mode: 'Decode', input: '<~87c}~>' })).error, /not an ASCII85 character/);
  }),
  // Chromium's own cascade is the judge: of two rules with the specificity shown, the later one wins.
  check('887', 'css-specificity', 'gives the specificity that the browser applies', async (run, { page }) => {
    const shown = (await run({ input: 'a /* #x */\n:nth-child(1 of #x)\n::slotted(.a)\n:host(.x)\nsvg|a' })).table.map((row) => row[4]);
    assert.deepEqual(shown, ['0-0-1', '1-1-0', '0-1-1', '0-2-0', '0-0-1']);
    const colours = await page.evaluate(() => {
      const colour = (rules, markup) => {
        const host = document.createElement('div');
        document.body.append(host);
        host.attachShadow({ mode: 'open' }).innerHTML = `<style>${rules}</style>${markup}`;
        const result = getComputedStyle(host.shadowRoot.querySelector('#x')).color;
        host.remove();
        return result;
      };
      const red = '{color:rgb(255,0,0)}', blue = '{color:rgb(0,0,255)}';
      return [
        colour(`a /* #x */ ${red} a ${blue}`, '<a id="x" class="c">t</a>'),
        colour(`:nth-child(1 of #x) ${red} #x.c ${blue}`, '<a id="x" class="c">t</a>'),
        colour(`#x.c ${red} :nth-child(1 of #x) ${blue}`, '<a id="x" class="c">t</a>'),
      ];
    });
    assert.deepEqual(colours, ['rgb(0, 0, 255)', 'rgb(0, 0, 255)', 'rgb(0, 0, 255)']);
  }),
  check('888', 'tailwind-sorter', 'reports no conflict between axes, sides or items', async (run) => {
    for (const input of ['gap-x-2 gap-y-4', 'rounded-t-lg rounded-b-none', 'justify-center justify-self-end']) assert.equal((await run({ input })).stats.Conflicts, '0', input);
    assert.equal((await run({ input: 'gap-2 gap-4' })).stats.Conflicts, '1');
    assert.equal((await run({ input: 'opacity-50 bg-[length:var(--x)] flex' })).text, 'flex bg-[length:var(--x)] opacity-50');
  }),
  check('', 'patch-applier', 'applies a diff that ends in a line break', async (run) => {
    const result = await run({ input: 'a\nb\nc\nd\ne\nf\n', patch: '--- old\t2026-01-01\n+++ new.txt\t2026-01-02\n@@ -1,5 +1,5 @@\n a\n-b\n+B\n c\n d\n e\n' });
    assert.equal(result.text, 'a\nB\nc\nd\ne\nf\n');
    assert.equal(result.files[0].name, 'new.txt');
    const deleted = await run({ input: 'bye\n', patch: '--- a/x.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-bye\n' });
    assert.equal(deleted.files[0].name, 'x.txt');
  }),
  check('', 'patch-applier', 'names the download after a file name that git quotes', async (run) => {
    const result = await run({ input: 'a\n', patch: '--- "a/f\\303\\274r.txt"\n+++ "b/f\\303\\274r.txt"\n@@ -1 +1 @@\n-a\n+B\n' });
    assert.equal(result.files[0].name, 'für.txt');
  }, { plainHttp: true }),
];
