import { expect, it } from 'vitest';
import { assertObsInstallAllowed, obsReleaseStatus, officialObsRelease } from './obs-studio-update';

const version = '33.0.3';
const name = 'OBS-Studio-33.0.3-Windows-x64-Installer.exe';
const url = 'https://github.com/obsproject/obs-studio/releases/download/' + version + '/' + name;
const asset = { name, size: 100, browser_download_url: url, digest: 'sha256:' + '1'.repeat(64) };
const release = { tag_name: version, prerelease: false, draft: false, assets: [asset] };
const local = { executablePath: 'D:/obs/bin/64bit/obs64.exe', version: '32.2.2', running: false };

it('只接受官方稳定版对应的 Windows x64 安装包、大小和摘要', () => {
  expect(officialObsRelease(release)).toMatchObject({ url, name, version, size: 100 });
  for (const entry of [{ digest: null }, { size: 500_000_000 }, { browser_download_url: url + '.other' }, { name: 'other.exe' }]) {
    expect(() => officialObsRelease({ ...release, assets: [{ ...asset, ...entry }] })).toThrow(/安装包/);
  }
  expect(() => officialObsRelease({ ...release, prerelease: true })).toThrow(/正式版/);
  expect(() => officialObsRelease({ ...release, draft: true })).toThrow(/正式版/);
});

it('首次安装、升级和运行中保护分别判定，不替换更高版本或未知版本', () => {
  const saved = officialObsRelease(release);
  expect(obsReleaseStatus({ executablePath: null, version: null, running: false }, version).action).toBe('install');
  expect(obsReleaseStatus({ ...local, version: '33.0.3.0' }, version).action).toBe('current');
  expect(obsReleaseStatus({ ...local, version: '33.0.12' }, version).action).toBe('newer');
  expect(obsReleaseStatus(local, version).action).toBe('update');
  expect(() => assertObsInstallAllowed(local, saved, version)).not.toThrow();
  expect(() => assertObsInstallAllowed(local, saved, '33.0.2')).toThrow(/已更改/);
  expect(() => assertObsInstallAllowed({ ...local, running: true }, saved, version)).toThrow(/退出/);
  expect(() => assertObsInstallAllowed({ ...local, version: '34.0.0' }, saved, version)).toThrow(/无需更新/);
  expect(() => assertObsInstallAllowed({ ...local, version: null }, saved, version)).toThrow(/无法确认/);
});
