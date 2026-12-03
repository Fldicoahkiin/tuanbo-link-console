import './pixel-track.css';
import { useEffect, useRef, useState } from 'react';
import { pixelCueAt, renderPixelFrame, setPixelTrackCommand } from '@tb/core/link';
import type { PixelCue, PixelTrack, RundownItem } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { Button } from '../ui';
import type { EditorPlayhead } from './editor-playhead';
import { PixelOutputSettings } from './PixelOutputSettings';
import { MadrixStorageFile, type LampColor } from './madrix-storage-file';

const emptyTrack: PixelTrack = { width: 32, height: 8, cues: [] };
const effects = { solid: '固定颜色', gradient: '渐变', chase: '追光' };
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
    <PixelPreview track={track} playhead={playhead} />
    <span>节目灯箱 · {track.cues.length} 个片段</span>
    <Button onClick={() => {
      const startMs = Math.round(playhead.read());
      const cue: PixelCue = { id: crypto.randomUUID(), name: '灯箱', startMs, durationMs: 1000,
        effect: 'solid', color: fileColor || '#3377ff', secondColor: '#000000', periodMs: 1000 };
      commit([...track.cues, cue], track.width, track.height, cue.id);
    }}>在播放头添加片段</Button>
    {current ? <form key={JSON.stringify([current, track.width, track.height])} onSubmit={event => {
      event.preventDefault(); const data = new FormData(event.currentTarget);
      const cue = { ...current, name: textValue(data, 'name'), startMs: Number(data.get('start')), durationMs: Number(data.get('duration')),
        effect: textValue(data, 'effect') as PixelCue['effect'], color: textValue(data, 'color'), secondColor: textValue(data, 'second'), periodMs: Number(data.get('period')) };
      commit(track.cues.map(old => old.id === current.id ? cue : old), Number(data.get('width')), Number(data.get('height')), cue.id);
    }}>
      <div><Button type="button" disabled={!selected} onClick={() => setIndex(selected - 1)}>上一段</Button> {selected + 1} / {track.cues.length} <Button type="button" disabled={selected + 1 >= track.cues.length} onClick={() => setIndex(selected + 1)}>下一段</Button></div>
      <label>片段名称<input required name="name" defaultValue={current.name} /></label>
      <label>开始（毫秒）<input required name="start" type="number" min="0" defaultValue={current.startMs} /></label>
      <label>时长（毫秒）<input required name="duration" type="number" min="1" defaultValue={current.durationMs} /></label>
      <label>效果<select aria-label="效果" name="effect" defaultValue={current.effect}>{Object.entries(effects).map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
      <label>主色<input ref={primaryInput} name="color" type="color" defaultValue={current.color} /></label>
      <label>副色<input name="second" type="color" defaultValue={current.secondColor} /></label>
      <label>追光周期（毫秒）<input name="period" type="number" required min="100" max="600000" defaultValue={current.periodMs} /></label>
      <label>灯箱宽（像素）<input name="width" type="number" required min="1" max="512" defaultValue={track.width} /></label>
      <label>灯箱高（像素）<input name="height" type="number" required min="1" max="512" defaultValue={track.height} /></label>
      <Button type="submit">应用修改</Button> <Button type="button" onClick={() => commit(track.cues.filter(cue => cue.id !== current.id), track.width, track.height)}>移除片段</Button>
    </form> : null}
    {error ? <p role="alert">{error}</p> : null}
    <PixelOutputSettings />
    <details><summary>素材文件</summary><StorageColors onColor={color => { setFileColor(color); if (primaryInput.current) primaryInput.current.value = color; }} /><Button onClick={onFile}>编辑 Cue List CSV</Button></details>
  </section>;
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
      <label>灯色<input type="color" value={colorHex(entry.color)} onChange={e => {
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
