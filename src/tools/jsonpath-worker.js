import { query } from 'jsonpath-rfc9535';

self.onmessage = ({ data: { value, path } }) => {
  try {
    self.postMessage({ matches: query(value, path) });
  } catch (error) {
    self.postMessage({ error: error.message });
  }
};
