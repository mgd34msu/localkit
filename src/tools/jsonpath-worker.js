import { exec } from 'jsonpath-rfc9535';

self.onmessage = ({ data: { value, path } }) => {
  try {
    const unescape = key => typeof key === 'number' ? key : key.replace(/\\(u[\da-f]{4}|.)/g, (_, code) => ({ b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' })[code] ?? (code.length > 1 ? String.fromCharCode(parseInt(code.slice(1), 16)) : code));
    const paths = [];
    exec(value, path, (_, keys) => paths.push(keys.map(unescape)));
    self.postMessage({ paths });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
