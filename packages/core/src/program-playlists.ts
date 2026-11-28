import { parseLinkProject, type LinkProject, type RundownItem } from '@tb/schema';
import type { LinkCommand } from './link-command';
import { copyRundownItem } from './copy-rundown-item';

export function programPlaylists(project: LinkProject): { id: string; name: string }[] {
  return project.playlists ?? project.p1Sync?.playlists.map((list) => ({ id: `p1:${list.id}`, name: list.name })) ?? [];
}
export function programPlaylistId(project: LinkProject, item: RundownItem): string | null {
  const id = item.playlistId !== undefined ? item.playlistId : item.p1Media ? `p1:${item.p1Media.playlistId}` : null;
  return programPlaylists(project).some((list) => list.id === id) ? id : null;
}
export function playlistItems(project: LinkProject, playlistId: string): RundownItem[] {
  return project.rundown.filter((item) => playlistId === 'all' || (playlistId === 'unassigned' ? programPlaylistId(project, item) === null : programPlaylistId(project, item) === playlistId));
}
/**
 * The playlists come straight from P1 while the project keeps no list of its own: their order is P1's then, and
 * moving one would copy them into the project's own list, after which a playlist added in P1 no longer shows up
 * (its songs land in 未分组). So they are moved in P1 only (2026-11-11).
 */
export function playlistOrderFromP1(project: LinkProject): boolean {
  return project.playlists === undefined && (project.p1Sync?.playlists.length ?? 0) > 0;
}
/** The index a playlist dropped at `gap` (0 before the first list, `ids.length` after the last) moves to; null if it stays. */
export function playlistDropIndex(ids: readonly string[], id: string, gap: number): number | null {
  const index = ids.indexOf(id);
  if (index < 0 || !Number.isInteger(gap) || gap < 0 || gap > ids.length) return null;
  const target = gap > index ? gap - 1 : gap;
  return target === index ? null : target;
}
type PlaylistEdit =
  | { type: 'add' | 'rename'; id: string; name: string }
  | { type: 'remove'; id: string } | { type: 'remove'; ids: string[] }
  | { type: 'duplicate'; lists: { sourceId: string; copyId: string }[] }
  | { type: 'move'; id: string; index: number; includeViews?: boolean }
  | { type: 'assign'; itemIds: string[]; playlistId: string | null };

const fixedListNames = new Map([['all', '全部节目'], ['unassigned', '未分组']]);

export function programPlaylistRows(project: LinkProject) {
  const rows = [...programPlaylists(project)];
  rows.splice(project.allProgramsIndex ?? 0, 0, { id: 'all', name: '全部节目' });
  return rows;
}

export function editProgramPlaylistCommand(edit: PlaylistEdit): LinkCommand {
  // Redo must recreate the same songs and cues so later edits in the history still find them.
  const copyIds: string[] = [];
  return {
    id: crypto.randomUUID(), label: edit.type === 'move' ? '移动播放列表' : edit.type === 'duplicate' ? '复制播放列表' : edit.type === 'remove' ? '删除播放列表' : '编辑播放列表',
    execute(project) {
      if (edit.type === 'move') {
        const rows = edit.includeViews ? programPlaylistRows(project) : [...programPlaylists(project)];
        const from = rows.findIndex(row => row.id === edit.id);
        if (from < 0) throw new Error('播放列表不存在');
        if (!Number.isInteger(edit.index) || edit.index < 0 || edit.index >= rows.length) throw new Error('列表排序位置无效');
        const isView = edit.id === 'all';
        if (!isView && playlistOrderFromP1(project)) throw new Error('这些播放列表来自 P1，顺序跟 P1 一致，请在 P1 里调整');
        rows.splice(edit.index, 0, rows.splice(from, 1)[0]!);
        return parseLinkProject({ ...project, updatedAt: new Date().toISOString(),
          ...(!isView && { playlists: rows.filter(row => !fixedListNames.has(row.id)) }),
          ...(edit.includeViews && { allProgramsIndex: rows.findIndex(row => row.id === 'all') })
        });
      }
      const next = structuredClone(project);
      next.playlists = structuredClone(programPlaylists(project));
      const lists = next.playlists;
      if (edit.type === 'assign') {
        if (edit.playlistId !== null && !lists.some((list) => list.id === edit.playlistId)) throw new Error('目标播放列表不存在');
        for (const id of edit.itemIds) { const item = next.rundown.find((value) => value.id === id); if (!item) throw new Error('节目不存在'); item.playlistId = edit.playlistId; }
      } else if (edit.type === 'remove') {
        const ids = new Set('ids' in edit ? edit.ids : [edit.id]);
        if (!ids.size || [...ids].some(id => fixedListNames.has(id) || !lists.some(list => list.id === id))) throw new Error('请选择要删除的播放列表');
        for (const item of next.rundown) {
          const owner = programPlaylistId(project, item);
          if (owner !== null && ids.has(owner)) item.playlistId = null;
        }
        next.playlists = lists.filter(list => !ids.has(list.id));
        if (next.allProgramsIndex !== undefined) next.allProgramsIndex = lists.slice(0, next.allProgramsIndex).filter(list => !ids.has(list.id)).length;
      } else if (edit.type === 'duplicate') {
        let cursor = 0;
        const createId = (): string => {
          if (cursor === copyIds.length) copyIds.push(crypto.randomUUID());
          return copyIds[cursor++]!;
        };
        const originals = new Map([...fixedListNames, ...lists.map(list => [list.id, list.name] as const)]);
        const names = new Set(lists.map(list => list.name));
        for (const { sourceId, copyId } of edit.lists) {
          const sourceName = originals.get(sourceId);
          if (!sourceName) throw new Error('播放列表不存在');
          if (fixedListNames.has(copyId) || lists.some(list => list.id === copyId)) throw new Error('播放列表标识重复');
          const base = `${sourceName} 副本`;
          let name = base;
          for (let n = 2; names.has(name); n++) name = `${base} ${n}`;
          names.add(name);
          lists.push({ id: copyId, name });
          for (const source of playlistItems(project, sourceId)) {
            const copy = copyRundownItem(source, createId);
            copy.playlistId = copyId;
            next.rundown.push(copy);
          }
        }
      } else {
        const index = lists.findIndex((list) => list.id === edit.id);
        if (edit.type !== 'add' && index < 0) throw new Error('播放列表不存在');
        if (edit.type === 'add' || edit.type === 'rename') {
          const name = edit.name.trim();
          if (!name) throw new Error('列表名称不能为空');
          if (lists.some((list) => list.id !== (edit.type === 'rename' ? edit.id : '') && list.name === name)) throw new Error('列表名称已存在');
          if (edit.type === 'add') { if (index >= 0 || ['all', 'unassigned'].includes(edit.id)) throw new Error('播放列表标识重复'); lists.push({ id: edit.id, name }); }
          else lists[index]!.name = name;
        }
      }
      next.updatedAt = new Date().toISOString();
      return parseLinkProject(next);
    },
    undo(before) { return parseLinkProject(before); }
  };
}
