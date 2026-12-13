import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { EXACT_OBS_VIDEO, originalVideoCollection, prepareOriginalVideoCollection, supportsOriginalVideo } from './obs-media-collection';

it('只按实际可用的 FFmpeg 组件准备可选解码器', async () => {
  const root = await mkdtemp(join(tmpdir(), 'obs-decoder-'));
  try {
    const program = join(root, 'obs64.exe');
    await expect(supportsOriginalVideo(program)).resolves.toBe(false);
    for (const file of ['avcodec-62.dll', 'avformat-62.dll', 'avutil-60.dll', 'avdevice-62.dll', 'SWSCALE-9.DLL']) {
      await writeFile(join(root, file), '');
    }
    await expect(supportsOriginalVideo(program)).resolves.toBe(true);
  } finally { await rm(root, { force: true, recursive: true }); }
});

function fixture() {
  const base = '团播联动台·素材·视频·123abcd·来源';
  const input = (uuid: string, name: string, file: string) => ({ uuid, name, id: 'ffmpeg_source', versioned_id: 'ffmpeg_source',
    filters: [{ id: 'color_filter', settings: { contrast: 0.42 } }], volume: 0.75, muted: false, private_settings: {},
    settings: { local_file: file, is_local_file: true, hw_decode: true } });
  const inputs = [input('primary', base, 'video.mp4'), input('standby', base + '·预备', 'video.mp4'),
    input('sound', '团播联动台·素材·声音·123abcd·来源', 'sound.wav'), input('user', '我的媒体', 'video.mp4'),
    input('collision', '团播联动台·素材·未登记·123abcd·来源', 'video.mp4')];
  const items = inputs.map((source, index) => ({ id: index + 1, source_uuid: source.uuid, name: source.name, pos: { x: 3.1, y: 12 } }));
  const sources = [...inputs, { name: '团播联动台输出', id: 'scene', uuid: 'output', settings: { items } },
    { name: '机位', id: 'scene', uuid: 'camera', settings: { items: [items[0]] } }];
  const ownership = Object.fromEntries(items.slice(0, 4).map(item => [`tblink.media.output.${item.source_uuid}`, item.id]));
  const scene = { name: '现场', arbitrary: 'integer-placeholder', sources, current_program_scene: '机位' };
  return { text: JSON.stringify(scene).replace('"integer-placeholder"', '9223372036854775807'), ownership, inputs };
}

describe('旧 OBS 集合原片定位升级', () => {
  it('只更换已登记自有视频主备的类型，保留 UUID、滤镜、音量、变换、其他场景引用和第三方整数原值', () => {
    const { text, ownership, inputs } = fixture();
    const result = originalVideoCollection(text, ownership, '副本');
    expect(result?.content).toContain('9223372036854775807');
    expect(result?.inputs).toEqual(inputs.slice(0, 2).map(source => source.name));
    const expected = JSON.parse(text) as { name: string; sources: { id: string; versioned_id?: string }[] };
    expected.name = '副本';
    for (const source of expected.sources.slice(0, 2)) source.id = source.versioned_id = EXACT_OBS_VIDEO;
    expect(JSON.parse(result!.content)).toEqual(expected);
    expect(originalVideoCollection(result!.content, ownership, '再次升级')).toBeNull();
    expect(originalVideoCollection(text, { 'tblink.media.other.primary': 1, 'tblink.media.output.primary': 5 }, '错误记录')).toBeNull();
  });
  it('运行时只读检测；退出后写独立文件，再次启动复用副本，原始文件和用户来源完整保留', async () => {
    const root = await mkdtemp(join(tmpdir(), 'tblink-source-copy-'));
    try {
      const scenes = join(root, 'basic/scenes'), websocket = join(root, 'plugin_config/obs-websocket');
      await Promise.all([mkdir(scenes, { recursive: true }), mkdir(websocket, { recursive: true })]);
      const { text, ownership } = fixture();
      const original = join(scenes, 'stage.json');
      await Promise.all([writeFile(original, text), writeFile(join(root, 'user.ini'), '[Basic]\nSceneCollectionFile=stage.json\n[BasicWindow]\n'),
        writeFile(join(websocket, 'persistent_data.json'), JSON.stringify(ownership))]);
      const inspected = await prepareOriginalVideoCollection(root, [], true);
      expect(inspected?.original).toBe('现场'); expect(await readdir(scenes)).toEqual(['stage.json']);
      expect(await prepareOriginalVideoCollection(root, [])).toEqual(inspected);
      expect(await prepareOriginalVideoCollection(root, ['--collection', '现场'])).toEqual(inspected);
      expect(await readdir(scenes)).toHaveLength(2);
      expect(await readFile(original, 'utf8')).toBe(text);
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});
