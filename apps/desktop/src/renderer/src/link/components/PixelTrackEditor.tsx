import { addPixelEntryHit, needsPixelEntryHit } from '@tb/core/link';
import { lampFileTypes } from '../view-models/pixel-source-file';
import './pixel-track.css';
import { createPortal } from 'react-dom';
import { usePixelMaterialDraft } from '../stores/pixel-material-draft';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { resolvePixelStage, songBeats, emptyPixelTrack, pixelMaterialVideos, pixelCueAt, pixelTimelinePosition, programTimecodeOrigin } from '@tb/core/link';
import { pixelMaterialSchema, type PixelCue, type PixelTrack, type PixelLayer, type PixelMaterial, type RundownItem, type MtcFrameRate } from '@tb/schema';
import { Bookmark, ChevronLeft, ChevronRight, FolderInput, Plus, Trash2, Type, RectangleHorizontal, SlidersHorizontal, Undo2, Redo2, Maximize2, Minimize2 } from 'lucide-react';
import { pixelMaterialLibrary, type MaterialEntry } from '../stores/pixel-material-library';
import { useDocumentStore } from '../stores/document-store';
import { PixelStageEditor } from './PixelStageEditor';
import { Button, Select, Dialog, IconButton, TextInput } from '../ui';
import { usePlayheadValue, type EditorPlayhead } from './editor-playhead';
import { PixelOutputSummary } from './PixelOutputSettings';
import { MaterialFileTools } from './PixelMaterialFileTools';
import { pixelPresetCatalog, pixelPresetTiles, plainPixelMaterial, exportPixelMaterial, materialFromCue } from '../view-models/pixel-materials';
import { PixelPreview } from './PixelPreview';
import { PixelCurrentOutput } from './PixelCurrentOutput';
import { dragPixelMaterial, type PixelTrackActions } from './pixel-timeline-actions';
import { PixelLibraryBrowser } from './PixelLibraryBrowser';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { PixelPatchFields } from './PixelPatchFields';
import { createPixelCaption } from './PixelCaptionFields';
import { ownKeys } from '../keys/key-owner';
import { useLampImporter } from './use-lamp-importer';
import { PixelLayerEditor, useLampLayers } from './PixelLayerEditor';
import { defaultLampLayer, lampMediaLayer } from './pixel-layer-edit';
import { PixelMaterialFields } from './PixelMaterialFields';

const MadrixCueEditor = lazy(async () => ({ default: (await import('./MadrixCueEditor')).MadrixCueEditor }));
type Props = { inspectorHost: HTMLDivElement | null; libraryHost: HTMLDivElement | null; selectedId: string | null; actions: PixelTrackActions; seek: ((ms: number) => void) | undefined; item: RundownItem; playhead: EditorPlayhead; frameRate: MtcFrameRate; mtcPosition: () => number; onOutput: () => void };
export function PixelTrackEditor({ inspectorHost, libraryHost, selectedId, actions, seek, item, playhead, frameRate, mtcPosition, onOutput }: Props): JSX.Element {
  const stage = useDocumentStore(state => state.project?.pixelStage);
  const track = useMemo(() => resolvePixelStage(item.pixelTrack ?? (stage ? { ...emptyPixelTrack, useStage: true } : emptyPixelTrack), stage), [item.pixelTrack, stage]);
  const [patchOpen, setPatchOpen] = useState(false);
  const beats = useMemo(() => songBeats(item), [item]);
  const { offsetMs, notice: timecodeNotice } = useMemo(() => programTimecodeOrigin(item, item.playback?.endMs || item.referenceAudio?.durationMs || 0), [item]);
  const atHead = usePlayheadValue(playhead, ms => pixelCueAt(track, pixelTimelinePosition(ms, frameRate, offsetMs)));
  const selected = useMemo(() => track.cues.findIndex(cue => cue.id === selectedId), [track, selectedId]);
  const current = track.cues[selected] ?? null;
  const { draft, source, choose, change: editDraft, past, future, step } = usePixelMaterialDraft();
  const bound = current && source === 'timeline:' + current.id ? current : null;
  useEffect(() => { if (bound) choose(materialFromCue(bound), 'timeline:' + bound.id); }, [bound, choose]);
  const [audition, setAudition] = useState(true);
  const [brightnessDrag, setBrightnessDrag] = useState<{ base: PixelMaterial; value: number } | null>(null);
  const visibleDraft = useMemo(() => brightnessDrag?.base === draft ? { ...draft, brightness: brightnessDrag.value } : draft, [draft, brightnessDrag]);
  const [expanded, setExpanded] = useState(false);
  const [toolsHost, setToolsHost] = useState<HTMLSpanElement | null>(null);
  const [objectToolsHost, setObjectToolsHost] = useState<HTMLDivElement | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  useEffect(() => { setAudition(true); }, [source]);
  const [removeEntry, setRemoveEntry] = useState<MaterialEntry | null>(null);
  const { busy, error, setError, notice, setNotice, run, commit } = usePixelEditFeedback();
  const [filesOpen, setFilesOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const parsed = useMemo(() => pixelMaterialSchema.safeParse(draft), [draft]);
  const { setEntries, setOverrides, presets, favorites, favorite, imports, isPreset } = useMaterialShelf(source, setError);
  function change(patch: Partial<PixelMaterial>): void {
    const next = { ...draft, ...patch };
    if (bound) {
      if (actions.pixelLocked) { setError('请先停止播放再修改节目片段'); return; }
      const valid = pixelMaterialSchema.safeParse(next);
      if (!valid.success) { setError('请核对素材名称、尺寸和时长'); return; }
      if (!commit(() => actions.placePixelMaterial(valid.data, bound.startMs, bound))) return;
    } else if (source.startsWith('timeline:')) choose(next, 'draft');
    else editDraft(patch);
    setNotice(''); setAudition(true);
  }
  function selectMaterial(value: PixelMaterial, key: string): void {
    choose(value, key); setRemoveEntry(null); setAudition(true); setError(''); setNotice('');
  }
  function readCue(cue: PixelCue, locate = true): void {
    actions.onPixelSelect(track.cues.indexOf(cue), locate ? seek : undefined);
    setAudition(true); setRemoveEntry(null); setError(''); setNotice('');
  }
  function saveFavorite(copy: boolean): void {
    void run(async () => {
      await keepLampVideos(draft);
      const key = await pixelMaterialLibrary.save(draft, favorite && !copy ? source : undefined);
      setEntries(await pixelMaterialLibrary.list()); choose(draft, key); setRemoveEntry(null); setNotice('已保存到我的收藏');
    });
  }
  const canvasLayers = useLampLayers(draft, source, change);
  const editable = !bound || !actions.pixelLocked;
  const composing = !!(bound || draft.caption || draft.image || draft.video || draft.layers?.length || source === 'draft');
  const { importName, importFiles, insertMedia } = useLampImporter(track, run, selectMaterial, setEntries, setNotice,
    media => { const layer = lampMediaLayer(media); if (layer) canvasLayers.add(layer); }, composing && editable);
  function savePreset(reset: boolean): void {
    void run(async () => {
      const result = await persistLampPreset(source, draft, reset);
      setOverrides(result.overrides); setEntries(result.entries);
      selectMaterial(result.material, result.key);
      setNotice(reset ? '已恢复出厂预设' : '已保存预设');
    });
  }
  function place(startMs: number, replace?: PixelCue): void {
    if (!parsed.success) return;
    if (commit(() => actions.placePixelMaterial(parsed.data, startMs, replace))) {
      setAudition(true); setNotice(replace ? '已替换片段灯效' : '已添加到节目');
    }
  }
  function finishBrightness(): void {
    if (brightnessDrag?.base === draft && brightnessDrag.value !== (draft.brightness ?? 1)) change({ brightness: brightnessDrag.value });
    setBrightnessDrag(null);
  }
  const properties = <section className="pixel-track-editor pixel-properties" aria-label="素材参数">
    <div className="pixel-panel-heading">
      <span className="pixel-current-name" draggable={audition && parsed.success} onDragStart={event => dragPixelMaterial(event, 'draft')}>{draft.name}</span>
      {!bound && (past.length > 0 || future.length > 0) && <>
        <IconButton size="sm" label="撤销素材修改" icon={Undo2} disabled={!past.length} onClick={() => step('undo')} />
        <IconButton size="sm" label="重做素材修改" icon={Redo2} disabled={!future.length} onClick={() => step('redo')} />
      </>}
      <IconButton size="sm" label="新建素材" icon={Plus} disabled={busy}
        onClick={() => selectMaterial({ ...plainPixelMaterial, name: '新灯效', color: '#000000' }, 'draft')} />
      <IconButton size="sm" label={favorite ? '更新收藏' : '收藏素材'} icon={Bookmark} disabled={busy || !parsed.success} onClick={() => saveFavorite(false)} />
      <IconButton size="sm" label="更多素材选项" icon={SlidersHorizontal} onClick={() => setMoreOpen(true)} />
    </div>
    {audition && editable && needsPixelEntryHit(draft) && <Button size="sm" onClick={()=>change(addPixelEntryHit(draft))}>片段开头触发</Button>}
    <SongLampTools audition={audition} atHead={atHead} track={track} draft={draft} editable={editable}
      bpm={beats.state === 'ready' ? beats.bpm : null} locked={actions.pixelLocked} hasAudio={!!item.referenceAudio}
      addExample={() => commit(() => actions.addExample())} change={change} readCue={cue => readCue(cue, false)} />
    {audition && <PixelCreateTools composing={composing} draft={draft} track={track} editable={editable} busy={busy} canPlace={!actions.pixelLocked && !busy && parsed.success}
      importFiles={() => fileInput.current?.click()} add={() => place(playhead.read())} replace={current && !bound ? { name: current.name, run: () => place(current.startMs, current) } : null}
      brightness={<PixelBrightness value={visibleDraft.brightness ?? 1} editable={editable}
        preview={value => setBrightnessDrag(value === null ? null : { base: draft, value })} finish={finishBrightness} />}
      addLayer={canvasLayers.add} setError={setError} />}
    {audition && editable && <PixelLayerEditor draft={draft} track={track} selected={canvasLayers.selected} select={canvasLayers.select} change={change}>
      <div className="pixel-object-tools-host" ref={setObjectToolsHost} />
    </PixelLayerEditor>}
  </section>;
  return <><section className="pixel-track-editor pixel-materials pixel-work-surface" data-expanded={expanded} aria-label="灯箱画布编辑"
    onDragOver={event => { if (event.dataTransfer.types.includes('Files')) event.preventDefault(); }}
    onDrop={event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault(); event.stopPropagation();
      if (!busy) importFiles(Array.from(event.dataTransfer.files));
    }}>
    <LampWorkflow editing={audition} choose={setAudition} locked={actions.pixelLocked} patch={() => setPatchOpen(true)} />
    <div className="pixel-preview-pair">
      <section className="pixel-preview-panel" aria-label="灯箱编辑预览">
        <div className="pixel-view-heading">
          <strong>{audition ? '素材预览' : '播放头预览'}</strong>
          <IconButton size="sm" label={expanded ? '收起画布' : '展开画布'} icon={expanded ? Minimize2 : Maximize2} aria-pressed={expanded} onClick={() => setExpanded(!expanded)} />
        </div>
        <figure className="pixel-monitor"><PixelPreview itemId={item.id} sourceKey={source} frameRate={frameRate} offsetMs={offsetMs} track={track}
          allowWall={!patchOpen} toolsHost={toolsHost} objectToolsHost={objectToolsHost} selected={canvasLayers.selected} onSelect={canvasLayers.select} playhead={playhead} material={parsed.success ? visibleDraft : null} audition={audition} onCommit={editable ? change : undefined} /></figure>
      </section>
      <PixelCurrentOutput tools={<span className="pixel-live-tools" ref={setToolsHost} />} />
    </div>
    {importName && <PixelImportProgress name={importName} fail={setError} />}
    <input hidden multiple type="file" accept={lampFileTypes} aria-label="导入灯箱素材文件" ref={fileInput} onChange={event => {
      const files = Array.from(event.currentTarget.files ?? []); event.currentTarget.value = ''; if (files.length) importFiles(files);
    }} />
    {timecodeNotice && <p role="alert">{timecodeNotice}</p>}{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}
  </section>{expanded || !inspectorHost ? properties : createPortal(properties, inspectorHost)}
    {inspectorHost && createPortal(<div className="pixel-track-editor pixel-inspector">
      <PixelClipInspector track={track} current={current} atHead={atHead} selected={selected} readCue={readCue}
        take={cue => selectMaterial(materialFromCue(cue), 'draft')} actions={actions} />
      {!track.groups && <PixelPatchFields track={track} disabled={actions.pixelLocked} apply={(width, height, patch) => commit(() => actions.applyPixelPatch(width, height, patch))} />}
      <PixelOutputSummary track={track} onSettings={onOutput} />
    </div>, inspectorHost)}
    {libraryHost && createPortal(<><PixelLibraryBrowser timeline={track.cues} rate={frameRate} selectedId={current?.id} read={readCue} source={source} entries={favorites} imports={imports} busy={busy} remove={setRemoveEntry} presets={presets} insertMedia={editable ? insertMedia : undefined}
      select={key => {
        if (key.startsWith('preset:')) {
          const tile = presets.find(value => value.key === key);
          if (tile) selectMaterial(tile.material, key);
        } else void run(async () => selectMaterial(await pixelMaterialLibrary.load(key), key));
      }} />
    {removeEntry && <RemoveLibraryEntry entry={removeEntry} busy={busy} cancel={() => setRemoveEntry(null)} confirm={() => void run(async () => {
      await pixelMaterialLibrary.remove(removeEntry.id); setEntries(await pixelMaterialLibrary.list());
      if (source === removeEntry.id) selectMaterial(draft, 'draft');
      setRemoveEntry(null); setNotice(removeEntry.id.startsWith('media:') ? '已从导入素材中删除' : '已从收藏中删除');
    })} />}</>, libraryHost)}
    {patchOpen && <PixelStageEditor stage={stage} track={track} itemId={item.id} disabled={actions.pixelLocked} save={(value, original) => actions.saveStage(value, original)} close={() => setPatchOpen(false)} />}
    {moreOpen && <Dialog title="素材选项" onClose={() => setMoreOpen(false)}>
      <div className="pixel-track-editor pixel-dialog-tools">
        <PixelMaterialFields draft={draft} change={change} />
        {isPreset && <div className="pixel-import-actions">
          <Button size="sm" variant="secondary" disabled={busy || !parsed.success} onClick={() => savePreset(false)}>保存预设</Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => savePreset(true)}>恢复出厂预设</Button>
        </div>}
        <MaterialFileTools disabled={busy || !parsed.success} favorite={favorite} onCopy={() => saveFavorite(true)}
          onExport={() => void run(() => exportLampMaterial(draft, setNotice))} onColor={color => change({ color })}
          onCueList={() => { setMoreOpen(false); setFilesOpen(true); }} />
        {!parsed.success && <p role="alert">请填写素材名称，并核对时长与亮度。</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </Dialog>}
    {filesOpen && <Suspense fallback={<p>正在打开灯效列表…</p>}><MadrixCueEditor rate={frameRate} position={mtcPosition} onClose={() => setFilesOpen(false)} /></Suspense>}
  </>;
}

async function persistLampPreset(source: string, draft: PixelMaterial, reset: boolean) {
  if (reset) await pixelMaterialLibrary.remove(source);
  else {
    await keepLampVideos(draft);
    await pixelMaterialLibrary.save(draft, source);
  }
  const factory = pixelPresetCatalog.get(source);
  const entries = await pixelMaterialLibrary.list();
  return { entries, overrides: await pixelMaterialLibrary.presets(entries),
    key: reset && !factory ? 'preset:0' : source, material: reset ? factory ?? plainPixelMaterial : draft };
}

function LampWorkflow({ editing, choose, locked, patch }: {
  editing: boolean; choose: (value: boolean) => void; locked: boolean; patch: () => void;
}) {
  return <nav className="pixel-workflow" aria-label="灯箱工作方式">
    <Button size="sm" variant="ghost" disabled={locked} onClick={patch}>舞台配灯</Button>
    <Button size="sm" variant="ghost" aria-pressed={editing} onClick={() => choose(true)}>做灯效</Button>
    <Button size="sm" variant="ghost" aria-pressed={!editing} onClick={() => choose(false)}>编整首歌</Button>
  </nav>;
}

function SongLampTools({ audition, atHead, track, draft, editable, bpm, locked, hasAudio, addExample, change, readCue }: {
  audition: boolean; atHead: PixelCue | null; track: import('@tb/schema').PixelOutputTrack; draft: PixelMaterial; editable: boolean;
  bpm: number | null; locked: boolean; hasAudio: boolean; addExample: () => void; change: (patch: Partial<PixelMaterial>) => void; readCue: (cue: PixelCue) => void;
}) {
  return <>
    {!audition && <div className="pixel-create-tools">
      <strong>{atHead?.name ?? '播放头处没有灯效'}</strong>
      {atHead && <Button size="sm" onClick={() => readCue(atHead)}>编辑这段灯效</Button>}
      {!track.cues.length && <Button disabled={locked || !hasAudio} onClick={addExample}>按本首音乐添加四段示例</Button>}
    </div>}
    {audition && (track.groups?.length || draft.targetGroup) && <label>作用灯组<Select value={draft.targetGroup ?? ''} disabled={!editable}
      onChange={event => change({ targetGroup: event.target.value || undefined })}><option value="">整个灯箱</option>
      {draft.targetGroup && !track.groups?.some(entry => entry.id === draft.targetGroup) && <option value={draft.targetGroup}>请重选灯组</option>}
      {track.groups?.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}</Select></label>}
    {audition && bpm && <Button size="sm" disabled={!editable}
      onClick={() => change({ periodMs: Math.max(100, Math.min(600000, Math.round(60000 / bpm))) })}>按歌曲一拍 · {Math.round(bpm)} BPM</Button>}
  </>;
}

async function exportLampMaterial(material: PixelMaterial, notify: (message: string) => void): Promise<void> {
  if (!pixelMaterialVideos(material).length) {
    exportPixelMaterial(material);
    return;
  }
  if (await linkDesktopViewModel.exportPixelVideoMaterial(material)) notify('已导出素材。跨电脑使用时请一并复制同目录的 assets 文件夹。');
}

function usePixelEditFeedback() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [notice, setNotice] = useState('');
  async function run(action: () => Promise<void> | void): Promise<void> {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); } finally { setBusy(false); }
  }
  function commit(action: () => void): boolean {
    try {
      action(); setError(''); return true;
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); return false; }
  }
  return { busy, error, setError, notice, setNotice, run, commit };
}

function PixelBrightness({ value, editable, preview, finish }: {
  value: number; editable: boolean; preview: (value: number | null) => void; finish: () => void;
}): JSX.Element {
  const percent = Math.round(value * 100);
  return <label className="pixel-brightness">亮度<input type="range"
    {...ownKeys('ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown')}
    min={0} max={100} value={percent} disabled={!editable} onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
    onChange={event => preview(event.currentTarget.valueAsNumber / 100)}
    onPointerCancel={() => preview(null)} onBlur={finish} onPointerUp={finish} onKeyUp={finish} />
    <output>{percent}%</output>
  </label>;
}

function PixelCreateTools({ composing, draft, track, editable, busy, canPlace, importFiles, add, replace, brightness, addLayer, setError }: {
  composing: boolean; draft: PixelMaterial; track: PixelTrack; editable: boolean; busy: boolean; canPlace: boolean;
  brightness: React.ReactNode; importFiles: () => void; add: () => void; replace: { name: string; run: () => void } | null;
  addLayer: (layer: PixelLayer) => void; setError: (reason: string) => void;
}): JSX.Element {
  const startsWhite = draft.effect === 'solid' && !draft.image && !draft.video && !draft.layers?.length && draft.color.toLowerCase() === '#ffffff';
  return <div className="pixel-create-tools">
    <Button size="sm" variant="secondary" icon={Type} disabled={!editable} onClick={() => {
      try {
        const caption = createPixelCaption(track);
        addLayer({ ...defaultLampLayer, content: { kind: 'text', caption: startsWhite ? { ...caption, color: '#000000' } : caption } });
      } catch (reason) { setError(String(reason)); }
    }}>添加文字</Button>
    <Button size="sm" variant="secondary" icon={FolderInput} disabled={busy} onClick={importFiles}>{composing && editable ? '置入图片或视频' : '导入图片或视频'}</Button>
    <Button size="sm" variant="secondary" icon={RectangleHorizontal} disabled={!editable} onClick={() => addLayer({
      ...defaultLampLayer, color: startsWhite ? '#101010' : '#ffffff',
      paintRect: { x: track.width / 4, y: track.height / 4, width: track.width / 2, height: track.height / 2 }
    })}>添加形状</Button>
    {brightness}
    <Button size="sm" variant="primary" icon={Plus} disabled={!canPlace} onClick={add}>在播放头添加片段</Button>
    {replace && <Button size="sm" variant="secondary" disabled={!canPlace} onClick={replace.run}>替换「{replace.name}」</Button>}
  </div>;
}

async function keepLampVideos(material: PixelMaterial): Promise<void> {
  for (const video of pixelMaterialVideos(material)) await linkDesktopViewModel.keepPixelVideo(video);
}

function useMaterialShelf(source: string, setError: (error: string) => void) {
  const [entries, setEntries] = useState<MaterialEntry[]>([]);
  const [overrides, setOverrides] = useState<Map<string, PixelMaterial>>(new Map());
  const presets = useMemo(() => pixelPresetTiles(overrides), [overrides]);
  const favorites = useMemo(() => entries.filter(entry => !entry.id.includes(':')), [entries]);
  const favorite = favorites.some(entry => entry.id === source);
  const imports = useMemo(() => entries.filter(entry => entry.id.startsWith('media:')), [entries]);
  const isPreset = source.startsWith('preset:');
  useEffect(() => {
    let active = true;
    void pixelMaterialLibrary.list().then(async value => {
      const saved = await pixelMaterialLibrary.presets(value);
      if (!active) return;
      setEntries(value); setOverrides(saved);
      const currentDraft = usePixelMaterialDraft.getState();
      const stored = saved.get(currentDraft.source);
      if (stored && currentDraft.draft === pixelPresetCatalog.get(currentDraft.source)) currentDraft.choose(stored, currentDraft.source);
    }).catch(reason => { if (active) setError(String(reason)); });
    return () => { active = false; };
  }, [setError]);
  return { setEntries, setOverrides, presets, favorites, favorite, imports, isPreset };
}

function RemoveLibraryEntry({ entry, busy, cancel, confirm }: { entry: MaterialEntry; busy: boolean; cancel: () => void; confirm: () => void }) {
  return <div className="pixel-remove-confirm" role="group" aria-label="移除素材">
    <span>删除{entry.id.startsWith('media:') ? '导入素材' : '收藏'}「{entry.name}」？</span>
    <Button size="sm" variant="ghost" disabled={busy} onClick={cancel}>取消</Button>
    <Button size="sm" variant="danger" disabled={busy} onClick={confirm}>确认删除</Button>
  </div>;
}

function PixelImportProgress({ name, fail }: { name: string; fail: (reason: string) => void }): JSX.Element {
  return <div className="pixel-import-actions"><span role="status">正在导入 {name}</span>
      {/\.(mp4|mov|mkv|avi|webm|m4v|gif)$/i.test(name) && <Button size="sm" variant="ghost" onClick={() => {
        void linkDesktopViewModel.cancelPixelVideoImport().catch((reason: unknown) => fail(String(reason)));
      }}>取消导入</Button>}</div>;
}

function PixelClipInspector({ track, current, atHead, selected, readCue, take, actions }: {
  track: PixelTrack; current: PixelCue | null; atHead: PixelCue | null; selected: number;
  readCue: (cue: PixelCue, locate?: boolean) => void; take: (cue: PixelCue) => void; actions: PixelTrackActions;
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
        event.preventDefault();
        const startMs = Number(new FormData(event.currentTarget).get('start'));
        if (startMs !== current.startMs) actions.onPixelEdit(current, { kind: 'move', startMs, durationMs: current.durationMs });
      }}>
        <label>开始（毫秒）<TextInput required disabled={actions.pixelLocked} name="start" type="number" min="0" max={86_400_000 - current.durationMs} defaultValue={current.startMs} /></label>
        <div className="pixel-device-actions">
          <Button type="button" size="sm" variant="secondary" onClick={() => {
            take(current);
          }}>取用片段效果</Button>
          <Button type="submit" size="sm" variant="secondary" disabled={actions.pixelLocked}>移动片段</Button>
          <IconButton type="button" label="移除片段" icon={Trash2} size="sm" disabled={actions.pixelLocked} onClick={() => actions.onPixelEdit(current, { kind: 'remove' })} />
        </div>
      </form>
    </details>}

  </>;
}
