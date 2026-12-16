import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installQlc, prepareQlcStyle, qlcLocalExecutable } from './qlc-install';

let profile: string;
beforeEach(async () => { profile = await mkdtemp(join(tmpdir(), 'qlc-install-test-')); });
afterEach(async () => { await rm(profile, { recursive: true, force: true }); });

it('首次使用紧凑尺寸，保留操作员后来保存的设置', async () => {
  const style = join(profile, 'QLC+', 'qlcplusUiStyle.json');
  await prepareQlcStyle(profile);
  expect(JSON.parse(await readFile(style, 'utf8'))).toEqual({ sizes: { scalingFactor: 0.72 } });
  const custom = '{"sizes":{"scalingFactor":1},"colors":{"bgLight":"#fff"}}';
  await writeFile(style, custom);
  await prepareQlcStyle(profile);
  expect(await readFile(style, 'utf8')).toBe(custom);
});

it('不完整的下载不会留下可启动的程序，可以重新安装', async () => {
  const request = vi.fn(() => Promise.resolve(new Response('short')));
  await expect(installQlc(profile, request)).rejects.toThrow('校验失败');
  expect(await readdir(join(profile, 'Programs', 'TBLink-QLC+'))).toEqual([]);
  await expect(installQlc(profile, request)).rejects.toThrow('校验失败');
  expect(request).toHaveBeenCalledTimes(2);
});

it('已有本地安装时可离线使用', async () => {
  const path = qlcLocalExecutable(profile);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, 'fixture');
  const request = vi.fn<typeof fetch>();
  expect(await installQlc(profile, request)).toBe(path);
  expect(request).not.toHaveBeenCalled();
});
