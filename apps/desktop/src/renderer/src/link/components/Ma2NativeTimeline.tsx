import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, GanttChart } from 'lucide-react';
import type { Ma2Catalog, MtcFrameRate } from '@tb/schema';
import { toUserErrorMessage } from '@tb/core/link';
import { Button, Select, TextInput } from '../ui';
import { useShowGate } from '../stores/show-state-store';
import { useMa2ReadStore } from '../stores/ma2-read-store';
import { useMa2MaterialReadStore } from '../stores/ma2-material-read-store';
import { readNativeTimeline } from '../stores/ma2-inventory-store';
import { nativeClock, nativeTimeline, type NativeEntry, type NativeView } from '../view-models/ma2-native-timeline';
import './ma2-native-timeline.css';

type NativeRequest = { target: number; directory: Ma2Catalog['directory'] };
const InspectTimeline = createContext<((request: NativeRequest) => Promise<void>) | null>(null);

export function Ma2NativeTimeline({ target, directory }: NativeRequest) {
  const inspect = useContext(InspectTimeline);
  const gate = useShowGate('ma2.sync.read');
  const busy = useMa2ReadStore(s => s.busy);
  const materialBusy = useMa2MaterialReadStore(s => s.busy);
  return <Button icon={GanttChart} size="sm" variant="secondary" onClick={() => void inspect?.({ target, directory })}
    disabled={!inspect || busy || materialBusy || gate.kind === 'wait'}
    title={gate.kind === 'wait' ? gate.message : '从控台读取全部轨道和动作，不改变节目'}>查看完整时间线</Button>;
}

export function NativeTimelineHost({ rate, backTo, children }: { rate: MtcFrameRate; backTo: string; children: ReactNode }) {
  const [request, setRequest] = useState<NativeRequest | null>(null);
  const [entry, setEntry] = useState<NativeEntry | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const task = useRef<AbortController | null>(null);
  useEffect(() => () => task.current?.abort(), []);
  function close() {
    task.current?.abort();
    setRequest(null);
    setEntry(null);
  }
  async function read({ target, directory }: NativeRequest) {
    const controller = new AbortController();
    task.current = controller;
    setRequest({ target, directory }); setError(''); setMessage('正在读取全部轨道和动作…');
    try {
      const value = await readNativeTimeline(target, directory, controller.signal, setMessage);
      if (!controller.signal.aborted) setEntry(value);
    } catch (cause) {
      if (!controller.signal.aborted) setError(toUserErrorMessage(cause));
    } finally {
      if (task.current === controller) task.current = null;
    }
  }
  return <InspectTimeline.Provider value={read}>
    <div className="ma2-timeline-content" hidden={!!request}>{children}</div>
    {request && <section className="ma2-native-frame" aria-label="完整时间线">
      <header>
        <Button size="sm" icon={ArrowLeft} variant="secondary" onClick={close}>返回{backTo}</Button>
        <strong>Timecode {request.target}　{entry?.name}</strong>
        <p>{request.directory.show} · 只读{entry?.readAt ? ' · ' + new Date(entry.readAt).toLocaleString('zh-CN') : ''}</p>
      </header>
      {entry ? <TimelineContents entry={entry} rate={rate} /> : error ? <p role="alert">{error}</p> : <p role="status">{message}</p>}
    </section>}
  </InspectTimeline.Provider>;
}

type Point = NativeView['events'][number];
type Lane = NativeView['lanes'][number];
export function LanePlot({ lane, span, length, zoom, selected, choose, offset = 0 }: { offset?: number; lane: Lane; span: number; zoom: number; length: number | null; selected: Point | undefined; choose: (point: Point) => void }) {
  const shapes = useMemo(() => {
    const marks: string[] = [], levels: string[] = [];
    const labels: { at: number; text: string; width: number }[] = [];
    for (const point of lane.points) {
      if (point.at === null) continue;
      const x = (offset + point.at) / span * 1000;
      const fader = Number(point.level);
      if (Number.isFinite(fader)) {
        const y = 28 - Math.min(1, Math.max(0, fader)) * 24;
        levels.push(x + ',' + y);
        marks.push('M' + x + ' ' + (y - 2) + 'v4');
      } else {
        marks.push('M' + x + ' 5v22');
        const previous = labels.at(-1);
        if (previous) previous.width = Math.min(previous.width, x - previous.at);
        if (x < 1000) labels.push({ at: x, text: point.name || point.action, width: 1000 - x });
      }
    }
    return { marks: marks.join(' '), levels: levels.join(' '), labels: labels.filter(label => label.width * zoom >= 55) };
  }, [lane, span, zoom, offset]);
  const label = [lane.id, lane.executor, lane.sub?.attributes.fader_command, lane.muted && '静音'].filter(Boolean).join(' · ');
  return <div className="ma2-native-lane">
    <div title={lane.track.executorName ?? label}>{label}<small>{lane.track.executorName || '—'} · {lane.points.length} 个事件</small></div>
    <button type="button" disabled={!lane.points.length} aria-label={`轨道 ${label}，定位事件`} onClick={event => {
      const rect = event.currentTarget.getBoundingClientRect();
      const tick = event.detail ? (event.clientX - rect.left) / rect.width * span - offset : 0;
      const distance = (point: Point) => Math.abs((point.at ?? Infinity) - tick);
      choose(lane.points.reduce((best, point) => distance(point) < distance(best) ? point : best));
    }}>
      <svg viewBox="0 0 1000 32" preserveAspectRatio="none" aria-hidden="true">
        <polyline vectorEffect="non-scaling-stroke" points={shapes.levels} fill="none" stroke="currentColor" />
        <path vectorEffect="non-scaling-stroke" d={shapes.marks} stroke="currentColor" strokeWidth="3" />
      </svg>
      {shapes.labels.map(label => <span key={label.at} style={{ left: label.at / 10 + '%', width: label.width / 10 + '%' }}>{label.text}</span>)}
      {length !== null && length < span && <i className="ma2-native-end" title="控台设定终点" style={{ left: length / span * 100 + '%' }} />}
      {selected?.at != null && <i style={{ left: (offset + selected.at) / span * 100 + '%' }} />}
    </button>
  </div>;
}

function TimelineContents({ entry, rate }: { entry: NativeEntry; rate: MtcFrameRate }) {
  const view = useMemo(() => nativeTimeline(entry, rate), [entry, rate]);
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState<Point | undefined>(view.events[0]);
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const [raw, setRaw] = useState(false);
  const [relative, setRelative] = useState(true);
  const chart = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const span = Math.max(1, view.end);
  const pageSize = 100;
  const results = useMemo(() => {
    const term = query.trim().toLowerCase();
    return term ? view.events.filter(point => [point.id, point.action, point.executor, point.name, point.relative, point.absolute].join(' ').toLowerCase().includes(term)) : view.events;
  }, [view, query]);
  const pageCount = Math.max(1, Math.ceil(results.length / pageSize));
  function fromChart(point: Point) {
    setSelected(point); setQuery('');
    setPage(Math.floor(view.events.indexOf(point) / pageSize));
    requestAnimationFrame(() => list.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'nearest' }));
  }
  function fromList(point: Point) {
    setSelected(point);
    const pos = view.lanes.findIndex(lane => lane.id === point.id);
    const lane = chart.current?.querySelectorAll('.ma2-native-lane button')[pos];
    if (!lane || !chart.current) return;
    lane.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (point.at !== null) chart.current.scrollLeft = lane.clientWidth * point.at / span - chart.current.clientWidth / 2 + (lane.previousElementSibling?.clientWidth ?? 0) / 2;
  }
  const label = (tick: number) => nativeClock(relative ? tick : view.start === null ? null : tick + view.start, rate);
  return <>
    <div className="ma2-native-tools">
      <span>{entry.slot || '未指定时码槽'} · {entry.frameFormat || '帧率未知'} · 起点 {nativeClock(view.start, rate)} · 设定时长 {nativeClock(view.length, rate)} · {entry.nativeTimeline?.tracks.length} 轨 · {view.events.length} 个事件</span>
      <Button size="sm" variant="secondary" onClick={() => setRaw(!raw)}>{raw ? '返回时间轴' : '查看控台原文'}</Button>
    </div>
    {entry.error && <p role="alert">部分内容没有确认。{entry.error}</p>}
    {raw ? <pre>{entry.sourceXml}</pre> : <div className="ma2-timeline-split">
      <div className="ma2-timeline-column">
      <div className="ma2-native-tools">
        <Select width="auto" aria-label="时间轴读数" value={relative ? 'relative' : 'absolute'} onChange={e => setRelative(e.target.value === 'relative')}>
          <option value="relative">相对时间</option><option value="absolute">绝对时间码</option>
        </Select>
        <Select width="auto" aria-label="时间轴缩放" value={zoom} onChange={e => setZoom(Number(e.target.value))}>
          {[1, 2, 4, 8, 16, 32].map(n => <option key={n} value={n}>{n === 1 ? '显示全长' : n + ' 倍'}</option>)}
        </Select>
        <span>按工程帧率 {rate} 显示 · 点轨道定位事件{view.length !== null && view.end > view.length && ' · 红虚线为设定终点，线后仍有事件'}</span>
      </div>
      <div className="ma2-native-chart" ref={chart}>
        <div style={{ width: zoom * 100 + '%' }}>
          <div className="ma2-native-ruler"><span>轨道 · 执行器</span>
            <div>{Array.from({ length: 6 * zoom + 1 }, (_, i) => <span key={i}>{label(i * span / (6 * zoom))}</span>)}</div>
          </div>
          {view.lanes.map(lane => <LanePlot key={lane.id} lane={lane} span={span} zoom={zoom} length={view.length} selected={selected} choose={fromChart} />)}
          {!view.lanes.length && <p>这条时间线没有轨道。</p>}
        </div>
      </div>
      </div>
      <div className="ma2-timeline-column">
      <div className="ma2-native-tools">
        <TextInput type="search" width="auto" aria-label="搜索事件" placeholder="搜索 Cue、动作或时间" value={query} onChange={event => {
          setQuery(event.target.value); setPage(0); setSelected(undefined); list.current?.scrollTo(0, 0);
        }} />
        <span>{results.length} 个事件 · 第 {page + 1} / {pageCount} 页</span>
        <Button size="sm" variant="secondary" disabled={!page} onClick={() => { setPage(page - 1); list.current?.scrollTo(0, 0); }}>上一页</Button>
        <Button size="sm" variant="secondary" disabled={page + 1 >= pageCount} onClick={() => { setPage(page + 1); list.current?.scrollTo(0, 0); }}>下一页</Button>
      </div>
      <div className="ma2-native-events" ref={list} aria-label="全部事件">
        {results.slice(page * pageSize, page * pageSize + pageSize).map(point =>
          <button key={point.event.path} title={[point.relative, point.absolute, point.executor, point.action, point.name].join(' · ')} aria-pressed={selected === point} onClick={() => fromList(point)}>
            <span>{point.relative === '—' ? point.event.attributes.time : point.relative}</span><span>{point.absolute}</span><span>{point.id}</span><span>{point.executor || '—'}</span>
            <span>{point.action}{point.beyond && ' · 超出时长'}</span><span>{point.name || '—'}</span>
          </button>)}
        {!results.length && <p>{query ? '没有符合条件的事件' : '没有录制事件'}</p>}
      </div>
      {selected && <p className="ma2-native-fields">轨道 {selected.id} · {selected.relative} · {selected.action}　{selected.name}　{selected.at === null ? '时间无法识别' : `控台位置 ${selected.at} 帧（每秒 30 帧）`}</p>}
      </div>
    </div>}
  </>;
}
