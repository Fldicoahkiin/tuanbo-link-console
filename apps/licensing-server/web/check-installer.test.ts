import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { checkInstaller } from './check-installer';

it('只在本地分块核对安装包，截断和等长损坏都不能通过', async () => {
  const bytes = new Uint8Array(1024 * 1024 + 1).fill(9);
  const hash = createHash('sha512').update(bytes).digest('base64');
  const progress = vi.fn();
  const file = new Blob([bytes]);
  expect(await checkInstaller(file.slice(0, -1), bytes.length, hash, progress)).toBe(false);
  expect(progress).not.toHaveBeenCalled();
  expect(await checkInstaller(file, bytes.length, hash, progress)).toBe(true);
  expect(progress).toHaveBeenCalledTimes(2);
  bytes[bytes.length - 1] = 10;
  expect(await checkInstaller(new Blob([bytes]), bytes.length, hash, progress)).toBe(false);
});
