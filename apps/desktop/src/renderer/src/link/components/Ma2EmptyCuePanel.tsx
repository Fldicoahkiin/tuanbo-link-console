import { useEffect, useState, type ReactNode } from 'react';
import { useDocumentStore } from '../stores/document-store';
import { cancelEmptyCueScan, closeEmptyCueReview, emptyCueScanKey, openEmptyCueScan, removeConfirmedEmptyCues, reviewEmptyCues, useEmptyCueScan, type EmptyCue } from '../stores/ma2-empty-cue-store';
import { Trash2 } from 'lucide-react';
import { Button, Menu, MenuItem } from '../ui';
import { CuePoolGrid } from './CuePoolGrid';
import { Ma2CueDeleteDialog } from './Ma2CueDeleteDialog';

const selectionLimit = 200;

export function Ma2EmptyCuePanel({ composer }: { composer?: ReactNode }): JSX.Element {
  const scope = useDocumentStore(emptyCueScanKey);
  return <EmptyCueResults key={scope} scope={scope} composer={composer}/>;
}

function EmptyCueResults({ scope, composer }: { scope: string; composer?: ReactNode }): JSX.Element {
  const show = useDocumentStore(s => s.project?.ma2MaterialLibrary?.library?.directory.show);
  const { busy, rows, selection, message, error } = useEmptyCueScan();
  const [menu, setMenu] = useState<{ x: number; y: number; rows: EmptyCue[] } | null>(null);
  const [deleting, setDeleting] = useState<EmptyCue[] | null>(null);
  useEffect(() => {
    openEmptyCueScan();
    return () => closeEmptyCueReview(scope);
  }, [scope]);
  const setSelection = (ids: Set<string>): void => useEmptyCueScan.setState({ selection: ids });
  const review = (chosen: EmptyCue[]): void => {
    setMenu(null);
    if (!chosen.length) return;
    setDeleting(chosen);
    reviewEmptyCues();
  };
  const selectedRow = selection.size === 1 ? rows.find(row => selection.has(row.key)) : undefined;
  return <section className="ma2-material-body" aria-label="空 Cue 分类" onContextMenu={event => {
    if (!(event.target instanceof Element) || !event.target.closest('.cue-pool-grid')) return;
    event.preventDefault();
    const cell = event.target.closest<HTMLElement>('[data-cue-cell]');
    const row = cell ? rows[Number(cell.dataset.cueCell)] : undefined;
    const chosen = row && !selection.has(row.key) ? [row] : rows.filter(candidate => selection.has(candidate.key));
    if (!chosen.length) return;
    if (row && !selection.has(row.key)) setSelection(new Set([row.key]));
    setMenu({ x: event.clientX, y: event.clientY, rows: chosen });
  }}>
    <div className="ma2-material-results ma2-empty-cue-results">
    <header className="ma2-material-menubar">
      <Button disabled={busy || !show} onClick={() => openEmptyCueScan(true)}>检测空 Cue</Button>
      {busy && <Button onClick={cancelEmptyCueScan}>取消检测</Button>}
      {rows.length > 0 && <Button onClick={() => setSelection(new Set(rows.slice(0, selectionLimit).map(row => row.key)))}>{rows.length > selectionLimit ? '选择前 200 个' : '全选'}</Button>}
    </header>
    <p className="ma2-material-message" role="status">{message || (show ? '检测没有灯具数据或所有属性都为零的 Cue。' : '请先连接并读取控台素材。')}{rows.length > selectionLimit && ' · 每次最多选择 200 个 Cue'}</p>
    {error && <p className="ma2-material-message" role="alert">{error}</p>}
    <CuePoolGrid keys={rows.map(row => row.key)} label="检测到的空 Cue" cellWidth={156} rowHeight={50}
      selection={{ ids: [...selection], limit: selectionLimit, change: ids => setSelection(new Set(ids)) }} render={index => {
      const row = rows[index]!;
      return <button aria-pressed={selection.has(row.key)} disabled={!selection.has(row.key) && selection.size >= selectionLimit}
        onClick={() => { const next = new Set(selection); if (next.has(row.key)) next.delete(row.key); else next.add(row.key); setSelection(next); }}>
        <strong>{row.name}</strong><small>序列 {row.sequence} · Cue {Number(row.cue)}</small></button>;
    }}/>
    </div>
    <div className="ma2-material-inspector">
    {composer}
    {(!composer || selection.size > 0) && <aside className="ma2-cue-attribute-picker" aria-label="空 Cue 属性">
      <strong>{selectedRow?.name ?? '空 Cue 属性'}</strong>
      <small>{selectedRow ? `序列 ${selectedRow.sequence} · Cue ${Number(selectedRow.cue)}` : selection.size ? `已选 ${selection.size} 个空 Cue` : '选择要查看的空 Cue。'}</small>
      <Button disabled={!selection.size} onClick={() => review(rows.filter(row => selection.has(row.key)))}>删除所选{selection.size ? `（${selection.size}）` : ''}</Button>
    </aside>}
    </div>
    {menu && <Menu label="空 Cue 操作" title={`已选 ${menu.rows.length} 个空 Cue`} x={menu.x} y={menu.y} onClose={() => setMenu(null)}>
      <MenuItem icon={Trash2} danger onSelect={() => review(menu.rows)}>删除所选（{menu.rows.length}）</MenuItem>
    </Menu>}
    {deleting && <Ma2CueDeleteDialog refs={deleting} scanPending={busy} onDeleted={deleted => removeConfirmedEmptyCues(scope, deleted)} onClose={() => { setDeleting(null); closeEmptyCueReview(scope); }}/>}
  </section>;
}
