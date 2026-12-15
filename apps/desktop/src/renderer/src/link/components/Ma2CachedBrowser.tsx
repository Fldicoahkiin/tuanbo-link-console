import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDownWideNarrow, Check, Pencil, Plus, RefreshCw } from 'lucide-react';
import { formatMtcOffset, readSongMtcStart, ma2MtcConflictTargets, songLightingStatus } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import { useSelectedProgram } from '../useSelectedProgram';
import { useMa2SyncStore } from '../stores/ma2-sync-store';
import { useMa2SongStatus } from '../runtime/use-ma2-song-status';
import { selectMa2Timeline, unlinkMa2Timeline } from '../runtime/ma2-timeline-actions';
import { ma2TimelineRows, timelineSequenceReferences, type Ma2TimelineRow } from '../view-models/ma2-timeline-list';
import { ownKeys } from '../keys/key-owner';
import { Button, Dialog, Menu, MenuItem } from '../ui';
import { Ma2NativeTimeline, NativeTimelineHost } from './Ma2NativeTimeline';
import { Ma2TimelineInventory, TimelineViews, type TimelineView } from './Ma2TimelineInventory';
import { Ma2TimelineProperties } from './Ma2TimelineProperties';
import { Ma2SequenceTimeline } from './Ma2SequenceTimeline';
import { scanMa2, useMa2ReadStore } from '../stores/ma2-read-store';
import { ma2MaterialConnection } from '../stores/ma2-material-read-store';
import { usePlayheadValue, type EditorPlayhead } from './editor-playhead';
import { currentMa2LayoutScope } from '../stores/ma2-layout-store';
import { scanMa2ExecutorLocations, useMa2ExecutorPageStore } from '../stores/ma2-executor-page-store';
import { ma2ConsoleSequenceName, type LibrarySequence } from '../view-models/ma2-sequence-library';
import type { LinkProject, MtcFrameRate } from '@tb/schema';
import '../ma2-cached-browser.css';

function CursorMtc({ playhead, start, rate }: { playhead: EditorPlayhead; start: number; rate: MtcFrameRate }) {
  const time = usePlayheadValue(playhead, position => formatMtcOffset(start + position, rate));
  return <strong>{time}</strong>;
}

function TimelineColumnLabels() {
  return <div className="ma2-timeline-columns"><span>编号</span><span>名称</span><span>MTC 起始码</span><span>Cue</span></div>;
}

function nextTimelineIndex(key: string, index: number, length: number, columns: number): number | undefined {
  switch (key) {
    case 'Home': return 0;
    case 'End': return length - 1;
    case 'ArrowUp': return index >= columns ? index - columns : index;
    case 'ArrowDown': return Math.min(index + columns, length - 1);
    case 'ArrowLeft': return index % columns > 0 ? index - 1 : index;
    case 'ArrowRight': return index % columns < columns - 1 ? Math.min(index + 1, length - 1) : index;
  }
}

type SequenceNavigation = {
  sequenceLibrary?: ReadonlyMap<number, LibrarySequence> | undefined;
  onOpenMulti?: ((sequence: number, cue?: string) => void) | undefined;
};

function TimelineSequenceLinks({ project, row, sequenceLibrary, onOpenMulti }: SequenceNavigation & { project: LinkProject; row: Ma2TimelineRow }) {
  const locations = useMa2ExecutorPageStore(state => state.scope === currentMa2LayoutScope() ? state.locations : undefined);
  const scanning = useMa2ExecutorPageStore(state => state.scanning);
  const [locationError, setLocationError] = useState('');
  const read = project.ma2ReadState;
  const pool = project.ma2MaterialLibrary;
  const differentShow = Boolean(read && pool?.library && (read.source !== pool.source
    || read.catalog.directory.show !== pool.library.directory.show || read.catalog.directory.generation !== pool.library.directory.generation));
  const references = useMemo(() => {
    const routes = new Map<string, number>();
    for (const page of Object.values(differentShow ? {} : locations ?? {})) {
      for (const item of page.items) if (item.sequence) routes.set(`${page.page}.${item.slot}`, item.sequence);
    }
    return timelineSequenceReferences(project, row, routes);
  }, [project, row, locations, differentShow]);
  const entries = references.sequences.filter(ref => {
    const sequence = sequenceLibrary?.get(ref.sequence);
    return differentShow || !sequence?.complete || sequence.cues.length > 1;
  });
  return <section className="ma2-timeline-sequences" aria-label="多步 Cue 位置">
    <h4>多步 Cue 位置</h4>
    {entries.map(ref => {
      const sequence = differentShow ? undefined : sequenceLibrary?.get(ref.sequence);
      const cues = [...ref.cues].sort((a, b) => a - b);
      return <div key={ref.sequence}>
        <strong>{sequence ? ma2ConsoleSequenceName(sequence) : `序列 ${ref.sequence}`}</strong>
        <small>序列池 #{ref.sequence}{ref.executors.size > 0 && ` · 执行器 ${[...ref.executors].join('、')}`}</small>
        {cues.length > 6 ? <details><summary>引用了 {cues.length} 个 Cue</summary><small>{cues.join('、')}</small></details>
          : cues.length > 0 && <small>引用 Cue {cues.join('、')}</small>}
        {sequence && sequence.cues.length > 1 && onOpenMulti
          ? <Button size="sm" variant="secondary" aria-label={`在多步中查看序列 ${ref.sequence}`} onClick={() => onOpenMulti(ref.sequence, sequence.cues.find(step => ref.cues.has(Number(step.number)))?.number)}>在多步中查看</Button>
          : <small>{differentShow ? '时间线与素材来自不同的控台读取，请刷新目录' : '尚未读到多步素材'}</small>}
      </div>;
    })}
    {references.unresolved.length > 0 && <>
      <small>执行器 {references.unresolved.join('、')} 的序列尚未读到</small>
      <Button size="sm" variant="secondary" disabled={scanning || differentShow} onClick={() => {
        setLocationError('');
        void scanMa2ExecutorLocations().catch((error: unknown) => setLocationError(error instanceof Error ? error.message : String(error)));
      }}>{scanning ? '正在查找执行器…' : '从控台查找执行器'}</Button>
      {locationError && <p role="alert">{locationError}</p>}
    </>}
    {!entries.length && !references.unresolved.length && <small>{references.sequences.length ? '没有引用多步序列' : row.loaded ? '没有读到多步序列引用' : '时间线尚未读取'}</small>}
  </section>;
}

type TimelineBrowserProps = SequenceNavigation & { playhead?: EditorPlayhead | undefined; disabled: boolean; onClose: () => void; notify: (message: string, tone?: 'info' | 'error') => void; query?: string; embedded?: boolean; onClearSearch?: () => void };
export function Ma2CachedBrowser(props: TimelineBrowserProps): JSX.Element {
  const [itemId] = useSelectedProgram(props.notify);
  const { onClearSearch } = props;
  useEffect(() => { onClearSearch?.(); }, [itemId, onClearSearch]);
  return <Ma2TimelineWorkspace key={itemId} {...props} itemId={itemId} />;
}

function Ma2TimelineWorkspace({ sequenceLibrary, onOpenMulti, playhead, itemId, disabled, onClose, notify, query = '', embedded = false, onClearSearch }: TimelineBrowserProps & { itemId: string | null }): JSX.Element {
  const project = useDocumentStore(state => state.project);
  const rows = useMemo(() => project ? ma2TimelineRows(project) : [], [project]);
  const sync = useMa2SyncStore(state => itemId ? state.songs[itemId] : undefined);
  const session = useMa2SyncStore(state => state.session);
  const documentId = useDocumentStore(state => state.documentId);
  const read = useMa2ReadStore();
  const [view, setView] = useState<TimelineView>('list');
  const [unlinking, setUnlinking] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<{ target: number; owner: string | null } | null>(null);
  const [editing, setEditing] = useState<number[] | null>(null);
  const [menu, setMenu] = useState<{ row: Ma2TimelineRow; x: number; y: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const item = project?.rundown.find(value => value.id === itemId);
  const status = project && item ? songLightingStatus(project, item.id) : null;
  const target = item?.lighting?.consoleSong?.timecode?.number ?? item?.lighting?.timelineDestination?.timecode ?? item?.lighting?.ma2Bindings?.[0]?.timecode ?? (status?.state === 'matched' ? status.timecode : undefined);
  const isAttached = (number: number | undefined) => number !== undefined && (
    item?.lighting?.consoleSong?.timecode?.number === number || item?.lighting?.timelineDestination?.timecode === number
    || Boolean(item?.lighting?.ma2Bindings?.some(binding => binding.timecode === number))
  );
  const attached = isAttached(target);
  const confirmed = useMa2SongStatus(itemId, documentId, attached, status?.state === 'matched' && Boolean(status.pending || status.problems.length));
  const currentOption = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!selected && !query) currentOption.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [target, selected, query]);
  if (!project) return <p>请先打开工程。</p>;
  const reading = item ? readSongMtcStart(item) : null;
  const code = (value: Ma2TimelineRow): string => value.startMs === null ? '起始码未读取' : formatMtcOffset(value.startMs, project.timebase.frameRate);
  const search = query.trim().toLowerCase();
  const visible = search ? rows.filter(value => `${value.target} ${value.name} ${code(value)}`.toLowerCase().includes(search)) : rows;
  const linked = rows.find(value => value.target === target);
  const row = selected
    ? rows.find(value => value.target === selected.target && value.owner === selected.owner)
      ?? (selected.owner ? rows.find(value => value.owner === selected.owner) : undefined)
      ?? rows.find(value => value.target === selected.target) ?? null
    : linked ?? null;
  const conflict = ma2MtcConflictTargets(sync?.message || session.message) ?? ma2MtcConflictTargets(sync?.playbackClockNote ?? '');
  const current = isAttached(row?.target);
  const usedElsewhere = Boolean(row?.owner && row.owner !== itemId);
  const syncText = row?.error || !row?.loaded ? '尚未完成读取' : row.pending ? '等待控台创建' : confirmed.label;
  const run = async (action: () => string | Promise<string>): Promise<void> => { setBusy(true); setError(''); setMessage(''); try { const text = await action(); setMessage(text); notify(text); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } finally { setBusy(false); } };
  const use = (value: Ma2TimelineRow, edit = false): void => {
    setMenu(null); setSelected({ target: value.target, owner: value.owner });
    if (edit && value.target === target && attached) { onClose(); return; }
    void run(async () => { if (!itemId) throw new Error('请先选择节目'); const text = await selectMa2Timeline(itemId, value.target); showCurrent(); if (edit) onClose(); return text; });
  };
  const showCurrent = (): void => { setSelected(null); onClearSearch?.(); };
  const selectRow = (value: Ma2TimelineRow): void => { setSelected({ target: value.target, owner: value.owner }); setError(''); setMessage(''); };
  const refresh = (): void => { void run(async () => { await scanMa2(await ma2MaterialConnection()); return '控台时间线已刷新'; }); };
  const views = <TimelineViews view={view} onChange={setView} />;
  return <section className="ma2-timeline-pool" aria-label="控台时间线与歌曲">
    <NativeTimelineHost key={documentId} rate={project.timebase.frameRate} backTo={view === 'list' ? '时间线列表' : view === 'show' ? '总时间轴' : '扫描与整理'}>
    {view !== 'list' ? <Ma2TimelineInventory project={project} documentId={documentId} disabled={disabled || busy} overview={view === 'show'}>{views}</Ma2TimelineInventory> : <>
    <div className="ma2-timeline-pool-actions">
      <dl className="ma2-timeline-summary">
        <div className="ma2-summary-program"><dt>当前节目</dt><dd>{item?.title ?? '未选择'}</dd></div>
        <div className="ma2-summary-start"><dt>节目 MTC 起始码</dt><dd title={reading?.state === 'invalid' ? reading.reason : undefined}>{reading?.state === 'set' ? formatMtcOffset(reading.startMs, project.timebase.frameRate) : reading?.state === 'invalid' ? '无法读取' : '未设置'}</dd></div>
        {playhead && <div className="ma2-summary-clock"><dt>当前 MTC · 播放头</dt><dd>{reading?.state === 'set' ? <CursorMtc playhead={playhead} start={reading.startMs} rate={project.timebase.frameRate} /> : '—'}</dd></div>}
        <div className="ma2-summary-linked"><dt>当前关联</dt><dd>{linked && attached ? `#${linked.target} · ${linked.name || '未命名'}` : '当前节目尚未关联时间线'}</dd></div>
      </dl>
      {(selected || search) && <Button size="sm" onClick={showCurrent}>返回当前节目</Button>}
      <Button size="sm" icon={Plus} disabled={disabled || busy || !item?.referenceAudio} onClick={() => setCreating(true)}>新建时间线</Button>
      {!embedded && <Button size="sm" icon={RefreshCw} disabled={busy || read.busy} onClick={refresh}>刷新控台时间线</Button>}
    </div>
    <div className="ma2-timeline-pool-body">
      <div className="ma2-timeline-main">
          <div className="ma2-timeline-list-heading"><h2>控台时间线</h2><span>{visible.length} 条</span>{views}<small><ArrowDownWideNarrow aria-hidden="true" size={16} strokeWidth={1.5} />MTC 升序</small></div>
          <div className="ma2-timeline-list-scroll">
            <div className="ma2-timeline-headers" aria-hidden="true"><TimelineColumnLabels /><TimelineColumnLabels /></div>
            <div className="ma2-timeline-list" role="listbox" {...ownKeys('ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End')} aria-label="控台所有时间线">
              {visible.map((value, index) => <button role="option" className="ma2-timeline-row" key={value.target} ref={value.target === target ? currentOption : undefined} aria-label={`Timecode ${value.target} · ${value.name}`} aria-current={isAttached(value.target) ? 'true' : undefined} aria-selected={row?.target === value.target} tabIndex={row?.target === value.target || index === 0 && !visible.some(entry => entry.target === row?.target) ? 0 : -1} title={`${value.name} · ${code(value)}`} onClick={() => selectRow(value)} onKeyDown={event => {
                const list = event.currentTarget.parentElement;
                if (!list) return;
                const columns = getComputedStyle(list).gridTemplateColumns.split(' ').length;
                const next = nextTimelineIndex(event.key, index, visible.length, columns);
                if (next === undefined) return;
                event.preventDefault(); selectRow(visible[next]!); (list.children[next] as HTMLButtonElement).focus();
              }} onContextMenu={event => { event.preventDefault(); selectRow(value); setMenu({ row: value, x: event.clientX, y: event.clientY }); }}>
                <span className="ma2-row-number">{value.target}</span>
                <span className="ma2-row-name"><strong>{value.name || `Timecode ${value.target}`}</strong><small>{isAttached(value.target) ? '当前关联' : value.pending ? '待创建' : value.error ? '读取失败' : value.target === target ? '同起始码' : value.owner ? '已关联' : ''}</small></span>
                <span className="ma2-row-time">{value.startMs === null ? '—' : code(value)}</span><span>{value.loaded ? value.count : '—'}</span>
              </button>)}
            </div>
            {!visible.length ? <p className="ma2-timeline-empty-result">{rows.length ? '没有符合搜索条件的时间线' : '还没有控台时间线，可刷新或新建。'}</p> : null}
          </div>

      </div>
      <aside className="ma2-timeline-details" aria-label="所选时间线"><div className="ma2-timeline-details-heading"><span>{current ? '当前时间线' : '时间线详情'}</span>{row && current && <Button size="sm" variant="ghost" disabled={disabled || busy || read.busy} onClick={() => setUnlinking(row.target)}>取消关联</Button>}</div>
      {row ? <>
        <h3>{row.name || `Timecode ${row.target}`}</h3>
        <dl className="ma2-detail-values">
          <div><dt>编号</dt><dd>Timecode {row.target}</dd></div>
          <div><dt>MTC 起始码</dt><dd>{code(row)}</dd></div>
          <div><dt>Cue 数量</dt><dd>{row.loaded ? row.count : '尚未读取 Cue'}</dd></div>
        </dl>
        <div className="ma2-timeline-status" role="status" aria-label="时间线状态"><span data-tone={current && status?.state === 'matched' ? 'success' : 'neutral'}>{current ? row.pending ? '已关联 · 等待创建' : status?.state === 'matched' ? '已匹配当前节目' : '起始码未匹配' : usedElsewhere ? '已关联其他节目' : '未关联当前节目'}</span>{current ? <span data-tone={syncText === '已同步' ? 'success' : confirmed.tone === 'error' ? 'error' : 'waiting'}>{syncText}</span> : null}</div>
        {project.ma2ReadState?.catalog.directory.entries.some(entry => entry.target === row.target) &&
          <Ma2NativeTimeline key={row.target} target={row.target} directory={project.ma2ReadState.catalog.directory} />}
        <TimelineSequenceLinks key={row.target} project={project} row={row} sequenceLibrary={sequenceLibrary} onOpenMulti={onOpenMulti} />
        {row.count === 0 && row.loaded && <p>可以进入编辑添加第一个 Cue。</p>}
        {row.error ? <p role="alert">{row.error}</p> : null}
        {current ? <p role="status">{sync?.message || session.message}</p> : !usedElsewhere && <p>关联时会对齐节目起始码，存档原编排并载入 Cue。</p>}
        <div className="ma2-timeline-detail-actions">{current && conflict ? <Button disabled={disabled || busy} onClick={() => setEditing(conflict)}>修改冲突的 MTC</Button> : null}<Button variant="primary" disabled={disabled || busy || read.busy || usedElsewhere || !item?.referenceAudio} onClick={() => use(row)}>{current ? row.pending || item?.lighting?.consoleSong ? '同步当前时间线' : '重新读取 Cue' : '用于当前节目'}</Button><Button variant="secondary" disabled={disabled || busy || usedElsewhere || !item?.referenceAudio} onClick={() => use(row, true)}>编辑 Cue</Button><Button variant="ghost" disabled={disabled || busy || read.busy} onClick={() => setEditing([row.target])}>修改名称 / MTC</Button></div>
        <small className="ma2-timeline-read-at">{project.ma2ReadState ? `控台列表读取于 ${new Date(project.ma2ReadState.catalog.readAt).toLocaleString()}` : '新建记录已保存在当前节目中'}</small>
      </> : <p>选中时间线后，在这里查看状态、修改名称和 MTC，或进入 Cue 编辑。</p>}
      {error ? <p role="alert">{error}</p> : message ? <p role="status">{message}</p> : null}
      {read.busy ? <p role="status">{read.progress?.detail ?? read.message}</p> : null}
      </aside>
    </div>
    </>}
    </NativeTimelineHost>
    {menu ? <Menu x={menu.x} y={menu.y} label="时间线右键菜单" title={`Timecode ${menu.row.target} · ${menu.row.name}`} onClose={() => setMenu(null)}><MenuItem icon={Check} disabled={busy || disabled || Boolean(menu.row.owner && menu.row.owner !== itemId) || !item?.referenceAudio} onSelect={() => use(menu.row)}>用于当前节目</MenuItem><MenuItem icon={Pencil} disabled={busy || disabled} onSelect={() => { setEditing([menu.row.target]); setMenu(null); }}>修改名称 / MTC</MenuItem><MenuItem disabled={busy || disabled || Boolean(menu.row.owner && menu.row.owner !== itemId) || !item?.referenceAudio} onSelect={() => use(menu.row, true)}>编辑 Cue</MenuItem></Menu> : null}
    {unlinking !== null && itemId && <Dialog title="取消时间线关联" onClose={() => setUnlinking(null)}>
      <p>取消「{item?.title}」与 Timecode {unlinking} 的关联？{item?.lighting?.ma2Bindings?.some(binding => binding.timecode === unlinking) && project.ma2ReadState ? '这条时间线导入的轨道和 Cue 会归档。' : '本地 Cue 会保留。'}控台上的时间线会保留，可通过撤销恢复关联。</p>
      <Button variant="primary" onClick={() => { const number = unlinking; setUnlinking(null); void run(() => { const result = unlinkMa2Timeline(itemId, number); setSelected({ target: number, owner: null }); return result; }); }}>确认取消关联</Button>
    </Dialog>}
    {creating && itemId ? <Dialog title="新建时间线" onClose={() => setCreating(false)}><Ma2SequenceTimeline itemId={itemId} disabled={disabled} notify={(text, tone) => { notify(text, tone); if (tone !== 'error') { setCreating(false); showCurrent(); setMessage(text); } }} /></Dialog> : null}
    {editing ? <Ma2TimelineProperties itemId={itemId} targets={editing} project={project} onClose={() => setEditing(null)} onSaved={(text, warning) => { setEditing(null); setMessage(text); notify(text); if (warning) notify(warning, 'error'); }} /> : null}
  </section>;
}
