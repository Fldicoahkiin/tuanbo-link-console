import { mkdtemp, readFile, readdir, rename, rmdir, symlink, truncate, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
import { frameNumberToTimecode, projectAssetFiles } from '@tb/core/link';
import { LinkProjectService } from './link-project-service';
import { exportProjectPackage, inspectProjectPackage, restoreProjectPackage } from './project-package';

const roots: string[] = [];
async function folder(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'tblink-pack-'));
  roots.push(dir);
  return dir;
}
async function clean(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await clean(path);
    else if (entry.isSymbolicLink() && process.platform === 'win32') await rmdir(path);
    else await unlink(path);
  }
  await rmdir(dir);
}
afterEach(async () => { for (const dir of roots.splice(0)) await clean(dir); });

async function fixture() {
  const before = await folder(), after = await folder();
  const path = join(before, '原件.tblink'), pack = join(after, '演出.tblinkpack');
  const service = new LinkProjectService();
  const song = join(before, '主音轨.wav'), original = join(before, '原曲.wav'), video = join(before, '备选.mp4');
  await writeFile(song, 'song');
  await writeFile(original, 'original');
  await writeFile(video, Buffer.alloc(1_500_000, 45));
  const audio = await service.importReferenceAudio(path, song, 5000);
  const source = await service.importReferenceAudio(path, original, 5000);
  const unused = await service.importMediaAsset(path, video, { name: '备选', kind: 'video', durationMs: 1000, width: 64, height: 64 });
  const segments = [{ id: 'clip', sourceOffsetMs: 200, startMs: 100, durationMs: 2500 }];
  const project = parseLinkProject({ ...createEmptyLinkProject('舞台'), schemaVersion: 26, mediaAssets: [unused],
    rundown: [{ id: 'song', title: '主歌', referenceAudio: { ...audio, timeline: { source, segments,
      tracks: [{ id: 'one', title: '原声', source, segments }] } },
      visualLayers: [{ id: 'cam', name: '机位', locked: true }],
      cues: [{ id: 'front', name: '正面', timecode: frameNumberToTimecode(30, '30'), layerId: 'cam', durationMs: 3500,
        effects: [{ id: 'slow', kind: 'slowShutter', offsetMs: 100, durationMs: 1200 }],
        actions: [{ id: 'scene', kind: 'obs.setProgramScene', label: '正面机位', sceneName: '主机位',
          transition: { name: '淡出', durationMs: 500 } }] }] }]
  });
  return { before, after, path, pack, service, audio, project, unused };
}

it('只带单个工程包，新电脑恢复机位编辑、转场和特效、多轨源文件、波形及未上时间线的素材', async () => {
  const { before, after, path, pack, service, audio, project } = await fixture();
  await service.saveWaveformCache(path, audio.sha256, [0, 0.2, -0.9], true);
  await exportProjectPackage(path, project, pack, []);
  const expected = await Promise.all(projectAssetFiles(project).map(file => readFile(join(before, file.relativePath))));
  await clean(before);
  roots.splice(roots.indexOf(before), 1);
  const restored = await restoreProjectPackage(pack, after);
  const fresh = new LinkProjectService();
  expect(await fresh.open(restored)).toEqual(project);
  expect(await fresh.loadWaveformCache(restored, audio.sha256)).toEqual({ peaks: [0, 0.2, -0.9], sourceVerified: true });
  for (const [index, file] of projectAssetFiles(project).entries()) {
    expect((await readFile(join(dirname(restored), file.relativePath))).equals(expected[index]!)).toBe(true);
  }
  expect(await restoreProjectPackage(pack, after)).not.toBe(restored);
});

it('大屏改绑新目录，场景中的大整数和文字原样保留，工程外同名文件须明确同意', async () => {
  const { before, after, path, pack, project, unused } = await fixture();
  const local = join(before, unused.relativePath), external = join(await folder(), '备选.mp4');
  await writeFile(external, '另一份');
  const scene = '{"version":1,"layers":[{"id":18446744073709551613,"clips":[' +
    [local, external].map(file => JSON.stringify({ source: { Movie: { name: '备选.mp4', path: file } } })).join(',') + ']}]}';
  const input = parseLinkProject({ ...project, phosphorScene: scene });
  expect(inspectProjectPackage(path, input).external).toEqual([external]);
  await expect(exportProjectPackage(path, input, pack, [])).rejects.toThrow('确认');
  await exportProjectPackage(path, input, pack, [external]);
  const restored = await restoreProjectPackage(pack, after);
  const result = await new LinkProjectService().open(restored);
  expect(result.phosphorScene).toContain('18446744073709551613');
  const loaded = JSON.parse(result.phosphorScene!) as { layers: { clips: { source: { Movie: { path: string } } }[] }[] };
  const files = loaded.layers[0]!.clips.map(clip => clip.source.Movie.path);
  expect(files[0]).toBe(join(dirname(restored), unused.relativePath));
  expect(dirname(files[1]!)).toBe(join(dirname(restored), 'assets', 'vj-media'));
  expect(await readFile(files[1]!, 'utf8')).toBe('另一份');
});

it('VJ 序列帧只带同前缀、同位数、同格式的文件，缩略图与引用单独恢复', async () => {
  const before = await folder(), after = await folder();
  const pack = join(after, '大屏.tblinkpack'), pattern = join(before, '舞台_%04d.png'), thumb = join(before, '图.svg');
  await writeFile(thumb, '<svg/>');
  for (const name of ['舞台_0011.png', '舞台_0012.png', '舞台_013.png', '舞台_0013.jpg', '其他_0014.png']) {
    await writeFile(join(before, name), name);
  }
  const scene = JSON.stringify({ version: 1, layers: [{ source: { Movie: { path: pattern } }, thumb }] });
  const project = parseLinkProject({ ...createEmptyLinkProject('大屏'), schemaVersion: 24, phosphorScene: scene });
  await exportProjectPackage(null, project, pack, [pattern, thumb]);
  const restored = await restoreProjectPackage(pack, after);
  const result = await new LinkProjectService().open(restored);
  const { layers } = JSON.parse(result.phosphorScene!) as { layers: { source: { Movie: { path: string } }; thumb: string }[] };
  const media = layers[0]!.source.Movie.path;
  expect(media).toContain('%04d.png');
  expect(await readFile(media.replace('%04d', '0011'), 'utf8')).toBe('舞台_0011.png');
  expect(await readFile(media.replace('%04d', '0012'), 'utf8')).toBe('舞台_0012.png');
  expect(await readFile(layers[0]!.thumb, 'utf8')).toBe('<svg/>');
  expect(await readdir(dirname(media))).toHaveLength(3);
});

it('源文件缺少或被更换时拒绝导出，目标已有备份不变；包被截断或篡改时不留下半份工程', async () => {
  const { before, after, path, pack, project, unused } = await fixture();
  await exportProjectPackage(path, project, pack, []);
  const bytes = await readFile(pack), media = join(before, unused.relativePath);
  await rename(media, media + '.bak');
  await expect(exportProjectPackage(path, project, pack, [])).rejects.toThrow('备选');
  await writeFile(media, '改过');
  await expect(exportProjectPackage(path, project, pack, [])).rejects.toThrow('备选');
  expect((await readFile(pack)).equals(bytes)).toBe(true);
  await truncate(pack, bytes.length - 1);
  await expect(restoreProjectPackage(pack, after)).rejects.toThrow();
  bytes[bytes.length - 128] = 0;
  await writeFile(pack, bytes);
  await expect(restoreProjectPackage(pack, after)).rejects.toThrow('校验');
  expect(await readdir(after)).toEqual(['演出.tblinkpack']);
});

it('只打包工程素材目录，拒绝目录联接和非素材引用', async () => {
  const { before, path, pack, project, unused } = await fixture();
  const media = dirname(join(before, unused.relativePath));
  const outside = join(await folder(), '其他');
  await rename(media, outside);
  await symlink(outside, media, process.platform === 'win32' ? 'junction' : 'dir');
  await expect(exportProjectPackage(path, project, pack, [])).rejects.toThrow('之外');
  const invalid = { ...project, mediaAssets: [{ ...unused, relativePath: 'notes.mp4' }] };
  await expect(exportProjectPackage(path, invalid, pack, [])).rejects.toThrow('重新导入');
  const conflict = { ...project, mediaAssets: [unused, { ...unused, id: 'collision', sha256: '1'.repeat(64) }] };
  await expect(exportProjectPackage(path, conflict, pack, [])).rejects.toThrow('文件内容不同');
});
