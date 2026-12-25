import { exec } from 'jsonpath-rfc9535';
import { unpackOrder } from '../shared/key-order.js';

const unescape = key => typeof key === 'number' ? key : key.replace(/\\(u[\da-f]{4}|.)/g, (_, code) => ({ b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' })[code] ?? (code.length > 1 ? String.fromCharCode(parseInt(code.slice(1), 16)) : code));

// { value, path } gives { paths }, the place of each match.
// { records, path, filterPath } gives { kept }, the indexes of the records with a match.
// { done } comes when the work starts, and then at most every 100 ms with the number of finished records.
// `orders` come from packOrder(), like the value or the records.
// With a filterPath, each record that is not a list is queried as { record } with that path instead.
self.onmessage = ({ data: { value, path, records, filterPath, orders } }) => {
  try {
    self.postMessage({ done: 0 });
    if (!records) {
      const paths = [];
      exec(unpackOrder({ data: value, orders }), path, (_, keys) => paths.push(keys.map(unescape)));
      self.postMessage({ paths });
      return;
    }
    const kept = [];
    let reported = Date.now();
    unpackOrder({ data: records, orders }).forEach((record, index) => {
      let found = false;
      const match = () => { found = true; };
      if (filterPath && !Array.isArray(record)) exec({ record }, filterPath, match);
      else exec(record, path, match);
      if (found) kept.push(index);
      if (Date.now() - reported < 100) return;
      reported = Date.now();
      self.postMessage({ done: index + 1 });
    });
    self.postMessage({ kept });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
