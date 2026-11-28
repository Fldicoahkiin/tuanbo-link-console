import { useEffect, useId, useMemo, useRef, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, ArrowUp, Copy, ListMusic, Plus, Pencil, Trash2 } from 'lucide-react';
import { editProgramPlaylistCommand, playlistDropIndex, programPlaylistId, playlistOrderFromP1, programPlaylistRows, programPlaylists } from '@tb/core/link';
import type { LinkProject } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { useShowGate } from '../stores/show-state-store';
import { Button, Dialog, IconButton, Menu, MenuItem, TextInput } from '../ui';
import { useDragSession } from './useDragSession';
import { useDragEdgeScroll, verticalScrollerOf } from './useDragEdgeScroll';
import { contentRectangle, dropPlacement, intersects, scrollBoxOf } from './program-grid-geometry';
import { useBoxSelection } from './useBoxSelection';
import { HOME_OWN_KEYS, ownKeys } from '../keys/key-owner';

type PlaylistDrag = { pointerId: number; id: string; target: { id: string; placement: 'before' | 'after' } | null };

function usePlaylistSelection(listIds: string[], selectedId: string, onSelect: (id: string) => void) {
  const [picked, setPicked] = useState<string[] | null>(null);
  const anchor = useRef<string | null>(null);
  const selected = listIds.filter(id => (picked ?? [selectedId]).includes(id));
  const openList = (id: string): void => {
    setPicked(null); anchor.current = id; onSelect(id);
  };
  const choose = (event: MouseEvent, id: string): void => {
    if (!listIds.includes(id) || !(event.ctrlKey || event.metaKey || event.shiftKey)) { openList(id); return; }
    if (event.shiftKey) {
      const end = listIds.indexOf(id);
      const start = listIds.indexOf(anchor.current ?? selectedId);
      const from = start < 0 ? end : start;
      const range = listIds.slice(Math.min(from, end), Math.max(from, end) + 1);
      setPicked(event.ctrlKey || event.metaKey ? [...new Set([...selected, ...range])] : range);
      if (start < 0) anchor.current = id;
    } else {
      setPicked(selected.includes(id) ? selected.filter(value => value !== id) : [...selected, id]);
      anchor.current = id;
    }
  };
  const box = useBoxSelection({ ids: selected, change: ids => { setPicked(ids); anchor.current = ids.at(-1) ?? null; } }, element => {
    const bounds = scrollBoxOf(element);
    const targets = [...element.querySelectorAll<HTMLElement>('[data-editable-playlist]')].map(button => ({
      id: button.dataset.playlistId!, rect: contentRectangle(button.getBoundingClientRect(), bounds)
    }));
    return rect => targets.filter(target => intersects(rect, target.rect)).map(target => target.id);
  });
  return { selected, picked, setPicked, openList, choose, box };
}

export const PROGRAM_DRAG_TYPE = 'application/x-tblink-program';
export function ProgramPlaylistPane(props: { project: LinkProject; selectedId: string; locked: boolean; onSelect: (id: string) => void; notify: (message: string, tone?: 'info' | 'error') => void }): JSX.Element {
  const lists = useMemo(() => programPlaylists(props.project), [props.project]);
  const rows = useMemo(() => programPlaylistRows(props.project), [props.project]);
  const rowIds = rows.map(row => row.id);
  const counts = useMemo(() => {
    const totals = new Map([['all', props.project.rundown.length]]);
    for (const item of props.project.rundown) {
      const id = programPlaylistId(props.project, item);
      if (id !== null) totals.set(id, (totals.get(id) ?? 0) + 1);
    }
    return totals;
  }, [props.project]);
  const [menu, setMenu] = useState<{ ids: string[]; x: number; y: number } | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; name: string } | null>(null);
  const [removing, setRemoving] = useState<string[] | null>(null);
  const formId = useId();
  // Dragging a playlist to another place: the same drag as the song cards (DragSession, 4 px before it starts,
  // Escape cancels, a bar marks the drop place).
  const session = useDragSession<PlaylistDrag>();
  const press = useRef<{ pointerId: number; id: string; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const [refused, setRefused] = useState<string | null>(null);
  const reorderGate = useShowGate('rundown.reorder');
  const moveBlocked = (id: string) => reorderGate.kind === 'wait' ? reorderGate.message : props.locked ? '正在跟随 P1 或处理节目，暂时不能调整顺序'
    : id !== 'all' && playlistOrderFromP1(props.project) ? '这些播放列表来自 P1，顺序跟 P1 一致，请在 P1 里调整' : null;
  const drag = session.drag;
  const listIds = lists.map(list => list.id);
  const { selected, picked, setPicked, openList, choose, box } = usePlaylistSelection(listIds, props.selectedId, props.onSelect);
  const openMenu = (id: string | null, x: number, y: number): void => {
    if (props.locked) return;
    const ids = id && !selected.includes(id) ? [id] : selected;
    setPicked(ids); setMenu({ ids, x, y });
  };
  const dropTarget = (clientX: number, clientY: number, previous: PlaylistDrag['target']): PlaylistDrag['target'] => {
    const hit = document.elementFromPoint(clientX, clientY);
    if (!hit?.closest('.p1-playlist-pane')) return null;
    const element = hit.closest<HTMLElement>('[data-playlist-id]');
    const id = element?.dataset.playlistId;
    if (!element || !id || !rowIds.includes(id)) return previous;
    return { id, placement: dropPlacement(clientX, clientY, element.getBoundingClientRect(), 'list') };
  };
  const moveTo = (pointer: { x: number; y: number }): void => {
    const current = session.current();
    if (!current) return;
    const target = dropTarget(pointer.x, pointer.y, current.target);
    if (target?.id !== current.target?.id || target?.placement !== current.target?.placement) session.update({ ...current, target });
  };
  // The same edge scrolling as the song cards; the list scrolls in the sidebar, which may be the pane or its holder.
  const { follow: followEdge, stop: stopEdge } = useDragEdgeScroll(moveTo);
  const dragging = drag !== null;
  useEffect(() => { if (!dragging) stopEdge(); }, [dragging, stopEdge]);
  const execute = (edit: Parameters<typeof editProgramPlaylistCommand>[0]): boolean => {
    if (props.locked) return false;
    try { useDocumentStore.getState().execute(editProgramPlaylistCommand(edit)); return true; }
    catch (reason) { props.notify(reason instanceof Error ? reason.message : String(reason), 'error'); return false; }
  };
  const save = (): void => {
    if (!editing) return;
    const id = editing.id ?? crypto.randomUUID();
    if (execute({ type: editing.id ? 'rename' : 'add', id, name: editing.name })) { setEditing(null); openList(id); }
  };
  const menuIds = menu?.ids ?? [];
  const current = menuIds.length === 1 ? rows.find(list => list.id === menuIds[0]) : undefined;
  const index = current ? rowIds.indexOf(current.id) : -1;
  const menuMoveBlocked = current ? moveBlocked(current.id) : null;
  const menuLabel = current?.name ?? (menuIds.length ? `已选 ${menuIds.length} 个列表` : '播放列表');
  const duplicate = (): void => {
    const copies = menuIds.map(sourceId => ({ sourceId, copyId: crypto.randomUUID() }));
    if (copies[0] && execute({ type: 'duplicate', lists: copies })) {
      openList(copies[0].copyId); setPicked(copies.map(copy => copy.copyId));
    }
    setMenu(null);
  };
  return <aside className="p1-playlist-pane" tabIndex={-1} aria-label="播放列表" data-reordering={drag !== null} data-refused={refused !== null} title={refused ?? undefined}
    onContextMenu={event => {
      if (!event.currentTarget.contains(event.target as Node)) return;
      event.preventDefault();
      const id = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-playlist-id]')?.dataset.playlistId : undefined;
      openMenu(id ?? null, event.clientX, event.clientY);
    }}
    onPointerDown={event => {
      if (!event.currentTarget.contains(event.target as Node)) return;
      suppressClick.current = false;
      box.handlers.onPointerDown(event);
      const id = event.button === 0 && event.target instanceof Element ? event.target.closest<HTMLElement>('[data-playlist-id]')?.dataset.playlistId : undefined;
      press.current = id && rowIds.includes(id) ? { pointerId: event.pointerId, id, x: event.clientX, y: event.clientY } : null;
    }}
    onPointerMove={event => {
      box.handlers.onPointerMove(event);
      const pressed = press.current;
      if (pressed && (event.buttons & 1) === 0) press.current = null;
      else if (pressed?.pointerId === event.pointerId && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) >= 4) {
        press.current = null; suppressClick.current = true;
        const blocked = moveBlocked(pressed.id);
        if (blocked) { event.currentTarget.setPointerCapture(event.pointerId); setRefused(blocked); return; }
        session.begin(event, { pointerId: event.pointerId, id: pressed.id, target: dropTarget(event.clientX, event.clientY, null) });
        followEdge(verticalScrollerOf(event.currentTarget), { x: event.clientX, y: event.clientY });
        return;
      }
      const current = session.current();
      if (current?.pointerId !== event.pointerId) return;
      moveTo({ x: event.clientX, y: event.clientY });
      followEdge(verticalScrollerOf(event.currentTarget), { x: event.clientX, y: event.clientY });
    }}
    onPointerUp={event => {
      box.handlers.onPointerUp(event);
      if (press.current?.pointerId === event.pointerId) press.current = null;
      if (refused) { setRefused(null); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }
      const current = session.current();
      if (current?.pointerId !== event.pointerId) return;
      stopEdge(); session.end();
      const target = dropTarget(event.clientX, event.clientY, current.target);
      const index = target ? playlistDropIndex(rowIds, current.id, rowIds.indexOf(target.id) + (target.placement === 'after' ? 1 : 0)) : null;
      if (index !== null && !moveBlocked(current.id)) execute({ type: 'move', id: current.id, index, includeViews: true });
    }}
    onPointerCancel={event => { box.handlers.onPointerCancel(); press.current = null; setRefused(null); if (session.current()?.pointerId === event.pointerId) { stopEdge(); session.end(); } }}
    onClickCapture={event => { if (suppressClick.current) { suppressClick.current = false; event.preventDefault(); event.stopPropagation(); } }}>
    <div className="p1-pane-title"><strong>播放列表</strong><IconButton size="sm" label="新建播放列表" icon={Plus} disabled={props.locked} onClick={() => setEditing({ id: null, name: '' })} /></div>
    {rows.map((list) => <button key={list.id} title={`${list.name}\n${moveBlocked(list.id) ?? '按住拖动可以调整顺序'}`}
      aria-current={props.selectedId === list.id ? 'location' : undefined} aria-pressed={box.preview?.has(list.id) ?? (picked ?? [props.selectedId]).includes(list.id)}
      data-editable-playlist={listIds.includes(list.id) || undefined} className={props.selectedId === list.id ? 'active' : ''} onClick={event => choose(event, list.id)}
      data-playlist-id={list.id} data-moving={drag?.id === list.id} {...ownKeys(...HOME_OWN_KEYS.playlist)} data-drop={drag?.target?.id === list.id && drag.id !== list.id ? drag.target.placement : undefined}
      onKeyDown={(event) => {
        if (!props.locked && (event.key === 'F2' || event.key === 'ContextMenu' || event.shiftKey && event.key === 'F10')) {
          event.preventDefault();
          if (event.key === 'F2') { if (listIds.includes(list.id)) setEditing({ id: list.id, name: list.name }); }
          else { const bounds = event.currentTarget.getBoundingClientRect(); openMenu(list.id, bounds.left, bounds.bottom); }
        }
      }}
      onDoubleClick={() => { if (!props.locked && listIds.includes(list.id)) setEditing({ id: list.id, name: list.name }); }}
      onDragOver={(event) => { if (!props.locked && list.id !== 'all' && event.dataTransfer.types.includes(PROGRAM_DRAG_TYPE)) event.preventDefault(); }}
      onDrop={(event) => { event.preventDefault(); const id = event.dataTransfer.getData(PROGRAM_DRAG_TYPE); if (id && list.id !== 'all') execute({ type: 'assign', itemIds: [id], playlistId: list.id }); }}>
      <ListMusic /><span>{list.name}</span><small>{counts.get(list.id) ?? 0}</small>
    </button>)}
    {box.rect && <div className="home-grid-lasso" aria-hidden="true" style={box.rect} />}
    {createPortal(<>{menu && !props.locked ? <Menu x={menu.x} y={menu.y} label={`${menuLabel} 菜单`} {...menuIds.length > 1 ? { title: menuLabel } : {}} onClose={() => setMenu(null)}>
      <MenuItem icon={Plus} onSelect={() => { setEditing({ id: null, name: '' }); setMenu(null); }}>新建播放列表</MenuItem>
      {current && index >= 0 && <>
        {listIds.includes(current.id) && <MenuItem icon={Pencil} onSelect={() => { setEditing({ id: current.id, name: current.name }); setMenu(null); }}>重命名列表</MenuItem>}
        <MenuItem icon={ArrowUp} disabled={index <= 0 || menuMoveBlocked !== null} {...menuMoveBlocked ? { title: menuMoveBlocked } : {}} onSelect={() => { execute({ type: 'move', id: current.id, index: index - 1, includeViews: true }); setMenu(null); }}>上移列表</MenuItem>
        <MenuItem icon={ArrowDown} disabled={index >= rows.length - 1 || menuMoveBlocked !== null} {...menuMoveBlocked ? { title: menuMoveBlocked } : {}} onSelect={() => { execute({ type: 'move', id: current.id, index: index + 1, includeViews: true }); setMenu(null); }}>下移列表</MenuItem>
      </>}
      {menuIds.length > 0 && <MenuItem icon={Copy} onSelect={duplicate}>{menuIds.length > 1 ? `复制 ${menuIds.length} 个列表` : '复制列表'}</MenuItem>}
      {menuIds.length > 0 && menuIds.every(id => listIds.includes(id)) && <MenuItem icon={Trash2} danger onSelect={() => { setRemoving(menuIds); setMenu(null); }}>{menuIds.length > 1 ? `删除 ${menuIds.length} 个列表` : '删除列表'}</MenuItem>}
    </Menu> : null}
    {editing ? <Dialog size="sm" title={editing.id ? '重命名列表' : '新建播放列表'} closeLabel="取消" onClose={() => setEditing(null)}
      actions={<><Button variant="secondary" onClick={() => setEditing(null)}>取消</Button><Button variant="primary" type="submit" form={formId} disabled={props.locked || !editing.name.trim()}>保存列表</Button></>}>
      <form id={formId} onSubmit={(event) => { event.preventDefault(); save(); }}>
        <TextInput autoFocus aria-label="列表名称" placeholder="例如：暖场、正式演出" value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.currentTarget.value })} />
      </form>
    </Dialog> : null}
    {removing ? <Dialog size="sm" title={removing.length === 1 ? `删除“${lists.find(list => list.id === removing[0])?.name ?? ''}”？` : `删除选中的 ${removing.length} 个播放列表？`} closeLabel="取消" onClose={() => setRemoving(null)}
      description="歌曲和素材会保留，仍可在「全部节目」里找到。"
      actions={<><Button variant="secondary" onClick={() => setRemoving(null)}>取消</Button><Button variant="danger" disabled={props.locked} onClick={() => { if (execute({ type: 'remove', ids: removing })) { if (removing.includes(props.selectedId)) openList('all'); setPicked(null); setRemoving(null); } }}>删除列表，保留歌曲</Button></>} /> : null}
    </>, document.body)}
  </aside>;
}

