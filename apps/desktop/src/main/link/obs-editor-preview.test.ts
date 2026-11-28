import { mkdtemp, readFile, readdir, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { findLocalObsPid, ObsEditorPreview } from './obs-editor-preview';
import * as processes from './process-identity';
const requestSchema = z.object({ session: z.string(), sources: z.array(z.object({ name: z.string(), nonce: z.string() })) });

describe('OBS 编辑预览心跳', () => {
  it('按监听端口认本机 OBS，忽略普通连接，拒绝歧义和其他程序', async () => {
    const url = 'ws://127.0.0.1:4455';
    const listener = { localAddress: '127.0.0.1', localPort: 4455, remoteAddress: '', remotePort: 0, pid: 100 };
    const owners = vi.spyOn(processes, 'readTcpOwners').mockResolvedValue([{ ...listener, remotePort: 12345 }]);
    const identity = { pid: 100, path: 'C:\\OBS\\obs64.exe', creationTime: '1', commandLine: null, handleCount: null };
    const identities = vi.spyOn(processes, 'readProcessIdentities').mockResolvedValue([identity]);
    try {
      expect(await findLocalObsPid(url, 'helper')).toBeNull();
      owners.mockResolvedValue([listener, { ...listener, localAddress: '::1' }]);
      expect(await findLocalObsPid(url, 'helper')).toBe(100);
      owners.mockResolvedValue([listener, { ...listener, pid: 200 }]);
      await expect(findLocalObsPid(url, 'helper')).rejects.toThrow('多个程序');
      expect(identities).toHaveBeenCalledTimes(1);
      owners.mockResolvedValue([listener]);
      identities.mockResolvedValue([{ ...identity, path: 'C:\\other.exe' }]);
      await expect(findLocalObsPid(url, 'helper')).rejects.toThrow('不属于 OBS');
    } finally { owners.mockRestore(); identities.mockRestore(); }
  });
  it('画布反复打开共用连接时的进程查询，换连接后旧结果失效', async () => {
    const url = 'ws://localhost:4455';
    let finish!: (pid: number) => void;
    const find = vi.fn(() => new Promise<number>(resolve => { finish = resolve; }));
    const preview = new ObsEditorPreview('', find);
    preview.configure(url);
    const first = preview.connectedPid(url);
    finish(123);
    expect(await first).toBe(123);
    expect(await preview.connectedPid(url)).toBe(123);
    await expect(preview.connectedPid('ws://localhost:4456')).rejects.toThrow();
    expect(find).toHaveBeenCalledTimes(1);
    preview.configure(url);
    const stale = preview.connectedPid(url);
    preview.clear();
    finish(456);
    await expect(stale).rejects.toThrow();
    await expect(preview.connectedPid(url)).rejects.toThrow();
  });
  it('导出文件不代表已加载，必须收到当前 OBS 的新鲜状态回读', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'tblink-preview-'));
    const preview = new ObsEditorPreview(directory, () => Promise.resolve(123));
    preview.configure('ws://127.0.0.1:4455');
    await preview.exportScript();
    const unloaded = await preview.getStatus();
    expect(unloaded.ready).toBe(false);
    expect(unloaded.message).toContain('还没加载');
    const statusPath = join(directory, '123.status.json');
    await writeFile(statusPath, JSON.stringify({ version: 1, pid: 123, error: '' }));
    expect((await preview.getStatus()).ready).toBe(true);
    await writeFile(statusPath, JSON.stringify({ version: 1, pid: 123, error: '读取来源失败' }));
    expect(await preview.getStatus()).toEqual({ ready: false, message: 'OBS 预览脚本错误：读取来源失败' });
    await utimes(statusPath, new Date(0), new Date(0));
    const expired = await preview.getStatus();
    expect(expired.ready).toBe(false);
    expect(expired.message).toContain('没有运行');
    await writeFile(statusPath, JSON.stringify({ version: 1, pid: 456, error: '' }));
    expect((await preview.getStatus()).ready).toBe(false);
  });
  it('并发来源保持同一会话，刷新心跳且断开后不再写入', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'tblink-preview-'));
    const preview = new ObsEditorPreview(directory, () => Promise.resolve(123));
    preview.configure('ws://127.0.0.1:4455');
    await Promise.all([preview.touch('摄像头'), preview.touch('显示器')]);
    const first = requestSchema.parse(JSON.parse(await readFile(join(directory, '123.json'), 'utf8')));
    expect(first.sources.map((item: { name: string }) => item.name)).toEqual(['摄像头', '显示器']);
    await preview.touch('摄像头');
    const next = requestSchema.parse(JSON.parse(await readFile(join(directory, '123.json'), 'utf8')));
    expect(next.session).toBe(first.session);
    expect(next.sources[0]?.nonce).not.toBe(first.sources[0]?.nonce);
    preview.clear();
    await preview.touch('其他来源');
    expect(JSON.parse(await readFile(join(directory, '123.json'), 'utf8'))).toEqual(next);
  });

  it('远程 OBS 不向本机采集桥发送请求', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'tblink-preview-'));
    const preview = new ObsEditorPreview(directory);
    preview.configure('ws://192.0.2.10:4455');
    await preview.touch('摄像头');
    expect(await readdir(directory)).toEqual([]);
  });

  it('切换连接时拒绝迟到的旧目标查询', async () => {
    let resolvePid: (pid: number) => void = () => { throw new Error('查询尚未开始'); };
    const directory = await mkdtemp(join(tmpdir(), 'tblink-preview-'));
    const lookup = vi.fn(() => new Promise<number>((resolve) => { resolvePid = resolve; }));
    const preview = new ObsEditorPreview(directory, lookup);
    preview.configure('ws://127.0.0.1:4455');
    const pending = preview.touch('摄像头');
    preview.clear();
    resolvePid(123);
    await pending;
    expect(await readdir(directory)).toEqual([]);
  });

  it('目标验证失败明确报错，不写入其他 OBS 进程', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'tblink-preview-'));
    const preview = new ObsEditorPreview(directory, () => Promise.reject(new Error('端口不属于 OBS')));
    preview.configure('ws://127.0.0.1:4455');
    await expect(preview.touch('摄像头')).rejects.toThrow('端口不属于 OBS');
    expect(await readdir(directory)).toEqual([]);
  });
});
