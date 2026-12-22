import { existsSync } from 'node:fs';
import { join } from 'node:path';

/** Electron derives the default profile from productName. Keep an existing
 * installation and its safeStorage key together, without copying credentials. */
export function desktopDataPath(appData: string, current: string, exists = existsSync): string {
  if (current !== join(appData, 'Luma')) return current;
  const previous = join(appData, '团播联动台');
  const initialized = (root: string) => exists(join(root, 'Local State')) || exists(join(root, 'link-integrations'));
  return !initialized(current) && initialized(previous) ? previous : current;
}
