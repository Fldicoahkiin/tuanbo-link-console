import { describe, expect, it } from 'vitest';
import { executePowerShell, WindowsIntegrationDetector } from './windows-integration-detector';

describe('WindowsIntegrationDetector', () => {
  it.skipIf(process.platform !== 'win32')('正式 OBS 已关闭时排除后台测试副本，即使旧设置曾经记住它', async () => {
    const fixture = String.raw`
function Get-CimInstance { [PSCustomObject]@{ ProcessId=104; ExecutablePath='C:\Temp\tblink-version-check-Ab12xy\obs\bin\64bit\obs64.exe' } }
function Get-Process { [PSCustomObject]@{ HasExited=$false; MainWindowTitle='test' } }
function Get-ItemProperty { @() }
function Test-Path { param($LiteralPath) return $LiteralPath -like 'C:\Temp\*' }
function Get-Item { [PSCustomObject]@{ VersionInfo=@{ FileVersion='33.0.3' } } }
`;
    const detector = new WindowsIntegrationDetector((script, timeout) => executePowerShell(fixture + script, timeout));
    const wrong = 'C:/Temp/tblink-version-check-Ab12xy/obs/bin/64bit/obs64.exe';
    for (const saved of ['', wrong]) {
      const found = await detector.detectObs(saved);
      expect(found.running).toBe(false);
      expect(found.executablePath).toBeFalsy();
    }
  }, 15_000);

  it.skipIf(process.platform !== 'win32')('正式 OBS 已退出时，不能把仍在运行的另一套便携版当成已保存的 OBS', async () => {
    const fixture = String.raw`
function Get-CimInstance { [PSCustomObject]@{ ProcessId=103; ExecutablePath='C:\Temp\obs64.exe' } }
function Get-Process { [PSCustomObject]@{ HasExited=$false; MainWindowTitle='portable' } }
function Get-ItemProperty { @() }
function Test-Path { $true }
function Get-Item { [PSCustomObject]@{ VersionInfo=@{ FileVersion='33.0.3' } } }
`;
    const detector = new WindowsIntegrationDetector((script, timeout) => executePowerShell(fixture + script, timeout));
    const executablePath = 'D:\\OBS\\obs64.exe';
    await expect(detector.detectObs(executablePath)).resolves.toMatchObject({ running: false, executablePath });
    await expect(detector.detectObs('')).resolves.toMatchObject({ running: true, executablePath: 'C:\\Temp\\obs64.exe' });
  }, 15_000);

  it.skipIf(process.platform !== 'win32')('同一路径重开 OBS 时忽略仍在 Windows 列表中的已退出进程', async () => {
    const fixture = String.raw`
function Get-CimInstance {
  foreach ($number in @(101, 102)) { [PSCustomObject]@{ ProcessId=$number; ExecutablePath=$savedObs } }
}
function Get-Process([int]$Id) {
  [PSCustomObject]@{ HasExited=($Id -eq 101); MainWindowTitle="OBS $Id" }
}
function Get-ItemProperty { @() }
function Test-Path { $true }
function Get-Item { [PSCustomObject]@{ VersionInfo=@{ FileVersion='33.0.3' } } }
`;
    const detector = new WindowsIntegrationDetector((script, timeout) => executePowerShell(fixture + script, timeout));
    await expect(detector.detectObs('D:\\OBS\\obs64.exe')).resolves.toMatchObject({ running: true, windowTitle: 'OBS 102' });
  }, 15_000);

  it.skipIf(process.platform !== 'win32')('Windows PowerShell 在没有 onPC 或 MIDI 端口时仍能完成程序识别；单独查找 OBS 不读取 MIDI 设置', async () => {
    const fixture = String.raw`
function Get-CimInstance { @() }
function Get-ItemProperty { @() }
function Test-Path {
  param($LiteralPath)
  if ($LiteralPath -like '*Lighting Technologies*' -and $obsOnly) { throw 'Unexpected MIDI registry read' }
  return $false
}
`;
    const detector = new WindowsIntegrationDetector((script, timeout) => executePowerShell(fixture + script, timeout));
    const all = await detector.detect();
    expect(all.midiWiring).toEqual({ onpcInput: null, loopPorts: [] });
    const obs = await detector.detectObs('');
    expect(obs).toEqual(all.applications.obs);
  }, 15_000);

  it('识别 OBS、P1 与本机 MA 程序，拒绝自动挑选多个 MA 版本', async () => {
    let discoveryScript = '';
    const detector = new WindowsIntegrationDetector((script) => {
      discoveryScript = script;
      return Promise.resolve(JSON.stringify({
        detectedAt: '2026-08-26T12:00:00.000Z',
        applications: [
          { id: 'obs', executablePath: 'C:\\OBS\\obs64.exe', workingDirectory: 'C:\\OBS', processName: 'obs64.exe', windowTitle: 'OBS', version: '32.2.2', running: true },
          { id: 'p1', executablePath: 'D:\\P1\\HirenderP1.exe', workingDirectory: 'D:\\P1', processName: 'HirenderP1.exe', windowTitle: '未命名', version: '1.14.2', running: true },
          { id: 'ma2', executablePath: 'D:\\MA\\gma2onpc.exe.exe', workingDirectory: 'D:\\MA', processName: 'gma2onpc.exe.exe', windowTitle: 'grandMA2', version: '3.7.0.5', running: true },
          { id: 'ma3d', executablePath: 'D:\\MA\\MA3D.exe', workingDirectory: 'D:\\MA', processName: 'MA3D.exe', windowTitle: 'MA 3D', version: '3.7.0', running: true }
        ]
      }));
    });

    const result = await detector.detect();

    expect(result.applications.obs).toMatchObject({ version: '32.2.2', running: true });
    expect(result.applications.p1.executablePath).toBe('D:\\P1\\HirenderP1.exe');
    expect(discoveryScript).not.toContain('直播伴侣');
    expect(result.applications.ma2?.executablePath).toBe('D:\\MA\\gma2onpc.exe.exe');
    expect(result.applications.ma3d?.running).toBe(true);
  });

  it('缺少目标时明确报错', async () => {
    const detector = new WindowsIntegrationDetector(() => Promise.resolve(JSON.stringify({
      detectedAt: '2026-08-26T12:00:00.000Z',
      applications: []
    })));

    await expect(detector.detect()).rejects.toThrow('缺少有效目标：obs');
  });
});
