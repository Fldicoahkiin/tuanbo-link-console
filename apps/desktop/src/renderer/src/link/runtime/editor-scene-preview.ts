import { itemNeedsObs, playbackFramesPerSecond, SceneOutputTimeline, type LinkDesktopApi, type ManagedMediaEvent } from '@tb/core/link';
import type { LinkProject, ObsMediaScenePlan } from '@tb/schema';
import { internalSample } from './internal-timeline';
import { useIntegrationStore } from '../stores/integration-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { reportCoordinatorError } from './runtime-action-log';
import { executeObsCueAction } from './obs-ipc-executor';
import { currentShowGate } from '../stores/show-state-store';

type PreviewDesktop = Pick<LinkDesktopApi, 'prepareObsMediaScenes' | 'executeObsAction' | 'setObsProgramSourceEnabled' | 'seekManagedMedia'>;

class VideoSeekFailure extends Error {}

function scenePreparation(project: LinkProject, itemId: string) {
  const assets = new Map(project.mediaAssets.map(asset => [asset.id, asset]));
  const layers = new Map<string, Set<string>>();
  for (const clip of project.rundown.find(item => item.id === itemId)?.referenceMediaClips ?? []) {
    if (!clip.layerId) continue;
    const ids = layers.get(clip.assetId) ?? new Set<string>();
    ids.add(clip.layerId); layers.set(clip.assetId, ids);
  }
  return (events: readonly ManagedMediaEvent[]): ObsMediaScenePlan => {
    const active = [...new Set(events.map(event => event.assetId))];
    // Keep each material's layer order for materialSceneTargets, independent of how many cuts reuse it.
    return { projectId: project.projectId, mediaAssets: active.map(id => assets.get(id)!),
      rundown: [{ id: itemId, referenceMediaClips: active.flatMap(assetId => Array.from(layers.get(assetId) ?? [], layerId => ({ assetId, layerId }))) }] };
  };
}

export class EditorScenePreview {
  private failedPicture: { picture: string; frame: number | null } | null = null;
  private compiled: { project: LinkProject; itemId: string; timeline: SceneOutputTimeline; prepare: ReturnType<typeof scenePreparation> } | undefined;
  private generation = 0;
  reset(): void { this.failedPicture = null; this.generation += 1; }
  enqueue(pending: Promise<void>, project: LinkProject, projectPath: string | null,
    itemId: string, positionMs: number, preciseSeeking: boolean, isCurrent: () => boolean) {
    const generation = this.generation;
    const frame = internalSample(project, positionMs).totalFrames;
    let picture: string | null = null;
    const current = () => generation === this.generation && isCurrent() && currentShowGate('editor.preview').kind === 'allow';
    const operation = pending.then(async () => {
      if (!current() || !itemNeedsObs(project, itemId)) return;
      if (this.compiled?.project !== project || this.compiled.itemId !== itemId) {
        this.compiled = { project, itemId, timeline: new SceneOutputTimeline(project, itemId), prepare: scenePreparation(project, itemId) };
      }
      const at = this.compiled.timeline.picture(frame);
      picture = JSON.stringify([itemId, at.camera?.id, at.clipIds]);
      if (this.failedPicture?.picture === picture
        && (this.failedPicture.frame === null || this.failedPicture.frame === frame)) return;
      this.failedPicture = null;
      if (useIntegrationStore.getState().obs.status !== 'connected') throw new Error('OBS 没有连接，画面无法跟随时间线');
      await previewEditorScene(project, projectPath, itemId, positionMs, preciseSeeking, linkDesktopViewModel, current, this.compiled.timeline, this.compiled.prepare);
    }).catch((error: unknown) => {
      if (current() && picture !== null) this.failedPicture = { picture, frame: error instanceof VideoSeekFailure ? frame : null };
      if (error instanceof VideoSeekFailure) throw error;
      throw new Error(`${error instanceof Error ? error.message : String(error)}。可以选择其他画面。要重新定位这一段，请先点“停止”。`, { cause: error });
    });
    const tail = operation.catch((error: unknown) => reportCoordinatorError(
      `编辑画面定位失败：${error instanceof Error ? error.message : String(error)}`, message => console.error(message)));
    return { operation, tail };
  }
}

/** Explicit stopped-cursor preview: OBS renders the frame; no audio clock or Cue session is armed. */
export async function previewEditorScene(project: LinkProject, projectPath: string | null, itemId: string,
  positionMs: number, preciseSeeking: boolean, desktop: PreviewDesktop, current: () => boolean, timeline = new SceneOutputTimeline(project, itemId),
  prepare = scenePreparation(project, itemId)): Promise<void> {
  if (!Number.isFinite(positionMs) || positionMs < 0) throw new Error('画面定位时间无效');
  const frame = internalSample(project, positionMs).totalFrames;
  const work = timeline.at(frame);
  const media = work.media.map(event => ({ ...event, embeddedAudioEnabled: false,
    sourceOffsetMs: event.sourceOffsetMs + (event.assetKind === 'image' ? 0
      : Math.round(Math.max(0, frame - event.frameNumber) * 1000 / playbackFramesPerSecond(project.timebase.frameRate))) }));
  if (!current()) return;
  if (media.length) {
    if (!projectPath) throw new Error('请先保存工程，再定位素材画面');
    await desktop.prepareObsMediaScenes(projectPath, prepare(media), preciseSeeking);
  }
  for (const entry of work.cues) for (const action of entry.cue.actions) {
    if (!current()) return;
    await executeObsCueAction(desktop, action, 'editor');
  }
  for (const event of media) {
    if (!current()) return;
    if (!projectPath) throw new Error('请先保存工程，再定位素材画面');
    try {
      await desktop.seekManagedMedia({ projectPath, event });
    } catch (error) {
      if (event.assetKind !== 'video') throw error;
      throw new VideoSeekFailure(`${error instanceof Error ? error.message : String(error)}。可选择视频的其他位置，或先点“停止”再试此处。`, { cause: error });
    }
  }
}
