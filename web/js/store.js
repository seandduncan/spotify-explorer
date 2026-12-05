// Keeps the imported dataset in this browser (IndexedDB), so it survives reloads without re-importing.
const DB = 'spotify-explorer', STORE = 'kv', KEY = 'dataset';

function open() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
function tx(mode, fn) {
  return open().then(db => new Promise((res, rej) => {
    const t = db.transaction(STORE, mode), s = t.objectStore(STORE);
    const req = fn(s);
    t.oncomplete = () => { db.close(); res(req && req.result); };
    t.onerror = t.onabort = () => { db.close(); rej(t.error); };
  }));
}
export const loadDataset = () => tx('readonly', s => s.get(KEY)).catch(() => null);
export const saveDataset = (d) => tx('readwrite', s => s.put(d, KEY));
export const clearDataset = () => tx('readwrite', s => s.delete(KEY));
