// IndexedDB 持久化：台阶 / 岩性 / 设计方案
// 轻量封装，无第三方依赖。数据库名 bench-blast-db，版本 1。

import type { Bench, Lithology, Design } from './types';
import { seedBenches, seedLithologies, seedDesigns } from './seed';

const DB_NAME = 'bench-blast-db';
const DB_VERSION = 1;
const STORE_BENCH = 'benches';
const STORE_LITHO = 'lithologies';
const STORE_DESIGN = 'designs';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_BENCH)) db.createObjectStore(STORE_BENCH, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_LITHO)) db.createObjectStore(STORE_LITHO, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORE_DESIGN)) db.createObjectStore(STORE_DESIGN, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDB().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function idbGetAll<T>(store: string): Promise<T[]> {
  return tx<T[]>(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
}

export async function idbPut<T>(store: string, value: T): Promise<void> {
  await tx(store, 'readwrite', (s) => s.put(value as never));
}

export async function idbDelete(store: string, id: string): Promise<void> {
  await tx(store, 'readwrite', (s) => s.delete(id));
}

export const benchStore = {
  list: () => idbGetAll<Bench>(STORE_BENCH),
  save: (b: Bench) => idbPut(STORE_BENCH, b),
  remove: (id: string) => idbDelete(STORE_BENCH, id),
};

export const lithoStore = {
  list: () => idbGetAll<Lithology>(STORE_LITHO),
  save: (l: Lithology) => idbPut(STORE_LITHO, l),
  remove: (id: string) => idbDelete(STORE_LITHO, id),
};

export const designStore = {
  list: () => idbGetAll<Design>(STORE_DESIGN),
  save: (d: Design) => idbPut(STORE_DESIGN, d),
  remove: (id: string) => idbDelete(STORE_DESIGN, id),
};

/** 首次启动写入内置测试数据（4 个测试台阶 + 岩性 + 对照方案） */
export async function ensureSeedData(): Promise<{ benches: Bench[]; lithologies: Lithology[]; designs: Design[] }> {
  const [benches, lithologies, designs] = await Promise.all([
    benchStore.list(),
    lithoStore.list(),
    designStore.list(),
  ]);

  if (benches.length === 0) {
    await Promise.all(seedBenches().map((b) => benchStore.save(b)));
  }
  if (lithologies.length === 0) {
    await Promise.all(seedLithologies().map((l) => lithoStore.save(l)));
  }
  if (designs.length === 0) {
    const bs = benches.length ? benches : seedBenches();
    const ls = lithologies.length ? lithologies : seedLithologies();
    await Promise.all(seedDesigns(bs, ls).map((d) => designStore.save(d)));
  }

  const [b2, l2, d2] = await Promise.all([benchStore.list(), lithoStore.list(), designStore.list()]);
  return { benches: b2.sort((a, b) => a.createdAt - b.createdAt), lithologies: l2.sort((a, b) => a.createdAt - b.createdAt), designs: d2.sort((a, b) => a.createdAt - b.createdAt) };
}

/** 重置为内置演示数据（清空三个 store 后重新播种） */
export async function resetAllData(): Promise<{ benches: Bench[]; lithologies: Lithology[]; designs: Design[] }> {
  const db = await openDB();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction([STORE_BENCH, STORE_LITHO, STORE_DESIGN], 'readwrite');
    t.objectStore(STORE_BENCH).clear();
    t.objectStore(STORE_LITHO).clear();
    t.objectStore(STORE_DESIGN).clear();
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
  });
  return ensureSeedData();
}
