import { audioTracks, editedSongDurationMs, editReferenceAudioCommand, placeContentCommand, quantizeTimelineRange, frameNumberToTimecode, millisecondsToFrameNumber, timecodeToMilliseconds,
  type ContentTrackTarget, type LinkCommand } from '@tb/core/link';
import { DEFAULT_REFERENCE_CANVAS_TRANSFORM, audioTracksSchema, referenceAudioSourceSchema, type LinkMediaAsset, type ReferenceAudio } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { currentShowWait } from '../stores/show-state-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import type { WorkspaceActionsInput } from './workspace-actions';

export type PreparedMedia = { asset: LinkMediaAsset; sound?: ReferenceAudio | null };
const pending = new Set<number>();

export async function videoSound(projectPath: string, asset: LinkMediaAsset): Promise<ReferenceAudio | null> {
  if (!asset.durationMs) throw new Error('读不到视频时长，无法提取原声');
  const directory = projectPath.slice(0, Math.max(projectPath.lastIndexOf('/'), projectPath.lastIndexOf('\\')) + 1);
  try {
    return await linkDesktopViewModel.importReferenceAudio({ projectPath, sourcePath: directory + asset.relativePath, durationMs: asset.durationMs });
  } catch (error) {
    if (error instanceof Error && error.message.includes('素材不包含音频轨道')) return null;
    throw error;
  }
}

/** A file drop and a library insertion share frame rounding, track allocation and sound. */
export function mediaPlacement(input: WorkspaceActionsInput, files: PreparedMedia[], start: number, target: ContentTrackTarget, library?: LinkCommand) {
  if (!input.item || !files.length) throw new Error('请先选择节目和素材');
  const rate = input.project.timebase.frameRate;
  let cursor = timecodeToMilliseconds(frameNumberToTimecode(millisecondsToFrameNumber(start, rate), rate), rate);
  const parts = files.map(({ asset, sound }) => {
    const duration = asset.durationMs;
    const range = quantizeTimelineRange(cursor, duration ?? 5000, rate, duration === undefined ? undefined : cursor + duration);
    cursor = range.endMs;
    const clip = {
      id: crypto.randomUUID(), assetId: asset.id, label: asset.name, startTimecode: range.startTimecode,
      sourceOffsetMs: 0, durationMs: range.durationMs, canvasTransform: DEFAULT_REFERENCE_CANVAS_TRANSFORM,
      ...(asset.kind === 'video' ? { embeddedAudioEnabled: false } : {})
    };
    return { clip, startMs: range.startMs, asset, sound };
  });
  const place = placeContentCommand(input.item.id, { clips: parts.map(part => part.clip) }, target, '添加素材到时间线');
  const command: LinkCommand = library ? { ...place, execute: project => place.execute(library.execute(project)) } : place;
  const select = () => {
    input.setSelectedClipId(parts[0]!.clip.id);
    input.setSelectedAssetId(parts[0]!.asset.id);
    input.setSelectedCueId(null);
  };
  return { parts, command, select };
}

/** One mix and one history entry for the entire drop. No partial pictures
 * are exposed while an independent soundtrack is being prepared. */
export async function importVideoAudio(input: WorkspaceActionsInput, placement: ReturnType<typeof mediaPlacement>): Promise<void> {
  if (pending.has(input.documentId)) throw new Error('正在提取视频原声，请完成后再添加下一个视频');
  const { item, projectPath } = input;
  if (!item || !projectPath) throw new Error('请先保存工程');
  const check = () => {
    const state = useDocumentStore.getState();
    if (state.documentId !== input.documentId || state.path !== projectPath || state.project !== input.project || input.isCurrent?.() === false)
      throw new Error('提取原声时节目或工程被修改了，视频没有加入，请重新拖入');
    const wait = currentShowWait('media.import') ?? currentShowWait('song.audio.edit', item.id);
    if (wait || useRuntimeStore.getState().state !== 'idle') throw new Error(wait ?? '请停止播放后添加视频和音频');
    return state;
  };
  check();
  pending.add(input.documentId);
  const statusTimer = setTimeout(() => {
    if (useDocumentStore.getState().documentId === input.documentId) input.notify('正在准备视频原声…');
  }, 250);
  try {
    const tracks = item.referenceAudio ? audioTracks(item.referenceAudio, item.title) : [];
    const previous = tracks.length;
    for (const { asset, sound, clip, startMs } of placement.parts) {
      if (asset.kind !== 'video') continue;
      const source = sound === undefined ? await videoSound(projectPath, asset) : sound;
      check();
      if (!source) continue;
      tracks.push({ id: crypto.randomUUID(), title: asset.name + ' · 原声', source: referenceAudioSourceSchema.parse(source),
        segments: [{ id: crypto.randomUUID(), startMs: Math.round(startMs), sourceOffsetMs: 0, durationMs: Math.min(clip.durationMs, source.durationMs) }] });
    }
    const { command } = placement;
    if (tracks.length === previous) {
      check().executeForDocument(input.documentId, command);
      input.notify(placement.parts.length === 1 ? '已添加视频，这个视频没有声音，所以没有生成原声音轨' : '已添加素材，视频没有原声音轨');
    } else {
      if (!audioTracksSchema.safeParse(tracks).success) throw new Error('音轨数量或时长超出范围，请减少带原声的视频，或按住 Shift 只拖入画面');
      const last = tracks.at(-1)!;
      const songMs = item.referenceAudio ? editedSongDurationMs(item.referenceAudio, tracks) : undefined;
      const mixed = await linkDesktopViewModel.renderAudioSegments({ projectPath, source: last.source, segments: last.segments, tracks,
        ...(songMs === undefined ? {} : { durationMs: songMs }) });
      const audio = editReferenceAudioCommand(item.id, mixed, '添加视频与独立原声音轨');
      check().executeForDocument(input.documentId, { ...command, label: audio.label, execute: project => audio.execute(command.execute(project)) });
    }
    placement.select();
  } finally {
    clearTimeout(statusTimer);
    pending.delete(input.documentId);
  }
}
