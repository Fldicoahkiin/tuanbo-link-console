import { mkdtemp, open, rmdir, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
import { indexProjectFile, readPagedProject, readTimelineFilePage, type TimelineFilePage } from './project-file-pages';

async function usingFile(text: string, run: (file: Awaited<ReturnType<typeof open>>) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), 'tblink-pages-')), path = join(dir, 'pages.tblink');
  await writeFile(path, text);
  const file = await open(path, 'r');
  try { await run(file); } finally { await file.close(); await unlink(path); await rmdir(dir); }
}
describe('时间线分块读取', () => {
  it('页边界、跨块 UTF-8 和转义后的键与完整工程等价', async () => {
    const layers = Array.from({ length: 1026 }, (_, i) => ({ id: 'l' + i, name: '中文["},' + i }));
    const source = { ...createEmptyLinkProject('点'.repeat(180000)), rundown: [{ id: 'a', title: 'a', visualLayers: layers }, { id: 'b', title: 'b' }] };
    await usingFile(JSON.stringify(source).replace('"visualLayers":', '"visual\\u004cayers":'), async file => {
      const pages: TimelineFilePage[] = [];
      await indexProjectFile(file, p => pages.push(p));
      expect(pages.map(p => p.count)).toEqual([512, 512, 2]);
      expect(await readTimelineFilePage(file, pages[2]!)).toEqual(layers.slice(-2));
      expect(await readPagedProject(file)).toEqual({ project: parseLinkProject(source), upgraded: true });
    });
  });
  it('拒绝损坏的页边界和跨页重复 ID', async () => {
    const rows = Array.from({ length: 512 }, (_, i) => ({ id: String(i), name: 'track' }));
    const file = JSON.stringify({ ...createEmptyLinkProject('x'), rundown: [{ id: 'song', title: 'song', visualLayers: rows }] });
    await usingFile(file.replace('"track"}]', '"track"},]'), async handle => { await expect(readPagedProject(handle)).rejects.toThrow(); });
    rows.push(rows[0]!);
    await usingFile(JSON.stringify({ ...createEmptyLinkProject('x'), rundown: [{ id: 'song', title: 'song', visualLayers: rows }] }),
      async handle => { await expect(readPagedProject(handle)).rejects.toThrow(); });
  });
});
