function isLAN(hostname) {
  if (hostname === 'localhost' || hostname === '[::1]' || /^\[(?:f[c-d][\da-f]{2}|fe[89ab][\da-f]):/i.test(hostname)) return true;
  if (!/^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)) return false;
  const [a, b] = hostname.split('.').map(Number);
  return a === 127 || a === 10 || a === 192 && b === 168 || a === 172 && b >= 16 && b <= 31 || a === 169 && b === 254;
}

self.onmessage = async ({ data }) => {
  try {
    const url = new URL(data.url);
    if (!['http:', 'https:'].includes(url.protocol) || !isLAN(url.hostname) || url.username || url.password) {
      throw new Error('Enter a LAN IP address or localhost. Public URLs and URL credentials are unavailable.');
    }
    const headers = new Headers();
    for (const line of data.headers.split(/\r?\n/).filter(value => value.trim())) {
      const offset = line.indexOf(':');
      if (offset < 1) throw new Error('Enter headers as one Name: value pair per line.');
      headers.append(line.slice(0, offset).trim(), line.slice(offset + 1).trim());
    }
    const response = await fetch(url, {
      method: data.method, headers, redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      ...(!['HEAD', 'GET'].includes(data.method) && data.body ? { body: data.body } : {}),
    });
    let body = '', truncated = false;
    if (response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      const max = 1024 * 1024;
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value.length + total > max) {
          body += decoder.decode(value.slice(0, max - total), { stream: true });
          truncated = true;
          await reader.cancel();
          break;
        }
        total += value.length;
        body += decoder.decode(value, { stream: true });
      }
      body += decoder.decode();
    }
    self.postMessage({ status: response.status, statusText: response.statusText, url: response.url, headers: [...response.headers], body, truncated });
  } catch (error) {
    self.postMessage({ error: error instanceof TypeError && error.message === 'Failed to fetch' ? 'The browser could not reach that LAN endpoint. Check CORS, protocol, and connectivity.' : error.message });
  }
};
