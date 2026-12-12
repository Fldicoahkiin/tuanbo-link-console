import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { toUserErrorMessage } from '@tb/core/link';
import { obsLiveSceneSchema, type ObsLiveEdit, type ObsLiveItem, type ObsLiveScene } from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { OBS_PREVIEW_MAX_DIMENSION, obsPreviewRequestSize } from './obs-source-geometry';
import { useConnectionCheckStore } from '../stores/connection-check-store';
import { ObsLiveSelection } from './ObsLiveSelection';
import { obsPreviewSession } from '../view-models/obs-preview-session';
import { LiveFramePainter, recoveringLivePreview, SCENE_SNAPSHOT_MS } from './obs-live-frames';

let liveSession: Promise<void> = Promise.resolve();

/** Resize notifications keep layout reads out of the per-frame loop. */
function observeCanvasSize(canvas: HTMLCanvasElement | null) {
  let edge = 0;
  const observer = new ResizeObserver(entries => {
    const rect = entries[0]?.contentRect;
    if (rect) edge = Math.max(rect.width, rect.height);
  });
  if (canvas) observer.observe(canvas);
  return {
    maxEdge: (): number | undefined => edge > 0 ? Math.min(OBS_PREVIEW_MAX_DIMENSION, Math.ceil(edge * window.devicePixelRatio)) : undefined,
    close: () => observer.disconnect()
  };
}

/** The editor's say over sources that are the picture of one of the song's materials (E16): `refuse` is asked before
 * a move starts (a reason stops it before anything reaches OBS), and `released` keeps the move the pointer let go of
 * in the project, so preparing the material sets it again from there. Other sources are edited in OBS as before. */
export type ObsLiveMaterialEdits = {
  refuse: (item: ObsLiveItem) => string | null;
  released: (item: ObsLiveItem, transform: ObsLiveItem['sceneItemTransform'], scene: ObsLiveScene) => void;
};

export const ObsLiveCanvas = memo(function ObsLiveCanvas({ editable = true, playing = false, onAspectChange, material }: { editable?: boolean; playing?: boolean; onAspectChange?: (ratio: number) => void; material?: ObsLiveMaterialEdits }): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [scene, setScene] = useState<ObsLiveScene | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  /** Why a move of a material's picture was not kept (E16); its own line, so a refresh of the scene does not clear it. */
  const [materialError, setMaterialError] = useState<string | null>(null);
  const sceneName = useRef<string | null>(null);
  const active = useRef(true);
  const [selected, setSelected] = useState<number | null>(null);
  const pending = useRef<ObsLiveEdit | null>(null);
  const sending = useRef(false);
  const editing = useRef(false);
  const playingRef = useRef(playing);
  playingRef.current = playing;
  const editRevision = useRef(0);
  const [restart, setRestart] = useState(0);
  const [snapshot, setSnapshot] = useState<{ scene: string; url: string } | null>(null);
  const [visible, setVisible] = useState(false);
  const previewFailed = useRef(false);
  const [painter] = useState(() => new LiveFramePainter(() => canvas.current));
  useEffect(() => { active.current = true; return () => { active.current = false; pending.current = null; }; }, []);
  const acceptScene = useCallback((next: ObsLiveScene): void => {
    if (!active.current) return;
    useIntegrationStore.getState().observeCanvas(next.width, next.height);
    const changed = sceneName.current !== next.sceneName;
    if (changed) { pending.current = null; editing.current = false; setSelected(null); setEditError(null); }
    sceneName.current = next.sceneName;
    if (changed || !editing.current && !sending.current) setScene(next);
  }, []);
  useEffect(() => { if (scene) onAspectChange?.(scene.width / scene.height); }, [scene, onAspectChange]);
  useEffect(() => {
    let active = true, received = false;
    const unsubscribe = desktop.onWindowVisibilityChanged((value) => { received = true; setVisible(value); });
    void desktop.getWindowVisible().then((value) => {
      if (typeof value !== 'boolean') throw new Error('窗口可见状态无效');
      if (active && !received) setVisible(value);
    }).catch((reason: unknown) => {
      if (active) useConnectionCheckStore.getState().finish('preview', 'error', toUserErrorMessage(reason));
    });
    return () => { active = false; unsubscribe(); };
  }, []);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    let busy = false, dirty = false;
    const refresh = async (): Promise<void> => {
      // Local transform events are reconciled once on release, not with a full
      // three-request scene read for every pointer move.
      if (editing.current || sending.current) return;
      if (busy) { dirty = true; return; }
      busy = true;
      const revision = editRevision.current;
      try { const next = obsLiveSceneSchema.parse(await desktop.readObsLiveScene()); if (active && revision === editRevision.current && !editing.current && !sending.current) acceptScene(next); }
      catch (reason) {
        if (active && revision === editRevision.current) {
          setScene(null);
          sceneName.current = null;
          useConnectionCheckStore.getState().finish('obs-inventory', 'error', toUserErrorMessage(reason));
        }
      }
      finally { busy = false; if (dirty && active) { dirty = false; void refresh(); } }
    };
    const unsubscribe = desktop.onObsLiveChanged(() => { void refresh(); });
    void refresh();
    return () => { active = false; unsubscribe(); };
  }, [restart, visible, acceptScene]);
  useEffect(() => {
    if (!visible) return;
    let active = true;
    const failed = (reason: unknown): void => {
      if (!active) return;
      previewFailed.current = true;
      setError(toUserErrorMessage(reason));
    };
    const size = observeCanvasSize(canvas.current);
    const frames = recoveringLivePreview(() => obsPreviewSession.open(size.maxEdge), {
      draw: frame => {
        if (!active) return;
        painter.draw(frame);
        if (previewFailed.current) { previewFailed.current = false; setError(null); setSnapshot(null); }
      },
      editingCanvas: () => editing.current,
      playing: () => playingRef.current,
      freshFrameStream: true,
      failed
    });
    liveSession = liveSession.then(async () => { if (active) await frames.run(); }).catch(failed);
    return () => { active = false; size.close(); frames.stop(); };
  }, [restart, visible, painter]);
  // During a pipe outage show OBS's current scene using its normal low-priority screenshot request.
  const programName = scene?.sceneName, width = scene?.width, height = scene?.height;
  useEffect(() => {
    if (!error || !visible || !programName || !width || !height) return;
    let alive = true, reported = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const refresh = async (): Promise<void> => {
      try {
        const url = await desktop.getObsSourceScreenshot({ sourceName: programName, ...obsPreviewRequestSize({ width, height }) });
        if (!alive || !previewFailed.current) return;
        if (!reported) {
          reported = true;
          useConnectionCheckStore.getState().finish('preview', 'error', `实时预览中断，画布正在显示 OBS 场景快照。${error}`);
        }
        setSnapshot({ scene: programName, url });
        timer = setTimeout(() => void refresh(), SCENE_SNAPSHOT_MS);
      } catch (reason) {
        if (alive && previewFailed.current) {
          const detail = toUserErrorMessage(reason);
          useConnectionCheckStore.getState().finish('preview', 'error', `实时预览和场景快照都未能更新。${detail}`);
          void desktop.recordLog({ level: 'warning', category: 'device', device: 'obs', message: '无法读取当前场景的预览快照',
            details: { sceneName: programName, reason: detail } }).catch(console.error);
        }
      }
    };
    void refresh();
    return () => { alive = false; clearTimeout(timer); };
  }, [error, visible, programName, width, height]);
  const send = async (): Promise<void> => {
    if (sending.current) return;
    sending.current = true;
    let targetScene: string | null = null;
    try {
      while (active.current && pending.current) { const next = pending.current; pending.current = null; targetScene = next.sceneName; await desktop.editObsLiveScene(next); }
      if (active.current && !editing.current) {
        const revision = editRevision.current;
        const next = obsLiveSceneSchema.parse(await desktop.readObsLiveScene());
        if (active.current && revision === editRevision.current && !editing.current && !pending.current) { acceptScene(next); setScene(next); setEditError(null); }
      }
    } catch (reason) {
      pending.current = null; editing.current = false;
      if (!active.current) return;
      setEditError(toUserErrorMessage(reason));
      // Read the new target once; never retry the old write into another scene.
      const revision = editRevision.current;
      try {
        const next = obsLiveSceneSchema.parse(await desktop.readObsLiveScene());
        if (active.current && revision === editRevision.current) { acceptScene(next); setScene(next); if (next.sceneName !== targetScene) setEditError(null); }
      } catch (readError) { if (active.current && revision === editRevision.current) setEditError(toUserErrorMessage(readError)); }
      void desktop.recordLog({ level: 'warning', category: 'device', device: 'obs', message: 'OBS 画面编辑已停止，修改不会自动重发', details: { sceneName: targetScene, reason: toUserErrorMessage(reason) } }).catch(console.error);
    }
    finally { sending.current = false; if (pending.current) void send(); }
  };
  const edit = (next: ObsLiveEdit, dragging: boolean): void => {
    if (!active.current || next.sceneName !== sceneName.current) return;
    editRevision.current++;
    setEditError(null);
    editing.current = dragging;
    pending.current = next;
    void send();
  };
  return <div className="obs-live-container">
    <div className="obs-live-canvas" style={{ aspectRatio: scene ? `${scene.width} / ${scene.height}` : '16 / 9',
      '--canvas-ratio': scene ? scene.width / scene.height : 16 / 9,
      width: 'var(--live-canvas-width, min(calc(100cqw - 40px), calc((100cqh - 40px) * var(--canvas-ratio))))' } as React.CSSProperties}>
    <canvas ref={canvas} aria-label="OBS 实时画面" />
    {error && snapshot && snapshot.scene === programName ? <img className="obs-preview-snapshot" src={snapshot.url} alt="OBS 场景预览" /> : null}
    {editable && scene && !error ? <ObsLiveSelection key={scene.sceneName} scene={scene} selected={selected} onSelect={setSelected} onEdit={edit}
      refuse={material ? (item) => { const reason = material.refuse(item); setMaterialError(reason); return reason; } : undefined}
      onReleased={material ? (item, transform) => { try { material.released(item, transform, scene); } catch (reason) { setMaterialError(toUserErrorMessage(reason)); } } : undefined} /> : null}
    {editError ? <div className="obs-edit-notice" role="status">{editError}<button onClick={() => { setEditError(null); setRestart(value => value + 1); }}>刷新编辑目标</button></div>
      : materialError ? <div className="obs-edit-notice" role="status">{materialError}<button onClick={() => setMaterialError(null)}>知道了</button></div> : null}

    </div>
  </div>;
});
