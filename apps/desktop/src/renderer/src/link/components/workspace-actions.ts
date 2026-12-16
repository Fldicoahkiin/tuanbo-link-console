import { useLayoutEffect, useMemo, useRef } from 'react';
import {
  editClipPicturesCommand, type ClipPictureEdit, cutClipsAtCommand, placeClipBundleCommand, type ClipBundle, type ClipCut,
  frameNumberToTimecode,
  lockedLayerMessage,
  millisecondsToFrameNumber,
  materialSceneTargets,
  moveContentCommand,
  placeContentCommand,
  placeRepeatedVideoCommand,
  quantizeTimelineRange,
  placeClipPictureCommand,
  placementTrack,
  removeContentCommand,
  replaceReferenceMediaClipCommand,
  splitContentCommand,
  timecodeToMilliseconds,
  trimContentCommand,
  vjTimelineMedia,
  vjGroupMedia,
  isVjTimelineAction, vjTrackIds,
  type VjTimelineAction,
  type ContentRef,
  type ContentTrackTarget
} from '@tb/core/link';
import {
  DEFAULT_REFERENCE_CANVAS_TRANSFORM,
  type LinkAction, type LinkCue, type LinkProject,
  type OutputCanvas,
  type ReferenceCanvasTransform,
  type ReferenceMediaClip
} from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { useDocumentStore } from '../stores/document-store';
import type { LinkRuntimeCoordinator } from '../runtime/link-runtime-coordinator';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { formatMilliseconds } from './media-utils';
import type { ObsResource } from './ResourceLibrary';
import { actionsFromObsResource, importWorkspaceMedia, placeVjFiles, type WorkspaceMediaImportMode } from './workspace-action-helpers';
import { importVideoAudio, mediaPlacement } from './video-audio-import';

export type WorkspaceActionsInput = {
  project: LinkProject;
  projectPath: string | null;
  documentId: number;
  isCurrent?: () => boolean;
  item: LinkProject['rundown'][number] | null;
  cue: LinkCue | null;
  playheadMs: number;
  coordinator: LinkRuntimeCoordinator | null;
  execute: ReturnType<typeof useDocumentStore.getState>['execute'];
  notify: (message: string, tone?: 'info' | 'error') => void;
  setSelectedCueId: (id: string | null) => void;
  setSelectedClipId: (id: string | null) => void;
  setSelectedAssetId: (id: string | null) => void;
  setSelectedObsResource: (resource: ObsResource | null) => void;
};

/**
 * The editor's actions, the same functions until what they act on changes (0.5.9 E3): the playhead is read when an
 * action runs, so the page does not draw again as it moves and the timeline's props stay the same between edits.
 */
export function useWorkspaceActions(input: Omit<WorkspaceActionsInput, 'project' | 'playheadMs'> & { project: LinkProject | null; playhead: { read(): number } }): ReturnType<typeof createWorkspaceActions> | null {
  const { project, projectPath, documentId, item, cue, playhead, coordinator, execute, notify, setSelectedCueId, setSelectedClipId, setSelectedAssetId, setSelectedObsResource } = input;
  const active = useRef<string | null>(null);
  const itemId = item?.id;
  useLayoutEffect(() => {
    active.current = itemId ?? null;
    return () => { active.current = null; };
  }, [itemId]);
  return useMemo(() => project ? createWorkspaceActions({ isCurrent: () => active.current === (item?.id ?? null), project, projectPath, documentId, item, cue, get playheadMs() { return playhead.read(); },
    coordinator, execute, notify, setSelectedCueId, setSelectedClipId, setSelectedAssetId, setSelectedObsResource }) : null,
  [project, projectPath, documentId, item, cue, playhead, coordinator, execute, notify, setSelectedCueId, setSelectedClipId, setSelectedAssetId, setSelectedObsResource]);
}

export function createWorkspaceActions(input: WorkspaceActionsInput) {
  const mediaActions = createMediaActions(input);
  const cueActions = createCueActions(input, mediaActions.addAssetClip);
  return {
    importVjToTimeline: (files: File[], at: number, layerId?: string | null) =>
      mediaActions.importMedia(files, null, 'vj-library', placeVjFiles(input, cueActions.addVjCue, at, layerId)),
    ...mediaActions,
    clipGroup: {
      editPicture: (ids: readonly string[], edit: ClipPictureEdit, gesture?: string) => {
        const item = input.item;
        if (!item) return;
        const command = editClipPicturesCommand(item.id, ids, edit);
        const grouped = gesture && 'effectEdit' in edit
          ? { ...command, historyGroup: 'effect:' + edit.effectEdit.id + ':' + gesture } : command;
        if (runMutation(input, () => input.execute(grouped))) {
          if ('adjustment' in edit) input.notify('已将调色应用到 ' + ids.length + ' 段画面。');
          if ('assetId' in edit || 'transform' in edit) input.notify('assetId' in edit ? '已替换 ' + ids.length + ' 段画面，独立音轨未变。' : '已粘贴画面属性。');
          return command.effectId;
        }
      },
      place: (bundle: ClipBundle, at: number | 'after', operation: 'move' | 'copy') => {
        const item = input.item;
        let ids: string[] | null = null;
        if (item) runMutation(input, () => {
          const placed = placeClipBundleCommand(item.id, bundle, at, operation);
          input.execute(placed.command);
          ids = placed.ids;
        });
        return ids;
      },
      remove: (ids: readonly string[]) => {
        const item = input.item;
        return Boolean(item && runMutation(input, () => input.execute(removeContentCommand(item.id, ids.map(id => ({ kind: 'clip', id }))))));
      },
      cutAt: (ids: readonly string[], ms: number, mode: ClipCut) => {
        const item = input.item;
        if (item && ids.length) runMutation(input, () => input.execute(cutClipsAtCommand(item.id, ids, ms, mode)));
      }
    },
    ...createClipActions(input),
    ...cueActions,
    ...createIntegrationActions(input)
  };
}

function createMediaActions(input: WorkspaceActionsInput) {
  const importMedia = async (files: File[], folderId: string | null, destination?: WorkspaceMediaImportMode | { start: number; layer: string | null; pictureOnly: boolean },
    place?: (assetId: string, name: string) => void): Promise<void> => {
    const drop = typeof destination === 'object' ? destination : undefined;
    const mode = typeof destination === 'string' ? destination : 'library';
    if (!input.projectPath) {
      input.notify('请先保存工程，再导入本地素材。', 'error');
      return;
    }
    const target: ContentTrackTarget = trackTarget(drop?.layer, 'top');
    if (drop && !runMutation(input, () => {
      if (!input.item) throw new Error('请先选择当前节目');
      placementTrack(input.item, target);
    })) return;
    await importWorkspaceMedia({
      projectPath: input.projectPath, files, folderId, documentId: input.documentId,
      execute: input.execute, mode, onImported: place ?? input.setSelectedAssetId, notify: input.notify,
      ...(drop ? {
        isCurrent: () => input.isCurrent?.() !== false,
        pictureOnly: drop.pictureOnly,
        place: async (entries, library) => {
          if (useDocumentStore.getState().project !== input.project) throw new Error('工程已修改，请重新拖入');
          const placement = mediaPlacement(input, entries, drop.start, target, library);
          if (!drop.pictureOnly && entries.some(entry => entry.asset.kind === 'video')) {
            await importVideoAudio(input, placement);
          } else {
            input.execute(placement.command);
            placement.select();
          }
        }
      } : {})
    });
  };
  const addAssetClip = (assetId: string, startMs: number, layerId?: string | null, pictureOnly = false): boolean => {
    if (!input.item) {
      input.notify('请先选择当前节目。', 'error');
      return false;
    }
    return runMutation(input, () => {
      const asset = requireAsset(input.project, assetId);
      const placement = mediaPlacement(input, [{ asset }], startMs, trackTarget(layerId, 'top'));
      if (asset.kind === 'video' && !pictureOnly) {
        placementTrack(input.item!, trackTarget(layerId, 'top'));
        void importVideoAudio(input, placement).catch((error: unknown) => input.notify('添加视频原声失败：' + toMessage(error), 'error'));
        return;
      }
      input.execute(placement.command);
      placement.select();
    });
  };
  const addVjMaterial = (assetId: string, repeat: number, stillDurationMs?: number) => {
    const item = input.item;
    if (!item) { input.notify('请先选择当前节目。', 'error'); return false; }
    return runMutation(input, () => {
      const startMs = input.playheadMs;
      const asset = requireAsset(input.project, assetId);
      if (asset.kind === 'audio') throw new Error('请选择视频或图片作为 VJ 素材');
      const customStill = asset.kind === 'image' ? stillDurationMs : undefined;
      const requestedDurationMs = customStill ?? asset.durationMs ?? 5_000;
      const quantizedStartMs = timecodeToMilliseconds(timecodeAt(input, startMs), input.project.timebase.frameRate);
      const maximumEndMs = asset.durationMs === undefined ? undefined : quantizedStartMs + asset.durationMs;
      const range = quantizeTimelineRange(startMs, requestedDurationMs, input.project.timebase.frameRate, maximumEndMs);
      const next: ReferenceMediaClip = {
        id: crypto.randomUUID(),
        assetId,
        label: asset.name,
        startTimecode: range.startTimecode,
        sourceOffsetMs: 0,
        durationMs: range.durationMs,
        canvasTransform: DEFAULT_REFERENCE_CANVAS_TRANSFORM
      };
      const layer = item.visualLayers.find(row => row.visible && !row.locked && !vjTrackIds(item.cues).has(row.id));
      const target = layer ? { track: layer.id } : { newTrack: 'top' as const };
      const clip = asset.kind === 'video' ? { ...next, embeddedAudioEnabled: false } : next;
      input.execute(repeat === 1 ? placeContentCommand(item.id, { clip }, target, '添加 VJ 画面')
        : placeRepeatedVideoCommand(item.id, clip, repeat, target));
    });
  };
  return { importMedia, addAssetClip, addVjMaterial };
}

function createClipActions(input: WorkspaceActionsInput) {
  const moveClip = (clipId: string, milliseconds: number, layerId?: string | null): void => {
    if (!input.item) return;
    const item = input.item;
    runMutation(input, () => {
      const clip = requireClip(item, clipId);
      input.execute(moveContentCommand(item.id, { kind: 'clip', id: clipId }, milliseconds, trackTarget(layerId, { track: clip.layerId })));
    });
  };
  /** 置顶: on the top track where it is free there, else on a new top track. */
  const moveClipToTop = (clipId: string): void => {
    if (!input.item) return;
    const item = input.item;
    runMutation(input, () => input.execute(moveContentCommand(item.id, { kind: 'clip', id: clipId },
      timecodeToMilliseconds(requireClip(item, clipId).startTimecode, input.project.timebase.frameRate), 'top')));
  };
  /** Trim a clip or camera; it stops at its neighbours and the ends of its source. */
  const trim = (ref: ContentRef, startMs: number, durationMs: number): void => {
    if (!input.item) return;
    const item = input.item;
    runMutation(input, () => input.execute(trimContentCommand(item.id, ref, startMs, startMs + durationMs)));
  };
  const splitClip = (clipId: string, milliseconds: number): void => split({ kind: 'clip', id: clipId }, milliseconds);
  const split = (ref: ContentRef, milliseconds: number): void => {
    if (!input.item) return;
    const item = input.item;
    runMutation(input, () => {
      const rightId = crypto.randomUUID();
      const command = splitContentCommand(item.id, ref, milliseconds, rightId);
      input.execute(command);
      input.setSelectedClipId(ref.kind === 'clip' ? rightId : null);
      input.setSelectedCueId(ref.kind === 'cue' ? rightId : null);
    });
  };
  /** A copy of `source` on its track at `startMs`: 创建副本 and paste copy a clip of the song, paste after a cut puts back the cut one (K10). */
  const placeCopy = (source: (item: NonNullable<WorkspaceActionsInput['item']>) => ReferenceMediaClip, startMs: number, label: string): void => {
    if (!input.item) return;
    const item = input.item;
    runMutation(input, () => {
      const clip = source(item);
      const copy = { ...structuredClone(clip), id: crypto.randomUUID(), startTimecode: timecodeAt(input, startMs) };
      // A cut clip's track is gone when it was the only clip there (empty tracks go with every edit): a new top track.
      const target = item.visualLayers.some(layer => layer.id === clip.layerId) ? trackTarget(undefined, { track: clip.layerId }) : { newTrack: 'top' as const };
      input.execute(placeContentCommand(item.id, { clip: copy }, target, label));
      input.setSelectedClipId(copy.id);
      input.setSelectedCueId(null);
    });
  };
  const duplicateClip = (clipId: string, startMs: number): void => placeCopy(item => requireClip(item, clipId), startMs, '复制素材片段');
  const pasteClip = (clip: ReferenceMediaClip, startMs: number): void => placeCopy(() => clip, startMs, '粘贴素材片段');
  /** `group`: one gesture of a slider (the opacity, E17): its steps are undone together. */
  const transformClip = (clipId: string, canvasTransform: ReferenceCanvasTransform, group?: string, canvas?: OutputCanvas, placement?: 'fit'): void => {
    if (!input.item) return;
    const item = input.item;
    runMutation(input, () => {
      const clip = requireClip(item, clipId);
      assertClipUnlocked(input, clip);
      // An edit in the editor is the look on air from now on: it goes to OBS when the material is prepared (E16).
      const next = { ...clip, canvasTransform, obsTransform: 'project' as const };
      const before = clip.canvasTransform;
      // A repeat of Fit can correct a stale project canvas without changing
      // the scale. An unrelated colour or opacity edit must not resize it.
      const placed = before.x !== canvasTransform.x || before.y !== canvasTransform.y
        || before.scale !== canvasTransform.scale || before.scaleX !== canvasTransform.scaleX || before.scaleY !== canvasTransform.scaleY;
      const command = canvas && (placed || placement === 'fit')
        ? placeClipPictureCommand(item.id, next, canvas)
        : replaceReferenceMediaClipCommand(item.id, next);
      input.execute(group === undefined ? command : { ...command, historyGroup: `clip-look:${clipId}:${group}` });
    });
  };
  /** A clip adjusted before 0.5.9 sends that adjustment to OBS from now on. */
  const sendClipLookToObs = (clipId: string): void => {
    if (!input.item) return;
    const item = input.item;
    runMutation(input, () => {
      const clip = requireClip(item, clipId);
      assertClipUnlocked(input, clip);
      input.execute(replaceReferenceMediaClipCommand(item.id, { ...clip, obsTransform: 'project' }));
    });
  };
  const setClipEmbeddedAudioEnabled = (clipId: string, embeddedAudioEnabled: boolean): void => {
    if (!input.item) return;
    const item = input.item;
    runMutation(input, () => {
      const clip = requireClip(item, clipId);
      assertClipUnlocked(input, clip);
      input.execute(replaceReferenceMediaClipCommand(item.id, { ...clip, embeddedAudioEnabled }));
    });
  };
  const removeClip = (clipId: string): void => {
    if (!input.item) return;
    const item = input.item;
    if (runMutation(input, () => input.execute(removeContentCommand(item.id, [{ kind: 'clip', id: clipId }])))) input.setSelectedClipId(null);
  };
  return { moveClip, moveClipToTop, trim, splitClip, splitCue: (cueId: string, milliseconds: number) => split({ kind: 'cue', id: cueId }, milliseconds), duplicateClip, pasteClip, transformClip, sendClipLookToObs, setClipEmbeddedAudioEnabled, removeClip };
}

function createCueActions(input: WorkspaceActionsInput, addAssetClip: (assetId: string, startMs: number, layerId?: string | null) => boolean) {
  const insertCue = (actions: LinkAction[], label: string, target: ContentTrackTarget = 'top', select = true, at = input.playheadMs): boolean => {
    const item = input.item;
    if (!item) return false;
    return runMutation(input, () => {
      const next = createCue(input, at, actions);
      input.execute(placeContentCommand(item.id, { cue: next }, target, label));
      if (select) { input.setSelectedCueId(next.id); input.setSelectedClipId(null); }
    });
  };
  const addObsResource = (resource: ObsResource, milliseconds = input.playheadMs, layerId?: string | null): boolean => {
    if (!input.item) {
      input.notify('请先选择当前节目。', 'error');
      return false;
    }
    const material = materialSceneTargets(input.project).find(target => resource.name === target.sceneName
      || resource.name === target.sourceName || resource.name === `${target.sourceName}·预备`);
    if (material) return addAssetClip(material.asset.id, milliseconds, layerId);
    const item = input.item;
    return runMutation(input, () => {
      const actions = actionsFromObsResource(resource);
      const next = createCue(input, milliseconds, actions);
      input.execute(placeContentCommand(item.id, { cue: next }, trackTarget(layerId, 'top'), '添加机位'));
      input.setSelectedCueId(next.id);
      input.setSelectedClipId(null);
      input.setSelectedObsResource(resource);
      input.notify(`已在 ${formatMilliseconds(milliseconds)} 创建：${actions[0]?.label ?? resource.name}`);
    });
  };
  const moveCue = (cueId: string, milliseconds: number, layerId?: string | null): void => {
    if (!input.item) return;
    const item = input.item;
    runMutation(input, () => {
      const target = requireCue(item, cueId);
      input.execute(moveContentCommand(item.id, { kind: 'cue', id: cueId }, milliseconds, trackTarget(layerId, { track: target.layerId })));
    });
  };
  const removeCue = (cueId: string): void => {
    if (!input.item) return;
    const item = input.item;
    if (runMutation(input, () => input.execute(removeContentCommand(item.id, [{ kind: 'cue', id: cueId }])))) input.setSelectedCueId(null);
  };
  const duplicateCue = (cueId: string, milliseconds: number): void => {
    if (!input.item) return;
    const item = input.item;
    runMutation(input, () => {
      const source = requireCue(item, cueId);
      const next: LinkCue = { ...structuredClone(source), id: crypto.randomUUID(), timecode: timecodeAt(input, milliseconds), actions: source.actions.map((action) => ({ ...structuredClone(action), id: crypto.randomUUID() })) };
      input.execute(placeContentCommand(item.id, { cue: next }, trackTarget(undefined, { track: source.layerId }), '复制 Cue'));
      input.setSelectedCueId(next.id);
      input.setSelectedClipId(null);
    });
  };
  const addTrigger = (action: Extract<LinkAction, { kind: 'midi.noteOn' }> | VjTimelineAction, at = input.playheadMs, layerId?: string | null): boolean => {
    const item = useDocumentStore.getState().project?.rundown.find(song => song.id === input.item?.id);
    const stageLayers = vjTrackIds(item?.cues ?? []);
    const layer = item?.visualLayers.find(layer => stageLayers.has(layer.id) && layer.visible && !layer.locked);
    return insertCue([action], '添加 VJ 触发点', layerId && stageLayers.has(layerId) ? { track: layerId } : layerId !== null && layer ? { track: layer.id } : { newTrack: 'bottom' }, !isVjTimelineAction(action), at);
  };
  return { addCue: () => insertCue([], '添加 Cue'), addMidiCue: addTrigger, addVjCue: addTrigger,
    addObsResource, moveCue, removeCue, duplicateCue };
}

function createIntegrationActions(input: WorkspaceActionsInput) {
  const refreshObs = async (): Promise<void> => {
    try {
      const next = await linkDesktopViewModel.readObsInventory();
      useIntegrationStore.getState().setInventory(next);
      input.notify(`OBS 资源已刷新：${next.scenes.length} 个场景，${next.inputs.length} 个输入。`);
    } catch (error) {
      input.notify(toMessage(error), 'error');
    }
  };
  const testAction = async (action: LinkAction): Promise<void> => {
    if (!input.coordinator && !isVjTimelineAction(action)) return;
    try {
      if (isVjTimelineAction(action)) {
        if (!input.projectPath) throw new Error('请先保存工程，再触发 VJ 素材');
        if (action.kind === 'vj.phosphorColumn') {
          await linkDesktopViewModel.triggerPhosphorColumn(action.column, action.layer);
          input.notify(`已发送：${action.label}`);
          return;
        }
        if (action.kind === 'vj.launch') await linkDesktopViewModel.launchVjClip(vjTimelineMedia(input.project, input.projectPath, action));
        else await linkDesktopViewModel.launchVjGroup(vjGroupMedia(input.project, input.projectPath, action.groupId));
      } else await input.coordinator?.testAction(action);
      input.notify(`测试成功：${action.label}`);
    } catch (error) {
      input.notify(toMessage(error), 'error');
    }
  };
  return { refreshObs, testAction };
}

function timecodeAt(input: WorkspaceActionsInput, milliseconds: number): LinkCue['timecode'] {
  return frameNumberToTimecode(millisecondsToFrameNumber(milliseconds, input.project.timebase.frameRate), input.project.timebase.frameRate);
}

function createCue(input: WorkspaceActionsInput, milliseconds: number, actions: LinkAction[] = []): LinkCue {
  return {
    id: crypto.randomUUID(),
    name: actions[0]?.label ?? `Cue ${(input.item?.cues.length ?? 0) + 1}`,
    timecode: timecodeAt(input, milliseconds),
    enabled: true,
    notes: '',
    actions
  };
}

/** Timeline drops pass a track id, null for the new-track zone below the
 * tracks, or nothing to keep `fallback` (a track id, or the top track). */
function trackTarget(layerId: string | null | undefined, fallback: { track: string | undefined } | 'top'): ContentTrackTarget {
  if (layerId === null) return { newTrack: 'bottom' };
  const track = layerId ?? (fallback === 'top' ? undefined : fallback.track);
  return track === undefined ? { newTrack: 'top' } : { track };
}

function runMutation(input: WorkspaceActionsInput, operation: () => void): boolean {
  try {
    operation();
    return true;
  } catch (error) {
    useDocumentStore.getState().clearError();
    input.notify(toMessage(error), 'error');
    return false;
  }
}

function assertLayerUnlocked(input: WorkspaceActionsInput, layerId: string | undefined): void {
  if (!layerId || !input.item) return;
  const layer = input.item.visualLayers.find((candidate) => candidate.id === layerId);
  if (!layer) throw new Error(`图层不存在：${layerId}`);
  if (layer.locked) throw new Error(lockedLayerMessage(layer));
}

function requireAsset(project: LinkProject, assetId: string): LinkProject['mediaAssets'][number] {
  const asset = project.mediaAssets.find((candidate) => candidate.id === assetId);
  if (!asset) throw new Error(`媒体素材不存在：${assetId}`);
  return asset;
}

function assertClipUnlocked(input: WorkspaceActionsInput, clip: ReferenceMediaClip): LinkProject['mediaAssets'][number] {
  const asset = requireAsset(input.project, clip.assetId);
  assertLayerUnlocked(input, clip.layerId);
  return asset;
}

function requireClip(item: LinkProject['rundown'][number], clipId: string): ReferenceMediaClip {
  const clip = item.referenceMediaClips.find((candidate) => candidate.id === clipId);
  if (!clip) throw new Error(`参考素材片段不存在：${clipId}`);
  return clip;
}

function requireCue(item: LinkProject['rundown'][number], cueId: string): LinkCue {
  const cue = item.cues.find((candidate) => candidate.id === cueId);
  if (!cue) throw new Error(`Cue 不存在：${cueId}`);
  return cue;
}

function toMessage(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'issues' in error) {
    const issues = (error as { issues?: Array<{ message?: unknown }> }).issues;
    const message = issues?.find((issue) => typeof issue.message === 'string')?.message;
    if (typeof message === 'string') return message;
  }
  return error instanceof Error ? error.message : String(error);
}
