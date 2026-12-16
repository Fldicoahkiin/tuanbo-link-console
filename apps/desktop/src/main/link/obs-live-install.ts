import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { obsPluginFingerprint } from './obs-plugin-fingerprint';
import { obsPluginModule, type ObsPluginInstall, type ObsPluginSource } from './obs-plugin-files';

export class ObsPluginInstallError extends Error {
  constructor(readonly code: 'blocked' | 'permission', cause: unknown) {
    super(code === 'blocked' ? 'OBS 组件文件正在使用，原插件已保留。请点击“检查并修复组件”完成升级。' : '安装 OBS 组件需要 Windows 管理员确认，请点“检查并修复组件”。', { cause });
  }
}

/** Both plug-ins use the same atomic replacement and a single Windows confirmation. */
export async function installObsPlugins(files: readonly ObsPluginSource[], elevate?: (pending: ObsPluginInstall[]) => Promise<void>): Promise<boolean> {
  if (process.platform !== 'win32' || !process.env.ProgramData) throw new Error('OBS 实时预览目前只支持 Windows');
  const pending: ObsPluginInstall[] = [];
  const checks: { target: string; fingerprint: string }[] = [];
  let changed = false;
  for (const file of files) {
    const root = join(process.env.ProgramData, 'obs-studio', 'plugins', obsPluginModule(file.name));
    const target = join(root, 'bin', '64bit', file.name);
    const binary = await readFile(file.source);
    const fingerprint = obsPluginFingerprint(binary);
    try {
      if (await installFile(root, target, binary, fingerprint)) changed = true;
    } catch (error) {
      if (!elevate || !(error instanceof ObsPluginInstallError) || error.code !== 'permission') throw error;
      checks.push({ target, fingerprint });
      pending.push({ ...file, sha256: createHash('sha256').update(binary).digest('hex') });
    }
  }
  if (pending.length && elevate) {
    await elevate(pending);
    for (const { target, fingerprint } of checks) {
      if (obsPluginFingerprint(await readFile(target)) !== fingerprint) throw new Error('Windows 确认后，OBS 组件校验失败，请重新安装联动台');
    }
    changed = true;
  }
  return changed;
}

async function installFile(root: string, target: string, binary: Buffer, fingerprint: string): Promise<boolean> {
  const directory = join(root, 'bin', '64bit');
  let installed: Buffer | null = null;
  try { installed = await readFile(target); }
  catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) {
      if (error instanceof Error && 'code' in error && (error.code === 'EACCES' || error.code === 'EPERM')) throw new ObsPluginInstallError('permission', error);
      throw error;
    }
  }
  if (installed) {
    let installedFingerprint: string | null = null;
    try { installedFingerprint = obsPluginFingerprint(installed); }
    catch (error) { console.warn('OBS 内置组件已损坏，将用随软件携带的组件修复：', error); }
    if (installedFingerprint === fingerprint) return false;
  }
  const temporary = join(directory, `.${randomUUID()}.tmp`);
  let staged = false;
  try {
    await mkdir(directory, { recursive: true });
    await mkdir(join(root, 'data'), { recursive: true });
    await writeFile(temporary, binary, { flag: 'wx' });
    staged = true;
    await rename(temporary, target);
  } catch (error) {
    if (error instanceof Error && 'code' in error) {
      if (error.code === 'EBUSY') throw new ObsPluginInstallError('blocked', error);
      if (error.code === 'EPERM' || error.code === 'EACCES') throw new ObsPluginInstallError('permission', error);
    }
    throw new Error(`无法安装 OBS 实时预览插件：${String(error)}`, { cause: error });
  } finally {
    if (staged) {
      try { await unlink(temporary); } catch (error) { if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error; }
    }
  }
  return true;
}
