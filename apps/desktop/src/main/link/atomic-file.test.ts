import { latestSchemaVersion } from '@tb/schema';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { writeFileAtomically } from './atomic-file';
import { inspectProjectDestination, verifyProjectDestination } from './project-file-version';

vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, rename: vi.fn(fs.rename) };
});

it.skipIf(process.platform !== 'win32')('Windows 暂时占用同步记录时等待原子替换，后一次保存保留最新内容', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tblink-atomic-'));
  const target = join(directory, 'songs.json');
  await writeFileAtomically(target, 'original');
  const locked = Object.assign(new Error('sharing violation'), { code: 'EPERM' });
  const events = new EventEmitter();
  const firstAttempt = once(events, 'locked');
  vi.mocked(rename).mockImplementationOnce(() => { events.emit('locked'); return Promise.reject(locked); });
  const first = writeFileAtomically(target, 'first');
  await firstAttempt;
  expect(await readFile(target, 'utf8')).toBe('original');
  const latest = writeFileAtomically(target, 'latest');
  await Promise.all([first, latest]);
  expect(await readFile(target, 'utf8')).toBe('latest');
  expect(await readdir(directory)).toEqual(['songs.json']);
});

it.skipIf(process.platform !== 'win32')('Windows 正等待可替换文件时，外部保存了新版工程，后一次尝试保留新版原文', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tblink-atomic-')), path = join(directory, 'show.tblink');
  await writeFile(path, '{"schemaVersion":1}');
  const first = await inspectProjectDestination(path);
  const future = JSON.stringify({ schemaVersion: latestSchemaVersion + 1 });
  vi.mocked(rename).mockImplementationOnce(async () => {
    await writeFile(path, future);
    throw Object.assign(new Error('sharing violation'), { code: 'EPERM' });
  });
  await expect(writeFileAtomically(path, '{"schemaVersion":2}', () => verifyProjectDestination(path, first)))
    .rejects.toThrow('请用创建它的版本打开');
  expect(await readFile(path, 'utf8')).toBe(future);
  expect(await readdir(directory)).toEqual(['show.tblink']);
});
