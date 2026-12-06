// IndexedDB 持久化：爆破设计方案
import type { Design } from './types';
import { seedDesigns } from './design';

const DB_NAME = 'bench-blast-db';
const DB_VERSION = 1;
const STORE = 'designs';
const META = 'meta';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const store = db.createObjectStore(STORE, { keyPath: 'id' });
        store.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains(META)) db.createObjectStore(META);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = run(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function getAllDesigns(): Promise<Design[]> {
  const all = await tx<Design[]>(STORE, 'readonly', (s) => s.getAll() as IDBRequest<Design[]>);
  all.sort((a, b) => a.updatedAt - b.updatedAt);
  return all;
}

export async function saveDesign(design: Design): Promise<void> {
  design.updatedAt = Date.now();
  await tx(STORE, 'readwrite', (s) => s.put(design));
}

export async function deleteDesign(id: string): Promise<void> {
  await tx(STORE, 'readwrite', (s) => s.delete(id));
}

export async function getMeta(key: string): Promise<unknown> {
  try {
    return await tx(META, 'readonly', (s) => s.get(key));
  } catch {
    return undefined;
  }
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await tx(META, 'readwrite', (s) => s.put(value, key));
}

/** 首次启动写入四个内置测试台阶；返回当前全部方案 */
export async function ensureSeeded(): Promise<Design[]> {
  const seeded = await getMeta('seeded-v1');
  if (!seeded) {
    const seeds = seedDesigns();
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = db.transaction([STORE, META], 'readwrite');
      const st = t.objectStore(STORE);
      for (const d of seeds) st.put(d);
      t.objectStore(META).put(true, 'seeded-v1');
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  }
  return getAllDesigns();
}

/** 恢复四个内置测试台阶（覆盖同名 tb-* 记录） */
export async function resetSeeds(): Promise<Design[]> {
  const seeds = seedDesigns();
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORE, 'readwrite');
    const st = t.objectStore(STORE);
    for (const d of seeds) st.put(d);
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  return getAllDesigns();
}
