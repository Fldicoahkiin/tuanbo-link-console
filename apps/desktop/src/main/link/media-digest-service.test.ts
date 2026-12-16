import { createHash } from 'node:crypto';
import { mkdtemp, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { expect, it } from 'vitest';
import { MediaDigestService } from './media-digest-service';
import { VerifiedMediaFiles } from './verified-media-files';

it('后台分块核验大文件，交错的失败只影响本文件，变更必须重新验证', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'tblink-digest-'));
  const worker = join(dir, 'worker.cjs'), path = join(dir, '片段.bin');
  const service = new MediaDigestService(worker);
  const cache = new VerifiedMediaFiles(service.digest);
  try {
    await build({ entryPoints: [join(__dirname, 'media-digest-worker.ts')], bundle: true, outfile: worker, platform: 'node', format: 'cjs' });
    const data = Buffer.alloc(2 * 1024 * 1024 + 57, 91);
    const expected = createHash('sha256').update(data).digest('hex');
    await writeFile(path, data);
    const results = await Promise.allSettled([cache.digest(path), service.digest(join(dir, 'missing.bin')), service.digest(path)]);
    expect(results.map(result => result.status === 'fulfilled' ? result.value : 'failed')).toEqual([expected, 'failed', expected]);
    await writeFile(path, data.subarray(1));
    expect(await cache.verify(path, expected)).toBe(false);
    service.close();
    await expect(service.digest(path)).rejects.toThrow('已关闭');
  } finally {
    service.close();
    await Promise.all([unlink(path), unlink(worker)]);
    await rmdir(dir);
  }
});

it('校验工作进程退出时拒绝排队请求，不把读取失败当成功', async () => {
  const service = new MediaDigestService(join(__dirname, 'missing-digest-worker.cjs'));
  try {
    const results = await Promise.allSettled(['a', 'b', 'c'].map(path => service.digest(path)));
    expect(results.map(result => result.status)).toEqual(['rejected', 'rejected', 'rejected']);
  } finally { service.close(); }
});
