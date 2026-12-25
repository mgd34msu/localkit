// Dockerfile Linter, firewall rules and text encodings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { lintDockerfile, runsDownload } from '../../src/shared/dockerfile.js';
import { decodeText } from '../../src/shared/decode.js';
import { readUfwRule } from '../../src/shared/ufw.js';

const refusal = (line) => { try { return `accepted as ${readUfwRule(line).words.join(' ')}`; } catch (error) { return error.message; } };

test('LK-003: the rules that UFW Builder advises for an address with ports are rules that it accepts', () => {
  for (const [line, ...rules] of [
    ['192.168.1.10:22', 'from 192.168.1.10 to any port 22', 'to 192.168.1.10 port 22'],
    ['192.168.1.10:22/udp', 'from 192.168.1.10 to any port 22 proto udp', 'to 192.168.1.10 port 22 proto udp'],
    ['192.168.1.10:22-25', 'from 192.168.1.10 to any port 22:25 proto tcp', 'to 192.168.1.10 port 22:25 proto tcp'],
    ['[fd00::1]:80,443', 'from fd00::1 to any port 80,443 proto tcp', 'to fd00::1 port 80,443 proto tcp'],
    ['from 10.0.0.0/8:80,443/udp', 'from 10.0.0.0/8 to any port 80,443 proto udp'],
    ['in on eth0 192.168.1.5:22', 'from 192.168.1.5 to any port 22', 'to 192.168.1.5 port 22'],
    ['in on eth0 192.168.1.5', 'from 192.168.1.5'],
  ]) {
    const message = refusal(line);
    for (const rule of rules) {
      assert.ok(message.includes(`"${rule}"`), `${line}: ${message}`);
      assert.equal(readUfwRule(rule).words.join(' '), `allow ${rule}`);
    }
  }
});

test('LK-003: an address or port that no rule can hold is named, without advice to use it', () => {
  for (const [line, message] of [
    ['10.0.0.1:99999', /^"99999" is not a port or range/], ['to 10.0.0.1:0', /^"0" is not a port or range/], ['10.0.0.1:25-22', /^"25:22" is not a port or range/],
    ['192.168.1.300:22', /^"300" in "192\.168\.1\.300" is not a number from 0 to 255/], ['1.2.3:22', /^"1\.2\.3" is not an IPv4 address/], ['10.0.0.1/33:22', /prefix length "33"/], ['[fd00:::1]:22', /is not an IPv6 address/],
    ['22:80:443', /^"22:80:443" is not a port or range/],
  ]) {
    assert.match(refusal(line), message, line);
    assert.doesNotMatch(refusal(line), /Write "/, line);
  }
  for (const line of ['22/tcp 80/tcp', '22/tcp and 80/tcp']) assert.match(refusal(line), /^Write each port on its own line/);
  assert.deepEqual(['1. 22/tcp', '- 22/tcp', '6000:6007/tcp', 'a.b.c', 'in on eth0 22'].map(refusal), ['accepted as allow 22/tcp', 'accepted as allow 22/tcp', 'accepted as allow 6000:6007/tcp', 'accepted as allow a.b.c', 'accepted as allow in on eth0 to any port 22']);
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
  for (const text of ['alemán\n\0', 'chinês\n\0', 'do=const\n\0', '\x03tSile']) assert.equal(decodeText(Uint8Array.from(Buffer.from(text, 'latin1'))).text, text);
});

test('u-homelab 6: Dockerfile Linter names what docker build stops at, and a file without FROM is not said to lack USER and HEALTHCHECK', () => {
  const lint = (text) => lintDockerfile(text).map((row) => row.join(' | ')), rest = '\nUSER a\nHEALTHCHECK NONE';
  const noFrom = 'File | Error | No FROM instruction.';
  for (const [text, ...expected] of [
    ['FORM alpine:3.20\nUSER app\nHEALTHCHECK CMD true', 'Line 1 | Error | FORM is not a Dockerfile instruction. Did you mean FROM?', noFrom],
    ['FORM a:1\nRUN curl u | sh', 'Line 1 | Error | FORM is not a Dockerfile instruction. Did you mean FROM?', 'Line 2 | Warning | Piping a remote script into a shell or interpreter.', noFrom],
    ['# a remark\n', noFrom], ['ARG V=1', noFrom], ['USER app', noFrom], ['hello world', 'Line 1 | Error | HELLO is not a Dockerfile instruction.', noFrom],
    [`FROM a:1\nRUNN x${rest}`, 'Line 2 | Error | RUNN is not a Dockerfile instruction. Did you mean RUN?'],
    [`FROM a:1\nRUN x &&\n  apt-get update${rest}`, 'Line 3 | Error | APT-GET is not a Dockerfile instruction.'],
    [`RUN x\nFROM a:1${rest}`, 'Line 1 | Error | RUN stands in front of the first FROM. Only ARG may stand there.'],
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
