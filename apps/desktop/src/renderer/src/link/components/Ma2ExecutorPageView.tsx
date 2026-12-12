import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, RefreshCw, List, ArrowLeft, Plus, MoreHorizontal, Pencil, Move, Trash2, Copy, ClipboardPaste } from 'lucide-react';
import { ma2ExecutorPageItemSchema, type LightingDocument, type Ma2ExecutorPage, type Ma2ExecutorUpdateRequest } from '@tb/schema';
import { currentMa2LayoutScope } from '../stores/ma2-layout-store';
import { useMa2ExecutorPageStore, prepareMa2ExecutorPages, loadMa2ExecutorDirectory, loadMa2ExecutorPage, scanMa2ExecutorLocations, selectMa2ExecutorBandPage, updateMa2ExecutorPageItem, type Ma2ExecutorBand } from '../stores/ma2-executor-page-store';
import { useMa2ExecutorPages, useMa2ExecutorReadWait } from '../runtime/use-ma2-executor-pages';
import { Ma2MaterialMenu } from './Ma2MaterialMenu';
import { Ma2ConsoleName } from './Ma2ConsoleName';
import { Button, Dialog, Field, Menu, MenuItem, MenuNote, MenuSeparator, Switch, TextInput } from '../ui';
import { useKeyOverlay } from '../keys/useKeyCommands';
import { useMa2ExecutorChannel } from '../runtime/use-ma2-executor-channel';
import { Ma2KeyChannelMenu } from './Ma2KeyChannelMenu';
import { Ma2ConsoleBanner, Ma2ConsoleCellStatus, Ma2ConsoleConnection } from './Ma2ConsolePage';
import { useMa2ConsoleLive } from './useMa2ConsoleLive';
import { ma2ButtonRowsToRead, ma2ConsoleReadNote, type Ma2ConsoleBand } from '../view-models/ma2-console-page';
import { clearMa2KeyFeedback } from '../stores/ma2-key-feedback-store';
import '../ma2-executor.css';

const bands = [
  { id: 'upper', title: 'Button', input: '上层按钮页码', start: 101, end: 190 },
  { id: 'fader', title: 'Fader', input: '中层执行器页码', start: 1, end: 15 },
  { id: 'lower', title: 'Button', input: '下层按钮页码', start: 101, end: 115 }
] as const;
type PageItem = Ma2ExecutorPage['items'][number];
type Selection = { item: PageItem; page: number };
type ExecutorEdit = { selection: Selection; kind: 'rename' | 'move' | 'delete' };
type MenuTarget = { item: PageItem | undefined; page: number; slot: number; x: number; y: number };
const executorDrag = 'application/x-tblink-ma2-executor';

/**
 * The console's executor page (C1): the page's structure from the plugin, the console's state per cell from the web remote,
 * the show state, and connection options. Keys can be pressed at any time; changing executors and
 * refreshing the structure wait while the timecode runs (`ma2-console-page.ts` asks showGate).
 */
export function Ma2ExecutorPageView({ typeControl, toolbarHost, selected, onBack, onNavigate, onSettings, renderItem, onEditItem, timecodeSong = null, children }: {
  toolbarHost: HTMLElement | null; typeControl: ReactNode; selected: boolean; onBack: () => void; onNavigate: () => void; onSettings?: (() => void) | undefined;
  /** The song open in the lighting workbench: its timecode's executors are marked while no song is on stage. */
  timecodeSong?: LightingDocument | null;
  renderItem: (item: PageItem, page: number, band: Ma2ExecutorBand, direct: boolean, faderName: string | undefined) => ReactNode;
  onEditItem: (item: PageItem, page: number) => void; children: ReactNode;
}): JSX.Element {
  const state = useMa2ExecutorPageStore();
  const scope = currentMa2LayoutScope();
  const [picker, setPicker] = useState<Ma2ExecutorBand | null>(null);
  // The page list is a panel like the others: Escape closes it, and the lighting shortcut keys wait while it is open.
  const pickerPanel = useRef<HTMLDivElement>(null);
  useKeyOverlay(picker !== null, { close: () => setPicker(null), panel: pickerPanel });
  const [live, setLive] = useState(true);
  const [notice, setNotice] = useState('');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [clipboard, setClipboard] = useState<(Selection & { scope: string }) | null>(null);
  const [direct, setDirect] = useState(true);
  const [editing, setEditing] = useState<ExecutorEdit | null>(null);
  const [dropTarget, setDropTarget] = useState('');
  const [ranges, setRanges] = useState({ upper: 101, fader: 1 });
  const directoryNextRead = useRef(0);
  const pageKey = JSON.stringify(state.bandPages);
  const report = (cause: unknown): void => setNotice(cause instanceof Error ? cause.message : String(cause));
  useEffect(() => {
    if (!state.slot) return;
    setRanges(current => state.activeBand === 'fader'
      ? { ...current, fader: Math.floor((state.slot! - 1) / 15) * 15 + 1 }
      : state.activeBand === 'upper' ? { ...current, upper: state.slot! > 190 ? 191 : 101 } : current);
  }, [state.navigation, state.slot, state.activeBand]);
  useEffect(() => {
    prepareMa2ExecutorPages(); clearMa2KeyFeedback(); setClipboard(null); setMenu(null); setEditing(null); setNotice('');
    directoryNextRead.current = 0;
  }, [scope]);
  const readWait = useMa2ExecutorReadWait();
  const pauseReads = selected || !!readWait;
  useMa2ExecutorPages(scope, pageKey, live, pauseReads, setNotice, directoryNextRead);
  const keyChannel = useMa2ExecutorChannel(scope, !pauseReads);
  const shownBands = bandsShown(ranges, state.bandPages, state.scope === scope ? state.pages : {});
  const consoleLive = useMa2ConsoleLive({ scope, shown: !selected, fader: { page: state.bandPages.fader, start: ranges.fader },
    buttonRows: ma2ButtonRowsToRead(shownBands.filter(({ band }) => band.id !== 'fader').map(({ start, end, page, snapshot }) => ({ start, end, page, structure: snapshot }))),
    channel: keyChannel.state, open: timecodeSong });
  const { refresh: refreshGate, mutate: mutateGate } = consoleLive.actions;
  const mutable = mutateGate.kind === 'allow';
  const navigate = (band: Ma2ExecutorBand, page: number): void => {
    try { selectMa2ExecutorBandPage(band, page); setNotice(''); setPicker(null); onNavigate(); }
    catch (cause) { report(cause); }
  };
  const refresh = (): void => {
    setNotice(''); directoryNextRead.current = Date.now() + 10000; void loadMa2ExecutorDirectory().then(async () => {
      for (const page of new Set(Object.values(useMa2ExecutorPageStore.getState().bandPages))) if (page !== null) await loadMa2ExecutorPage(page, true);
    }).catch(report);
  };
  const change = async (selection: Selection, action: Ma2ExecutorUpdateRequest['action']): Promise<void> => {
    setNotice('');
    try {
      await updateMa2ExecutorPageItem(selection.page, selection.item, action);
      setEditing(null); setMenu(null);
    } catch (cause) { report(cause); }
  };
  const edit = (kind: 'rename' | 'move' | 'delete'): void => {
    if (!menu?.item) return;
    setEditing({ selection: { item: menu.item, page: menu.page }, kind }); setMenu(null); setNotice('');
  };
  return <section className="ma2-layout-view ma2-executor-view" aria-label="控台执行器页面">
    {toolbarHost ? createPortal(<div className="ma2-layout-titlebar">
      {typeControl}
      <Ma2MaterialMenu label="页面选项" trigger={<MoreHorizontal/>} open={optionsOpen} onOpenChange={setOptionsOpen}>
        <Button variant="ghost" size="sm" icon={RefreshCw} disabled={!!readWait || refreshGate.kind === 'wait'} onClick={() => { setOptionsOpen(false); refresh(); }}>刷新控台页面</Button>
        {refreshGate.kind === 'wait' ? <p className="ma2-console-wait">{refreshGate.message}</p> : null}
        {/* The scan's progress shows in the sidebar's task list while it runs. */}
        <Button variant="ghost" size="sm" icon={List} disabled={state.scanning || !!readWait || refreshGate.kind === 'wait'} onClick={() => { setOptionsOpen(false); setNotice(''); void scanMa2ExecutorLocations().catch(report); }}>{state.scanning ? '正在读取 Cue 位置' : '读取全部 Cue 位置'}</Button>
        {state.complete ? <p className="ma2-page-index-done">全部 {state.completed} 页的位置已读取</p> : null}
        <Switch className="ma2-page-live-option" label="跟随控台页面" aria-label="跟随控台执行器页面" checked={live} onChange={event => setLive(event.currentTarget.checked)}/>
        <Ma2ConsoleConnection footer={consoleLive.footer} connecting={consoleLive.connecting} onConnect={consoleLive.connect}/>
      </Ma2MaterialMenu>
      {selected ? <button aria-label="返回页面" title="返回页面" onClick={onBack}><ArrowLeft/></button> : null}
      {onSettings ? <button aria-label="新建 Cue" title="新建 Cue" onClick={onSettings}><Plus/></button> : null}
    </div>, toolbarHost) : null}
    {selected ? children : <div className="ma2-executor-surface">
      {shownBands.map(({ band, start, end, page, snapshot }) => {
        const model = consoleLive.band({ kind: band.id === 'fader' ? 'fader' : 'button', page, start, end, structure: snapshot });
        const error = page ? state.pageErrors[page] : '';
        return <section key={band.id} data-executor-band={band.id} className="ma2-executor-band" aria-label={`${band.title} ${page ?? ''}`}>
          <header className="ma2-executor-band-header">
            <button className="ma2-page-ball" aria-label={`${band.input}目录`} title="选择页面" onClick={() => setPicker(picker === band.id ? null : band.id)}><span/></button>
            <BandTitle band={band} page={page} start={start} end={end} onPage={value => navigate(band.id, value)}
              onRange={value => setRanges(current => ({ ...current, [band.id]: value }))}/>
            {band.id !== 'fader' && keyChannel.state ? <Ma2KeyChannelMenu state={keyChannel.state} start={start} onChoose={keyChannel.choose} onError={setNotice}/> : null}
            {band.id === 'upper' ? <Ma2ConsoleBanner banner={consoleLive.banner}/> : null}
            {band.id === 'upper' ? <button className="ma2-direct-action" aria-label="Direct Action" aria-pressed={direct} onClick={() => setDirect(value => !value)}>Direct<br/>Action</button> : null}
            {!readWait && <BandStatus missing={snapshot?.exists === false} error={error ?? ''} read={Boolean(snapshot)} note={model.note} refreshWaits={refreshGate.kind === 'wait'} onRefresh={refresh}/>}
          </header>
          <div className="ma2-executor-grid" aria-label={`${band.input} ${page ?? ''}`} data-stale={Boolean(error)}>
            {model.cells.map(cell => {
              const { slot, item, address } = cell; const index = slot - start;
              return <div key={slot} className="ma2-executor-cell" data-executor-slot={slot} data-executor-address={address} data-group-start={index % 5 === 0 && index % 15 !== 0}
                data-empty={!item} data-located={state.activeBand === band.id && state.slot === slot} data-drop-target={dropTarget === `${band.id}:${address}`}
                data-key-state={cell.key.kind} data-running={cell.live.kind === 'live' && cell.live.running && !cell.live.stale}
                style={{ gridColumn: executorColumns(index % 15, cell.span), gridRow: Math.floor(index / 15) + 1, ...(item?.color ? { '--executor-color': item.color } : {}) } as CSSProperties}
                draggable={Boolean(item) && !state.mutating && mutable}
                onDragStart={event => {
                  if (!item || page === null) return;
                  event.dataTransfer.setData(executorDrag, JSON.stringify({ scope, page, item }));
                  event.dataTransfer.effectAllowed = 'copyMove';
                }}
                onDragOver={event => {
                  if (!event.dataTransfer.types.includes(executorDrag) || item || state.mutating || !mutable) return;
                  event.preventDefault(); event.dataTransfer.dropEffect = event.ctrlKey ? 'copy' : 'move'; setDropTarget(`${band.id}:${address}`);
                }}
                onDragLeave={() => setDropTarget('')} onDragEnd={() => setDropTarget('')}
                onDrop={event => {
                  setDropTarget(''); if (item || page === null || state.mutating || !mutable || !event.dataTransfer.types.includes(executorDrag)) return;
                  event.preventDefault();
                  try { void change(draggedExecutor(event.dataTransfer.getData(executorDrag), scope), { kind: event.ctrlKey ? 'copy' : 'move', page, slot }); }
                  catch (cause) { report(cause); }
                }}
                onContextMenuCapture={event => {
                  if (!snapshot || page === null) return;
                  event.preventDefault(); event.stopPropagation();
                  setMenu({ item, page, slot, x: event.clientX, y: event.clientY });
                }}>
                <span className="ma2-executor-number" title={`执行器 ${address}`}>{slot}{item?.priority ? <span className="ma2-priority">{item.priority === 'High' ? '▲' : item.priority === 'Low' ? '▼' : item.priority === 'Normal' || item.priority === 'LTP' ? 'L' : item.priority}{item.softLtp && 'T'}</span> : null}{cell.timecode ? <span className="ma2-console-badge" title="时间码在用：这首歌的时间码会跑这个执行器，按它会和时间码抢">时间码在用</span> : null}{item?.sequence ? <span>{item.sequence}</span> : null}</span>
                {item && page !== null ? renderItem(item, page, band.id, band.id !== 'upper' || direct, cell.fader?.name) : <span className="ma2-executor-empty" aria-label={`${slot} 格为空`}/>}
                <Ma2ConsoleCellStatus cell={cell} faderReady={consoleLive.faderReady} onFader={consoleLive.setFader}/>
              </div>;
            })}
          </div>
        </section>;
      })}
    </div>}
    {picker ? <div ref={pickerPanel} className="ma2-layout-page-picker" role="dialog" aria-label="选择控台页面"><header><strong>{bands.find(band => band.id === picker)?.input}</strong><button onClick={() => setPicker(null)}>关闭</button></header><select aria-label="控台所有页面" size={8} value={state.bandPages[picker] ?? 1} onChange={event => navigate(picker, Number(event.target.value))}>{state.directory?.pages.map(page => <option key={page.page} value={page.page}>{page.page}{page.name ? ` · ${page.name}` : ''}</option>)}</select></div> : null}
    {menu && !menu.item ? <Menu x={menu.x} y={menu.y} label="执行器右键菜单" title={`${menu.page}.${menu.slot}`} onClose={() => setMenu(null)}>
      <MenuItem icon={ClipboardPaste} disabled={!mutable || state.mutating || clipboard?.scope !== scope} onSelect={() => {
        if (clipboard?.scope !== scope) return;
        setMenu(null);
        void change(clipboard, { kind: 'copy', page: menu.page, slot: menu.slot });
      }}>粘贴</MenuItem>
      {mutateGate.kind === 'wait' ? <MenuNote>{mutateGate.message}</MenuNote> : null}
    </Menu> : null}
    {menu?.item ? <Menu x={menu.x} y={menu.y} label="执行器右键菜单" title={`${menu.item.name || '未命名'} · ${menu.page} 页 ${menu.item.slot} 格`} onClose={() => setMenu(null)}>
      <MenuItem icon={List} disabled={!menu.item.sequence} onSelect={() => { if (menu.item) onEditItem(menu.item, menu.page); setMenu(null); }}>编辑步骤</MenuItem>
      <MenuItem icon={Pencil} disabled={state.mutating || !mutable} onSelect={() => edit('rename')}>重命名</MenuItem>
      <MenuItem icon={Copy} onSelect={() => {
        if (menu.item) setClipboard({ scope, page: menu.page, item: menu.item });
        setMenu(null);
      }}>复制</MenuItem>
      <MenuItem icon={Move} disabled={state.mutating || !mutable} onSelect={() => edit('move')}>移动到…</MenuItem>
      <MenuSeparator/>
      <MenuItem icon={Trash2} danger disabled={state.mutating || !mutable} onSelect={() => edit('delete')}>删除执行器</MenuItem>
      {mutateGate.kind === 'wait' ? <MenuNote>{mutateGate.message}</MenuNote> : null}
    </Menu> : null}
    {editing ? <ExecutorEditDialog editing={editing} mutating={state.mutating} wait={mutateGate.kind === 'wait' ? mutateGate.message : null} notice={notice}
      onSubmit={action => void change(editing.selection, action)} onClose={() => setEditing(null)}/> : null}
    {readWait && !selected && <p className="ma2-executor-status" role="status">{readWait}</p>}
    {state.mutating ? <p className="ma2-executor-status" role="status">已写入，正在向控台确认…</p> : notice && !editing ? <NoticeLine text={notice}/> : null}
  </section>;
}

function ExecutorEditDialog({ editing, mutating, wait, notice, onSubmit, onClose }: {
  editing: ExecutorEdit; mutating: boolean; wait: string | null; notice: string;
  onSubmit: (action: Ma2ExecutorUpdateRequest['action']) => void; onClose: () => void;
}): JSX.Element {
  const [name, setName] = useState(editing.selection.item.name);
  const [targetPage, setTargetPage] = useState(String(editing.selection.page));
  const [targetSlot, setTargetSlot] = useState(String(editing.selection.item.slot));
  const formId = useId();
  return <Dialog size="sm" title={editing.kind === 'rename' ? '重命名执行器' : editing.kind === 'move' ? '移动执行器' : '删除执行器'} description={`${editing.selection.page} 页 · ${editing.selection.item.slot} 格 · ${editing.selection.item.name || '未命名'}`} onClose={onClose}
      actions={<><Button variant="secondary" onClick={onClose}>取消</Button><Button type="submit" form={formId} variant={editing.kind === 'delete' ? 'danger' : 'primary'} loading={mutating} disabled={Boolean(wait) || editing.kind === 'rename' && !name.trim()}>{mutating ? '正在确认…' : editing.kind === 'rename' ? '保存名称' : editing.kind === 'move' ? '确认移动' : '删除执行器'}</Button></>}>
      <form id={formId} className="ma2-executor-edit" onSubmit={event => {
        event.preventDefault();
        onSubmit(editing.kind === 'rename' ? { kind: 'rename', name: name.trim() } : editing.kind === 'move' ? { kind: 'move', page: Number(targetPage), slot: Number(targetSlot) } : { kind: 'delete' });
      }}>
        {editing.kind === 'rename' ? <><Field stacked label="执行器名称">{field => <TextInput {...field} aria-label="执行器名称" autoFocus maxLength={512} value={name} onChange={event => setName(event.target.value)}/>}</Field><Ma2ConsoleName name={name}/></>
          : editing.kind === 'move' ? <div className="ma2-executor-destination"><Field stacked label="目标页码">{field => <TextInput {...field} aria-label="目标页码" type="number" min={1} max={9999} value={targetPage} onChange={event => setTargetPage(event.target.value)}/>}</Field><Field stacked label="目标格子">{field => <TextInput {...field} aria-label="目标格子" type="number" min={1} max={240} value={targetSlot} onChange={event => setTargetSlot(event.target.value)}/>}</Field></div>
          : <p>只清空这个格子的执行器，Sequence {editing.selection.item.sequence ?? ''} 和里面的 Cue 都保留。</p>}
        {wait ? <p className="ma2-console-wait" role="status">{wait}</p> : notice ? <p className="ma2-executor-edit-error" role="alert">{notice}</p> : null}
      </form>
    </Dialog>;
}

function BandTitle({ band, page, start, end, onPage, onRange }: {
  band: typeof bands[number]; page: number | null; start: number; end: number;
  onPage: (page: number) => void; onRange: (start: number) => void;
}): JSX.Element {
  const range = <span className="ma2-band-range-label">
    {band.id === 'upper' ? `(${start} - ${end})` : `(${start} .. ${end})`}
    {band.id !== 'lower' && <select className="ma2-executor-band-range" aria-label={band.id === 'fader' ? '中层执行器范围' : '上层按钮范围'} value={start} onChange={event => onRange(Number(event.target.value))}>
      {(band.id === 'fader' ? [1, 16, 31, 46, 61, 76, 91] : [101, 191]).map(value => <option key={value} value={value}>{value}–{band.id === 'fader' ? Math.min(100, value + 14) : value === 101 ? 190 : 240}</option>)}
    </select>}
  </span>;
  return <div className="ma2-band-title">
    {band.id === 'upper' && <strong>ExecButtons: {range}</strong>}
    <div className="ma2-band-address">
      <span>{band.title}</span>
      <ExecutorPageInput label={band.input} page={page ?? 1} onNavigate={onPage}/>
      {band.id === 'upper' ? <span>(Fixed)</span> : range}
    </div>
  </div>;
}

/** Each band's slots and page now: the upper band shows 101–190 or 191–240, the fader band 15 from its range. */
function executorColumns(column: number, width: number): string {
  const group = Math.floor(column / 5);
  const crossedGaps = Math.floor((column + width - 1) / 5) - group;
  return `${column + group + 1} / span ${width + crossedGaps}`;
}

function bandsShown(ranges: { upper: number; fader: number }, bandPages: Record<Ma2ExecutorBand, number | null>, pages: Record<number, Ma2ExecutorPage>) {
  return bands.map(band => {
    const start = band.id === 'lower' ? band.start : ranges[band.id];
    const end = band.id === 'fader' ? Math.min(100, start + 14) : band.id === 'upper' ? start === 101 ? 190 : 240 : band.end;
    const page = bandPages[band.id];
    return { band, start, end, page, snapshot: page ? pages[page] : undefined };
  });
}

/** The executor dragged here from this page, or why it cannot be moved. */
function draggedExecutor(data: string, scope: string): { page: number; item: PageItem } {
  const raw: unknown = JSON.parse(data);
  if (!raw || typeof raw !== 'object' || !('scope' in raw) || raw.scope !== scope || !('page' in raw) || typeof raw.page !== 'number' || !('item' in raw)) throw new Error('拖动来源已变化，请重新拖动');
  return { page: raw.page, item: ma2ExecutorPageItemSchema.parse(raw.item) };
}

/** A band's read state in its header: a page read that waits for the show says so plainly, a failed one offers to read again. */
function BandStatus({ error, read, missing, note, refreshWaits, onRefresh }: { missing: boolean; error: string; read: boolean; note: Ma2ConsoleBand['note']; refreshWaits: boolean; onRefresh: () => void }): JSX.Element {
  const failure = error ? ma2ConsoleReadNote(error) : null;
  return <>
    {failure?.kind === 'wait' ? <small className="ma2-console-wait" role="status" title={failure.text}>在等节目</small>
      : failure ? <button className="ma2-executor-read-state" title={failure.text} disabled={refreshWaits} onClick={onRefresh}>读取失败，点击刷新</button> : missing ? <small role="status">此页尚未创建</small> : !read ? <small role="status">读取中…</small> : null}
    {note?.tone === 'warning' ? <small className="ma2-console-wait" data-tone={note.tone} title={note.text}>{note.text}</small> : null}
  </>;
}

/** The page's last message: a wait for the show reads as waiting, not as an error (00-order §16). */
function NoticeLine({ text }: { text: string }): JSX.Element {
  const note = ma2ConsoleReadNote(text);
  return note.kind === 'wait' ? <p className="ma2-executor-status ma2-console-wait" role="status">{note.text}</p> : <p className="ma2-executor-status" role="alert">{text}</p>;
}

function ExecutorPageInput({ label, page, onNavigate }: { label: string; page: number; onNavigate: (page: number) => void }): JSX.Element {
  const [editing, setEditing] = useState<string | null>(null);
  const draft = editing ?? String(page);
  return <form className="ma2-executor-band-pager" onSubmit={event => { event.preventDefault(); onNavigate(Number(draft)); setEditing(null); }}>
    <button type="button" aria-label={`${label}上一页`} disabled={page <= 1} onClick={() => onNavigate(page - 1)}><ChevronLeft/></button>
    <input aria-label={label} title="输入页码，按回车切换" type="number" min={1} max={9999} value={draft} onBlur={() => setEditing(null)} onChange={event => setEditing(event.target.value)}/>
    <button type="button" aria-label={`${label}下一页`} disabled={page >= 9999} onClick={() => onNavigate(page + 1)}><ChevronRight/></button>
  </form>;
}
