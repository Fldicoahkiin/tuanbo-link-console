import { sha512 } from '@noble/hashes/sha2.js';

// Read bounded slices so a several-hundred-MB installer never needs to fit in memory.
export async function checkInstaller(file: Blob, size: number, expected: string | undefined, progress: (percent: number) => void): Promise<boolean> {
  if (!expected || !Number.isSafeInteger(size) || size <= 0) throw new Error('请刷新下载页后再试');
  if (file.size !== size) return false;
  const hash = sha512.create();
  const chunk = 1024 * 1024;
  let last = -1;
  for (let offset = 0; offset < size; offset += chunk) {
    const percent = Math.floor(offset * 100 / size);
    if (last !== percent) { progress(percent); last = percent; }
    hash.update(new Uint8Array(await file.slice(offset, offset + chunk).arrayBuffer()));
  }
  return btoa(String.fromCharCode(...hash.digest())) === expected;
}
