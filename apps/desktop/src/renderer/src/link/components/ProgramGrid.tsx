import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { ListPlus, Trash2 } from 'lucide-react';
import { useProgramViewport } from './useProgramViewport';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { useDragSession } from './useDragSession';
import { useDragEdgeScroll } from './useDragEdgeScroll';
import { contentPoint, contentRectangle, dropPlacement, intersects, scrollBoxOf, selectionRectangle, type Point, type Rectangle } from './program-grid-geometry';
import { Menu, MenuItem } from '../ui';
import { HOME_OWN_KEYS, ownKeys } from '../keys/key-owner';
import { useKeyCommands, useKeyOverlay } from '../keys/useKeyCommands';

type DropTarget = { index: number; placement: 'before' | 'after' };
type GridDrag =
  | { kind: 'select'; pointerId: number; client: Point; start: Point; base: string[]; rectangle: Rectangle | null }
  | { kind: 'move'; pointerId: number; ids: string[]; target: DropTarget | null };
/** Reordering by dragging a card: `blocked` says why it is off, `onMove` drops the songs at a gap. */
export type ProgramReorder = { blocked: string | null; onMove: (ids: string[], gap: number) => void };

export function ProgramGrid({ itemIds, renderItem, empty, locked, onAddItem, onImportFiles, selectedIds, onSelectionChange, onDeleteSelection, reorder, view = 'cards' }: { itemIds: string[]; renderItem: (index: number) => ReactNode; empty: ReactNode; locked: boolean; onAddItem: () => void; onImportFiles: (files: File[]) => Promise<void>; selectedIds: string[]; onSelectionChange: (ids: string[]) => void; onDeleteSelection: () => void; reorder: ProgramReorder; view?: 'list' | 'cards' }): JSX.Element {
  const cardScale = useDisplayPreferences(state => state.programCardSize / 100);
  const virtual = useProgramViewport(itemIds, view, cardScale);
  // Box selection on empty space and moving cards are drags like the others (DragSession): Escape gives them up
  // (the selection goes back to what it was), letting go anywhere ends them. Positions are content positions of
  // the scrolled list (program-grid-geometry). A card press only becomes a move after 4 px, so a click still plays.
  const session = useDragSession<GridDrag>();
  const lasso = useRef<{ base: string[] } | null>(null);
  const press = useRef<{ pointerId: number; id: string; client: Point } | null>(null);
  const [refused, setRefused] = useState(false);
  const suppressClick = useRef(false);
  const drag = session.drag;
  const rectangle = drag?.kind === 'select' ? drag.rectangle : null;
  useEffect(() => {
    // The drag went away without being let go on the list (Escape, the window lost focus): selection as before.
    if (drag === null && lasso.current) { onSelectionChange(lasso.current.base); lasso.current = null; }
  }, [drag, onSelectionChange]);
  const dropTarget = (clientX: number, clientY: number, moving: readonly string[], previous: DropTarget | null): DropTarget | null => {
    const hit = document.elementFromPoint(clientX, clientY);
    if (!hit || !virtual.viewport.current?.contains(hit)) return null;
    const card = hit.closest<HTMLElement>('article[data-program-id]');
    const index = card?.dataset.programId ? itemIds.indexOf(card.dataset.programId) : -1;
    if (!card || index < 0) {
      const last = virtual.viewport.current.querySelector<HTMLElement>(`[data-program-index="${itemIds.length - 1}"]`)?.getBoundingClientRect();
      if (last && (clientY >= last.bottom || (clientY >= last.top && clientX >= last.right))) return { index: itemIds.length - 1, placement: 'after' };
      return previous;
    }
    return moving.includes(itemIds[index]!) ? null : { index, placement: dropPlacement(clientX, clientY, card.getBoundingClientRect(), view) };
  };
  const moveTo = (pointer: Point): void => {
    const current = session.current();
    if (current?.kind !== 'move') return;
    const target = dropTarget(pointer.x, pointer.y, current.ids, current.target);
    if (target?.index !== current.target?.index || target?.placement !== current.target?.placement) session.update({ ...current, target });
  };
  // Held near the top or bottom edge, the list scrolls and the marker follows the cards moving under the pointer.
  const { follow: followEdge, stop: stopEdge } = useDragEdgeScroll(moveTo);
  const moving = drag?.kind === 'move';
  useEffect(() => { if (!moving) stopEdge(); }, [moving, stopEdge]);
  // Escape in the list clears the selection and stops the show with the window's stop, both as before the key router.
  // On a button or in a field of the list the window leaves Escape alone, and the list clears the selection itself.
  useKeyCommands('home', { 'transport.stop': press => { onSelectionChange([]); press.global(); } },
    press => press.target !== null && press.target.closest('.home-grid') === virtual.viewport.current);
  const [fileDrop, setFileDrop] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  // The right-click menu: Escape closes it (the key router, while it is the top panel), only it and not the show.
  // In the menu the keys are the menu's (ownKeys('*')), and it closes itself.
  useKeyOverlay(position !== null && !locked, { close: () => setPosition(null) });
  useEffect(() => {
    if (!position) return;
    const close = (): void => setPosition(null);
    window.addEventListener('pointerdown', close);
    window.addEventListener('blur', close);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('blur', close); };
  }, [position]);
  return <div ref={virtual.viewport} className="home-grid" data-view={view} data-narrow={virtual.narrow} data-total-programs={itemIds.length} data-file-drop={fileDrop} data-reordering={drag?.kind === 'move'} data-refused={refused} title={refused ? reorder.blocked ?? undefined : undefined} tabIndex={0} aria-label="节目列表" {...ownKeys(...HOME_OWN_KEYS.programGrid)}
    onScroll={event => virtual.scroll(event.currentTarget.scrollTop)}
    onFocusCapture={event => virtual.setFocused(event.target.closest<HTMLElement>('[data-program-id]')?.dataset.programId ?? null)}
    onPointerDown={event => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      suppressClick.current = false;
      const card = event.target.closest<HTMLElement>('article[data-program-id]');
      if (card?.dataset.programId && !event.target.closest('button:not(.home-card-index), input')) { press.current = { pointerId: event.pointerId, id: card.dataset.programId, client: { x: event.clientX, y: event.clientY } }; return; }
      if (locked || event.target.closest('button, input, article, [role="menu"]')) return;
      event.preventDefault(); event.currentTarget.focus();
      lasso.current = { base: selectedIds };
      session.begin(event, { kind: 'select', pointerId: event.pointerId, client: { x: event.clientX, y: event.clientY }, start: contentPoint(event.clientX, event.clientY, scrollBoxOf(event.currentTarget)), base: event.ctrlKey || event.metaKey ? selectedIds : [], rectangle: null });
    }}
    onPointerMove={event => {
      const pressed = press.current;
      if (pressed && (event.buttons & 1) === 0) press.current = null;
      else if (pressed?.pointerId === event.pointerId && Math.hypot(event.clientX - pressed.client.x, event.clientY - pressed.client.y) >= 4) {
        press.current = null;
        // Moved, so it is no click: the song is not played on release, wherever that is.
        suppressClick.current = true;
        if (locked || reorder.blocked) { event.currentTarget.setPointerCapture(event.pointerId); setRefused(true); return; }
        const picked = new Set(selectedIds);
        const ids = picked.size > 1 && picked.has(pressed.id) ? itemIds.filter(id => picked.has(id)) : [pressed.id];
        session.begin(event, { kind: 'move', pointerId: event.pointerId, ids, target: dropTarget(event.clientX, event.clientY, ids, null) });
        followEdge(event.currentTarget, { x: event.clientX, y: event.clientY });
        return;
      }
      const current = session.current();
      if (!current || locked || current.pointerId !== event.pointerId) return;
      if (current.kind === 'move') {
        moveTo({ x: event.clientX, y: event.clientY });
        followEdge(event.currentTarget, { x: event.clientX, y: event.clientY });
        return;
      }
      if (!current.rectangle && Math.hypot(event.clientX - current.client.x, event.clientY - current.client.y) < 4) return;
      const box = scrollBoxOf(event.currentTarget);
      const selection = selectionRectangle(current.start, contentPoint(event.clientX, event.clientY, box));
      session.update({ ...current, rectangle: selection });
      const ids = new Set(current.base);
      for (const card of event.currentTarget.querySelectorAll<HTMLElement>('[data-program-id]')) {
        if (card.dataset.programId && intersects(selection, contentRectangle(card.getBoundingClientRect(), box))) ids.add(card.dataset.programId);
      }
      onSelectionChange([...ids]);
    }}
    onPointerUp={event => {
      if (press.current?.pointerId === event.pointerId) press.current = null;
      if (refused) { setRefused(false); if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId); }
      const current = session.current();
      if (current?.pointerId !== event.pointerId) return;
      if (current.kind === 'select') suppressClick.current = current.rectangle !== null;
      lasso.current = null; stopEdge(); session.end();
      if (current.kind === 'move' && !locked && !reorder.blocked) {
        const target = dropTarget(event.clientX, event.clientY, current.ids, current.target);
        if (target) reorder.onMove(current.ids, target.index + (target.placement === 'after' ? 1 : 0));
      }
    }}
    onPointerCancel={event => {
      press.current = null; setRefused(false);
      if (session.current()?.pointerId === event.pointerId) { stopEdge(); session.end(); }
    }}
    onClickCapture={event => {
      if (event.target instanceof Element && event.target.closest('[role="menu"]')) return;
      if (suppressClick.current) { suppressClick.current = false; event.preventDefault(); event.stopPropagation(); return; }
      const card = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-program-id]') : null;
      if (card?.dataset.programId && (event.ctrlKey || event.metaKey)) {
        event.preventDefault(); event.stopPropagation();
        const id = card.dataset.programId;
        if (!locked) onSelectionChange(selectedIds.includes(id) ? selectedIds.filter(value => value !== id) : [...selectedIds, id]);
      } else onSelectionChange([]);
    }}
    onKeyDown={event => {
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]')) return;
      virtual.keyDown(event);
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') { event.preventDefault(); if (!locked) onSelectionChange(itemIds); }
      if (event.key === 'Escape') onSelectionChange([]);
      if (event.key === 'Delete' && selectedIds.length && !locked) { event.preventDefault(); onDeleteSelection(); }
    }}
    onDragOver={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault(); event.stopPropagation();
      event.dataTransfer.dropEffect = locked ? 'none' : 'copy';
      setFileDrop(!locked);
    }}
    onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFileDrop(false); }}
    onDrop={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault(); event.stopPropagation(); setFileDrop(false);
      if (!locked) void onImportFiles(Array.from(event.dataTransfer.files));
    }} onContextMenuCapture={event => {
    const card = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-program-id]') : null;
    if (locked || !card?.dataset.programId) return;
    if (selectedIds.includes(card.dataset.programId)) {
      event.preventDefault(); event.stopPropagation();
      setPosition({ x: event.clientX, y: event.clientY });
    } else onSelectionChange([]);
  }} onContextMenu={(event) => {
    if (locked || (event.target instanceof Element && event.target.closest('.home-card'))) return;
    event.preventDefault();
    setPosition({ x: event.clientX, y: event.clientY });
  }}>
    {itemIds.length ? <div className="home-grid-body" style={{ height: virtual.totalHeight, '--program-card-scale': cardScale } as CSSProperties}>
      {virtual.indices.map(index => <div className="home-grid-row" data-program-index={index} data-moving={drag?.kind === 'move' && drag.ids.includes(itemIds[index]!)} key={itemIds[index]} style={virtual.style(index)}>{renderItem(index)}</div>)}
      {drag?.kind === 'move' && drag.target ? <div className="home-grid-insert" aria-hidden="true" style={virtual.insertion(drag.target.index, drag.target.placement)} /> : null}
    </div> : empty}
    {rectangle ? <div className="home-grid-lasso" style={rectangle} /> : null}
    {position && !locked ? <Menu x={position.x} y={position.y} label="节目列表菜单" onClose={() => setPosition(null)}>
      {selectedIds.length ? <MenuItem icon={Trash2} danger onSelect={() => { setPosition(null); onDeleteSelection(); }}>删除所选 {selectedIds.length} 个节目</MenuItem> : null}
      <MenuItem icon={ListPlus} onSelect={() => { setPosition(null); onAddItem(); }}>新建空白节目</MenuItem>
    </Menu> : null}
  </div>;
}
