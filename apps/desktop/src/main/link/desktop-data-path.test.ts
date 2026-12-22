import { join } from 'node:path';
import { expect, test } from 'vitest';
import { desktopDataPath } from './desktop-data-path';

test('升级保留旧版资料和密钥，已用过的 Luma 或指定目录不切换', () => {
  const root = 'profiles', previous = join(root, '团播联动台'), current = join(root, 'Luma');
  const files = new Set<string>();
  const select = (path = current) => desktopDataPath(root, path, file => files.has(String(file)));
  expect(select()).toBe(current);
  files.add(join(previous, 'Local State'));
  expect(select()).toBe(previous);
  expect(select('custom')).toBe('custom');
  files.add(join(current, 'link-integrations'));
  expect(select()).toBe(current);
  files.clear();
  files.add(join(previous, 'link-integrations'));
  expect(select()).toBe(previous);
  files.add(join(current, 'Local State'));
  expect(select()).toBe(current);
});
