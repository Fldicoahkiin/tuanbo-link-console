import { useRef, useState } from 'react';
import type { MtcFrameRate } from '@tb/schema';
import { Button, Dialog } from '../ui';
import { cueFields, MadrixCueFile, type MadrixField } from './madrix-cue-file';

type Values = Record<MadrixField, string>;
function valuesOf(file: MadrixCueFile, row: string[]): Values {
  return { DESCRIPTION: row[file.columns.indexOf('DESCRIPTION')]!, TIMECODE: row[file.columns.indexOf('TIMECODE')]!,
    DURATION: row[file.columns.indexOf('DURATION')]!, STORAGE: row[file.columns.indexOf('STORAGE')]!, PLACE: row[file.columns.indexOf('PLACE')]! };
}

export function MadrixCueEditor({ rate, position, onClose }: { rate: MtcFrameRate; position: () => number; onClose: () => void }): JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<MadrixCueFile | null>(null);
  const [name, setName] = useState('灯箱编排.csv');
  const [index, setIndex] = useState(0);
  const [jump, setJump] = useState('1');
  const [values, setValues] = useState<Values | null>(null);
  const [rowEdited, setRowEdited] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [closing, setClosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const lock = useRef(false);

  async function run(action: () => Promise<void>): Promise<void> {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { lock.current = false; setBusy(false); }
  }
  async function select(source: MadrixCueFile, at: number): Promise<void> {
    const row = source.count ? valuesOf(source, await source.row(at)) : null;
    setIndex(at); setJump(String(at + 1)); setValues(row); setRowEdited(false);
  }
  async function load(blob?: File): Promise<void> {
    const next = blob ? await MadrixCueFile.open(blob) : await MadrixCueFile.create(rate);
    await select(next, 0); setFile(next); setName(blob?.name ?? '灯箱编排.csv');
  }
  async function apply(): Promise<void> {
    if (file && values && rowEdited) { await file.change(index, values); setRowEdited(false); }
  }
  async function go(at: number): Promise<void> {
    if (!file) return;
    if (!Number.isInteger(at) || at < 0 || at >= file.count) throw new Error('请输入列表中的行号');
    await apply(); await select(file, at);
  }
  function close(): void { if (!lock.current) { if (dirty) setClosing(true); else onClose(); } }
  return <Dialog title="MADRIX 灯箱编排" size="md" onClose={close}
    description="读写 MADRIX 5 的 Cue List 文件，保留原列表中的素材位置。新文件采用本节目的 MIDI 时间码。"
    actions={closing ? <><Button onClick={() => setClosing(false)}>继续编辑</Button><Button variant="danger" onClick={onClose}>关闭并丢弃当前副本</Button></>
      : <><Button onClick={close} disabled={busy}>关闭</Button>
        <Button variant="primary" disabled={!file || busy} onClick={() => void run(async () => {
          if (!file) return;
          await apply();
          const url = URL.createObjectURL(file.export());
          const link = document.createElement('a'); link.href = url; link.download = name; link.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        })}>导出 CSV 副本</Button></>}>
    <input type="file" hidden ref={input} accept=".csv" onChange={event => {
      const selected = event.currentTarget.files?.[0]; event.currentTarget.value = '';
      if (selected) void run(() => load(selected));
    }} />
    {!file ? <><Button disabled={busy} onClick={() => input.current?.click()}>打开 Cue List CSV</Button>
      <Button disabled={busy} onClick={() => void run(() => load())}>新建时间码列表</Button></> :
      <fieldset disabled={busy || closing}>
        <legend>{name} · {file.count} 个灯效</legend>
        {values ? <>
          <label>行号 <input type="number" min="1" max={file.count} value={jump} onChange={e => setJump(e.currentTarget.value)} /></label>
          <Button onClick={() => void run(() => go(Number(jump) - 1))}>跳转</Button>
          <Button disabled={index === 0} onClick={() => void run(() => go(index - 1))}>上一条</Button>
          <Button disabled={index + 1 >= file.count} onClick={() => void run(() => go(index + 1))}>下一条</Button>
          {cueFields.map(([key, label]) => <p key={key}><label>{label} <input value={values[key]} onChange={event => {
            setValues({ ...values, [key]: event.currentTarget.value }); setRowEdited(true); setDirty(true);
          }} /></label></p>)}
        </> : null}
        <Button onClick={() => void run(async () => {
          await apply(); await file.append(Math.round(position())); setDirty(true); await select(file, file.count - 1);
        })}>在播放头添加灯效</Button>
      </fieldset>}
    {error ? <p role="alert">{error}</p> : null}
    {closing ? <p role="alert">关闭后将丢弃窗口里的修改。请确认已经导出所需的副本。</p> : null}
  </Dialog>;
}
