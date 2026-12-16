import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Box, Grid2X2, ListMusic, MapPin, MonitorPlay, Network, SlidersHorizontal, SquareLibrary, Save } from 'lucide-react';
import { deskEditCommand, demoDesk, emptyDesk, deskIdle, renderDesk, type DeskFrame } from '@tb/core/link';
import { lightingDeskSchema, type DeskStatus, type DeskTrack, type DmxRequest, type DmxLive, type LightingDesk as Rig } from '@tb/schema';
import { deskSending, observeDesk, useDeskObservation, useDeskStatusStore } from '../stores/desk-status-store';
import { useSelectedProgram } from '../useSelectedProgram';
import { useDocumentStore } from '../stores/document-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Select } from '../ui';
import { DeskStage, monitorName } from './DeskStage';
import { DeskLibrary, DeskPatch, DeskPlot, type DeskEdit, type DeskSelection } from './DeskPatch';
import { DeskStageImport } from './DeskStageImport';
import { DeskOutputPanel } from './DeskOutput';
import { DeskProgrammer, DeskScenes } from './DeskScenes';
import { DeskTimeline } from './DeskTimeline';
import type { ProjectPlayer } from './ProjectPlayerControls';

const pages = [['控台', SlidersHorizontal], ['场景', Grid2X2], ['平面图', MapPin], ['3D 舞台', Box], ['节目单', ListMusic], ['配接', Network], ['灯库', SquareLibrary], ['输出', MonitorPlay]] as const;
type Page = typeof pages[number][0];
type Props = { editingLocked: boolean; player: ProjectPlayer; sidebar: HTMLElement | null; create: () => void; open: () => void; write: () => void; notify: (message: string, tone?: 'error' | 'info') => void };
const initial: DeskStatus = { active: false, blackout: false, error: '', message: '离线预演', sent: 0 };

function DMX({ frame, full }: { frame: DeskFrame; full: boolean }) {
  const [domain, pick] = useState(1), [offset, change] = useState(0);
  const data = frame.universes.get(domain);
  return <div className="dmx-readout"><div className="dmx-row"><strong>DMX</strong>
    <Select aria-label="监视域" width="auto" value={domain} onChange={e => pick(+e.target.value)}>
      {Array.from({ length: 32 }, (_, i) => <option value={i + 1} key={i}>域 {i + 1}</option>)}
    </Select>
    {!full && <Select width="auto" aria-label="监视地址" value={offset} onChange={e => change(+e.target.value)}>
      {Array.from({ length: 32 }, (_, i) => <option value={i * 16} key={i}>{i * 16 + 1}–{i * 16 + 16}</option>)}</Select>}
    {!data && <span>未配灯</span>}</div>
    <div className="dmx-bytes">{Array.from({ length: full ? 512 : 16 }, (_, i) => {
      const at = i + (full ? 0 : offset), v = data?.[at] ?? 0;
      return <span key={i} data-lit={v > 0}><small>{at + 1}</small>{v}</span>;
    })}</div></div>;
}
function Preview({ page, player, live, track, position, output, monitor, watch, ...props }: DeskEdit & DeskSelection & {
  player: ProjectPlayer; page: Page; live: DmxLive; track: DeskTrack | undefined; position: number; output: boolean; monitor: boolean; watch: (open: boolean) => void;
}) {
  const { rig } = props;
  const [tick, set] = useState(() => performance.now());
  const channel = useRef<BroadcastChannel>();
  useEffect(() => {
    const timer = setInterval(() => set(performance.now()), 1000 / 30);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!monitor) return;
    const bus = new BroadcastChannel(monitorName); channel.current = bus;
    bus.onmessage = (event: MessageEvent<unknown>) => { if (event.data === 'closed') watch(false); };
    return () => { bus.close(); channel.current = undefined; };
  }, [monitor, watch]);
  const moving = player.state.status === 'playing' || player.state.status === 'paused';
  const ms = live.follow && moving ? player.view.readClock().positionMs : live.follow && !output ? position : performance.timeOrigin + tick;
  const frame = renderDesk(rig, live, ms, !output || moving ? track : undefined);
  const data = { lamps: frame.lamps, ms, width: rig.width, depth: rig.depth };
  useEffect(() => { channel.current?.postMessage(data); });
  if (!rig.fixtures.length && page !== '输出') return null;
  const plot = <DeskPlot {...props} frame={frame} />;
  const stage = <DeskStage data={data} />;
  if (page === '输出') return <DMX frame={frame} full />;
  if (page === '平面图') return plot;
  if (page === '3D 舞台') return stage;
  if (page !== '控台' && page !== '场景') return null;
  return <div className="dmx-preview">
    <div className="dmx-split">{page === '控台' && plot}{stage}</div>
    <DMX frame={frame} full={false} />
  </div>;
}
function useDeskStage(saved: Rig | undefined) {
  const [blank] = useState(emptyDesk);
  const [sample, setSample] = useState<Rig | null>(null);
  const previewing = sample !== null && !saved;
  const rig = saved ?? sample ?? blank;
  const [ids, select] = useState<string[]>(() => rig.fixtures.map(f => f.id));
  const [live, update] = useState<DmxLive>(deskIdle);
  // Changes through undo and redo reach us here too. Never let a recycled slot or fixture inherit a live selection.
  const [previousRig, rememberRig] = useState(rig);
  if (sample && saved) {
    // Redo may restore a saved stage while a different sample is open.
    setSample(null);
    rememberRig(rig);
    select([]);
    update({ ...deskIdle, master: live.master, blackout: live.blackout });
  } else if (rig !== previousRig) {
    rememberRig(rig);
    const fixtures = new Set(rig.fixtures.map(f => f.id));
    const slots = new Set(rig.scenes.map(s => s.slot));
    const retained = live.programmer?.fixtures.filter(id => fixtures.has(id));
    const reset = rig === blank || previousRig === blank;
    select(ids.filter(id => fixtures.has(id)));
    update({
      ...live,
      base: live.base !== null && slots.has(live.base) ? live.base : null,
      overlays: live.overlays.filter(slot => slots.has(slot)),
      programmer: !reset && live.programmer && retained?.length ? { ...live.programmer, fixtures: retained } : null
    });
  }
  return { sample, setSample, previewing, rig, ids, select, live, update };
}

export default function LightingDesk({ editingLocked, player, sidebar, create, open, write, notify }: Props) {
  const project = useDocumentStore(s => s.project);
  const { sample, setSample, previewing, rig, ids, select, live, update } = useDeskStage(project?.desk);
  const [page, show] = useState<Page>('控台');
  const observation = useDeskObservation();
  const status = observation?.output ?? initial;
  const [monitor, watch] = useState(false);
  const [selected, choose] = useSelectedProgram(notify);
  const [cursor, seek] = useState({ id: '', at: 0 });
  const held = player.state.status === 'playing' || player.state.status === 'paused';
  const item = project?.rundown.find(s => s.id === (held ? player.state.itemId : selected)) ?? null;
  const opening = observation?.phase === 'opening';
  const sending = deskSending(observation);
  const locked = sending || editingLocked;
  const fail = (error: unknown) => notify(error instanceof Error ? error.message : String(error), 'error');
  const control = async (req: DmxRequest): Promise<void> => {
    try {
      if (req.kind === 'monitor') { await desktop.controlDesk(req); watch(req.open); return; }
      const error = await observeDesk(req);
      if (error) fail(error);
    } catch (e) {
      fail(e);
      if (req.kind === 'mix' || req.kind === 'start' || req.kind === 'blackout') {
        update(prev => ({ ...prev, blackout: true }));
        await control({ kind: 'stop' });
      }
    }
  };
  useEffect(() => {
    if (!status.active || observation?.phase !== 'idle') return;
    let pending = false;
    const timer = setInterval(() => {
      if (pending) return;
      pending = true;
      void observeDesk({ kind: 'status' }).then(error => {
        if (error) notify(error, 'error');
      }).catch(async (e: unknown) => {
        clearInterval(timer);
        notify(String(e), 'error');
        const error = await observeDesk({ kind: 'stop' }).catch(String);
        if (error) notify(error, 'error');
      }).finally(() => { pending = false; });
    }, 500);
    return () => clearInterval(timer);
  }, [status.active, observation?.phase, notify]);
  useEffect(() => () => {
    void observeDesk({ kind: 'stop' }).then(error => { if (error) notify(error, 'error'); }).catch((e: unknown) => notify(String(e), 'error'));
    void desktop.controlDesk({ kind: 'monitor', open: false }).catch((e: unknown) => notify(String(e), 'error'));
  }, [notify]);
  const mix = (next: DmxLive) => {
    update(next);
    if (opening) { void control({ kind: 'stop' }); return; }
    if (status.active && observation?.phase !== 'stopping' && observation?.phase !== 'unknown') void control(!live.blackout && next.blackout ? { kind: 'blackout' } : { kind: 'mix', live: next });
  };
  // Only explicit adoption may take a trial rig across the project boundary.
  const save = (next: Rig, track?: DeskTrack, adopt = false) => {
    try {
      if (project !== useDocumentStore.getState().project) throw new Error('工程已经修改，请重新操作');
      if (editingLocked) throw new Error('P1 正在跟随，停止后再修改工程');
      if (deskSending(useDeskStatusStore.getState().last)) throw new Error('请先停止实灯输出再修改配灯和节目');
      const checked = lightingDeskSchema.safeParse(next);
      if (!checked.success) throw new Error(checked.error.issues[0]?.message);
      if (previewing && !adopt) {
        if (track) throw new Error('请先采用示例舞台，再给节目加灯光点。');
        setSample(current => current === sample ? checked.data : current);
        return true;
      }
      if (!project) throw new Error('请先新建或打开工程。');
      if (track && (!project.desk || next !== project.desk)) throw new Error('请先完成配灯，再编排节目。');
      useDocumentStore.getState().execute(deskEditCommand(next, track && item ? { id: item.id, track } : undefined));
      return true;
    } catch (e) { fail(e); return false; }
  };
  const props = { rig, save, fail, locked, live, mix, ids, select };
  const clearMix = () => mix({ ...deskIdle, master: live.master, blackout: live.blackout });
  const trial = (next: Rig | null) => {
    setSample(next);
    select(next?.fixtures.map(f => f.id) ?? []);
    mix({ ...deskIdle, master: live.master, blackout: live.blackout, follow: !next, base: next ? 0 : null });
    show('控台');
  };
  const position = cursor.id === item?.id ? cursor.at : item?.playback?.startMs ?? 0;
  // The stopped cursor is a one-shot start position. Stop, Escape and natural song end share the same reset.
  useEffect(() => {
    if (cursor.id && (held || cursor.id !== item?.id)) seek({ id: '', at: 0 });
  }, [held, cursor.id, item?.id]);
  const tools = (node: ReactNode) => sidebar ? createPortal(node, sidebar) : node;
  const board = page === '控台' || page === '场景';
  const setup = !previewing && (!project || (!rig.fixtures.length && (board || page === '平面图' || page === '3D 舞台')));
  const viewport = board || page === '平面图' || page === '3D 舞台' || page === '输出';
  const accept = (next: Rig, lamps: string[]) => {
    if (!save(next)) return false;
    select(lamps); clearMix();
    notify('已导入 ' + lamps.length + ' 台灯，请在灯库核对新灯型。');
    return true;
  };
  const start = (imports?: ReactNode, busy = false) => <div className="dmx-setup">
    <p>{project ? '还没有配灯。可读取灯光工作台已连接的 MA2，或用本机 MA 3D 灯位匹配控台灯具。' : '新建或打开工程，给节目配灯。也可以先试用示例舞台。'}</p>
    <div className="dmx-row">
      {project && <Button size="sm" variant="primary" disabled={locked || busy} onClick={() => show('配接')}>{project.desk ? '继续配灯' : '空白配灯'}</Button>}
      {imports}
    </div>
    {!project?.desk && <Button size="sm" variant="ghost" disabled={locked || busy} onClick={() => trial(demoDesk())}>试用示例舞台</Button>}
  </div>;
  const timeline = <DeskTimeline {...props} locked={locked || previewing} key={item?.id + (previewing ? ':sample' : ':project')} player={player} item={item} notify={notify} expanded={page === '节目单'} position={position}
    seek={at => seek({ id: item?.id ?? '', at })} commit={track => save(rig, track)} />;
  return <section className="dmx" aria-label="软件控台工作区">
    {tools(<nav className="dmx-nav">{pages.map(([name, icon]) =>
      <Button variant="ghost" key={name} icon={icon} aria-current={name === page ? 'page' : undefined} onClick={() => show(name)}>{name}</Button>)}
      <div className="dmx-songs">{project?.rundown.map(s => <Button variant="ghost" key={s.id} title={s.title} aria-pressed={selected === s.id} onClick={() => choose(s.id)}>{s.title}</Button>)}</div>
    </nav>)}
    <header className="dmx-row">
      <span data-active={status.active}>{observation?.phase === 'unknown' ? '输出状态无法确认' : observation?.phase === 'stopping' ? '正在停止输出' : opening ? '正在开启，调整灯光会取消' : status.active ? '实灯输出 · ' + status.sent + ' 帧' : previewing ? '示例试用 · 仅预演' : '离线预演'}</span>
      {previewing && <>
        {project && <Button size="sm" variant="primary" disabled={locked} onClick={() => {
          if (save(rig, undefined, true)) { setSample(null); clearMix(); show('控台'); }
        }}>采用示例舞台</Button>}
        <Button size="sm" variant="secondary" onClick={() => trial(null)}>退出示例</Button>
      </>}
      {!project && <><Button size="sm" variant="secondary" onClick={create}>新建工程</Button><Button size="sm" variant="secondary" onClick={open}>打开工程</Button></>}
      {project?.desk && <Button size="sm" variant="secondary" icon={Save} onClick={write}>保存工程</Button>}
      <Button variant="secondary" size="sm" disabled={!monitor && !rig.fixtures.length} onClick={() => void control({ kind: 'monitor', open: !monitor })}>{monitor ? '关闭独立窗' : '独立 3D 窗'}</Button>
      <label>总控<input type="range" min="0" max="1" step=".01" value={live.master} onChange={e => mix({ ...live, master: +e.target.value })} />{Math.round(live.master * 100)}%</label>
      <Button size="sm" variant={live.blackout ? 'danger' : 'secondary'} aria-pressed={live.blackout} onClick={() => mix({ ...live, blackout: !live.blackout })}>{live.blackout ? '恢复亮灯' : '黑场'}</Button>
      {sending && <Button size="sm" variant="danger" onClick={() => void control({ kind: 'stop' })}>{opening ? '取消开启' : '停止输出'}</Button>}
    </header>
    {status.error && <span role="alert">{status.error}</span>}
    <div className="dmx-main" data-page={setup ? 'setup' : page} hidden={page === '节目单' && !!project}>
      {((viewport && !setup) || monitor) && <Preview {...props} page={page} player={player} track={item?.deskTrack} position={position} output={sending} monitor={monitor} watch={watch} />}
      {setup && (project ? <div className="dmx-list dmx-start"><DeskStageImport {...props} accept={accept}>{start}</DeskStageImport></div> : start())}
      {!setup && <>
        {board && <DeskScenes key={previewing ? 'sample' : 'project'} {...props} />}
        {(board || page === '平面图') && <DeskProgrammer {...props} />}
        {page === '配接' && <fieldset className="dmx-list" disabled={locked}>{project && !previewing ? <DeskStageImport {...props} accept={accept}>
          {(buttons, busy) => <><div className="dmx-row">{buttons}{!busy && <span>沿用灯光工作台的连接。导入 XML 时可同时选择 Fixture 和 Group 文件。</span>}</div>
            {!busy && <DeskPatch {...props} />}</>}
        </DeskStageImport> : <DeskPatch {...props} />}</fieldset>}
        {page === '灯库' && <DeskLibrary {...props} />}
        {page === '输出' && <DeskOutputPanel {...props} locked={locked || previewing} control={control} status={status} />}
        {page === '节目单' && !project && <p>请先新建或打开工程，再导入音乐和编排节目。</p>}
      </>}
    </div>
    {project && timeline}
  </section>;
}
