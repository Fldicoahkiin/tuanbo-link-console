import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { GanttChart, ListFilter, ScanSearch, X } from 'lucide-react';
import type { LinkProject, Ma2Catalog } from '@tb/schema';
import { Ma2ShowTimeline } from './Ma2ShowTimeline';
import { Ma2NativeTimeline } from './Ma2NativeTimeline';
import { Button, IconButton, ModalSurface, Select, TextInput } from '../ui';
import { useShowGate } from '../stores/show-state-store';
import { useMa2MaterialReadStore } from '../stores/ma2-material-read-store';
import { useMa2ReadStore } from '../stores/ma2-read-store';
import { cancelInventory, markTimelines, scanInventory, useMa2Inventory } from '../stores/ma2-inventory-store';
import { filterInventory, inventoryFilters, inventoryRows, type InventoryRow, type TimelineMark } from '../view-models/ma2-timeline-inventory';
import './ma2-timeline-inventory.css';

export function Ma2TimelineInventory({ project, documentId, disabled }: { project: LinkProject; documentId: number; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [overview, showOverview] = useState(false);
  const state = useMa2Inventory();
  const reading = useMa2ReadStore(s => s.busy);
  const materialBusy = useMa2MaterialReadStore(s => s.busy);
  const gate = useShowGate('ma2.sync.read');
  const wait = gate.kind === 'wait' ? gate.message : reading || materialBusy || disabled ? '请等当前操作完成后再扫描' : '';
  const same = state.documentId === documentId;
  const catalog = same ? state.catalog : null;
  const busy = same && state.activeId;
  const shown = catalog ?? (overview ? project.ma2ReadState?.catalog : undefined);
  const title = overview ? '全部时间线总览' : '扫描与整理控台时间线';
  return <>
    <Button size="sm" variant="primary" icon={GanttChart} onClick={() => { showOverview(true); setOpen(true); }}>总时间轴</Button>
    <Button size="sm" variant="secondary" icon={ListFilter} onClick={() => { showOverview(false); setOpen(true); }}>{busy ? '正在扫描' : '扫描与整理'}</Button>
    {open && createPortal(<ModalSurface label={title} className={overview ? 'ui-dialog ma2-inventory ma2-show' : 'ui-dialog ma2-inventory'} onClose={() => setOpen(false)}>
      <div className={overview ? 'ma2-inventory-frame ma2-native-frame' : 'ma2-inventory-frame'}>
        <header className="ui-dialog-header">
          <div><h2>{title}</h2>
            <p>{shown && !catalog ? `${shown.directory.show} · 工程上次读取于 ${new Date(shown.readAt).toLocaleString('zh-CN')} · 扫描全部可补齐空轨、推杆和按键细节` : catalog ? `${catalog.directory.show} · ${state.source} · ${new Date(catalog.readAt).toLocaleString('zh-CN', { hour12: false })} 的扫描结果` :
              '读取当前 Show 的全部时间线，包括选曲辅助线。不会导入 Cue 或改动时间线。'}</p>
          </div>
          <Button variant="secondary" onClick={() => showOverview(!overview)}>{overview ? '整理列表' : '总时间轴'}</Button>
          {busy ? <Button variant="secondary" disabled={state.cancelling} onClick={() => void cancelInventory()}>停止扫描</Button> :
            <Button variant="primary" icon={ScanSearch} disabled={!!wait} onClick={() => void scanInventory()}>{catalog ? '重新扫描' : '扫描全部'}</Button>}
          <IconButton icon={X} label="关闭" onClick={() => setOpen(false)} />
        </header>
        {!busy && wait && <p role="status">{wait}</p>}
        {same && state.error && <p role="alert">{state.error}</p>}
        {same && state.message && <p role="status">{state.message}</p>}
        {overview ? shown && <Ma2ShowTimeline key={shown.readAt} catalog={shown} rate={project.timebase.frameRate} /> : catalog && <InventoryTable project={project} catalog={catalog} />}
        {!overview && <p className="ma2-inventory-note">标记只保存在本机。其他工程、控台宏或手动播放仍可能用到这些时间线。</p>}
      </div>
    </ModalSurface>, document.body)}
  </>;
}

function InventoryTable({ project, catalog }: { project: LinkProject; catalog: Ma2Catalog }) {
  const { marks, storageKey } = useMa2Inventory();
  const [filter, setFilter] = useState('全部');
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState('编号');
  const [selection, select] = useState(new Set<number>());
  const [focus, inspect] = useState<number | null>(null);
  const rows = useMemo(() => inventoryRows(project, catalog, marks), [project, catalog, marks]);
  const visible = filterInventory(rows, filter, query, order);
  const available = visible.filter(row => storageKey && row.fingerprint);
  const picked = available.filter(row => selection.has(row.target));
  const detail = visible.find(row => row.target === focus);
  const clear = () => { select(new Set()); inspect(null); };
  const apply = (mark: TimelineMark | null) => { if (markTimelines(picked, mark)) clear(); };
  const unread = rows.filter(row => row.issue).length;
  return <>
    {(catalog.incomplete || catalog.sourceUnverified) && <p role="alert">{catalog.incomplete || '控台目录没有确认'}。请重新扫描后再整理。</p>}
    <div className="ma2-inventory-tools">
      <TextInput type="search" aria-label="搜索扫描结果" placeholder="编号、名称、节目、起始码、执行器或序列" value={query} onChange={event => { setQuery(event.target.value); clear(); }} />
      <Select width="auto" aria-label="筛选时间线" value={filter} onChange={event => { setFilter(event.target.value); clear(); }}>
        {Object.entries(inventoryFilters).map(([key, predicate]) => <option key={key} value={key}>{key} · {rows.filter(predicate).length}</option>)}
      </Select>
      <Select width="auto" aria-label="时间线排序" value={order} onChange={event => setOrder(event.target.value)}>
        {['编号', '名称', '起始码', '事件从少到多'].map(key => <option key={key} value={key}>按{key}排列</option>)}
      </Select>
      <span>显示 {visible.length} / {rows.length} 条{unread > 0 && ` · ${unread} 条没读清`}</span>
    </div>
    <div className="ma2-inventory-scroll" key={filter + ':' + query}>
      <table aria-label="控台扫描结果">
        <thead><tr>
          <th><input type="checkbox" aria-label="全选可标记的结果" disabled={!available.length} checked={!!picked.length && picked.length === available.length}
            onChange={event => select(new Set(event.target.checked ? available.map(row => row.target) : []))} /></th>
          <th>编号</th><th>名称</th><th>起始码</th><th>时码槽</th><th>轨道</th><th>事件</th><th>本工程</th><th>标记</th>
        </tr></thead>
        <tbody>{visible.map(row => <tr key={row.target} data-current={detail === row} onClick={() => inspect(row.target)}>
          <td><input type="checkbox" aria-label={`选择时间线 ${row.target}`} checked={selection.has(row.target)} disabled={!storageKey || !row.fingerprint}
            onChange={event => { const next = new Set(selection); if (event.target.checked) next.add(row.target); else next.delete(row.target); select(next); }} /></td>
          <td>{row.target}</td>
          <td><button type="button" title={row.name} onClick={() => inspect(row.target)}>{row.name || '未命名'}</button></td>
          <td title={row.duplicate ? '多条时间线起始码相同' : undefined} data-duplicate={row.duplicate}>{row.time}</td>
          <td>{row.slot || '—'}</td><td>{row.facts?.tracks ?? '—'}</td><td>{row.count ?? '—'}</td>
          <td title={row.usage}>{row.usage}</td><td data-issue={!!row.issue}>{row.issue ? '没读清' : row.mark ?? '—'}</td>
        </tr>)}</tbody>
      </table>
      {!visible.length && <p>{rows.length ? '没有符合条件的时间线' : '控台目录里没有时间线'}</p>}
    </div>
    {detail && <div className="ma2-inventory-selected"><InventoryDetail row={detail} />
      {!catalog.incomplete && !catalog.sourceUnverified && <Ma2NativeTimeline key={detail.target} target={detail.target} rate={project.timebase.frameRate} directory={catalog.directory} />}
    </div>}
    <div className="ma2-inventory-tools">
      <span>{picked.length ? `已选 ${picked.length} 条` : '点名称查看动作和位置，勾选后批量标记'}</span>
      {(['常用', '待确认', '暂不用'] as const).map(mark => <Button size="sm" key={mark} variant="secondary" disabled={!picked.length} onClick={() => apply(mark)}>标为{mark}</Button>)}
      <Button size="sm" variant="ghost" disabled={!picked.length} onClick={() => apply(null)}>清除标记</Button>
    </div>
  </>;
}

function InventoryDetail({ row }: { row: InventoryRow }) {
  const facts = row.facts;
  return <div className="ma2-inventory-detail">
    <strong>#{row.target}　{row.name || '未命名'}</strong> · {row.usage}{row.duplicate && ' · 起点重复'}
    {row.issue && <p role="alert">{row.issue}</p>}
    {facts && <div>{row.frameFormat || '帧率未知'} · {row.length && /^\d+$/.test(row.length) ? `时长 ${(Number(row.length) / 30).toFixed(2)} 秒` : '时长未知'}
      {' · 执行器 '}{facts.executors.join('、') || '—'}{' · 直接引用序列 '}{facts.sequences.join('、') || '—'}{' · 动作 '}{facts.actions.join('、') || '—'}</div>}
  </div>;
}
