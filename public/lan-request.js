function isLAN(hostname) {
  if (hostname === 'localhost' || hostname === '[::1]' || /^\[(?:f[c-d][\da-f]{2}|fe[89ab][\da-f]):/i.test(hostname)) return true;
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false;
  const [a, b] = hostname.split('.').map(Number);
  return a === 127 || a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31 || a === 169 && b === 254;
}

// Browsers open at most six connections to one server, and a few hundred in all. Further requests would wait in the browser
// while their time runs, so they start here when others have ended.
const PER_SERVER = 6, IN_ALL = 100;
const servers = new Map(); // origin -> { running, waiting }
let running = 0;
function enqueue(job) {
  const { origin } = new URL(job.url);
  if (!servers.has(origin)) servers.set(origin, { running: 0, waiting: [] });
  servers.get(origin).waiting.push(job);
  startNext();
}
function startNext() {
  for (const server of servers.values()) {
    while (running < IN_ALL && server.running < PER_SERVER && server.waiting.length) {
      running++;
      server.running++;
      check(server.waiting.shift()).then(() => { running--; server.running--; startNext(); });
    }
  }
}
// Reports whether an address answers. The browser hides the status of other sites ("opaque").
async function check({ id, url, seconds }) {
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  try {
    const response = await fetch(url, { mode: 'no-cors', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(seconds * 1000) });
    self.postMessage({ id, reached: true, status: response.type === 'opaque' ? null : response.status, ms: ms() });
  } catch { self.postMessage({ id, reached: false, status: null, ms: ms() }); }
}
async function latestRelease({ id, seconds }) {
  try {
    const response = await fetch('https://api.github.com/repos/mgd34msu/localkit/releases/latest', { headers: { Accept: 'application/vnd.github+json' }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(seconds * 1000) });
    const release = response.ok ? await response.json() : null;
    self.postMessage({ id, reached: true, status: response.status, tag: release?.tag_name, url: release?.html_url });
  } catch { self.postMessage({ id, reached: false, status: null }); }
}

// Reads the bytes of an answer as browsers do: a byte order mark tells the encoding, otherwise the Content-Type does.
// Without both, or with a name that browsers do not know, it is UTF-8.
const byteOrderMarks = [[[0xef, 0xbb, 0xbf], 'utf-8'], [[0xff, 0xfe], 'utf-16le'], [[0xfe, 0xff], 'utf-16be']];
function bodyDecoder(contentType, bytes) {
  const [, marked] = byteOrderMarks.find(([mark]) => mark.every((byte, i) => bytes[i] === byte)) || [];
  if (marked) return new TextDecoder(marked);
  const [, quoted, plain] = /;\s*charset\s*=\s*(?:"([^"]*)"|([^\s;,"]+))/i.exec(contentType || '') || [];
  try { return new TextDecoder(quoted ?? plain ?? 'utf-8'); } catch { return new TextDecoder(); }
}

self.onmessage = async ({ data }) => {
  if (data.kind === 'check') { enqueue(data); return; }
  if (data.kind === 'release') { latestRelease(data); return; }
  try {
    const url = /^\s*https?:\/\//i.test(data.url) && URL.canParse(data.url) ? new URL(data.url) : null;
    if (!url) throw new Error('Enter a full address with http:// or https://, such as http://192.168.1.10:8080/');
    // The name under which this page was opened belongs to a server that the user has chosen.
    const own = self.location.hostname;
    if (!(isLAN(url.hostname) || url.hostname === own) || url.username || url.password) {
      throw new Error(`Enter a LAN IP address${isLAN(own) ? '' : `, ${own}`} or localhost. Public URLs and URL credentials are unavailable.`);
    }
    const headers = new Headers();
    for (const line of data.headers.split(/\r?\n/).filter(value => value.trim())) {
      const offset = line.indexOf(':');
      if (offset < 1) throw new Error('Enter headers as one Name: value pair per line.');
      const name = line.slice(0, offset).trim();
      if (!/^[\w!#$%&'*+.^`|~-]+$/.test(name)) throw new Error(`“${name}” cannot be the name of a header. Use letters, digits and hyphens, without spaces.`);
      try { headers.append(name, line.slice(offset + 1).trim()); } catch { throw new Error(`The value of the header ${name} has characters that cannot be sent.`); }
    }
    const response = await fetch(url, {
      method: data.method, headers, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      ...(!['HEAD', 'GET'].includes(data.method) && data.body ? { body: data.body } : {}),
    });
    let body = '', truncated = false;
    if (response.body) {
      const reader = response.body.getReader();
      const max = 1024 * 1024, chunks = [];
      let total = 0;
      while (!truncated) {
        const { done, value } = await reader.read();
        if (done) break;
        truncated = value.length + total > max;
        chunks.push(truncated ? value.subarray(0, max - total) : value);
        total += chunks.at(-1).length;
      }
      if (truncated) await reader.cancel();
      const bytes = new Uint8Array(total);
      let at = 0;
      for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
      // At the limit, the last character may be cut in two.
      body = bodyDecoder(response.headers.get('content-type'), bytes).decode(bytes, { stream: truncated });
    }
    self.postMessage({ status: response.status, statusText: response.statusText, url: response.url, headers: [...response.headers], body, truncated });
  } catch (error) {
    self.postMessage({ error: error instanceof TypeError && error.message === 'Failed to fetch' ? 'The browser could not reach that LAN endpoint. Check CORS, protocol, and connectivity.' : error.message });
  }
};
