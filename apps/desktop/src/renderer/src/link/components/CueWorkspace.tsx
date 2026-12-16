import { stopMa2Audition } from '../stores/ma2-audition-store';
import { useWorkbenchTriggerMode } from '../stores/workbench-trigger-mode';
import { useShowGate } from '../stores/show-state-store';
import { useStatusCenter } from '../useStatusCenter';
import { LightingOutputControl } from './LightingOutputControl';
import { PlayerStatusDetails } from './PlayerStatusDetails';

import { useLightingCueAudition } from './useLightingCueAudition';
import { Ma2PendingChanges } from './Ma2PendingChanges';
import { lightingEditHandler } from './lighting-edit-handler';
import { useStoppedRuntimeRecovery } from './useStoppedRuntimeRecovery';
import { LightingEffectDock } from './LightingEffectDock';
import { useMa2ReadStore } from '../stores/ma2-read-store';
import { useLightingLibrarySplit } from './LightingLibrarySplitter';
import { useLightingEffectStamp } from './useLightingEffectStamp';
import { useSongWaveformSource } from './ReferenceWaveform';
import '../lighting-workbench.css';
import '../lighting-workbench-appearance.css';
import { useAudioEditor } from './useAudioEditor';
import { InspectorPanel } from './EditorInspector';
import { AudioInspector } from './AudioInspector';
import { createPortal } from 'react-dom';
import { statusLabel, type ProjectPlayer } from './ProjectPlayerControls';
import { useEditorProgram, useEditorTransport } from './useEditorTransport';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { Button } from '../ui';
import { chooseSongAudio } from './choose-song-audio';
import { addBlankProgram } from './add-blank-program';
import './inspector.css';
import { includesAiLighting,
  replaceActionCommand, addMediaFolderCommand,
  placeEmptyLightingCue,
  moveMediaAssetCommand,
  moveMediaFolderCommand,
  removeVisualLayerCommand,
  removeMediaAssetCommand,
  removeMediaFolderCommand,
  renameMediaAssetCommand,
  renameMediaFolderCommand,
  TimelineStateIndex,
  clipOfMaterialSource,
  LightingTempoMap,
  lightingEventTime,
  programTimeOrigin,
  contentTimeRange,
  timecodeToMilliseconds,
  updateVisualLayerCommand,
  type LinkCommand
} from '@tb/core/link';
import { Clock3, FileVideo2, MonitorPlay } from 'lucide-react';
import { type LightingDocument, type LinkProject } from '@tb/schema';
import { LightingTimelineTools, type LightingTool } from './LightingTimelineTools';
import { useRuntimeStore } from '../stores/runtime-store';
import { LightingTimelineInspector } from './LightingTimelineInspector';
import { useTimelinePlaybackClock } from './useTimelinePlaybackClock';
import { useDocumentStore } from '../stores/document-store';
import { useIntegrationStore } from '../stores/integration-store';
import type { LinkRuntimeCoordinator } from '../runtime/link-runtime-coordinator';
import { PictureInspector } from './PictureTracks';
import { pictureRowActions, pictureTrackIndex, type Row } from './picture-tracks';
import { usePictureSelection } from './usePictureSelection';
import { selectedPictureTools } from './PictureLibrary';
import { useEditorCanvas } from './useEditorCanvas';
import { useLookPreview } from './useLookPreview';
import { EditorPlayer } from './EditorPlayer';
import { ClipGroupInspector, ClipInspector } from './ClipInspector';
import { CommonProperties, type SongSettingsPage } from './CommonProperties';

import { CueInspector } from './CueInspector';
import { CueRundownHeader } from './CueRundownHeader';
import { ReferenceTimeline } from './ReferenceTimeline';

import { pixelTimelineActions } from './pixel-timeline-actions';
import { ResourceLibrary, type ResourceSection, type ObsResource } from './ResourceLibrary';
import { VjMidiTrigger } from './VjMidiTrigger';
import { useVjMixer } from './VjMixer';
import { useAssetAvailability } from './useAssetAvailability';
import { useWorkspaceLayout } from './useWorkspaceLayout';
import { ReferenceStage } from './ReferenceStage';
import { useContentEditRules } from './ContentTracks';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { useReferenceAudioUrl, useLightingDocument } from './useCueWorkspaceSetup';
import { editableTimelineDuration } from './timeline-geometry';
import { useWorkspaceActions } from './workspace-actions';
import type { DocumentActionProps } from './DocumentActions';
import { PendingPictureNotice } from './PendingPictureNotice';
import { useSceneOutput } from './useSceneOutput';
import { PENDING_THIS_PASS, songInPlayer } from '../view-models/picture-on-air';
import { ownKeys } from '../keys/key-owner';
import { useTimelineSegment, type EditorPlayhead } from './editor-playhead';

const PixelTrackEditor = lazy(async () => ({ default: (await import('./PixelTrackEditor')).PixelTrackEditor }));

const PixelMixDesk = lazy(async () => ({ default: (await import('./PixelMixDesk')).PixelMixDesk }));
import { MadrixEditor, QlcEditor } from './PhosphorEditor';
import type { PixelDeskView } from './PixelDeskSelector';
import { usePixelMaterialDraft } from '../stores/pixel-material-draft';
import { EditorPictureRow } from './EditorPictureRow';
import { StageWorkspace, placeStageClip, type StageTab } from './StageWorkspace';

type Props = {
  pixelView?: PixelDeskView;
  workspace?: 'visual' | 'lighting' | 'stage' | 'pixel';
  onIndependent: () => void;
  onOpenProject: () => void;
  onShowProject: () => void;
  player: ProjectPlayer;
  /** The project the player plays from: LinkApp keeps it as it was when playback started, until 停止. */
  playbackProject: LinkProject | null;
  resourceMenu?: { section: ResourceSection; select: (section: ResourceSection) => void; openPixel: () => void; openOutput: () => void };
  sidebarHost: HTMLDivElement | null;
  toolbarHost: HTMLDivElement | null;
  /** The sidebar place for the lighting workbench's console sync controls. */
  syncHost: HTMLDivElement | null;
  coordinator: LinkRuntimeCoordinator | null;
  notify: (message: string, tone?: 'info' | 'error') => void;
  documentActions: DocumentActionProps;
};

function LightingProjectEntry({ project, onShowProject, onOpenProject, onIndependent }: Pick<Props, 'onShowProject' | 'onOpenProject' | 'onIndependent'> & { project: LinkProject | null }) {
  return (
    <section className="empty-panel full">
      <h3>{project ? project.rundown.length ? '工程里还没有选中节目' : '节目单里还没有节目' : '打开工程，为节目编灯'}</h3>
      <div className="home-welcome-actions">
        {project && <Button variant="primary" onClick={project.rundown.length ? onShowProject : () => addBlankProgram(project)}>{project.rundown.length ? '去节目单选择节目' : '新建节目'}</Button>}
        <Button variant={project ? 'secondary' : 'primary'} onClick={onOpenProject}>打开工程</Button>
        <Button variant="secondary" onClick={onIndependent}>单独编灯</Button>
      </div>
    </section>
  );
}

function selectedWorkspaceContent(item: LinkProject['rundown'][number] | null, project: LinkProject | null,
  selectedCueId: string | null, selectedClipId: string | null, selectedAssetId: string | null,
  selected: ReadonlySet<string>, rows: Row[], selectedBlock: string | undefined) {
  const cue = item?.cues.find((candidate) => candidate.id === selectedCueId) ?? null;
  const clip = item?.referenceMediaClips.find((candidate) => candidate.id === selectedClipId) ?? null;
  const selectedAsset = project?.mediaAssets.find((asset) => asset.id === (clip?.assetId ?? selectedAssetId)) ?? null;
  const { transitions } = pictureTrackIndex(rows);
  const transition = cue && selectedBlock && transitions.find(block => block.parent.id === cue.id && block.key === selectedBlock);
  const scene = transition && 'scene' in transition ? transition.scene : cue?.actions.find(action => action.kind === 'obs.setProgramScene');
  const material = clip && transitions.find(block => 'before' in block && block.parent.id === clip.id);
  const lockedLayers = new Set(item?.visualLayers.filter(layer => layer.locked).map(layer => layer.id));
  const locked = cue ? Boolean((cue.layerId && lockedLayers.has(cue.layerId)) || (scene?.transition && transitions.some(block =>
    'scene' in block && block.parent.id === cue.id && block.scene.id === scene.id && block.locked))) :
    Boolean(lockedLayers.size && item?.referenceMediaClips.some(entry => selected.has(entry.id) && entry.layerId && lockedLayers.has(entry.layerId)));
  const pictureTarget = {
    scene: scene?.sceneLayers?.length ? undefined : scene,
    material: material && 'before' in material ? material : undefined,
    transitionLocked: locked || transitions.some(block => 'before' in block && selected.has(block.parent.id) && block.locked),
    locked: cue ? Boolean(cue.layerId && lockedLayers.has(cue.layerId)) : locked,
    clipName: clip && selectedAsset && selectedAsset.kind !== 'audio' ? clip.label : undefined
  };
  return { cue, clip, selectedAsset, pictureTarget };
}

function useWorkspaceTransport(lighting: boolean, player: ProjectPlayer, itemId: string | null, internal: boolean,
  hasAudio: boolean, audioReady: boolean, coordinator: Props['coordinator'], notify: Props['notify']) {
  const selected = useWorkbenchTriggerMode(state => state.mode);
  const modeGate = useShowGate('workbench.trigger');
  const { midiTrigger } = useStatusCenter(player);
  const nativeHeld = internal && player.state.status !== 'stopped' && player.state.status !== 'error';
  const networkPreview = lighting && selected === 'network' && !nativeHeld;
  const externalTransport = internal && !networkPreview;
  const [audioStatus, setAudioStatus] = useState<ProjectPlayer['state']['status']>('stopped');
  const transport = useEditorTransport(player, itemId, externalTransport, notify, coordinator, !hasAudio || audioReady);
  let status = player.state.status;
  if (!externalTransport) {
    status = transport.localTransport;
    if (hasAudio && status !== 'stopped') {
      status = transport.playing && (audioStatus === 'stopped' || audioStatus === 'paused') ? 'preparing' : audioStatus;
    }
  }
  const mode = networkPreview ? 'network' as const : 'mtc' as const;
  const sidebarPlayback = { mode, midiTrigger, modeLocked: transport.playing || nativeHeld || modeGate.kind === 'wait', playback: statusLabel(status) };
  const previewProps = { networkPreview, onAudioStatus: lighting && !externalTransport ? setAudioStatus : undefined };
  return { previewProps, externalTransport, setAudioStatus, transport, sidebarPlayback };
}

function usePicturePanel(lighting: boolean, coordinator: Props['coordinator']) {
  const obs = useIntegrationStore(state => state.obs);
  const inventory = useIntegrationStore(state => state.inventory);
  const { obsCanvas, readingCanvas } = useEditorCanvas();
  const [pictureOpen, setPictureOpen] = useState(false);
  const pictureRef = useCallback((node: HTMLDivElement | null) => setPictureOpen(node !== null), []);
  const pictureVisible = !lighting || pictureOpen;
  const previewCoordinator = !lighting || (pictureOpen && obs.status === 'connected') ? coordinator : null;
  const [transportHost, setTransportHost] = useState<HTMLDivElement | null>(null);
  return { obs, inventory, obsCanvas, readingCanvas, pictureRef, pictureVisible, previewCoordinator, transportHost, setTransportHost };
}

function useWorkspacePicture(project: LinkProject | null, item: LinkProject['rundown'][number] | null,
  playhead: EditorPlayhead, pictureVisible: boolean, obsConnected: boolean, player: ProjectPlayer, playbackProject: LinkProject | null,
  selection: ReturnType<typeof selectedWorkspaceContent>, playing: boolean, projectPath: string | null, notify: Props['notify'], editor: boolean, lowPower: boolean) {
  const timelineIndex = useMemo(() => project && item ? new TimelineStateIndex(project, item) : null, [item, project]);
  const timelineState = useTimelineSegment(playhead, timelineIndex);
  const held = songInPlayer(player.state, project?.playbackSource === 'internal') !== null;
  const gate = useShowGate('editor.preview');
  const { clip, selectedAsset: asset } = selection;
  const canEdit = Boolean(editor && !playing && !held && gate.kind === 'allow' && projectPath && clip && asset && asset.kind !== 'audio');
  const sceneOutput = useSceneOutput(project, pictureVisible ? item?.id ?? null : null, playhead, obsConnected && !canEdit, player, playbackProject, timelineIndex?.output);
  const preview = sceneOutput.preview;
  const single = canEdit && obsConnected && !preview?.scene && preview?.mediaClipIds.size === 1 && clip && preview.mediaClipIds.has(clip.id);
  const [showObs, setShowObs] = useState(false);
  const local = Boolean(single && !showObs);
  const liveLook = obsConnected && (playing || (held && player.state.itemId === item?.id && player.state.pictureTakesEdits === true));
  const previewLook = useLookPreview({ project, projectPath, clip, asset, itemId: item?.id, output: timelineIndex?.output, playhead,
    connected: obsConnected && editor, playerOwns: playing || held, local, notify });
  const source = single && <Button className="preview-source" size="sm" variant="ghost" aria-pressed={local}
    title={local ? '当前是素材预览，点击查看 OBS 实际画面' : '当前是 OBS 画面，点击直接预览这段素材'}
    onClick={() => setShowObs(value => !value)}>{local ? '素材预览' : 'OBS 画面'}</Button>;
  return { timelineIndex, timelineState, sceneOutput, local, liveLook, previewLook, source, pictureLayout: pictureVisible && !lowPower };
}

function TimelineHeightSplitter({ layout }: { layout: ReturnType<typeof useWorkspaceLayout> }) {
  return <button className="workspace-splitter horizontal" aria-label="调整时间线高度" {...ownKeys('ArrowUp', 'ArrowDown')}
    onPointerDown={event => layout.beginResize('timeline', event)} onKeyDown={event => layout.resizeWithKeyboard('timeline', event)} />;
}

const SongLightWorkspace = includesAiLighting ? lazy(async () => ({ default: (await import('./SongLightWorkspace')).SongLightWorkspace })) : null;

function usePixelWorkspace(item: LinkProject['rundown'][number] | null, openPixel: (() => void) | undefined, locked: boolean,
  showProperties: () => void, notify: Props['notify']) {
  const [pixelId, setPixelId] = useState<string | null>(null);
  const [pixelInspector, setPixelInspector] = useState<HTMLDivElement | null>(null);
  const [pixelLibraryHost, setPixelLibraryHost] = useState<HTMLDivElement | null>(null);
  const pixelActions = item && openPixel ? pixelTimelineActions(item, locked, id => {
    showProperties();
    setPixelId(id);
    openPixel();
  }, notify) : null;
  return { pixelId, setPixelId, pixelInspector, setPixelInspector, pixelLibraryHost, setPixelLibraryHost, pixelActions };
}

export function CueWorkspace({ resourceMenu, pixelView = 'mix', workspace = 'visual', onIndependent, onOpenProject, onShowProject, syncHost, player, playbackProject, sidebarHost, toolbarHost, coordinator, notify, documentActions }: Props): JSX.Element {
  const dedicatedStage = workspace === 'stage';
  const lampDesk = workspace === 'pixel' && pixelView !== 'edit';
  const [stageTab, changeStageTab] = useState<StageTab>('phosphor');
  const lightingWorkspace = workspace === 'lighting';
  const librarySplit = useLightingLibrarySplit();
  // Low power only unloads the video editor's preview; the lighting workbench keeps its full timeline layout.
  const lowPower = useDisplayPreferences((state) => state.lowPower) && !lightingWorkspace;
  const project = useDocumentStore((state) => state.project);
  const projectPath = useDocumentStore((state) => state.path);
  const documentId = useDocumentStore((state) => state.documentId);
  const execute = useDocumentStore((state) => state.execute);
  const currentItemId = useEditorProgram(player, project?.playbackSource === 'internal', notify);
  const item = project?.rundown.find((candidate) => candidate.id === currentItemId) ?? null;
  const audioUrl = useReferenceAudioUrl({ item, projectPath, notify });
  const { obs, inventory, obsCanvas, readingCanvas, pictureRef, pictureVisible, previewCoordinator, transportHost, setTransportHost } = usePicturePanel(lightingWorkspace || lampDesk || dedicatedStage, coordinator);
  const vjMixer = useVjMixer(dedicatedStage ? obs.status : 'disconnected');
  const [selectedAssetId, setSelectedAssetId] = useState<string | null>(null);
  const [selectedObsResource, setSelectedObsResource] = useState<ObsResource | null>(null);
  const { externalTransport, previewProps, setAudioStatus, sidebarPlayback, transport } = useWorkspaceTransport(
    lightingWorkspace, player, currentItemId, project?.playbackSource === 'internal', Boolean(item?.referenceAudio), Boolean(audioUrl),
    previewCoordinator, notify);
  const { playhead, playing, preparing, setPlayheadMs, setPlaying, reset, clock, stop, stopForEdit } = transport;
  const [lightingSelection, setLightingSelection] = useState<{ trackId: string; clipId: string | null; eventId?: string; eventIds?: string[] } | null>(null);
  const runtimeState = useRuntimeStore((state) => state.state);
  const stageEditingLocked = project?.playbackSource !== 'internal' && runtimeState !== 'idle';
  const audioEditor = useAudioEditor(item, projectPath, playing || runtimeState !== 'idle' && !(externalTransport && player.state.status === 'paused' && runtimeState === 'paused'), notify, stopForEdit);
  const { rows, selectedBlock, selectedBlocks, selectBlock, selected, selectClips, selectedClipId, selectedCueId, setSelectedClipId, setSelectedCueId } = usePictureSelection(project, lightingWorkspace, item, audioEditor.setSelectedId, setLightingSelection);
  useStoppedRuntimeRecovery(externalTransport, player, runtimeState, coordinator, notify);
  const [songSettingsPage, setSongSettingsPage] = useState<SongSettingsPage>('playback');
  const [lightingTool, setLightingTool] = useState<LightingTool | null>(null);
  const [lightingPreview, setLightingPreview] = useState(false);
  const [pointDetails, setPointDetails] = useState(false); const { open: analysisOpen, setOpen: setAnalysisOpen, host: analysisHost, setHost: setAnalysisHost, show: openMusic } = useMusicPanel(lightingWorkspace, Boolean(selectedCueId || selectedClipId), () => setLightingTool(null), () => { setLightingSelection(null); setSelectedCueId(null); setSelectedClipId(null); audioEditor.select(null); });
  const [cueSelectionVersion, setCueSelectionVersion] = useState(0);
  const showCommonProperties = (): void => { setSongSettingsPage('playback'); setAnalysisOpen(false); audioEditor.select(null); setLightingSelection(null); setSelectedCueId(null); setSelectedClipId(null); setLightingTool(null); setPointDetails(false); };
  const { pixelId, setPixelId, pixelInspector, setPixelInspector, pixelLibraryHost, setPixelLibraryHost, pixelActions } =
    usePixelWorkspace(item, workspace === 'pixel' ? resourceMenu?.openPixel : undefined, playing || preparing || runtimeState !== 'idle', showCommonProperties, notify);
  const openLightingTool = (tool: LightingTool): void => { if (tool === 'tempo') { showCommonProperties(); setSongSettingsPage('timing'); } else { setAnalysisOpen(false); setPointDetails(false); if (lightingWorkspace) useMa2ReadStore.setState({ browserOpen: false }); setLightingTool(tool); } };
  const assetAvailability = useAssetAvailability(projectPath, project, notify);
  const workspaceLayout = useWorkspaceLayout(notify, workspace === 'pixel' ? 'pixel' : 'editor');
  const runCommand = createCommandRunner(execute, notify);
  const lightingDocument = useLightingDocument(item);
  const selectAudio = (id?: string): void => { setAnalysisOpen(false); setLightingSelection(null); setSelectedCueId(null); setSelectedClipId(null); audioEditor.select(id ?? audioEditor.selectedId ?? audioEditor.segments[0]?.id ?? null); };
  const audition = useLightingCueAudition(lightingDocument, project?.projectId, item, notify);
  const durationMs = useWorkspaceDuration(project, item, lightingDocument);
  const cueDuration = item?.referenceAudio?.durationMs ?? Math.max(60_000, durationMs + 1000);
  const effectStamp = useLightingEffectStamp(item?.id ?? null, lightingDocument, cueDuration, notify);
  const changeLighting = lightingEditHandler({ itemId: item?.id ?? null, project, notify });
  const selectCreatedCue = (document: LightingDocument, id: string): void => { const selection = cueSelection(document, id); if (!selection) return; showCommonProperties(); setLightingSelection(selection); setPointDetails(true); };
  useEffect(() => { setPixelId(null); setSongSettingsPage('playback'); setAnalysisOpen(false); reset(); setAudioStatus('stopped'); setSelectedCueId(null); setSelectedClipId(null); setLightingSelection(null); setLightingPreview(false); setLightingTool(null); }, [currentItemId, documentId, item?.referenceAudio?.relativePath, item?.referenceAudio?.sha256, reset, setAnalysisOpen, setAudioStatus, setPixelId, setSelectedClipId, setSelectedCueId]);
  const selection = useMemo(() => selectedWorkspaceContent(item, project, selectedCueId, selectedClipId, selectedAssetId, selected, rows, selectedBlock),
    [item, project, selectedCueId, selectedClipId, selectedAssetId, selected, rows, selectedBlock]);
  useTimelinePlaybackClock({ playing: playing && !item?.referenceAudio && !externalTransport, playhead, durationMs, itemId: item?.id ?? null, onPlayheadChange: setPlayheadMs, onPlayingChange: setPlaying });
  const timelineReferenceAudio = useSongWaveformSource(item?.referenceAudio, projectPath, audioUrl);
  const { timelineIndex, timelineState, sceneOutput, liveLook, previewLook, local, source, pictureLayout } = useWorkspacePicture(project, item, playhead, pictureVisible, obs.status === 'connected', player, playbackProject, selection, playing, projectPath, notify, !lightingWorkspace && !lowPower, lowPower);
  const { cue, clip, selectedAsset, pictureTarget } = selection;
  const workspaceActions = useWorkspaceActions({ project, projectPath, documentId, item, cue, playhead, coordinator, execute, notify, setSelectedCueId, setSelectedClipId, setSelectedAssetId, setSelectedObsResource }), editRules = useContentEditRules(project, item);
  const lampPanel = workspace === 'pixel' && resourceMenu && <PixelMixDesk sidebar={sidebarHost} key={documentId + ':' + currentItemId} visible={pixelView === 'mix'} item={item} actions={pixelActions} position={() => playhead.read()} openProject={project ? onShowProject : onOpenProject} settings={resourceMenu.openOutput} edit={material => { usePixelMaterialDraft.getState().choose(material, 'draft'); resourceMenu.openPixel(); }} />;
  const lampEditor = pixelView === 'qlc' ? <QlcEditor /> : pixelView === 'original' ? <MadrixEditor /> : null;
  if (!project && workspace === 'pixel') return <div className="lamp-empty-workspace">{lampEditor ?? (pixelView === 'mix' ? lampPanel : <section className="empty-panel"><h3>打开工程，编辑节目灯效</h3></section>)}<section className="lamp-empty-timeline" aria-label="节目时间线"><h3>节目时间线</h3><p>打开工程后，在播放头添加灯效片段。</p><Button size="sm" onClick={onOpenProject}>打开工程</Button></section></div>;
  if (!project || !workspaceActions || (lightingWorkspace && !item)) return lightingWorkspace ? <LightingProjectEntry project={project} onIndependent={onIndependent} onOpenProject={onOpenProject} onShowProject={onShowProject} /> : <div className="empty-panel full"><Clock3 /><h3>还没打开工程</h3><p>新建或打开工程后，就可以添加素材和 OBS 场景、来源。</p></div>;
  const { importMedia, addAssetClip, addObsResource, moveClip, moveClipToTop, trim, splitClip, duplicateClip, pasteClip, duplicateCue, transformClip, sendClipLookToObs, moveCue, removeClip, removeCue, setClipEmbeddedAudioEnabled, refreshObs, testAction } = workspaceActions;

  const clipGroup = { ...workspaceActions.clipGroup, selected, select: selectClips };
  const blocks = pictureRowActions(rows, selectedBlocks ?? selectedBlock, selectBlock, clipGroup, (id, scene) => { if (item) runCommand(replaceActionCommand(item.id, id, scene)); },
    timelineIndex, project.timebase.frameRate, message => notify(message, 'error'), selectedCueId);
  const pixelOpen = workspace === 'pixel';
  const selectedPixelId = pixelOpen && !selectedClipId && !selectedCueId && !audioEditor.selected && !lightingSelection ? pixelId : null;
  const splitTimeline = lampDesk || pictureLayout;
  const canvas = obsCanvas ?? project.outputCanvas;
  const stage = <ReferenceStage localMaterial={local && !readingCanvas}
    scenePreview={sceneOutput.preview?.scene ?? null}
    activeMediaClipIds={sceneOutput.preview?.mediaClipIds ?? null}
    itemTitle={item?.title ?? null} timelineIndex={timelineIndex} timelineState={timelineState} outputCanvas={canvas}
    selectedAsset={selectedAsset} selectedClipId={selectedClipId} selectedCueId={selectedCueId}
    projectPath={projectPath} obsStatus={obs.status} obsSceneCount={inventory?.scenes.length ?? 0}
    obsInputCount={inventory?.inputs.length ?? 0} obsInventory={inventory}
    playhead={playhead} playing={playing} mutePreviewAudio={local || lightingWorkspace || externalTransport}
    onSelectClip={setSelectedClipId} onSelectCue={setSelectedCueId}
    onSelectObsResource={setSelectedObsResource} onTransformClip={(id, transform, placement) => transformClip(id, transform, undefined, canvas, placement)}
    materialClipOf={item ? (sourceName, at) => clipOfMaterialSource(project, item.id, sourceName, selectedClipId, at) : undefined} onMoveClipToTop={moveClipToTop}
    onRemoveClip={removeClip} onDropObsResource={(resource, at, layer) => { if (!dedicatedStage) addObsResource(resource, at, layer); }} />;
  const inspectorSplitter = <button className="workspace-splitter vertical" aria-label="调整属性面板宽度" {...ownKeys('ArrowLeft', 'ArrowRight')} onPointerDown={(event) => workspaceLayout.beginResize('inspector', event)} onKeyDown={event => workspaceLayout.resizeWithKeyboard('inspector', event)} />;
  const mediaTitle = selectedAsset?.kind === 'video' ? '视频片段' : selectedAsset?.kind === 'image' ? '图片片段' : '音效片段';
  const inspectorTitle = blocks.selected ? (blocks.selected.kind === 'effect' ? '特效属性' : '转场属性') : selected.size > 1 ? `已选 ${selected.size} 个素材片段` : lightingSelection ? '灯光属性' : cue ? '画面与动作' : clip ? (lightingWorkspace ? '媒体属性' : mediaTitle)
    : analysisOpen ? '音乐识别' : audioEditor.selected ? '音频剪辑' : lightingWorkspace ? '属性' : '歌曲设置';
  const inspector = <InspectorPanel title={inspectorTitle} key={lightingSelection ? `track:${lightingSelection.trackId}` : cue?.id ?? clip?.id ?? currentItemId}
    backLabel={lightingWorkspace ? '常用设置' : '返回歌曲设置'} onBack={lightingSelection || cue || clip || analysisOpen || audioEditor.selected ? showCommonProperties : undefined}>
    {blocks.selected ? <PictureInspector key={blocks.selected.key} panel={blocks} block={blocks.selected} transitions={obs.status === 'connected' ? inventory?.transitions ?? [] : []} /> : lightingSelection ? <div className="lighting-inspector-host"><LightingTimelineInspector onOpenTools={openLightingTool} onError={(message) => notify(message, 'error')} preview={lightingPreview} onPreviewChange={setLightingPreview} document={lightingDocument} trackId={lightingSelection.trackId} selectedClipId={lightingSelection.clipId} selectedEventId={lightingSelection.eventId ?? null} selectedEventIds={lightingSelection.eventIds ?? []} onSelect={(trackId, clipId) => setLightingSelection({ trackId, clipId })} onChange={changeLighting} /></div> : cue && item ? <CueInspector canvas={canvas} itemId={item.id} cue={cue} frameRate={project.timebase.frameRate} inventory={inventory} execute={execute} testAction={testAction} /> : clip && selected.size > 1 ? <ClipGroupInspector group={clipGroup} anchor={clip} playhead={playhead} /> : clip && item && selectedAsset ? <ClipInspector
          clip={clip} group={clipGroup} canvas={canvas} readingCanvas={readingCanvas} asset={selectedAsset} onPreview={previewLook} live={liveLook} locked={item.visualLayers.some(layer => layer.id === clip.layerId && layer.locked)}
          itemId={item.id} notify={notify}
          onTransform={(transform, group, placement) => transformClip(clip.id, transform, group, canvas, placement)} onSendLookToObs={() => sendClipLookToObs(clip.id)}
          onEmbeddedAudioEnabled={(embeddedAudioEnabled) => setClipEmbeddedAudioEnabled(clip.id, embeddedAudioEnabled)}
          onRemove={() => removeClip(clip.id)}
        /> : analysisOpen ? <div className="music-analysis-host" ref={setAnalysisHost} /> : audioEditor.selected ? <AudioInspector editor={audioEditor} playhead={playhead} onRecognise={openMusic} /> : item ? <CommonProperties page={songSettingsPage} onPage={setSongSettingsPage} key={item.id} item={item} document={lightingDocument} disabled={playing || runtimeState !== 'idle'} onChange={changeLighting} notify={notify} /> : <div className="inspector-empty"><FileVideo2 /><h3>先选择节目</h3></div>}
  </InspectorPanel>;
  const playerPreview = <EditorPlayer expandable={!lightingWorkspace} title={item?.title} source={source} transportHost={setTransportHost}>{stage}</EditorPlayer>;
  return <div className={`cue-studio${lightingWorkspace ? ' lighting-workbench' : ''}${lowPower ? ' low-power-workspace' : ''}`} data-inspector={true}>
    {!lightingWorkspace && item && lightingTool && lightingTool !== 'tempo' ? <LightingTimelineTools key={item.id} tool={lightingTool} document={lightingDocument} programName={item.title} disabled={playing || runtimeState !== 'idle'} notify={notify} onChange={changeLighting} onClose={() => setLightingTool(null)} /> : null}
    {toolbarHost ? createPortal(<CueRundownHeader lightingWorkspace={lightingWorkspace} item={item} onAddFirst={project.rundown.length ? undefined : () => addBlankProgram(project)} notify={notify} documentActions={documentActions} />, toolbarHost) : null}
    {lightingWorkspace && syncHost ? createPortal(<Ma2PendingChanges key={item?.id} lighting={lightingDocument} selectedEvent={lightingSelection?.eventId} notify={notify} {...sidebarPlayback} />, syncHost) : null}
    <div className={`cue-studio-grid${lightingSelection ? ' has-lighting-editor' : ''}`} style={workspaceLayout.style}>
      {sidebarHost && pixelOpen && !lampDesk && createPortal(<div className="editor-resource-sidebar"><div className="pixel-library-host" ref={setPixelLibraryHost} /></div>, sidebarHost)}
      {sidebarHost && workspace === 'visual' ? createPortal(<ResourceLibrary section={resourceMenu?.section ?? 'local'} onSection={resourceMenu?.select}
        folders={project.mediaFolders} assets={project.mediaAssets}
        assetAvailability={assetAvailability} projectPath={projectPath}
        inventory={inventory} obsStatus={obs.status}
        selectedAssetId={selectedAsset?.id ?? selectedAssetId}
        selectedObsResourceId={selectedObsResource?.id ?? null}
        onImport={(files, folderId) => void importMedia(files, folderId)}
        pictureTools={selectedPictureTools(pictureTarget, clipGroup, playhead, blocks, action =>
          cue && item && runCommand(replaceActionCommand(item.id, cue.id, action)) ? cue.id : undefined)}
        onAddFolder={(name, parentId) => { runCommand(addMediaFolderCommand({ id: crypto.randomUUID(), name, parentId })); }}
        onRenameFolder={(folderId, name) => { runCommand(renameMediaFolderCommand(folderId, name)); }}
        onMoveFolder={(folderId, parentId) => { runCommand(moveMediaFolderCommand(folderId, parentId)); }}
        onRemoveFolder={(folderId) => { runCommand(removeMediaFolderCommand(folderId)); }}
        replaceCount={selected.size} onSelectAsset={(assetId, keepClips) => { setSelectedAssetId(assetId); if (!keepClips) setSelectedClipId(null); setSelectedObsResource(null); }}
        onAddAssetToTimeline={(assetId, mode) => mode === 'replace' ? workspaceActions.clipGroup.editPicture([...selected], { assetId }) : addAssetClip(assetId,
          mode === 'append' && item ? contentTimeRange(item, project.timebase.frameRate)?.endMs ?? 0 : playhead.read(), undefined, mode === 'picture')}
        onRenameAsset={(assetId, name) => runCommand(renameMediaAssetCommand(assetId, name))}
        onMoveAsset={(assetId, folderId) => runCommand(moveMediaAssetCommand(assetId, folderId))}
        onRemoveAsset={(assetId) => {
          if (runCommand(removeMediaAssetCommand(assetId)) && selectedAssetId === assetId) setSelectedAssetId(null);
        }}
        onRefreshObs={() => void refreshObs()}
        onAddObsResource={addObsResource}
        onSelectObsResource={setSelectedObsResource}
      />, sidebarHost) : null}
      <main className="timeline-workbench" data-editor-picture={splitTimeline} style={lightingWorkspace && !pictureLayout ? librarySplit.style : undefined}>
        {lightingWorkspace && !pictureLayout ? librarySplit.separator : null}
        {dedicatedStage && <StageWorkspace key={documentId} importedAssetId={selectedAssetId} project={project} path={projectPath} itemId={currentItemId} inspect={setSelectedCueId} details={cue ? inspector : null} mixer={vjMixer}
          playhead={playhead} tab={stageTab} changeTab={changeStageTab} sidebar={sidebarHost} inventory={inventory} lowPower={lowPower}
          locked={stageEditingLocked} schedule={workspaceActions.addVjCue}
          importFiles={(files, place) => void importMedia(files, null, 'vj-library', place)} notify={notify}
          midi={<VjMidiTrigger onAdd={item ? workspaceActions.addMidiCue : undefined} onSend={coordinator ? action => coordinator.testAction(action) : undefined} />} />}
        <Suspense fallback={null}>{lampPanel}</Suspense>{pixelOpen && lampEditor}
        {!dedicatedStage && !lightingWorkspace && !lampDesk && <EditorPictureRow pixelOpen={pixelOpen} lowPower={lowPower} stage={playerPreview} splitter={inspectorSplitter} inspectorRef={setPixelInspector}
          inspector={inspector}
          pixelEditor={pixelOpen && resourceMenu && (item && pixelActions ? <Suspense fallback={<p>正在打开灯箱…</p>}><PixelTrackEditor libraryHost={pixelLibraryHost} inspectorHost={pixelInspector} selectedId={selectedPixelId} actions={pixelActions} seek={playing || preparing ? undefined : setPlayheadMs} key={item.id} item={item} playhead={playhead} frameRate={project.timebase.frameRate} mtcPosition={() => programTimeOrigin(item) + playhead.read()} onOutput={resourceMenu.openOutput} /></Suspense> : <p>选择节目后即可编排灯箱。</p>)} />}
        {splitTimeline && !dedicatedStage ? <TimelineHeightSplitter layout={workspaceLayout} /> : null}
        {dedicatedStage && stageTab === 'screen' ? null : item && timelineIndex && timelineState && editRules ? <ReferenceTimeline key={workspace} workspaceMode={workspace} importStageFiles={(files, at, layer) => void workspaceActions.importVjToTimeline(files, at, layer)} selectedPixelId={selectedPixelId} showPixelLane={pixelOpen}
          {...pixelActions} stageEditingLocked={stageEditingLocked} onStageDropError={message => notify(message, 'error')} onStageClipDrop={placeStageClip(project, workspaceActions.addVjCue)} geometry={timelineIndex.geometry} analysisPanel={{ host: analysisHost, open: analysisOpen, onOpen: openMusic, onClose: () => setAnalysisOpen(false) }} outputControl={lightingWorkspace ? <>{project ? <LightingOutputControl project={project} item={item} midiTrigger={sidebarPlayback.midiTrigger} /> : null}{externalTransport && (player.state.notice || player.state.error || player.state.fault) ? <PlayerStatusDetails error={player.state.error} errorTitle={player.state.errorTitle} notice={player.state.notice} fault={player.state.fault ?? null} engine={player.engine} /> : null}</> : undefined} transportStatus={lightingWorkspace ? undefined : <PendingPictureNotice notice={sceneOutput.marks.notice} />} onPresetDrop={lightingWorkspace ? (draft, ms) => void effectStamp.stampPreset(draft, ms) : undefined} onEffectDrop={lightingWorkspace ? effectStamp.stamp : undefined} onConsoleCueDrop={lightingWorkspace ? effectStamp.stampConsoleCue : undefined} lightingWorkspace={lightingWorkspace}
          audioEditor={audioEditor} onSelectAudio={selectAudio} externalTransport={externalTransport} transportClock={clock} onStop={()=>{stop();setAudioStatus('stopped');void stopMa2Audition(lightingWorkspace ? 'stop-console' : 'stop').catch((error:unknown)=>notify(error instanceof Error?error.message:String(error),'error'));}} onDeselect={() => { setPixelId(null); audioEditor.select(null); setLightingSelection(null); setSelectedCueId(null); setSelectedClipId(null); setPointDetails(false); }} onHint={(message, tone = 'info') => notify(message, tone)}
          lighting={{ onFileCues: lightingWorkspace ? effectStamp.fileTimelineCues : undefined, onCreateCue: lightingWorkspace ? ms => { const id = crypto.randomUUID(); const next = placeEmptyLightingCue(lightingDocument, id, ms, cueDuration); if (!changeLighting(next, '添加空 Cue')) return; selectCreatedCue(next, id); } : undefined, onClearSelection: () => { setLightingSelection(null); setPointDetails(false); }, onAuditionEvent: audition.select, onOpenTools: openLightingTool, detailOpen: lightingTool !== null, onError: (message) => notify(message, 'error'), preview: lightingPreview, onPreviewChange: setLightingPreview, mtcOrigin: () => programTimeOrigin(item), document: lightingDocument, selectedClipId: lightingSelection?.clipId ?? null, selectedEventId: lightingSelection?.eventId ?? null, selectedEventIds: lightingSelection?.eventIds ?? [], onSelectEvent: (trackId, clipId, eventId, eventIds) => { setAnalysisOpen(false); setSelectedClipId(null); setSelectedCueId(null); setLightingSelection({ trackId, clipId, eventId, eventIds: eventIds ?? [eventId] }); if (lightingWorkspace && (!eventIds || eventIds.length <= 1)) { setPointDetails(true); setLightingTool(null); setCueSelectionVersion(value => value + 1); } }, onSelect: (trackId, clipId) => { setSelectedClipId(null); setSelectedCueId(null); setLightingSelection({ trackId, clipId }); }, onChange: changeLighting }}
          projectPath={projectPath}
          assets={project.mediaAssets}
          clips={item.referenceMediaClips}
          cues={item.cues}
          layers={item.visualLayers}
          timelineState={timelineState}
          airtime={sceneOutput.airtime} onAirtime={sceneOutput.marks.onAirtime} pending={sceneOutput.marks.pending.changed} pendingMark={sceneOutput.marks.pendingMark ?? PENDING_THIS_PASS}
          editRules={editRules}
          frameRate={project.timebase.frameRate}
          durationMs={lightingWorkspace && !item.referenceAudio ? cueDuration : durationMs}
          playhead={playhead}
          playing={playing} preparing={preparing}
          {...previewProps} transportHost={lowPower ? null : transportHost} previewPicture={pictureVisible && obs.status === 'connected'}
          referenceAudio={timelineReferenceAudio} musicItem={item} onAddAudio={() => chooseSongAudio(item.id, notify)}
          selectedClipId={selectedClipId} selectedCueId={selectedCueId} group={clipGroup} pictureRows={blocks}
          onPlayheadChange={setPlayheadMs}
          onPlayingChange={setPlaying}
          onPlaybackError={(message) => notify(`试听失败：${message}`, 'error')}
          onSelectClip={setSelectedClipId} onSelectCue={setSelectedCueId}
          onDropAsset={addAssetClip} onDropFiles={(files, start, layer, pictureOnly) => void importMedia(files, null, { start, layer, pictureOnly })}
          onDropObsResource={addObsResource}
          onMoveClip={moveClip}
          onTrim={trim}
          onSetClipEmbeddedAudioEnabled={setClipEmbeddedAudioEnabled}
          onSplitClip={splitClip}
          onDuplicateClip={duplicateClip} onPasteClip={pasteClip} onDuplicateCue={duplicateCue}
          onMoveCue={moveCue}
          onTrackCommand={runCommand}
          onUpdateLayer={(layer) => { runCommand(updateVisualLayerCommand(item.id, layer)); }}
          onDeleteLayer={(layerId) => { runCommand(removeVisualLayerCommand(item.id, layerId)); }}
          onDeleteClip={removeClip}
          onDeleteCue={removeCue}
        /> : <div className="empty-panel studio-empty"><MonitorPlay /><h3>{project.rundown.length ? '先选择当前节目' : '先新建节目'}</h3><p>然后把本地素材或 OBS 场景、来源拖到时间线上。</p></div>}
        {lightingWorkspace && item ? <LightingEffectDock songLights={SongLightWorkspace && <Suspense fallback={null}><SongLightWorkspace key={timelineReferenceAudio?.sha256 ?? item.id} source={timelineReferenceAudio} song={item} blocked={playing || preparing || runtimeState !== 'idle'} onMusic={openMusic} notify={notify}/></Suspense>} pictureRef={pictureRef} picture={lowPower ? stage : playerPreview} pictureProperties={<>{inspectorSplitter}{inspector}</>} itemId={item.id} onCreated={selectCreatedCue} onAuditionTemplate={audition.selectTemplate} sidebarHost={sidebarHost} key={item.id} pointDetails={pointDetails} cueSelectionVersion={cueSelectionVersion} onLibrary={() => { setAnalysisOpen(false); setLightingTool(null); setPointDetails(false); }} externalPanel={analysisOpen ? <div className="music-analysis-host" ref={setAnalysisHost} /> : lightingTool && lightingTool !== 'tempo' ? <LightingTimelineTools inline tool={lightingTool} document={lightingDocument} programName={item.title} disabled={playing || runtimeState !== 'idle'} notify={notify} onChange={changeLighting} onClose={() => setLightingTool(null)} /> : null} eventId={lightingSelection?.eventId} playhead={playhead} durationMs={cueDuration} onNew={showCommonProperties} document={lightingDocument} disabled={false} onStamp={id => effectStamp.stamp(id, externalTransport && playing && clock?.read().ready ? clock.read().positionMs : playhead.read())} onChange={changeLighting} notify={notify} /> : null}
      </main>

    </div>
  </div>;
}


function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}


function createCommandRunner(
  execute: ReturnType<typeof useDocumentStore.getState>['execute'],
  notify: Props['notify']
): (command: LinkCommand) => boolean {
  return (command) => {
    try {
      execute(command);
      return true;
    } catch (error) {
      notify(toMessage(error), 'error');
      return false;
    }
  };
}




function useWorkspaceDuration(project: LinkProject | null, item: import('@tb/schema').RundownItem | null, lightingDocument: LightingDocument): number {
  return useMemo(() => {
    if (!project || !item) return 60_000;
    const map = new LightingTempoMap(lightingDocument.tempos);
    return editableTimelineDuration({
      referenceAudioDurationMs: item.referenceAudio?.durationMs ?? 0,
      media: item.referenceMediaClips.map((candidate) => ({ startMs: timecodeToMilliseconds(candidate.startTimecode, project.timebase.frameRate), durationMs: candidate.durationMs, sourceOffsetMs: candidate.sourceOffsetMs ?? 0 })),
      cues: [...(item.pixelTrack?.cues.slice(-1) ?? []), ...lightingDocument.markers.map((marker) => ({ startMs: marker.endMs ?? marker.startMs, durationMs: 0 })), ...item.cues.map((candidate) => ({ startMs: timecodeToMilliseconds(candidate.timecode, project.timebase.frameRate), durationMs: candidate.durationMs ?? 0 })), ...lightingDocument.tracks.flatMap((track) => track.clips.flatMap((clip) => clip.events.map((event) => { const end = lightingEventTime(clip, event.kind === 'note' ? { ...event, at: event.at + event.duration } : event, map); return { startMs: end, durationMs: 0 }; })))]
    });
  }, [item, project, lightingDocument]);
}


function cueSelection(document: LightingDocument, id: string): { trackId: string; clipId: string; eventId: string } | null {
  for (const track of document.tracks) for (const clip of track.clips) {
    if (clip.events.some(event => event.id === id)) return { trackId: track.id, clipId: clip.id, eventId: id };
  }
  return null;
}

/**
 * The song's music panel (音乐识别, 0.5.9 E11): beside the library on the lighting workbench; in the editor in place of
 * the properties, until a part of the timeline is chosen. `show` opens it; in the editor it also clears the selection.
 */
function useMusicPanel(lightingWorkspace: boolean, partSelected: boolean, closeTools: () => void, clearEditorSelection: () => void) {
  const [open, setOpen] = useState(false);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  useEffect(() => { if (!lightingWorkspace && partSelected) setOpen(false); }, [lightingWorkspace, partSelected]);
  const show = (): void => { closeTools(); if (!lightingWorkspace) clearEditorSelection(); setOpen(true); };
  return { open, setOpen, host, setHost, show };
}
