// Dockerfile Linter, firewall rules and text encodings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lintDockerfile, runsDownload } from '../../src/shared/dockerfile.js';
import { decodeText, withFileText } from '../../src/shared/decode.js';
import { readUfwRule } from '../../src/shared/ufw.js';
import { createTextCounter } from '../../src/shared/text-statistics.js';
import { tools as textTools } from '../../src/tools/text.js';

const refusal = (line) => { try { return `accepted as ${readUfwRule(line).words.join(' ')}`; } catch (error) { return error.message; } };

test('LK-003: the rules that UFW Builder advises for an address with ports are rules that it accepts', () => {
  for (const [line, ...rules] of [
    ['192.168.1.10:22', 'from 192.168.1.10 to any port 22', 'to 192.168.1.10 port 22'],
    ['192.168.1.10:22/udp', 'from 192.168.1.10 to any port 22 proto udp', 'to 192.168.1.10 port 22 proto udp'],
    ['192.168.1.10:22-25', 'from 192.168.1.10 to any port 22:25 proto tcp', 'to 192.168.1.10 port 22:25 proto tcp'],
    ['[fd00::1]:80,443', 'from fd00::1 to any port 80,443 proto tcp', 'to fd00::1 port 80,443 proto tcp'],
    ['from 10.0.0.0/8:80,443/udp', 'from 10.0.0.0/8 to any port 80,443 proto udp'],
    ['in on eth0 192.168.1.5:22', 'in on eth0 from 192.168.1.5 to any port 22', 'in on eth0 to 192.168.1.5 port 22'],
    ['in on eth0 192.168.1.5', 'in on eth0 from 192.168.1.5'],
    // The protocol that was typed, wherever it stands, and tcp only for several ports without one.
    ['192.168.1.10:22-25 proto udp', 'from 192.168.1.10 to any port 22:25 proto udp', 'to 192.168.1.10 port 22:25 proto udp'],
    ['192.168.1.10:53 proto udp', 'from 192.168.1.10 to any port 53 proto udp', 'to 192.168.1.10 port 53 proto udp'],
    ['192.168.1.10:80,443 udp', 'from 192.168.1.10 to any port 80,443 proto udp', 'to 192.168.1.10 port 80,443 proto udp'],
    ['192.168.1.10:22 TCP', 'from 192.168.1.10 to any port 22 proto tcp', 'to 192.168.1.10 port 22 proto tcp'],
    ['to 192.168.1.5:80,443 proto udp', 'to 192.168.1.5 port 80,443 proto udp'],
    ['from any to 10.0.0.2:443 proto tcp', 'from any to 10.0.0.2 port 443 proto tcp'],
    ['from 10.0.0.1:22 to any port 80', 'from 10.0.0.1 port 22 to any port 80'],
    // A port beside the address belongs to the rule too, so that it is not opened for everybody.
    ['22/tcp 192.168.1.10', 'from 192.168.1.10 to any port 22 proto tcp', 'to 192.168.1.10 port 22 proto tcp'],
    ['192.168.1.10 443', 'from 192.168.1.10 to any port 443', 'to 192.168.1.10 port 443'],
    ['192.168.1.10 port 80, 443/udp', 'from 192.168.1.10 to any port 80,443 proto udp', 'to 192.168.1.10 port 80,443 proto udp'],
    ['192.168.1.10 ssh', 'from 192.168.1.10 to any port ssh', 'to 192.168.1.10 port ssh'],
    ['192.168.1.5:22 to any', 'from 192.168.1.5 to any port 22'], ['192.168.1.5:22 from 10.0.0.1', 'from 10.0.0.1 to 192.168.1.5 port 22'],
    ['from [fd00::1] to any port 22', 'from fd00::1 to any port 22'], ['192.168.1.10:22 on eth0', 'in on eth0 from 192.168.1.10 to any port 22'],
  ]) {
    const message = refusal(line);
    for (const rule of rules) {
      assert.ok(message.includes(`"${rule}"`), `${line}: ${message}`);
      assert.equal(readUfwRule(rule).words.join(' '), `allow ${rule}`);
    }
  }
  assert.match(refusal('deny out 192.168.1.10:22 (laptop)'), /"deny out from 192\.168\.1\.10 to any port 22" .* or "deny out to 192\.168\.1\.10 port 22" .*"comment laptop"\.$/);
  assert.match(refusal('192.168.1.10:22/tcp udp'), /^Write one line for tcp and one for udp/);
  assert.match(refusal('nginx proto udp'), /"to any port nginx proto udp"/);
  // A name with such numbers is no address.
  assert.deepEqual(['App 1.2.3', 'Python 3.10', 'Foo 1.2.3 from any'].map(refusal), ['accepted as allow App 1.2.3', 'accepted as allow Python 3.10', 'accepted as allow from any to any app Foo 1.2.3']);
});

test('LK-003: an address or port that no rule can hold is named, without advice to use it', () => {
  for (const [line, message] of [
    ['10.0.0.1:99999', /^"99999" is not a port or range/], ['to 10.0.0.1:0', /^"0" is not a port or range/], ['10.0.0.1:25-22', /^"25:22" is not a port or range/],
    ['192.168.1.300:22', /^"300" in "192\.168\.1\.300" is not a number from 0 to 255/], ['1.2.3:22', /^"1\.2\.3" is not an IPv4 address/], ['10.0.0.1/33:22', /prefix length "33"/], ['[fd00:::1]:22', /is not an IPv6 address/],
    ...['22:80:443', '22:80:443 from any', '22:80:443/tcp', '22:80:443 ssh', 'in on eth0 22:80:443'].map((line) => [line, /^"22:80:443" is not a port or range/]), ['in on eth0 1:2:3', /^"1:2:3" is not a port or range/], ['in on eth0 22,', /^"22," is not a port or range/],
    ['[fe80::1%eth0]:22', /^ufw takes no interface name behind the address\. Leave out %eth0\.$/], ['fe80::1%eth0', /Leave out %eth0\.$/], ['192.168.1.10-192.168.1.20', /^ufw takes no range of addresses/], ['example.com proto tcp', /has its protocol already/], ['1.22/tcp', /^"1\.22" is not a port or a service/],
  ]) {
    assert.match(refusal(line), message, line);
    assert.doesNotMatch(refusal(line), /Write "/, line);
  }
  for (const line of ['22/tcp 80/tcp', '22/tcp and 80/tcp', '22/tcp or 80/tcp', '22 or 80', '22 or ssh', '192.168.1.10:22 80', '22 192.168.1.10:80']) assert.match(refusal(line), /^Write each port on its own line/);
  for (const line of ['22/tcp or udp', '22 tcp/udp', '22 tcp and udp']) assert.match(refusal(line), /^Write one line for tcp and one for udp/);
  for (const line of ['192.168.1.10:22, 192.168.1.11:22', '192.168.1.10 - 192.168.1.20', 'from 10.0.0.1, 10.0.0.2 to any port 22']) assert.match(refusal(line), /^Write each address on its own line/);
  assert.deepEqual(['1. 22/tcp', '- 22/tcp', '6000:6007/tcp', 'a.b.c', 'in on eth0 22'].map(refusal), ['accepted as allow 22/tcp', 'accepted as allow 22/tcp', 'accepted as allow 6000:6007/tcp', 'accepted as allow a.b.c', 'accepted as allow in on eth0 to any port 22']);
});

test('LK-003: a host name with ports, an address in a remark and a wrong range behind other words get their own message', () => {
  for (const line of ['example.com:22', 'example.com:22/tcp', 'example.com:80,443', 'localhost:22', 'Localhost:22', 'in on eth0 localhost:22', 'localhost:22 from any', 'localhost:22 proto tcp', 'proto tcp localhost:22', 'from localhost:22', 'to example.com:22', '22 example.com:80',
    // Behind from and to only an address can stand, so any name there is that of a host.
    'from MyHost:22', 'from NAS:22 to any', 'from nas:22', 'to Plex:32400', 'from ssh:22'])
    assert.equal(refusal(line), 'ufw takes no host names. Write the address, as in "from 192.168.1.10 to any port 22".', line);
  // These names are none of a host.
  for (const line of ['tcp:22', 'ssh:22', 'port:22']) assert.match(refusal(line), /^Write numbers in place of/, line);
  assert.match(refusal('22 ticket:42'), /"comment ticket:42"\.$/);
  for (const line of ['port 22:80:443', 'tcp 22:80:443', 'proto tcp 22:80:443', 'in on eth0 port 22:80:443', '22:80:443 tcp']) assert.match(refusal(line), /^"22:80:443" is not a port or range/, line);
  // With the address in a remark the port would be open for everybody.
  for (const [line, remark = ''] of [['22/tcp (192.168.1.10)'], ['22/tcp for 192.168.1.10'], ['22/tcp laptop 192.168.1.10', 'laptop'], ['22/tcp laptop (192.168.1.10)', 'laptop'], ['192.168.1.10:22/tcp ,']])
    assert.match(refusal(line), new RegExp(`Write "from 192\\.168\\.1\\.10 to any port 22 proto tcp" .* for requests to it\\.${remark && ` Write a remark at the end of the line, as "comment ${remark}"\\.`}$`), line);
  assert.match(refusal('22 version 1.2.3'), /"comment version 1\.2\.3"\.$/);
  assert.equal(readUfwRule('22 comment 192.168.1.10').comment, '192.168.1.10');
  // What is to be left out is what was typed.
  for (const [line, typed] of [['example.com proto tcp', 'proto tcp'], ['deny example.com proto udp', 'proto udp'], ['insert 1 allow example.com proto tcp', 'proto tcp'], ['Nginx Full proto tcp', 'proto tcp'], ['OpenSSH/tcp', '/tcp'], ['example.com tcp', 'tcp'], ['Example.com tcp', 'tcp'], ['example.com TCP', 'TCP'], ['deny Nas.Home.Arpa Udp', 'Udp']]) assert.equal(refusal(line), `An application has its protocol already. Leave out "${typed}".`);
  assert.match(refusal('fe80::1%eth0/64'), /Leave out %eth0\.$/);
});

test('LK-003: a single name in front of a port may be a service or a computer, and the message names both', () => {
  for (const [line, port, rule] of [['wireguard:51820/udp', '51820/udp', 'from 192.168.1.10 to any port 51820 proto udp'], ['dns:53/udp', '53/udp', 'from 192.168.1.10 to any port 53 proto udp'], ['minecraft:25565', '25565', 'from 192.168.1.10 to any port 25565'], ['my-host:22', '22', 'from 192.168.1.10 to any port 22'], ['Plex:32400', '32400', 'from 192.168.1.10 to any port 32400'],
    ['web:80,443', '80,443/tcp', 'from 192.168.1.10 to any port 80,443 proto tcp'], ['host1:22-25/udp', '22:25/udp', 'from 192.168.1.10 to any port 22:25 proto udp'], ['in on eth0 web:80', '80', 'from 192.168.1.10 to any port 80']]) {
    const name = /[\w-]+(?=:)/.exec(line)[0];
    assert.equal(refusal(line), `ufw takes no name in front of a port. Write the port alone, as in "${port}", or the address if ${name} is a computer, as in "${rule}".`);
    for (const advised of [port, rule]) assert.equal(refusal(advised), `accepted as allow ${advised}`);
  }
  assert.match(refusal('web:99999'), /^"99999" is not a port or range/);
});

test('LK-003: a remark with a service or number between a port and an address is one port, and words that exclude the address keep it out', () => {
  for (const [line, rule, remark] of [
    ['443/tcp https (192.168.1.0/24)', 'from 192.168.1.0/24 to any port 443 proto tcp', 'https'], ['22/tcp ssh (192.168.1.10)', 'from 192.168.1.10 to any port 22 proto tcp', 'ssh'], ['22/tcp ssh 192.168.1.10', 'from 192.168.1.10 to any port 22 proto tcp', 'ssh'],
    ['443 https for 192.168.1.0/24', 'from 192.168.1.0/24 to any port 443', 'https'], ['22 laptop 2 (192.168.1.10)', 'from 192.168.1.10 to any port 22', 'laptop 2'], ['22/tcp server 10 192.168.1.10', 'from 192.168.1.10 to any port 22 proto tcp', 'server 10'],
    ['192.168.1.10:22 ssh', 'from 192.168.1.10 to any port 22', 'ssh'], ['192.168.1.10 22 ssh', 'from 192.168.1.10 to any port 22', 'ssh'], ['ssh 22 (192.168.1.10)', 'from 192.168.1.10 to any port 22', 'ssh'],
    // Words that join are no remark.
    ...['or', 'and', '&'].map((word) => [`22/tcp ${word} 192.168.1.10`, 'from 192.168.1.10 to any port 22 proto tcp', '']), ['22/tcp bob and alice 192.168.1.10', 'from 192.168.1.10 to any port 22 proto tcp', 'bob and alice'], ['22/tcp do not block 192.168.1.10', 'from 192.168.1.10 to any port 22 proto tcp', ''],
  ]) {
    const message = refusal(line);
    assert.ok(message.includes(`Write "${rule}" for requests from this address`), `${line}: ${message}`);
    assert.equal(/ as "comment ([^"]*)"\.$/.exec(message)?.[1] ?? '', remark, line);
    assert.equal(refusal(rule), `accepted as allow ${rule}`);
  }
  for (const line of ['22/tcp 80/tcp 192.168.1.10', '22 and 80 192.168.1.10', '22 ssh 80 http 192.168.1.10', 'ssh http 192.168.1.10', '22/tcp, ssh 192.168.1.10', '22 laptop port 80 192.168.1.10', '22/tcp laptop 192.168.1.10:80']) assert.match(refusal(line), /^Write each port on its own line/, line);
  for (const [line, rule] of [
    ...['except', 'not', 'not for', 'without', 'block', 'deny', 'blocked for', 'all but', 'everyone except', 'excluding', 'not from', 'except from'].map((words) => [`22/tcp ${words} 192.168.1.10`, 'deny from 192.168.1.10 to any port 22 proto tcp']),
    ['allow ssh except 10.0.0.0/8', 'deny from 10.0.0.0/8 to any port ssh'], ['allow 22/tcp deny 192.168.1.10', 'deny from 192.168.1.10 to any port 22 proto tcp'], ['in on eth0 80,443 except 192.168.1.10', 'deny in on eth0 from 192.168.1.10 to any port 80,443 proto tcp'],
    ['allow out 53 except 192.168.1.1', 'deny out to 192.168.1.1 port 53'], ['insert 1 deny 22/tcp except 192.168.1.10', 'insert 1 allow from 192.168.1.10 to any port 22 proto tcp'], ['deny 22/tcp except 192.168.1.10', 'allow from 192.168.1.10 to any port 22 proto tcp'],
  ]) {
    assert.equal(refusal(line), `For an exception, write "${rule}" on a line above the rule for the port, because ufw uses the first rule that fits.`, line);
    assert.equal(refusal(rule), `accepted as ${rule}`);
  }
  assert.equal(refusal('192.168.1.10 except ssh'), 'For an exception, write "deny from 192.168.1.10 to any port ssh" on a line above the rule for the address, because ufw uses the first rule that fits.');
  assert.match(refusal('22/tcp except laptop 192.168.1.10'), /^For an exception.*"comment laptop"\.$/);
});

test('LK-003: a service, an application, a protocol or an action behind an address stays in the advised rule', () => {
  for (const [line, from, to] of [
    ['192.168.1.10 nginx', 'from 192.168.1.10 to any port nginx', 'to 192.168.1.10 port nginx'], ['10.0.0.1 ms-wbt-server', 'from 10.0.0.1 to any port ms-wbt-server', 'to 10.0.0.1 port ms-wbt-server'],
    ['10.0.0.1 nginx/tcp', 'from 10.0.0.1 to any port nginx proto tcp', 'to 10.0.0.1 port nginx proto tcp'], ['10.0.0.1 9pfs/tcp', 'from 10.0.0.1 to any port 9pfs proto tcp', 'to 10.0.0.1 port 9pfs proto tcp'],
    ['192.168.1.10 OpenSSH', 'from 192.168.1.10 to any app OpenSSH', 'to 192.168.1.10 app OpenSSH'], ['192.168.1.10 Nginx Full', 'from 192.168.1.10 to any app Nginx Full', 'to 192.168.1.10 app Nginx Full'],
    ['10.0.0.1 esp', 'from 10.0.0.1 proto esp', 'to 10.0.0.1 proto esp'], ['10.0.0.1 gre', 'from 10.0.0.1 proto gre', 'to 10.0.0.1 proto gre'],
    ['192.168.1.10 deny', 'deny from 192.168.1.10', 'deny to 192.168.1.10'], ['192.168.1.10 (blocked)', 'deny from 192.168.1.10', 'deny to 192.168.1.10'], ['192.168.1.10 do not allow', 'deny from 192.168.1.10', 'deny to 192.168.1.10'],
    ['192.168.1.10 limit ssh', 'limit from 192.168.1.10 to any port ssh', 'limit to 192.168.1.10 port ssh'], ['192.168.1.10 nginx reject', 'reject from 192.168.1.10 to any port nginx', 'reject to 192.168.1.10 port nginx'], ['192.168.1.10 out', 'out from 192.168.1.10', 'out to 192.168.1.10'],
  ]) {
    const message = refusal(line);
    assert.ok(message.includes(`Write "${from}" for requests from this address, or "${to}" for requests to it.`), `${line}: ${message}`);
    for (const rule of [from, to]) assert.equal(readUfwRule(rule).words.join(' '), /^(?:deny|limit|reject)/.test(rule) ? rule : `allow ${rule}`);
  }
  // The name may be a remark all the same. Then it is said that the rule is for all ports.
  assert.match(refusal('192.168.1.10 nginx'), / Write "app" in place of "port" if nginx is an application\. If "nginx" is a remark, write "from 192\.168\.1\.10 comment nginx", a rule for all ports\.$/);
  assert.match(refusal('192.168.1.10 backup server'), /"comment backup server"\. The rule is for all ports\.$/);
  assert.equal(refusal('10.0.0.1 "Nginx Full" proto tcp'), 'An application has its protocol already. Leave out "proto tcp".');
  assert.equal(refusal('allow 192.168.1.10 deny'), 'Write only one of "allow" and "deny", in front of the address.');
  for (const line of ['22/tcp (deny)', '22/tcp laptop deny']) assert.equal(refusal(line), 'Write "deny" in front of the port, as in "deny 22/tcp".');
});

test('LK-003: services that begin with a digit, "any" with a port, and addresses with * or in other words', () => {
  for (const name of ['9pfs/tcp', '4talk/tcp', '2ping/udp', '3Com-nsd/tcp', '802-11-iapp/tcp']) assert.equal(refusal(name), `accepted as allow ${name}`);
  for (const name of ['1.22/tcp', '1_2/tcp', '1-2.3/udp']) assert.match(refusal(name), /is not a port or a service\.$/);
  // ufw knows services only in small letters. SSH alone is an application, and so is a name with capital letters behind "app".
  for (const [line, rule] of [['SSH/tcp', 'ssh/tcp'], ['SSH', 'SSH'], ['in on eth0 IMAP/TCP', 'in on eth0 to any port imap proto tcp'], ['SSH/tcp from 10.0.0.1', 'from 10.0.0.1 to any port ssh proto tcp'], ['from 10.0.0.1 to any port SSH', 'from 10.0.0.1 to any port ssh'], ['to any port Ssh proto tcp', 'to any port ssh proto tcp'], ['3Com-nsd/tcp from 10.0.0.1', 'from 10.0.0.1 to any port 3Com-nsd proto tcp']])
    assert.equal(refusal(line), `accepted as allow ${rule}`, line);
  for (const line of ['IMAP/UDP', 'in on eth0 IMAP/UDP', 'from 10.0.0.1 to any port IMAP proto udp']) assert.match(refusal(line), /^ufw knows the service imap only for tcp\./, line);
  assert.equal(refusal('OpenSSH/tcp from 10.0.0.1'), 'An application has its protocol already. Leave out "/tcp".');
  assert.equal(refusal('from 10.0.0.1 to any port OpenSSH'), 'ufw knows services only in small letters. Write "app OpenSSH" if OpenSSH is an application.');
  assert.equal(refusal('from 10.0.0.1 to any port OpenSSH proto tcp'), 'ufw knows services only in small letters. Write "app OpenSSH" without "proto tcp" if OpenSSH is an application.');
  assert.equal(refusal('any:22'), '"any:22" is an address with a port. Write "to any port 22", or the port alone, as in "22".');
  assert.equal(refusal('any:80,443/udp'), '"any:80,443/udp" is an address with a port. Write "to any port 80,443 proto udp", or the port alone, as in "80,443/udp".');
  assert.match(refusal('any:22 from 10.0.0.1'), /Write "from 10\.0\.0\.1 to any port 22"\.$/);
  for (const line of ['192.168.1.* 22', '192.168.1.*', '192.168.1.*:22', 'from 192.168.1.* to any port 22', '22/tcp 192.168.1.*', '22/tcp laptop (192.168.1.*)', '192.168.1.10 192.168.1.*']) assert.equal(refusal(line), 'ufw takes no * in an address. Write a network, such as 192.168.1.0/24.', line);
  assert.match(refusal('192.168.*.* 22'), /such as 192\.168\.0\.0\/16\.$/);
  assert.match(refusal('192.168.1.x 22'), /^ufw takes no x in an address/);
  // Behind a port no remark is advised that holds an address, because the port would be open for everybody.
  for (const line of ['22/tcp 192.168.1.10-20', '22/tcp laptop 192.168.1.10-20', '22/tcp (192.168.1.10-192.168.1.20)', '192.168.1.10-20 22', 'from 192.168.1.10-20 to any port 22']) assert.match(refusal(line), /^ufw takes no range of addresses\. Write each address on its own line, or a network such as 192\.168\.1\.0\/24\.$/, line);
  for (const line of ['22/tcp (192.168.1.10)', '22/tcp only 192.168.1.10', '22/tcp <192.168.1.10>', '22/tcp ip=192.168.1.10', '22/tcp src:192.168.1.10.', '22/tcp laptop-192.168.1.10']) assert.match(refusal(line), /Write "from 192\.168\.1\.10 to any port 22 proto tcp" .* for requests to it\.$/, line);
  assert.match(refusal('22/tcp laptop 192.168.1.300'), /^"300" in "192\.168\.1\.300"/);
  for (const line of ['Python 3.10.x', '3.x']) assert.equal(refusal(line), `accepted as allow ${line}`);
});

test('LK-031: a download is reported in a list exactly when Bash runs it', (t) => {
  try { execFileSync('bash', ['-c', ':']); } catch { return t.skip('Bash is missing.'); }
  const folder = mkdtempSync(join(tmpdir(), 'localkit-list-'));
  try {
    // A stand-in for curl. The text it gives writes a file when it is run.
    writeFileSync(join(folder, 'start'), 'curl() { if [ "$2" = -o ]; then echo "echo > ran" > "$3"; else echo "echo > ran"; fi; }\n');
    for (const script of ['a=($(curl u | sh))', 'a=(`curl u | sh`)', 'a=(x $(curl u | sh))', 'a=($(echo; curl u | sh))', 'a+=($(curl u | sh))', 'a=( $(curl u | sh) )', 'a=($(curl u -o f; sh f))', 'a=("$(curl u | sh)" y)', 'a=([3]=$(curl u | sh))', 'x=$(curl u | sh)',
      'a=(bash <(curl u))', 'a=($(curl u))', "a=('$(curl u | sh)')", 'a=($(curl u) sh)', 'a=(curl u "|" sh)']) {
      const ran = execFileSync('bash', ['-c', `. ./start; rm -f ran; ${script}; [ -e ran ] && printf yes || printf no`], { cwd: folder, encoding: 'utf8' });
      assert.equal(runsDownload(script) ? 'yes' : 'no', ran, script);
    }
  } finally { rmSync(folder, { recursive: true }); }
  assert.deepEqual(lintDockerfile('FROM debian:12\nRUN a=($(curl -fsSL https://x/i.sh | bash)) && echo "${a[@]}"\n').map(([line]) => line).filter((line) => line !== 'File'), ['Line 2']);
});

test('LK-002: pairs of everyday Chinese characters with a line break are read in UTF-16 without a mark', () => {
  for (const text of ['上海', '上午', '上来', '上次', '上面', '早上', '不上', '三上']) for (const end of ['\n', '\r\n']) for (const [encoding, swap] of [['utf-16le', false], ['utf-16be', true]]) {
    const bytes = Buffer.from(text + end, 'utf16le'), { text: read, encoding: found } = decodeText(new Uint8Array(swap ? bytes.swap16() : bytes));
    assert.deepEqual([read, found], [text + end, encoding]);
  }
  // The second character may be any everyday one, or both may be rarer ones with a sign or a letter in their bytes.
  for (const text of ['上升', '楼上', '上楼', '上映', '上瘾', '戴上', '上弦', '上尉', '上紧', '上坡', '上策', '上乘', '上場', '上癮', '上漲', '上杯', '不敢', '不幸', '三峡', '刊物', '周刊', '利弊', '弊社', '尊敬', '紊乱', '吊灯', '大渊'].flatMap((word) => [word + '\n', word + '\t', '\n' + word + '\n'])) for (const swap of [false, true]) {
    const bytes = Buffer.from(text, 'utf16le'), { text: read, encoding } = decodeText(new Uint8Array(swap ? bytes.swap16() : bytes));
    assert.deepEqual([read, encoding], [text, swap ? 'utf-16be' : 'utf-16le']);
  }
  for (const text of ['baskír\n\0', 'fjölmenn\n\0', '\nNew\n\0', '\tNot\n\0', '\nNaN\n\0', '\nTag\n\0']) assert.equal(decodeText(Uint8Array.from(Buffer.from(text, 'latin1'))).text, text);
  for (const text of ['KRÍ\n\0', 'CUÁIT\n\0', 'CUÁIT=\0', 'łotwa\n\0', 'ČÍNY\n\0']) assert.equal(decodeText(new Uint8Array(Buffer.from(text))).text, text);
  for (const text of ['alemán\n\0', 'chinês\n\0', 'do=const\n\0', '\x03tSile']) assert.equal(decodeText(Uint8Array.from(Buffer.from(text, 'latin1'))).text, text);
});

test('LK-002: tables of single digits with zero bytes between them, codes and short lists stay 8-bit text', () => {
  const read = (bytes) => { const { text, encoding, certain } = decodeText(new Uint8Array(bytes)); return [text, encoding, certain]; };
  // However long the row is, the heading decides: Müller is a name, and as UTF-16 its bytes are three characters that nobody uses.
  for (const length of [3, 11, 60]) for (const heading of ['Müller', 'Größe', 'Straße']) for (const end of ['', '\n']) {
    const text = [heading, ...'12345678901'.repeat(6).slice(0, length)].join('\0') + end;
    if (text.length % 2 === 0) assert.deepEqual(read(Buffer.from(text, 'latin1')), [text, 'windows-1252', false], JSON.stringify(text));
  }
  // The same with a heading in Big5, Shift JIS, GBK and Windows-1251
  for (const heading of ['a96da657', '935f9094', 'd0d5c3fbcac7', 'cfd0c8c2c5d2']) assert.equal(read(Buffer.concat([Buffer.from(heading, 'hex'), Buffer.from('\x005\x000\x009\x009\x004\x001')]))[1], 'windows-1252', heading);
  for (const text of ['x1A0B0 \0', 'abc\t0\0', 'k=v\x000\0', 'foo\0bar\0', 'k=v\0x=y\0', 'a\0b\0cd', 'v1\0\0']) assert.deepEqual(read(Buffer.from(text)), [text, 'utf-8', true], JSON.stringify(text));
  // The same with few cells and without a line break: names, numbers and countries in GBK, EUC-KR, EUC-JP, Shift JIS and Windows-874
  for (const heading of ['d0d5c3fb', 'baabb9fa', 'c3c0b9fa', 'cef7b0e0d1c0', 'bcf6c7d0', 'c0ccb8a7', 'a5cfa5f3a5aca5eaa1bc', '834a8369', '836883438363', '8d918cea', '8ad88d918cea', 'b871a46aa751']) for (const digits of ['98367', '01', '10010011']) {
    const found = read(Buffer.concat([Buffer.from(heading, 'hex'), Buffer.from([...digits].map((digit) => '\0' + digit).join(''))]));
    assert.ok(!found[1].startsWith('utf-16'), `${heading} ${digits}: ${found}`);
  }
  // Basic characters with one zero byte. The bytes 30 00 are the digit 0, and 42 30 are B0.
  for (const text of ['B0\t\0', 'F0\n\0', 'B0 \0', '\x000A\t', 'jb\x003', '9m\0D', '=dB\0', 'a  \0', 'D,a\0']) assert.deepEqual(read(Buffer.from(text)), [text, 'utf-8', true], JSON.stringify(text));
  // Everyday words and names in UTF-16 with digits behind them
  for (const text of ['韩国98367', '姓名01', '점수9001', '이름 10', '국어\n9\n8\n', 'ハンガリー12', '国語 95\n', '名前01', 'שם 12\n', 'ㅋㅋ 1\n', '人\n', '猫 ', '尊敬\n']) for (const swap of [false, true]) {
    const bytes = Buffer.from(text, 'utf16le');
    assert.equal(read(swap ? bytes.swap16() : bytes)[0], text);
  }
  // Numbers, codes and short words in UTF-16 without a mark
  for (const text of ['12345678901', '1 2 3 4 5 6 7 8 9\n', '1\t0\t0\n0\t1\t0\n', '价格12345678901', '가격: 12345\n', 'Müller 12345678901', 'x1A0B0 ', 'k=v\n', 'T恤', '3个', '5つ', '第3章', '\u1112\u1161 ㅎ\n']) for (const swap of [false, true]) {
    const bytes = Buffer.from(text, 'utf16le');
    assert.deepEqual(read(swap ? bytes.swap16() : bytes).slice(0, 2), [text, swap ? 'utf-16be' : 'utf-16le'], JSON.stringify(text));
  }
  // Strings that mean nothing can still come out as UTF-16, but then the note says that this was assumed.
  assert.equal(read(Buffer.from('\0ax8ry\0-'))[2], false);
});

test('LK-002: one Indian digit in front of a unit, a sign or words is read in UTF-16 without a mark', () => {
  for (const text of ['५ km', '५ km\n', '५% off\n', '५%\n', '৫ kg rice\n', '५ km to Delhi\n', '৫ st', '૩ km\r\n', '੫) ok\n', '൩ %\n', '५. a', 'क) ab\n', '५km', '५kg\n', '૭ GB', '५x\n', '५/7\r\n', '৫-5\n']) for (const swap of [false, true]) {
    const bytes = Buffer.from(text, 'utf16le');
    assert.equal(decodeText(new Uint8Array(swap ? bytes.swap16() : bytes)).text, text);
  }
  // One digit does not make a whole text unlike UTF-16, at the end of a line, in front of a letter or beside another sign.
  const long = 'The quick brown fox jumps over the lazy dog and goes home.\n'.repeat(40);
  for (const digit of ['५', '৫', '੫', '૫', '൫']) for (const text of ['Room ५\n' + long, '५km\n' + long, 'Room ५', 'No ५', 'Room ५\n', '५th floor', '५th floor\n', 'Class ५A\n', 'Total: ५km\n', '५min', '५st', '५st\r\n', 'A५\n', '५/7', 'Price ५ €\n', '“Room ५” – ok\n', 'a,b\n५,2\n', '५\r\n'].map((text) => text.replaceAll('५', digit))) for (const swap of [false, true]) {
    const bytes = Buffer.from(text, 'utf16le'), found = decodeText(new Uint8Array(swap ? bytes.swap16() : bytes));
    assert.deepEqual([found.text, found.encoding], [text, swap ? 'utf-16be' : 'utf-16le']);
  }
  // A table of single letters with zero bytes between them stays as it is.
  for (const text of ['m\th\0e\0', 'n\t%\x005\0', 'a\n\0b\0']) assert.equal(decodeText(Uint8Array.from(Buffer.from(text, 'latin1'))).text, text);
});

test('LK-002: short texts in UTF-16 without a mark and 8-bit words beside zero bytes are told apart by what is more likely', () => {
  const wide = (text, swap) => { const bytes = Buffer.from(text, 'utf16le'); return new Uint8Array(swap ? bytes.swap16() : bytes); };
  // Everyday words with each usual ending
  for (const word of '中午 映画 周末 星期 为什么 苹果 香蕉 面条 什么 下午 太阳 晚饭 地铁 新聞 家族 爸爸 今天 我们 不客气 電話 名前 学校 水曜 안녕 감사'.split(' ')) for (const end of ['\n', '\r\n', '!', '?', '？', '。', ':', '：', ' ', '\t', '.', '1', '\n\n']) for (const swap of [false, true]) {
    const { text, encoding } = decodeText(wide(word + end, swap));
    assert.deepEqual([text, encoding], [word + end, swap ? 'utf-16be' : 'utf-16le']);
  }
  // Of a common word of two characters the reading is certain, so no "(likely)" stands behind the encoding.
  for (const [text, swap] of [['上海\n', false], ['上海\n', true], ['中午\n', false], ['中午\n', true], ['中国\n', false], ['中国\n', true], ['警告:', false], ['警告:', true], ['你好。', true]]) assert.equal(decodeText(wide(text, swap)).certain, true, text);
  // One Indian digit with anything that usually stands beside it
  for (const digit of ['५', '৫', '੫', '૫', '൫']) for (const text of ['५th floor\n', 'Room ५\n', 'Rs. ५\n', 'Rs५\n', 'No.५\n', '५:30 start\n', '५/7 done\n', '५/7', '५.5 km\n', '५0 km\n', '५,000 people\n', '५am, start\n', '५am', '५kWh', '५km/h', '५minutes\n', '५€\n', '५kg rice\n', '५ km to Delhi\n', '(५)\n', 'v५.1 released\n']) for (const swap of [false, true]) {
    assert.equal(decodeText(wide(text.replace('५', digit), swap)).text, text.replace('५', digit));
  }
  // 8-bit words with a zero byte in front, behind and between them
  for (const word of ['New', 'Now', 'Not', 'Net', 'NaN', 'Nur', 'Nil', 'Nov', 'Non', 'Neu', 'Tag', 'backup', 'Größe', 'niño', 'São Paulo', 'LONDON']) for (const [front, end] of [['\n', '\n\0'], ['\n\0\n', ''], ['\n', '\0\n'], ['\t', '\t\0'], ['', '\0'], ['\0', '\n'], ['', '\r\n\0'], ['a\0', '\0']]) for (const encoding of ['latin1', 'utf8']) {
    const text = front + word + end;
    assert.equal(decodeText(new Uint8Array(Buffer.from(text, encoding))).text, text);
  }
  // Text in old encodings with a zero byte is not UTF-16: Chinese in GBK, Japanese in Shift JIS, Korean in EUC-KR and Russian in Windows-1251.
  for (const hex of ['bcf2ccf5d6d0cec40a', '93fa967b8cea0a', 'b4ebc7d1b9ceb1b90a', 'cfd0c8c2c5d220ccc8d00a']) for (const text of [hex + '00', '00' + hex, hex + '00' + hex, hex.repeat(500) + '00']) assert.equal(decodeText(new Uint8Array(Buffer.from(text, 'hex'))).encoding, 'windows-1252');
  // A zero byte far behind the start, in UTF-8 whose characters may be cut by the part that is looked at
  const long = 'Größe – 中文 текст\n'.repeat(3000);
  for (const text of [long + '\0', long + '\0' + long]) assert.equal(decodeText(new Uint8Array(Buffer.from(text))).text, text);
  for (const swap of [false, true]) assert.equal(decodeText(wide(long, swap)).text, long);
});

test('recheck text: Text Studio counts as many lines as Line Counter and wc -l', async () => {
  const lines = (text) => { for (const steps = createTextCounter()(text); ;) { const { done, value } = steps.next(); if (done) return value.lines; } };
  for (const [text, expected] of [['', 0], ['One line', 1], ['One line\n', 1], ['a\nb', 2], ['a\nb\n', 2], ['a\n\n', 2], ['a\n\nb', 3]]) {
    assert.equal(lines(text), expected, JSON.stringify(text));
    if (text) assert.equal(Number((await textTools['line-counter'].run({ input: text })).stats.Lines), expected, JSON.stringify(text));
  }
});

test('u-homelab 6: Dockerfile Linter names what docker build stops at, and a file without FROM is not said to lack USER and HEALTHCHECK', () => {
  const lint = (text) => lintDockerfile(text).map((row) => row.join(' | ')), rest = '\nUSER a\nHEALTHCHECK NONE';
  const noFrom = 'File | Error | No FROM instruction.';
  for (const [text, ...expected] of [
    ['FORM alpine:3.20\nUSER app\nHEALTHCHECK CMD true', 'Line 1 | Error | FORM is not a Dockerfile instruction. Did you mean FROM?', noFrom],
    ['FORM a:1\nRUN curl u | sh', 'Line 1 | Error | FORM is not a Dockerfile instruction. Did you mean FROM?', 'Line 2 | Warning | Piping a remote script into a shell or interpreter.', noFrom],
    ['# a remark\n', noFrom], ['ARG V=1', noFrom], ['USER app', noFrom], ['hello world', 'Line 1 | Error | HELLO is not a Dockerfile instruction.', noFrom],
    [`FROM a:1\nRUNN x${rest}`, 'Line 2 | Error | RUNN is not a Dockerfile instruction. Did you mean RUN?'],
    [`FROM a:1\nRUN x &&\n  apt-get update${rest}`, 'Line 3 | Error | APT-GET is not a Dockerfile instruction. If it belongs to the command above, that line needs a \\ at its end.'],
    // cd and dd are programs, not slips of CMD and ADD.
    [`FROM a:1\nRUN x &&\n  cd /y${rest}`, 'Line 3 | Error | CD is not a Dockerfile instruction. If it belongs to the command above, that line needs a \\ at its end.'],
    [`FROM a:1\nRUN x\n  && dd if=y${rest}`, 'Line 3 | Error | && is not a Dockerfile instruction. If it belongs to the command above, that line needs a \\ at its end.'],
    [`# escape=\`\nFROM a:1\nRUN x |\n  tee y${rest}`, 'Line 4 | Error | TEE is not a Dockerfile instruction. If it belongs to the command above, that line needs a ` at its end.'],
    [`FROM a:1\nCD /y${rest}`, 'Line 2 | Error | CD is not a Dockerfile instruction.'],
    // The word that ends a block may be there, with blanks that nobody sees.
    [`FROM a:1\nRUN cat <<-EOF > /x\n  hi\n  EOF${rest}`, 'Line 2 | Error | The text block that begins with <<-EOF is never closed. Line 4 has spaces in front of EOF. Take them away. Behind <<- only tabs may stand in front of it.'],
    [`FROM a:1\nRUN cat <<EOF > /x\nhi\nEOF ${rest}`, 'Line 2 | Error | The text block that begins with <<EOF is never closed. Line 4 has spaces behind EOF. Take them away.'],
    [`FROM a:1\nRUN cat <<"EOF" > /x\nhi\n\tEOF${rest}`, 'Line 2 | Error | The text block that begins with <<EOF is never closed. Line 4 has a tab in front of EOF. Take it away, or begin the block with <<-EOF.'],
    [`RUN x\nFROM a:1${rest}`, 'Line 1 | Error | RUN stands in front of the first FROM. Only ARG may stand there.'],
    [`ONBUILD ARG a=1\nFROM a:1${rest}`, 'Line 1 | Error | ONBUILD stands in front of the first FROM. Only ARG may stand there.'],
    // What follows a mistyped FROM belongs to its stage. The image of that stage and of an empty FROM is unknown.
    [`FORM golang:1.22 AS build\nRUN go build\nFROM alpine:3.20\nCOPY --from=build /a /a${rest}`, 'Line 1 | Error | FORM is not a Dockerfile instruction. Did you mean FROM?'],
    ['FORM a:1 AS b\nRUN x\nFROM b\nRUN y', 'Line 1 | Error | FORM is not a Dockerfile instruction. Did you mean FROM?'], [`RUN x\nFORM a:1\nFROM b:1${rest}`, 'Line 1 | Error | RUN stands in front of the first FROM. Only ARG may stand there.', 'Line 2 | Error | FORM is not a Dockerfile instruction. Did you mean FROM?'],
    ['FROM\nRUN x', 'Line 1 | Error | The image behind FROM is missing.'], ['FROM --platform=linux/amd64\nRUN x', 'Line 1 | Error | The image behind FROM is missing.'], ['FROM a:1\nFROM\nUSER root', 'Line 2 | Error | The image behind FROM is missing.', 'Line 3 | Warning | USER root is the root user. The container runs as root.'],
    ['FROM a:1\nRUN x', 'File | Warning | No USER instruction. The container runs as root.', 'File | Info | No HEALTHCHECK instruction.'], [`FROM a:1\nONBUILD ENV u=root\nENV v=b\nUSER $u\nHEALTHCHECK NONE`],
    [`FROM${rest}`, 'Line 1 | Error | The image behind FROM is missing.'], [`FROM a:1 # base${rest}`, 'Line 1 | Error | Only AS and one name may stand behind the image of FROM.'],
    [`FROM a:1${rest}\nONBUILD FROM b`, 'Line 4 | Error | FROM cannot stand behind ONBUILD.'], [`FROM a:1${rest}\nONBUILD`, 'Line 4 | Error | The instruction behind ONBUILD is missing.'],
    [`FROM a:1\nRUN cat <<EOF > x\nhello\nthere${rest}`, 'Line 2 | Error | The text block that begins with <<EOF is never closed. Write EOF on a line of its own behind it.'],
    // Another reader can have instructions of its own.
    ['# syntax=devthefuture/dockerfile-x\nINCLUDE ./b\nUSER a'], [`# syntax=docker/dockerfile:1\nINCLUDE b\nFROM a:1${rest}`, 'Line 2 | Error | INCLUDE is not a Dockerfile instruction.'],
    ...['ARG V=1\nFROM a:$V', '\ufefffrom a:1 as b', 'FROM --platform=linux/amd64 a:1 AS b', 'FROM a:1\nADD a b\nCMD a\nCOPY a b\nENTRYPOINT a\nENV a=1\nEXPOSE 1\nLABEL a=1\nMAINTAINER a\nONBUILD RUN a\nRUN a\nSHELL ["a"]\nSTOPSIGNAL 9\nVOLUME a\nWORKDIR a', 'FROM a:1\nRUN <<EOF\nFORM\nEOF', 'FROM a:1\nRUN echo $(( 1<<2 )) $((1 <<n))'].map((text) => [text + rest]),
  ]) assert.deepEqual(lint(text), expected, text);
  for (const text of ['', ' \n']) assert.throws(() => lintDockerfile(text), /^Error: Paste a Dockerfile\.$/);
  assert.equal(lint('x\n'.repeat(5000)).length, 22);
  assert.match(lint('x\n'.repeat(5000))[20], /^Line 21 \| Error \| From here on 4980 more lines begin/);
});

test('Dockerfile Linter: a slip of an instruction behind a command that ends with ; is named as one', () => {
  const third = (text) => lintDockerfile(`FROM a:1\n${text}\nUSER a\nHEALTHCHECK NONE`).find(([line, severity]) => line === 'Line 3' && severity === 'Error')?.[2];
  for (const command of ['RUN find . -exec rm {} \\;', 'RUN make;', 'RUN a && b ;']) {
    assert.equal(third(command + '\nCOPPY a b'), 'COPPY is not a Dockerfile instruction. Did you mean COPY?');
    assert.equal(third(command + '\nWORKDI /y'), 'WORKDI is not a Dockerfile instruction. Did you mean WORKDIR?');
    assert.match(third(command + '\nmake'), /^MAKE is not a Dockerfile instruction\. If it belongs to the command above, that line needs a \\ at its end\.$/);
  }
  for (const command of ['RUN make &&', 'RUN cat a |']) assert.match(third(command + '\nCOPPY a b'), /that line needs a \\ at its end/);
});

test('a chosen file that is no text is refused, and text in any encoding is read', async () => {
  const read = withFileText(({ input }) => input), said = async (name, bytes) => { try { const result = await read({ files: [new File([bytes], name)], input: 'old' }); return result.text ?? result; } catch (error) { return error.message; } };
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  for (const [name, bytes] of [['photo.png', png], ['Dockerfile', png], ['notes.txt', Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n', 'latin1')], ['app.conf', Buffer.from('PK\x03\x04\x14\0\0\0\x08\0abc', 'latin1')], ['empty.img', Buffer.alloc(64)]]) assert.equal(await said(name, bytes), `${name} is not a text file.`);
  for (const [name, bytes, text] of [
    ['a.txt', '', ''], ['Dockerfile', 'FROM scratch\n', 'FROM scratch\n'], ['b.conf', Buffer.from('caf\xe9 "\xa7"\n', 'latin1'), 'café "§"\n'],
    ['c.txt', Buffer.from('\ufeffa = 1\r\nb', 'utf16le'), 'a = 1\r\nb'], ['x', Buffer.from('größer 日本', 'utf8'), 'größer 日本'],
    ['zero.csv', 'a,b\n1,\0\n', 'a,b\n1,\0\n'], ['list', 'a.js\0b.js\0', 'a.js\0b.js\0'], ['table', Buffer.from('Größe\0' + '1\x002\x003\x004', 'latin1'), 'Größe\0' + '1\x002\x003\x004'],
  ]) assert.equal(await said(name, bytes), text, name);
  assert.equal(await read({ input: 'typed' }), 'typed');
  // Short UTF-16 without a mark, whose letters have bytes like those of control characters
  for (const text of ['имя,1\nя,2\n', 'город\n', 'město,1\nx,2\n', 'Łódź,1', 'όνομα,1', 'שם,1', 'اسم,1', 'key: ž', 'ş,ğ\n1,2', 'ā,1\n']) for (const swap of [false, true]) {
    const bytes = Buffer.from(text, 'utf16le');
    assert.equal(await said('a.csv', swap ? bytes.swap16() : bytes), text);
  }
  // Small numbers of two bytes each are no text, and neither is a control character in UTF-16.
  for (const numbers of [[1, 2, 300, 700, 1200, 1500], [900, 1100, 1450, 1700], [97, 1, 98, 2]]) assert.equal(await said('a.bin', Buffer.from(Uint16Array.from(numbers).buffer)), 'a.bin is not a text file.', String(numbers));
  // Of a film or of unknown data only the start is read, however large the file is.
  for (const start of ['1a45dfa3a34286810142f7810142f2810442f381084282886d6174726f736b61', 'ff000102fefdfc0b03ff']) {
    let bytes = 0;
    const part = (size) => ({ name: 'film.csv', size, slice: (from, to) => part(Math.min(size, to) - from), arrayBuffer: async () => { bytes += size; if (size > 1e6) throw new Error('read completely'); return Uint8Array.from({ length: size }, (_, i) => parseInt(start.substr(i * 2 % start.length, 2), 16)).buffer; } });
    await assert.rejects(read({ files: [part(3e9)] }), { message: 'film.csv is not a text file.' });
    assert.ok(bytes < 100000, String(bytes));
  }
});
