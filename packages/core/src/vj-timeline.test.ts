import { expect, it } from 'vitest';
import { createEmptyLinkProject, DEFAULT_VJ_CONFIGURATION, type LinkCue } from '@tb/schema';
import { acceptMusicStructure } from './music-structure';
import { frameNumberToTimecode } from './mtc-timecode';
import { vjTimelineCues } from './vj-timeline';

it('大量 VJ 触发点只索引一次跟拍设置，按歌曲拍点和强拍对齐，保留同拍顺序', () => {
  const source = { assetId: 'music', relativePath: 'song.wav', sha256: 'a'.repeat(64), durationMs: 60_000 };
  const music = acceptMusicStructure({}, source, {
    sourceSha256: source.sha256, durationMs: source.durationMs, bpm: 120,
    items: Array.from({ length: 100 }, (_, i) => {
      const startMs = i * 500 + 99;
      return [{ id: 'b' + i, kind: 'beat' as const, name: '拍点', startMs, endMs: null },
        ...(i % 4 ? [] : [{ id: 'd' + i, kind: 'downbeat' as const, name: '强拍', startMs, endMs: null }])];
    }).flat()
  }, 'task');
  const project = createEmptyLinkProject('VJ');
  project.timebase.frameRate = '30';
  let reads = 0;
  project.vj = { ...DEFAULT_VJ_CONFIGURATION, clips: Array.from({ length: 4096 }, (_, i) => ({
    get assetId() { reads++; return 'm' + i; }, start: i % 2 ? 'bar' : 'beat', sourceBpm: 120
  })) };
  const cues = Array.from({ length: 1024 }, (_, i): LinkCue => ({
    id: 'c' + i, name: '画面', enabled: true, notes: '', timecode: frameNumberToTimecode(3 + i, '30'),
    actions: [{ id: 'a' + i, label: '换片', kind: 'vj.launch', assetId: 'm' + i, deck: 'A', loop: true, take: true }]
  }));
  project.rundown = [{ id: 'song', title: '歌曲', enabled: true, notes: '', referenceAudio: source,
    music, cues, visualLayers: [], referenceMediaClips: [] }];
  const result = vjTimelineCues(project, 'song');
  expect(reads).toBe(4096);
  expect(result).toHaveLength(cues.length);
  expect(result[0]?.at).toBe(100);
  expect(result.find(point => point.action.id === 'a1')?.at).toBe(2099);
  expect(result.slice(1, 4).map(point => [point.at, point.action.id])).toEqual([[599, 'a2'], [599, 'a4'], [599, 'a6']]);
});
