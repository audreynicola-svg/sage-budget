// IndexedDB persistence: one object store per collection, a key/value store and backup snapshots.
import { COLLECTIONS } from './model.js';

const DB_NAME = 'sage-budget';
const DB_VERSION = 1;
let dbp = null;

export function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    if (!('indexedDB' in globalThis)) return reject(new Error('IndexedDB is not available'));
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const c of COLLECTIONS) if (!db.objectStoreNames.contains(c)) db.createObjectStore(c, { keyPath: 'id' });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots', { keyPath: 'id' });
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); location.reload(); };
      resolve(db);
    };
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Database is blocked by another open tab. Close other tabs and reload.'));
  });
  return dbp;
}

const done = (tx) => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('Transaction aborted')); });
const reqP = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

export async function loadAll() {
  const db = await openDB();
  const tx = db.transaction([...COLLECTIONS, 'kv'], 'readonly');
  const out = {};
  await Promise.all(COLLECTIONS.map(async (c) => { out[c] = await reqP(tx.objectStore(c).getAll()); }));
  const kv = await reqP(tx.objectStore('kv').getAll());
  for (const { key, value } of kv) out[key] = value;
  return out;
}

/** ops: [{store, op:'put'|'delete'|'clear', value?, key?}] — applied atomically. */
export async function write(ops) {
  if (!ops.length) return;
  const db = await openDB();
  const stores = [...new Set(ops.map((o) => o.store))];
  const tx = db.transaction(stores, 'readwrite');
  for (const o of ops) {
    const st = tx.objectStore(o.store);
    if (o.op === 'put') st.put(o.value);
    else if (o.op === 'delete') st.delete(o.key);
    else if (o.op === 'clear') st.clear();
  }
  await done(tx);
}

export async function listSnapshots() {
  const db = await openDB();
  const all = await reqP(db.transaction('snapshots').objectStore('snapshots').getAll());
  return all.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}
export async function getSnapshot(id) {
  const db = await openDB();
  return reqP(db.transaction('snapshots').objectStore('snapshots').get(id));
}
export async function putSnapshot(snap, keep = 8) {
  await write([{ store: 'snapshots', op: 'put', value: snap }]);
  const all = await listSnapshots();
  const extra = all.slice(keep);
  if (extra.length) await write(extra.map((s) => ({ store: 'snapshots', op: 'delete', key: s.id })));
}
export async function deleteSnapshot(id) { await write([{ store: 'snapshots', op: 'delete', key: id }]); }
