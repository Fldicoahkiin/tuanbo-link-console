import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { suggestMa2TimelineStart, checkMa2TimelineStart, formatMtcStart, ma2MtcGapTicks, parseMtcStart } from '@tb/core/link';
import type { LinkProject, Ma2TimecodeRanges } from '@tb/schema';
import { type TimelineOverview, changeMa2TimelineProperties, readMa2EditingRanges } from '../runtime/ma2-timeline-actions';
import { ma2TimelineRows, type Ma2TimelineRow } from '../view-models/ma2-timeline-list';
import { Button, Dialog, Field, Select, TextInput } from '../ui';
import '../ma2-cached-browser.css';

type Props = { overview?: TimelineOverview; itemId?: string | null | undefined; project: LinkProject; targets: readonly number[]; onClose: () => void; onSaved: (message: string, warning?: string) => void };
type RangeRead = { state: 'loading' } | { state: 'failed'; reason: string } | { state: 'ready'; ranges: Ma2TimecodeRanges };
const reasonOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

export function Ma2TimelineProperties({ overview, itemId, project, targets, onClose, onSaved }: Props): JSX.Element {
  const [target, setTarget] = useState(targets[0]!);
  const [reading, setReading] = useState<RangeRead>({ state: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const rows = useMemo(() => ma2TimelineRows(project), [project]);
  const conflict = targets.length > 1;
  function refresh(): void { setReading({ state: 'loading' }); setAttempt(value => value + 1); }
  useEffect(() => {
    let active = true;
    void readMa2EditingRanges(conflict, overview).then(ranges => {
      if (active) setReading({ state: 'ready', ranges });
    }, error => {
      if (active) setReading({ state: 'failed', reason: reasonOf(error) });
    });
    return () => { active = false; };
  }, [attempt, conflict, overview]);
  const observed = (overview || conflict) && reading.state === 'ready' ? reading.ranges.entries.find(entry => entry.target === target) : undefined;
  const cached = overview?.catalog.entries.find(entry => entry.target === target);
  const row = cached ? { target, name: cached.name, startMs: Math.round(Number(cached.offset) * 1000 / 30) } : observed ? { target, name: observed.name, startMs: Number(observed.offset) * 1000 / 30 } : rows.find(value => value.target === target);
  return <Dialog title={overview ? '调整 MTC 起始码' : conflict ? '调整冲突的 MTC 起始码' : '修改时间线'}
    description={overview ? `Timecode ${target} · ${row?.name || '未命名'}。移动整条时间线，保留各个 Cue 的相对位置。` : conflict ? `Timecode ${targets.join(' 和 ')} 需要留出停码间隔。选择要移动的时间线，输入新的起始码。` : `Timecode ${target} · 修改名称和起始码`}
    onClose={() => { if (!busy) onClose(); }}>
    {conflict ? <Field label="要移动的时间线" stacked>{props => <Select {...props} value={target} disabled={busy} onChange={event => setTarget(Number(event.target.value))}>
      {targets.map(number => <option key={number} value={number}>Timecode {number} · {rows.find(value => value.target === number)?.name || '未命名'}</option>)}
    </Select>}</Field> : null}
    {row ? <MtcForm overview={overview} key={target} project={project} row={row} itemId={itemId} conflict={conflict} reading={reading} refresh={refresh} busy={busy} setBusy={setBusy} onSaved={onSaved} />
      : <p role="status">工程里还没有这条时间线，请在灯光工作台刷新控台时间线。</p>}
  </Dialog>;
}

function MtcForm({ overview, project, row, itemId, conflict, reading, refresh, busy, setBusy, onSaved }: {
  overview?: TimelineOverview | undefined;
  itemId?: string | null | undefined;
  project: LinkProject; row: Pick<Ma2TimelineRow, 'target' | 'name' | 'startMs'>; conflict: boolean; reading: RangeRead; refresh: () => void;
  busy: boolean; setBusy: (value: boolean) => void; onSaved: (message: string, warning?: string) => void;
}): JSX.Element {
  const frameRate = project.timebase.frameRate;
  const moveOnly = conflict || Boolean(overview);
  const suggestion = useMemo(() => {
    if (!moveOnly || reading.state !== 'ready') return null;
    try { return { text: suggestMa2TimelineStart(project, reading.ranges, row.target) }; }
    catch (reason) { return { error: reasonOf(reason) }; }
  }, [moveOnly, reading, project, row.target]);
  const currentMs = row.startMs;
  const current = currentMs === null || !Number.isFinite(currentMs) ? '' : formatMtcStart(currentMs, frameRate);
  const [start, setStart] = useState(conflict ? '' : current);
  const [name, setName] = useState(row.name);
  const [error, setError] = useState('');
  let startMs: number | undefined;
  let valid = false;
  let unavailable = false;
  let hint = '请输入时、分、秒，例如 00:20:00 或 002000。';
  if (start.trim()) {
    try {
      startMs = start === current && currentMs !== null ? currentMs : parseMtcStart(start, frameRate);
      if (reading.state === 'ready') {
        checkMa2TimelineStart(project, reading.ranges, row.target, startMs);
        valid = true;
        hint = '可用，整段时间都空闲。';
      } else {
        hint = reading.state === 'loading' ? '正在读取控台时段…' : `暂时无法确认。 ${reading.reason}`;
      }
    } catch (cause) { unavailable = true; hint = `不可用。 ${reasonOf(cause)}`; }
  }
  const changed = startMs !== undefined && startMs !== currentMs;
  const renameOnly = !moveOnly && !changed && startMs !== undefined && name.trim() !== row.name;
  const canSave = !busy && (moveOnly || Boolean(name.trim())) && (renameOnly || changed && valid);
  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!canSave || startMs === undefined) return;
    setBusy(true); setError('');
    try {
      const result = await changeMa2TimelineProperties(row.target, name || `Timecode ${row.target}`, startMs,
        { overview, ...(changed && reading.state === 'ready' ? { ranges: reading.ranges } : {}), ...(conflict && itemId ? { conflictItemId: itemId } : {}), keepName: moveOnly || name === row.name });
      onSaved(result.message, result.warning);
    } catch (cause) { setError(reasonOf(cause)); refresh(); }
    finally { setBusy(false); }
  }
  return <form className="ma2-timeline-properties" onSubmit={event => void submit(event)}>
    {moveOnly ? <p>当前起始码　{current || '尚未读取'}{reading.state === 'ready' && ` · 两首至少间隔 ${ma2MtcGapTicks(reading.ranges.afterRollSeconds) / 30} 秒`}</p> :
      <Field label="时间线名称" stacked>{props => <TextInput {...props} required disabled={busy} value={name} onChange={event => setName(event.target.value)} />}</Field>}
    <Field label={moveOnly ? '新的 MTC 起始码' : 'MTC 起始码'} stacked help={<span role="status" data-availability={unavailable ? 'unavailable' : valid ? 'available' : undefined}>{hint}</span>}>
      {props => <TextInput {...props} required autoFocus={moveOnly} disabled={busy} aria-invalid={unavailable} placeholder="00:00:00" value={start} onChange={event => { setStart(event.target.value); setError(''); }} />}
    </Field>
    {suggestion?.text && <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => {
      setStart(suggestion.text!); setError('');
    }}>填入空闲起点 {suggestion.text}</Button>}
    {suggestion?.error && <p role="alert">{suggestion.error}</p>}
    {reading.state === 'failed' ? <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={refresh}>重新检查控台时段</Button> : null}
    {error ? <p role="alert">{error}</p> : null}
    <Button type="submit" variant="primary" disabled={!canSave}>{busy ? '正在保存并确认…' : renameOnly ? '保存名称' : '保存修改'}</Button>
  </form>;
}
