import './pixel-track.css';
import { useEffect, useRef, useState } from 'react';
import { pixelCueAt, renderPixelFrame, setPixelTrackCommand } from '@tb/core/link';
import type { PixelCue, PixelTrack, RundownItem } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react';
import { Button, IconButton, Select, TextInput } from '../ui';
import type { EditorPlayhead } from './editor-playhead';
import { PixelOutputSettings } from './PixelOutputSettings';
import { MadrixStorageFile, type LampColor } from './madrix-storage-file';

const emptyTrack: PixelTrack = { width: 32, height: 8, cues: [] };
const effects = { solid: '固定颜色', gradient: '渐变', chase: '追光' };
const presets = [
  { name: '静蓝', effect: 'solid', color: '#3377ff', secondColor: '#000000', periodMs: 1000 },
  { name: '暖白', effect: 'solid', color: '#ffd7a6', secondColor: '#000000', periodMs: 1000 },
  { name: '蓝紫渐变', effect: 'gradient', color: '#367dff', secondColor: '#ab57ec', periodMs: 1000 },
  { name: '琥珀渐变', effect: 'gradient', color: '#ffb84f', secondColor: '#a52c50', periodMs: 1000 },
  { name: '青蓝追光', effect: 'chase', color: '#52e4d5', secondColor: '#183e88', periodMs: 1800 }
] satisfies Pick<PixelCue, 'name' | 'effect' | 'color' | 'secondColor' | 'periodMs'>[];

function textValue(data: FormData, key: string): string {
  const value = data.get(key);
  return typeof value === 'string' ? value : '';
}
function colorHex(color: LampColor): string {
  return '#' + [color.r, color.g, color.b].map(value => value.toString(16).padStart(2, '0')).join('');
}
function PixelPreview({ track, playhead }: { track: PixelTrack; playhead: EditorPlayhead }): JSX.Element {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = ref.current?.getContext('2d', { alpha: false });
    if (!ctx) return;
    const image = ctx.createImageData(track.width, track.height);
    let last: PixelCue | null | undefined, frame = -1;
    const paint = (ms: number) => {
      const cue = pixelCueAt(track, ms), nextFrame = Math.floor(ms * 30 / 1000);
      if (cue === last && (cue?.effect !== 'chase' || frame === nextFrame)) return;
      renderPixelFrame(track, cue, ms, image.data); ctx.putImageData(image, 0, 0); last = cue; frame = nextFrame;
    };
    paint(playhead.read()); return playhead.subscribeFrame(paint);
  }, [track, playhead]);
  return <canvas className="pixel-track-preview" ref={ref} width={track.width} height={track.height} aria-label="灯箱画面预览" role="img" />;
}

export function PixelTrackEditor({ item, playhead, onFile }: { item: RundownItem; playhead: EditorPlayhead; onFile: () => void }): JSX.Element {
  const track = item.pixelTrack ?? emptyTrack;
  const [index, setIndex] = useState(0);
  const selected = Math.max(0, Math.min(index, track.cues.length - 1));
  const current = track.cues[selected];
  const [error, setError] = useState('');
  const execute = useDocumentStore(state => state.execute);
  const [presetIndex, setPresetIndex] = useState(0);
  const preset = presets[presetIndex]!;
  const [fileColor, setFileColor] = useState('');
  const primaryInput = useRef<HTMLInputElement>(null);
  const commit = (cues: PixelCue[], width: number, height: number, id?: string) => {
    try {
      const sorted = cues.slice().sort((a, b) => a.startMs - b.startMs);
      execute(setPixelTrackCommand(item.id, { width, height, cues: sorted }));
      setIndex(id ? sorted.findIndex(cue => cue.id === id) : Math.max(0, Math.min(index, sorted.length - 1))); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  };
  return <section className="pixel-track-editor" aria-label="灯箱编排">
    <figure className="pixel-monitor">
      <PixelPreview track={track} playhead={playhead} />
      <figcaption><span>灯箱预览</span><span>{track.width} × {track.height}</span></figcaption>
    </figure>
    <div className="pixel-preset-tools">
      <label>灯效预设<Select aria-label="灯效预设" value={presetIndex} onChange={event => { setPresetIndex(Number(event.currentTarget.value)); setFileColor(''); }}>
        {presets.map((entry, i) => <option key={entry.name} value={i}>{entry.name}</option>)}
      </Select></label>
      <Button variant="secondary" size="sm" icon={Plus} onClick={() => {
        const startMs = Math.round(playhead.read());
        if (pixelCueAt(track, startMs)) { setError('播放头已有灯箱片段。请移到空白位置再添加。'); return; }
        const cue: PixelCue = { ...preset, id: crypto.randomUUID(), startMs, durationMs: 1000, color: fileColor || preset.color };
        commit([...track.cues, cue], track.width, track.height, cue.id);
      }}>在播放头添加片段</Button>
      {error ? <p role="alert">{error}</p> : null}
    </div>
    {current ? <>
      <div className="pixel-cue-navigation">
        <span>片段 {selected + 1} / {track.cues.length}</span>
        <IconButton label="上一段" icon={ChevronLeft} size="sm" disabled={!selected} onClick={() => setIndex(selected - 1)} />
        <IconButton label="下一段" icon={ChevronRight} size="sm" disabled={selected + 1 >= track.cues.length} onClick={() => setIndex(selected + 1)} />
      </div>
      <form key={JSON.stringify(current)} onSubmit={event => {
        event.preventDefault(); const data = new FormData(event.currentTarget);
        const cue = { ...current, name: textValue(data, 'name'), startMs: Number(data.get('start')), durationMs: Number(data.get('duration')),
          effect: textValue(data, 'effect') as PixelCue['effect'], color: textValue(data, 'color'), secondColor: textValue(data, 'second'), periodMs: data.has('period') ? Number(data.get('period')) : current.periodMs };
        commit(track.cues.map(old => old.id === current.id ? cue : old), track.width, track.height, cue.id);
      }}>
        <label>片段名称<TextInput required name="name" defaultValue={current.name} /></label>
        <label>开始（毫秒）<TextInput required name="start" type="number" min="0" defaultValue={current.startMs} /></label>
        <label>时长（毫秒）<TextInput required name="duration" type="number" min="1" defaultValue={current.durationMs} /></label>
        <EffectFields cue={current} primaryInput={primaryInput} />
        <div className="pixel-edit-actions">
          <Button type="submit" variant="secondary" size="sm">应用修改</Button>
          <IconButton type="button" label="移除片段" icon={Trash2} size="sm" onClick={() => commit(track.cues.filter(cue => cue.id !== current.id), track.width, track.height)} />
        </div>
      </form>
    </> : null}
    <details><summary>灯箱尺寸</summary>
      <form key={track.width + 'x' + track.height} onSubmit={event => {
        event.preventDefault(); const data = new FormData(event.currentTarget);
        commit(track.cues, Number(data.get('width')), Number(data.get('height')));
      }}>
        <label>宽（像素）<TextInput name="width" type="number" required min="1" max="512" defaultValue={track.width} /></label>
        <label>高（像素）<TextInput name="height" type="number" required min="1" max="512" defaultValue={track.height} /></label>
        <Button type="submit" variant="secondary" size="sm">应用尺寸</Button>
      </form>
    </details>
    <PixelOutputSettings />
    <details><summary>素材文件</summary><StorageColors onColor={color => { setFileColor(color); if (primaryInput.current) primaryInput.current.value = color; }} /><Button onClick={onFile}>编辑 Cue List CSV</Button></details>
  </section>;
}

function EffectFields({ cue, primaryInput }: { cue: PixelCue; primaryInput: React.RefObject<HTMLInputElement> }): JSX.Element {
  const [effect, setEffect] = useState(cue.effect);
  return <>
    <label>效果<Select aria-label="效果" name="effect" value={effect} onChange={event => setEffect(event.currentTarget.value as PixelCue['effect'])}>
      {Object.entries(effects).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
    </Select></label>
    <label>主色<TextInput ref={primaryInput} name="color" type="color" defaultValue={cue.color} /></label>
    <label hidden={effect === 'solid'}>副色<TextInput name="second" type="color" defaultValue={cue.secondColor} /></label>
    <label hidden={effect !== 'chase'}>周期（毫秒）<TextInput name="period" type="number" required={effect === 'chase'} disabled={effect !== 'chase'} min="100" max="600000" defaultValue={cue.periodMs} /></label>
  </>;
}

function StorageColors({ onColor }: { onColor: (color: string) => void }): JSX.Element {
  const [asset, setAsset] = useState<MadrixStorageFile | null>(null);
  const [name, setName] = useState(''), [index, setIndex] = useState(0), [, setRevision] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const entry = asset?.count ? asset.color(index) : null;
  async function openFile(file: File): Promise<void> {
    setBusy(true); setError('');
    try {
      const next = await MadrixStorageFile.open(file, /\.mspz$/i.test(file.name));
      setAsset(next); setIndex(0); setName(file.name);
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }
  async function exportFile(): Promise<void> {
    if (!asset) return;
    setBusy(true); setError('');
    try {
      const url = URL.createObjectURL(await asset.export());
      const link = document.createElement('a');
      link.href = url; link.download = name; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (reason) { setError(String(reason)); } finally { setBusy(false); }
  }
  return <div><label>灯效素材<input aria-label="打开灯效素材" type="file" disabled={busy} accept=".mspx,.mspz" onChange={e => {
    const file = e.currentTarget.files?.[0]; e.currentTarget.value = '';
    if (file) void openFile(file);
  }} /></label>
    {asset ? <span>{name} · {asset.count} 个可编辑灯色</span> : null}
    {entry && asset ? <div>
      <div>{entry.effect} · {index + 1} / {asset.count}</div>
      <Button disabled={!index} onClick={() => setIndex(index - 1)}>上一灯色</Button>
      <Button disabled={index + 1 >= asset.count} onClick={() => setIndex(index + 1)}>下一灯色</Button>
      <label>灯色<TextInput type="color" value={colorHex(entry.color)} onChange={e => {
        const rgb = parseInt(e.currentTarget.value.slice(1), 16);
        asset.change(index, { ...entry.color, r: rgb >>> 16, g: rgb >>> 8 & 255, b: rgb & 255 });
        setRevision(n => n + 1);
      }} /></label>
      <Button onClick={() => onColor(colorHex(entry.color))}>用作片段主色</Button>
      <Button disabled={busy} onClick={() => void exportFile()}>导出灯效副本</Button>
    </div> : null}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}
