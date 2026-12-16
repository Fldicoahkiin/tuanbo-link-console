import { usePhosphorTimelineDrop } from './usePhosphorTimelineDrop';
import { stageTimelineDrop, type StageClipPlacement } from './stage-file-drop';
import { useWorkspaceTimeline } from './workspace-timeline-scope';
import { PixelLane } from './PixelLane';
import './editor-timeline.css';
import { useAutomaticMusicAnalysis } from '../runtime/use-automatic-music-analysis';
import { MusicBeatMarkers } from './MusicBeatMarkers';
import { musicRecognitionKey, useMusicBeatSegments } from './useMusicBeatSegments';
import { MusicAnalysisButton } from './MusicAnalysisButton';
import { usePlayheadTimeLabel } from './usePlayheadTimeLabel';
import { useAudioRowHeight } from './useAudioRowHeight';
import { useTimelineStamp } from './useTimelineStamp';
import { TimelinePanelButton } from './TimelinePanelButton';
import { Field, IconButton, Select } from '../ui';
import { useTimelineWheelSeek } from './useTimelineWheelSeek';
import { AudioRowResizeHandle } from './AudioRowResizeHandle';
import { LightingTimelineControls, MusicAnalysisPanelPortal, type LightingTimelineDisplay } from './LightingTimelineControls';
import '../lighting-music.css';
import '../lighting-timeline.css';
import { LightingMusicSectionRow } from './LightingMusicSections';
import { cueEventEntries } from './cue-event-view';
import { WaveformCuePoints } from './WaveformCuePoints';
import { lightingMaterialDropHandlers, type ConsoleCueDrag } from './lighting-material-drag';
import { useFrameValue } from './useFrameValue';
import { timelineMotion } from './timeline-motion';
import { AudioTimelineSegments } from './AudioTimelineSegments';
import { AudioTrackLane } from './AudioTrackLane';
import { DEFAULT_TIMELINE_BEAT_LEVEL, type AudioEditor } from './useAudioEditor';
import { SongPaddingHandles } from './SongPaddingHandles';
import { lightingSnapPoints, markerSnapPoints, timelineSnapPoints } from './timeline-snap-points';
import { useTimelineSnap } from '../stores/timeline-view-store';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { useTimelineAudio, type PlaybackClock } from './useTimelineAudio';
import {
  lightingTrackEnabled, songMusicSource,
  type ContentRef,
  type ResolvedTimelineState
} from '@tb/core/link';
import type { LinkCue, LinkMediaAsset, MtcFrameRate, ReferenceMediaClip, RundownItem, VisualLayer } from '@tb/schema';
import { Music2, MousePointer2, SquareDashedMousePointer, AudioLines, X } from 'lucide-react';
import type { ObsResource } from './ResourceLibrary';
import { useSongWaveform, type ReferenceWaveformSource } from './ReferenceWaveform';
import { useScrollPaint } from './timeline-scroll';
import { waveformDisplay } from '../view-models/waveform-draw';
import { formatTimelineTimecode, snapPointsNear, timelineInteractionTime } from './timeline-geometry';
import { TimelineContextMenu, type TimelineClipboard, type TimelineContext } from './TimelineContextMenu';
import { TimelineToolbar } from './TimelineToolbar';
import { LightingWorkbenchTools } from './LightingRecordingControls';
import { PictureLanes, pictureEditKeys, EditButtons } from './PictureTracks';
import { useBladeTool } from './useBladeTool';
import type { PictureRows } from './picture-tracks';
import { EditorTrackHeadings } from './EditorTrackHeadings';
import { ContentTracks, type ContentEditRules } from './ContentTracks';
import type { Airtime } from './timeline-air';
import { useTimelineViewport } from './useTimelineViewport';
import { timelineLayout, timelineMusicLayout, timelineRulerHeight } from './timeline-layout';
import { LightingHeadings, LightingLanes, type LightingTimelineProps } from './LightingTimeline';
import { TimelineMarkers } from './TimelineMarkers';
import { useLightingPreview } from '../runtime/use-lighting-preview';
import { useEditorPreviewPicture } from '../runtime/use-editor-preview-picture';
import { useKeyCommands } from '../keys/useKeyCommands';
import { keyInTimeline } from '../keys/key-owner';
import { editorEditKeys, editorTransportKeys, timelineEditKeys, timelineTransportKeys, type TimelineSeek } from './timeline-commands';
import { commandKeyLabel, markSplitHintShown, splitHintShown } from '../stores/shortcut-store';
import { usePlayheadPaint, type EditorPlayhead } from './editor-playhead';
import { DragSession } from './drag-session';
import { keyRouter } from '../keys/key-router';
import type { PendingMark } from '../view-models/picture-on-air';

// Animate the two overlays without laying out the timeline on every playback frame.
function movePlayheadOverlay(element: HTMLElement, x: number, playing: boolean): void {
  if (playing) {
    if (element.style.left !== '0px') element.style.left = '0px';
    element.style.translate = `${x}px 0`;
  } else {
    element.style.translate = '';
    element.style.left = `${x}px`;
  }
}

/**
 * The playhead a key moves (the frame steps, Shift+←/→, ↑↓, Home, End): a held key's seeks merged into one per frame
 * drawn (04 设计 4.9, K7); `from` is where the last key put it, drawn or not. A new song drops what is not drawn yet.
 */
function useKeySeek(playhead: EditorPlayhead, itemId: ResolvedTimelineState['itemId'], seek: (milliseconds: number) => void): TimelineSeek {
  const target = useRef<number | null>(null);
  const frame = useFrameValue((milliseconds: number) => { target.current = null; seek(milliseconds); });
  const cancel = frame.cancel;
  useEffect(() => { cancel(); target.current = null; }, [itemId, cancel]);
  return { from: () => target.current ?? playhead.read(), to: milliseconds => { target.current = milliseconds; frame.push(milliseconds); } };
}

function seekTimelineAudio(audio: HTMLAudioElement, milliseconds: number): void {
  const seconds = Number.isFinite(audio.duration) ? Math.min(milliseconds / 1_000, audio.duration) : milliseconds / 1_000;
  // Reassigning the same end position queues another seek/ended cycle.
  if (Math.abs(audio.currentTime - seconds) > 0.001) audio.currentTime = seconds;
}

export type ReferenceTimelineProps = Props;
type Props = {
  onStageClipDrop?: StageClipPlacement;
  stageEditingLocked?: boolean;
  onStageDropError?: (message: string) => void;
  importStageFiles?: (files: File[], at: number, layerId?: string | null) => void;
  workspaceMode?: 'visual' | 'lighting' | 'pixel' | 'stage';
  analysisPanel?: import('./LightingTimelineControls').MusicAnalysisHost | undefined;
  transportStatus?: import('react').ReactNode;
  outputControl?: import('react').ReactNode;
  lightingWorkspace?: boolean;
  transportHost?: HTMLElement | null;
  onPresetDrop?: ((draft: import('./preset-material-drag').PresetDrag, ms: number) => void) | undefined;
  onEffectDrop?: ((effectId: string, ms: number) => void) | undefined;
  onConsoleCueDrop?: ((reference: ConsoleCueDrag, ms: number) => void) | undefined;
  audioRowHeight?: number;
  audioEditor?: AudioEditor;
  onSelectAudio?: (id?: string) => void;
  externalTransport?: boolean;
  networkPreview?: boolean;
  previewPicture?: boolean;
  onAudioStatus?: ((status: import('@tb/core/link').InternalPlayerState['status']) => void) | undefined;
  transportClock?: PlaybackClock | undefined;
  onStop?: () => void;
  /** Esc in the timeline with 「单按 Esc 停止」 off: nothing selected any more (K7). */
  onDeselect?: () => void;
  /** A word for the operator: a one-time hint (S, which split before 0.5.9), what became of a beat tapped with Ctrl+J. */
  onHint?: (message: string, tone?: 'info' | 'error') => void;
  lighting?: LightingTimelineProps;
  projectPath: string | null;
  assets: LinkMediaAsset[];
  clips: ReferenceMediaClip[];
  cues: LinkCue[];
  layers: VisualLayer[];
  timelineState: ResolvedTimelineState;
  geometry: Pick<ResolvedTimelineState, 'clips' | 'visualObsCues'>;
  /** What the output shows of each clip and camera (SceneOutputTimeline.airtime). */
  airtime: Airtime;
  /** What OBS plays by, for the on-air marks: while the song plays, the airtime of the version it started with;
   * null when that version cannot be confirmed (view-models/picture-on-air). */
  onAirtime: Airtime | null;
  /** Parts changed while the song plays, which OBS does not have yet (view-models/pending-picture-edits). */
  pending: ReadonlySet<string>;
  /** What those parts say (view-models/picture-on-air, R9). */
  pendingMark: PendingMark;
  editRules: ContentEditRules;
  frameRate: MtcFrameRate;
  durationMs: number;
  /** Moves every frame while a song plays; the line, the readout and the auto scroll follow it here without a render (0.5.9 E2). */
  playhead: EditorPlayhead;
  referenceAudio: ReferenceWaveformSource | null;
  onAddAudio?: () => void;
  /** The song whose beats the lighting workspace shows and recognises (core songBeats, songMusicSource). */
  showPixelLane?: boolean;
  onPixelDrop?: (key: string | File[], ms: number, active: () => boolean) => Promise<void>;
  onPastePixel?: (cue: import('@tb/schema').PixelCue, at: number) => void;
  selectedPixelId?: string | null;
  pixelLocked?: boolean;
  onPixelEdit?: (cue: import('@tb/schema').PixelCue, change: import('@tb/core/link').PixelTimelineChange) => void;
  onPixelSelect?: ((index: number, seek?: (ms: number) => void) => void) | undefined;
  musicItem?: RundownItem | undefined;
  playing: boolean;
  /** The show is being prepared (联动台播放). */
  preparing?: boolean;
  group: import('./clip-selection').ClipGroup;
  pictureRows?: PictureRows;
  selectedClipId: string | null;
  selectedCueId: string | null;
  onPlayheadChange: (milliseconds: number, pointer?: 'moving' | 'released' | 'cancelled') => void;
  onPlayingChange: (playing: boolean) => void;
  onPlaybackError: (message: string) => void;
  onSelectClip: (clipId: string) => void;
  onSelectCue: (cueId: string) => void;
  onDropAsset: (assetId: string, startMs: number, layerId?: string | null, pictureOnly?: boolean) => void;
  onDropFiles: (files: File[], start: number, layer: string | null, pictureOnly: boolean) => void;
  onDropObsResource: (resource: ObsResource, startMs: number, layerId?: string | null) => void;
  onMoveClip: (clipId: string, startMs: number, layerId?: string | null) => void;
  onTrim: (ref: ContentRef, startMs: number, durationMs: number) => void;
  onSetClipEmbeddedAudioEnabled: (clipId: string, enabled: boolean) => void;
  onSplitClip: (clipId: string, timeMs: number) => void;
  onDuplicateClip: (clipId: string, startMs: number) => void;
  onPasteClip: (clip: ReferenceMediaClip, startMs: number) => void;
  onDuplicateCue: (cueId: string, startMs: number) => void;
  onMoveCue: (cueId: string, timeMs: number, layerId?: string | null) => void;
  onTrackCommand: (command: import('@tb/core/link').LinkCommand) => void;
  onUpdateLayer: (layer: VisualLayer) => void; onDeleteLayer: (layerId: string) => void;
  onDeleteClip: (clipId: string) => void;
  onDeleteCue: (cueId: string) => void;
};

/** The props as this timeline reads them: `playheadMs` is the playhead now, read when it is used (a key, a button). */
type TimelineProps = Props & { readonly playheadMs: number };

const firstCueHintSeen = 'tblink.first-cue-hint.seen.v1';
function FirstCueHint({ message }: { message: string }): JSX.Element | null {
  const [visible, setVisible] = useState(() => localStorage.getItem(firstCueHintSeen) !== '1');
  useEffect(() => {
    if (visible) localStorage.setItem(firstCueHintSeen, '1');
  }, [visible]);
  return visible ? <div className="first-cue-hint"><span>{message}</span>
    <IconButton type="button" label="关闭首个 Cue 建议" icon={X} size="sm" onClick={() => setVisible(false)} />
  </div> : null;
}

/** Both the hint and the markers use the same song-relative Cue positions. */
function useTimelineCuePoints(props: TimelineProps) {
  const document = props.lighting?.document;
  const entries = useMemo(() => document ? cueEventEntries(document) : [], [document]);
  const first = useMemo(() => document && entries.find(entry => !entry.clip.muted && lightingTrackEnabled(document, entry.track)), [entries, document]);
  const recommendedMs = 800;
  let hint = '';
  if (props.lightingWorkspace && document && props.referenceAudio && (first?.ms ?? 0) < recommendedMs) {
    hint = props.referenceAudio.durationMs <= recommendedMs
      ? '这首歌不足以留出起播时间，开头的 Cue 可能漏触发。'
      : `建议把第一个 Cue 放在歌曲开始 ${recommendedMs / 1000} 秒或更晚，太靠前可能漏触发。`;
  }
  const editorCues = useMemo(() => document && !props.lightingWorkspace
    ? new Map(entries.map(entry => [entry.id, entry.cue]))
    : undefined, [document, entries, props.lightingWorkspace]);
  return { entries, hint, editorCues };
}

function useTimelinePreview(props: Props, audioRef: React.RefObject<HTMLAudioElement>) {
  return useLightingPreview({
    network: props.networkPreview === true, startPosition: () => props.playhead.read(),
    enabled: (props.lightingWorkspace === true || (props.lighting?.preview ?? false)) && !props.externalTransport,
    document: props.lighting?.document, mtcOrigin: props.lighting?.mtcOrigin, audioRef,
    playing: props.playing && !props.externalTransport, frameRate: props.frameRate,
    onOutputError: message => (props.lighting?.onError ?? props.onPlaybackError)(`灯光输出遇到问题。${message}`),
    onError: message => { props.onPlayingChange(false); props.onPlaybackError(message); }
  });
}

/** One recognition task and one beat record across the editor, lighting workbench and software desk. */
export function useTimelineMusic(props: Pick<Props, 'projectPath' | 'musicItem' | 'playing' | 'onHint'>, itemId: string | undefined) {
  const musicSource = props.musicItem ? songMusicSource(props.musicItem) : undefined;
  const analysis = useAutomaticMusicAnalysis(props.projectPath, musicSource);
  const beatSegments = useMusicBeatSegments(props.musicItem, analysis, musicRecognitionKey(props.projectPath, itemId, musicSource), props.projectPath, props.playing, props.onHint);
  return { musicSource, analysis, beatSegments };
}

export function ReferenceTimeline(source: Props): JSX.Element {
  const input = useWorkspaceTimeline(source);
  const readOnlyAudio = input.workspaceMode === 'pixel' || input.workspaceMode === 'stage' || input.lightingWorkspace === true;
  const { timelineRef, cueMouseMode, setCueMouseMode, props, layers, audioHeight, setAudioHeight, waveformGain, waveformMode, setWaveformMode } = useTimelineDisplay(input);
  const { musicSource, analysis, beatSegments } = useTimelineMusic(props, props.timelineState.itemId);
  const [musicDisplay, setMusicDisplay] = useState<LightingTimelineDisplay>({ sections: true, markers: true, rawAnalysis: true });
  const musicPanel = { beats: beatSegments, analysis, playhead: props.playhead, source: musicSource, projectPath: props.projectPath, analysisPanel: props.analysisPanel };
  const assets = useMemo(() => new Map(props.assets.map((asset) => [asset.id, asset])), [props.assets]);
  const waveform = useSongWaveform(props.referenceAudio);

  const { audioRef, clock } = useTimelineAudio(props.externalTransport, props.transportClock);
  const onAudioPosition = useEditorPreviewPicture(Boolean(props.previewPicture && props.playing && !props.externalTransport), props.timelineState.itemId,
    audioRef, props.lighting?.onError ?? props.onPlaybackError);
  const wheelSeek = useTimelineWheelSeek(props, audioRef);
  const showPlayheadTime = usePlayheadTimeLabel(timelineRef);
  const viewport = useTimelineViewport(props.durationMs, props.lightingWorkspace ? 220 : undefined, props.lightingWorkspace ? wheelSeek.seek : undefined, props.lightingWorkspace ? props.referenceAudio?.sha256 ?? 'no-audio' : undefined, props.playhead.read());
  const revealTimelineTime = viewport.revealTime;
  const lightingPlayback = useTimelinePreview(props, audioRef);
  const stopPlayback = (): void => { props.onStop?.(); void lightingPlayback.stop().catch((error: unknown) => props.onPlaybackError(error instanceof Error ? error.message : String(error))); };
  // Dragging the playhead (DragSession, the pointer it follows): Escape only stops it following the pointer, and does
  // not stop the show, until the pointer is let go (K5). Nothing is drawn for it, so the page does not draw again.
  const [look, setLook] = useState<ReferenceMediaClip['canvasTransform'] | null>(null);
  const [clipboard, setClipboard] = useState<TimelineClipboard | null>(null);
  const [snapEnabled, setSnapEnabled] = useTimelineSnap(props.lightingWorkspace === true);
  const [snapDistance, setSnapDistance] = useState(14);
  const [clipContext, setClipContext] = useState<TimelineContext | null>(null);
  const cueSnapPoints = useMemo(() => {
    const document = props.lighting?.document;
    const duration = props.referenceAudio?.durationMs ?? props.durationMs;
    let held: { id: string | undefined; points: number[] } | undefined;
    return (id: string | undefined) => {
      if (!held || held.id !== id) held = { id, points: lightingSnapPoints(document, beatSegments.snapPoints, duration, id) };
      return held.points;
    };
  }, [props.lighting?.document, beatSegments.snapPoints, props.referenceAudio?.durationMs, props.durationMs]);
  const seekSnapPointsMs = useMemo(() => props.lightingWorkspace ? lightingSnapPoints(props.lighting?.document, beatSegments.snapPoints, props.referenceAudio?.durationMs ?? props.durationMs) : [...timelineSnapPoints(props.geometry, props.cues, props.frameRate), ...(props.audioEditor?.snapPoints ?? []), ...(props.onPixelSelect ? props.musicItem?.pixelTrack?.cues.flatMap(cue => [cue.startMs, cue.startMs + cue.durationMs]) ?? [] : [])], [props.onPixelSelect, props.musicItem?.pixelTrack, beatSegments.snapPoints, props.lightingWorkspace, props.lighting?.document, props.referenceAudio?.durationMs, props.durationMs, props.cues, props.frameRate, props.geometry, props.audioEditor?.snapPoints]);
  const snapThresholdMs = snapDistance / viewport.pixelsPerSecond * 1_000;
  const stageTimeAt = (x: number) => snap(props, viewport.editTimeAtClientX(x), snapEnabled, seekSnapPointsMs, snapThresholdMs);
  usePhosphorTimelineDrop(props.workspaceMode === 'stage' && !props.stageEditingLocked ? props.timelineState.itemId : null, props.projectPath, timelineRef,
    stageTimeAt, props.onStageClipDrop, props.onStageDropError ?? props.onPlaybackError, id => Boolean(layers.find(layer => layer.id === id)?.locked));
  const musicRow = props.workspaceMode !== 'stage' && musicDisplay.sections && beatSegments.points.length > 0;
  const { sectionRow, rulerHeight } = timelineMusicLayout({ ...props, musicRow }, musicDisplay);
  const cuePoints = useTimelineCuePoints(props);
  const { showAudioTracks, order, positions, audioTop, contentStyle, headingStyle, visualTracks } = timelineLayout({ ...props, sectionRow, musicRow, pixelRow: Boolean(props.onPixelSelect && (props.showPixelLane || props.musicItem?.pixelTrack?.cues.length)) }, viewport.contentWidth, viewport.pixelsPerSecond, viewport.gridSize);
  // The playhead line, the time above it and the page turning while playing follow the playhead straight into the DOM.
  const playheadLine = useRef<HTMLSpanElement>(null);
  const playheadTime = useRef<HTMLElement>(null);
  const { pixelsPerSecond, scroll, viewportWidth } = viewport;
  const timeInset = 60;
  const { frameRate, playing, playhead } = props;
  // Painted on every move of the playhead and of the scroll (the time keeps inside the visible part), not by React.
  const paintPlayhead = useCallback((playheadMs: number) => {
    const at = playheadPlace(playheadMs, pixelsPerSecond, scroll.read().left, viewportWidth, timeInset);
    if (playheadLine.current) movePlayheadOverlay(playheadLine.current, at.left, playing);
    const time = playheadTime.current;
    if (time) {
      movePlayheadOverlay(time, at.timeLeft, playing);
      time.style.visibility = at.visible ? 'visible' : 'hidden';
      const label = formatTimelineTimecode(playheadMs, frameRate);
      if (time.textContent !== label) time.textContent = label;
    }
    if (playing) revealTimelineTime(playheadMs);
  }, [frameRate, pixelsPerSecond, playing, revealTimelineTime, scroll, timeInset, viewportWidth]);
  usePlayheadPaint(playhead, paintPlayhead);
  useScrollPaint(scroll, useCallback(() => paintPlayhead(playhead.read()), [paintPlayhead, playhead]));
  const drawnPlayhead = playheadPlace(playhead.read(), pixelsPerSecond, scroll.read().left, viewportWidth, timeInset);

  const seekPosition = (next: number, updateAudio: boolean, pointer?: 'moving' | 'released'): number => {
    props.onPlayheadChange(next, pointer);
    if (!props.externalTransport && updateAudio && audioRef.current) seekTimelineAudio(audioRef.current, next);
    revealTimelineTime(next);
    return next;
  };
  const seekTo = (milliseconds: number, updateAudio: boolean, snapToEdges = true, pointer?: 'moving' | 'released'): number =>
    seekPosition(snap(props, milliseconds, snapEnabled, snapToEdges ? seekSnapPointsMs : [], snapToEdges ? snapThresholdMs : 0), updateAudio, pointer);
  /** The play button: play from the playhead (from the start once it reached the end), or pause. Space presses it
   * anywhere on this page (0.5.9); while the show is being prepared it waits, so the preparation never starts over. */
  const playPause = (): void => {
    if (props.preparing) return;
    const audioEndMs = props.referenceAudio?.durationMs;
    if (!props.playing && (props.playheadMs >= props.durationMs || (audioEndMs !== undefined && props.playheadMs >= audioEndMs) || audioRef.current?.ended)) seekTo(0, true, false);
    props.onPlayingChange(!props.playing);
  };
  const keySeek = useKeySeek(props.playhead, props.timelineState.itemId, milliseconds => { seekTo(milliseconds, true, false); });
  // Space on this page outside the timeline presses this play button too (the window's Space, K3); the stop keys stop
  // the show and the lighting preview from anywhere on this page (K7: the window's stop finds this one first).
  useKeyCommands('timeline', { 'transport.playPause': playPause, ...(props.onStop ? { 'transport.stop': stopPlayback } : {}) });
  const blocks = props.pictureRows;
  const tool = useBladeTool(props.timelineState.itemId, !props.lightingWorkspace);
  const count = blocks?.rows.length ?? 0, previous = useRef(count);
  useEffect(() => { if (count > previous.current) viewport.revealRow(count - 1); previous.current = count; }, [count, viewport]);
  const edits = (blocks && pictureEditKeys(blocks)) ?? timelineEditKeys(props, clipboard, setClipboard, props.musicItem ? beatSegments.tap : undefined);
  const trims = blocks?.hasBlockFocus ? {} : editorEditKeys(props);
  // The timeline's own keys, with the focus in it (K6, K7).
  useKeyCommands('timeline', {
    ...edits,
    ...timelineTransportKeys({ frameRate: props.frameRate, durationMs: props.lightingWorkspace ? props.referenceAudio?.durationMs ?? props.durationMs : props.durationMs, editPoints: seekSnapPointsMs, playing: props.playing,
      markers: props.lighting && (!props.lightingWorkspace || musicDisplay.markers) ? markerSnapPoints(props.lighting.document.markers) : [], beats: props.lightingWorkspace ? beatSegments.snapPoints : props.audioEditor?.snapPoints ?? [] }, { playPause, onPlayingChange: props.onPlayingChange, seek: keySeek }),
    'view.snap': () => setSnapEnabled(!snapEnabled),
    'view.zoomIn': viewport.zoomIn, 'view.zoomOut': viewport.zoomOut, 'view.zoomFit': viewport.fit,
    ...(props.onDeselect ? { 'edit.deselect': props.onDeselect } : {}),
    ...(props.onHint && !splitHintShown() ? { 'edit.splitMoved': () => { if (markSplitHintShown()) props.onHint?.(`分割改成了 ${commandKeyLabel('edit.split', 'timeline')}，和剪映一样。S 不再分割。`); } } : {})
  }, press => keyInTimeline(press.target));
  useKeyCommands('editor', props.lightingWorkspace ? null : { ...editorTransportKeys(props, playPause, keySeek), ...trims });
  useEffect(() => { setClipboard(null); setLook(null); setClipContext(null); }, [props.timelineState.itemId]);
  const lanePointer = useRulerDrag(props, () => timelineRef.current?.focus(), (x, phase) =>
    seekTo(viewport.timeAtClientX(x), props.lightingWorkspace === true || phase === 'released', true, props.lightingWorkspace ? undefined : phase));
  const pixels = pixelTimeline(props, viewport, ms => seekPosition(ms, true), seekSnapPointsMs, snapEnabled, snapThresholdMs);

  const stamping = useTimelineStamp({ lighting: props.lightingWorkspace ? props.lighting : undefined, get playheadMs() { return props.playhead.read(); }, durationMs: props.referenceAudio?.durationMs ?? props.durationMs, playing: props.playing, frameRate: props.frameRate, clock, onPlayPause: playPause, onPlayingChange: props.onPlayingChange, seek: keySeek });


  return <section
    className="reference-timeline panel" aria-label={input.workspaceMode === 'stage' ? 'VJ 时间线' : input.workspaceMode === 'pixel' ? '灯箱时间线' : '节目时间线'}
    {...(props.workspaceMode === 'stage' && props.onStageClipDrop && stageTimelineDrop(props.importStageFiles, props.onStageClipDrop,
      stageTimeAt))}
    data-workspace={props.workspaceMode} data-lighting-timeline={props.lightingWorkspace === true} style={{ '--waveform-gain': waveformGain } as CSSProperties}
    onContextMenu={(event) => { if (event.defaultPrevented || !(event.target instanceof Element) || !event.target.closest('.timeline-lane')) return; event.preventDefault(); setClipContext({ target: null, x: event.clientX, y: event.clientY }); }}
    onContextMenuCapture={event => { if (!props.lightingWorkspace || !(event.target instanceof Element) || !event.target.closest('.waveform-lane,.waveform-cue-points') || event.target.closest('.waveform-cue-point,.effect-binding-backdrop')) return; event.preventDefault(); event.stopPropagation(); stamping.stamp(viewport.editTimeAtClientX(event.clientX)); }}
    data-duration-ms={props.durationMs} data-waveform-mode={waveformMode}
    ref={timelineRef} data-playhead-time={showPlayheadTime}
    tabIndex={0}
  >
    <div><TimelineToolbar stage={props.workspaceMode === 'stage'} transportHost={props.transportHost} zoom={props.transportHost ? { scale: viewport.pixelsPerSecond, change: viewport.zoomAt } : undefined} edits={props.lightingWorkspace ? null : <EditButtons tool={tool} keys={{ ...edits, ...trims }} active={Boolean(props.selectedClipId || props.selectedCueId || props.audioEditor?.selected)} />} displayControl={props.lightingWorkspace ? <LightingTimelineControls {...musicPanel} onSeek={ms => { viewport.revealTime(ms); seekTo(ms, true, false); }} display={musicDisplay} onDisplayChange={setMusicDisplay} /> : <><MusicAnalysisButton compact beats={beatSegments} analysis={analysis} playhead={props.playhead} open={props.analysisPanel?.open ?? false} onOpen={() => props.analysisPanel?.onOpen()} /><MusicAnalysisPanelPortal {...musicPanel} onSeek={ms => { viewport.revealTime(ms); seekTo(ms, true, false); }} /></>} outputControl={props.outputControl} stampControls={stamping.controls} wheelSeek={props.lightingWorkspace ? wheelSeek : undefined} compact={props.lightingWorkspace === true} tools={props.lightingWorkspace ? <><div className="cue-mouse-modes" role="group" aria-label="鼠标模式"><IconButton label="定位" title="定位：点击或拖动波形、标尺" icon={MousePointer2} aria-pressed={cueMouseMode === 'seek'} onClick={() => setCueMouseMode('seek')} /><IconButton label="框选 Cue" title="框选 Cue：拖动框选，Delete 删除" icon={SquareDashedMousePointer} aria-pressed={cueMouseMode === 'select'} onClick={() => setCueMouseMode('select')} /></div><TimelinePanelButton label="波形显示方式" icon={AudioLines}><Field stacked label="波形显示方式">{(field) => <Select {...field} value={waveformMode} onChange={event => setWaveformMode(event.currentTarget.value)}><option value="rhythm">节奏波形</option><option value="waveform">原始波形</option><option value="spectrum">频谱</option></Select>}</Field></TimelinePanelButton></> : undefined} editPoints={seekSnapPointsMs} snapDistance={snapDistance} onSnapDistanceChange={setSnapDistance} externalTransport={props.externalTransport} onStop={props.onStop ? stopPlayback : undefined} lightingControls={props.lightingWorkspace && props.lighting ? <LightingWorkbenchTools lighting={props.lighting} audioAvailable={Boolean(props.referenceAudio)} clock={clock} onError={props.onPlaybackError} /> : null} onAudioStatus={props.onAudioStatus} playbackReady={lightingPlayback.ready} frameRate={props.frameRate} durationMs={props.durationMs} playhead={props.playhead} playing={props.playing} referenceAudio={props.referenceAudio} snapEnabled={snapEnabled} audioRef={audioRef} onPlayheadChange={props.onPlayheadChange} onAudioPosition={onAudioPosition} onSeek={ms => seekPosition(ms, true)} onPlayPause={playPause} onPlayingChange={props.onPlayingChange} onPlaybackError={props.onPlaybackError} onSnapEnabledChange={setSnapEnabled} onZoomOut={viewport.zoomOut} onFit={viewport.fit} onZoomIn={viewport.zoomIn} />

    {cuePoints.hint && <FirstCueHint key={props.timelineState.itemId} message={cuePoints.hint} />}
    {props.transportStatus}</div><div className="timeline-shell">
      <div className="timeline-heading-viewport" ref={viewport.headingViewportRef} onWheel={viewport.onHeadingsWheel}><div className="timeline-track-headings" style={headingStyle}>
        <div className="track-heading time-heading"><span>时间</span><small>{props.frameRate} fps</small></div>
        {readOnlyAudio && showAudioTracks ? <>
          {props.audioEditor?.tracks.length ? props.audioEditor.tracks.map(track => <div className="track-heading" key={track.id}><Music2 /><span>{track.title}</span></div>) : <div className="track-heading"><Music2 /><span>歌曲音频</span></div>}
          {props.lighting && <LightingHeadings {...props.lighting} durationMs={props.durationMs} />}
        </> : <EditorTrackHeadings editor={props} trackScroller={viewport.trackScroller} order={order} positions={positions} />}
        {pixels?.heading}
        <div className="timeline-new-layer-heading">{props.workspaceMode === 'stage' && !props.layers.length && <span className="track-heading">VJ</span>}</div>
      </div></div>
      <div className="timeline-viewport" ref={viewport.viewportRef} onScroll={viewport.onScroll}>
        <div className="timeline-content" style={contentStyle} {...lightingMaterialDropHandlers({ onPresetDrop: props.onPresetDrop, onEffectDrop: props.onEffectDrop, onConsoleCueDrop: props.onConsoleCueDrop, onError: props.onPlaybackError, timeAtClientX: x => snap(props, viewport.editTimeAtClientX(x), snapEnabled, seekSnapPointsMs, snapThresholdMs) })}>
          {props.lightingWorkspace && props.lighting ? <WaveformCuePoints entries={cuePoints.entries} frameRate={props.frameRate} mode={cueMouseMode} height={audioHeight} lighting={{ ...props.lighting, snapTime: (ms, excludedId) => snap(props, ms, snapEnabled, cueSnapPoints(excludedId), snapThresholdMs) }} pixelsPerSecond={viewport.pixelsPerSecond} top={rulerHeight} view={viewport.view} scroll={scroll} viewportWidth={viewportWidth} durationMs={props.referenceAudio?.durationMs ?? props.durationMs} disabled={false} /> : null}
          {props.lightingWorkspace ? <AudioRowResizeHandle height={audioHeight} rulerHeight={rulerHeight} onChange={setAudioHeight} /> : null}
          <div className="timeline-ruler" data-sections={sectionRow} data-music={musicRow} {...lanePointer}>
            {sectionRow && props.lighting ? <LightingMusicSectionRow onChange={props.lighting.onChange} candidates={undefined} document={props.lighting.document} left={viewport.view.left} width={viewport.view.width} pixelsPerSecond={viewport.pixelsPerSecond} onSeek={ms => { if (!props.playing) seekTo(ms, true, false); }} /> : null}
            {viewport.ticks.filter(tick => (props.lightingWorkspace || props.lighting?.document.music?.ruler !== 'beats') && Math.round(tick.left / viewport.gridSize) % Math.ceil(104 / viewport.gridSize) === 0).map((tick) => <span key={tick.milliseconds} style={{ left: tick.left }}>{props.lightingWorkspace || tick.milliseconds % 1000 ? formatTimelineTimecode(tick.milliseconds, props.frameRate) : formatTimelineTimecode(tick.milliseconds, props.frameRate, true).slice(tick.milliseconds < 3600000 ? 3 : 0, -3)}</span>)}
            <strong ref={playheadTime} className="timeline-current-time" style={{ left: playing ? 0 : drawnPlayhead.timeLeft, visibility: drawnPlayhead.visible ? 'visible' : 'hidden' }}>{formatTimelineTimecode(playhead.read(), props.frameRate)}</strong>
            {props.lighting && (!props.lightingWorkspace || musicDisplay.markers) ? <TimelineMarkers {...props.lighting} hideAnalysis={props.lightingWorkspace === true} pixelsPerSecond={viewport.pixelsPerSecond} timeAtClientX={viewport.editTimeAtClientX} onSeek={ms => seekPosition(ms, true)} /> : null}
            {showAudioTracks && <MusicBeatMarkers beats={beatSegments} view={viewport.view} scroll={scroll} viewportWidth={viewportWidth} pixelsPerSecond={viewport.pixelsPerSecond} top={sectionRow ? 24 : 0} rulerHeight={rulerHeight} showSegments={musicDisplay.sections} showBeats={musicDisplay.rawAnalysis} density={props.lightingWorkspace ? DEFAULT_TIMELINE_BEAT_LEVEL : props.audioEditor?.level ?? DEFAULT_TIMELINE_BEAT_LEVEL} disabled={props.playing} onSeek={ms => seekTo(ms, true, false)} />}
          </div>
          {showAudioTracks && (props.audioEditor?.tracks.length ? props.audioEditor.tracks.map(track => <AudioTrackLane order={positions.get('a:' + track.id)} readOnly={readOnlyAudio} referencePointer={readOnlyAudio ? lanePointer : undefined} playhead={props.playhead} display={props.lightingWorkspace === true ? waveformDisplay(waveformMode) : 'waveform'} key={track.id} track={track} snapTime={ms => snap(props, ms, snapEnabled, seekSnapPointsMs, snapThresholdMs)} editor={props.audioEditor!} projectPath={props.projectPath} pixelsPerSecond={viewport.pixelsPerSecond} view={viewport.view} scroll={scroll} onSelect={id => props.onSelectAudio?.(id)} onSeek={ms => seekTo(ms, true)} />) : <div className="timeline-lane waveform-lane" style={{ order: positions.get('a:') }} {...lanePointer}>
            {waveform.waveform && !waveform.error ? null : <span className={waveform.error ? 'timeline-lane-error' : 'timeline-lane-empty'}>{waveform.error ?? (props.referenceAudio ? '正在生成歌曲音频波形…' : '当前节目还没添加音频')}</span>}
            {props.audioEditor ? <AudioTimelineSegments readOnly={readOnlyAudio} playhead={props.playhead} editor={props.audioEditor} waveform={waveform.waveform} display="waveform" view={viewport.view} scroll={scroll} pixelsPerSecond={viewport.pixelsPerSecond} onSelect={(id) => props.onSelectAudio?.(id)} onSeek={(ms) => seekTo(ms, true)} /> : null}
          </div>)}
          {pixels?.lane}
          {props.audioEditor && !readOnlyAudio ? <SongPaddingHandles padding={props.audioEditor.padding} pixelsPerSecond={viewport.pixelsPerSecond} contentWidth={viewport.contentWidth} viewport={viewport} top={audioTop} height={props.audioRowHeight ?? 76} /> : null}
          {props.lightingWorkspace ? null : <ContentTracks renderPictures={blocks ? newLayer => <PictureLanes newLayer={newLayer} panel={blocks} positions={positions} scale={pixelsPerSecond} rate={frameRate} view={viewport.view}
            focus={() => timelineRef.current?.focus({ preventScroll: true })} seek={ms => { if (!playing) seekTo(Math.min(props.durationMs, Math.max(0, ms)), true, false); }}
            snapAt={ms => snap(props, ms, snapEnabled, seekSnapPointsMs, snapThresholdMs)} /> : undefined}
            blade={tool.blade ? props.onSplitClip : undefined} pictureRows={blocks} projectPath={props.projectPath} layers={props.layers} clips={props.clips} cues={props.cues} assets={assets} frameRate={props.frameRate}
            durationMs={props.durationMs} playhead={props.playhead} timelineState={props.timelineState} airtime={props.airtime} onAirtime={props.onAirtime} pending={props.pending} pendingMark={props.pendingMark}
            group={props.group} selectedClipId={props.selectedClipId} selectedCueId={props.selectedCueId} beatSnapPoints={props.audioEditor?.snapPoints ?? []} markerSnapPoints={markerSnapPoints(props.lighting?.document.markers)} playing={props.playing}
            rules={props.editRules} viewport={viewport} tracks={visualTracks} snap={{ enabled: snapEnabled, thresholdMs: snapThresholdMs }}
            lanePointer={lanePointer} focusTimeline={() => timelineRef.current?.focus()} onSeek={ms => { seekTo(ms, true, false); }}
            onOpenMenu={(target, x, y) => setClipContext({ target, x, y })} onSelectClip={props.onSelectClip} onSelectCue={props.onSelectCue}
            onMoveClip={props.onMoveClip} onMoveCue={props.onMoveCue} onTrim={props.onTrim} onDropAsset={props.onDropAsset} onDropFiles={props.onDropFiles} onDropObsResource={props.onDropObsResource} />}
          {props.lighting ? <LightingLanes {...props.lighting} rowOrder={positions.get('lighting')} cueNumbers={cuePoints.editorCues} cueEndMs={props.referenceAudio ? props.durationMs : 86_399_000} snapTime={(ms) => snap({ ...props, durationMs: 86_399_000 }, ms, snapEnabled, props.lightingWorkspace ? [] : props.audioEditor?.snapPoints ?? [], snapThresholdMs)} getPlaybackPosition={() => props.playing && clock.read().ready ? clock.read().positionMs : props.playheadMs} scrollLeft={viewport.view.left} viewportWidth={viewport.view.width} playhead={props.playhead} timeAtClientX={viewport.editTimeAtClientX} onSeek={ms => seekPosition(ms, true)} pixelsPerSecond={viewport.pixelsPerSecond} /> : null}
          {props.lightingWorkspace ? <div className="timeline-new-layer-drop" /> : null}
          {!props.lightingWorkspace && props.referenceAudio ? <div className="timeline-audio-end" style={{ left: props.referenceAudio.durationMs / 1000 * viewport.pixelsPerSecond }}><span>音频结束{props.durationMs > props.referenceAudio.durationMs ? ` · 内容超出 ${((props.durationMs - props.referenceAudio.durationMs) / 1000).toFixed(2)} 秒` : ''}</span></div> : null}
          {props.referenceAudio && props.durationMs > props.referenceAudio.durationMs ? <div className="timeline-audio-overrun" aria-label="内容超出音频范围" style={{ left: props.referenceAudio.durationMs / 1000 * viewport.pixelsPerSecond, width: (props.durationMs - props.referenceAudio.durationMs) / 1000 * viewport.pixelsPerSecond }} /> : null}
          <span ref={playheadLine} className="timeline-playhead" style={{ left: playing ? 0 : drawnPlayhead.left }} />
        </div>
      </div>
    </div>
    {clipContext ? <TimelineContextMenu look={look} onCopyLook={setLook} context={clipContext} clipboard={clipboard} clips={props.clips} cues={props.cues} layers={props.layers} frameRate={props.frameRate} playhead={props.playhead} actions={props} onCopy={setClipboard} onSeek={(ms) => seekTo(ms, true)} onClose={() => { setClipContext(null); timelineRef.current?.focus(); }} /> : null}
  </section>;
}

function useRulerDrag(props: Pick<Props, 'lightingWorkspace' | 'onPlayingChange' | 'onPlayheadChange' | 'timelineState'>,
  focus: () => void, seek: (clientX: number, phase: 'moving' | 'released') => void) {
  const latest = useRef(props);
  latest.current = props;
  const [drag] = useState(() => new DragSession<number>(globalThis, pointer => {
    if (pointer === null && !latest.current.lightingWorkspace) latest.current.onPlayheadChange(0, 'cancelled');
  }, keyRouter));
  const frame = useFrameValue((x: number) => { if (drag.current() !== null) seek(x, 'moving'); });
  const cancel = frame.cancel;
  useEffect(() => { cancel(); drag.end(); }, [props.timelineState.itemId, cancel, drag]);
  useEffect(() => () => { drag.dispose(); }, [drag]);
  return {
    onPointerDown(event: PointerEvent<HTMLElement>): void {
      if (event.button !== 0) return;
      if (props.lightingWorkspace) props.onPlayingChange(false);
      focus(); drag.begin(event.currentTarget, event.pointerId, event.pointerId); frame.flush(event.clientX);
    },
    onPointerMove(event: PointerEvent<HTMLElement>): void {
      if (drag.current() !== event.pointerId) return;
      timelineMotion.moved(); frame.push(event.clientX);
    },
    onPointerUp(event: PointerEvent<HTMLElement>): void {
      if (drag.current() !== event.pointerId) return;
      cancel(); seek(event.clientX, 'released'); drag.end();
    },
    onPointerCancel(event: PointerEvent<HTMLElement>): void {
      if (drag.current() === event.pointerId) { cancel(); drag.end(); }
    }
  };
}

function snap(
  props: Pick<Props, 'durationMs' | 'frameRate'> & Partial<Pick<Props, 'lightingWorkspace' | 'lighting'>>,
  milliseconds: number,
  enabled: boolean,
  snapPointsMs: readonly number[],
  snapThresholdMs: number
): number {
  return timelineInteractionTime(milliseconds, props.durationMs, props.frameRate, enabled, enabled ? snapPointsNear(snapPointsMs, [milliseconds], snapThresholdMs + 1) : [], snapThresholdMs);
}


/** Where the playhead line and the time above it go: the time keeps `inset` inside the
 * visible part and hides when the playhead is scrolled out of view. */
function playheadPlace(playheadMs: number, pixelsPerSecond: number, scrollLeft: number, viewportWidth: number, inset: number): { left: number; timeLeft: number; visible: boolean } {
  const left = playheadMs / 1_000 * pixelsPerSecond;
  return { left, timeLeft: Math.min(Math.max(left, scrollLeft + inset), scrollLeft + viewportWidth - inset),
    visible: left >= scrollLeft && left <= scrollLeft + viewportWidth };
}

function useTimelineDisplay(input: Props) {
  const { timelineRef, audioHeight, setAudioHeight } = useAudioRowHeight(Math.max(1, input.audioEditor?.tracks.length ?? 0), timelineRulerHeight(input));
  const waveformGain = 1;
  const [cueMouseMode, setCueMouseMode] = useState<'seek' | 'select'>('seek');
  const [waveformMode, setWaveformMode] = useState('rhythm');
  // Empty tracks are removed with every edit (core content timeline), so every track has content.
  const layers = input.lightingWorkspace ? [] : input.layers;
  // `playheadMs` reads the playhead when it is used, never as it was at the last render.
  const props: TimelineProps = { ...input, layers, audioRowHeight: input.lightingWorkspace ? audioHeight : 56, get playheadMs() { return input.playhead.read(); } };
  return { timelineRef, cueMouseMode, setCueMouseMode, props, layers, audioHeight, setAudioHeight, waveformGain, waveformMode, setWaveformMode };
}

function pixelTimeline(props: Props, viewport: ReturnType<typeof useTimelineViewport>, seek: (ms: number) => void, points: readonly number[], snapping: boolean, threshold: number) {
  const cues = props.musicItem?.pixelTrack?.cues, select = props.onPixelSelect;
  if (!select || (!props.showPixelLane && !cues?.length)) return null;
  return {
    heading: <div className="track-heading pixel-track-heading">灯箱</div>,
    lane: <PixelLane key={props.musicItem?.id} cues={cues ?? []} drop={props.onPixelDrop} atX={viewport.editTimeAtClientX} scale={viewport.pixelsPerSecond} left={viewport.view.left} width={viewport.view.width}
      selected={props.selectedPixelId ?? null} locked={Boolean(props.pixelLocked)} points={points} snapping={snapping} threshold={threshold}
      frameRate={props.frameRate} playhead={props.playhead} edit={(cue, change) => props.onPixelEdit?.(cue, change)}
      select={i => select(i, props.playing || props.preparing ? undefined : seek)} />
  };
}
