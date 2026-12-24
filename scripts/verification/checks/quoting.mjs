// Generated commands and files keep the values that were typed, and pasted commands are read the way a shell reads them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import { parse } from 'yaml';

// Runs a command in bash with a stand-in for its program that lists the arguments. Nothing else is started.
const received = (command) => {
  const program = command.split(' ')[0];
  return spawnSync('bash', ['--norc', '-c', `PATH=\n${program}() { printf '%s\\0' "$@"; }\n${command}`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/home/me' } }).stdout.split('\0').slice(0, -1);
};
const file = (result, name) => result.files.find((item) => item.name === name).bytes.toString();
// The request in the code that cURL Converter writes for Fetch.
const request = (code) => {
  let seen;
  new Function('fetch', 'console', code.replace(/await |const response = /g, '').replace(/console\.log.*/, ''))((url, options) => (seen = { url, ...options }));
  return seen;
};
const check = (id, tool, name, run, options = {}) => ({ tool, name: `LK-${id} ${name}`, async run({ open }) { const session = await open(options); await run((values, other = tool) => session.runTool(other, values)); assert.deepEqual(session.log.filter((line) => line.startsWith('pageerror')), []); } });

const url = 'http://127.0.0.1:9/p';
const form = { name: 'app', image: 'postgres:16', pull: false, ports: '', volumes: '', env: '', restart: 'None', network: '', extra: '' };

export const checks = [
  check('159', 'curl-converter', 'follows the quoting rules of a shell', async (run) => {
    for (const [input, expected] of [
      [`curl -d "{\\"a\\":\\"b\\"}" ${url}`, { body: '{"a":"b"}' }],
      [`curl --data-raw $'line1\\nline2' ${url}`, { body: 'line1\nline2' }],
      [`curl -d '{"name":"O'\\''Brien"}' ${url}`, { body: `{"name":"O'Brien"}` }],
      [`curl -d a="hello world" ${url}`, { body: 'a=hello world' }],
      [`curl ${url}?a=1\\&b=2`, { url: url + '?a=1&b=2' }],
      [`curl '${url}' \\\n  -X 'PUT' \\\n  -b 'a=1; b=2' \\\n  --compressed`, { url, method: 'PUT', headers: { Cookie: 'a=1; b=2' } }],
      [`curl ^"${url}?a=1^&b=2^" ^\n  -H ^"accept: */*^" ^\n  --data-raw ^"^{^\\^"a^\\^":1^}^"`, { url: url + '?a=1&b=2', body: '{"a":1}' }],
      [`curl -u ada:pw -H 'Authorization: Bearer x' ${url}`, { headers: { Authorization: 'Bearer x' } }],
      [`curl -b a=1 -H 'Cookie: b=2' ${url}`, { headers: { Cookie: 'b=2' } }],
    ]) {
      const result = await run({ input });
      assert.equal(result.error, undefined, input);
      const seen = request(result.text);
      for (const [key, value] of Object.entries(expected)) assert.deepEqual(seen[key], value, input);
    }
  }),
  check('159', 'curl-converter', 'reads a body in which a line ends in ` or ^', async (run) => {
    const body = 'Run `npm test`\nit\'s "done" \\ ok^\nend';
    const { text: input } = await run({ url, method: 'POST', headers: '', body }, 'curl-generator');
    assert.deepEqual(received(input), ['-X', 'POST', url, '--data-raw', body]);
    assert.deepEqual([request((await run({ input })).text).url, request((await run({ input })).text).body], [url, body]);
    assert.equal(request((await run({ input: `curl ${url}?a=1\\&b=2 -d 'Use \`make\`\nthen go'` })).text).url, url + '?a=1&b=2');
    const docker = "-e NAME=My\\ App -e 'MOTD=Use `help`\nfor more'", expected = ['NAME=My App', 'MOTD=Use `help`\nfor more'];
    const { services } = parse((await run({ input: `docker run ${docker} nginx` }, 'docker-compose-converter')).text);
    assert.deepEqual([services.nginx.image, services.nginx.environment], ['nginx', expected]);
    assert.deepEqual(parse((await run({ ...form, extra: docker.replace('\n', ' ') }, 'compose-generator')).text).services.app.environment, expected.map((value) => value.replace('\n', ' ')));
  }, { plainHttp: true }),
  check('160', 'curl-converter', 'joins repeated data and headers and adds the form Content-Type', async (run) => {
    const joined = request((await run({ input: `curl ${url} -d 'a=1' -d 'b=2'` })).text);
    assert.deepEqual([joined.method, joined.body, joined.headers['Content-Type']], ['POST', 'a=1&b=2', 'application/x-www-form-urlencoded']);
    const typed = request((await run({ input: `curl ${url} -H 'content-type: text/plain' -H 'X-A: 1' -H 'x-a: 2' -d x` })).text);
    assert.deepEqual(typed.headers, { 'content-type': 'text/plain', 'X-A': '1, 2' });
    assert.match((await run({ input: `curl --data @payload.json ${url}` })).error, /@payload\.json from a file/);
    assert.match((await run({ input: `curl ${url} -d a=1`, target: 'HTTPie' })).text, /'Content-Type:application\/x-www-form-urlencoded' --raw 'a=1'$/);
  }),
  check('180', 'docker-run-builder', 'reads a command split over lines with backslashes', async (run) => {
    const { image, name, ports, environment, extra } = JSON.parse((await run({ mode: 'Parse command', command: 'docker run -d \\\n  --name db \\\r\n  -p 5432:5432 \\\n  -e "A=say \\"hi\\" now" \\\n  postgres:16' })).text);
    assert.deepEqual({ image, name, ports, environment, extra }, { image: 'postgres:16', name: 'db', ports: ['5432:5432'], environment: ['A=say "hi" now'], extra: [] });
    for (const before of ['docker rm -f web 2>/dev/null\n', 'docker rm -f web >/dev/null 2>&1 || true\n', 'cd /srv && ']) assert.equal(JSON.parse((await run({ mode: 'Parse command', command: before + 'docker run -d --name web nginx' })).text).image, 'nginx', before);
  }),
  check('181', 'compose-generator', 'declares networks and named volumes', async (run) => {
    const compose = parse((await run({ ...form, network: 'proxy', volumes: 'pgdata:/var/lib/postgresql/data\n./x:/x' })).text);
    assert.deepEqual(compose.services.app.networks, ['proxy']);
    assert.deepEqual(compose.networks, { proxy: { external: true } });
    assert.deepEqual(Object.keys(compose.volumes), ['pgdata']);
    for (const mode of ['host', 'none', 'bridge']) {
      const other = parse((await run({ ...form, network: mode })).text);
      assert.deepEqual([other.services.app.network_mode, other.services.app.networks, other.networks], [mode, undefined, undefined]);
    }
  }),
  check('182', 'docker-run-builder', 'reads options it has no field for and its own output', async (run) => {
    const read = async (command) => JSON.parse((await run({ mode: 'Parse command', command })).text);
    const first = await read('docker run -d --memory 512m -u 1000 -p8080:80 -eA=1 nginx:1.27 -g x');
    assert.deepEqual([first.image, first.ports, first.environment, first.extra, first.command], ['nginx:1.27', ['8080:80'], ['A=1'], ['--memory', '512m', '-u', '1000'], ['-g', 'x']]);
    const built = await run({ ...form, mode: 'Build', pull: true, ports: '80:80' });
    const second = await read(built.text);
    assert.deepEqual([second.image, second.name, second.ports], ['postgres:16', 'app', ['80:80']]);
  }),
  check('187', 'dns-zone-builder', 'quotes TXT values', async (run) => {
    const line = async (value) => (await run({ type: 'TXT', name: '_dmarc.example.com.', value })).text.trim();
    assert.equal(await line('v=DMARC1; p=none'), '_dmarc.example.com. 3600 IN TXT "v=DMARC1; p=none"');
    assert.equal(await line('"v=spf1 -all"'), '_dmarc.example.com. 3600 IN TXT "v=spf1 -all"');
    assert.equal(await line('a "b" \\'), '_dmarc.example.com. 3600 IN TXT "a \\"b\\" \\\\"');
    assert.deepEqual((await line('k'.repeat(300))).match(/"[^"]*"/g).map((text) => text.length - 2), [255, 45]);
    for (const written of ['( "v=DKIM1; k=rsa; " "p=MIIB" )', '"v=DKIM1; k=rsa; ""p=MIIB"']) assert.equal(await line(written), '_dmarc.example.com. 3600 IN TXT "v=DKIM1; k=rsa; " "p=MIIB"');
  }),
  check('194', 'rsync-builder', 'quotes paths', async (run) => {
    const plain = { archive: true, compress: true, progress: false, delete: true };
    assert.deepEqual(received((await run({ ...plain, source: '~/My Documents/', dest: '/mnt/My $Backup/' })).text), ['-az', '--delete', '/home/me/My Documents/', '/mnt/My $Backup/']);
    assert.deepEqual(received((await run({ ...plain, source: '/a b/', dest: 'ada@nas.local:/volume1/My Backup/' })).text), ['-az', '--delete', '-s', '/a b/', 'ada@nas.local:/volume1/My Backup/']);
    assert.deepEqual(received((await run({ ...plain, source: '"/home/ada/My Documents/"', dest: 'ada@[fe80::1]:/v/My Files/' })).text), ['-az', '--delete', '-s', '/home/ada/My Documents/', 'ada@[fe80::1]:/v/My Files/']);
    const wild = await run({ ...plain, source: '/my pics/*.jpg', dest: '/x/' });
    assert.match(wild.text, / '\/my pics\/'\*\.jpg \/x\/$/);
    assert.match(wild.content, /wildcards in the source path stay active/);
    assert.deepEqual(received((await run({ ...plain, source: '/a b/', dest: 'nas:$HOME/My Files/' })).text), ['-az', '--delete', '-s', '/a b/', 'nas:My Files/']);
    assert.match((await run({ ...plain, source: '"/my dir"/{folder0,folder1,folder2,folder3,folder4,folder5,folder6,folder7,folder8,folder9,folder10}', dest: '/x/' })).text, / '\/my dir\/'\{folder0,[^']*\} \/x\/$/);
    assert.match((await run({ ...plain, source: 'nas:~bob/My Files/', dest: '/x/' })).text, /^rsync -az --delete 'nas:~bob\/My Files\/' \/x\/$/);
  }),
  check('252', 'docker-compose-converter', 'reads every kind of option and names what it left out', async (run) => {
    const service = async (input) => { const result = await run({ input }); return { ...Object.values(parse(result.text).services)[0], name: result.stats.Service, content: result.content }; };
    const first = await service('sudo docker container run -dp 8080:80 -eA=1 -m 512m --cap-drop ALL --rm nginx');
    assert.deepEqual([first.name, first.image, first.ports, first.environment, first.mem_limit, first.cap_drop, first.command], ['nginx', 'nginx', ['8080:80'], ['A=1'], '512m', ['ALL'], undefined]);
    assert.match(first.content, /Not converted to Compose: --rm/);
    const second = await service(`docker run -it --shm-size=1g --privileged=true -h box --health-cmd "curl -f x || exit 1" --gpus all --log-driver json-file app:1 -p 1`);
    assert.deepEqual([second.image, second.shm_size, second.privileged, second.tty, second.hostname, second.healthcheck.test, second.logging.driver, second.command], ['app:1', '1g', true, true, 'box', 'curl -f x || exit 1', 'json-file', ['-p', '1']]);
    for (const [before, left] of [['docker rm -f web 2>/dev/null; ', 'docker rm -f web 2>/dev/null'], ['cd /srv && ', 'cd /srv'], ['mkdir -p /srv/data\nexport TAG=1\n', 'mkdir -p /srv/data; export TAG=1'], ['# start\n', '']]) {
      const other = await service(before + 'docker run -d --name web # detached\n  nginx');
      assert.deepEqual([other.name, other.image, other.command], ['web', 'nginx', undefined], before);
      if (left) assert.ok(other.content.includes('Left out: ' + left), before);
    }
  }),
  check('252', 'docker-compose-converter', 'finds docker after a prompt and keeps Windows paths', async (run) => {
    const convert = async (input) => { const { text, content } = await run({ input }); return { file: parse(text), content }; };
    for (const input of ['root@nas:~# docker run -d nginx', 'user@host:~$ docker run -d nginx', 'exec docker run nginx', 'time docker run nginx', 'nohup docker run nginx &', '{ docker run -d nginx; }', '(docker run -d nginx)', 'if ! docker ps; then docker run -d nginx; fi', 'PS C:\\Users\\me> docker run nginx']) {
      assert.deepEqual((await convert(input)).file, { services: { nginx: { image: 'nginx' } } }, input);
      assert.equal(JSON.parse((await run({ mode: 'Parse command', command: input }, 'docker-run-builder')).text).image, 'nginx', input);
    }
    const input = 'docker run -d -v C:\\Users\\me\\data:/data -e P=C:\\x nginx';
    assert.deepEqual((await convert(input)).file, { services: { nginx: { image: 'nginx', volumes: ['C:\\Users\\me\\data:/data'], environment: ['P=C:\\x'] } } });
    assert.deepEqual(JSON.parse((await run({ mode: 'Parse command', command: input }, 'docker-run-builder')).text).volumes, ['C:\\Users\\me\\data:/data']);
    assert.deepEqual(received(file(await run({ ...form, extra: '-v C:\\data:/data' }, 'compose-generator'), 'run.sh')).slice(4, 6), ['-v', 'C:\\data:/data']);
    const redirected = await convert('docker run -i tool <input >output');
    assert.equal(redirected.file.services.tool.command, undefined);
    assert.match(redirected.content, /Left out: <input >output/);
  }, { plainHttp: true }),
  check('252', 'docker-compose-converter', 'keeps the backslash at the end of a Windows path', async (run) => {
    const { nginx } = parse((await run({ input: 'docker run -dw C:\\app\\ -p 80:80 nginx' })).text).services;
    assert.deepEqual([nginx.image, nginx.working_dir, nginx.ports, nginx.command], ['nginx', 'C:\\app\\', ['80:80'], undefined]);
    const read = JSON.parse((await run({ mode: 'Parse command', command: 'docker run -d -e DATA=C:\\ -p 80:80 nginx' }, 'docker-run-builder')).text);
    assert.deepEqual([read.image, read.environment, read.ports], ['nginx', ['DATA=C:\\'], ['80:80']]);
    assert.deepEqual(received(file(await run({ ...form, extra: '-w C:\\ -e A=1' }, 'compose-generator'), 'run.sh')).slice(4, 8), ['-w', 'C:\\', '-e', 'A=1']);
    const { x } = parse((await run({ input: 'docker run mcr/x cmd /c dir C:\\' })).text).services;
    assert.deepEqual(x.command, ['cmd', '/c', 'dir', 'C:\\']);
  }, { plainHttp: true }),
  check('253', 'docker-compose-converter', 'declares named volumes and networks, also for the example', async (run) => {
    const example = parse((await run({})).text);
    assert.deepEqual(example.volumes, { 'app-data': { name: 'app-data' } });
    const other = parse((await run({ input: 'docker run --network proxy nginx' })).text);
    assert.deepEqual([other.services.nginx.networks, other.networks], [['proxy'], { proxy: { external: true } }]);
    assert.equal(parse((await run({ input: 'docker run --network container:vpn nginx' })).text).services.nginx.network_mode, 'container:vpn');
  }),
  check('254', 'docker-compose-converter', 'keeps each argument and doubles $', async (run) => {
    const { ubuntu } = parse((await run({ input: `docker run -e 'PW=a$b' -e "HOST=$NAME" ubuntu sh -c "echo hi && sleep 1" "" 'a b'` })).text).services;
    assert.deepEqual(ubuntu.command, ['sh', '-c', 'echo hi && sleep 1', '', 'a b']);
    assert.deepEqual(ubuntu.environment, ['PW=a$$b', 'HOST=${NAME}']);
  }),
  check('538', 'git-command-builder', 'keeps messages, names and paths as typed', async (run) => {
    const message = 'Raise fee to $100 in `date` "beta" it\'s \\';
    assert.deepEqual(received((await run({ operation: 'Commit', message })).text), ['commit', '-m', message]);
    assert.deepEqual(received((await run({ operation: 'Stash push', message })).text), ['stash', 'push', '-m', message]);
    assert.deepEqual(received((await run({ operation: 'Worktree add', path: '../my dir', branch: 'feat/x' })).text), ['worktree', 'add', '../my dir', 'feat/x']);
    assert.deepEqual(received((await run({ operation: 'Worktree add', path: '"../my dir"', branch: 'b' })).text), ['worktree', 'add', '../my dir', 'b']);
    assert.deepEqual(received((await run({ operation: 'Push', branch: 'fix/(a)&b' })).text), ['push', 'origin', 'fix/(a)&b']);
  }),
  check('565', 'docker-run-builder', 'quotes &, ; and parentheses', async (run) => {
    const env = ['DB_URL=postgres://db/app?sslmode=require&connect_timeout=5', 'PASS=abc;echo x', 'Q=(x)|<y>', 'R=*#~!'];
    const expected = ['run', '-d', '--name', 'app', ...env.flatMap((entry) => ['-e', entry]), 'postgres:16'];
    const result = await run({ ...form, mode: 'Build', env: env.join('\n') });
    assert.deepEqual(received(result.text), expected);
    assert.deepEqual(received(file(await run({ ...form, env: env.join('\n') }, 'compose-generator'), 'run.sh')), expected);
    assert.equal(received((await run({ ...form, mode: 'Build', volumes: '~/my site:/x' })).text)[5], '/home/me/my site:/x');
  }),
  check('565', 'ufw-builder', 'accepts rules typed as complete commands', async (run) => {
    const { text } = await run({ rules: "ufw allow 22/tcp\nsudo ufw deny 23\n443/tcp" });
    assert.deepEqual(text.split('\n').slice(2, 5), ['ufw allow 22/tcp', 'ufw deny 23', 'ufw allow 443/tcp']);
  }),
  check('566', 'compose-analyzer', 'applies merge keys', async (run) => {
    const result = await run({ input: 'x-d: &d {image: "redis:7", restart: always}\nservices:\n  a:\n    <<: *d\n' });
    assert.deepEqual(result.table, [['a', 'redis:7', '—', 'always', '0']]);
    assert.doesNotMatch(result.content, /no restart policy/);
  }),
  check('567', 'compose-analyzer', 'shows ports written as a mapping', async (run) => {
    const input = (host) => `services:\n  b:\n    image: a:1\n    restart: always\n    ports:\n      - target: 80\n        published: "8080"\n        host_ip: ${host}\n`;
    const local = await run({ input: input('127.0.0.1') });
    assert.equal(local.table[0][2], '127.0.0.1:8080:80');
    assert.doesNotMatch(local.content, /all interfaces/);
    assert.match((await run({ input: input('0.0.0.0') })).text, /b publishes on all interfaces: 0\.0\.0\.0:8080:80/);
    assert.match((await run({ input: 'services:\n  b: {image: "a:1", restart: always, ports: ["${IP}:1:2", "${IP:-127.0.0.1}:3:4"]}\n' })).text, /b publishes on all interfaces: \$\{IP\}:1:2$/m);
  }),
  check('568', 'compose-generator', 'keeps $ in values', async (run) => {
    const result = await run({ ...form, env: 'PASSWORD=pa$word\nT=x${Y}z', volumes: '/srv/a$b:/x' });
    const { app } = parse(result.text).services;
    assert.deepEqual(app.environment, ['PASSWORD=pa$$word', 'T=x$${Y}z']);
    assert.deepEqual(app.volumes, ['/srv/a$$b:/x']);
    assert.deepEqual(received(file(result, 'run.sh')).slice(5, 9), ['/srv/a$b:/x', '-e', 'PASSWORD=pa$word', '-e']);
  }),
  check('572', 'env-studio', 'keeps values when sorting and quotes them from JSON', async (run) => {
    const input = 'PASS="abc #def"\nKEY="one\ntwo"\nA=1\n';
    assert.deepEqual({ ...parseEnv((await run({ action: 'Sort by key', input })).text) }, { ...parseEnv(input) });
    const values = { CERT: 'line1\nADMIN=true', PASS: 'abc #def', PAD: '  x  ', D: 'pa$word', Q: '"x"' };
    assert.deepEqual(JSON.parse((await run({ action: 'To JSON', input: 'COLOR=#fff\nA=x#y\nB=x #y\nC= # none\n' })).text), { COLOR: '#fff', A: 'x#y', B: 'x', C: '' });
    assert.deepEqual({ ...parseEnv(file(await run({ action: 'From JSON', input: JSON.stringify(values) }), '.env')) }, values);
  }),
  check('575', 'systemd-unit-generator', 'quotes environment values', async (run) => {
    const result = await run({ env: 'GREETING=hello world\nJAVA_OPTS="-Xms512m -Xmx2g"\nP=50%n\nNODE_ENV=production' });
    assert.deepEqual(file(result, 'myapp.service').match(/^Environment=.*$/gm), ['Environment="GREETING=hello world"', 'Environment="JAVA_OPTS=-Xms512m -Xmx2g"', 'Environment=P=50%%n', 'Environment=NODE_ENV=production']);
    assert.match(file(await run({ env: '"A=1" "B=2 3"' }), 'myapp.service'), /^Environment=A=1 "B=2 3"$/m);
  }),
  check('578', 'mail-auth-records', 'splits a long DKIM key in the zone text only', async (run) => {
    const key = 'MIIB' + 'Ab1+'.repeat(97);
    const result = await run({ dkimKey: `-----BEGIN PUBLIC KEY-----\n${key}\n-----END PUBLIC KEY-----` });
    const strings = result.text.split('\n').find((line) => line.includes('DKIM1')).match(/"[^"]*"/g).map((text) => text.slice(1, -1));
    assert.ok(strings.every((text) => text.length <= 255));
    assert.equal(strings.join(''), 'v=DKIM1; k=rsa; p=' + key);
    assert.equal(result.table[1][2], 'v=DKIM1; k=rsa; p=' + key);
  }),
  check('581', 'ssh-host-generator', 'quotes values with spaces', async (run) => {
    const { text } = await run({ user: 'John Doe', identity: '~/My Keys/id_ed25519' });
    assert.match(text, /^ {2}User "John Doe"$/m);
    assert.match(text, /^ {2}IdentityFile "~\/My Keys\/id_ed25519"$/m);
    const resolved = await run({ input: text, host: 'nas' }, 'ssh-config-resolver');
    assert.deepEqual(resolved.table.slice(1), [['user', 'John Doe'], ['identityfile', '~/My Keys/id_ed25519']]);
    const command = `sh -c "nc \\"%h\\" 22" 'x\\\\y'`;
    assert.deepEqual((await run({ input: `Host nas\n  ProxyCommand ${command}\n  RemoteCommand "tmux new"`, host: 'nas' }, 'ssh-config-resolver')).table, [['proxycommand', command], ['remotecommand', '"tmux new"']]);
    assert.match((await run({ identity: '"~/My Keys/id"' })).text, /^ {2}IdentityFile "~\/My Keys\/id"$/m);
  }),
  check('895', 'compose-generator', 'writes Always pull and Extra arguments', async (run) => {
    const result = await run({ ...form, pull: true, extra: '--memory 512m --cap-add NET_ADMIN --cidfile /tmp/x' });
    const { app } = parse(result.text).services;
    assert.deepEqual([app.pull_policy, app.mem_limit, app.cap_add], ['always', '512m', ['NET_ADMIN']]);
    assert.match(result.content, /Not converted to Compose: --cidfile \/tmp\/x/);
    assert.equal(parse(file(await run({ ...form, mode: 'Build', extra: '--memory 512m' }, 'docker-run-builder'), 'compose.yaml')).services.app.mem_limit, '512m');
  }, { plainHttp: true }),
];
