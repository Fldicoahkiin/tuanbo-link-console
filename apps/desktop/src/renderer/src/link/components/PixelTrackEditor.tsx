import './pixel-track.css';
import { createPortal } from 'react-dom';
import { usePixelMaterialDraft } from '../stores/pixel-material-draft';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { emptyPixelTrack, pixelCueAt, pixelTimelinePosition, programTimecodeOrigin, placePixelCue, setPixelTrackCommand } from '@tb/core/link';
import { pixelMaterialSchema, type PixelCue, type PixelTrack, type PixelMaterial, type RundownItem, type MtcFrameRate } from '@tb/schema';
import { Bookmark, ChevronLeft, ChevronRight, Download, FolderInput, Plus, Trash2 } from 'lucide-react';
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
import { linkDesktopViewModel, linkFileViewModel } from '../view-models/link-desktop-view-model';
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
  const [overrides, setOverrides] = useState<Map<string, PixelMaterial>>(new Map());
  const presets = useMemo(() => pixelPresets.map((value, i) => overrides.get('preset:' + i) ?? value), [overrides]);
  const favorites = useMemo(() => entries.filter(entry => !entry.id.includes(':')), [entries]);
  const favorite = favorites.some(entry => entry.id === source);
  const imports = useMemo(() => entries.filter(entry => entry.id.startsWith('media:')), [entries]);
  const isPreset = source.startsWith('preset:');
  const [removeEntry, setRemoveEntry] = useState<MaterialEntry | null>(null);
  const [busy, setBusy] = useState(false);
  const [filesOpen, setFilesOpen] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => pixelMaterialSchema.safeParse(draft), [draft]);
  useEffect(() => {
    let active = true;
    void pixelMaterialLibrary.list().then(async value => {
      const saved = await pixelMaterialLibrary.presets(value);
      if (!active) return;
      setEntries(value); setOverrides(saved);
      const currentDraft = usePixelMaterialDraft.getState();
      const stored = saved.get(currentDraft.source);
      if (stored && currentDraft.draft === pixelPresets[Number(currentDraft.source.slice(7))]) currentDraft.choose(stored, currentDraft.source);
    }).catch(reason => { if (active) setError(String(reason)); });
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
    choose(value, key); setRemoveEntry(null); setAudition(true); setError(''); setNotice('');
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
      if (draft.video) await linkDesktopViewModel.keepPixelVideo(draft.video);
      const key = await pixelMaterialLibrary.save(draft, favorite && !copy ? source : undefined);
      setEntries(await pixelMaterialLibrary.list()); choose(draft, key); setRemoveEntry(null); setNotice('已保存到我的收藏');
    });
  }
  const { importName, importFiles } = useLampImporter(track, run, selectMaterial, setEntries, setNotice);
  function savePreset(reset: boolean): void {
    void run(async () => {
      if (reset) await pixelMaterialLibrary.remove(source); else await pixelMaterialLibrary.save(draft, source);
      const value = reset ? pixelPresets[Number(source.slice(7))]! : draft;
      const list = await pixelMaterialLibrary.list();
      setOverrides(await pixelMaterialLibrary.presets(list)); setEntries(list);
      selectMaterial(value, source); setNotice(reset ? '已恢复出厂预设' : '已保存预设');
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
  return <><section className="pixel-track-editor pixel-materials" aria-label="灯箱预览与素材"
    onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
    onDrop={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault(); event.stopPropagation();
      if (!busy) importFiles(Array.from(event.dataTransfer.files));
    }}>
    <div className="pixel-import-actions">
      <Button size="sm" variant="secondary" icon={FolderInput} disabled={busy} onClick={() => fileInput.current?.click()}>导入图片或视频</Button>
      <Button size="sm" variant="secondary" icon={Plus} disabled={busy} onClick={() => selectMaterial({ ...pixelPresets[0]!, name: '新灯效' }, 'draft')}>新建素材</Button>
    </div>
    {importName && <div className="pixel-import-actions"><span role="status">正在导入 {importName}</span>
      {/\.(mp4|mov|mkv|avi|webm|m4v|gif)$/i.test(importName) && <Button size="sm" variant="ghost" onClick={() => {
        void linkDesktopViewModel.cancelPixelVideoImport().catch((reason: unknown) => setError(String(reason)));
      }}>取消导入</Button>}</div>}
    <div className="pixel-mode" role="group" aria-label="灯箱预览方式">
      <Button size="sm" variant="ghost" aria-pressed={audition} onClick={() => setAudition(true)}>素材预览</Button>
      <Button size="sm" variant="ghost" aria-pressed={!audition} onClick={() => setAudition(false)}>跟随节目</Button>
    </div>
    <figure className="pixel-monitor" draggable={audition && parsed.success} onDragStart={event => {
        if ((event.target as HTMLElement).closest('.pixel-preview-transport')) event.preventDefault();
        else dragPixelMaterial(event, 'draft');
      }}><PixelPreview sourceKey={source} frameRate={frameRate} offsetMs={offsetMs} track={track} playhead={playhead} material={parsed.success ? parsed.data : null} audition={audition} />
      <figcaption><span>{audition ? draft.name : atHead?.name ?? '播放头处没有灯效'}</span><span>{track.width} × {track.height}</span></figcaption></figure>
    <div className="pixel-primary-actions">
      <Button variant="primary" icon={Plus} disabled={busy || !parsed.success} onClick={() => place(Math.round(playhead.read()))}>在播放头添加片段</Button>
      <Button size="sm" variant="secondary" icon={Bookmark} disabled={busy || !parsed.success} onClick={() => saveFavorite(false)}>{favorite ? '更新收藏' : '收藏当前效果'}</Button>
    </div>
    <PixelLibraryBrowser timeline={track.cues} rate={frameRate} selectedId={current?.id} read={readCue} source={source} entries={favorites} imports={imports} busy={busy} remove={setRemoveEntry} presets={presets}
      select={key => {
        if (key.startsWith('preset:')) selectMaterial(presets[Number(key.slice(7))]!, key);
        else void run(async () => selectMaterial(await pixelMaterialLibrary.load(key), key));
      }} />
    {removeEntry && <div className="pixel-remove-confirm" role="group" aria-label="删除收藏">
      <span>删除{removeEntry.id.startsWith('media:') ? '导入素材' : '收藏'}「{removeEntry.name}」？</span>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRemoveEntry(null)}>取消</Button>
      <Button size="sm" variant="danger" disabled={busy} onClick={() => void run(async () => {
        await pixelMaterialLibrary.remove(removeEntry.id); setEntries(await pixelMaterialLibrary.list());
        if (source === removeEntry.id) selectMaterial(draft, 'draft');
        setRemoveEntry(null); setNotice(removeEntry.id.startsWith('media:') ? '已从导入素材中删除' : '已从收藏中删除');
      })}>确认删除</Button>
    </div>}
    <details className="pixel-file-tools"><summary>素材文件</summary>
      <Button size="sm" variant="secondary" icon={Download} disabled={busy || !parsed.success} onClick={() => void run(async () => {
        if (draft.video) {
          if (await linkDesktopViewModel.exportPixelVideoMaterial(draft)) setNotice('已导出素材。跨电脑使用时请一并复制同目录的 assets 文件夹。');
        } else exportPixelMaterial(draft);
      })}>导出素材</Button>
      {favorite && <Button size="sm" variant="ghost" disabled={busy || !parsed.success} onClick={() => saveFavorite(true)}>另存收藏</Button>}
    </details>
    <input hidden multiple type="file" accept=".tblamp,.png,.jpg,.jpeg,.webp,.bmp,.gif,.mp4,.m4v,.mov,.avi,.mkv,.webm" aria-label="导入灯箱素材文件" ref={fileInput} onChange={event => {
      const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; if (files.length) importFiles(files);
    }} />
    {timecodeNotice && <p role="alert">{timecodeNotice}</p>}{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
    <details><summary>MADRIX 文件</summary><StorageColors onColor={color => change({ color })} /><Button variant="secondary" onClick={() => setFilesOpen(true)}>编辑 Cue List CSV</Button></details>
    {filesOpen && <Suspense fallback={<p>正在打开灯效列表…</p>}><MadrixCueEditor rate={frameRate} position={mtcPosition} onClose={() => setFilesOpen(false)} /></Suspense>}
  </section><section className="pixel-track-editor pixel-properties" aria-label="素材参数">
    <div className="pixel-panel-heading"><strong>素材参数</strong><span>{draft.video ? '视频灯效' : draft.image ? '图片灯效' : pixelEffects[draft.effect]}</span></div>
    {isPreset && <div className="pixel-import-actions">
      <Button size="sm" variant="secondary" disabled={busy || !parsed.success} onClick={() => savePreset(false)}>保存预设</Button>
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => savePreset(true)}>恢复出厂预设</Button>
    </div>}
    {selectedId && current?.id === selectedId && audition && <Button size="sm" variant="secondary" disabled={busy || !parsed.success}
      onClick={() => place(current.startMs, current)}>应用到「{current.name}」</Button>}
    <PixelMaterialFields draft={draft} matrixHeight={track.height} change={change} />
    {!parsed.success && <p role="alert">请填写素材名称，并核对时长、周期与不透明度。</p>}
    </section>{inspectorHost && createPortal(<div className="pixel-track-editor pixel-inspector">
    <PixelClipInspector track={track} current={current} atHead={atHead} selected={selected} readCue={readCue}
      take={cue => selectMaterial(materialFromCue(cue), 'draft')} valid={parsed.success} place={place} commit={commit} />
    <PixelOutputSummary track={track} onSettings={onOutput} />
  </div>, inspectorHost)}</>;
}

function PixelClipInspector({ track, current, atHead, selected, readCue, take, valid, place, commit }: {
  track: PixelTrack; current: PixelCue | null; atHead: PixelCue | null; selected: number;
  readCue: (cue: PixelCue, locate?: boolean) => void; take: (cue: PixelCue) => void; valid: boolean;
  place: (ms: number, replace: PixelCue) => void; commit: (cues: PixelCue[], width: number, height: number) => boolean;
}): JSX.Element {
  return <>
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
            take(current);
          }}>取用片段效果</Button>
          <Button type="submit" size="sm" variant="secondary" disabled={!valid}>更新选中片段</Button>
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
  </>;
}

function useLampImporter(track: PixelTrack, run: (action: () => Promise<void>) => Promise<void>,
  selectMaterial: (value: PixelMaterial, key: string) => void, setEntries: (value: MaterialEntry[]) => void, setNotice: (text: string) => void) {
  const [importName, setImportName] = useState('');
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  function importFiles(files: File[]): void {
    void run(async () => {
      try {
        for (const file of files) {
          if (!mounted.current) break;
          setImportName(file.name);
          const material = await importLampSource(file, track.width, track.height);
          const id = await pixelMaterialLibrary.save(material, 'media:' + crypto.randomUUID());
          if (mounted.current) { setEntries(await pixelMaterialLibrary.list()); selectMaterial(material, id); setNotice('已导入 ' + file.name); }
        }
      } finally { if (mounted.current) setImportName(''); }
    });
  }
  return { importName, importFiles };
}

async function importLampSource(file: File, width: number, height: number): Promise<PixelMaterial> {
  const name = file.name.replace(/\.[^.]+$/, '');
  let material: PixelMaterial;
  if (/\.(png|jpe?g|bmp|webp)$/i.test(file.name)) {
    const image = await loadPixelImage(file, width, height);
    material = { ...pixelPresets[0]!, color: '#000000', name, image };
  } else if (/\.tblamp$/i.test(file.name)) {
    material = await importPixelMaterial(file);
    if (material.video) material = await linkDesktopViewModel.collectPixelVideoMaterial(linkFileViewModel.getPathForFile(file));
  } else {
    const path = linkFileViewModel.getPathForFile(file);
    const video = await linkDesktopViewModel.importPixelVideo({ path, width, height });
    material = { ...pixelPresets[0]!, name, color: '#000000', durationMs: Math.round(video.frames * 1000 / 30), video };
  }
  return material;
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
