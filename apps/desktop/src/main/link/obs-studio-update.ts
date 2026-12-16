import { createHash } from 'node:crypto';
import { mkdtemp, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { obsReleaseStatusSchema, obsReleaseVersionSchema, type ObsReleaseStatus } from '@tb/schema';
import { executePowerShell } from './windows-integration-detector';

const latest = 'https://api.github.com/repos/obsproject/obs-studio/releases/latest';
const maxSize = 400 * 1024 * 1024;
const releaseSchema = z.object({
  tag_name: obsReleaseVersionSchema, prerelease: z.literal(false), draft: z.literal(false), assets: z.array(z.unknown())
});
const assetSchema = z.object({
  name: z.string(), browser_download_url: z.string(), size: z.number().int().positive().max(maxSize),
  digest: z.string().regex(/^sha256:[a-f0-9]{64}$/)
});

export function officialObsRelease(data: unknown) {
  const release = releaseSchema.safeParse(data);
  if (!release.success) throw new Error('没有读到 OBS 正式版的信息，请稍后重新检查');
  const version = release.data.tag_name;
  const name = 'OBS-Studio-' + version + '-Windows-x64-Installer.exe';
  const url = 'https://github.com/obsproject/obs-studio/releases/download/' + version + '/' + name;
  const asset = release.data.assets.map(item => assetSchema.safeParse(item)).find(item =>
    item.success && item.data.name === name && item.data.browser_download_url === url);
  if (!asset?.success) throw new Error('没有找到可核对来源和校验值的 Windows 版 OBS 安装包');
  return { version, name, url, size: asset.data.size, sha256: asset.data.digest.slice(7) };
}

type Release = ReturnType<typeof officialObsRelease>;
type Local = { executablePath: string | null; version: string | null; running: boolean };

export function obsReleaseStatus(local: Local, version: string): ObsReleaseStatus {
  let action: ObsReleaseStatus['action'] = local.executablePath || local.running ? 'unknown' : 'install';
  const numbers = /^(\d+)\.(\d+)\.(\d+)(?:\.0)?$/.exec(local.version?.trim() ?? '');
  if (local.executablePath && numbers) {
    const delta = version.split('.').map((part, i) => Number(part) - Number(numbers[i + 1])).find(n => n !== 0);
    action = !delta ? 'current' : delta > 0 ? 'update' : 'newer';
  }
  return obsReleaseStatusSchema.parse({ action, version, installed: local.version, executable: local.executablePath });
}

async function officialRequest(url: string, timeoutMs: number) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Tuanbo-Link-Console' }, signal: AbortSignal.timeout(timeoutMs)
  }).catch((cause: unknown) => { throw new Error('无法连接 OBS 官方发布页，请检查网络后再试', { cause }); });
  if (!response.ok) throw new Error('OBS 官方发布页暂时不可用（' + response.status + '），请稍后再试');
  return response;
}

export async function latestObsRelease(): Promise<Release> {
  const response = await officialRequest(latest, 12_000);
  return officialObsRelease(await response.json());
}

// Never take an executable, publisher, download location or command from the renderer.
async function verifyPublisher(file: string): Promise<void> {
  const base64 = Buffer.from(file, 'utf8').toString('base64');
  const script = `$ErrorActionPreference = 'Stop'
Import-Module "$PSHOME/Modules/Microsoft.PowerShell.Security/Microsoft.PowerShell.Security.psd1"
$file = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${base64}'))
$sig = Get-AuthenticodeSignature -LiteralPath $file
if ($sig.Status -eq 'Valid') { $sig.SignerCertificate.GetNameInfo([Security.Cryptography.X509Certificates.X509NameType]::SimpleName, $false) }`;
  if ((await executePowerShell(script, 30000)).trim() !== 'OBS Project, LLC') {
    throw new Error('未能核实 OBS 官方数字签名，已取消安装');
  }
}

export async function downloadObsInstaller(release: Release, temp: string): Promise<string> {
  const response = await officialRequest(release.url, 180_000);
  if (!response.body) throw new Error('没有收到 OBS 安装包，请重新检查更新');
  const reader = response.body.getReader();
  const hash = createHash('sha256');
  let size = 0;
  async function* bytes() {
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > release.size) throw new Error('OBS 安装包大小不符，已取消安装');
        hash.update(value);
        yield value;
      }
    } finally { await reader.cancel(); }
  }
  const directory = await mkdtemp(join(temp, 'tblink-obs-'));
  const file = join(directory, release.name);
  try {
    await writeFile(file, bytes(), { flag: 'wx' });
    if (size !== release.size || hash.digest('hex') !== release.sha256) throw new Error('OBS 安装包校验不通过，已取消安装');
    await verifyPublisher(file);
    return file;
  } catch (error) {
    await unlink(file).catch((failure: unknown) => console.warn('清理未通过验证的安装包失败', failure));
    throw error;
  }
}

export function assertObsInstallAllowed(local: Local, release: Release, requested: string): void {
  if (release.version !== requested) throw new Error('OBS 官方版本已更改，请重新检查更新');
  if (local.running) throw new Error('请先保存场景并正常退出本机 OBS，再安装新版');
  const status = obsReleaseStatus(local, release.version);
  if (status.action === 'newer' || status.action === 'current') throw new Error('当前 OBS 无需更新，请重新检查版本');
  if (status.action === 'unknown') throw new Error('无法确认本机 OBS 版本，请先核对程序位置');
}
