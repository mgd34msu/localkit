import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addressProblem, isNewer } from '../../src/shared/requests.js';
import { changedSettings, describeChange, lastingNotes, listensOn } from '../../src/shared/server-settings.js';

const server = { host: '0.0.0.0', port: 8318, httpsPort: 443, httpsEnabled: false };
const form = { host: '0.0.0.0', httpPort: '8318', httpsPort: '443', httpsEnabled: false };
const page = (address) => new URL(address);
const reply = (change) => ({ ok: true, saved: true, overridden: [], host: server.host, httpPort: server.port, httpsPort: server.httpsPort, httpsEnabled: server.httpsEnabled, ...change });
const describe = (change, address, before = {}) => {
  const { text, links } = describeChange({ ...server, ...before }, reply({ ...before, httpPort: before.port ?? server.port, ...change }), page(address));
  return [text.join(' '), ...links];
};

test('LK-306 LK-278 only changed settings are sent', () => {
  assert.deepEqual(changedSettings(form, server), {});
  assert.deepEqual(changedSettings({ ...form, httpsPort: '8443' }, server), { httpsPort: 8443 });
  assert.deepEqual(changedSettings({ ...form, host: '192.168.1.5' }, { ...server, host: '192.168.1.5' }), {});
  assert.deepEqual(changedSettings({ ...form, httpsEnabled: true, certText: 'c', keyText: 'k' }, server), { httpsEnabled: true, certText: 'c', keyText: 'k' });
  assert.throws(() => changedSettings({ ...form, certText: 'c' }, server), /both/);
});

test('LK-283 ports are checked before they are sent', () => {
  for (const value of ['', '0', '65536', '70000', '-1', '80.5', '1e3', 'abc']) {
    assert.throws(() => changedSettings({ ...form, httpPort: value }, server), /an HTTP port from 1 to 65535/, value);
    assert.throws(() => changedSettings({ ...form, httpsPort: value }, server), /an HTTPS port from 1 to 65535/, value);
  }
});

test('LK-283 the new address uses the host of the page', () => {
  assert.deepEqual(describe({ httpPort: 9000 }, 'http://192.168.1.5:8318/#/settings'), ['LocalKit has a new address. This page no longer reaches it.', 'http://192.168.1.5:9000/']);
  assert.deepEqual(describe({ httpPort: 80 }, 'http://nas.local:8318/'), ['LocalKit has a new address. This page no longer reaches it.', 'http://nas.local/']);
  assert.deepEqual(describe({ httpsEnabled: true }, 'http://nas.local:8318/'), ['Server settings applied.', 'https://nas.local/']);
  assert.deepEqual(describe({ httpsPort: 8443 }, 'http://nas.local:8318/'), ['Server settings applied.']);
  assert.deepEqual(describe({ httpsEnabled: false }, 'https://nas.local/', { httpsEnabled: true }), ['LocalKit has a new address. This page no longer reaches it. HTTPS is off.', 'http://nas.local:8318/']);
  assert.deepEqual(describe({ httpPort: 9000 }, 'https://nas.local/', { httpsEnabled: true }), ['Server settings applied.']);
  assert.deepEqual(describe({ host: '127.0.0.1' }, 'http://192.168.1.5:8318/').slice(1), ['http://127.0.0.1:8318/']);
  assert.match(describe({ host: '127.0.0.1' }, 'http://192.168.1.5:8318/')[0], /only on its own machine/);
  assert.deepEqual(describe({ host: '127.0.0.1' }, 'http://localhost:8318/'), ['Server settings applied.']);
  assert.deepEqual(describe({ host: '0.0.0.0' }, 'http://127.0.0.1:8318/', { host: '127.0.0.1' }), ['Server settings applied.']);
  // Behind Docker or a proxy the address bar shows another port, so no link is guessed.
  assert.deepEqual(describe({ httpPort: 9000 }, 'https://kit.example/'), ['LocalKit now uses port 9000 for HTTP. Change the proxy or port forwarding in front of it too.']);
  assert.deepEqual(describe({ httpsEnabled: true }, 'http://nas.local:9999/'), ['Server settings applied. HTTPS is on, on port 443 of the server.']);
});

test('LK-283 LK-306 the link is right for IPv6 and loopback addresses', () => {
  const own = /^LocalKit now answers only on its own machine\. Other devices, and this address, no longer reach it\.$/;
  const check = ([text, ...links], expected, ...addresses) => {
    assert.match(text, expected);
    assert.deepEqual(links, addresses);
    for (const address of links) assert.ok(URL.canParse(address), address);
  };
  // Moving between IPv4 and IPv6 closes the other one.
  check(describe({ host: '127.0.0.1' }, 'http://[::1]:8318/', { host: '::1' }), own, 'http://127.0.0.1:8318/');
  check(describe({ host: '::1' }, 'http://127.0.0.1:8318/', { host: '127.0.0.1' }), own, 'http://[::1]:8318/');
  check(describe({ host: '::1', httpPort: 80 }, 'http://nas.local:8318/'), own, 'http://[::1]/');
  check(describe({ host: '127.0.0.1' }, 'http://127.0.0.2:8318/', { host: '127.0.0.2' }), own, 'http://127.0.0.1:8318/');
  check(describe({ host: '0.0.0.0' }, 'http://[::1]:8318/', { host: '::1' }), /only at IPv4 addresses/, 'http://127.0.0.1:8318/');
  check(describe({ host: '0.0.0.0' }, 'http://[fd00::5]:8318/', { host: '::' }), /only at IPv4 addresses.*name or IPv4 address of its machine/);
  check(describe({ host: 'fd00::5' }, 'http://192.168.1.5:8318/', { httpsEnabled: true }), /only on fd00::5/, 'https://[fd00::5]/', 'http://[fd00::5]:8318/');
  check(describe({ host: 'fe80::1%eth0' }, 'http://192.168.1.5:8318/'), /only on fe80::1%eth0/);
  check(describe({ httpPort: 9000 }, 'http://[fd00::5]:8318/', { host: '::' }), /new address/, 'http://[fd00::5]:9000/');
  // The page still reaches the server.
  for (const [host, address] of [['::1', 'http://localhost:8318/'], ['::1', 'http://[::1]:8318/'], ['127.0.0.1', 'http://kit.localhost:8318/'], ['::', 'http://192.168.1.5:8318/'], ['::', 'http://[fd00::5]:8318/'], ['0.0.0.0', 'http://nas.local:8318/'], ['FD00:0::5', 'http://[fd00::5]:8318/'], ['192.168.1.5', 'http://192.168.1.5:8318/']]) {
    check(describe({ host }, address, { host: '10.0.0.1' }), /^Server settings applied\.$/);
  }
  assert.deepEqual([listensOn({ host: '::1', port: 8318 }), listensOn({ host: '0.0.0.0', port: 80 })], ['[::1]:8318', '0.0.0.0:80']);
});

test('LK-283 a change that closes the page\'s own address is marked', () => {
  const moved = (change, address, before = {}) => describeChange({ ...server, ...before }, reply({ ...before, httpPort: before.port ?? server.port, overridden: ['PORT'], ...change }), page(address)).moved;
  assert.equal(moved({ httpPort: 9000 }, 'http://nas.local:8318/'), 'LocalKit has a new address. This page no longer reaches it.');
  assert.match(moved({ host: '127.0.0.1' }, 'http://nas.local:8318/'), /its own machine/);
  assert.match(moved({ httpsEnabled: false }, 'https://nas.local/', { httpsEnabled: true }), /new address/);
  for (const [change, address] of [[{ httpsPort: 8443 }, 'http://nas.local:8318/'], [{ httpsEnabled: true }, 'http://nas.local:8318/'], [{ httpPort: 9000 }, 'https://kit.example/'], [{ host: '127.0.0.1' }, 'http://localhost:8318/']]) assert.equal(moved(change, address), undefined, address);
});

test('LK-281 HTTPS that could not start is tried again or left off, as the switch says', () => {
  const failed = { ...server, httpsProblem: 'Port 443 needs elevated permission.' };
  assert.deepEqual(changedSettings({ ...form, httpsEnabled: true }, failed), { httpsEnabled: true });
  assert.deepEqual(changedSettings({ ...form, httpsPort: '8443', httpsEnabled: true }, failed), { httpsPort: 8443, httpsEnabled: true });
  assert.deepEqual(changedSettings({ ...form, httpsEnabled: true, certText: 'c', keyText: 'k' }, failed), { certText: 'c', keyText: 'k', httpsEnabled: true });
  assert.deepEqual(changedSettings({ ...form, httpPort: '9000', httpsEnabled: true }, failed), { httpPort: 9000 }, 'another change does not depend on HTTPS');
  assert.deepEqual(changedSettings(form, failed), { httpsEnabled: false });
  assert.deepEqual(changedSettings({ ...form, httpPort: '9000' }, failed), { httpPort: 9000, httpsEnabled: false });
  assert.deepEqual(describe({ httpsProblem: null }, 'http://nas.local:8318/', { httpsProblem: failed.httpsProblem }), ['Server settings applied. HTTPS is off.']);
});

test('LK-021 LK-278 notes about settings that do not last', () => {
  assert.deepEqual(lastingNotes(reply({})), []);
  assert.match(lastingNotes(reply({ saved: false }))[0], /only until it restarts/);
  assert.match(lastingNotes(reply({ overridden: ['PORT'] }))[0], /PORT from .* applies again/);
  assert.match(lastingNotes(reply({ overridden: ['HOST', 'PORT'] }))[0], /HOST and PORT from .* apply again/);
});

test('LK-020 addresses that the browser cannot check are named', () => {
  for (const address of ['http://192.168.1.5/', 'https://nas.local:8443/x', 'http://localhost:3000']) assert.equal(addressProblem(address), '', address);
  for (const address of ['192.168.1.5:8080', 'localhost:3000', 'nas', '', 'ftp://nas/', 'javascript:1']) assert.match(addressProblem(address), /Not a full address/, address);
  assert.match(addressProblem('http://me:x@nas/'), /user name and password/);
  assert.match(addressProblem('http://192.168.1.5/', 'https:'), /this page uses HTTPS/);
  for (const address of ['https://192.168.1.5/', 'http://127.0.0.1:3000/', 'http://localhost/', 'http://[::1]/']) assert.equal(addressProblem(address, 'https:'), '', address);
});

test('LK-332 versions are compared by number', () => {
  for (const [next, current] of [['v1.1.1', '1.1.0'], ['1.10.0', '1.9.9'], ['2.0', '1.99.99'], ['1.1.0.1', '1.1.0']]) assert.equal(isNewer(next, current), true, next);
  for (const [next, current] of [['1.1.0', '1.1.0'], ['v1.1', '1.1.0'], ['1.0.9', '1.1.0'], ['1.9.0', '1.10.0'], ['0.9.9', '1.0.0']]) assert.equal(isNewer(next, current), false, next);
});
