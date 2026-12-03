import './pixel-track.css';
import { createPortal } from 'react-dom';
import { usePixelMaterialDraft } from '../stores/pixel-material-draft';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { emptyPixelTrack, pixelCueAt, pixelTimelinePosition, programTimecodeOrigin, placePixelCue, setPixelTrackCommand } from '@tb/core/link';
import { pixelMaterialSchema, type PixelCue, type PixelMaterial, type RundownItem, type MtcFrameRate } from '@tb/schema';
import { Bookmark, ChevronLeft, ChevronRight, Download, Plus, Trash2 } from 'lucide-react';
import { useDocumentStore } from '../stores/document-store';
import { pixelMaterialLibrary, type MaterialEntry } from '../stores/pixel-material-library';
import { Button, IconButton, TextInput } from '../ui';
import { usePlayheadValue, type EditorPlayhead } from './editor-playhead';
import { PixelOutputSummary } from './PixelOutputSettings';
import { MadrixStorageFile, type LampColor } from './madrix-storage-file';
import { pixelEffects, pixelPresets, importPixelMaterial, loadPixelImage, exportPixelMaterial, materialFromCue } from '../view-models/pixel-materials';
import { PixelPreview } from './PixelPreview';
import { dragPixelMaterial } from './pixel-timeline-actions';
import { PixelLibraryBrowser } from './PixelLibraryBrowser';
import { PixelMaterialFields } from './PixelMaterialFields';

const MadrixCueEditor = lazy(async () => ({ default: (await import('./MadrixCueEditor')).MadrixCueEditor }));
function colorHex(color: LampColor): string {
  return '#' + [color.r, color.g, color.b].map(value => value.toString(16).padStart(2, '0')).join('');
}

type Props = { inspectorHost: HTMLDivElement | null; selectedId: string | null; setSelectedId: (id: string | null) => void; seek: (ms: number) => void; item: RundownItem; playhead: EditorPlayhead; frameRate: MtcFrameRate; mtcPosition: () => number; onOutput: () => void };
export function PixelTrackEditor({ inspectorHost, selectedId, setSelectedId, seek, item, playhead, frameRate, mtcPosition, onOutput }: Props): JSX.Element {
  const track = item.pixelTrack ?? emptyPixelTrack;
  const execute = useDocumentStore(state => state.execute);
  const { offsetMs, notice: timecodeNotice } = useMemo(() => programTimecodeOrigin(item, item.playback?.endMs || item.referenceAudio?.durationMs || 0), [item]);
  const atHead = usePlayheadValue(playhead, ms => pixelCueAt(track, pixelTimelinePosition(ms, frameRate, offsetMs)));
  const current = useMemo(() => track.cues.find(cue => cue.id === selectedId), [track, selectedId]) ?? atHead;
  const selected = current ? track.cues.indexOf(current) : -1;
  const { draft, source, choose, change: editDraft } = usePixelMaterialDraft();
  // A bound clip follows undo/redo; editing its material detaches the working copy.
  useEffect(() => {
    if (!source.startsWith('timeline:')) return;
    if (current) choose(materialFromCue(current), 'timeline:' + current.id);
  }, [source, current, choose]);
  const [audition, setAudition] = useState(!source.startsWith('timeline:'));
  useEffect(() => {
    if (source.startsWith('timeline:')) setAudition(false);
  }, [source, draft]);
  const [entries, setEntries] = useState<MaterialEntry[]>([]);
  const favorite = entries.some(entry => entry.id === source);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => pixelMaterialSchema.safeParse(draft), [draft]);
  useEffect(() => {
    let active = true;
    void pixelMaterialLibrary.list().then(value => { if (active) setEntries(value); }).catch(reason => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, []);
  function change(patch: Partial<PixelMaterial>): void {
    if (source.startsWith('timeline:')) choose({ ...draft, ...patch }, 'draft'); else editDraft(patch);
    setNotice(''); setAudition(true);
  }
  async function run(action: () => Promise<void> | void): Promise<void> {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setBusy(false); }
  }
  function selectMaterial(value: PixelMaterial, key: string): void {
    choose(value, key); setConfirmRemove(false); setAudition(true); setError(''); setNotice('');
  }
  function commit(cues: PixelCue[], width: number, height: number, id?: string): boolean {
    try {
      execute(setPixelTrackCommand(item.id, { width, height, cues }));
      if (id) setSelectedId(id); setError(''); return true;
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return false; }
  }
  function readCue(cue: PixelCue, locate = true): void {
    selectMaterial(materialFromCue(cue), 'timeline:' + cue.id);
    setSelectedId(cue.id); if (locate) seek(cue.startMs); setAudition(false);
  }
  function saveFavorite(copy: boolean): void {
    void run(async () => {
      const key = await pixelMaterialLibrary.save(draft, favorite && !copy ? source : undefined);
      setEntries(await pixelMaterialLibrary.list()); choose(draft, key); setConfirmRemove(false); setNotice('已保存到我的收藏');
    });
  }
  function place(startMs: number, replace?: PixelCue): void {
    if (!parsed.success) return;
    const cue: PixelCue = { ...parsed.data, id: replace?.id ?? crypto.randomUUID(), startMs };
    try {
      const next = placePixelCue(track, cue, replace?.id);
      if (commit(next.cues, next.width, next.height, cue.id)) { setAudition(false); setNotice(replace ? '已更新节目片段' : '已添加到节目'); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  }
  return <><section className="pixel-track-editor pixel-materials" aria-label="灯箱预览与素材">
    <div className="pixel-mode" role="group" aria-label="灯箱预览方式">
      <Button size="sm" variant="ghost" aria-pressed={audition} onClick={() => setAudition(true)}>素材预览</Button>
      <Button size="sm" variant="ghost" aria-pressed={!audition} onClick={() => setAudition(false)}>跟随节目</Button>
    </div>
    <figure className="pixel-monitor" draggable={audition && parsed.success} onDragStart={event => dragPixelMaterial(event, 'draft')}><PixelPreview frameRate={frameRate} offsetMs={offsetMs} track={track} playhead={playhead} material={parsed.success ? parsed.data : null} audition={audition} />
      <figcaption><span>{audition ? draft.name : atHead?.name ?? '播放头处没有灯效'}</span><span>{track.width} × {track.height}</span></figcaption></figure>
    <div className="pixel-primary-actions">
      <Button variant="primary" icon={Plus} disabled={busy || !parsed.success} onClick={() => place(Math.round(playhead.read()))}>在播放头添加片段</Button>
      <IconButton icon={Bookmark} label={favorite ? '更新收藏' : '收藏当前效果'} disabled={busy || !parsed.success} onClick={() => saveFavorite(false)} />
    </div>
    <PixelLibraryBrowser timeline={track.cues} rate={frameRate} selectedId={current?.id} read={readCue} source={source} entries={entries} busy={busy}
      create={() => selectMaterial({ ...pixelPresets[0]!, name: '新灯效' }, 'draft')} open={() => fileInput.current?.click()}
      select={key => {
        if (key.startsWith('preset:')) selectMaterial(pixelPresets[Number(key.slice(7))]!, key);
        else void run(async () => selectMaterial(await pixelMaterialLibrary.load(key), key));
      }} />
    <details className="pixel-file-tools"><summary>素材文件</summary>
      <Button size="sm" variant="secondary" icon={Download} disabled={busy || !parsed.success} onClick={() => void run(() => exportPixelMaterial(draft))}>导出素材</Button>
      {favorite && <>
        <Button size="sm" variant="ghost" disabled={busy || !parsed.success} onClick={() => saveFavorite(true)}>另存收藏</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setConfirmRemove(!confirmRemove)}>移出收藏</Button>
      </>}
      {confirmRemove && favorite && <Button size="sm" variant="danger" disabled={busy} onClick={() => void run(async () => {
        await pixelMaterialLibrary.remove(source); setEntries(await pixelMaterialLibrary.list()); selectMaterial(draft, 'draft');
      })}>确认移出收藏</Button>}
    </details>
      <input hidden type="file" accept=".tblamp,.png,.jpg,.jpeg,.webp" aria-label="导入灯箱素材文件" ref={fileInput} onChange={event => {
        const file = event.currentTarget.files?.[0]; event.currentTarget.value = '';
        if (file) void run(async () => {
          if (/\.(png|jpe?g|webp)$/i.test(file.name)) {
            const image = await loadPixelImage(file, track.width, track.height);
            selectMaterial({ ...pixelPresets[0]!, name: file.name.replace(/\.[^.]+$/, ''), color: '#000000', image }, 'draft');
          } else selectMaterial(await importPixelMaterial(file), 'draft');
        });
      }} />
    {timecodeNotice && <p role="alert">{timecodeNotice}</p>}{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <details><summary>MADRIX 文件</summary><StorageColors onColor={color => change({ color })} /><Button variant="secondary" onClick={() => setFilesOpen(true)}>编辑 Cue List CSV</Button></details>
    {filesOpen && <Suspense fallback={<p>正在打开灯效列表…</p>}><MadrixCueEditor rate={frameRate} position={mtcPosition} onClose={() => setFilesOpen(false)} /></Suspense>}
  </section><section className="pixel-track-editor pixel-properties" aria-label="素材参数">
    <div className="pixel-panel-heading"><strong>素材参数</strong><span>{pixelEffects[draft.effect]}</span></div>
    <PixelMaterialFields draft={draft} change={change} />
    {!parsed.success && <p role="alert">请填写素材名称，并核对时长、周期与不透明度。</p>}
    </section>{inspectorHost && createPortal(<div className="pixel-track-editor pixel-inspector">
    <div className="pixel-at-head"><span>播放头素材</span><strong>{atHead?.name ?? '此处无灯效'}</strong>
      {atHead && <Button size="sm" variant="secondary" onClick={() => readCue(atHead, false)}>读取播放头素材</Button>}
    </div>
    {current && <details open><summary>节目片段</summary>
      <div className="pixel-cue-navigation"><span>{selected + 1} / {track.cues.length} · {current.name}</span>
        <IconButton label="上一段" icon={ChevronLeft} size="sm" disabled={!selected} onClick={() => readCue(track.cues[selected - 1]!)} />
        <IconButton label="下一段" icon={ChevronRight} size="sm" disabled={selected + 1 >= track.cues.length} onClick={() => readCue(track.cues[selected + 1]!)} />
      </div>
      <form key={current.id + ':' + current.startMs} onSubmit={event => {
        event.preventDefault(); place(Number(new FormData(event.currentTarget).get('start')), current);
      }}>
        <label>开始（毫秒）<TextInput required name="start" type="number" min="0" defaultValue={current.startMs} /></label>
        <div className="pixel-device-actions">
          <Button type="button" size="sm" variant="secondary" onClick={() => {
            selectMaterial(materialFromCue(current), 'draft');
          }}>取用片段效果</Button>
          <Button type="submit" size="sm" variant="secondary" disabled={!parsed.success}>更新选中片段</Button>
          <IconButton type="button" label="移除片段" icon={Trash2} size="sm" onClick={() => commit(track.cues.filter(cue => cue.id !== current.id), track.width, track.height)} />
        </div>
      </form>
    </details>}
    <details><summary>灯箱尺寸 · {track.width} × {track.height}</summary>
      <form key={track.width + 'x' + track.height} onSubmit={event => {
        event.preventDefault(); const data = new FormData(event.currentTarget); commit(track.cues, Number(data.get('width')), Number(data.get('height')));
      }}>
        <label>宽（像素）<TextInput name="width" type="number" required min="1" max="512" defaultValue={track.width} /></label>
        <label>高（像素）<TextInput name="height" type="number" required min="1" max="512" defaultValue={track.height} /></label>
        <Button type="submit" variant="secondary" size="sm">应用尺寸</Button>
      </form>
    </details>
    <PixelOutputSummary track={track} onSettings={onOutput} />
  </div>, inspectorHost)}</>;
}

function StorageColors({ onColor }: { onColor: (color: string) => void }): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [asset, setAsset] = useState<MadrixStorageFile | null>(null);
  const [name, setName] = useState(''), [index, setIndex] = useState(0), [, setRevision] = useState(0);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    const thumb = asset?.thumbnail;
    if (thumb) canvas.current?.getContext('2d')?.putImageData(new ImageData(thumb.rgba, thumb.width, thumb.height), 0, 0);
  }, [asset]);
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
     {asset && <>
      <span>{name} · {asset.effects.length} 层 · {asset.count} 个可编辑灯色</span>
      {asset.thumbnail && <figure className="madrix-file-thumb"><canvas ref={canvas} width={asset.thumbnail.width} height={asset.thumbnail.height} /><figcaption>文件内置缩略图</figcaption></figure>}
      <p>{asset.effects.join(' · ')}</p>
      <p>可取用灯色制作本机素材，原文件的效果和宏保留在导出副本中。</p>
    </>}
    {entry && asset ? <div>
      <div>{entry.effect} · {index + 1} / {asset.count}</div>
      <Button variant="secondary" size="sm" disabled={!index} onClick={() => setIndex(index - 1)}>上一灯色</Button>
      <Button variant="secondary" size="sm" disabled={index + 1 >= asset.count} onClick={() => setIndex(index + 1)}>下一灯色</Button>
      <label>灯色<TextInput type="color" value={colorHex(entry.color)} onChange={e => {
        const rgb = parseInt(e.currentTarget.value.slice(1), 16);
        asset.change(index, { ...entry.color, r: rgb >>> 16, g: rgb >>> 8 & 255, b: rgb & 255 });
        setRevision(n => n + 1);
      }} /></label>
      <Button variant="secondary" onClick={() => onColor(colorHex(entry.color))}>用于素材主色</Button>
      <Button variant="secondary" disabled={busy} onClick={() => void exportFile()}>导出灯效副本</Button>
    </div> : null}
    {error ? <p role="alert">{error}</p> : null}
  </div>;
}
