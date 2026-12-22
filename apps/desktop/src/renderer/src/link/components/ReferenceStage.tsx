import { useLayerDraft } from './useLookPreview';
import { useStageSource } from './useStageSource';
import { StageParticles } from './StageParticles';
import { StageColor } from './StageColor';
import { ObsLiveCanvas, type ObsLiveMaterialEdits } from './ObsLiveCanvas';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type MouseEvent, type PointerEvent } from 'react';
import { obsItemPicture } from './obs-live-geometry';
import { applyMaterialGesture, canvasTransformFromObs, stagePlacement, type LinkObsInventory, type ResolvedTimelineClip, type ResolvedTimelineState, type TimelineStateIndex } from '@tb/core/link';
import type { LinkMediaAsset, OutputCanvas, ReferenceCanvasTransform, ReferenceMediaClip } from '@tb/schema';
import { DanceMaterial } from './DancePreview';
import { StagePlaceholder } from './StagePlaceholder';
import { Boxes, RadioTower, Volume2 } from 'lucide-react';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { OBS_DRAG_TYPE, parseObsResource, type ObsResource } from './resource-library-model';
import { snapCanvasAxis } from './canvas-snap';
import { CANVAS_HANDLES, resizeDirection, resizeMediaCanvas, type CanvasHandle, type ResizeDirection } from './media-canvas-geometry';
import { ObsPreviewLayer } from './ObsPreviewLayer';
import { StageMediaContextMenu } from './StageMediaContextMenu';
import { usePreviewMediaLifecycle } from './usePreviewMediaLifecycle';
import { useCapturedDrag } from './useCapturedDrag';
import { usePlayheadEffect, usePlayheadValue, type EditorPlayhead } from './editor-playhead';
import './stage-media-look.css';

const NO_UPCOMING_CLIPS: readonly string[] = [];

type Props = {
  localMaterial?: boolean;
  /** The clips the output shows; the camera, if any, lies beneath them. */
  activeMediaClipIds?: ReadonlySet<string> | null;
  scenePreview?: { cueId: string; sceneName: string } | null;
  mutePreviewAudio?: boolean;
  itemTitle: string | null;
  timelineIndex: Pick<TimelineStateIndex, 'upcomingVisualIds' | 'previewClips' | 'motionLook'> & Partial<Pick<TimelineStateIndex, 'sourceClip' | 'output'>> | null;
  timelineState: ResolvedTimelineState | null;
  outputCanvas: OutputCanvas;
  selectedAsset: LinkMediaAsset | null;
  selectedClipId: string | null;
  selectedCueId: string | null;
  projectPath: string | null;
  obsStatus: 'disconnected' | 'connecting' | 'connected' | 'reconnecting' | 'error';
  obsSceneCount: number;
  obsInputCount: number;
  obsInventory: LinkObsInventory | null;
  /** Read every frame by the preview media, not by this stage (0.5.9 E2). */
  playhead: EditorPlayhead;
  playing: boolean;
  onSelectClip: (clipId: string) => void;
  onSelectCue: (cueId: string) => void;
  onSelectObsResource: (resource: ObsResource) => void;
  onTransformClip: (clipId: string, transform: ReferenceCanvasTransform, placement?: 'fit') => void;
  /** The clip an OBS source of ours shows at the playhead (core `clipOfMaterialSource`): null for any other source;
   * throws to refuse. */
  materialClipOf?: ((sourceName: string, playheadMs: number) => string | null) | undefined;
  onMoveClipToTop: (clipId: string) => void;
  onRemoveClip: (clipId: string) => void;
  onDropObsResource: (resource: ObsResource, startMs?: number, layerId?: string) => void;
};

export function ReferenceStage(props: Props): JSX.Element {
  const aspect = props.outputCanvas.width > props.outputCanvas.height ? 'landscape' : 'portrait';
  const [playbackError, setPlaybackError] = useState<string | null>(null);
  const [snapGuides, setSnapGuides] = useState<{ x: number | null; y: number | null }>({ x: null, y: null });
  const [mediaContext, setMediaContext] = useState<{ clip: ReferenceMediaClip; asset: LinkMediaAsset; x: number; y: number } | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  // Moving or resizing a layer on the stage (media and OBS layers) moves it as the pointer goes: while the pointer is
  // held the window's keys leave the show and the project alone (Escape, undo, delete); the gestures are as they were (K5).
  const keyDrag = useCapturedDrag();
  // On the live canvas a material's own picture is moved like any source, and the move is kept on its clip: it then
  // goes to OBS with the rest of the clip's look when the material is prepared (E16). Stable for the memoised canvas.
  // The clip is chosen when the drag starts (the clip under the playhead then) and kept for its release.
  const latest = useRef(props);
  latest.current = props;
  const draggedClip = useRef<{ sourceName: string; clipId: string | null } | null>(null);
  const materialEdits = useMemo<ObsLiveMaterialEdits>(() => ({
    refuse: (item) => {
      draggedClip.current = null;
      try {
        const clipId = latest.current.materialClipOf?.(item.sourceName, latest.current.playhead.read()) ?? null;
        draggedClip.current = { sourceName: item.sourceName, clipId };
        if (clipId) latest.current.onSelectClip(clipId);
        return null;
      }
      catch (error) { return toMessage(error); }
    },
    released: (item, transform, scene) => {
      const dragged = draggedClip.current;
      draggedClip.current = null;
      const clipId = dragged?.sourceName === item.sourceName ? dragged.clipId : null;
      if (!clipId) return;
      const index = latest.current.timelineIndex;
      const source = index?.sourceClip?.(clipId);
      const read = (value: typeof transform) => canvasTransformFromObs({ ...obsItemPicture(value), flipX: value.scaleX < 0, flipY: value.scaleY < 0,
        cropPixels: { top: value.cropTop, right: value.cropRight, bottom: value.cropBottom, left: value.cropLeft } },
        { width: value.sourceWidth, height: value.sourceHeight }, { width: scene.width, height: scene.height });
      const placed = read(transform);
      if (source && (source.effects?.length || index?.output?.transitionSides.has(clipId))) {
        latest.current.onTransformClip(clipId, applyMaterialGesture(source.canvasTransform, read(item.sceneItemTransform), placed));
        return;
      }
      const { opacity, adjustment } = source?.canvasTransform ?? latest.current.timelineState?.clips.find(entry => entry.clip.id === clipId)?.clip.canvasTransform ?? {};
      if (adjustment) placed.adjustment = adjustment;
      latest.current.onTransformClip(clipId, opacity === undefined ? placed : { ...placed, opacity });
    }
  }), []);
  const live = props.obsStatus === 'connected' && !props.localMaterial;
  // Clips starting within 2 s are loaded ahead; the stage draws again only when that list changes.
  const upcoming = usePlayheadValue(props.playhead, positionMs => props.obsStatus === 'connected'
    ? NO_UPCOMING_CLIPS : props.timelineIndex?.upcomingVisualIds(positionMs, positionMs + 2000) ?? NO_UPCOMING_CLIPS);
  // Clips under a camera stay loaded (hidden), so the camera's end reveals them without reloading.
  const byLayer = useMemo(() => {
    const groups = new Map<string, ResolvedTimelineClip[]>();
    if (live || !props.timelineState) return groups;
    const preload = new Set(upcoming);
    const entries = props.timelineIndex?.previewClips(props.timelineState, upcoming) ?? props.timelineState.currentClips;
    for (const entry of entries) {
      if (props.localMaterial && entry.clip.id !== props.selectedClipId) continue;
      if (!entry.layer || (!entry.visual && !entry.covered && !preload.has(entry.clip.id))) continue;
      const group = groups.get(entry.layer.id);
      if (group) group.push(entry);
      else groups.set(entry.layer.id, [entry]);
    }
    return groups;
  }, [live, props.localMaterial, props.selectedClipId, props.timelineIndex, props.timelineState, upcoming]);
  const activeClipCount = props.timelineState?.activeClipIds.length ?? 0;
  const onAir = (clipId: string): boolean => props.activeMediaClipIds?.has(clipId) === true;
  const audibleClipIds = new Set(props.mutePreviewAudio ? [] : props.timelineState?.activeAudioClipIds.filter(onAir) ?? []);
  const standaloneAudio = !audibleClipIds.size ? [] : props.timelineState?.currentClips.filter((entry) => audibleClipIds.has(entry.clip.id) && entry.asset.kind === 'audio') ?? [];
  const canvas = props.outputCanvas;
  const obsCanvasMatches = props.obsInventory?.videoSettings?.baseWidth === canvas.width
    && props.obsInventory.videoSettings.baseHeight === canvas.height;
  const dropObs = (event: DragEvent<HTMLDivElement>): void => {
    const value = event.dataTransfer.getData(OBS_DRAG_TYPE);
    if (!value) return;
    event.preventDefault();
    const resource = parseObsResource(value);
    props.onSelectObsResource(resource);
    props.onDropObsResource(resource, props.playhead.read());
  };

  if (live) return <section className="reference-stage panel">
    <div className="stage-canvas"><ObsLiveCanvas playing={props.playing} material={materialEdits} /></div>
  </section>;
  return <section className="reference-stage panel">
    <div
      className={`stage-canvas ${aspect}`}
      ref={stageRef}
      onDragOver={(event) => { if (event.dataTransfer.types.includes(OBS_DRAG_TYPE)) event.preventDefault(); }}
      onDrop={dropObs}
    >
      <div className="stage-frame" style={{ aspectRatio: `${canvas.width} / ${canvas.height}`, '--canvas-ratio': canvas.width / canvas.height } as CSSProperties} {...keyDrag}>
        {props.scenePreview ? <ObsPreviewLayer key={props.scenePreview.sceneName}
          sourceName={props.scenePreview.sceneName} status={props.obsStatus} zIndex={1}
          selected={props.selectedCueId === props.scenePreview.cueId} locked
          transform={null} sourceSize={{ width: canvas.width, height: canvas.height }}
          canvasWidth={canvas.width} canvasHeight={canvas.height} onSnapGuides={setSnapGuides}
          onSelect={() => props.scenePreview && props.onSelectCue(props.scenePreview.cueId)}
          onContextMenu={(event) => event.preventDefault()}
          onTransform={() => { throw new Error('整个 OBS 场景的画面请在 OBS 里调整'); }}
        /> : null}
        {[...(props.timelineState?.layers ?? [])].reverse().map((layerState, reverseIndex) => {
          const layer = layerState.layer;
          if (!layer.visible) return null;
          const zIndex = reverseIndex + 2;
          return <Fragment key={layer.id}>
            {props.projectPath ? byLayer.get(layer.id)?.map((entry) => {
              const source = props.timelineIndex?.sourceClip?.(entry.clip.id) ?? entry.clip;
              return <MediaCanvasLayer
                key={JSON.stringify([props.projectPath, entry.clip.id, entry.asset.relativePath, entry.asset.sha256])}
                asset={entry.asset}
                clip={source}
                look={entry.clip.canvasTransform}
                timelineIndex={props.timelineIndex}
                startMs={entry.startMs}
                locked={layer.locked}
                hidden={!entry.visual || !onAir(entry.clip.id)}
                muted={!audibleClipIds.has(entry.clip.id)}
                playhead={props.playhead}
                playing={props.playing}
                projectPath={props.projectPath ?? ''}
                selected={props.selectedClipId === entry.clip.id}
                zIndex={zIndex}
                canvasWidth={canvas.width}
                canvasHeight={canvas.height}
                onSnapGuides={setSnapGuides}
                onPlaybackError={setPlaybackError}
                onSelect={() => props.onSelectClip(entry.clip.id)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  props.onSelectClip(entry.clip.id);
                  setMediaContext({ clip: source, asset: entry.asset, x: event.clientX, y: event.clientY });
                }}
                onTransform={(transform) => props.onTransformClip(entry.clip.id, transform)}
              />;
            }) : null}
          </Fragment>;
        })}
        {snapGuides.x !== null ? <i className="stage-snap-guide vertical" style={{ left: `${snapGuides.x * 100}%` }} /> : null}
        {snapGuides.y !== null ? <i className="stage-snap-guide horizontal" style={{ top: `${snapGuides.y * 100}%` }} /> : null}
        {activeClipCount === 0 && !props.scenePreview ? <StagePlaceholder itemTitle={props.itemTitle} selectedAsset={props.selectedAsset} /> : null}
        {playbackError ? <div className="stage-error">{playbackError}</div> : null}
      </div>
    </div>
    {props.projectPath ? standaloneAudio.map((entry) => <StandaloneAudioPreview key={entry.clip.id} entry={entry} playhead={props.playhead} playing={props.playing} projectPath={props.projectPath ?? ''} onPlaybackError={setPlaybackError} />) : null}
    {!props.localMaterial && <footer className="stage-statusbar">
      <span><Boxes />活动素材 {activeClipCount}</span>
      <span><RadioTower />OBS {props.obsSceneCount} 场景 / {props.obsInputCount} 输入</span>
      <span><Volume2 />视频音频 试听</span>
      <strong className={obsCanvasMatches ? 'is-matched' : 'is-mismatched'}>{canvas.width}×{canvas.height}{props.obsInventory?.videoSettings ? obsCanvasMatches ? ' · OBS 一致' : ' · OBS 不一致' : ''}</strong>
    </footer>}
    {mediaContext ? <StageMediaContextMenu
      context={mediaContext} canvas={canvas}
      topLayerId={props.timelineState?.layers[0]?.layer.id ?? null}
      onClose={() => setMediaContext(null)}
      onTransform={(transform, placement) => props.onTransformClip(mediaContext.clip.id, transform, placement)}
      onMoveToTop={() => props.onMoveClipToTop(mediaContext.clip.id)}
      onRemove={() => props.onRemoveClip(mediaContext.clip.id)}
    /> : null}
  </section>;
}

function StandaloneAudioPreview(props: {
  entry: ResolvedTimelineClip;
  playhead: EditorPlayhead;
  playing: boolean;
  projectPath: string;
  onPlaybackError: (message: string | null) => void;
}): JSX.Element | null {
  const [url, setUrl] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  usePreviewMediaLifecycle(audioRef, url);
  const { asset, clip, startMs } = props.entry;
  const { onPlaybackError, playhead, playing, projectPath } = props;
  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    void linkDesktopViewModel.ensureMediaAudioUrl({ projectPath, relativePath: asset.relativePath, sha256: asset.sha256, kind: asset.kind })
      .then((value) => { if (!cancelled) setUrl(value); })
      .catch((error: unknown) => { if (!cancelled) onPlaybackError(toMessage(error)); });
    return () => { cancelled = true; };
  }, [asset.kind, asset.relativePath, asset.sha256, onPlaybackError, projectPath]);
  // Kept in step with the playhead on every move, not through a render (0.5.9 E2).
  usePlayheadEffect(playhead, useCallback((playheadMs: number) => {
    const audio = audioRef.current;
    // No `url`, no audio element; a new `url` is a new file, put in step again.
    if (!audio || !url || audio.readyState === 0) return;
    const desiredSeconds = ((clip.sourceOffsetMs ?? 0) + playheadMs - startMs) / 1_000;
    if (Math.abs(audio.currentTime - desiredSeconds) > (playing ? 0.75 : 0.04)) audio.currentTime = desiredSeconds;
    if (!playing) {
      audio.pause();
      return;
    }
    if (audio.paused) void audio.play().catch((error: unknown) => onPlaybackError(toMessage(error)));
  }, [clip.sourceOffsetMs, onPlaybackError, playing, startMs, url]));
  if (!url) return null;
  return <audio className="timeline-audio-engine" data-asset-id={asset.id} ref={audioRef} src={url} preload={playing ? 'auto' : 'metadata'} onLoadedMetadata={(event) => {
    event.currentTarget.currentTime = ((clip.sourceOffsetMs ?? 0) + playhead.read() - startMs) / 1_000;
    if (playing) void event.currentTarget.play().catch((error: unknown) => onPlaybackError(toMessage(error)));
  }} onError={() => onPlaybackError(`音频无法解码：${asset.name}`)} />;
}

function MediaCanvasLayer(props: {
  timelineIndex: Pick<TimelineStateIndex, 'motionLook'> | null;
  asset: LinkMediaAsset;
  clip: ReferenceMediaClip;
  look: ReferenceCanvasTransform;
  startMs: number;
  locked: boolean;
  hidden: boolean;
  muted: boolean;
  playhead: EditorPlayhead;
  playing: boolean;
  projectPath: string;
  selected: boolean;
  zIndex: number;
  canvasWidth: number;
  canvasHeight: number;
  onSnapGuides: (guides: { x: number | null; y: number | null }) => void;
  onPlaybackError: (message: string | null) => void;
  onSelect: () => void;
  onContextMenu: (event: MouseEvent<HTMLButtonElement>) => void;
  onTransform: (transform: ReferenceCanvasTransform) => void;
}): JSX.Element {
  const { url, proxy, unavailable } = useStageSource(props.asset, props.projectPath, props.onPlaybackError);
  const [preview, setPreview] = useState<ReferenceCanvasTransform | null>(null);
  const gesture = useRef<CanvasGesture | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  usePreviewMediaLifecycle(videoRef, url);
  const startMs = props.startMs;
  const onPlaybackError = props.onPlaybackError;
  const playhead = props.playhead;
  const playing = props.playing;
  const sourceOffsetMs = props.clip.sourceOffsetMs ?? 0;
  const hidden = props.hidden;
  // Kept in step with the playhead on every move, not through a render (0.5.9 E2): while playing only a drift over
  // 0.75 s is put right; stopped, dragging the playhead moves the video with it.
  usePlayheadEffect(playhead, useCallback((playheadMs: number) => {
    const video = videoRef.current;
    if (!video || video.readyState === 0) return;
    if (hidden) { video.pause(); return; }
    const desiredSeconds = (sourceOffsetMs + Math.max(0, playheadMs - startMs)) / 1_000;
    const seekThreshold = playing ? 0.75 : 0.04;
    if (Math.abs(video.currentTime - desiredSeconds) > seekThreshold) video.currentTime = desiredSeconds;
    if (!playing) {
      video.pause();
      return;
    }
    if (video.paused) void video.play().catch((error: unknown) => onPlaybackError(toMessage(error)));
  }, [hidden, onPlaybackError, playing, sourceOffsetMs, startMs]));
  const beginGesture = (event: PointerEvent<HTMLElement>, mode: CanvasGesture['mode'], handle?: CanvasHandle): void => {
    if (event.button !== 0 || props.locked) return;
    event.preventDefault();
    event.stopPropagation();
    props.onSelect();
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { mode, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, origin: props.clip.canvasTransform, latest: props.clip.canvasTransform, direction: handle ? resizeDirection(handle) : { x: 0, y: 0 } };
  };
  const moveGesture = (event: PointerEvent<HTMLElement>): void => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const frame = event.currentTarget.closest('.stage-frame')?.getBoundingClientRect();
    if (!frame) return;
    const dx = event.clientX - current.startX;
    const dy = event.clientY - current.startY;
    if (current.mode === 'move') {
      const renderedWidth = (props.asset.width ?? props.canvasWidth) / props.canvasWidth * current.origin.scale * current.origin.scaleX;
      const renderedHeight = (props.asset.height ?? props.canvasHeight) / props.canvasHeight * current.origin.scale * current.origin.scaleY;
      const snappedX = snapCanvasAxis({ value: current.origin.x + dx / frame.width, itemSize: renderedWidth, anchor: 0.5, canvasSize: 1, threshold: event.ctrlKey ? 0 : 8 / frame.width });
      const snappedY = snapCanvasAxis({ value: current.origin.y + dy / frame.height, itemSize: renderedHeight, anchor: 0.5, canvasSize: 1, threshold: event.ctrlKey ? 0 : 8 / frame.height });
      props.onSnapGuides({ x: snappedX.guide, y: snappedY.guide });
      current.latest = { ...current.origin, x: clamp(snappedX.value, -1, 2), y: clamp(snappedY.value, -1, 2) };
      setPreview(current.latest);
      return;
    }
    props.onSnapGuides({ x: null, y: null });
    current.latest = resizeMediaCanvas({
      origin: current.origin, direction: current.direction, dx, dy,
      width: (props.asset.width ?? props.canvasWidth) / props.canvasWidth * frame.width * current.origin.scale * current.origin.scaleX,
      height: (props.asset.height ?? props.canvasHeight) / props.canvasHeight * frame.height * current.origin.scale * current.origin.scaleY,
      frameWidth: frame.width, frameHeight: frame.height, freeform: event.shiftKey
    });
    setPreview(current.latest);
  };
  const endGesture = (event: PointerEvent<HTMLElement>): void => {
    if (!gesture.current || gesture.current.pointerId !== event.pointerId) return;
    const current = gesture.current;
    gesture.current = null;
    props.onSnapGuides({ x: null, y: null });
    setPreview(null);
    if (current.latest !== current.origin) props.onTransform(current.latest);
  };
  const cancelGesture = (event: PointerEvent<HTMLElement>): void => {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    gesture.current = null;
    setPreview(null);
    props.onSnapGuides({ x: null, y: null });
  };
  // Drawn from what OBS gets (core media-obs-transform.ts), so the preview is what goes on air (E16): the box is the
  // picture left after the crop, rotated; inside it the picture is mirrored and faded, and the source is shifted by the
  // crop, as OBS does it (E17).
  const draftLook = useLayerDraft(props.clip.id);
  const motion = usePlayheadValue(playhead, ms => !hidden
    ? props.timelineIndex?.motionLook(props.clip.id, ms) : undefined);
  const placement = stagePlacement(draftLook ?? preview ?? motion ?? props.look, { width: props.asset.width ?? props.canvasWidth, height: props.asset.height ?? props.canvasHeight },
    { width: props.canvasWidth, height: props.canvasHeight });
  const style: CSSProperties = {
    zIndex: props.zIndex,
    width: `${placement.width * 100}%`,
    height: `${placement.height * 100}%`,
    visibility: props.hidden ? 'hidden' : 'visible',
    pointerEvents: props.hidden ? 'none' : undefined,
    left: `${placement.left * 100}%`,
    top: `${placement.top * 100}%`,
    transform: `translate(-50%, -50%) rotate(${placement.rotation}deg)`
  };
  const { crop } = placement, shownWidth = 1 - crop.left - crop.right, shownHeight = 1 - crop.top - crop.bottom;
  const pictureStyle: CSSProperties = {
    opacity: placement.opacity,
    transform: placement.flipX || placement.flipY ? `scale(${placement.flipX ? -1 : 1}, ${placement.flipY ? -1 : 1})` : undefined
  };
  const sourceStyle: CSSProperties = {
    left: `${-crop.left / shownWidth * 100}%`, top: `${-crop.top / shownHeight * 100}%`,
    width: `${100 / shownWidth}%`, height: `${100 / shownHeight}%`
  };
  return <button data-picture-clip={props.clip.id} className={`stage-media-layer ${props.selected ? 'is-selected' : ''} ${props.locked ? 'is-locked' : ''}`} style={style} onContextMenu={props.onContextMenu} onPointerDown={(event) => beginGesture(event, 'move')} onPointerMove={moveGesture} onPointerUp={endGesture} onPointerCancel={cancelGesture}>
    {url && props.asset.kind !== 'audio' ? <span className="stage-media-picture" style={pictureStyle}><span className="stage-media-source" style={sourceStyle}><StageColor color={placement.color} split={placement.split} texture={placement.texture} detail={placement.detail}>
    {props.asset.kind === 'video' ? <video
      ref={videoRef}
      crossOrigin="anonymous"
      muted={props.muted}
      playsInline
      preload={props.hidden ? 'none' : 'auto'}
      src={url}
      onLoadedMetadata={(event) => {
        // Chromium may accept only the audio track and reach HAVE_ENOUGH_DATA without ever raising a media error.
        if (!event.currentTarget.videoWidth || !event.currentTarget.videoHeight) { unavailable(); return; }
        event.currentTarget.currentTime = (sourceOffsetMs + Math.max(0, playhead.read() - startMs)) / 1_000;
        if (playing && !props.hidden) void event.currentTarget.play().catch((error: unknown) => onPlaybackError(toMessage(error)));
      }}
      onError={event => {
        const code = event.currentTarget.error?.code;
        if (code === 3 || code === 4) unavailable();
        else props.onPlaybackError(`视频读取失败：${props.asset.name}`);
      }}
      onLoadedData={event => { if (proxy && event.currentTarget.videoWidth) props.onPlaybackError(null); }}
    /> : <img ref={imageRef} crossOrigin="anonymous" src={url} alt={props.asset.name} />}
    {!hidden && placement.choreography?.some(f=>f.mode>=8 && f.mode!==26) && <DanceMaterial frames={placement.choreography}
      image={imageRef} video={videoRef} report={onPlaybackError} />}
    </StageColor>{!hidden && placement.particles && <StageParticles {...placement.particles} />}</span></span> : null}
    {url && props.asset.kind === 'audio' ? <div className="stage-audio-layer"><Volume2 /><strong>{props.asset.name}</strong></div> : null}
    {!url ? <span className="preview-loading">正在准备可编辑预览：{props.asset.name}…</span> : null}
    <span className="stage-layer-name">{props.asset.name}</span>
    {props.selected && !props.locked ? CANVAS_HANDLES.map((handle) => <i key={handle} className={`stage-media-handle ${handle}`} onPointerDown={(event) => beginGesture(event, 'resize', handle)} />) : null}
  </button>;
}

type CanvasGesture = { mode: 'move' | 'resize'; pointerId: number; startX: number; startY: number; origin: ReferenceCanvasTransform; latest: ReferenceCanvasTransform; direction: ResizeDirection };

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
