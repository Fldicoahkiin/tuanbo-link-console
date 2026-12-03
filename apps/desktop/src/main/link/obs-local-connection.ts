import { readFile, access } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { IntegrationProfile } from '@tb/schema';
import { writeFileAtomically } from './atomic-file';
import { fileTimeOf, readProcessIdentities, type ProcessAccess } from './process-identity';
import { windowsPowerShellExecutable } from './windows-powershell';
import { obsWebSocketIni } from './obs-websocket-ini';

const settingsSchema = z.object({ server_enabled: z.boolean().default(false), server_port: z.number().int().min(1).max(65535).default(4455),
  auth_required: z.boolean().default(true), server_password: z.string().max(4096).default('') }).passthrough();
export type LocalObsIdentity = { pid: number; executablePath: string; startTime: string; access: ProcessAccess };

/** Read only the exact selected OBS process, never a password from another instance. */
export async function readObsCommandLine(identity: LocalObsIdentity, identityHelper: string): Promise<string> {
  if (!Number.isSafeInteger(identity.pid) || identity.pid <= 0) throw new Error('OBS 进程标识无效');
  if (identity.access === 'limited') return readLimitedObsCommandLine(identity, identityHelper);
  const encodedPath = Buffer.from(identity.executablePath, 'utf16le').toString('base64');
  const encodedStart = Buffer.from(identity.startTime, 'utf16le').toString('base64');
  const script = `$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $p=Get-Process -Id ${identity.pid}; $path=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encodedPath}')); $start=[DateTime]::Parse([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('${encodedStart}'))).ToUniversalTime(); if(-not $p.MainModule.FileName.Equals($path,[StringComparison]::OrdinalIgnoreCase) -or $p.StartTime.ToUniversalTime() -ne $start){throw 'OBS process identity changed'}; $item=Get-CimInstance Win32_Process -Filter 'ProcessId = ${identity.pid}'; [string]$item.CommandLine | ConvertTo-Json -Compress`;
  const executable = await windowsPowerShellExecutable();
  const { stdout } = await promisify(execFile)(executable, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { windowsHide: true, timeout: 5000, maxBuffer: 32768 });
  return z.string().parse(JSON.parse(stdout.replace(/^\uFEFF/, '')));
}

/** OBS running as administrator: Windows hides its command line from WMI, so ask the bundled reader,
 * which still verifies the same path and creation time before the line is used. */
async function readLimitedObsCommandLine(identity: LocalObsIdentity, identityHelper: string): Promise<string> {
  const [found] = await readProcessIdentities(identityHelper, [identity.pid]);
  if (!found || 'error' in found) {
    throw new Error(`无法读取以管理员身份运行的 OBS（PID ${identity.pid}）的启动参数${found && 'error' in found ? `（Windows 错误 ${found.error}）` : ''}。请确认 OBS 仍在运行并由当前 Windows 账户打开，或改用下方手动连接。`);
  }
  if (resolve(found.path).toLowerCase() !== resolve(identity.executablePath).toLowerCase()
    || BigInt(found.creationTime) !== fileTimeOf(identity.startTime)) throw new Error('OBS 好像刚重新打开过，请重新点“一键连接”');
  if (found.commandLine === null) throw new Error('Windows 没有提供以管理员身份运行的 OBS 的启动参数（需要 Windows 10 或更新版本）。请改用下方手动连接，或用普通方式打开 OBS 后再点一键连接。');
  return found.commandLine;
}

export function portableObsCommand(commandLine: string): boolean {
  return /(?:^|\s)"?(?:--portable|-p)"?(?:\s|$)/i.test(commandLine);
}

export async function localObsConfigDirectory(options: {
  obs: IntegrationProfile['obs']; roamingDirectory: string; running: boolean; commandLine: string;
}): Promise<string> {
  const root = resolve(dirname(options.obs.executablePath), '../..');
  const portable = portableObsCommand(options.commandLine)
    || (!options.running && options.obs.arguments.some(argument => argument === '--portable' || argument === '-p'))
    || await exists(join(root, 'portable_mode')) || await exists(join(root, 'obs_portable_mode'));
  return portable ? join(root, 'config/obs-studio') : join(options.roamingDirectory, 'obs-studio');
}

export async function prepareLocalObsConnection(options: {
  obs: IntegrationProfile['obs']; roamingDirectory: string; running: boolean; commandLine: string; obsVersion?: string | null;
}): Promise<{ address: string; password: string; configurationPath: string; changed: boolean }> {
  if (/--websocket[_-]/.test(options.commandLine)) throw new Error('这个 OBS 用命令行参数改了连接设置，请用下方的手动连接；联动台不会猜密码，也不会改动正在运行的 OBS');
  const directory = await localObsConfigDirectory(options);
  let configurationPath = join(directory, 'plugin_config/obs-websocket/config.json');
  const version = /^(\d+)\.(\d+)/.exec(options.obsVersion ?? '');
  const major = Number(version?.[1]), minor = Number(version?.[2]);
  const usesGlobalIni = major < 30 || (major === 30 && minor < 2);
  let original = await readOptionalConfig(configurationPath);
  let ini: ReturnType<typeof obsWebSocketIni> | undefined;
  if (usesGlobalIni || (!version && original === null)) {
    const iniPath = join(directory, 'global.ini');
    const iniText = await readOptionalConfig(iniPath);
    const parsed = obsWebSocketIni(iniText ?? '');
    if (major < 28 && !parsed.present && original === null) {
      throw new Error('这个 OBS 还没有可用的 WebSocket 5.x 配置。请安装与该版本配套的 5.x 插件并打开一次 OBS，或安装 Windows 64 位 OBS Studio 32.2.2、33.0.1 或 33.0.3。');
    }
    if (parsed.present || (usesGlobalIni && (major >= 28 || original === null))) {
      ini = parsed; configurationPath = iniPath; original = iniText;
    }
  }
  if (original === null && options.running) throw new Error('当前 OBS 还没生成连接设置。请正常退出 OBS 后再点“一键连接”，联动台会自动设置并启动它');
  let settings: z.infer<typeof settingsSchema>;
  try { settings = settingsSchema.parse(ini ? ini.settings : original === null ? {} : JSON.parse(original.replace(/^\uFEFF/, ''))); }
  catch (error) { throw new Error('OBS 的连接设置文件损坏或格式不支持，原文件没有改动', { cause: error }); }
  const needsPreparation = !settings.server_enabled || (settings.auth_required && settings.server_password === '');
  if (needsPreparation && options.running) throw new Error('当前 OBS 还没开启连接服务。请正常退出 OBS 后再点“一键连接”，联动台会自动开启（不会关闭正在运行的 OBS）');
  if (needsPreparation) {
    settings.server_enabled = true;
    if (settings.auth_required && !settings.server_password) settings.server_password = randomBytes(24).toString('hex');
    if (original !== null) await writeFileAtomically(`${configurationPath}.tblink-${randomUUID()}.bak`, original);
    await writeFileAtomically(configurationPath, ini ? ini.enable(settings.server_password) : JSON.stringify(settings, null, 2));
  }
  return { address: `ws://127.0.0.1:${settings.server_port}`, password: settings.auth_required ? settings.server_password : '', configurationPath, changed: needsPreparation };
}

async function readOptionalConfig(path: string): Promise<string | null> {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null; throw error; }
}

async function exists(path: string): Promise<boolean> {
  try { await access(path); return true; }
  catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false; throw error; }
}
