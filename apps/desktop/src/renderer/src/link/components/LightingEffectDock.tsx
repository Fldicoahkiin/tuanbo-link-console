import { useDeskTrack } from './DeskTrackEditor';
import { DraftStage } from './LightingArrangement';
import { createPortal } from 'react-dom';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Layers, MonitorPlay, Sparkles, WandSparkles } from 'lucide-react';
import { Button } from '../ui';
import { includesAiLighting, libraryReferenceIssue, presetEffectsCategoryId, lightingCategoryNavigation, projectLightingLibrary } from '@tb/core/link';
import type { LightingDocument } from '@tb/schema';
import { LightingUserLibrary, type LibraryDraft } from './LightingUserLibrary';
import { Ma2SequencePreview } from './Ma2SequencePreview';
import { useMa2ReadStore } from '../stores/ma2-read-store';
import { useDocumentStore } from '../stores/document-store';
import { ma2SequenceLibrary } from '../view-models/ma2-sequence-library';
import { useLightingFolderDrag } from './useLightingFolderDrag';
import { CuePoolGrid } from './CuePoolGrid';
import { useLightingCueSplit } from './LightingLibrarySplitter';
import { useCueTrackingPreference } from '../runtime/ma2-realtime-preference';
import { LightingCueComposer, cueIngredients, saveCueIngredients, type CueIngredient } from './LightingCueComposer';
import { EFFECT_DRAG, CONSOLE_CUE_DRAG, consoleCueDragSchema } from './lighting-material-drag';
import type { EditorPlayhead } from './editor-playhead';
import '../lighting-cue-composer.css';
import { LiveRigWorkspace, usePreparePresets } from './LiveRigWorkspace';
import { PresetCueShelf } from './PresetCueShelf';
import { LightingCustomCategories, type FolderContext } from './LightingCustomCategories';
import { Ma2LayoutPanel } from './Ma2LayoutPanel';

export function LightingEffectDock({ songLights, itemId, onCreated, document, disabled, onChange, eventId, playhead, durationMs, onNew, externalPanel, onLibrary, pointDetails, cueSelectionVersion, sidebarHost, pictureRef, picture, pictureProperties, onAuditionTemplate, onStamp, notify }: {
  songLights: ReactNode;
  itemId: string;
  picture: ReactNode;
  pictureProperties: ReactNode;
  pictureRef: (host: HTMLDivElement | null) => void;
  onCreated: (document: LightingDocument, id: string) => void;
  sidebarHost: HTMLDivElement | null; onAuditionTemplate: (id: string) => void;
  pointDetails: boolean; cueSelectionVersion: number; externalPanel?: ReactNode; onLibrary: () => void; document: LightingDocument; disabled: boolean; eventId?: string | undefined; playhead: EditorPlayhead; durationMs: number; onNew: () => void;
  onStamp: (id: string) => void; onChange: (document: LightingDocument, label: string) => boolean | void;
  notify: (message: string, tone?: 'info' | 'error') => void;
}): JSX.Element {
  const split = useLightingCueSplit();
  usePreparePresets(notify);
  const [section, setSection] = useState<'console' | 'category' | 'presets' | 'picture' | 'songLights'>(() => window.location.hash === '#lighting-effects' ? 'presets' : 'console');
  const [layoutOpen,setLayoutOpen]=useState(false);
  const browseLayout = useCallback(() => setLayoutOpen(false), []);
  const [newCueIngredients,setNewCueIngredients]=useState<CueIngredient[]>([]);
  const [customCategory, setCustomCategory] = useState<string | null>(null);
  const [draft, setDraft] = useState<LibraryDraft | null>(null);
  const [templateId, setTemplateId] = useState<string>();
  const [draftIngredients, setIngredients] = useState<CueIngredient[]>([]);
  const [draftOpen, setDraftOpen] = useState(false);
  const [error, setError] = useState('');
  const browserOpen = useMa2ReadStore(state => state.browserOpen);
  const project = useDocumentStore(state => state.project);
  const arrangement = useDeskTrack()?.arrangement.draft;
  const folders = useMemo(() => project ? projectLightingLibrary(project) : null, [project]);
  const menu = useMemo(() => folders ? lightingCategoryNavigation(folders) : [], [folders]);
  const activeFolder = menu.find(item => item.categoryId === customCategory && item.visible) ?? menu.find(item => item.visible);
  const [folderHost, setFolderHost] = useState<HTMLElement | null>(null);
  const [previewHost, setPreviewHost] = useState<HTMLElement | null>(null);
  const [folderContext, setFolderContext] = useState<FolderContext | null>(null);
  const [freshFolder, setFreshFolder] = useState(false);
  const defaultTracking = useCueTrackingPreference(state => state.includeTracking);
  const library = useMemo(() => ma2SequenceLibrary(project, document), [project, document]);
  const ingredients = useMemo(() => eventId ? cueIngredients(document, eventId, library) : draftIngredients, [eventId, document, library, draftIngredients]);
  useEffect(() => { if (eventId) { setTemplateId(undefined); setDraftOpen(false); } }, [eventId]);
  useEffect(() => { if (eventId) setLayoutOpen(false); }, [eventId, cueSelectionVersion]);
  const editorOpen = Boolean(eventId || templateId || draftOpen);
  const commitIngredients = (values: CueIngredient[]): void => {
    if (disabled) return;
    try {
      if (eventId) {
        const target = document.tracks.flatMap(track => track.clips.flatMap(clip => clip.events)).find(event => event.id === eventId);
        if (!target || !('label' in target)) throw new Error('当前 Cue 已不存在，请重新选择');
        const next = saveCueIngredients(document, values, target.label, playhead.read(), durationMs, eventId);
        if (onChange(next, '修改 Cue 素材') === false) { setError('保存失败，请处理提示后重试'); return; }
      } else if (!templateId) {
        const id = crypto.randomUUID();
        const next = saveCueIngredients(document, values, '', playhead.read(), durationMs, id);
        if (onChange(next, '添加 Cue 素材') === false) { setError('保存失败，请处理提示后重试'); return; }
        onCreated(next, id);
      }
      setIngredients(values); setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const append = (values: CueIngredient[]): void => {
    if (disabled) return;
    const added = values.map(value => ({ ...value, includeTracking: value.includeTracking ?? defaultTracking }));
    commitIngredients(editorOpen ? [...ingredients, ...added] : added);
  };
  const addConsoleCue = (sequence: number, cue: string, name: string, executor: string, attributes?: string[], includeTracking = defaultTracking, valueEdits?: CueIngredient['valueEdits'], editCurrent = false): void => {
    const value = { name, sequence, cue, executor, delayMs: 0, attributes, includeTracking, valueEdits };
    if (layoutOpen) { setNewCueIngredients(current => [...current, value]); return; }
    const match = editCurrent && eventId ? ingredients.findIndex(entry => entry.sequence === sequence && Number(entry.cue) === Number(cue)) : -1;
    if (match >= 0) commitIngredients(ingredients.map((entry, index) => index === match ? { ...entry, attributes, valueEdits } : entry));
    else append([value]);
  };
  const addIngredient = (id: string): void => {
    const entry = document.templates.find(value => value.id === id);
    if (entry?.nativeSequence) { onStamp(id); return; }
    const binding = entry?.track.cueStamp;
    if (!entry || binding?.mode !== 'fixed') { setError('这个素材没有关联可用的 Cue'); return; }
    if(layoutOpen){setNewCueIngredients(current=>[...current,...(entry.members?.map(value=>({...value,includeTracking:value.includeTracking??defaultTracking}))??[{name:entry.name,sequence:binding.sequence,cue:binding.cue,executor:binding.executor,delayMs:0,valueEdits:binding.valueEdits,attributes:binding.attributes,includeTracking:binding.includeTracking??defaultTracking}])]);return;}
    append(entry.members?.map(value => ({ ...value })) ?? [{ name: entry.name, sequence: binding.sequence, cue: binding.cue, executor: binding.executor, delayMs: 0, valueEdits: binding.valueEdits, attributes: binding.attributes, includeTracking: binding.includeTracking }]);
  };
  const close = (): void => { onNew(); setTemplateId(undefined); setDraftOpen(false); setIngredients([]); setError(''); };
  const showLibrary = (): void => { if (browserOpen) useMa2ReadStore.setState({ browserOpen: false }); if (externalPanel) onLibrary(); };
  const showingLibrary = !externalPanel && !browserOpen;
  const selectCategory = (id: string | null, fresh = false): void => {
    setCustomCategory(id);
    setFreshFolder(fresh);
    setSection(id === presetEffectsCategoryId ? 'presets' : id ? 'category' : 'console');
    showLibrary();
  };
  const drag = useLightingFolderDrag(id => selectCategory(id, true), notify);
  const previewFolder = menu.find(item => item.categoryId === drag.preview && item.visible);
  const previewEntries = useMemo(() => previewFolder && folders ? folders.entries.filter(entry => entry.categoryIds.includes(previewFolder.categoryId)) : [], [folders, previewFolder]);
  const presetsOpen = showingLibrary && section === 'presets';
  const panel = browserOpen ? null : externalPanel ?? (section === 'songLights' ? songLights : null);
  const consoleMaterials = section === 'console' || !activeFolder;
  const usePropertiesColumn = consoleMaterials && section !== 'picture';
  const composer = !presetsOpen && !browserOpen && !layoutOpen && editorOpen ? <LightingCueComposer key={eventId ?? templateId ?? 'draft'} details={pointDetails} templateId={templateId} document={document} eventId={eventId} playhead={playhead} durationMs={durationMs} ingredients={ingredients} onIngredients={commitIngredients} onChange={onChange} onNew={close} disabled={disabled} onDropMaterial={transfer => {
    try {
      const effect = transfer.getData(EFFECT_DRAG);
      if (effect) { addIngredient(effect); return; }
      const raw = transfer.getData(CONSOLE_CUE_DRAG);
      if (raw) { const value = consoleCueDragSchema.parse(JSON.parse(raw)); addConsoleCue(value.sequence, value.cue, value.name, value.executor, value.attributes, value.includeTracking, value.valueEdits); }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  }} /> : null;
  const navigation = <nav className="lighting-material-navigation" aria-label="灯光素材主菜单">
    <button data-section="console" aria-pressed={browserOpen || (section === 'console' && showingLibrary)} onClick={() => { setSection('console'); showLibrary(); }}><Layers/><span>控台素材</span></button>
    <Button data-section="picture" icon={MonitorPlay} aria-pressed={showingLibrary && section === 'picture'} onClick={() => { setSection('picture'); showLibrary(); }}><span>编辑器画面</span></Button>
    <button data-section="presets" data-cue-folder={presetEffectsCategoryId} aria-pressed={presetsOpen} data-drop-target={drag.target === presetEffectsCategoryId}
      {...drag.handlers(presetEffectsCategoryId, false)} onClick={() => selectCategory(presetEffectsCategoryId)}>
      <WandSparkles/><span>预设效果</span></button>
    {includesAiLighting && <Button data-section="song-lights" icon={Sparkles} aria-pressed={showingLibrary && section === 'songLights'} onClick={() => { setSection('songLights'); showLibrary(); }}>AI 编灯</Button>}
    <LightingCustomCategories host={previewHost ?? folderHost} key={project?.projectId} context={folderContext} onContext={setFolderContext} items={menu} drag={drag} selected={previewFolder?.categoryId ?? (showingLibrary && section === 'category' ? activeFolder?.categoryId ?? null : null)} onSelect={selectCategory}/>
  </nav>;
  const sidebar = <div className="lighting-workbench-nav effect-library-actions">{navigation}</div>;
  return <section className="lighting-effect-dock lighting-material-layout" style={split.style} aria-label="灯光素材库" data-editor={!panel && !presetsOpen && !browserOpen && (layoutOpen || (editorOpen && !usePropertiesColumn))} data-sidebar={Boolean(sidebarHost)} data-panel={Boolean(panel)}>
    {sidebarHost ? createPortal(sidebar, sidebarHost) : sidebar}
    {panel ?? <>
      <div className="cue-material-browser">
        {arrangement?.kind === 'desk' && <DraftStage draft={arrangement} playhead={playhead} />}
        {showingLibrary && section === 'picture' ? <div className="lighting-picture-preview editor-preview-row" aria-label="编辑器画面" role="region" ref={pictureRef}>{picture}{!editorOpen && !layoutOpen && pictureProperties}</div> : presetsOpen ? <LiveRigWorkspace>
        <PresetCueShelf entries={folders?.entries ?? []} onAudition={entry => {
          const issue = project && libraryReferenceIssue(project, entry);
          if (issue) notify(issue, 'error'); else onAuditionTemplate(entry.id);
        }} onDragMaterial={drag.begin}
          drop={drag.handlers(presetEffectsCategoryId, false)}/>
      </LiveRigWorkspace> : consoleMaterials || browserOpen ? <Ma2SequencePreview composer={composer} onShowConsole={() => selectCategory(null)} playhead={playhead} onDragMaterial={drag.begin} notify={notify} timelineOpen={browserOpen} onCloseTimelines={() => useMa2ReadStore.setState({ browserOpen: false })} onBrowseTimelines={() => useMa2ReadStore.setState({ browserOpen: true })} document={document} itemId={itemId} onBrowseLayout={browseLayout} onLayoutSettings={()=>setLayoutOpen(true)} onClose={() => setSection('category')} currentPoint={eventId} currentIngredients={ingredients} onUse={addConsoleCue} onClassify={value => { setDraft(value); setSection('category'); }} composing={editorOpen || layoutOpen} /> : <LightingUserLibrary key={`${activeFolder.categoryId}:${freshFolder}`} folderHostRef={setFolderHost} fresh={freshFolder} onFolderContext={(x, y) => setFolderContext({ x, y, item: activeFolder })} folder={activeFolder} menu={menu} onDragMaterial={drag.begin} document={document} draft={draft} onDraftClose={() => setDraft(null)} onBrowse={() => setSection('console')} onAudition={onAuditionTemplate} onCueUse={addConsoleCue} composing={editorOpen || layoutOpen} onStamp={id => editorOpen || layoutOpen ? addIngredient(id) : onStamp(id)} onCompose={id => { onNew(); setTemplateId(id); setDraftOpen(true); const entry = document.templates.find(value => value.id === id); const binding = entry?.track.cueStamp; setIngredients(entry?.members?.map(value => ({ ...value, includeTracking: value.includeTracking ?? defaultTracking })) ?? (entry && binding?.mode === 'fixed' ? [{ name: entry.name, sequence: binding.sequence, cue: binding.cue, executor: binding.executor, delayMs: 0, valueEdits: binding.valueEdits, attributes: binding.attributes, includeTracking: binding.includeTracking ?? defaultTracking }] : [])); }} />}
        {previewFolder && <section className="lighting-folder-drop" data-has-folders={menu.some(item => item.parentId && item.visible)} aria-label={`拖入${previewFolder.name}`} {...drag.handlers(previewFolder.categoryId, false)}>
          <aside className="library-folder-column" ref={setPreviewHost}/><header><strong>{previewFolder.name}</strong><span>{previewEntries.length} 个素材</span></header>
          <p role="status">{drag.copying ? '松开复制到此分类' : '松开移到此分类，按住 Ctrl 可复制'}</p>
          <CuePoolGrid keys={previewEntries.map(entry => entry.id)} cellWidth={148} label="目标分类素材"
            render={index => <span className="folder-preview-entry">{previewEntries[index]!.name}</span>}/>
        </section>}
      </div>
      {!presetsOpen && !browserOpen && layoutOpen ? <>{split.separator}<Ma2LayoutPanel itemId={itemId} key={project?.projectId} document={document} ingredients={newCueIngredients} onIngredients={setNewCueIngredients} onClose={()=>setLayoutOpen(false)}/></> : !usePropertiesColumn && composer ? <>{split.separator}{composer}</> : null}
    </>}
    {error ? <p className="cue-library-error" role="alert">{error}</p> : null}
  </section>;
}
