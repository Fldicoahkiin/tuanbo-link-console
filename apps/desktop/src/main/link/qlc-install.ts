import { execFile } from 'node:child_process';
import { statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, open, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const version = '5.3.1';
const installer = {
  url: 'https://www.qlcplus.org/downloads/5.3.1/QLC%2B_5.3.1.exe', size: 60954903,
  sha256: '84b4f0720249050f4315706115e309b6a5c279af80ab9f797adef6c9c32944ea'
};
const archiver = {
  url: 'https://www.7-zip.org/a/7z2409-x64.exe', size: 1637343,
  sha256: 'bdd1a33de78618d16ee4ce148b849932c05d0015491c34887846d431d29f308e'
};

export function qlcLocalExecutable(localAppData: string): string {
  return join(localAppData, 'Programs', 'TBLink-QLC+', version, 'qlcplus5.exe');
}

/** QLC+ reads its UI style from USERPROFILE/QLC+ on Windows. Seed its native size preference once. */
export async function prepareQlcStyle(profile: string): Promise<void> {
  const directory = join(profile, 'QLC+');
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(join(directory, 'qlcplusUiStyle.json'), JSON.stringify({ sizes: { scalingFactor: 0.72 } }), { flag: 'wx' });
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
  }
}

async function download(file: typeof installer, destination: string, request: typeof fetch): Promise<void> {
  const response = await request(file.url, { signal: AbortSignal.timeout(20 * 60_000) });
  if (!response.ok || !response.body) throw new Error('下载 QLC+ 组件失败，网站返回 ' + response.status);
  const stream = response.body.getReader();
  const handle = await open(destination, 'wx');
  const hash = createHash('sha256');
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await stream.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > file.size) throw new Error('下载文件大小与发布版本不符。');
      hash.update(chunk.value);
      await handle.writeFile(chunk.value);
    }
    if (bytes !== file.size || hash.digest('hex') !== file.sha256) throw new Error('下载文件校验失败，请重新安装。');
  } finally {
    await handle.close();
    await stream.cancel();
  }
}

/** Install the unmodified upstream runtime privately. No drivers, registry changes or file associations. */
export async function installQlc(localAppData: string, request: typeof fetch): Promise<string> {
  const root = join(localAppData, 'Programs', 'TBLink-QLC+');
  const executable = qlcLocalExecutable(localAppData);
  if (statSync(executable, { throwIfNoEntry: false })?.isFile()) return executable;
  await mkdir(root, { recursive: true });
  const stage = await mkdtemp(join(root, '.install-'));
  try {
    const source = join(stage, 'QLC.exe');
    const tools = join(stage, '7zip.exe');
    await download(installer, source, request);
    await download(archiver, tools, request);
    const tar = join(process.env.SystemRoot!, 'System32', 'tar.exe');
    await exec(tar, ['-xf', tools, '-C', stage, '7z.exe', '7z.dll'], { windowsHide: true });
    const runtime = join(stage, 'runtime');
    await exec(join(stage, '7z.exe'), ['x', source, '-o' + runtime, '-xr!$PLUGINSDIR', '-y'], { windowsHide: true });
    if (!(await stat(join(runtime, 'qlcplus5.exe'))).isFile()) throw new Error('安装包缺少 QLC+ 主程序。');
    await rename(runtime, join(root, version));
    return executable;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
