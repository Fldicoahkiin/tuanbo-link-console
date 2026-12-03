import { existsSync, lstatSync, mkdirSync, readdirSync, realpathSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { obsPluginFiles } from './obs-plugin-files';

/** Portable OBS accepts one binary search root. Expose just our two installed
 * module directories through Windows junctions that can be created as a user. */
export function portablePluginEnvironment(userData: string, programData: string, legacy: boolean): Record<string, string> {
  const root = join(userData, 'obs-portable-plugins');
  mkdirSync(root, { recursive: true });
  if (lstatSync(root).isSymbolicLink()) throw new Error('OBS 便携组件目录被替换，请在设备设置中检查 OBS 安装');
  const names = new Set<string>(obsPluginFiles.map(file => file.module));
  if (readdirSync(root).some(entry => !names.has(entry))) throw new Error('OBS 便携组件目录含有其他文件，请检查设备设置');
  for (const name of names) {
    const target = join(programData, 'obs-studio', 'plugins', name);
    const link = join(root, name);
    const found = lstatSync(link, { throwIfNoEntry: false });
    if (found && !found.isSymbolicLink()) throw new Error('OBS 便携组件目录已被其他文件占用');
    if (!existsSync(target)) {
      if (found && existsSync(link)) throw new Error('OBS 便携组件位置与安装位置不符');
      continue;
    }
    if (!found) {
      try { symlinkSync(target, link, 'junction'); }
      catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error; }
    }
    if (!lstatSync(link).isSymbolicLink() || realpathSync.native(link).toLowerCase() !== realpathSync.native(target).toLowerCase())
      throw new Error('OBS 便携组件位置与安装位置不符');
  }
  const prefix = legacy ? 'OBS_LEGACY_PLUGINS' : 'OBS_PLUGINS';
  const search = root.replaceAll('\\', '/');
  return { [prefix + '_PATH']: search + '/%module%/bin/64bit', [prefix + '_DATA_PATH']: search };
}
