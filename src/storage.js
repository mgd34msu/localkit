const prefix = 'localkit:';
export function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(prefix + key)) ?? fallback; }
  catch { return fallback; }
}
export function save(key, value) {
  try { localStorage.setItem(prefix + key, JSON.stringify(value)); }
  catch { /* Private browsing and storage quotas can disable persistence. */ }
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
export async function cachedFile(action, id, file) {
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
