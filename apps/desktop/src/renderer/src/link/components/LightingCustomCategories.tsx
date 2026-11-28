import { createPortal } from 'react-dom';
import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Folder, FolderPlus, Settings2, Pencil, Trash2, Copy, ClipboardPaste, Scissors, ListChecks } from 'lucide-react';
import type { LightingFolderDrag } from './useLightingFolderDrag';
import { editLightingCategoryCommand, lightingFoldersDestination, moveLightingFoldersCommand, type LightingFolderPlacement, type LightingCategoryMenuItem } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import { Button, Dialog, TextInput, Menu, MenuItem } from '../ui';
import { LightingCategoryManager } from './LightingCategoryManager';
import '../lighting-attributes.css';

import { useLightingFolderSelection } from './useLightingFolderSelection';

const folderDragType = 'application/x-tblink-category';

function folderPlacement(event: DragEvent<HTMLButtonElement>, target: LightingCategoryMenuItem): LightingFolderPlacement {
  if (!target.parentId) return 'inside';
  const row = event.currentTarget.getBoundingClientRect();
  const fraction = (event.clientY - row.top) / row.height;
  if (fraction < 0.13) return 'before';
  if (fraction > 0.87) return 'after';
  return 'inside';
}

export type FolderContext = { item: LightingCategoryMenuItem; x: number; y: number; ids?: string[] };
export function LightingCustomCategories({ items, selected, drag, onSelect, context, onContext, host }: {
  items: LightingCategoryMenuItem[];
  context: FolderContext | null; onContext: (value: FolderContext | null) => void;
  host: HTMLElement | null; selected: string | null;
  drag: LightingFolderDrag;
  onSelect: (id: string | null) => void;
}): JSX.Element {
  const [managing, setManaging] = useState(false);
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [parentId, setParentId] = useState<string>();
  const [peekId, setPeekId] = useState<string | null>(null);
  const current = items.find(item => item.categoryId === (peekId ?? drag.preview ?? selected)) ?? items[0];

  const beginRename = (item: LightingCategoryMenuItem): void => { setEditingId(item.categoryId); setName(item.name); };
  const { nav, box, keyboard, rows, expanded, picked, selectedIds, clipboard, choose, navigate, openContext, act, copyFolders, paste, remove, selectAll } =
    useLightingFolderSelection(items, current, host, onSelect, onContext, setError, beginRename);
  const [moving, setMoving] = useState<{ id: string; ids: string[]; documentId: number } | null>(null);
  const [hover, setHover] = useState<{ targetId: string; placement: LightingFolderPlacement } | null>(null);
  const destination = useMemo(() => moving && hover ? lightingFoldersDestination(items, moving.ids, hover) : null, [items, moving, hover]);
  const openOnHover = hover?.placement === 'inside' && destination && 'parent' in destination ? hover.targetId : null;
  useEffect(() => {
    if (!openOnHover || openOnHover === current?.categoryId) return;
    const timer = window.setTimeout(() => setPeekId(openOnHover), 450);
    return () => window.clearTimeout(timer);
  }, [openOnHover, current?.categoryId]);
  const endMove = (): void => { setMoving(null); setHover(null); setPeekId(null); };
  useEffect(() => {
    if (!moving) return;
    window.addEventListener('blur', endMove);
    window.addEventListener('dragend', endMove);
    window.addEventListener('drop', endMove);
    return () => {
      window.removeEventListener('blur', endMove);
      window.removeEventListener('dragend', endMove);
      window.removeEventListener('drop', endMove);
    };
  }, [moving]);
  const finishDrop = (targetId: string, placement: LightingFolderPlacement): void => {
    if (!moving) return;
    try {
      const drop = { targetId, placement };
      const result = lightingFoldersDestination(items, moving.ids, drop);
      if ('error' in result) throw new Error(result.error);
      if (!result.unchanged) useDocumentStore.getState().executeForDocument(moving.documentId, moveLightingFoldersCommand(moving.ids, drop));
      navigate(result.parent.categoryId);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    endMove();
  };
  const renderItem = (item: LightingCategoryMenuItem, kind: 'sidebar' | 'path' | 'child', retained = false): JSX.Element => {
    const filing = drag.handlers(item.categoryId);
    const placement = hover?.targetId === item.categoryId && destination && 'parent' in destination ? hover.placement : null;
    const getPlacement = (event: DragEvent<HTMLButtonElement>) => kind === 'child' ? folderPlacement(event, item) : 'inside';
    const active = kind === 'sidebar' ? selected !== null || !!drag.preview : box.preview ? box.preview.has(item.categoryId) : picked !== null ? selectedIds.includes(item.categoryId) : current?.categoryId === item.categoryId;
    return <Button key={item.categoryId} data-section="effect" data-cue-folder={item.categoryId} data-folder-kind={kind}
      className={retained ? 'lighting-retained-drag-source' : undefined} icon={Folder} style={kind === 'sidebar' ? undefined : { paddingInlineStart: `calc(var(--space-1) + ${Math.min(4, item.ancestors.length)} * var(--space-1))` }} draggable={kind !== 'sidebar' && !!item.parentId}
      data-drop-target={drag.target === item.categoryId || placement === 'inside'} data-insert={placement !== 'inside' ? placement : undefined}
      aria-pressed={active} aria-current={kind !== 'sidebar' && current?.categoryId === item.categoryId ? 'location' : undefined}
      data-cut={clipboard?.kind === 'cut' && clipboard.ids.includes(item.categoryId)} title={item.path} onClick={event => choose(event, item, kind === 'sidebar')}
      onDragStart={event => {
        if (!item.parentId) return;
        event.dataTransfer.setData(folderDragType, item.categoryId);
        event.dataTransfer.effectAllowed = 'move';
        setError('');
        setMoving({ id: item.categoryId, ids: selectedIds.includes(item.categoryId) ? selectedIds : [item.categoryId], documentId: useDocumentStore.getState().documentId });
      }}
      onDragEnd={endMove}
      onDragOver={event => {
        if (!moving || !event.dataTransfer.types.includes(folderDragType)) { filing.onDragOver(event); return; }
        event.preventDefault(); event.stopPropagation();
        const drop = { targetId: item.categoryId, placement: getPlacement(event) };
        const same = hover?.targetId === drop.targetId && hover.placement === drop.placement;
        const result = same && destination ? destination : lightingFoldersDestination(items, moving.ids, drop);
        event.dataTransfer.dropEffect = 'error' in result ? 'none' : 'move';
        if (!same) setHover(drop);
      }}
      onDragLeave={event => {
        if (!moving) { filing.onDragLeave(event); return; }
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setHover(current => current?.targetId === item.categoryId ? null : current);
      }}
      onDrop={event => {
        if (!moving || !event.dataTransfer.types.includes(folderDragType)) { filing.onDrop(event); return; }
        event.preventDefault(); event.stopPropagation();
        finishDrop(item.categoryId, getPlacement(event));
      }}
      onContextMenu={event => openContext(event, item, item.parentId ? (selectedIds.includes(item.categoryId) ? selectedIds : [item.categoryId]) : [])}>
      <span>{item.name}</span>
    </Button>;
  };
  const root = items[0];
  const movingItem = items.find(item => item.categoryId === moving?.id);
  const retained = movingItem && !rows.includes(movingItem) ? movingItem : null;
  const listed = retained ? [...rows, retained] : rows;
  const materialPane = host?.closest('.lighting-classification');
  const contextIds = context?.ids ?? (context?.item.parentId ? [context.item.categoryId] : []);
  const explorer = current && <nav className="lighting-folder-browser" aria-label="素材库文件夹" ref={nav} tabIndex={-1}
    {...box.handlers} {...keyboard} onContextMenu={event => {
    if (!event.defaultPrevented) openContext(event, current, selectedIds);
  }}>
    <span className="library-folder-label">分类{selectedIds.length > 1 && <small>已选 {selectedIds.length} 项</small>}</span>
    {box.rect && <div className="library-selection-box" aria-hidden="true" style={box.rect}/>}
    {listed.filter(item => item.display === 'common').map(item => renderItem(item, expanded.has(item.categoryId) ? 'path' : 'child', item === retained))}
    {listed.some(item => item.display === 'more') && <details className="lighting-more-categories"><summary>更多分类</summary>
      {listed.filter(item => item.display === 'more').map(item => renderItem(item, 'child', item === retained))}</details>}
    {moving && destination && 'error' in destination && <small role="status">{destination.error}</small>}
  </nav>;
  return <>
    {root && renderItem(root, 'sidebar')}
    {host && explorer && createPortal(explorer, host)}
    {moving && peekId && current && materialPane && createPortal(
      <div className="lighting-directory-drop" onDragOver={event => {
        if (event.dataTransfer.types.includes(folderDragType)) { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }
      }} onDrop={event => { event.preventDefault(); finishDrop(current.categoryId, 'inside'); }}>
        <Folder aria-hidden="true"/><span>松开移入「{current.name}」</span>
      </div>, materialPane)}

    {name !== null && <Dialog size="sm" title={editingId ? '重命名文件夹' : '新建子文件夹'} description={items.find(item => item.categoryId === parentId)?.path}
      onClose={() => setName(null)}><form className="lighting-custom-category-form" aria-label="编辑分类" onSubmit={event => {
      event.preventDefault();
      try {
        const id = editingId ?? crypto.randomUUID();
        useDocumentStore.getState().execute(editLightingCategoryCommand(id, name, parentId));
        setName(null);
        navigate(id);
      } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    }}>
      <TextInput aria-label="自定义分类名称" autoFocus onFocus={event => event.currentTarget.select()} maxLength={64} required value={name} onChange={event => setName(event.target.value)}/>
      <footer><Button type="submit">保存</Button><Button type="button" onClick={() => setName(null)}>取消</Button></footer>
      {error && <small role="alert">{error}</small>}
    </form></Dialog>}
    {context && <Menu x={context.x} y={context.y} label="分类操作" title={contextIds.length > 1 ? `已选 ${contextIds.length} 个文件夹` : context.item.name} onClose={() => onContext(null)}>
      {contextIds.length <= 1 && <MenuItem icon={FolderPlus} onSelect={() => {
        setParentId(context.item.categoryId); setEditingId(null); setName(''); setError(''); onContext(null);
      }}>新建子文件夹</MenuItem>}
      {contextIds.length > 0 && <>
        <MenuItem icon={Copy} onSelect={() => act(() => copyFolders(contextIds))}>复制</MenuItem>
        <MenuItem icon={Scissors} onSelect={() => act(() => copyFolders(contextIds, true))}>剪切</MenuItem>
      </>}
      <MenuItem icon={ClipboardPaste} disabled={!clipboard} onSelect={() => act(() => paste(context.item.categoryId))}>粘贴到此处</MenuItem>
      {contextIds.length === 1 && <MenuItem icon={Pencil} onSelect={() => act(() => {
        const item = items.find(folder => folder.categoryId === contextIds[0]);
        if (item) beginRename(item);
      })}>重命名</MenuItem>}
      {contextIds.length > 0 && <MenuItem icon={Trash2} danger onSelect={() => act(() => remove(contextIds))}>删除文件夹，保留素材</MenuItem>}
      {rows.some(item => item.parentId) && host && <MenuItem icon={ListChecks} onSelect={() => act(selectAll)}>全选可见文件夹</MenuItem>}
      {!context.item.parentId && <MenuItem icon={Settings2} onSelect={() => { setManaging(true); onContext(null); }}>分类管理</MenuItem>}
    </Menu>}
    {error && name === null && <small role="alert">{error}</small>}
    {managing && <LightingCategoryManager items={items.filter(item => item.parentId !== null)} onClose={() => setManaging(false)} onHidden={item => {
      if (selected === item.categoryId || items.find(folder => folder.categoryId === selected)?.ancestors.includes(item.categoryId)) onSelect(item.parentId);
    }}/>}
  </>;
}
