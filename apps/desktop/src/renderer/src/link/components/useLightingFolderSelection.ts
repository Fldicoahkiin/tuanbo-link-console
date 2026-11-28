import { ownKeys } from '../keys/key-owner';
import { chordOf } from '../keys/key-chord';
import { useLayoutEffect, useRef, useState, type MouseEvent, type KeyboardEvent } from 'react';
import { copyLightingFolders, deleteLightingFoldersCommand, pasteLightingFoldersCommand, projectLightingLibrary, moveLightingFoldersCommand, type LightingCategoryMenuItem } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import type { FolderContext } from './LightingCustomCategories';
import { useBoxSelection } from './useBoxSelection';
import { contentRectangle, intersects, scrollBoxOf } from './program-grid-geometry';

type FolderClipboard = { kind: 'copy'; copy: ReturnType<typeof copyLightingFolders> } | { kind: 'cut'; ids: string[] };

export function useLightingFolderSelection(items: LightingCategoryMenuItem[], current: LightingCategoryMenuItem | undefined, host: HTMLElement | null,
  onSelect: (id: string | null) => void, onContext: (context: FolderContext | null) => void, setError: (message: string) => void, rename: (item: LightingCategoryMenuItem) => void) {
  const [picked, setPicked] = useState<string[] | null>(null);
  const [clipboard, setClipboard] = useState<FolderClipboard | null>(null);
  const anchor = useRef<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  const restoreFocus = useRef(false);
  const expanded = new Set(current ? [...current.ancestors, current.categoryId] : []);
  const rows = items.filter(item => item.visible && item.ancestors.every(id => expanded.has(id)));
  const selectedIds = picked?.filter(id => rows.some(row => row.parentId && row.categoryId === id))
    ?? (current?.parentId ? [current.categoryId] : []);
  const rowButtons = (element: HTMLElement) => [...element.querySelectorAll<HTMLButtonElement>('button[data-cue-folder][draggable=true]')]
    .filter(button => button.getClientRects().length && !button.classList.contains('lighting-retained-drag-source'));
  const box = useBoxSelection({ ids: selectedIds, change: ids => { setPicked(ids); anchor.current = ids.at(-1) ?? null; } }, element => {
    const bounds = scrollBoxOf(element);
    const buttons = rowButtons(element).map(button => ({ id: button.dataset.cueFolder!, area: contentRectangle(button.getBoundingClientRect(), bounds) }));
    return rect => buttons.filter(button => intersects(rect, button.area)).map(button => button.id);
  });
  const navigate = (id: string | null): void => {
    restoreFocus.current = !!nav.current?.contains(document.activeElement);
    setPicked(null); anchor.current = id; onSelect(id);
  };
  useLayoutEffect(() => {
    if (!restoreFocus.current || !nav.current) return;
    restoreFocus.current = false;
    nav.current.querySelector<HTMLElement>('[aria-current=location]')?.focus({ preventScroll: true });
  }, [host, current?.categoryId]);
  const choose = (event: MouseEvent, item: LightingCategoryMenuItem, sidebar: boolean): void => {
    if (sidebar || !item.parentId || !(event.ctrlKey || event.metaKey || event.shiftKey)) { navigate(item.categoryId); return; }
    const id = item.categoryId;
    if (event.shiftKey && nav.current) {
      const ids = rowButtons(nav.current).map(button => button.dataset.cueFolder!);
      const first = ids.indexOf(anchor.current ?? current?.categoryId ?? ''), last = ids.indexOf(id);
      const range = ids.slice(first < 0 ? last : Math.min(first, last), Math.max(first, last) + 1);
      setPicked(event.ctrlKey || event.metaKey ? [...new Set([...selectedIds, ...range])] : range);
    } else {
      setPicked(selectedIds.includes(id) ? selectedIds.filter(value => value !== id) : [...selectedIds, id]);
    }
    if (!event.shiftKey || !anchor.current) anchor.current = id;
  };
  const openContext = (event: MouseEvent, item: LightingCategoryMenuItem, ids: string[]): void => {
    event.preventDefault();
    setPicked(!item.parentId && !ids.length ? null : ids);
    onContext({ item, ids, x: event.clientX, y: event.clientY });
  };
  const act = (operation: () => void): void => {
    try { setError(''); operation(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    onContext(null);
  };
  const copyFolders = (ids: string[], cut = false): void => {
    const project = useDocumentStore.getState().project;
    if (!project || !ids.length) return;
    setClipboard(cut ? { kind: 'cut', ids } : { kind: 'copy', copy: copyLightingFolders(projectLightingLibrary(project), ids) });
  };
  const paste = (id: string): void => {
    if (!clipboard) return;
    const command = clipboard.kind === 'copy' ? pasteLightingFoldersCommand(clipboard.copy, id)
      : moveLightingFoldersCommand(clipboard.ids, { targetId: id, placement: 'inside' });
    useDocumentStore.getState().execute(command);
    if (clipboard.kind === 'cut') setClipboard(null);
    navigate(id);
  };
  const remove = (ids: string[]): void => {
    if (!ids.length) return;
    useDocumentStore.getState().execute(deleteLightingFoldersCommand(ids));
    const removedAncestor = current && [...current.ancestors, current.categoryId].find(id => ids.includes(id));
    if (removedAncestor) navigate(items.find(item => item.categoryId === removedAncestor)?.parentId ?? null);
    setPicked([]);
  };
  const selectAll = (): void => { if (nav.current) setPicked(rowButtons(nav.current).map(button => button.dataset.cueFolder!)); };
  const keyboard = {
    ...ownKeys('Ctrl+KeyA', 'Ctrl+KeyC', 'Ctrl+KeyX', 'Ctrl+KeyV', 'Delete', 'F2'),
    onKeyDown(event: KeyboardEvent<HTMLElement>) {
      if (!current) return;
      const actions: Record<string, () => void> = {
        'Ctrl+KeyA': selectAll, 'Ctrl+KeyC': () => copyFolders(selectedIds), 'Ctrl+KeyX': () => copyFolders(selectedIds, true),
        'Ctrl+KeyV': () => paste(selectedIds.length === 1 ? selectedIds[0]! : current.categoryId),
        Delete: () => remove(selectedIds), F2: () => {
          const item = selectedIds.length === 1 ? items.find(row => row.categoryId === selectedIds[0]) : null;
          if (item) rename(item);
        }
      };
      const action = actions[chordOf(event)];
      if (!action) return;
      event.preventDefault(); event.stopPropagation();
      if (!event.repeat) act(action);
    }
  };
  return { nav, box, keyboard, rows, expanded, picked, selectedIds, clipboard, choose, navigate, openContext, act, copyFolders, paste, remove, selectAll };
}
