import { useCallback, useLayoutEffect, useRef } from 'react';
import { create } from 'zustand';
import { compileClipLooks, frameAtMilliseconds, needsSourceSize, millisecondsToFrameNumber, type SceneOutputTimeline } from '@tb/core/link';
import type { ClipFrameTransform, LinkAction, LinkMediaAsset, LinkProject, ReferenceCanvasTransform, ReferenceMediaClip } from '@tb/schema';
import { currentShowGate } from '../stores/show-state-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import type { EditorPlayhead } from './editor-playhead';
import { LookPreview } from './look-preview';

type Draft = { id: string; transform: ReferenceCanvasTransform };
const draft = create<{ look: Draft | null }>(() => ({ look: null }));
export const useLayerDraft = (id: string) => draft(state => state.look?.id === id ? state.look.transform : null);

type Context = {
  project: LinkProject | null;
  projectPath: string | null;
  clip: ReferenceMediaClip | null | undefined;
  asset: LinkMediaAsset | null | undefined;
  itemId: string | undefined;
  output: SceneOutputTimeline | undefined;
  playhead: EditorPlayhead;
  connected: boolean;
  local?: boolean;
  playerOwns: boolean;
  notify: (message: string, tone: 'error') => void;
};

/** Only change the look of the visible material. The native player owns all program edits, including pause. */
export function useLookPreview(context: Context) {
  const latest = useRef(context);
  latest.current = context;
  const queue = useRef<LookPreview | null>(null);
  const cameraQueue = useRef<LookPreview<LinkAction> | null>(null);
  const lastWarning = useRef('');
  const { projectPath, connected, playerOwns, clip, output } = context;
  useLayoutEffect(() => {
    if (!connected || !projectPath || playerOwns) return;
    const preview = new LookPreview(async event => {
      if (currentShowGate('editor.preview').kind === 'wait') return;
      const result = await linkDesktopViewModel.previewManagedLook({ projectPath, event });
      if (result === 'inactive' && !latest.current.local && lastWarning.current !== event.clipId) {
        lastWarning.current = event.clipId;
        latest.current.notify('OBS 当前没有显示这段素材，请点选片段或切换到素材预览', 'error');
      } else if (result === 'applied') lastWarning.current = '';
    }, reason => latest.current.notify(reason instanceof Error ? reason.message : String(reason), 'error'));
    queue.current = preview;
    return () => { preview.close(); queue.current = null; };
  }, [connected, projectPath, playerOwns, context.project?.projectId]);

  useLayoutEffect(() => {
    if (!connected || playerOwns) return;
    const preview = new LookPreview<LinkAction>(async action => {
      if (currentShowGate('editor.preview').kind === 'allow') await linkDesktopViewModel.executeObsAction(action, 'editor');
    }, reason => latest.current.notify(reason instanceof Error ? reason.message : String(reason), 'error'));
    cameraQueue.current = preview;
    return () => { preview.close(); cameraQueue.current = null; };
  }, [connected, playerOwns, context.project?.projectId, context.itemId]);

  const draw = useCallback((next: ReferenceCanvasTransform | null) => {
    const ctx = latest.current;
    const { project, asset, clip: selected, output: scene } = ctx;
    if (!next) draft.setState({ look: null });
    if (!selected || !asset || !project || !scene || asset.kind === 'audio') return;
    const rate = project.timebase.frameRate;
    const frame = millisecondsToFrameNumber(ctx.playhead.read(), rate);
    const event = scene.at(frame).media.find(entry => entry.clipId === selected.id);
    if (!event) return;
    const sides = scene.transitionSides.get(selected.id);
    const transform: ClipFrameTransform | undefined = next && (selected.effects?.length || sides)
      ? compileClipLooks({ ...selected, canvasTransform: next }, asset, event.frameNumber, rate, sides).at(frame) ?? next
      : next ?? event.transform;
    if (!ctx.connected || ctx.local) {
      if (next && transform) draft.setState({ look: { id: selected.id, transform } });
      if (!ctx.connected || next) return;
    }
    queue.current?.push({ ...event, transform, sourceSize: needsSourceSize(transform) && asset.width && asset.height
      ? { width: asset.width, height: asset.height } : undefined });
  }, []);

  // Redraw on changes, including an undo. Merely selecting a clip or moving the playhead never writes to OBS.
  const previous = useRef(context);
  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = context;
    if (cameraQueue.current && context.project && before.project?.projectId === context.project.projectId &&
        before.itemId === context.itemId && before.output && output && before.output !== output) {
      // Only the visible camera's look changed. Do not seek the other layers or replay point actions.
      const frame = frameAtMilliseconds(context.playhead.read(), context.project.timebase.frameRate);
      const redraw = output.cameraEditAt(before.output, frame);
      if (redraw) cameraQueue.current.push(redraw);
    }
    if (before.project?.projectId !== context.project?.projectId || !clip || before.clip?.id !== clip.id) {
      draft.setState({ look: null });
      return;
    }
    if (before.output !== output && (before.clip.obsTransform !== clip.obsTransform ||
        JSON.stringify([before.clip.canvasTransform, before.clip.effects]) !== JSON.stringify([clip.canvasTransform, clip.effects]))) draw(null);
  });
  useLayoutEffect(() => () => draft.setState({ look: null }), []);
  return draw;
}
