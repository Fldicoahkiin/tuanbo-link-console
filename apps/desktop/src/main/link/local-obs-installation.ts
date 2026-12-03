import { stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute } from 'node:path';
import type { LinkDetectedApplication } from '@tb/core/link';
import type { IntegrationProfile } from '@tb/schema';

/** Resolve the executable before a repair can install components or ask the operator to close OBS. */
export async function localObsInstallation(profile: IntegrationProfile, detect: (saved: string) => Promise<LinkDetectedApplication>): Promise<{ profile: IntegrationProfile; version: string | null }> {
  const found = await detect(profile.obs.executablePath), file = found.executablePath;
  if (!file && found.running) throw new Error('有多套 OBS 正在运行，或 Windows 未提供程序位置。请在「设置 → 程序维护 → OBS Studio → 程序位置」选择正在使用的 obs64.exe，保存启动设置后再检查组件');
  if (!file || !isAbsolute(file) || basename(file).toLowerCase() !== 'obs64.exe' || !await executableExists(file)) {
    throw new Error('无法确定 OBS 的实际安装位置。请在「设置 → 程序维护 → OBS Studio → 程序位置」选择 obs64.exe，保存启动设置后再检查组件');
  }
  const workingDirectory = dirname(file);
  const resolved = profile.obs.executablePath === file && profile.obs.workingDirectory === workingDirectory ? profile
    : { ...profile, obs: { ...profile.obs, executablePath: file, workingDirectory } };
  return { profile: resolved, version: found.version };
}

async function executableExists(file: string): Promise<boolean> {
  try { return (await stat(file)).isFile(); }
  catch (error) { if (error instanceof Error && 'code' in error && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return false; throw error; }
}
