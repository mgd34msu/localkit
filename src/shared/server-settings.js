// The server part of Settings: which changes the page sends to /api/server, and how it describes the reply.

const port = (text, label) => {
  const value = /^\d{1,5}$/.test(String(text).trim()) ? Number(text) : 0;
  if (value < 1 || value > 65535) throw new Error(`Enter ${label} port from 1 to 65535.`);
  return value;
};

// Compares the form with what the server reported last and returns only the changed settings, so that
// the server does not take over values the user never touched. Throws when a value cannot be used.
export function changedSettings(form, server) {
  const next = { host: form.host, httpPort: port(form.httpPort, 'an HTTP'), httpsPort: port(form.httpsPort, 'an HTTPS'), httpsEnabled: Boolean(form.httpsEnabled) };
  // The switch also shows on when HTTPS could not start.
  const now = { host: server.host, httpPort: server.port, httpsPort: server.httpsPort, httpsEnabled: server.httpsEnabled || Boolean(server.httpsProblem) };
  const changes = Object.fromEntries(Object.entries(next).filter(([key, value]) => value !== now[key]));
  if (Boolean(form.certText) !== Boolean(form.keyText)) throw new Error('Choose both the certificate and the key, or neither.');
  if (form.certText) Object.assign(changes, { certText: form.certText, keyText: form.keyText });
  // Tries again with another port or certificate, or when nothing else is to be changed.
  if (server.httpsProblem && next.httpsEnabled && (changes.httpsPort || changes.certText || !Object.keys(changes).length)) changes.httpsEnabled = true;
  return changes;
}

const link = (scheme, host, number) => `${scheme}://${host}${number === (scheme === 'https' ? 443 : 80) ? '' : ':' + number}/`;
// A host as location.hostname spells it, with IPv6 in brackets. Empty when no address can hold it, such as fe80::1%eth0.
const hostname = host => { try { return new URL(`http://${host.includes(':') ? `[${host}]` : host}`).hostname; } catch { return ''; } };
export const listensOn = ({ host, port }) => `${host?.includes(':') ? `[${host}]` : host}:${port}`;
// Whether a server that listens on `host` answers a page that was opened under the name `name`.
function reaches(host, name) {
  if (host === '::') return true;
  if (host === '0.0.0.0') return !name.startsWith('[');
  if (/^(.+\.)?localhost$/.test(name)) return ['127.0.0.1', '::1'].includes(host);
  return hostname(host) === name;
}

// `before` is the server report from before the change, `reply` the answer to it and `page` is location.
// Returns sentences and the addresses where LocalKit can be opened now. `moved` is set when the page's
// own address no longer reaches the server.
export function describeChange(before, reply, page) {
  const secure = page.protocol === 'https:';
  const pagePort = Number(page.port) || (secure ? 443 : 80);
  // Behind Docker or a proxy, the server's ports are not the ones in the address bar.
  const direct = secure ? before.httpsEnabled && pagePort === before.httpsPort : pagePort === before.port;
  // The server gave up the address that this page was opened with.
  const left = reply.host !== before.host && !reaches(reply.host, page.hostname);
  const host = !left ? page.hostname : reply.host !== '0.0.0.0' ? hostname(reply.host) : page.hostname === '[::1]' ? '127.0.0.1' : '';
  const http = link('http', host, reply.httpPort), https = link('https', host, reply.httpsPort);
  const httpClosed = reply.httpPort !== before.port;
  const httpsClosed = before.httpsEnabled && (!reply.httpsEnabled || reply.httpsPort !== before.httpsPort);
  const closed = direct ? secure ? httpsClosed : httpClosed : httpClosed || httpsClosed;
  const httpsChanged = reply.httpsEnabled !== before.httpsEnabled || reply.httpsEnabled && reply.httpsPort !== before.httpsPort;
  const text = [], links = [];
  let moved;
  if (left && /^(127\.|::1$)/.test(reply.host)) moved = `LocalKit now answers only on its own machine.${direct ? ' Other devices, and this address, no longer reach it.' : ''}`;
  else if (left && reply.host === '0.0.0.0') moved = `LocalKit now answers only at IPv4 addresses, and this page was opened with an IPv6 address.${host ? '' : ' Open it with the name or IPv4 address of its machine.'}`;
  else if (left) moved = `LocalKit now answers only on ${reply.host}.`;
  else if (closed && direct) moved = 'LocalKit has a new address. This page no longer reaches it.';
  if (moved) text.push(moved);
  else if (closed) text.push(`LocalKit now uses port ${reply.httpPort} for HTTP${reply.httpsEnabled ? ` and ${reply.httpsPort} for HTTPS` : ''}. Change the proxy or port forwarding in front of it too.`);
  else text.push('Server settings applied.');
  if (moved) links.push(...(!host ? [] : reply.httpsEnabled ? [https, http] : [http]));
  else if (httpsChanged && reply.httpsEnabled && !closed) {
    if (direct) links.push(https); else text.push(`HTTPS is on, on port ${reply.httpsPort} of the server.`);
  }
  if ((httpsChanged || before.httpsProblem && !reply.httpsProblem) && !reply.httpsEnabled) text.push('HTTPS is off.');
  return { text: [...text, ...lastingNotes(reply)], links, moved };
}

// Whether the change is still there after the next start of the server.
export function lastingNotes(reply) {
  const notes = [];
  if (reply.saved === false) notes.push('The server could not write its settings file, so this lasts only until it restarts.');
  if (reply.overridden?.length) notes.push(`After a restart, ${new Intl.ListFormat('en').format(reply.overridden)} from the server's environment or .env file ${reply.overridden.length === 1 ? 'applies' : 'apply'} again.`);
  return notes;
}
