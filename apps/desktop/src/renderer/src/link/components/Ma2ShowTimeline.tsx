import { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { Ma2Catalog, MtcFrameRate } from '@tb/schema';
import { Button, Select, TextInput } from '../ui';
import { nativeClock } from '../view-models/ma2-native-timeline';
import { showTimeline, type ShowTimeline } from '../view-models/ma2-show-timeline';
import { LanePlot, Ma2NativeTimeline } from './Ma2NativeTimeline';
import './ma2-show-timeline.css';

type Row = ShowTimeline['rows'][number];
type Point = Row['events'][number];
type Selection = { row: Row; point?: Point | undefined };

export function Ma2ShowTimeline({ catalog, rate, onMove, onDelete }: { catalog: Ma2Catalog; rate: MtcFrameRate; onMove?: ((target: number) => void) | undefined; onDelete?: ((target: number) => void) | undefined }) {
  const model = useMemo(() => showTimeline(catalog, rate), [catalog, rate]);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [expanded, setExpanded] = useState(new Set<number>());
  const [query, setQuery] = useState('');
  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState(0);
  const [only, setOnly] = useState(false);
  const chart = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const rows = model.rows;
  const term = query.toLowerCase().trim();
  const matches = useMemo(() => {
    if (!term) return { rows, events: model.events };
    const ids = new Set(rows.filter(row => [row.target, row.name, row.slot, nativeClock(row.start, rate)].join(' ').toLowerCase().includes(term)).map(row => row.target));
    const events = model.events.filter(({ row, point }) => ids.has(row.target) ||
      [point.name, point.executor, point.action, point.absolute].join(' ').toLowerCase().includes(term));
    for (const event of events) ids.add(event.row.target);
    return { rows: rows.filter(row => ids.has(row.target)), events };
  }, [term, rows, model.events, rate]);
  const focus = selected?.row;
  const events = only && focus ? matches.events.filter(event => event.row === focus) : matches.events;
  const pageSize = 100;
  const pages = Math.max(1, Math.ceil(events.length / pageSize));
  const clock = (tick: number | null) => nativeClock(tick, rate);
  const allOpen = matches.rows.length > 0 && matches.rows.every(row => expanded.has(row.target));
  const changePage = (value: number) => { setPage(value); list.current?.scrollTo(0, 0); };
  function centerOn(row: Row, point?: Point) {
    const host = chart.current;
    const lane = host?.querySelector<HTMLElement>(`[data-timecode="${row.target}"]`);
    if (!host || !lane) return;
    const rect = lane.getBoundingClientRect(), box = host.getBoundingClientRect();
    const label = lane.querySelector<HTMLElement>('.ma2-show-row button')?.offsetWidth ?? 0;
    host.scrollTop += rect.top - box.top - Math.max(40, host.clientHeight * 0.32);
    if (row.start !== null) host.scrollLeft = (row.start + (point?.at ?? 0)) / model.span * (rect.width - label) - (host.clientWidth - label) * 0.35;
  }
  function select(row: Row, point?: Point) {
    setSelected({ row, point });
    const relevant = only ? matches.events.filter(event => event.row === row) : matches.events;
    const index = relevant.findIndex(value => value.row === row && (!point || value.point === point));
    changePage(Math.max(0, Math.floor(index / pageSize)));
    if (index >= 0) requestAnimationFrame(() => {
      const button = list.current?.querySelectorAll('button')[index % pageSize];
      if (button && list.current) list.current.scrollTop += button.getBoundingClientRect().top - list.current.getBoundingClientRect().top - button.clientHeight * 2;
    });
  }
  function scale(value: number) {
    setZoom(value);
    requestAnimationFrame(() => { if (focus) centerOn(focus, selected?.point); });
  }
  function toggle(row: Row) {
    const next = new Set(expanded);
    if (next.has(row.target)) next.delete(row.target); else next.add(row.target);
    setExpanded(next); select(row);
  }
  return <>
    {(catalog.incomplete || catalog.sourceUnverified) && <p role="alert">{catalog.incomplete || '目录没有确认，请重新扫描'}</p>}
    <div className="ma2-timeline-split ma2-show">
    <div className="ma2-timeline-column">
    <div className="ma2-native-tools">
      <TextInput type="search" width="auto" value={query} aria-label="搜索总时间轴" placeholder="时间线、时码、执行器或 Cue" onChange={event => {
        setQuery(event.target.value); changePage(0); setSelected(null); setOnly(false); chart.current?.scrollTo(0, 0);
      }} />
      <span>{matches.rows.length} / {rows.length} 条 · {matches.events.length} 个事件 · {rows.filter(row => row.overlap).length} 条时段重叠
        {rows.some(row => row.issue) && ` · ${rows.filter(row => row.issue).length} 条没读全`}</span>
      <Button variant="secondary" size="sm" onClick={() => setExpanded(new Set(allOpen ? [] : matches.rows.map(row => row.target)))}>{allOpen ? '收起全部轨道' : '展开全部轨道'}</Button>
      <Select width="auto" aria-label="总时间轴缩放" value={zoom} onChange={event => scale(Number(event.target.value))}>
        {[1, 2, 4, 8, 16, 32, 64, 128].map(n => <option key={n} value={n}>{n === 1 ? '显示全长' : n + ' 倍'}</option>)}
      </Select>
    </div>
    <div className="ma2-show-map" aria-label="全场分布">
      <span>全场 · {clock(model.span)}</span>
      <div>{matches.rows.map(row => row.start === null ? null : <button key={row.target} type="button"
        aria-label={`跳到 #${row.target} ${row.name}`} title={`#${row.target} ${row.name} · ${clock(row.start)}`}
        aria-pressed={row === focus} data-overlap={row.overlap} data-internal={row.internal === true}
        style={{ left: row.start * 100 / model.span + '%', width: ((row.end ?? row.start) - row.start) * 100 / model.span + '%' }}
        onClick={() => { select(row); centerOn(row); }} />)}</div>
    </div>
    <div className="ma2-native-chart ma2-show-chart" ref={chart} aria-label="全部控台时间线">
      <div style={{ width: zoom * 100 + '%' }}>
        <div className="ma2-native-ruler"><span>MTC · 时间线 / 执行器</span><div>
          {Array.from({ length: zoom * 6 + 1 }, (_, i) => <span key={i}>{clock(i / (zoom * 6) * model.span)}</span>)}
        </div></div>
        {matches.rows.map(row => {
          const open = expanded.has(row.target);
          const Icon = open ? ChevronDown : ChevronRight;
          const start = row.start;
          const chosen = focus === row;
          const label = [row.name || '未命名', row.internal && '选曲辅助', row.overlap && '重叠'].filter(Boolean).join(' · ');
          return <div key={row.target} data-timecode={row.target} data-chosen={chosen}>
            <div className="ma2-show-row">
              <button type="button" title={label} aria-label={`#${row.target} ${label}`} aria-expanded={open} onClick={() => toggle(row)}>
                <Icon size={16} strokeWidth={1.5} /><span>#{row.target}　{label}<small>{clock(start)} · {row.issue || `${row.count ?? 0} 个事件`}{row.slot && ' · ' + row.slot}</small></span>
              </button>
              <button type="button" className="ma2-show-strip" aria-label={`定位时间线 ${row.target}`} onClick={event => {
                if (start === null || !event.detail || !row.events.length) { select(row); return; }
                const rect = event.currentTarget.getBoundingClientRect();
                const at = (event.clientX - rect.left) / rect.width * model.span - start;
                const distance = (point: Point) => Math.abs((point.at ?? Infinity) - at);
                select(row, row.events.reduce((best, point) => distance(point) < distance(best) ? point : best));
              }}>
                {start !== null && <span className="ma2-show-span" data-overlap={row.overlap} title={`${label} · ${clock(start)} — ${clock(row.end)}`}
                  style={{ left: start * 100 / model.span + '%', width: ((row.end ?? start) - start) * 100 / model.span + '%' }} />}
                {start !== null && <svg viewBox="0 0 1000 32" preserveAspectRatio="none" aria-hidden="true"><path vectorEffect="non-scaling-stroke" stroke="currentColor" strokeWidth="1.5" d={row.events.map(point =>
                  point.at === null ? '' : 'M' + ((start + point.at) / model.span * 1000) + ' 8v16').join(' ')} /></svg>}
              </button>
            </div>
            {open && start !== null && row.view?.lanes.map(lane => <LanePlot key={lane.id} lane={lane} span={model.span} offset={start} length={null} zoom={zoom}
              selected={chosen ? selected?.point : undefined} choose={point => select(row, point)} />)}
          </div>;
        })}
        {!matches.rows.length && <p>{rows.length ? '没有符合条件的时间线' : '没有读到时间线'}</p>}
      </div>
    </div>
    <div className="ma2-native-tools">
      <span>{focus ? `#${focus.target} ${focus.name} · ${clock(focus.start)} — ${clock(focus.end)}${focus.known ? '' : '（未读到设定时长）'} ${focus.issue}` : '按绝对时间码排列 · 点名称展开轨道，点时间段定位事件'}</span>
      {focus && !focus.internal && <Button size="sm" variant="secondary" disabled={!onMove || focus.start === null || Boolean(focus.issue)}
        onClick={() => onMove?.(focus.target)}>修改 MTC 起始码</Button>}
      {focus && !focus.internal && <Button size="sm" variant="ghost" disabled={!onDelete || Boolean(focus.issue)}
        title={onDelete ? '备份后删除这一条时间线' : '请先扫描全部并等待控台读取完成'} onClick={() => onDelete?.(focus.target)}>删除时间线</Button>}
      {focus && <><Ma2NativeTimeline key={focus.target} target={focus.target} directory={catalog.directory} />
        <Button size="sm" variant="secondary" aria-pressed={only} onClick={() => { setOnly(!only); changePage(0); }}>{only ? '显示全部事件' : '只看这条的事件'}</Button></>}
    </div>
    </div>
    <div className="ma2-timeline-column">
    <div className="ma2-native-tools">
      <span>{only && focus ? '#' + focus.target + ' 事件' : '全场事件'}</span>
      <Button size="sm" variant="secondary" disabled={page === 0} onClick={() => changePage(page - 1)}>上一页</Button>
      <span>{page + 1} / {pages}</span>
      <Button size="sm" variant="secondary" disabled={page + 1 >= pages} onClick={() => changePage(page + 1)}>下一页</Button>
    </div>
    <div className="ma2-native-events ma2-show-events" ref={list} aria-label="全场事件">
      {events.slice(page * pageSize, (page + 1) * pageSize).map(({ point, row, tick }) =>
        <button key={row.target + ':' + point.event.path} title={[clock(tick), row.name, point.executor, point.action, point.name].join(' · ')} aria-pressed={selected?.point === point} onClick={() => {
          setSelected({ row, point }); setExpanded(new Set(expanded).add(row.target)); requestAnimationFrame(() => centerOn(row, point));
        }}><span>{clock(tick)}</span><span>#{row.target} {row.name}</span><span>{point.id}</span><span>{point.executor || '—'}</span>
          <span>{point.action}</span><span>{point.name || '—'}</span></button>)}
      {!events.length && <p>没有可显示的事件</p>}
    </div>
    </div>
    </div>
  </>;
}
