import { describe, expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
import { editProgramPlaylistCommand, playlistDropIndex, playlistItems, playlistOrderFromP1, programPlaylistId, programPlaylistRows, programPlaylists } from './program-playlists';

describe('播放列表管理', () => {
  it('新建、移动歌曲、改名、排序、删除保留歌曲，并支持撤销', () => {
    let project = parseLinkProject({ ...createEmptyLinkProject('演出'), rundown: [{ id: 'song', title: '歌曲' }] });
    project = editProgramPlaylistCommand({ type: 'add', id: 'a', name: '暖场' }).execute(project);
    project = editProgramPlaylistCommand({ type: 'add', id: 'b', name: '演出' }).execute(project);
    project = editProgramPlaylistCommand({ type: 'assign', itemIds: ['song'], playlistId: 'a' }).execute(project);
    expect(playlistItems(project, 'a')).toHaveLength(1);
    project = editProgramPlaylistCommand({ type: 'assign', itemIds: ['song'], playlistId: 'b' }).execute(project);
    expect(playlistItems(project, 'a')).toHaveLength(0);
    project = editProgramPlaylistCommand({ type: 'rename', id: 'b', name: '正式演出' }).execute(project);
    project = editProgramPlaylistCommand({ type: 'move', id: 'b', index: 0 }).execute(project);
    expect(programPlaylists(project)[0]?.name).toBe('正式演出');
    const before = structuredClone(project);
    const remove = editProgramPlaylistCommand({ type: 'remove', id: 'b' });
    project = remove.execute(project);
    expect(project.rundown).toHaveLength(1);
    expect(playlistItems(project, 'unassigned')).toHaveLength(1);
    expect(remove.undo(before)).toEqual(before);
    expect(programPlaylistId(before, before.rundown[0]!)).toBe('b');
  });
  it('拒绝空名、重名和失效引用，不修改原工程', () => {
    const project = editProgramPlaylistCommand({ type: 'add', id: 'a', name: '暖场' }).execute(createEmptyLinkProject('演出'));
    const before = structuredClone(project);
    expect(() => editProgramPlaylistCommand({ type: 'rename', id: 'a', name: '  ' }).execute(project)).toThrow();
    expect(() => editProgramPlaylistCommand({ type: 'add', id: 'b', name: '暖场' }).execute(project)).toThrow();
    expect(() => editProgramPlaylistCommand({ type: 'assign', itemIds: ['missing'], playlistId: 'a' }).execute(project)).toThrow();
    expect(project).toEqual(before);
  });
  it('批量复制保留组内顺序和空列表，重做后仍能找到同一份副本', () => {
    const project = parseLinkProject({ ...createEmptyLinkProject('演出'),
      playlists: [{ id: 'a', name: '暖场' }, { id: 'b', name: '加场' }, { id: 'c', name: '暖场 副本' }],
      rundown: [{ id: 'first', title: '开场', playlistId: 'a' }, { id: 'loose', title: '返场' }, { id: 'last', title: '第二首', playlistId: 'a', p1UnavailableSourceKey: 'missing', enabled: false }]
    });
    const copy = editProgramPlaylistCommand({ type: 'duplicate', lists: [{ sourceId: 'a', copyId: 'aa' }, { sourceId: 'b', copyId: 'bb' }] });
    const after = copy.execute(project);
    expect(after.playlists?.slice(-2).map(list => list.name)).toEqual(['暖场 副本 2', '加场 副本']);
    const songs = playlistItems(after, 'aa');
    expect(songs.map(item => item.title)).toEqual(['开场', '第二首']);
    expect(songs[1]?.p1UnavailableSourceKey).toBeUndefined();
    expect(new Set(after.rundown.map(item => item.id)).size).toBe(5);
    expect(playlistItems(after, 'bb')).toEqual([]);
    expect(playlistItems(copy.execute(copy.undo(project)), 'aa')).toEqual(songs);
    const remove = editProgramPlaylistCommand({ type: 'remove', ids: ['a', 'bb'] });
    const removed = remove.execute(after);
    expect(playlistItems(removed, 'unassigned').map(item => item.id)).toEqual(['first', 'loose', 'last']);
    expect(playlistItems(removed, 'aa')).toEqual(songs);
    expect(remove.undo(after)).toEqual(after);
    expect(() => editProgramPlaylistCommand({ type: 'remove', ids: ['a', 'unassigned'] }).execute(after)).toThrow();
    const fromView = editProgramPlaylistCommand({ type: 'duplicate', lists: [{ sourceId: 'unassigned', copyId: 'encore' }] }).execute(project);
    expect(playlistItems(fromView, 'encore').map(item => item.title)).toEqual(['返场']);
  });
  it('拖动播放列表：放到两张列表之间，放回原处不算修改', () => {
    const ids = ['a', 'b', 'c', 'd'];
    expect(playlistDropIndex(ids, 'a', 3)).toBe(2);
    expect(playlistDropIndex(ids, 'a', 4)).toBe(3);
    expect(playlistDropIndex(ids, 'd', 0)).toBe(0);
    expect(playlistDropIndex(ids, 'c', 1)).toBe(1);
    expect(playlistDropIndex(ids, 'b', 1)).toBeNull();
    expect(playlistDropIndex(ids, 'b', 2)).toBeNull();
    expect(playlistDropIndex(ids, 'x', 0)).toBeNull();
    let project = createEmptyLinkProject('演出');
    for (const id of ids) project = editProgramPlaylistCommand({ type: 'add', id, name: id }).execute(project);
    const command = editProgramPlaylistCommand({ type: 'move', id: 'a', index: playlistDropIndex(ids, 'a', 3)! });
    expect(command.label).toBe('移动播放列表');
    expect(programPlaylists(command.execute(project)).map(list => list.id)).toEqual(['b', 'c', 'a', 'd']);
  });
  it('直接来自 P1 的播放列表按 P1 的顺序，不在联动台里移动', () => {
    const fromP1 = parseLinkProject({ ...createEmptyLinkProject('演出'), p1Sync: { format: 'hirender-p1-audio-project', sourceSha256: 'a'.repeat(64), importedAt: '2026-11-11T00:00:00.000Z', playlists: [{ id: 'x', name: '暖场', sourceIndex: 0 }, { id: 'y', name: '演出', sourceIndex: 1 }] } });
    expect(playlistOrderFromP1(fromP1)).toBe(true);
    const arranged = editProgramPlaylistCommand({ type: 'move', id: 'all', index: 1, includeViews: true }).execute(fromP1);
    expect(playlistOrderFromP1(arranged)).toBe(true);
    expect(programPlaylistRows(arranged).map(row => row.id)).toEqual(['p1:x', 'all', 'p1:y']);
    expect(() => editProgramPlaylistCommand({ type: 'move', id: 'p1:y', index: 0 }).execute(fromP1)).toThrow('来自 P1');
    // Once the project keeps its own list (a list was added), the order is the project's.
    const own = editProgramPlaylistCommand({ type: 'add', id: 'own', name: '加场' }).execute(fromP1);
    expect(playlistOrderFromP1(own)).toBe(false);
    expect(programPlaylists(editProgramPlaylistCommand({ type: 'move', id: 'own', index: 0 }).execute(own)).map(list => list.id)).toEqual(['own', 'p1:x', 'p1:y']);
  });
  it('侧栏只默认显示全部节目，移动分组后保存位置，删除分组仍保留歌曲', () => {
    const empty = createEmptyLinkProject('演出');
    expect(programPlaylistRows(empty).map(row => row.id)).toEqual(['all']);
    const project = parseLinkProject({ ...empty, playlists: [{ id: 'a', name: '暖场' }, { id: 'b', name: '返场' }],
      rundown: [{ id: 's', title: '开场曲', playlistId: 'b' }] });
    const move = editProgramPlaylistCommand({ type: 'move', id: 'b', index: 0, includeViews: true });
    const saved = parseLinkProject(JSON.parse(JSON.stringify(move.execute(project))));
    expect(programPlaylistRows(saved).map(row => row.id)).toEqual(['b', 'all', 'a']);
    expect(programPlaylists(saved).map(row => row.id)).toEqual(['b', 'a']);
    expect(move.undo(project)).toEqual(project);
    const removed = editProgramPlaylistCommand({ type: 'remove', id: 'b' }).execute(saved);
    expect(programPlaylistRows(removed).map(row => row.id)).toEqual(['all', 'a']);
    expect(playlistItems(removed, 'all').map(item => item.id)).toEqual(['s']);
  });
});
