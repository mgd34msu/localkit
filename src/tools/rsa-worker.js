import { newRsaKey } from '../shared/rsa.js';

self.onmessage = ({ data: bits }) => {
  try { self.postMessage(newRsaKey(bits)); } catch (error) { self.postMessage({ error: error.message }); }
};
