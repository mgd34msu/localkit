// Small faults in the developer and network tools and the playgrounds: what they write is given to the real program
// (bash, curl, ssh-keygen) where this computer has it.
import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { processorTime } from './processor-time.mjs';

const load = async (name) => (await import(`../../src/tools/${name}.js`)).tools;
const homelab = await load('homelab'), developer = await load('developer'), playgrounds = await load('playgrounds');
const runTool = async (tool, values = {}, helpers = {}) => {
  const result = await tool.run({ ...Object.fromEntries(tool.fields.map((field) => [field.id, field.value])), ...values }, { progress() {}, ...helpers });
  return typeof result === 'string' ? { text: result } : result;
};
const net = (id, values) => runTool(homelab[id], values), dev = (id, values) => runTool(developer[id], values), play = (id, values) => runTool(playgrounds[id], values);
const has = (program) => !spawnSync(program, ['--version']).error;
const cpu = async (work) => { const from = processorTime(); await work(); return (processorTime() - from) / 1000; };

// --- docker run ---
test('an empty `#comment` or $( ) between the options of a command is dropped, as bash does', { skip: !has('bash') }, async () => {
  const { readCommand } = await import('../../src/shared/quote.js');
  for (const line of [
    'a -e CLAIM= `#optional` -v /lib:/config img', 'a -e A=`#optional` b', 'a `` b $( ) c$()d', 'a "`#x`" "$( )" b', "a '`#x`' b", 'a -e A= `#optional` \\\n  -v /a:/b `#optional` \\\n  img', 'a $(#x\n) b', 'a ` # x y`b',
  ]) {
    const words = execFileSync('bash', ['-c', `a() { printf '%s\\0' "$@"; }; ${line}`], { encoding: 'utf8' }).split('\0').slice(0, -1);
    assert.deepEqual(readCommand(line).words, ['a', ...words], line);
  }
  assert.deepEqual(readCommand('a `id #x` $(id) $((1))').words, ['a', '$(id #x)', '$(id)', '$((1))']);
});
test('the installation command of a LinuxServer.io image gives a Compose file with its real image', async () => {
  const command = 'docker run -d \\\n  --name=plex \\\n  -e PUID=1000 \\\n  -e PLEX_CLAIM= `#optional` \\\n  -v /lib:/config \\\n  --device /dev/dri:/dev/dri `#optional` \\\n  lscr.io/linuxserver/plex:latest';
  const parsed = JSON.parse((await net('docker-run-builder', { mode: 'Parse command', command })).text);
  assert.deepEqual([parsed.image, parsed.volumes, parsed.environment, parsed.command], ['lscr.io/linuxserver/plex:latest', ['/lib:/config'], ['PUID=1000', 'PLEX_CLAIM='], undefined]);
  const { text } = await runTool((await load('textkit'))['docker-compose-converter'], { input: command });
  assert.match(text, /image: "?lscr\.io\/linuxserver\/plex:latest/);
  assert.doesNotMatch(text, /optional|command:/);
});

// --- Dockerfile Linter ---
test('a downloaded script that a shell runs after then, do or { is found', async () => {
  const { runsDownload } = await import('../../src/shared/dockerfile.js');
  for (const script of ['if true; then bash <(curl u); fi', 'for i in 1; do bash <(curl u); done', 'test -x a || { bash <(curl u); }', 'if a; then\n  sudo bash <(curl u)\nfi', 'cd /x && bash <(curl u)',
    'case x in a) bash <(curl u);; esac', 'case "$(uname -m)" in x86_64) echo a;; *) sh <(curl u);; esac', 'case $a in (a) bash <(curl u);; esac', 'case $a in "x y"|b)\n bash <(curl u);; esac', '(cd /x; curl u -o f; sh f)',
    'case x in a ) sh <(curl u);; esac', 'case x in b | a ) sh <(curl u);; esac', 'case x in a) case y in b) sh <(curl u);; esac;; esac', 'case x in @(a|b)) sh <(curl u);; esac', 'case x in +([0-9])) sh <(curl u);; esac', 'case x in a\\ b) sh <(curl u);; esac', 'case $(uname) in\n (a) echo;;\n (b) sh <(curl u);;\nesac',
    'f() { bash <(curl u); }; f', 'f() (bash <(curl u)); f', 'function f { bash <(curl u); }; f', 'if (true) then bash <(curl u); fi', 'echo $(bash <(curl u))', '(bash <(curl u)) >log # now',
    'curl u -o f && chmod +x f && ./f', 'curl u -o /tmp/f; chmod +x /tmp/f; sudo /tmp/f --yes', 'curl u -o ./f\nchmod +x f\n(cd /; true) && ./f', 'curl u > "$F" && chmod +x "$F" && "$F"']) assert.equal(runsDownload(script), 'run', script);
  for (const script of ['if true; then diff <(curl u) f; fi', 'for i in 1; do cat <(curl u); done', '{ bash f <(curl u); }', 'case x in a) cat <(curl u);; esac', 'case bash in sh) curl u -o f;; esac',
    'case x in a ) cat <(curl u);; esac', 'f() { bash g <(curl u); }; f', 'if (true) then diff <(curl u) f; fi', 'echo $(date) if bash', 'curl u -o f && chmod +x f && ./g', 'curl u -o f && echo x | sha256sum -c && chmod +x f && ./f', 'curl u -o f && tar xf ./f']) assert.equal(runsDownload(script), '', script);
});
test('a downloaded script is followed through copies, folders, ( ) and program names, and the words of a list are no command', async () => {
  const { lintDockerfile, runsDownload } = await import('../../src/shared/dockerfile.js');
  for (const script of ['curl u -o f; mv f g; chmod +x g; ./g', 'curl u -o f; install -m 755 f /usr/bin/f; /usr/bin/f', 'curl u -o f; cp f g; sh g', 'curl u -o /tmp/f; chmod +x /tmp/f; (cd /tmp; ./f)', 'curl u -o /usr/local/bin/f && chmod +x /usr/local/bin/f && f',
    'curl u -o f; cp f /opt/x/ && /opt/x/f', 'curl u -o f; install -t /usr/bin f; f', 'curl u -o f; ln -s "$PWD/f" /usr/bin/g; g', 'curl u -o d/f; cp -r d e; sh e/f', 'curl u -o f.gz; gunzip f.gz; ./f', 'curl u -o ~/f; $HOME/f', 'cd /tmp && curl u -o f; cd / && sh tmp/f', 'cd "$D"; curl u -o f; "${D}/f"', '[ -d /x ] && cd /x; curl u -o f; ./f',
    'curl --output-dir /tmp -O https://x/f; sh /tmp/f', 'wget -P /tmp https://x/f; sh /tmp/f', 'curl u -o /opt/b/f; export PATH="/opt/b:$PATH"; f', '(S=$(curl u); eval "$S")', '(S=$(curl u); sh -c "$S")', 'echo $(bash -c "$(curl u)")', 'curl u -o f; x=$(sh f)', 'curl u -o f; sh -c "$(cat f)"', 'coproc bash <(curl u)', 'coproc N { bash <(curl u); }', 'a=($(bash <(curl u)))']) assert.equal(runsDownload(script), 'run', script);
  for (const script of ['a=(bash <(curl u))', 'a=(x bash -c "$(curl u)")', 'local a+=(bash <(curl u))', 'curl u -o f; a=(\n sh f\n ./f\n)', 'curl u -o f; S=$(cat ./f)', '(S=$(curl u)); eval "$S"', 'curl u -o f; mv f g; sh f', 'curl u -o f; cp g f; sh f', 'curl u -o f; echo : > f; sh f', 'curl u -o f; (cd /tmp); /tmp/f', 'cd /tmp && curl u -o f; cd /; sh f', 'echo bash -c "$(curl u)"',
    'curl u -o f; echo x | sha256sum -c && cp f g && ./g']) assert.equal(runsDownload(script), '', script);
  // Steps and instructions that follow each other share their files, and WORKDIR says where they are.
  const lint = (text) => lintDockerfile('FROM a:1\n' + text + '\nUSER a\nHEALTHCHECK CMD x').map(([where]) => where);
  assert.deepEqual(lint('WORKDIR /app\nRUN curl u -o f\nWORKDIR /\nRUN sh /app/f'), ['Line 5']);
  assert.deepEqual(lint('RUN curl u -o /usr/bin/f\nRUN f --help'), ['Line 3']);
  assert.deepEqual(lint('WORKDIR /app\nRUN cd /tmp && curl u -o f\nRUN sh f'), []);
  const workflow = (folder) => net('github-actions-linter', { input: `on: push\npermissions: {}\njobs:\n  a:\n    steps:\n      - run: curl u -o f\n        working-directory: ${folder}\n      - run: sh tools/f\n` });
  assert.equal((await workflow('tools')).table?.rows[0][1], 'A downloaded script or program is run without a check.');
  assert.equal((await workflow('other')).table, undefined);
  const time = await cpu(() => { for (const script of ['a=('.repeat(5000), 'false && cd x; '.repeat(2000), 'curl u -o a/f; ' + 'cp -r a b; '.repeat(3000), 'curl u -o f; ./' + '../'.repeat(20000)]) runsDownload(script); });
  assert.ok(time < 6, `${time} s`);
});
test('a download that is run in $( ) of a list, by find, xargs, a loop or another interpreter is found', async () => {
  const { lintDockerfile, runsDownload } = await import('../../src/shared/dockerfile.js');
  for (const [script, how] of [['a=($(curl u | sh))', 'piped'], ['files=($(curl -fsSL u | bash))', 'piped'], ['a=(`curl u | sh`)', 'piped'], ['a=(x $(curl u | sh))', 'piped'], ['a=($(echo; curl u | sh))', 'piped'], ['a+=($(curl u | sh))', 'piped'], ['a=( $(curl u | sh) )', 'piped'], ['a=(x\n $(curl u |\n sh)\n y)', 'piped'], ['a=(<(curl u | sh))', 'piped'], ['a=($(curl u -o f; sh f))', 'run'],
    ['curl u -o f; find . -name f -exec sh {} \\;', 'run'], ["curl u -o f; find . -name 'f*' -type f -exec chmod +x {} + -exec {} \\;", 'run'], ["curl u -o /tmp/a.sh; find /tmp -name '*.sh' | xargs -n1 bash", 'run'], ['curl u -o a.sh; for s in a.sh; do sh $s; done', 'run'], ['curl u -o a.sh; for s in *.sh; do sh "./${s}"; done', 'run'], ['for s in a.sh b.sh; do curl -o $s u/$s; done; sh a.sh', 'run'],
    ...['ksh', 'fish', 'tcsh', 'pwsh', 'pwsh -NoProfile -Command -', 'Rscript -', 'R --no-save'].map((program) => [`curl u | ${program}`, 'piped']), ['curl u -o a.ps1; pwsh -ExecutionPolicy Bypass -File ./a.ps1', 'run'], ['curl u -o a.R; Rscript a.R', 'run'], ['ksh -c "$(curl u)"', 'run'],
    ['curl u -o a.sh; ls *.sh | while read f; do sh $f; done', 'run'], ["curl u -o a.sh; find . -name '*.sh' -print0 | while IFS= read -r -d '' f; do bash \"$f\"; done", 'run'], ['curl u -o /tmp/a.sh; ls /tmp | while read f; do sh /tmp/$f; done', 'run'], ['curl u -o a.sh; ls | xargs -n1 sh', 'run'], ['curl u -o a.sh; echo a.sh | while read; do sh $REPLY; done', 'run'],
    ['curl u -o f; xargs sh < f', 'run'], ['curl u -o f; echo f | xargs sh', 'run'], ['curl u | xargs -I{} sh -c "{}"', 'piped'], ['curl u | python3', 'piped'], ['curl u | sudo python3 - --yes', 'piped'], ['curl u -o f.py; python3 f.py', 'run'], ['curl -O https://x/get-pip.py && python3.12 -u get-pip.py --no-cache-dir', 'run'], ['perl <(curl u)', 'run'], ['curl u | node', 'piped'], ['python3 -c "$(curl u)"', 'run'], ['curl u > f.pl; perl -I lib f.pl', 'run'], ['curl u | sh -c python3', 'piped']]) assert.equal(runsDownload(script), how, script);
  for (const script of ['a=(curl u "|" sh)', 'a=($(curl u | jq .x) sh)', "curl u | python3 -c 'import json,sys;print(json.load(sys.stdin))'", 'curl u | python3 -m json.tool', "curl u | perl -pe 's/a/b/'", "curl u | perl -0777 -ne 'print'", "curl u | node -p 'x'", "curl u | php -r 'x'", 'curl u | python3 f.py', 'curl u -o d.json; python3 f.py d.json', 'curl u -o d.json; python3 f.py < d.json', 'curl u | xargs -n1 curl -O', 'curl u | xargs -I{} sh -c "echo x"',
    'curl u -o f; find . -name g -exec sh {} \\;', 'curl u -o f; find . -name f -exec rm {} \\;', 'curl u -o /tmp/f; find /opt -name f -exec sh {} \\;', 'curl u -o f; for s in b.sh; do sh $s; done', 'curl u -o a.txt; for s in *.sh; do sh $s; done', 'curl u -o a.sh; for s in a.sh; do cat $s; done', 'curl u -o f; for s in f; do echo $s; done; s=g; sh $s', 'python3 -m pip install x',
    'curl u | R -e "1"', 'curl u | Rscript -e "1"', 'curl u | pwsh -Command "Write-Host hi"', 'curl u | crash', 'curl u -o a.tgz; R CMD INSTALL a.tgz', 'curl u -o a.sh; ls | while read f; do cat $f; done', 'curl u -o a.txt; ls *.sh | while read f; do sh $f; done', 'curl u -o a.sh; ls /opt | while read f; do sh $f; done', 'read -p "x " f; sh $f']) assert.equal(runsDownload(script), '', script);
  // A program such as kubectl is named as well as a script.
  assert.deepEqual(lintDockerfile('FROM a:1\nRUN curl -Lo /usr/local/bin/kubectl https://x/kubectl && chmod +x /usr/local/bin/kubectl\nRUN kubectl version\nUSER a\nHEALTHCHECK CMD x'), [['Line 3', 'Warning', 'Running a downloaded script or program without checking it.']]);
  const time = await cpu(() => { for (const script of ['a=(' + '$(curl u | sh) '.repeat(2000) + ')', 'a=('.repeat(3000) + '$('.repeat(2000), `curl u -o ${'a'.repeat(3000)}; cat ${'*a'.repeat(6)}b`, `curl u -o f; ${'find . -exec '.repeat(300)}sh {} \\;`, 'curl u -o f; ' + 'for s in a b c; do sh $s; done; '.repeat(1000)]) runsDownload(script); });
  assert.ok(time < 4, `${time} s`);
});
test('Dockerfile Linter takes no longer per character for a long run of spaces', async () => {
  const { lintDockerfile, readDockerfile } = await import('../../src/shared/dockerfile.js');
  const gap = ' '.repeat(30000);
  const time = await cpu(() => {
    for (const line of [`RUN curl u |${gap}sh`, `RUN case${gap}a in${gap}b) curl u${gap}`, `RUN case a${' in'.repeat(10000)} b) sh <(curl u)`, `RUN case a in ${'"a"'.repeat(10000)}`, `ENV A${gap}1`, `RUN apt-get${gap}install${gap}x`, `FROM${gap}a:1${gap}AS${gap}b`]) lintDockerfile('FROM alpine:3.20\n' + line);
  });
  assert.ok(time < 1, `${time} s`);
  const parts = readDockerfile('  FROM   a:1  AS b  \nWORKDIR\nRUN \t echo  "a  b" \t').map(({ name, args }) => [name, args]);
  assert.deepEqual(parts, [['FROM', 'a:1  AS b'], ['WORKDIR', ''], ['RUN', 'echo  "a  b"']]);
});

// --- Mail records ---
const records = async (values) => Object.fromEntries((await net('mail-auth-records', values)).table.rows.map(([name, , value]) => [name.split('.')[0] === '_dmarc' ? 'dmarc' : name.includes('._domainkey.') ? 'dkim' : 'spf', value]));
const rsaKey = 'MFwwDQYJKoZIhvcNAQEBBQADSwAwSAJBAL2nUxS0JV2jcQ8ykVhFtCTFMbXFJdrYEcVvPeVyKRTnGmy6GsVTlDpvvjSV1rYTZ9Gv5hr9yCoYkFYz0sZ6mzcCAwEAAQ==';
test('a DKIM key is taken from Base64 text, a PEM block, a record or the file of opendkim', async () => {
  const expected = `v=DKIM1; k=rsa; p=${rsaKey}`, dkim = async (dkimKey) => (await records({ dkimKey })).dkim;
  for (const key of [rsaKey, rsaKey.replace(/(.{64})/g, '$1\n'), `-----BEGIN PUBLIC KEY-----\n${rsaKey}\n-----END PUBLIC KEY-----\n`, expected, `v=DKIM1;k=rsa;p=${rsaKey};`, `p=${rsaKey}`, `v=DKIM1\\; k=rsa\\; p=${rsaKey}`, `mail._domainkey.example.com. 300 IN TXT "${expected.slice(0, 60)}" "${expected.slice(60)}"`]) assert.equal(await dkim(key), expected, key);
  const file = `mail._domainkey\tIN\tTXT\t( "v=DKIM1; h=sha256; k=rsa; "\n\t  "p=${rsaKey.slice(0, 50)}"\n\t  "${rsaKey.slice(50)}" )  ; ----- DKIM key mail for example.com`;
  assert.equal(await dkim(file), `v=DKIM1; h=sha256; k=rsa; p=${rsaKey}`);
  assert.equal(await dkim('11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo='), 'v=DKIM1; k=ed25519; p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo=');
  assert.equal((await records({ dkimKey: '' })).dkim, undefined);
  for (const [dkimKey, message] of [['my key!', /not Base64/], ['-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----', /private key.*Paste the public key/], ['v=DKIM1; p=', /no key after p=/]]) await assert.rejects(dkim(dkimKey), message);
  await assert.rejects(records({ dkimKey: rsaKey, dkimSelector: ' ' }), /Enter the DKIM selector/);
});
test('mail records ask for the domain and leave out a report address that is not given', async () => {
  for (const domain of ['', '  ']) await assert.rejects(records({ domain }), /Enter the domain/);
  await assert.rejects(records({ domain: 'https://example.com/' }), /is a web address/);
  assert.match((await net('mail-auth-records', { domain: 'Bücher.example' })).text, /^xn--bcher-kva\.example\. IN TXT/);
  assert.equal((await records({ dmarcMail: ' ' })).dmarc, 'v=DMARC1; p=none');
  assert.equal((await records({ dmarcMail: 'a@x.example, mailto:b@x.example' })).dmarc, 'v=DMARC1; p=none; rua=mailto:a@x.example,mailto:b@x.example');
  await assert.rejects(records({ dmarcMail: 'reports' }), /"reports" is not an email address/);
  assert.equal((await records({ spfIncludes: '_spf.x.example\n192.0.2.0/24\nmx' })).spf, 'v=spf1 include:_spf.x.example ip4:192.0.2.0/24 mx ~all');
  assert.equal((await records({ spfIncludes: 'v=spf1 a -all' })).spf, 'v=spf1 a -all');
});
test('an SPF record is read from the output of dig, and a name with a star gets only that record', async () => {
  const spf = async (spfIncludes) => (await records({ spfIncludes })).spf;
  for (const typed of ['"v=spf1 include:x.example -all"', 'example.com. 300 IN TXT "v=spf1 include:x.exa" "mple -all"', '"v=spf1 include:x.example"\n"-all"'.replace('"\n"', ' ')]) assert.equal(await spf(typed), 'v=spf1 include:x.example -all', typed);
  assert.equal(await spf('"include:a.example"\n"include:b.example"'), 'v=spf1 include:a.example include:b.example ~all');
  const read = async (spfIncludes) => { const { table, note } = await net('mail-auth-records', { spfIncludes }); return [table.rows[0][2], note]; };
  // Mail servers read nothing behind all, except exp=.
  const [moved, where] = await read('v=spf1 a:mail.x.example -all include:after.example mx exp=e.example');
  assert.equal(moved, 'v=spf1 a:mail.x.example include:after.example mx exp=e.example -all');
  assert.match(where, /^include:after\.example, mx stood behind "all", where mail servers ignore them/);
  for (const typed of ['-all\ninclude:a.example', 'v=spf1 mx -all include:a.example\nv=spf1 include:a.example -all', 'v=spf1 mx -all exp=e.example']) assert.doesNotMatch((await read(typed))[1] ?? '', /behind "all"/, typed);
  // Each line of dig is a record of its own.
  let [record, said] = await read('"v=spf1 include:_spf.google.com ~all"\n"google-site-verification=x"\n"MS=ms1"');
  assert.equal(record, 'v=spf1 include:_spf.google.com ~all');
  assert.match(said, /^Left out.*"google-site-verification=x", "MS=ms1"$/);
  [record, said] = await read('"v=spf1 a -all"\n"v=spf1 mx ~all"');
  assert.equal(record, 'v=spf1 a mx -all');
  assert.match(said, /only one SPF record, so 2 records were joined into one\.\nOnly the first of -all, ~all was kept/);
  for (const [typed, expected] of [['"v=spf1 include:a.example -all" include:b.example', 'v=spf1 include:a.example include:b.example -all'], ['-all\n2001:db8::1', 'v=spf1 ip6:2001:db8::1 -all'], ['v=spf1 redirect=a.example\nmx', 'v=spf1 mx redirect=a.example'],
    ['example.com. IN TXT ( "v=spf1 include:a.exa"  ; one\n  "mple -all" ) ; two', 'v=spf1 include:a.example -all'],
    ...['example.com. 300 IN TXT v=spf1 mx -all', '“v=spf1 mx -all”', "'v=spf1 mx -all'", 'example.com descriptive text "v=spf1 mx -all"', 'example.com\ttext =\n\n\t"v=spf1 mx -all"', '; <<>> DiG <<>> TXT\n;; ANSWER SECTION:\nexample.com.\t300\tIN\tTXT\t"v=spf1 mx -all"\n;; Query time: 1 msec', 'v=spf1 mx -all ']
      .map((typed) => [typed, 'v=spf1 mx -all'])]) assert.deepEqual(await read(typed), [expected, undefined], typed);
  assert.equal((await records({ dkimKey: `“v=DKIM1; k=rsa; p=${rsaKey}”` })).dkim, `v=DKIM1; k=rsa; p=${rsaKey}`);
  const { table, text, note } = await net('mail-auth-records', { domain: '*.Example.com', dkimKey: rsaKey });
  assert.deepEqual(table.rows, [['*.example.com', 'TXT', 'v=spf1 include:_spf.google.com ~all']]);
  assert.match(text, /^\*\.example\.com\. IN TXT "v=spf1 [^\n]*"$/);
  assert.match(note, /Only the SPF record can stand at \*\.example\.com\. For DKIM and DMARC enter example\.com,/);
  assert.equal((await net('mail-auth-records', {})).note, undefined);
  // Mail servers look for the DMARC record at the registered domain, not at each name in between. The other fields are not used.
  const below = await net('mail-auth-records', { domain: '*.mail.example.com.', dmarcMail: 'nope', dkimKey: '!' });
  assert.deepEqual(below.table.rows, [['*.mail.example.com', 'TXT', 'v=spf1 include:_spf.google.com ~all']]);
  assert.match(below.note, /can stand at \*\.mail\.example\.com\. For DKIM and DMARC enter the domain that you registered/);
  for (const domain of ['*', 'a.*.example', '*.*.example']) await assert.rejects(records({ domain }), /not a valid part of a host name/);
});
test('joined SPF records keep one redirect=, and what is no SPF entry is named and left out', async () => {
  const read = async (spfIncludes) => { const { table, note } = await net('mail-auth-records', { spfIncludes }); return [table.rows[0][2], note]; };
  const joined = 'A name can have only one SPF record, so 2 records were joined into one.';
  for (const [typed, expected, note] of [
    // Two redirect= are an error, and next to "all" it has no effect (RFC 7208, section 6).
    ['"v=spf1 redirect=a.example"\n"v=spf1 redirect=b.example"', 'v=spf1 include:b.example redirect=a.example', `${joined}\nredirect=b.example is written as include:b.example, because a record can have only one redirect=.`],
    ['"v=spf1 redirect=_spf.a.example"\n"v=spf1 mx -all"', 'v=spf1 mx include:_spf.a.example -all', `${joined}\nredirect=_spf.a.example is written as include:_spf.a.example, because mail servers ignore redirect= next to -all.`],
    ['v=spf1 redirect=_spf.a.example\ninclude:b.example -all', 'v=spf1 include:b.example include:_spf.a.example -all', 'redirect=_spf.a.example is written as include:_spf.a.example, because mail servers ignore redirect= next to -all.'],
    ['v=spf1 redirect=a.example -all', 'v=spf1 -all', 'redirect=a.example was left out, because mail servers ignore it next to -all.'],
    ['v=spf1 exp=a.example -all\nv=spf1 exp=b.example', 'v=spf1 exp=a.example -all', `${joined}\nOnly the first of exp=a.example, exp=b.example was kept, because a record can have only one exp=.`],
    ['"v=spf1 a -all" "v=spf1 mx"', 'v=spf1 a mx -all', joined],
    // Commas and semicolons separate entries, and text behind # is a comment.
    ['include:a.example, include:b.example', 'v=spf1 include:a.example include:b.example ~all'], ['_spf.google.com, spf.protection.outlook.com', 'v=spf1 include:_spf.google.com include:spf.protection.outlook.com ~all'],
    ['192.0.2.1, 192.0.2.2;2001:db8::1', 'v=spf1 ip4:192.0.2.1 ip4:192.0.2.2 ip6:2001:db8::1 ~all'], ['v=spf1, mx, -all', 'v=spf1 mx -all'], ['exists:%{ir,}.x.example', 'v=spf1 exists:%{ir,}.x.example ~all'],
    ['include:_spf.google.com # Google', 'v=spf1 include:_spf.google.com ~all'], ['# mail\nmx', 'v=spf1 mx ~all'], ['v=spf1 mx -all # mine', 'v=spf1 mx -all'], ['v=spf1 mx ra=postmaster -all', 'v=spf1 mx ra=postmaster -all'],
    ['include: bücher.example', 'v=spf1 include:xn--bcher-kva.example ~all'], ['ip4:2001:db8::1', 'v=spf1 ip6:2001:db8::1 ~all'],
    ...[['_spf.google.com ; Google', 'include:_spf.google.com', 'Google'], ['include:a.example\nMS=ms1', 'include:a.example', 'MS=ms1'], ['include:a.example MS=ms1', 'include:a.example', 'MS=ms1'], ['mx\nip4:300.1.1.1', 'mx', 'ip4:300.1.1.1'],
      ['mx\nexample.com. IN MX 10 mail.b.example', 'mx', 'example.com. IN MX 10 mail.b.example'], ['192.0.2.1 office', 'ip4:192.0.2.1', 'office']].map(([typed, entries, left]) => [typed, `v=spf1 ${entries} ~all`, `Left out, because it does not belong to an SPF record: ${left}`]),
  ]) assert.deepEqual(await read(typed), [expected, note], typed);
  const time = await cpu(async () => { for (const typed of ['"a" '.repeat(20000), ','.repeat(30000), ',%{'.repeat(20000)]) await read(typed); });
  assert.ok(time < 3, `${time} s`);
});

// --- SSH ---
test('ssh-keygen finds the hashed hosts, also on another port', { skip: spawnSync('ssh-keygen', ['-?']).error }, async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'lk-hosts-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const key = 'ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkvzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl';
  const hosts = [['nas.local:2222', '[nas.local]:2222'], ['[nas.local]:2222', '[nas.local]:2222'], ['NAS.local:22', 'nas.local'], ['[fe80::1]:2222', '[fe80::1]:2222'], ['fe80::1', 'fe80::1'], ['192.168.1.20', '192.168.1.20']];
  for (const [typed, stored] of hosts) {
    const { text, notes = [] } = await net('known-hosts-hasher', { host: typed });
    const file = join(folder, 'known');
    writeFileSync(file, `${text} ${key}\n`);
    assert.match(spawnSync('ssh-keygen', ['-F', stored, '-f', file], { encoding: 'utf8' }).stdout, /found: line 1/, typed);
    assert.equal(notes.length, typed.toLowerCase() === stored ? 0 : 1, typed);
  }
  for (const host of ['', 'nas.local:0', 'http://nas.local', 'ada@nas.local']) await assert.rejects(net('known-hosts-hasher', { host }), Error, host);

  // A whole file, hashed by ssh-keygen itself.
  const file = join(folder, 'hashed');
  writeFileSync(file, ['a.example', 'b.example', '[c.example]:2222'].map((host) => `${host} ${key}\n`).join(''));
  execFileSync('ssh-keygen', ['-H', '-f', file], { stdio: 'ignore' });
  const { readFileSync } = await import('node:fs');
  const entry = '# hosts\n' + readFileSync(file, 'utf8') + `d.example ${key}\n`, verify = async (host) => net('known-hosts-hasher', { mode: 'Verify host', host, entry });
  for (const [host, line] of [['a.example', 2], ['b.example', 3], ['c.example:2222', 4]]) {
    const { stats, text, note } = await verify(host);
    assert.deepEqual([stats.Match, text], ['Yes', `This host matches the hashed entry on line ${line}.`]);
    assert.match(note, /not hashed there: line 5\./);
  }
  assert.equal((await verify('c.example')).text, 'This host does not match any of the 3 hashed entries.');
  await assert.rejects(net('known-hosts-hasher', { mode: 'Verify host', entry: '|1|abc|def' }), /hashed entry on line 1 is not complete/);
});

// --- Web servers and firewalls ---
test('the nginx file has names without port and path, in the form that browsers send', async () => {
  for (const id of ['nginx-generator', 'reverse-proxy-generator']) {
    for (const [domain, name, note] of [
      ['https://app.example.local/path', 'app.example.local', /^\/path was left out/], ['app.example.local:8443', 'app.example.local', /^:8443 was left out.*after listen\.$/],
      ['Bücher.example', 'xn--bcher-kva.example', /written as xn--/], ['*.bücher.example', '*.xn--bcher-kva.example', /written as/], ['[fd00::5]:8443', '[fd00::5]', /^:8443/], ['FD00:0:0::5', '[fd00::5]', /written as \[fd00::5\]/], ['https://fd00::5/path', '[fd00::5]', /^\/path was left out.*\n?.*written as/],
      ['[FD00:0:0::5]', '[fd00::5]', /written as \[fd00::5\]/], ['[fd00:0000::0005]:443', '[fd00::5]', /^:443.*\n.*written as \[fd00::5\]/], ['[fe80::1%eth0]', '[fe80::1]', /^%eth0 was left out/], ['app.example.local app.example.local:8443', 'app.example.local', /8443/],
    ]) {
      const { text, notes } = await net(id, { domain });
      assert.match(text, new RegExp(`server_name ${name.replace(/[.*[\]]/g, '\\$&')};`), domain);
      assert.ok(text.includes(`/etc/ssl/private/${name}.crt;`), domain);
      assert.match(notes.join('\n'), note, domain);
    }
    for (const domain of ['app.example.local', '_', '*.a.example .b.example', '${NAME}.example', '~^www\\d+\\.example$']) {
      const { text, notes } = await net(id, { domain });
      assert.ok(text.includes(`server_name ${domain.toLowerCase().replace('${name}', '${NAME}')};`), text);
      assert.deepEqual(notes, []);
    }
    // Requests to an IPv6 address come only to a server that listens on one.
    const listens = async (values) => (await net(id, values)).text.match(/listen [^;]*/g);
    assert.deepEqual(await listens({ domain: 'a.example fd00::5' }), ['listen 443 ssl', 'listen [::]:443 ssl']);
    assert.deepEqual(await listens({ domain: '[fd00::5]', tls: false }), ['listen 80', 'listen [::]:80']);
    assert.deepEqual(await listens({ domain: '192.0.2.4 a.example' }), ['listen 443 ssl']);
    await assert.rejects(net(id, { domain: ':8443' }), /no host name/);
    await assert.rejects(net(id, { domain: 'a:b:c' }), /not an IPv6 address/);
  }
  // Brackets stand only around an IPv6 address.
  for (const id of ['nginx-generator', 'reverse-proxy-generator', 'caddyfile-generator']) {
    for (const domain of ['[abc]', '[]', '[192.0.2.1]', '[1:2]', 'a.example [abc]:443']) await assert.rejects(net(id, { domain }), /is not an IPv6 address/, domain);
    for (const domain of ['[fd00::5', 'https://[fd00::5/x', 'fd00::5]', '[[::1]]', '[fd00::5]x']) await assert.rejects(net(id, { domain }), /is not a host name\. Write an IPv6 address in brackets/, domain);
    for (const domain of ['[fd00::5]', '[fd00::5]:8443', '[fe80::1%eth0]']) assert.match((await net(id, { domain })).text, /\[f[^\]]*\]/);
  }
  assert.match((await net('nginx-generator', { domain: '"~^www[0-9]+$"' })).text, /server_name "~\^www\[0-9\]\+\$";/);
  assert.match((await net('caddyfile-generator', { domain: '[{$IP}]' })).text, /^\[\{\$IP\}\] \{/);
  assert.match((await net('caddyfile-generator', { domain: 'app.example.local:8443' })).text, /^app\.example\.local:8443 \{/);
});
test('Compose Analyzer reads the restart rule under deploy', async () => {
  const analyze = (rest) => net('compose-analyzer', { input: `services:\n  a:\n    image: x:1\n    ports: ["127.0.0.1:80:80"]\n${rest}` });
  for (const [rest, shown] of [['    deploy:\n      restart_policy:\n        condition: on-failure\n', 'deploy: on-failure'], ['    deploy:\n      restart_policy: {}\n', 'deploy: any'], ['    restart: always\n    deploy:\n      restart_policy:\n        condition: any\n', 'always']]) {
    const { table, stats } = await analyze(rest);
    assert.deepEqual([table.rows[0][3], stats.Warnings], [shown, 0], rest);
  }
  for (const rest of ['', '    deploy:\n      replicas: 2\n', '    deploy:\n      restart_policy:\n']) assert.match((await analyze(rest)).text, /a has no restart policy/);
});
test('GitHub Actions Linter asks for the digest of an image and the commit of an action', async () => {
  const lint = async (uses) => (await net('github-actions-linter', { input: `on: push\npermissions: {}\njobs:\n  a:\n    steps:\n      - uses: ${uses}\n` })).table?.rows[0][1];
  assert.match(await lint('docker://alpine:3.20'), /^Image is not pinned to a digest\. .*@sha256:/);
  assert.equal(await lint('docker://alpine@sha256:' + 'a'.repeat(64)), undefined);
  assert.equal(await lint('actions/checkout@v4'), 'Action is not pinned to a full commit SHA.');
});
test('a text with several YAML documents is named as such, with the line', async () => {
  const input = 'services:\n  a:\n    image: x:1\n---\nservices:\n  b:\n    image: y:1';
  for (const id of ['compose-analyzer', 'alertmanager-rules-validator', 'github-actions-linter']) await assert.rejects(net(id, { input }), (error) => /several documents\. The next one starts on line 4\. Paste one of them/.test(error.message) && !/parseAllDocuments/.test(error.message), id);
  await assert.rejects(play('openapi-explorer', { input: 'paths: {}\n---\npaths: {}' }), /several documents.*line 2/);
  // After ... the next document needs no --- line.
  await assert.rejects(net('compose-analyzer', { input: 'a: 1\n...\nb: 2' }), /The next one starts on line 3\./);
  assert.equal((await net('compose-analyzer', { input: '---\nservices:\n  a:\n    image: x:1\n' })).stats.Services, 1);
});
test('the WireGuard server sends only the address of a peer to it, not its whole network', async () => {
  const allowed = async (peerSubnet) => { const text = (await Promise.all((await net('wireguard-generator', { peerSubnet })).files.map((file) => file.blob.text()))).join('\n'); return [/AllowedIPs = (.*)/.exec(text)[1], text.match(/Address = (.*)/g)[1].slice(10)]; };
  assert.deepEqual(await allowed('10.8.0.2/24'), ['10.8.0.2/32', '10.8.0.2/24']);
  assert.deepEqual(await allowed('10.8.0.2/24, fd00::2/64'), ['10.8.0.2/32, fd00::2/128', '10.8.0.2/24, fd00::2/64']);
  // A range that starts at its first address is a network behind the peer.
  assert.deepEqual(await allowed('10.8.0.2/32, 192.168.5.0/24'), ['10.8.0.2/32, 192.168.5.0/24', '10.8.0.2/32, 192.168.5.0/24']);
});
test('ufw gets the name of an application as one word', async () => {
  const rules = (await net('ufw-builder', { rules: "Nginx Full\nallow Nginx Full comment 'web'\nufw limit Apache Secure\n'Nginx HTTP'\nOpenSSH\n22/tcp\nssh comment 'my ssh'\nallow from 10.0.0.0/8 to any port 22\nin on eth0\ndeny out 25" })).text.split('\n').slice(2, 12);
  assert.deepEqual(rules, ["ufw allow 'Nginx Full'", "ufw allow 'Nginx Full' comment web", "ufw limit 'Apache Secure'", "ufw allow 'Nginx HTTP'", 'ufw allow OpenSSH', 'ufw allow 22/tcp', "ufw allow ssh comment 'my ssh'", 'ufw allow from 10.0.0.0/8 to any port 22', 'ufw allow in on eth0', 'ufw deny out 25']);
  const more = [['allow in Nginx Full', "allow in 'Nginx Full'"], ['allow log Nginx Full', "allow log 'Nginx Full'"], ['allow from 10.0.0.0/8 to any app Nginx Full', "allow from 10.0.0.0/8 to any app 'Nginx Full'"], ['allow from 10.0.0.0/8 app Open SSH to any app Nginx Full comment my web server', "allow from 10.0.0.0/8 app 'Open SSH' to any app 'Nginx Full' comment 'my web server'"],
    ['delete allow Nginx Full', "delete allow 'Nginx Full'"], ['route allow in on eth0 out on eth1', 'route allow in on eth0 out on eth1'], ['insert 1 allow in from 192.0.2.4', 'insert 1 allow in from 192.0.2.4'], ['allow proto tcp from any to any port 80,443', 'allow proto tcp from any to any port 80,443']];
  more.push(['allow 3CX Phone System', "allow '3CX Phone System'"], ['3CX Phone System comment calls', "allow '3CX Phone System' comment calls"], ['7 Days to Die', "allow '7 Days to Die'"], ['allow from any to any app 7 Days to Die', "allow from any to any app '7 Days to Die'"], ['22 tcp', 'allow 22/tcp'],
    ['allow ssh comment don\'t close', "allow ssh comment 'don’t close'"], ["ssh comment Bob's and Al's box", "allow ssh comment 'Bob’s and Al’s box'"], ['ssh comment "it\'s"', "allow ssh comment 'it’s'"], ['ssh comment my "web" box', "allow ssh comment 'my web box'"], ['ssh comment Ticket #12', "allow ssh comment 'Ticket #12'"], ["22/tcp # don't comment that", 'allow 22/tcp'],
    ['ufw app info Nginx Full', "app info 'Nginx Full'"], ['app update --add-new Nginx Full', "app update --add-new 'Nginx Full'"], ['ufw app list', 'app list']);
  const { text, notes } = await net('ufw-builder', { rules: more.map(([typed]) => typed).join('\n') });
  assert.deepEqual(text.split('\n').slice(2, 2 + more.length), more.map(([, written]) => 'ufw ' + written));
  assert.equal(notes.length, 3);
  assert.match(notes[0], /^Line 14: ufw takes no ' in a comment/);
  await assert.rejects(net('ufw-builder', { rules: "22/tcp\nallow 'Nginx" }), /^Error: Line 2: The command has an opening ' without/);
});
// Asks ufw's own parser, where this computer has it. It does not touch a firewall.
const askUfw = `import builtins, json, sys
builtins._ = str
from ufw import frontend
for words in json.load(sys.stdin):
    try:
        rule = frontend.parse_command(['ufw'] + words).data.get('rule')
        print('several ports' if rule and rule.multi and rule.protocol == 'any' else 'ok')
    except (Exception, SystemExit) as error: print(repr(error))`;
const hasUfw = spawnSync('python3', ['-W', 'ignore', '-c', 'import ufw.frontend']).status === 0;
test('ufw takes the rules that are written, and a rule that it would refuse is named with its line', async () => {
  const { shellSplit } = await import('../../src/shared/quote.js');
  const typed = [['Allow 22', 'allow 22'], ['22/TCP', 'allow 22/tcp'], ['22 tcp', 'allow 22/tcp'], ['tcp 22', 'allow 22/tcp'], ['80, 443/tcp', 'allow 80,443/tcp'], ['Deny 80 443 UDP', 'deny 80,443/udp'], ['6000-6007/udp', 'allow 6000:6007/udp'], ['ssh/TCP', 'allow ssh/tcp'],
    ['Insert 1 Deny from 10.0.0.9', 'insert 1 deny from 10.0.0.9'], ['ALLOW FROM 10.0.0.0/8 TO ANY PORT 22 PROTO TCP', 'allow from 10.0.0.0/8 to any port 22 proto tcp'], ['Sudo ufw Allow Out 53/UDP', 'allow out 53/udp'], ['allow 22 log', 'allow log 22'],
    ['allow from 10.0.0.1 to any port 80, 443/tcp', 'allow from 10.0.0.1 to any port 80,443 proto tcp'], ['22/tcp from 10.0.0.1', 'allow from 10.0.0.1 to any port 22 proto tcp'], ['Nginx Full from 10.0.0.1', "allow from 10.0.0.1 to any app 'Nginx Full'"], ['allow in on eth0 22', 'allow in on eth0 to any port 22'], ['in on eth0 ssh', 'allow in on eth0 to any port ssh'],
    ['Allow Nginx Full', "allow 'Nginx Full'"], ['Any App In Use', "allow 'Any App In Use'"], ['Log Server', "allow 'Log Server'"], ['default deny incoming', 'default deny incoming'], ['22 Comment my ssh', "allow 22 comment 'my ssh'"], ['route allow in on eth0 out on eth1', 'route allow in on eth0 out on eth1']];
  const rules = (await net('ufw-builder', { rules: typed.map(([line]) => line).join('\n') })).text.split('\n').slice(2, 2 + typed.length);
  assert.deepEqual(rules, typed.map(([, written]) => 'ufw ' + written));
  if (hasUfw) assert.deepEqual(execFileSync('python3', ['-W', 'ignore', '-c', askUfw], { input: JSON.stringify(rules.map((rule) => shellSplit(rule).slice(1))), encoding: 'utf8' }).trim().split('\n'), rules.map(() => 'ok'));
  for (const [line, message] of [['80,443', /needs a protocol for several ports\. Write 80,443\/tcp or 80,443\/udp/], ['70000', /is not a port or range/], ['22-21/tcp', /is not a port or range/], ['22/foo', /"foo" is not a protocol/], ['22 tcp ssh', /Write a remark as "comment ssh"/], ['ssh,http', /Write numbers in place of/], ['10.0.0.1', /Write "from 10\.0\.0\.1"/],
    ['allow from nas.local', /not an IPv4 address/], ['allow from 10.0.0.1 to fd00::1', /an IPv4 and an IPv6 address/], ['OpenSSH/tcp', /has its protocol already/], ['app Nginx Full', /Write "to any" in front of/], ['allow', /is missing/], ['insert 0 allow 22', /A number from 1 is missing/]]) await assert.rejects(net('ufw-builder', { rules: '22/tcp\n' + line }), (error) => error.message.startsWith('Line 2: ') && message.test(error.message), line);
});
test('a ufw line with an address, several ports or a remark is explained with a rule that ufw takes', async () => {
  const fault = (line) => net('ufw-builder', { rules: line }).then(({ text }) => text.split('\n')[2], (error) => error.message.replace('Line 1: ', ''));
  const cases = [
    ['192.168.1.10:22', /^"192\.168\.1\.10:22" is an address with a port\. Write "from 192\.168\.1\.10 to any port 22" for .* or "to 192\.168\.1\.10 port 22"/], ['[fd00::1]:22/tcp', /"from fd00::1 to any port 22 proto tcp"/], ['from 10.0.0.1:22', /Write "from 10\.0\.0\.1 to any port 22"/], ['22:80:443', /^"22:80:443" is not a port or range/], ['1:2:3', /is not a port or range/], ['1.2.3', /is not an IPv4 address/], ['10.0.0.1/33', /prefix length "33"/], ['10.0.0.0/8', /Write "from 10\.0\.0\.0\/8"/],
    ['a.b.c', /^ufw allow a\.b\.c$/], ['22/tcp 80/tcp', /^Write each port on its own line/], ['22/tcp and 80/tcp', /^Write each port on its own line/], ['22/tcp, 80/tcp', /^Write each port on its own line/], ['22 and 80', /^Write each port on its own line/], ['22 (ssh)', /^"\(ssh\)" behind the port .* "comment ssh"\.$/], ['22/tcp (my server)', /"comment my server"\.$/], ['allow 22 comment', /^The text of the remark is missing/], ['22 Comment', /^The text of the remark is missing/],
    ['22 ssh', /Write a remark as "comment ssh"\.$/], ['22 eth0', /"comment eth0"\.$/], ['22 - ssh', /"comment ssh"\.$/], ['22 SSH', /"comment SSH"\.$/], ['ssh 22/tcp', /"22\/tcp comment ssh"/], ['22/tcp on eth0', /"in on eth0 to any port 22 proto tcp"/], ['1. 22/tcp', /^ufw allow 22\/tcp$/], ['- 22/tcp', /^ufw allow 22\/tcp$/], ['7 Days to Die', /^ufw allow '7 Days to Die'$/],
    ['allow proto tcp', /Write "proto tcp from any"/], ['in on eth0 proto tcp', /^ufw allow in on eth0 proto tcp$/], ['allow imap/udp', /knows the service imap only for tcp/], ['to any port syslog proto tcp', /knows the service syslog only for udp/]];
  for (const [line, message] of cases) assert.match(await fault(line), message, line);
  // Each rule that a message advises is taken by ufw and by the tool.
  const advised = ['from 192.168.1.10 to any port 22', 'to 192.168.1.10 port 22', 'from fd00::1 to any port 22 proto tcp', '22 comment ssh', '22/tcp comment ssh', 'in on eth0 to any port 22 proto tcp', 'proto tcp from any', 'from 10.0.0.0/8'];
  for (const line of advised) assert.match(await fault(line), /^ufw allow /, line);
  if (hasUfw) assert.deepEqual(execFileSync('python3', ['-W', 'ignore', '-c', askUfw], { input: JSON.stringify(advised.map((line) => ['allow', ...line.split(' ')])), encoding: 'utf8' }).trim().split('\n'), advised.map(() => 'ok'));
  const { notes } = await net('ufw-builder', { rules: "443 Webserver\n'443 Webserver'\nssh/udp\nntp/tcp\n7 Days to Die\nssh/tcp" });
  assert.deepEqual(notes.map((note) => note.slice(0, 7)), ['Line 1:', 'Line 3:', 'Line 4:']);
  assert.match(notes[0], /read as the name of an application\. For port 443 write "443 comment Webserver"/);
  assert.match(notes[1], /ssh only for tcp.*The number of the port works everywhere/);
  const { readUfwRule } = await import('../../src/shared/ufw.js');
  const time = await cpu(() => { for (const line of ['22 a' + ')'.repeat(100000) + 'x', 'a.'.repeat(40000) + ':22', '1:'.repeat(40000) + '1', '22 ' + 'x '.repeat(40000), 'ssh '.repeat(40000)]) assert.throws(() => readUfwRule(line)); });
  assert.ok(time < 3, `${time} s`);
});
test('a Caddy site gets an IPv6 address in brackets, and a name with several : is refused', async () => {
  for (const id of ['caddyfile-generator', 'reverse-proxy-generator']) {
    const first = (domain) => net(id, { server: 'Caddy', domain }).then(({ text, notes }) => [text.split('\n')[0], notes.length]);
    for (const [typed, written, notes = 0] of [['fd00::5', '[fd00::5] {', 1], ['FD00:0::5, app.example.com', '[fd00::5], app.example.com {', 1], ['http://fd00::5/', '[fd00::5] {', 1], ['[fd00::5]:8443', '[fd00::5]:8443 {'], ['app.example.com:8443', 'app.example.com:8443 {'], [':8443', ':8443 {'], ['{$HOST:localhost}:{$PORT}', '{$HOST:localhost}:{$PORT} {'], ['{env.A}:{env.B}:1', '{env.A}:{env.B}:1 {'], ['*.example.com', '*.example.com {']]) assert.deepEqual(await first(typed), [written, notes], typed);
    for (const typed of ['a:b:c', 'app:99999', 'app.example.com:x', 'fe80::1%eth0']) await assert.rejects(first(typed), (error) => error.message.includes(`"${typed}"`), typed);
  }
});

// --- Requests ---
const curl = (command) => new Promise((done, failed) => execFile('sh', ['-c', command.replaceAll('curl', 'curl -sS --max-time 20')], { timeout: 60000 }, (error, stdout, stderr) => error ? failed(new Error(stderr || error.message)) : done(stdout)));
const listen = async (t) => {
  const seen = [], server = createServer((request, response) => { let body = ''; request.setEncoding('latin1').on('data', (part) => { body += part; }).on('end', () => { seen.push({ method: request.method, url: request.url, type: request.headers['content-type'] ?? '', body }); response.end('ok'); }); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => server.close());
  return { seen, origin: `http://127.0.0.1:${server.address().port}` };
};
test('the curl command sends one request to the address as typed', { skip: !has('curl') }, async (t) => {
  const { seen, origin } = await listen(t);
  const paths = ['/?filter[name]=x', '/?q={id}', '/?r=[1-3]', '/?x={a,b}', '/a?b=1&c=$HOME'];
  for (const path of [...paths, '/a b?c=d e']) await curl((await dev('curl-generator', { url: origin + path })).text);
  assert.deepEqual(seen.map(({ url }) => url), [...paths, '/a%20b?c=d%20e']);
  assert.equal((await dev('curl-generator', { url: 'http://h/a?b=1' })).text, "curl -X GET 'http://h/a?b=1'");
});
test('an OpenAPI operation that takes a form or a file gets a command that sends one', { skip: !has('curl') }, async (t) => {
  const { seen, origin } = await listen(t), folder = mkdtempSync(join(tmpdir(), 'lk-openapi-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const send = async (spec) => {
    const { text } = await play('openapi-explorer', { input: JSON.stringify(spec), mode: 'cURL snippets' });
    writeFileSync(join(folder, 'photo.txt'), 'PICTURE');
    await curl(text.replace(/@<\w+>/g, '@' + join(folder, 'photo.txt')));
    return { ...seen.pop(), text };
  };
  const host = origin.slice(7), swagger = (parameters, more) => ({ swagger: '2.0', host, paths: { '/login': { post: { parameters, ...more } } } });
  const login = await send(swagger([{ in: 'formData', name: 'user', type: 'string' }, { in: 'formData', name: 'a&b', type: 'string' }], { consumes: ['application/x-www-form-urlencoded'] }));
  assert.deepEqual([login.type, Object.fromEntries(new URLSearchParams(login.body))], ['application/x-www-form-urlencoded', { user: '<user>', 'a&b': '<a&b>' }]);
  const upload = await send(swagger([{ in: 'formData', name: 'user', type: 'string' }, { in: 'formData', name: 'photo', type: 'file' }]));
  assert.match(upload.type, /^multipart\/form-data; boundary=/);
  assert.match(upload.body, /name="user"\r\n\r\n<user>\r\n[^]*name="photo"; filename="photo\.txt"[^]*PICTURE/);
  const open = (content, more) => ({ openapi: '3.0.3', servers: [{ url: origin }], paths: { '/upload': { post: { requestBody: { content } } } }, ...more });
  const form = await send(open({ 'multipart/form-data': { schema: { $ref: '#/components/schemas/F' } } }, { components: { schemas: { F: { type: 'object', properties: { title: { type: 'string' }, photos: { type: 'array', items: { type: 'string', format: 'binary' } } } } } } }));
  assert.match(form.body, /name="title"\r\n\r\n<title>\r\n[^]*name="photos"; filename=[^]*PICTURE/);
  const xml = await send(open({ 'application/xml': {} }));
  assert.deepEqual([xml.type, xml.body], ['application/xml', '<body>']);
  const binary = await send(open({ 'application/octet-stream': {} }));
  assert.deepEqual([binary.type, binary.body], ['application/octet-stream', 'PICTURE']);
  for (const content of [{ 'application/json': {} }, { 'multipart/form-data': {}, 'application/json': {} }, { '*/*': {} }, undefined]) {
    const json = await send(open(content));
    assert.deepEqual([json.type, json.body], ['application/json', '{"example": true}']);
    assert.match(json.text, /-H "Content-Type: application\/json" \\\n {2}-d '\{"example": true\}'/);
  }
  assert.equal((await send(open({ 'application/vnd.api+json': {} }))).type, 'application/vnd.api+json');

  const { item } = JSON.parse((await play('openapi-explorer', { input: JSON.stringify(swagger([{ in: 'formData', name: 'user' }, { in: 'formData', name: 'photo', type: 'file' }])), mode: 'Postman collection' })).text);
  assert.deepEqual([item[0].request.header, item[0].request.body], [[], { mode: 'formdata', formdata: [{ key: 'user', value: '', type: 'text' }, { key: 'photo', type: 'file', src: [] }] }]);
});
test('headers, cURL commands and HAR files are never stored, and a result with login data is marked', async () => {
  const { isSecret } = await import('../../src/shared/fields.js');
  for (const [tools, id, field] of [...['curl-generator', 'fetch-generator', 'axios-generator', 'httpie-generator'].map((id) => [developer, id, 'headers']), [developer, 'curl-converter', 'input'], [developer, 'har-viewer', 'input'], [playgrounds, 'http-client', 'headers']]) assert.ok(isSecret(tools[id].fields.find((entry) => entry.id === field)), id);
  const request = { url: 'http://h/' };
  for (const id of ['curl-generator', 'fetch-generator', 'axios-generator', 'httpie-generator']) {
    for (const headers of ['Authorization: Bearer x', 'Accept: a/b\nCookie: a=b', 'X-Api-Key: 1']) assert.equal((await dev(id, { ...request, headers })).secret, true, id + headers);
    assert.ok(!(await dev(id, { ...request, headers: 'Accept: a/b' })).secret, id);
  }
  assert.equal((await dev('curl-converter', { input: 'curl -u ada:pw http://h/' })).secret, true);
  assert.ok(!(await dev('curl-converter', { input: 'curl http://h/' })).secret);
});
test('a recipe with login data in one of its steps ends in a result that is marked', async () => {
  const { runSteps } = await import('../../src/shared/recipes.js');
  const step = (output) => ({ name: 'S', fields: [{ id: 'input', type: 'textarea', value: '' }], run: () => output });
  const tools = { login: step({ text: 'a', secret: true }), text: step('b'), figures: step({ stats: { A: 1 } }) };
  const run = (...ids) => runSteps(ids.map((id) => ({ id, values: {} })), { text: 'x' }, { find: (id) => tools[id], accepts: () => true });
  assert.deepEqual(await run('login', 'text'), { text: 'b', secret: true });
  assert.deepEqual(await run('login', 'figures'), { stats: { A: 1 }, secret: true });
  assert.equal(await run('text', 'text'), 'b');
});
test('Cookie Inspector reads lines with their header name, also inside a whole response', async () => {
  const names = async (input) => (await dev('cookie-inspector', { input })).table.rows.map((row) => row[0]);
  assert.deepEqual(await names('Set-Cookie: a=b; Secure\nset-cookie:c=d\ne=f:g; Path=/'), ['a', 'c', 'e']);
  assert.deepEqual(await names('HTTP/1.1 200 OK\nContent-Type: text/html; charset=utf-8\nSet-Cookie: a=b\nX-Empty:\n'), ['a']);
  assert.deepEqual(await names('> GET / HTTP/1.1\n* Connected\n< HTTP/2 200\n< set-cookie: a=b\n< date: x\n'), ['a']);
  // The page behind the headers is no cookie. A list of plain cookies may have empty lines.
  assert.deepEqual(await names('HTTP/2 200\nset-cookie: a=b\n\n<html>\nx=1</html>'), ['a']);
  assert.deepEqual(await names('> GET / HTTP/1.1\n> \n< HTTP/1.1 302 Found\n< Set-Cookie: a=b\n< \n{ [5 bytes data]\n< HTTP/1.1 200 OK\n< Set-Cookie: c=d\n< \n<p>x=1'), ['a', 'c']);
  assert.deepEqual(await names('a=b\n\nc=d'), ['a', 'c']);
  assert.deepEqual(await names('Set-Cookie: a=b\n\nc=d'), ['a', 'c']);
  // Headers without the first line of the response: a line of the page is read only when it looks like a cookie.
  for (const page of ['<p class="x">hi</p>', '{"a":"x=1"}', '<!doctype html>\n<p a=1>\n</html>', '  "x=1"\n[1]\nHello world', '{\n  "a": "b=c"\n}']) for (const head of ['Set-Cookie: a=b\nContent-Type: text/html', 'Date: x\nSet-Cookie: a=b; Path=/', '< Set-Cookie: a=b\n< Date: x']) assert.deepEqual(await names(`${head}\n\n${page}`), ['a'], page);
  assert.deepEqual(await names('Content-Type: text/html\nSet-Cookie: a=b\n\nc=d; Path=/\n<p x=1>'), ['a', 'c']);
  assert.deepEqual(await names('HTTP/1.1 200 Connection established\n\nHTTP/1.1 200 OK\nset-cookie: a=b\n\nx=1'), ['a']);
  await assert.rejects(names('HTTP/1.1 200 OK\nContent-Type: text/html\n\n<p class="x">hi</p>'), /No cookies were found/);
  await assert.rejects(names('Content-Type: text/html'), /No cookies were found/);
});
test('Base64 in a data: address may write its last characters as %3D', async () => {
  const { fromBase64 } = await import('../../src/tools/schema.js');
  const read = (input) => new TextDecoder().decode(fromBase64(input));
  for (const input of ['data:text/plain;base64,SGk%3D', 'DATA:text/plain;base64,SGk=', 'data:;base64,SGk%3d', 'SGk=', ' SGk ']) assert.equal(read(input), 'Hi', input);
  assert.deepEqual([...fromBase64('data:x;base64,%2B%2f-_')], [...Buffer.from('+/+/', 'base64')]);
  assert.throws(() => read('SGk%3D'));
  assert.equal((await dev('base64-decode', { input: 'data:text/plain;base64,SGk%3D' })).text, 'Hi');
  const { files } = await runTool((await load('textkit'))['base64-file-converter'], { mode: 'Base64 to File', input: 'Data:text/plain;base64,SGk%3D' });
  assert.equal(await files[0].blob.text(), 'Hi');
});

// --- Playgrounds ---
test('a script is prepared in a time that grows with its length, and typedCode() gives it back', async () => {
  const { editScript, typedCode } = await import('../../src/shared/script-guard.js');
  const options = { guard: '__guard', place: '__place' };
  const code = (count) => Array.from({ length: count }, (_, i) => `function f${i}(a){return a+${i}}`).join('\n');
  for (let i = 0; i < 3; i++) await editScript(code(4000), options);
  const short = await cpu(() => editScript(code(4000), options)), long = await cpu(() => editScript(code(32000), options));
  // Eight times the length. When the time grew with its square, it took more than 20 times as long.
  assert.ok(long < short * 15, `${short} s and ${long} s`);
  assert.equal(typedCode(await editScript(code(200), options)), code(200));
  for (const source of ['const a = 4 /location.x/ 2', 'for (const x of [1]) /a/.test(x)', 'x => /b/', 'const f = () => 1 /(() => 2)()', 'while (0) for (;0;) if (1) /a/;', 'async function f() { for (const a of /x/[Symbol.matchAll]("x")) yield_(a) }\nfunction yield_() {}']) {
    const made = await editScript(source, options);
    assert.equal(typedCode(made), source, source);
    new Function(made);
  }
});
test('JavaScript Playground names a line of the typed script, or none, for errors in its own functions', async () => {
  const answers = [];
  globalThis.self = { postMessage: (answer) => { if (!answer.part) answers.shift()(answer); } };
  await import('../../src/tools/script-worker.js');
  const error = async (code) => (await new Promise((done) => { answers.push(done); self.onmessage({ data: { code } }); })).error;
  for (const last of ['const r = Promise.all(5);', 'setInterval("tick()", 5)', 'setTimeout(undefined, 1000)', 'console.log("%d", Symbol("a"))', 'null.x', 'JSON.parse("{")']) assert.match(await error('const a = 1;\n' + last), /^Uncaught (?!.*\(line (?!2\)))/s, last);
  assert.match(await error('const a = 1;\nconst r = Promise.all(5);'), /\(line 2\)$/);
  assert.match(await error('const a = 1;\nsetInterval("tick()", 5)'), /has to be a function\. \(line 2\)$/);
});
