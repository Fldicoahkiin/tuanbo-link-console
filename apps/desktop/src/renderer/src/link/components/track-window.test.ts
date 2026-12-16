import { expect, it } from 'vitest';
import { TrackWindow } from './track-window';
import { indexResources } from './media-resource-index';

it('两万个片段只解析一次，滚动和回拖保留边界、瞬时点、原顺序和屏幕外正在操作的片段', () => {
  const parts = Array.from({ length: 20_000 }, (_, i) => ({
    id: String(i), layerId: String(i % 4), startMs: i * 7919 % 20000, durationMs: i % 7 === 0 ? 0 : i % 101
  }));
  let reads = 0;
  const tracks = new TrackWindow(parts, part => { reads++; return part; });
  const pinned = ['0', '40', '0', '7', undefined, null];
  for (const start of [0, 18900, 2456, 100, 0]) for (const visible of [true, false]) {
    const expected = parts.filter(p => p.layerId === '0' && (pinned.includes(p.id) ||
      (visible && p.startMs <= start + 200 && p.startMs + p.durationMs >= start)));
    expect(tracks.visible('0', visible, start, start + 200, pinned)).toEqual(expected);
  }
  expect(reads).toBe(parts.length);
  expect(tracks.visible('0', true, 0, 0, [])).toEqual([parts[0]]);
});

it('一万个素材中搜索只展开匹配的路径，收起和分类不互相污染', () => {
  const folders = Array.from({ length: 500 }, (_, i) => ({ id: String(i), parentId: i === 0 ? null : String(i - 1), name: '层' + i }));
  const assets = Array.from({ length: 10000 }, (_, i) => ({
    id: String(i), kind: 'audio' as const, name: 'Music ' + i, folderId: String(i % 500),
    relativePath: 'audio/' + i + '.wav', byteLength: 10, durationMs: 500, sha256: 'a'.repeat(64)
  }));
  const list = indexResources(assets, folders, 'name', null);
  const folded = new Set<string>();
  expect(list('', 'all', folded)).toHaveLength(1);
  expect(list('music 9999', 'all', folded)).toHaveLength(501);
  expect(list('Music 9999', 'audio', folded).at(-1)).toEqual({ kind: 'asset', asset: assets[9999], depth: 500 });
  expect(list('Music 9999', 'video', folded)).toEqual([]);
  expect(list('', 'folder', new Set(['0']))).toHaveLength(2);
  expect(list('', 'all', folded)).toHaveLength(1);
});
