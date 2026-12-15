// IndexedDB katmanı: projeler, varlıklar (görsel/PDF/video), kayıtlar ve kayıt parçaları.
// Büyük medya asla localStorage'a yazılmaz.

const DB_NAME = 'temsil-studio';
const DB_VER = 1;
let _db = null;

function open() {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('assets')) db.createObjectStore('assets', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('recordings')) db.createObjectStore('recordings', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks', { keyPath: 'k' });
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(store, mode, fn) {
  return open().then((db) => new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const s = t.objectStore(store);
    let result;
    const r = fn(s);
    if (r && 'onsuccess' in r) r.onsuccess = () => { result = r.result; };
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  }));
}

export const db = {
  open,
  get: (store, key) => tx(store, 'readonly', (s) => s.get(key)),
  put: (store, val) => tx(store, 'readwrite', (s) => s.put(val)),
  del: (store, key) => tx(store, 'readwrite', (s) => s.delete(key)),
  all: (store) => tx(store, 'readonly', (s) => s.getAll()),
  keys: (store) => tx(store, 'readonly', (s) => s.getAllKeys()),
  range: (store, lo, hi) => tx(store, 'readonly', (s) => s.getAll(IDBKeyRange.bound(lo, hi))),
  rangeKeys: (store, lo, hi) => tx(store, 'readonly', (s) => s.getAllKeys(IDBKeyRange.bound(lo, hi))),
  delRange: (store, lo, hi) => tx(store, 'readwrite', (s) => s.delete(IDBKeyRange.bound(lo, hi))),
};

// --- Kayıt parçaları (parçalı kayıt saklama) ---
const pad = (n) => String(n).padStart(8, '0');
export const chunks = {
  put: (rec, kind, seq, blob) => db.put('chunks', { k: `${rec}|${kind}|${pad(seq)}`, rec, kind, seq, blob }),
  list: (rec, kind) => db.range('chunks', `${rec}|${kind}|`, `${rec}|${kind}|￿`),
  clear: (rec) => db.delRange('chunks', `${rec}|`, `${rec}|￿`),
  /** Tamamlanmamış (kurtarılabilir) kayıt kimlikleri */
  async orphans() {
    const keys = await db.keys('chunks');
    const ids = new Set(keys.map((k) => String(k).split('|')[0]));
    return Array.from(ids);
  },
};

// --- Varlıklar ---
export const assets = {
  async add(blob, name, id) {
    const rec = { id: id || 'a' + Math.random().toString(36).slice(2, 10), blob, name: name || 'dosya', type: blob.type, size: blob.size, created: Date.now() };
    await db.put('assets', rec);
    return rec;
  },
  get: (id) => db.get('assets', id),
  del: (id) => db.del('assets', id),
};

export async function storageInfo() {
  const out = { usage: null, quota: null, persisted: null };
  try {
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      out.usage = e.usage; out.quota = e.quota;
    }
    if (navigator.storage?.persisted) out.persisted = await navigator.storage.persisted();
  } catch { /* yok say */ }
  return out;
}

export async function requestPersist() {
  try { return navigator.storage?.persist ? await navigator.storage.persist() : false; } catch { return false; }
}
