let profileName = 'main';
try { profileName = JSON.parse(localStorage.getItem('localkit:active-profile')) || 'main'; } catch { /* default profile */ }
const prefixFor = name => name === 'main' ? 'localkit:' : `localkit:p:${name}:`;
let prefix = prefixFor(profileName);
let channel = null;
try { channel = new BroadcastChannel('localkit-state'); } catch { channel = null; }

export function currentProfile() { return profileName; }
export function listProfiles() {
  try {
    const registry = JSON.parse(localStorage.getItem('localkit:profiles')) || [];
    return [...new Set(['main', ...registry])];
  } catch { return ['main']; }
}
function registerProfile(name) {
  const names = listProfiles();
  if (!names.includes(name)) {
    try { localStorage.setItem('localkit:profiles', JSON.stringify([...names, name])); } catch { /* private mode */ }
  }
}
export function createProfile(name) {
  const clean = String(name || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,23}$/.test(clean) || clean === 'main') return false;
  registerProfile(clean);
  return clean;
}
export function setProfile(name) {
  profileName = name;
  prefix = prefixFor(name);
  registerProfile(name);
  try { localStorage.setItem('localkit:active-profile', JSON.stringify(name)); } catch { /* private mode */ }
}
export function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback; }
  catch { return fallback; }
}
export function save(key, value) {
  try { localStorage.setItem(prefix + key, JSON.stringify(value)); }
  catch { /* Private browsing and storage quotas can disable persistence. */ }
  try { channel?.postMessage({ key, profile: profileName }); } catch { /* no channel */ }
}
export function clearPreferences() {
  Object.keys(localStorage).filter(key => key.startsWith(prefix)).forEach(key => localStorage.removeItem(key));
}
async function openFiles() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('localkit-files', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
async function cachedFileIdb(action, id, file) {
  const database = await openFiles();
  try {
    return await new Promise((resolve, reject) => {
      const store = database.transaction('files', action === 'get' ? 'readonly' : 'readwrite').objectStore('files');
      const request = action === 'put' ? store.put(file, id) : action === 'clear' ? store.clear() : store[action](id);
      let result;
      request.onsuccess = () => { result = request.result; };
      store.transaction.oncomplete = () => resolve(result);
      store.transaction.onerror = () => reject(store.transaction.error);
      store.transaction.onabort = () => reject(store.transaction.error);
    });
  } finally {
    database.close();
  }
}
export async function cachedFile(action, id, file) {
  if (navigator.storage?.getDirectory) {
    try {
      const dir = await navigator.storage.getDirectory();
      const safe = encodeURIComponent(id || '');
      if (action === 'put') {
        const handle = await dir.getFileHandle(safe, { create: true });
        const writable = await handle.createWritable();
        await writable.write(file);
        await writable.close();
        return undefined;
      }
      if (action === 'get') {
        const handle = await dir.getFileHandle(safe);
        return await handle.getFile();
      }
      if (action === 'delete') { await dir.removeEntry(safe).catch(() => {}); return undefined; }
      if (action === 'clear') {
        for (const key of dir.keys()) await dir.removeEntry(key).catch(() => {});
        return undefined;
      }
    } catch (error) {
      if (error?.name === 'NotFoundError') return undefined;
      /* Fall through to IndexedDB. */
    }
  }
  return cachedFileIdb(action, id, file);
}
const toB64 = bytes => btoa(String.fromCharCode(...bytes));
const fromB64 = text => Uint8Array.from(atob(text), char => char.codePointAt(0));
async function backupKey(passphrase, salt) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 150000, hash: 'SHA-256' }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
export async function encryptText(text, passphrase) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await backupKey(passphrase, salt);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text));
  return { app: 'localkit-backup', v: 1, salt: toB64(salt), iv: toB64(iv), data: toB64(new Uint8Array(data)) };
}
export async function decryptText(payload, passphrase) {
  if (payload?.app !== 'localkit-backup') throw new Error('Not an encrypted LocalKit backup.');
  const key = await backupKey(passphrase, fromB64(payload.salt));
  const decoded = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(payload.iv) }, key, fromB64(payload.data));
  return new TextDecoder().decode(decoded);
}
