import { deskSceneSchema, type DeskScene } from '@tb/schema';

async function open(): Promise<IDBDatabase> {
  return new Promise((resolve,reject) => {
    const req = indexedDB.open('tblink-pixel-scenes',1);
    req.onupgradeneeded = () => req.result.createObjectStore('slots');
    req.onerror = () => reject(req.error ?? new Error('场景库未能打开'));
    req.onsuccess = () => resolve(req.result);
  });
}

export async function readScenes(side: string): Promise<Record<number,DeskScene>> {
  const db = await open();
  try {
    return await new Promise((resolve,reject) => {
      const output: Record<number,DeskScene> = {};
      const tx = db.transaction('slots');
      const req = tx.objectStore('slots').openCursor(IDBKeyRange.bound([side,0],[side,65535]));
      tx.oncomplete = () => resolve(output);
      tx.onabort = () => reject(tx.error ?? new Error('场景库无法读取'));
      req.onsuccess = () => {
        const cursor = req.result;
        if (!cursor) return;
        try {
          const key = cursor.key;
          if (!Array.isArray(key) || typeof key[1] !== 'number') throw new Error('场景编号无效');
          output[key[1]] = deskSceneSchema.parse(cursor.value);
          cursor.continue();
        } catch (e) { tx.abort(); reject(e instanceof Error ? e : new Error(String(e))); }
      };
    });
  } finally { db.close(); }
}

export async function writeScenes(side: string, entries: [number,DeskScene][], overwrite: boolean): Promise<void> {
  const db = await open();
  try {
    await new Promise<void>((resolve,reject) => {
      const tx = db.transaction('slots','readwrite'), store = tx.objectStore('slots');
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error('写入场景库失败'));
      try {
        for (const [slot,scene] of entries) {
          if (overwrite) store.put(scene,[side,slot]); else store.add(scene,[side,slot]);
        }
      } catch (e) { tx.abort(); reject(e instanceof Error ? e : new Error(String(e))); }
    });
  } finally { db.close(); }
}
