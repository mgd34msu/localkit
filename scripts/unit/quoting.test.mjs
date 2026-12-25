import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { parseEnv } from 'node:util';
import { parse } from 'yaml';
import { composeFile, composePort, dockerOptions, readDockerRun } from '../../src/shared/docker.js';
import { composeQuote, envQuote, pathWord, pathWords, readCommand, shellQuote, shellPath, shellSingle, shellSplit, sshQuote, sshUnquote, systemdEnvironment, systemdText, typed, unquoted, wildcards, yamlQuote, yamlString, zoneText } from '../../src/shared/quote.js';
import { formatHostPort, readAddress, readCidr, readCron, readHostPort, readIPv4, readIPv6, readPort } from '../../src/shared/readers.js';
import { tools as developer } from '../../src/tools/developer.js';
import { tools as homelab } from '../../src/tools/homelab.js';
import { tools as textkit } from '../../src/tools/textkit.js';
import { assertEven, processorTime } from './processor-time.mjs';

const awkward = ['', ' ', 'plain', 'a b', "it's", '"', '\\', '$HOME', '`id`', '$(id)', 'a&b;c|d', '(x)', '<y>', '*', '?', '[a]', '{a,b}', '~', '~/x', '#x', '!x', 'line1\nline2', 'é 😀', '-x', '=', '\t', "a'b\"c\\d$e"];
const noBash = spawnSync('bash', ['-c', 'true']).status !== 0;
const through = script => spawnSync('bash', ['--norc', '-c', script], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/home/me', LC_ALL: 'C.UTF-8' } }).stdout.split('\0').slice(0, -1);

test('LK-565 shell quoting returns every value through bash', { skip: noBash }, () => {
  assert.deepEqual(through("printf '%s\\0' " + awkward.map(shellQuote).join(' ')), awkward);
  assert.deepEqual(through("printf '%s\\0' " + awkward.map(shellSingle).join(' ')), awkward);
  assert.equal(shellQuote('TZ=Europe/Berlin'), 'TZ=Europe/Berlin');
});
test('LK-194 paths keep a leading home folder', { skip: noBash }, () => {
  assert.deepEqual(through("printf '%s\\0' " + ['~/My Documents/', '$HOME/a b', '~/x', '/a/~/b', '/a/$HOME'].map(shellPath).join(' ')), ['/home/me/My Documents/', '/home/me/a b', '/home/me/x', '/a/~/b', '/a/$HOME']);
});
test('LK-159 LK-180 commands are split like bash splits them', { skip: noBash }, () => {
  for (const line of ['a "b c" d', "a 'b\\' c", 'a \\"b\\" c\\ d', 'a "x\\"y\\\\z\\$\\q"', "a $'l1\\nl2\\t\\x41\\101\\u00e9\\'q' z", "a '' \"\" b", 'a \\\n b \\\n\tc', "a 'it'\\''s'", 'a b"c"\'d\'e', 'a "x\\\ny"', 'a b#c # comment', 'a {} [x] = %'])
    assert.deepEqual(readCommand(line).words, through("a() { printf '%s\\0' a \"$@\"; }; " + line), line);
});
test('commands end at an operator or line break', () => {
  assert.deepEqual(readCommand('a b && c d'), { words: ['a', 'b'], rest: '&& c d', variables: [], redirects: [] });
  assert.deepEqual(readCommand('a b 2> log'), { words: ['a', 'b'], rest: '', variables: [], redirects: ['2> log'] });
  assert.deepEqual(readCommand('a b\nc d').words, ['a', 'b']);
  assert.deepEqual(readCommand('a\n  --b c').words, ['a', '--b', 'c']);
  assert.deepEqual(readCommand('a \\\r\n b').words, ['a', 'b']);
  assert.deepEqual(readCommand('curl http://x/?a=1&b=2').words, ['curl', 'http://x/?a=1&b=2']);
  assert.deepEqual(readCommand('a "$X" $(id -u) \'$Y\'').variables, ['$X', '$(id -u)']);
  assert.deepEqual(shellSplit('--label a&b --env "c;d"\n-x'), ['--label', 'a&b', '--env', 'c;d', '-x']);
  for (const line of ['a "b', "a 'b", "a $'b", 'a $(b', 'a `b']) assert.throws(() => readCommand(line), /without a closing one/);
});
test('LK-252 redirects are left out of the words and never stop the reading', { skip: noBash }, () => {
  for (const line of ['a \\2>/dev/null b', 'a <&0 \\2>/dev/null', 'a b </dev/null >/dev/null 2>&1 c', 'a b 2>/dev/null c', 'a b >/dev/null 2>&1 d', 'a b2>/dev/null c', "a '2'>/dev/null", 'a &>/dev/null b', 'a </dev/null b', 'a <<<"x y" b', 'a 12>/dev/null b', 'a >/dev/null>/dev/null b', 'a 2>&- b', 'a b <<E c\nE2 "\n x\nE\n', 'a <<-"E F" b\n\tq\'\n\tE F\n'])
    assert.deepEqual(readCommand(line).words, through("a() { printf '%s\\0' a \"$@\" >&9; }; exec 9>&1; " + line), line);
  assert.deepEqual(readCommand('a <(b "c)") >$LOG', { variables: false }), { words: ['a', '<(b "c)")'], rest: '', variables: ['<(b "c)")'], redirects: ['>$LOG'] });
  assert.equal(shellQuote(readCommand('a <(b c)', { variables: true }).words[1]), '<(b c)');
  for (const [line, redirects] of [['a <input >output', ['<input', '>output']], ['a<y 2>&1 1b', ['<y', '2>&1']]]) { const read = readCommand(line); assert.deepEqual([read.words, read.redirects], [line.endsWith('1b') ? ['a', '1b'] : ['a'], redirects]); }
  assert.deepEqual(readCommand('a -e T=<your token> <name>').words, ['a', '-e', 'T=<your token>', '<name>']);
});
test('LK-252 a docker run command is found after other commands', () => {
  for (const [before, others] of [
    ['docker rm -f web 2>/dev/null; ', ['docker rm -f web 2>/dev/null']], ['docker rm -f web 2>/dev/null\n', ['docker rm -f web 2>/dev/null']],
    ['docker rm -f web >/dev/null 2>&1 || true\n', ['docker rm -f web >/dev/null 2>&1', 'true']], ['cd /srv && ', ['cd /srv']], ['mkdir -p /srv/data\nexport TAG=1\n', ['mkdir -p /srv/data', 'export TAG=1']],
    ['cat > .env <<EOF\nA="it\nEOF\n', ['cat > .env <<EOF\nA="it\nEOF']],
  ]) for (const loose of [true, false]) {
    const run = readDockerRun(before + 'docker run -d --name web nginx 2>&1 | tee log', { loose });
    assert.deepEqual([run.image, run.command, run.others], ['nginx', [], [...others, '2>&1 | tee log']], before);
  }
  for (const text of ['-d --name web nginx', 'run -d nginx', '-d # x\n nginx', 'nginx']) { assert.equal(readDockerRun(text, { loose: true }).image, 'nginx', text); assert.equal(readDockerRun(text), null); }
  assert.equal(readDockerRun('cd /srv\ndocker ps', { loose: true }), null);
  for (const line of ['# start\ndocker run -d # detached\n  nginx', 'docker run -d # a\r\n --name x # b\r\n\r\nnginx\r\n']) assert.equal(readDockerRun(line, { loose: true }).image, 'nginx', line);
});
test('LK-252 docker is found after a prompt and after other words of the same command', () => {
  const nginx = 'docker run -d --name web nginx';
  for (const text of [`root@nas:~# ${nginx}`, `user@host:~$ ${nginx}`, `[root@nas ~]# ${nginx}`, `root@nas:~ # ${nginx}`, `# ${nginx}`, `~/srv $ sudo ${nginx}`, `(venv) me@box:~$ ${nginx}`, `me@box ~> ${nginx}`, `\u279c  ~ ${nginx}`, `PS C:\\Users\\me> ${nginx}`, `C:\\Users\\me>${nginx}`, `exec ${nginx}`, `time -p ${nginx}`, `nohup ${nginx} &`, `doas -u root ${nginx}`, `sudo -u docker ${nginx}`, `env -u X ${nginx}`, `nice -n 10 ${nginx}`, `{ ${nginx}; }`, `(${nginx})`, `ID=$(${nginx})`, `ExecStart=/usr/bin/${nginx}`, '$ docker run -d \\\n>   --name web \\\n>   nginx', 'PS> docker run -d `\n>>   --name web `\n>>   nginx'])
    for (const loose of [true, false]) {
      const run = readDockerRun(text, { loose });
      assert.deepEqual([run.image, run.command, run.options.map(option => option.name), run.others], ['nginx', [], ['detach', 'name'], []], text);
    }
  for (const [text, others] of [[`if ! docker ps; then ${nginx}; fi`, ['if ! docker ps']], [`(cd /srv && ${nginx}) && echo ok`, ['cd /srv', '&& echo ok']], [`ssh nas ${nginx}`, ['ssh nas']], [`ssh nas '${nginx}'`, ['ssh nas']], [`A=1 ${nginx}`, ['A=1']], [`alias web='${nginx}'`, ['alias']],
    [`echo docker run starts\n${nginx}`, ['echo docker run starts']], [`echo "Don't docker run x now"; ${nginx}`, ['echo "Don\'t docker run x now"']], [`docker pull nginx\n# ${nginx}`, ['docker pull nginx']], [`${nginx} \\\n > log`, ['> log']]]) {
    const run = readDockerRun(text, { loose: true });
    assert.deepEqual([run.image, run.others], ['nginx', others], text);
  }
  for (const text of ['docker ps', 'echo "docker run"', 'docker compose run web', 'docker']) assert.equal(readDockerRun(text, { loose: true }), null, text);
  for (const text of ['-d docker', '-d --name docker img docker run x', '-d img sh -c "docker run x"']) assert.equal(readDockerRun(text, { loose: true }).image, text.includes('img') ? 'img' : 'docker', text);
  assert.deepEqual(readDockerRun('docker run -l a=Host(x) -e B=(b) nginx').options.map(option => option.value), ['a=Host(x)', 'B=(b)']);
  const start = processorTime();
  for (const text of ['docker '.repeat(2e4), 'C:\\a'.repeat(3e4), '<a' + ' '.repeat(1e5), 'a{' + ','.repeat(1e5), 'x docker run '.repeat(5e3)]) try { readDockerRun(text, { loose: true }); readCommand(text, { globs: wildcards }); } catch (error) { assert.match(error.message, /needs a value/); }
  assert.ok(processorTime() - start < 15000, 'long texts take too long');
});
test('LK-252 Windows paths keep their backslashes', () => {
  const read = text => readCommand(text).words;
  for (const word of ['C:\\Users\\me\\data:/data', 'P=C:\\x', 'type=bind,source=C:\\data,target=/d', 'C:\\:/c', 'c:/a\\b', 'D:\\\u00dcber\\_x', '.\\a:/x', '..\\a\\b:/x', '%cd%\\a:/x', '$PWD\\a:/x', '${PWD}\\a:/x', '$env:USERPROFILE\\a:/x', '\\\\.\\pipe\\docker_engine:\\\\.\\pipe\\docker_engine', '\\\\srv\\share\\x']) {
    assert.deepEqual(read(`a -v ${word} b`), ['a', '-v', word, 'b']);
    assert.deepEqual(shellSplit(`-v ${word}`), ['-v', word]);
    assert.deepEqual(readDockerRun(`docker run -v ${word} b`).options.map(option => typed(option.value)), [word]);
  }
  for (const [text, word] of [['C:\\\\a\\\\b', 'C:\\a\\b'], ['C:\\\\Program\\ Files', 'C:\\Program Files'], ['C:/My\\ Files/x', 'C:/My Files/x'], ['/c/My\\ Files', '/c/My Files'], ['a\\b', 'ab'], ['abc:\\x', 'abc:x'], ['a\\ b', 'a b']]) assert.deepEqual(read(`a ${text}`), ['a', word]);
  for (const mark of ['`', '^']) assert.deepEqual(read(`a -v \\srv\\x:/x ${mark}\r\n "P=\\\\srv\\y" "J={\\"a\\":1}" ${mark}\n b`), ['a', '-v', '\\srv\\x:/x', 'P=\\\\srv\\y', 'J={"a":1}', 'b']);
  assert.deepEqual(compose('-v C:\\Users\\me:/data img').services.s.volumes, ['C:\\Users\\me:/data']);
  assert.equal(compose('-v C:\\Users\\me:/data img').volumes, undefined);
});
test('LK-252 a Windows path may end with a backslash', () => {
  const read = (text, options) => readCommand(text, options).words;
  for (const path of ['C:\\', 'C:\\app\\', 'P=C:\\', '\\\\srv\\share\\', '.\\', '%CD%\\', '.\\a\\']) {
    for (const end of ['', ' ', ' -p 80:80 b', ' \\\n b', ' `\n -p C:\\x\\ `\n b', ' ^\r\n b']) {
      const rest = end.replace(/\\\n|`\n|\^\r\n/g, '').split(' ').filter(Boolean);
      assert.deepEqual(read(`a -w ${path}${end}`), ['a', '-w', path, ...rest], path + end);
      assert.deepEqual(shellSplit(`-w ${path}${end}`), ['-w', path, ...rest], path + end);
      if (/^\w/.test(path)) assert.deepEqual(read(`a -w "${path}"${end}`), ['a', '-w', path, ...rest], path + end);
    }
  }
  assert.deepEqual(read('a C:\\Program\\ Files'), ['a', 'C:\\Program\\', 'Files']); // No shell reads this as one path.
  assert.deepEqual(read('a -w C:\\app\\\n  -p 1 \\\n  b'), ['a', '-w', 'C:\\app\\', '-p', '1', 'b']);
  assert.deepEqual(read('a C:\\app\\\nb').length, 2);
  assert.equal(readCommand('a C:\\app\\&& b').rest, '&& b');
  assert.deepEqual(read('a -w $PWD\\\n b'), ['a', '-w', '$PWD', 'b']);
  assert.deepEqual(read('a -v "C:\\my data\\":/x C:\\(x)\\y'), ['a', '-v', 'C:\\my data\\:/x', 'C:\\(x)\\y']);
  const { image, options, command } = readDockerRun('docker run -d -w C:\\app\\ -e D=C:\\ nginx cmd /c dir C:\\');
  assert.deepEqual([image, options.map(option => option.value), command], ['nginx', [true, 'C:\\app\\', 'D=C:\\'], ['cmd', '/c', 'dir', 'C:\\']]);
});
test('LK-159 a ` or ^ at a line end inside quotes does not make a command one for Windows', { skip: noBash }, async () => {
  const body = 'Run `npm test`\nit\'s "done" \\ ok^\nend', { text: given } = await developer['curl-generator'].run({ url: 'http://e.com/', method: 'POST', headers: '', body });
  for (const line of [given.replace(/^curl/, 'a'), "a -e N=My\\ App -e 'M=Use `help`\nfor more' b", "a x?a=1\\&b=2 -d 'Use `make`\nthen go'", 'a "x^\ny" \\& "\\$z\\\\"', "a 'x`\n' \\\n  b\\ c 'y^\n'"])
    assert.deepEqual(readCommand(line).words, through("a() { printf '%s\\0' a \"$@\"; }; " + line), line);
  assert.deepEqual(readCommand("a 'it'\\''s' `\n b\\c").words, ['a', "it's", 'b\\c']);
  assert.deepEqual(readCommand('a `b c`\n').words, ['a', '$(b c)']);
  assert.deepEqual(readCommand("a -e 'M=Use `x`\ny' `\n -v \\srv\\x:/x `\n b").words, ['a', '-e', 'M=Use `x`\ny', '-v', '\\srv\\x:/x', 'b']);
});
test('LK-252 any text is read to its end', () => {
  const bits = ['docker', 'run', ' ', ' ', '\n', '\r\n', '2', '>', '<', '&', ';', '|', '(', ')', '^', '`', '\\', '"', "'", '$', '{', '#', '-d', 'nginx', '<<E', 'E', '~', '[', '*', '^"'];
  let seed = 7;
  const next = count => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % count;
  for (let i = 0; i < 20000; i++) {
    const text = Array.from({ length: 1 + next(14) }, () => bits[next(bits.length)]).join('');
    for (const read of [() => readDockerRun(text, { loose: true }), () => readCommand(text, { cmd: true })]) try { read(); } catch (error) { assert.match(error.message, /^The command has an opening|needs a value after it/, text); }
  }
});
test('LK-159 commands for the Windows command prompt', () => {
  const read = text => readCommand(text, { cmd: true }).words;
  assert.deepEqual(read('curl ^"http://a/p?a=1^&b=^%^20^" ^\n  -H ^"accept: */*^" ^\r\n  --data-raw ^"^{^\\^"a^\\^":1^}^\n\nx^"'), ['curl', 'http://a/p?a=1&b=%20', '-H', 'accept: */*', '--data-raw', '{"a":1}\nx']);
  assert.deepEqual(read('curl http://a/?a=1^&b=2 -d "x^y"'), ['curl', 'http://a/?a=1&b=2', '-d', 'x^y']);
  assert.deepEqual(read('curl ^\n^"http://a^" ^"b^\\^\\^"'), ['curl', 'http://a', 'b\\']);
  assert.deepEqual(readCommand('curl ^"http://a^" & curl ^"http://b^"', { cmd: true }).rest, '& curl ^"http://b^"');
  assert.deepEqual(read('curl -d \'{"op":"a ^& ^"}\' "http://a"'), ['curl', '-d', '{"op":"a ^& ^"}', 'http://a']);
  assert.throws(() => read('curl ^"http://a'), /without a closing one/);
});
test('LK-194 LK-538 a path that is already quoted for a shell keeps its meaning', () => {
  for (const [value, quoted] of [['"/a/My Documents/"', "'/a/My Documents/'"], ["'../my dir'", "'../my dir'"], ['/a/"b c"/d', "'/a/b c/d'"], ['/a/b\\ c', "'/a/b c'"], ['"~/b c"', "~/'b c'"], ['"$HOME/b c"', "\"$HOME\"'/b c'"], ["/it's", "'/it'\\''s'"], ["/Rock 'n' Roll", "'/Rock '\\''n'\\'' Roll'"], ['C:\\Users\\x', "'C:\\Users\\x'"], ['/a/*.jpg', "'/a/*.jpg'"]]) assert.equal(shellPath(value), quoted, value);
  const words = value => pathWords(value, { globs: wildcards }).map(shellQuote).join(' ');
  for (const [value, quoted] of [['/a b/*.jpg', "'/a b/'*.jpg"], ['"/a b/"?.jpg', "'/a b/'?.jpg"], ['"/a b/*.jpg"', "'/a b/*.jpg'"], ['/a/[0-9]/{b,c}', '/a/[0-9]/{b,c}'], ['/a/[b c]', "'/a/[b c]'"], ['"/a b/" \'/c\'', "'/a b/' /c"]]) assert.equal(words(value), quoted, value);
  assert.deepEqual(['"a b"', "'a'", '"a" "b"', "it's"].map(unquoted), ['a b', 'a', '"a" "b"', "it's"]);
});
test('shell variables survive quoting', () => {
  const [, volume, value] = readCommand('a "$PWD/my dir":/x \'a$b\'', { variables: true }).words;
  assert.equal(shellQuote(volume), '"$PWD"\'/my dir:/x\'');
  assert.equal(composeQuote(volume), '"${PWD}/my dir:/x"');
  assert.equal(composeQuote(value), '"a$$b"');
  assert.equal(composeQuote(pathWord('~/a:/b')), '"~/a:/b"');
  assert.equal(typed(volume), '$PWD/my dir:/x');
});
test('YAML values come back as the same text', () => {
  const values = [...awkward, 'yes', 'No', 'null', '1', '1.5', '1e3', '0x1F', '2222:22', '2024-01-02', '.inf', 'a: b', 'a:', '- x', '---', 'y', '<<', '\u0085', '\ufeff'];
  const text = values.map(value => `- ${yamlQuote(value)}\n- ${yamlString(value)}\n`).join('');
  for (const version of ['1.1', '1.2']) assert.deepEqual(parse(text, { version }), values.flatMap(value => [value, value]));
  assert.equal(yamlQuote('nginx:latest'), 'nginx:latest');
});
test('LK-572 .env values come back through the reader of Node.js', () => {
  for (const value of ['abc #def', '  x  ', 'line1\nADMIN=true', '{"a":1}', "it's", 'pa$word', 'C:\\dir', '#a', 'plain text']) assert.equal(parseEnv(`K=${envQuote(value)}\nZ=1`).K, value);
  assert.equal(envQuote('postgres://localhost/app'), 'postgres://localhost/app');
  assert.equal(envQuote(`it's "$x"`), `"it's \\"\\$x\\""`);
});
test('LK-575 environment lines for systemd', () => {
  assert.equal(systemdEnvironment('GREETING=hello world'), '"GREETING=hello world"');
  assert.equal(systemdEnvironment('A="b \\"c\\""'), '"A=b \\"c\\""');
  assert.equal(systemdEnvironment("P='50%n'"), 'P=50%%n');
  assert.equal(systemdEnvironment('NODE_ENV=production'), 'NODE_ENV=production');
  for (const [line, written] of [['"A=1" "B=2 3"', 'A=1 "B=2 3"'], ['A="x y" b=\'z\'', '"A=x y" b=z'], ['A=1 B=2', 'A=1 B=2'], ['DSN=host=db port=5432', '"DSN=host=db port=5432"'], ['A="a" and "b"', '"A=\\"a\\" and \\"b\\""'], ['A="a\\tb\\\\"', '"A=a\\tb\\\\"'], ["A=it's", '"A=it\'s"']]) assert.equal(systemdEnvironment(line), written, line);
  assert.throws(() => systemdEnvironment('HELLO'), /KEY=value/);
  assert.equal(systemdText('100% of %h'), '100%% of %h');
});
test('LK-581 ssh_config values', () => {
  assert.equal(sshQuote('~/My Keys/id'), '"~/My Keys/id"');
  assert.equal(sshQuote('DOMAIN\\user'), 'DOMAIN\\user');
  for (const value of ['a b', 'a "b" c', '/k\\\\x y', '']) assert.equal(sshUnquote(sshQuote(value)), value);
  assert.deepEqual(["'a b'", 'a\\ b', 'DOMAIN\\user'].map(sshUnquote), ['a b', 'a b', 'DOMAIN\\user']);
});
test('LK-581 options that ssh reads as a whole line keep their quotes', async () => {
  const written = { proxycommand: `sh -c "nc \\"%h\\" 22" 'x\\\\y'`, remotecommand: '"tmux new -A -s x"', localcommand: '"a" b', knownhostscommand: '"/usr/bin/x y" %H', proxyjump: '"a@b"' };
  const read = async options => Object.fromEntries((await homelab['ssh-config-resolver'].run({ host: 'box', input: 'Host box\n  User "John Doe"\n' + Object.entries(options).map(([key, value]) => `  ${key} ${value}\n`).join('') })).table.rows);
  // ssh takes only the first of ProxyCommand and ProxyJump, so ProxyJump is read on its own.
  const { proxyjump, ...others } = written;
  assert.deepEqual(await read(others), { user: 'John Doe', ...others });
  assert.deepEqual(await read({ proxyjump }), { user: 'John Doe', proxyjump });
});
test('LK-187 LK-578 TXT data for zone files', () => {
  assert.equal(zoneText('v=DMARC1; p=none'), '"v=DMARC1; p=none"');
  assert.equal(zoneText('say "hi" \\ é'), '"say \\"hi\\" \\\\ \\195\\169"');
  assert.equal(zoneText('"a" "b c"'), '"a" "b c"');
  for (const value of ['( "a" "b;c" )', '"a""b;c"', '("a"\n"b;c") ; note']) assert.equal(zoneText(value), '"a" "b;c"', value);
  assert.equal(zoneText('"a" (b)'), '"\\"a\\" (b)"');
  assert.equal(zoneText(''), '""');
  const long = 'k'.repeat(600);
  assert.deepEqual(zoneText(long).match(/"[^"]*"/g).map(text => text.length - 2), [255, 255, 90]);
  assert.equal(zoneText(`"${long}"`), zoneText(long));
});

test('LK-182 LK-252 docker run options', () => {
  const read = line => { const { options, image, command } = dockerOptions(shellSplit(line)); return [options.map(({ name, value }) => [name, value]), image, command]; };
  assert.deepEqual(read('-dp 8080:80 -eA=1 -m=512m --cap-drop ALL --privileged=true --tty=false img -p x'), [[['detach', true], ['publish', '8080:80'], ['env', 'A=1'], ['memory', '512m'], ['cap-drop', 'ALL'], ['privileged', true], ['tty', false]], 'img', ['-p', 'x']]);
  assert.deepEqual(read('--future-option value --net=host img'), [[['future-option', 'value'], ['network', 'host']], 'img', []]);
  assert.equal(dockerOptions(['-d', '--name']).missing, '--name');
  for (const line of ['sudo -E docker run -d img', 'docker --context x container run img', 'A=1 /usr/bin/docker run img', 'docker pull img\ndocker run img', '$ docker run img', 'docker run -d\n--name x\nimg']) assert.equal(readDockerRun(line).image, 'img', line);
  assert.equal(readDockerRun('docker ps'), null);
  assert.deepEqual(readDockerRun('docker run img && docker ps').others, ['&& docker ps']);
});
const compose = line => { const { text, notes } = composeFile(readDockerRun('docker run ' + line), { service: 's' }); return { ...parse(text), notes: notes.join(' ') }; };
test('LK-253 LK-254 Compose files declare what they use and keep every argument', () => {
  const file = compose(`-v data:/d -v ./x:/x -v C:\\\\y:/y --network proxy -e 'P=a$b' -e "T=$T" img sh -c "echo hi && sleep 1" "" 'a b'`);
  assert.deepEqual(file.volumes, { data: { name: 'data' } });
  assert.deepEqual(file.networks, { proxy: { external: true } });
  assert.deepEqual(file.services.s.environment, ['P=a$$b', 'T=${T}']);
  assert.deepEqual(file.services.s.command, ['sh', '-c', 'echo hi && sleep 1', '', 'a b']);
  for (const mode of ['host', 'none', 'bridge', 'container:vpn']) assert.equal(compose(`--network ${mode} img`).services.s.network_mode, mode);
  assert.match(compose('--rm --cidfile /x img').notes, /Not converted to Compose: --rm, --cidfile \/x\./);
  assert.match(compose('-u $(id -u) img').notes, /cannot work out \$\(id -u\)/);
});
test('LK-567 Compose ports in both forms', () => {
  const read = entry => Object.values(composePort(entry));
  assert.deepEqual(read({ target: 80, published: 8080, host_ip: '127.0.0.1' }), ['127.0.0.1:8080:80', false]);
  assert.deepEqual(read({ target: 53, published: '53', protocol: 'udp' }), ['53:53/udp', true]);
  assert.deepEqual(read({ target: 80, published: 80, host_ip: '::' }), ['[::]:80:80', true]);
  assert.deepEqual([80, '8080:80', '0.0.0.0:1:1', '[::]:1:1', '127.0.0.1:1:1/udp', '127.0.0.1::1', '[::1]:1:1', '${IP:-127.0.0.1}:1:1'].map(entry => composePort(entry).open), [true, true, true, true, false, false, false, false]);
  assert.deepEqual(['${IP}:1:2', '$IP:1:2', '${IP:?set it}:1:2', '${IP:-}:1:2', '[${IP}]:1:2', { target: 1, host_ip: '${IP}' }, '${P}:80', '${A:-${B:-127.0.0.1}}:1:2', '127.0.0.1:${P:?x}:80', '192.168.1.${N}:1:2'].map(entry => composePort(entry).open), [true, true, true, true, true, true, true, false, false, false]);
});
test('LK-572 .env files keep their values when sorted', async () => {
  const run = (action, input) => homelab['env-studio'].run({ action, input });
  const input = 'PASS="abc #def"\nexport B=\'x  \' # note\nKEY="-----BEGIN\nMIIB=\n-----END"\nA=1 # one\n';
  const { text } = await run('Sort by key', input);
  assert.deepEqual({ ...parseEnv(text) }, { ...parseEnv(input) });
  assert.match(text, /^A=.*\nexport B=/);
  assert.deepEqual(JSON.parse((await run('To JSON', input)).text), { PASS: 'abc #def', B: 'x  ', KEY: '-----BEGIN\nMIIB=\n-----END', A: '1' });
  const hash = 'COLOR=#fff\nA=x#y\nB=x #y\nC= # none\nD=\n';
  assert.deepEqual(JSON.parse((await run('To JSON', hash)).text), { COLOR: '#fff', A: 'x#y', B: 'x', C: '', D: '' });
  assert.equal((await run('Validate', hash)).text, hash);
  assert.equal((await run('Redact values', input)).text, 'PASS=\nexport B=\nKEY=\nA=\n');
  await assert.rejects(async () => run('Redact values', 'KEY="-----BEGIN\nMIIB\n'), /never closed/);
});

test('addresses are read strictly', () => {
  assert.deepEqual(readIPv4('192.168.1.20').parts, [192, 168, 1, 20]);
  for (const [text, part] of [['10.0.5', 'four numbers'], ['1.2.300.4', '"300"'], ['1.2.3.x', '"x"'], ['010.1.1.1', 'octal']]) assert.throws(() => readIPv4(text), error => error.message.includes(part));
  for (const [text, short] of [['2001:DB8:0:0:1:0:0:1', '2001:db8::1:0:0:1'], ['::', '::'], ['::1', '::1'], ['fe80::1%eth0', 'fe80::1%eth0'], ['::ffff:1.2.3.4', '::ffff:102:304'], ['1:0:2:3:4:5:6:7', '1:0:2:3:4:5:6:7']]) assert.equal(readIPv6(text).text, short);
  for (const text of ['1::2::3', '1:2:3', ':1::', '12345::', '1:2:3:4:5:6:7:8:9', '::g', '1:2:3:4:5:6:7::8', 'fe80::1%']) assert.throws(() => readIPv6(text), /is not an IPv6 address/);
  assert.equal(readAddress('::1').version, 6);
});
test('ports, hosts with ports and ranges', () => {
  assert.equal(readPort('65535'), 65535);
  for (const text of ['0', '65536', '80a', '', '-1']) assert.throws(() => readPort(text), /is not a port/);
  assert.deepEqual(readHostPort('nas.local:8080'), { host: 'nas.local', port: 8080, version: 0 });
  assert.deepEqual(readHostPort('[FE80::1]:80'), { host: 'fe80::1', port: 80, version: 6 });
  assert.deepEqual(readHostPort('::1', 51820), { host: '::1', port: 51820, version: 6 });
  assert.deepEqual(readHostPort('10.0.0.1:9100').version, 4);
  for (const text of ['nas', 'a b:80', '::1', '[::1', 'a..b:1', '10.0.0.300:1', ':80']) assert.throws(() => readHostPort(text));
  assert.equal(formatHostPort('::1', 80), '[::1]:80');
  const range = readCidr('192.168.1.77/24');
  assert.deepEqual([range.start, range.size, range.exact], [0xc0a80100n, 256n, false]);
  assert.equal(readCidr('2001:db8::/32').size, 1n << 96n);
  for (const text of ['10.0.0.0', '10.0.0.0/33', '10.0.0.999/8', '::/129', '1.1.1.1/8/8']) assert.throws(() => readCidr(text));
});
test('schedule fields', () => {
  assert.deepEqual(readCron('*/15 9-17/4 1,15 JAN-MAR sun').minute, { any: true, values: [0, 15, 30, 45] });
  const { hour, day, month, weekday } = readCron('*/15 9-17/4 1,15 JAN-MAR sun');
  assert.deepEqual([hour, day, month, weekday].map(field => field.values), [[9, 13, 17], [1, 15], [1, 2, 3], [0]]);
  assert.deepEqual(readCron('0 0 * * FRI-SUN').weekday.values, [0, 5, 6]);
  assert.deepEqual(readCron('@daily').text, '0 0 * * *');
  for (const [text, part] of [['60 * * * *', /minute field "60"/], ['*/0 * * * *', /step "0"/], ['* * * * mno', /weekday field "mno"/], ['* 5-2 * * *', /runs backwards/], ['* * *', /has 3/], ['* * 1,, * *', /value is missing/]]) assert.throws(() => readCron(text), part);
});

const values = (tool, given) => ({ ...Object.fromEntries(tool.fields.map(({ id, type, value }) => [id, type === 'files' ? [] : value])), ...given });
const text = async (id, given, tools = homelab) => { const result = await tools[id].run(values(tools[id], given)); return result.text ?? result; };
test('other generators quote names, keys and paths', { skip: noBash }, async () => {
  const inventory = await homelab['ansible-inventory-builder'].run({ input: 'web: a1', sshUser: 'yes', sshKey: '~/My Keys/x' });
  assert.deepEqual(through("printf '%s\\0' " + inventory.text.split('\n')[1]), ['a1', 'ansible_user=yes', 'ansible_ssh_private_key_file=~/My Keys/x']);
  assert.deepEqual(parse(await inventory.files[1].blob.text(), { version: '1.1' }).web.vars, { ansible_user: 'yes', ansible_ssh_private_key_file: '~/My Keys/x' });
  assert.equal((await text('github-actions-generator', { name: 'Build: all #1' })).split('\n')[0], 'name: "Build: all #1"');
  assert.equal(parse(await text('prometheus-config-generator', { jobs: 'a "b" \\d' })).scrape_configs[0].job_name, 'a "b" \\d');
  assert.match(await text('ufw-builder', { rules: "22/tcp\nallow from 10.0.0.0/8 to any port 22 comment 'my ssh; x'" }), /^ufw allow 22\/tcp\nufw allow from 10\.0\.0\.0\/8 to any port 22 comment 'my ssh; x'$/m);
});
test('LK-194 rsync paths on other computers', async () => {
  const command = async (source, dest = '/x/') => { const { text, note } = await homelab['rsync-builder'].run(values(homelab['rsync-builder'], { source, dest, progress: false, compress: false })); return [text, note]; };
  assert.deepEqual((await command('/a b/*.jpg'))[0], "rsync -a '/a b/'*.jpg /x/");
  assert.match((await command('/a b/*.jpg'))[1], /wildcards in the source path stay active/);
  assert.equal((await command('"/a b/"'))[0], "rsync -a '/a b/' /x/");
  assert.equal((await command('nas:/a b/*.jpg'))[0], "rsync -a -s 'nas:/a b/*.jpg' /x/");
  assert.equal((await command('nas:~/a b/'))[0], "rsync -a -s 'nas:a b/' /x/");
  assert.deepEqual([(await command('nas:~bob/a b/'))[0], /3\.2\.4/.test((await command('nas:~bob/a b/'))[1])], ["rsync -a 'nas:~bob/a b/' /x/", true]);
  assert.deepEqual([(await command('ada@[fe80::1]:/v/a b/'))[0], /-s option/.test((await command('ada@[fe80::1]:/v/a b/'))[1])], ["rsync -a -s 'ada@[fe80::1]:/v/a b/' /x/", true]);
  assert.deepEqual(await command('ada@[fe80::1]:/v/'), ["rsync -a 'ada@[fe80::1]:/v/' /x/", undefined]);
  assert.deepEqual(await command('nas::mod/a b/'), ["rsync -a 'nas::mod/a b/' /x/", undefined]);
  await assert.rejects(async () => command('/a', '"/b" "/c"'), /one destination/);
  // $HOME after host: is the home folder over there, and $PWD is filled in here.
  for (const place of ['h:$HOME/b/', 'h:${HOME}/b/', '"h:$HOME/b/"']) { assert.deepEqual(await command('/a', place), ["rsync -a /a 'h:~/b/'", undefined]); assert.equal((await command(place))[0], "rsync -a 'h:~/b/' /x/"); }
  assert.equal((await command('/a', 'h:$HOME/b c/'))[0], "rsync -a -s /a 'h:b c/'");
  assert.deepEqual([(await command('h:$HOME'))[0], (await command('/a', 'h:$HOME'))[0]], ['rsync -a h:"$HOME" /x/', "rsync -a /a 'h:~'"]);
  assert.equal((await command('/a', 'h:$PWD/b c/'))[0], 'rsync -a -s /a h:"$PWD"\'/b c/\'');
  assert.deepEqual(await command('rsync://h/m/a b/*.jpg'), ["rsync -a 'rsync://h/m/a b/*.jpg' /x/", undefined]);
  const folders = `{${Array.from({ length: 30 }, (_, i) => 'folder' + i)}}`;
  for (const source of [`"/my dir"/${folders}`, `/my dir/${folders}`]) assert.equal((await command(source))[0], `rsync -a '/my dir/'${folders} /x/`);
});
test('quotes that were typed around a name are not part of it', async () => {
  assert.equal(await text('git-command-builder', { operation: 'Worktree add', path: '"../my dir"', branch: '"b"' }, developer), "git worktree add '../my dir' b");
  for (const identity of ['"~/My Keys/id"', "'~/My Keys/id'", '~/My\\ Keys/id', '~/My Keys/id']) assert.match(await text('ssh-host-generator', { identity }), /^  IdentityFile "~\/My Keys\/id"$/m, identity);
  assert.match(await text('ansible-inventory-builder', { input: 'web: a1', sshKey: '"~/My Keys/x"' }), / ansible_ssh_private_key_file='~\/My Keys\/x'$/m);
  assert.equal((await text('github-actions-generator', { name: '"Build: all"' })).split('\n')[0], 'name: "Build: all"');
});
test('UFW rules typed as complete commands', async () => {
  const rules = (await text('ufw-builder', { rules: "ufw allow 22/tcp\nsudo ufw deny 23\n80/tcp\nroute allow in on eth0\ninsert 1 deny from 10.0.0.9\nufw\n'Nginx Full'" })).split('\n').slice(2, -3);
  assert.deepEqual(rules, ['ufw allow 22/tcp', 'ufw deny 23', 'ufw allow 80/tcp', 'ufw route allow in on eth0', 'ufw insert 1 deny from 10.0.0.9', "ufw allow 'Nginx Full'"]);
});
test('missing or unusable form values are named', async () => {
  await assert.rejects(async () => text('compose-generator', { name: 'my app' }), /"my app" is not a container name/);
  await assert.rejects(async () => text('compose-generator', { extra: '--memory' }), /--memory in Extra arguments needs a value/);
  await assert.rejects(async () => text('compose-generator', { extra: 'redis-server --x' }), /"redis-server" in Extra arguments/);
  await assert.rejects(async () => text('rsync-builder', { source: ' ' }), /source path and a destination/);
  await assert.rejects(async () => text('dns-zone-builder', { type: 'PTR', name: '999.1.1.1' }), /"999" in "999\.1\.1\.1"/);
  await assert.rejects(async () => text('env-studio', { action: 'From JSON', input: '{"A\\nB":"1"}' }), /cannot be a name in a \.env file/);
  await assert.rejects(async () => text('git-command-builder', { operation: 'Create branch', branch: ' ' }, developer), /Enter a branch name/);
  assert.equal(await text('git-command-builder', { operation: 'Pull', branch: '', remote: '' }, developer), 'git pull');
  assert.doesNotMatch(await text('ssh-host-generator', { user: '' }), /User/);
});
test('request generators keep repeated and empty headers', async () => {
  const request = { url: 'http://127.0.0.1/', headers: 'X-A: 1\nx-a: 2\nCookie: a=1\nCookie: b=2\nX-Empty:' };
  assert.match(await text('fetch-generator', request, developer), /"X-A": "1, 2",\s+"Cookie": "a=1; b=2",\s+"X-Empty": ""/);
  assert.match(await text('curl-generator', request, developer), /-H 'X-A: 1' -H 'x-a: 2' .* -H 'X-Empty;'$/);
  assert.match(await text('httpie-generator', request, developer), / 'X-Empty;'$/);
});
test('cURL Converter options', async () => {
  const convert = async input => { const result = await developer['curl-converter'].run({ input, target: 'HTTPie' }); return typeof result === 'string' ? { text: result } : result; };
  assert.equal((await convert('curl -sG x.local/a#z -d a=1 --data-urlencode "q=a b&c"')).text, "http GET 'http://x.local/a?a=1&q=a+b%26c#z'");
  assert.equal((await convert('curl -X POST\nhttp://x.local')).text, "http POST 'http://x.local'");
  assert.equal((await convert('curl -I http://x.local')).text, "http HEAD 'http://x.local'");
  assert.match((await convert('curl -k -u ada:pw http://x.local | jq .')).text, /'Authorization:Basic YWRhOnB3'$/);
  assert.match((await convert('curl -k -H "X: $T" http://x.local | jq .')).note, /Left out: \| jq \. Not converted: -k\. \$T is filled in by the shell/);
  assert.match((await convert('curl http://x.local 2>/dev/null | jq .')).note, /Left out: 2>\/dev\/null \| jq \.$/);
  for (const [options, line] of [["-u ada:pw -H 'Authorization: Bearer x'", " 'Authorization:Bearer x'"], ["-u ada:pw -H 'authorization:'", ''], ["-b a=1 -H 'Cookie: b=2'", " 'Cookie:b=2'"], ['-b a=1 -b b=2', " 'Cookie:a=1; b=2'"], ['-A x -A y', " 'User-Agent:y'"], ['--oauth2-bearer t -u a:b', " 'Authorization:Bearer t'"], ["-H 'X-A: 1' -H 'x-a: 2'", " 'X-A:1' 'x-a:2'"]]) assert.equal((await convert(`curl ${options} http://x.local`)).text, `http GET 'http://x.local'${line}`, options);
  assert.equal((await convert('curl # note\nhttp://x.local')).text, "http GET 'http://x.local'");
  for (const input of ['wget x', 'curl', 'curl http://a http://b', 'curl -F a=b http://a', 'curl --nope http://a', 'curl http://a -H', 'curl -d @f http://a']) await assert.rejects(async () => convert(input));
});
test('full names in mail records end with a dot, and a registry port is not a version', async () => {
  assert.match(await text('mail-auth-records', { domain: 'example.com' }), /^example\.com\. IN TXT "v=spf1 /);
  assert.match(await text('compose-analyzer', { input: 'services:\n  a: {image: "nas:5000/team/app", restart: always}' }), /unpinned image \(nas:5000\/team\/app\)/);
  assert.doesNotMatch(await text('compose-analyzer', { input: 'services:\n  a: {image: "nas:5000/app@sha256:ab", restart: always}' }), /unpinned/);
});
test('LK-252 Docker Run to Compose names the other commands', async () => {
  const { text: file, note } = await textkit['docker-compose-converter'].run({ input: 'cd /srv && docker run -d --name web nginx' });
  assert.deepEqual(parse(file).services, { web: { image: 'nginx', container_name: 'web' } });
  assert.equal(note, 'Only the docker run command was converted. Left out: cd /srv');
});
test('a command with many empty lines behind it is read in time that grows with its length', async () => {
  for (const cmd of [false, true]) for (const end of ['', '-d x']) {
    await assertEven((length) => 'curl http://x/' + '\n'.repeat(length) + end, (input) => assert.equal(readCommand(input, { cmd }).words.length, end ? 4 : 2), 4000, `${cmd ? 'cmd' : 'sh'} ${end}`);
  }
});
