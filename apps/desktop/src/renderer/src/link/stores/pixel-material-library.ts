import { pixelMaterialSchema, type PixelMaterial } from '@tb/schema';

const STORE = 'materials';
export type MaterialEntry = { id: string; name: string };

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore, done: (result: T) => void) => void): Promise<T> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('tblink-pixel-materials', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE).createIndex('name', 'name');
    request.onerror = () => reject(request.error ?? new Error('灯箱素材库未能打开'));
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = database.transaction(STORE, mode);
      let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error ?? new Error('灯箱素材库未能完成读写'));
      action(tx.objectStore(STORE), value => { result = value; });
    });
  } finally { database.close(); }
}

export const pixelMaterialLibrary = {
  list(): Promise<MaterialEntry[]> {
    return transaction('readonly', (store, done) => {
      const entries: MaterialEntry[] = [];
      const req = store.index('name').openKeyCursor();
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) { done(entries); return; }
        if (typeof cursor.primaryKey !== 'string' || typeof cursor.key !== 'string') { store.transaction.abort(); return; }
        entries.push({ id: cursor.primaryKey, name: cursor.key }); cursor.continue();
      };
    });
  },
  async presets(entries: MaterialEntry[]): Promise<Map<string, PixelMaterial>> {
    const overrides = entries.filter(entry => entry.id.startsWith('preset:'));
    return new Map(await Promise.all(overrides.map(async entry => [entry.id, await pixelMaterialLibrary.load(entry.id)] as const)));
  },
  async load(id: string): Promise<PixelMaterial> {
    const value = await transaction<unknown>('readonly', (store, done) => {
      const req = store.get(id); req.onsuccess = () => done(req.result);
    });
    return pixelMaterialSchema.parse(value);
  },
  remove(id: string): Promise<void> {
    return transaction('readwrite', (store, done) => { store.delete(id); done(undefined); });
  },
  async save(material: PixelMaterial, id: string = crypto.randomUUID()): Promise<string> {
    const valid = pixelMaterialSchema.parse(material);
    return transaction('readwrite', (store, done) => { store.put(valid, id); done(id); });
  }
};
