import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { installObsPlugins } from './obs-live-install';
import { obsPluginFiles } from './obs-plugin-files';
import { obsPluginFingerprint } from './obs-plugin-fingerprint';

const files = vi.hoisted(() => ({ readFile: vi.fn(), mkdir: vi.fn(), writeFile: vi.fn(), rename: vi.fn(), unlink: vi.fn() }));
const preview = [{ name: 'tblink-realtime-preview.dll' as const, source: 'source.dll' }];
vi.mock('node:fs/promises', () => files);

function dll(): Buffer {
  const data = Buffer.alloc(640);
  data.writeUInt16LE(0x5a4d, 0); data.writeUInt32LE(64, 60); data.writeUInt32LE(0x4550, 64);
  data.writeUInt16LE(0x8664, 68); data.writeUInt16LE(1, 70); data.writeUInt16LE(240, 84);
  data.writeUInt16LE(0x20b, 88); data.writeUInt32LE(16, 196);
  data.writeUInt32LE(1000, 248); data.writeUInt32LE(28, 252);
  data.writeUInt32LE(1000, 340); data.writeUInt32LE(240, 344); data.writeUInt32LE(400, 348);
  data.writeUInt32LE(2, 412); data.writeUInt32LE(24, 416); data.writeUInt32LE(440, 424);
  data.write('RSDS', 440); data.writeUInt32LE(1, 460); data[500] = 123;
  return data;
}
beforeEach(() => {
  vi.stubEnv('ProgramData', 'C:/fixture');
  files.mkdir.mockResolvedValue(undefined); files.writeFile.mockResolvedValue(undefined);
  files.rename.mockResolvedValue(undefined); files.unlink.mockResolvedValue(undefined);
});
afterEach(() => { vi.resetAllMocks(); vi.unstubAllEnvs(); });

// installObsLiveBridge refuses to run off Windows ("OBS 实时预览目前只支持 Windows"), so these five only run there.
const onWindows = it.skipIf(process.platform !== 'win32');

onWindows('相同代码只有编译时间与 CodeView 标识不同，不覆盖已加载的 DLL', async () => {
  const source = dll(), installed = dll();
  installed.writeUInt32LE(42, 72); installed.writeUInt32LE(99, 404); installed.fill(17, 444, 460);
  expect(obsPluginFingerprint(source)).toBe(obsPluginFingerprint(installed));
  files.readFile.mockResolvedValueOnce(source).mockResolvedValueOnce(installed);
  await installObsPlugins(preview);
  expect(files.writeFile).not.toHaveBeenCalled(); expect(files.rename).not.toHaveBeenCalled();
});
onWindows('实际代码变化不能被当成同版本；文件占用时保留原 DLL 并清理临时文件', async () => {
  const source = dll(), installed = dll(); installed[500] = 124;
  expect(obsPluginFingerprint(source)).not.toBe(obsPluginFingerprint(installed));
  files.readFile.mockResolvedValueOnce(source).mockResolvedValueOnce(installed);
  files.rename.mockRejectedValueOnce(Object.assign(new Error('busy'), { code: 'EBUSY' }));
  await expect(installObsPlugins(preview)).rejects.toThrow('原插件已保留');
  expect(files.writeFile.mock.calls[0]?.[0]).toMatch(/\.tmp$/);
  expect(files.writeFile.mock.calls[0]?.[2]).toEqual({ flag: 'wx' });
  expect(files.unlink.mock.calls[0]?.[0]).toBe(files.writeFile.mock.calls[0]?.[0]);
});
onWindows('首次安装完成暂存后才替换目标，权限错误明确报告', async () => {
  files.readFile.mockResolvedValueOnce(dll()).mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'ENOENT' }));
  await installObsPlugins(preview);
  expect(files.rename).toHaveBeenCalledTimes(1);
  files.readFile.mockResolvedValueOnce(dll()).mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
  await expect(installObsPlugins(preview)).rejects.toThrow('管理员确认');
});
it('无效 PE 文件与越界调试目录不能通过指纹比较', () => {
  expect(() => obsPluginFingerprint(Buffer.alloc(12))).toThrow();
  const data = dll(); data.writeUInt32LE(10000, 424);
  expect(() => obsPluginFingerprint(data)).toThrow('范围无效');
});

onWindows('首次创建目录无权限时调用授权安装，并重新核验已安装文件', async () => {
  const binary = dll();
  files.readFile.mockResolvedValueOnce(binary).mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'ENOENT' })).mockResolvedValueOnce(binary);
  files.mkdir.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
  const elevate = vi.fn().mockResolvedValue(undefined);
  await installObsPlugins(preview, elevate);
  expect(elevate).toHaveBeenCalledWith([{ ...preview[0], sha256: createHash('sha256').update(binary).digest('hex') }]);
  expect(files.unlink).not.toHaveBeenCalled();
});

onWindows('授权后文件不匹配不能报告安装成功', async () => {
  const changed = dll(); changed[500] = 99;
  files.readFile.mockResolvedValueOnce(dll()).mockRejectedValueOnce(Object.assign(new Error('missing'), { code: 'ENOENT' })).mockResolvedValueOnce(changed);
  files.mkdir.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'EACCES' }));
  await expect(installObsPlugins(preview, vi.fn().mockResolvedValue(undefined))).rejects.toThrow('OBS 组件校验失败');
});

onWindows('一次授权安装缺失的媒体组件，已有预览不重复写入，授权后逐一核对', async () => {
  const binary = dll();
  const missing = Object.assign(new Error('missing'), { code: 'ENOENT' });
  files.readFile.mockResolvedValueOnce(binary).mockResolvedValueOnce(binary);
  for (const file of obsPluginFiles.slice(1)) {
    expect(file.module).toBe('tblink-media-source');
    files.readFile.mockResolvedValueOnce(binary).mockRejectedValueOnce(missing);
  }
  for (let i=1; i<obsPluginFiles.length; i++) files.readFile.mockResolvedValueOnce(binary);
  files.mkdir.mockRejectedValue(Object.assign(new Error('denied'), { code: 'EACCES' }));
  const elevate = vi.fn().mockResolvedValue(undefined);
  const sources = obsPluginFiles.map(({ name }) => ({ name, source: name }));
  await expect(installObsPlugins(sources, elevate)).resolves.toBe(true);
  expect(elevate).toHaveBeenCalledExactlyOnceWith(sources.slice(1).map(file => ({ ...file, sha256: createHash('sha256').update(binary).digest('hex') })));
  expect(files.writeFile).not.toHaveBeenCalled();
});
