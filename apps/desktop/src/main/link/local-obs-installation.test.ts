import { mkdtemp, mkdir, realpath, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { createDefaultIntegrationProfile } from '../../renderer/src/link/view-models/local-integration-profile';
import { localObsInstallation, verifyLocalObsTarget } from './local-obs-installation';
import { WindowsIntegrationDetector, executePowerShell } from './windows-integration-detector';

it('自动重连和修复都要核对地址对应的进程与路径', async () => {
  const selected = { executablePath: 'D:/OBS/obs64.exe', webSocketUrl: 'ws://127.0.0.1:4455' };
  const running = { executablePath: selected.executablePath.toLowerCase(), pid: 22 };
  const locate = (url: string) => Promise.resolve(url === selected.webSocketUrl ? 22 : 51);
  await expect(verifyLocalObsTarget(selected, running, locate)).resolves.toBeUndefined();
  await expect(verifyLocalObsTarget({ ...selected, webSocketUrl: 'ws://127.0.0.1:21126' }, running, locate)).rejects.toThrow('端口');
  await expect(verifyLocalObsTarget(selected, { ...running, pid: null }, locate)).rejects.toThrow('未找到');
  await expect(verifyLocalObsTarget(selected, { ...running, executablePath: 'C:/Temp/obs64.exe' }, locate)).rejects.toThrow('未找到');
});

it.runIf(process.platform === 'win32')('旧默认路径不存在，按注册的非默认 OBS 位置修复；保留启动参数并排除卸载图标', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tblink-obs-location-'));
  const file = join(root, 'bin', '64bit', 'obs64.exe');
  await mkdir(dirname(file), { recursive: true }); await writeFile(file, '');
  const profile = createDefaultIntegrationProfile(); profile.obs.arguments = ['--portable'];
  profile.obs.executablePath = join(root, 'removed', 'obs64.exe');
  const encoded = Buffer.from(root, 'utf8').toString('base64');
  const fixture = `$install = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}'))
function Get-CimInstance { @() }
function Get-ItemProperty { [PSCustomObject]@{DisplayName='OBS Studio';DisplayVersion='33.0.1';InstallLocation=$install;DisplayIcon=(Join-Path $install 'uninstall.exe')} }
function Test-Path { param($LiteralPath,$PathType) return [IO.File]::Exists($LiteralPath) -and $LiteralPath.StartsWith($install) }
`;
  const detector = new WindowsIntegrationDetector((script, timeout) => executePowerShell(fixture + script, timeout));
  const found = await localObsInstallation(profile, path => detector.detectObs(path));
  // Windows can return a long name for the very same file created through an 8.3 path.
  expect(await realpath(found.profile.obs.executablePath)).toBe(await realpath(file));
  expect(await realpath(found.profile.obs.workingDirectory)).toBe(await realpath(dirname(file)));
  expect(found.profile.obs.arguments).toEqual(['--portable']);
  expect(found.version).toBe('33.0.1');
});

it('多套或无法核实的运行实例不作为安装目标，失效的文件位置也不用于启动', async () => {
  const profile = createDefaultIntegrationProfile();
  const empty = { id: 'obs' as const, running: true, executablePath: null, workingDirectory: null, windowTitle: null, version: null, processName: 'obs64.exe' };
  await expect(localObsInstallation(profile, () => Promise.resolve(empty))).rejects.toThrow('程序维护');
  await expect(localObsInstallation(profile, () => Promise.resolve({ ...empty, running: false, executablePath: join(tmpdir(), 'tblink-absent', 'obs64.exe') }))).rejects.toThrow('实际安装位置');
});


it.runIf(process.platform === 'win32')('两套 OBS 同时运行，只认已经选定且核对过的那一套', async () => {
  const root = await mkdtemp(join(tmpdir(), 'tblink-multiple-obs-')), profile = createDefaultIntegrationProfile();
  const paths = [join(root, 'one', 'obs64.exe'), join(root, 'two', 'obs64.exe')];
  for (const file of paths) { await mkdir(dirname(file), { recursive: true }); await writeFile(file, ''); }
  const encoded = Buffer.from(JSON.stringify(paths), 'utf8').toString('base64');
  const fixture = `$files = ConvertFrom-Json ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${encoded}')))
function Get-CimInstance { foreach($file in $files) { [PSCustomObject]@{ProcessId=$PID;ExecutablePath=$file} } }
function Get-ItemProperty { @() }
`;
  const detector = new WindowsIntegrationDetector((script, timeout) => executePowerShell(fixture + script, timeout));
  const detect = (saved: string) => detector.detectObs(saved);
  profile.obs.executablePath = join(root, 'removed', 'obs64.exe');
  await expect(localObsInstallation(profile, detect)).rejects.toThrow('多套 OBS');
  profile.obs.executablePath = paths[1]!;
  const selected = await localObsInstallation(profile, detect);
  expect(await realpath(selected.profile.obs.executablePath)).toBe(await realpath(paths[1]!));
});
