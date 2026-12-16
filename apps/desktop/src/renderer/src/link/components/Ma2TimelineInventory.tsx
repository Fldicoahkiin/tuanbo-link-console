import { useMemo, useState, type ReactNode } from 'react';
import { GanttChart, List, ListFilter, ScanSearch } from 'lucide-react';
import type { LinkProject, Ma2Catalog } from '@tb/schema';
import { formatMtcStart, ma2TimelineUsers, toUserErrorMessage } from '@tb/core/link';
import { reportCoordinatorError } from '../runtime/runtime-action-log';
import { previewTimelineMoves, applyTimelineMoves, deleteTimelineFromOverview, type TimelinePlan, type TimelineOverview } from '../runtime/ma2-timeline-actions';
import { Ma2TimelineProperties } from './Ma2TimelineProperties';
import { Ma2ShowTimeline } from './Ma2ShowTimeline';
import { Ma2NativeTimeline } from './Ma2NativeTimeline';
import { Button, Dialog, Select, TextInput } from '../ui';
import { useShowGate } from '../stores/show-state-store';
import { useMa2MaterialReadStore } from '../stores/ma2-material-read-store';
import { useMa2ReadStore } from '../stores/ma2-read-store';
import { cancelInventory, markTimelines, scanInventory, useMa2Inventory } from '../stores/ma2-inventory-store';
import { filterInventory, inventoryFilters, inventoryRows, type InventoryRow, type TimelineMark } from '../view-models/ma2-timeline-inventory';
import './ma2-timeline-inventory.css';

export type TimelineView = 'list' | 'show' | 'organize';

export function TimelineViews({ view, onChange }: { view: TimelineView; onChange: (view: TimelineView) => void }) {
  return <div role="group" aria-label="时间线视图" className="ma2-timeline-views">
    {([['list', '时间线列表', List], ['show', '总时间轴', GanttChart], ['organize', '扫描与整理', ListFilter]] as const).map(([key, label, icon]) =>
      <Button key={key} size="sm" icon={icon} variant={view === key ? 'primary' : 'ghost'} aria-pressed={view === key} onClick={() => onChange(key)}>{label}</Button>)}
  </div>;
}

export function Ma2TimelineInventory({ project, documentId, disabled, overview, children }: {
  project: LinkProject; documentId: number; disabled: boolean; overview: boolean; children: ReactNode;
}) {
  const state = useMa2Inventory();
  const [editing, setEditing] = useState<TimelineOverview | null>(null);
  const [saved, setSaved] = useState<{ text: string; warning?: string | undefined } | null>(null);
  const [plan, setPlan] = useState<TimelinePlan | null>(null);
  const [deleting, setDeleting] = useState<{ scope: TimelineOverview; project: LinkProject } | null>(null);
  const [withP1, setWithP1] = useState(false);
  const [progress, setProgress] = useState('');
  const reading = useMa2ReadStore(s => s.busy);
  const materialBusy = useMa2MaterialReadStore(s => s.busy);
  const gate = useShowGate('ma2.sync.read');
  const wait = progress || (gate.kind === 'wait' ? gate.message : reading || materialBusy || disabled ? '请等当前操作完成后再扫描' : '');
  const same = state.documentId === documentId;
  const catalog = same ? state.catalog : null;
  const busy = same && state.activeId;
  const shown = catalog ?? project.ma2ReadState?.catalog;
  const source = shown && [shown.directory.show, catalog ? state.source : '工程上次读取', new Date(shown.readAt).toLocaleString('zh-CN')].join(' · ');
  const hint = overview ? '扫描全部可补齐空轨、推杆和按键细节' : '扫描全部后可批量标记，标记只保存在本机';
  const first = shown?.entries.find(row => !row.error && row.offset !== null);
  const scope = (target: number): TimelineOverview => ({ target, catalog: shown!, source: (catalog ? state.endpoint : project.ma2ReadState?.source) ?? '' });
  const locked = !!(wait || busy || shown?.incomplete || shown?.sourceUnverified);
  const perform = async (action: 'preview' | 'organize' | 'delete') => {
    if (locked || !first) return;
    setProgress(action === 'preview' ? '正在检查重叠时段…' : '正在备份并核对控台…');
    setSaved(null);
    try {
      if (action === 'preview') {
        const result = await previewTimelineMoves(scope(first.target));
        if (result.moves.length) { setWithP1(false); setPlan(result); }
        else setSaved({ text: '同一时码槽没有需要整理的重叠时段。' });
      } else if (action === 'organize' && plan) setSaved(await applyTimelineMoves(plan, setProgress, withP1));
      else if (action === 'delete' && deleting) setSaved(await deleteTimelineFromOverview(deleting.scope, deleting.project));
    } catch (error) {
      const warning = toUserErrorMessage(error);
      setSaved({ text: '时间线操作未完成。', warning });
      reportCoordinatorError(warning, detail => setSaved({ text: warning, warning: detail }));
    } finally {
      setProgress('');
      if (action !== 'preview') { setDeleting(null); setPlan(null); void scanInventory(); }
    }
  };
  const removed = deleting?.scope.catalog.entries.find(row => row.target === deleting.scope.target);
  return <section className="ma2-inventory-frame" aria-label={overview ? '全部时间线总览' : '扫描与整理控台时间线'}>
    <header>
      {children}
      <p title={source}>{source}</p>
      {overview && <Button size="sm" variant="secondary" disabled={locked || !first} onClick={() => void perform('preview')}>一键整理重叠</Button>}
      {busy ? <Button size="sm" variant="secondary" disabled={state.cancelling} onClick={() => void cancelInventory()}>停止扫描</Button> :
        <Button size="sm" variant="primary" icon={ScanSearch} disabled={!!wait} onClick={() => void scanInventory()}>{catalog ? '重新扫描' : '扫描全部'}</Button>}
    </header>
    {same && state.error && <p role="alert">{state.error}</p>}
    {same && state.message ? <p role="status">{state.message}</p> : wait ? <p role="status">{wait}</p> :
      !catalog && <p>{shown ? hint : '点“扫描全部”读取当前 Show 的时间线，不改动控台或节目。'}</p>}
    {saved && <p role={saved.warning ? 'alert' : 'status'}>{saved.text} {saved.warning}</p>}
    {plan && <Dialog title="整理重叠的时间线" onClose={() => { if (!progress) setPlan(null); }}
      description="同一时码槽中保留靠前的时间线，后面的移到空位。同步 MA2 和已关联的节目，保留 Cue 相对位置。">
      <ol>{plan.moves.map(move => <li key={move.target}>#{move.target}　{move.song || move.name || '未命名'}　{formatMtcStart(move.before, project.timebase.frameRate)} → {formatMtcStart(move.startMs, project.timebase.frameRate)}</li>)}</ol>
      {plan.project.p1Sync && plan.moves.some(move => move.song) && <label>
        <input type="checkbox" disabled={!!progress} checked={withP1} onChange={event => setWithP1(event.target.checked)} />
        整理完成后生成 P1 同步工程（选择原 .hia，预览后写入联动台副本）
      </label>}
      <p>{!withP1 && '如用 P1 播放，请同步调整 P1 的起始码。'}中断时已完成的修改会保留。</p>
      {progress && <p role="status">{progress}</p>}
      <Button variant="secondary" disabled={!!progress} onClick={() => setPlan(null)}>取消</Button>
      <Button variant="primary" disabled={locked} loading={!!progress} onClick={() => void perform('organize')}>确认整理 {plan.moves.length} 条</Button>
    </Dialog>}
    {deleting && removed && <Dialog title={`删除 Timecode ${removed.target}？`} onClose={() => { if (!progress) setDeleting(null); }}
      description={`${deleting.scope.catalog.directory.show} · ${removed.name || '未命名'} · ${removed.eventCount ?? '未知'} 个事件`}>
      <p>先备份再从 MA2 删除整条时间线。保留歌曲、序列和执行器。撤销只能恢复本地数据。请确认其他节目和宏没有使用它。</p>
      <p>将取消关联的节目　{ma2TimelineUsers(deleting.project, removed.target).map(item => item.title).join('、') || '无'}</p>
      {progress && <p role="status">{progress}</p>}
      <Button variant="secondary" disabled={!!progress} onClick={() => setDeleting(null)}>取消</Button>
      <Button variant="danger" disabled={locked} loading={!!progress} onClick={() => void perform('delete')}>备份并删除</Button>
    </Dialog>}
    {editing && shown === editing.catalog && <Ma2TimelineProperties overview={editing} project={project} targets={[editing.target]}
      onClose={() => setEditing(null)} onSaved={(text, warning) => {
        setEditing(null); setSaved({ text, warning });
        void scanInventory();
      }} />}
    {shown && (overview ? <Ma2ShowTimeline key={shown.readAt} catalog={shown} rate={project.timebase.frameRate}
      onDelete={locked || !catalog ? undefined : target => setDeleting({ scope: scope(target), project })}
      onMove={locked ? undefined : target => { setSaved(null); setEditing(scope(target)); }} /> :
      <InventoryTable key={shown.readAt} project={project} catalog={shown} scanned={!!catalog} />)}
  </section>;
}

function InventoryTable({ project, catalog, scanned }: { project: LinkProject; catalog: Ma2Catalog; scanned: boolean }) {
  const state = useMa2Inventory();
  const storageKey = scanned && state.storageKey;
  const [filter, setFilter] = useState('全部');
  const [query, setQuery] = useState('');
  const [order, setOrder] = useState('编号');
  const [selection, select] = useState(new Set<number>());
  const [focus, inspect] = useState<number | null>(null);
  const rows = useMemo(() => inventoryRows(project, catalog, state.marks, scanned ? 'scan' : 'project'), [project, catalog, scanned, state.marks]);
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
      {!catalog.incomplete && !catalog.sourceUnverified && <Ma2NativeTimeline key={detail.target} target={detail.target} directory={catalog.directory} />}
    </div>}
    {scanned && <div className="ma2-inventory-tools">
      <span>{picked.length ? `已选 ${picked.length} 条` : '勾选后批量标记 · 仅本机可见'}</span>
      {(['常用', '待确认', '暂不用'] as const).map(mark => <Button size="sm" key={mark} variant="secondary" disabled={!picked.length} onClick={() => apply(mark)}>标为{mark}</Button>)}
      <Button size="sm" variant="ghost" disabled={!picked.length} onClick={() => apply(null)}>清除标记</Button>
    </div>}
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
