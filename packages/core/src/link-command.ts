import { assertAudioTrackLocks, assertContentTrackLocks } from './editor-track-locks';
import {
  linkActionSchema,
  linkCueSchema,
  mtcFrameRateSchema,
  outputCanvasSchema,
  parseLinkProject,
  requiredSchemaVersion,
  linkProjectSchema,
  validateItemRelations,
  validateLinkProjectRelations,
  p1StartTriggerSchema,
  p1MediaBindingSchema,
  p1PlaylistBindingSchema,
  referenceAudioSchema,
  linkMediaFolderSchema,
  linkMediaAssetSchema,
  referenceMediaClipSchema,
  visualLayerSchema,
  rundownItemSchema,
  rundownItemContentSchema,
  type LinkAction,
  type LinkCue,
  type LinkMediaFolder,
  type LinkMediaAsset,
  type LinkProject,
  type VjConfiguration,
  type MtcFrameRate,
  type OutputCanvas,
  type P1StartTrigger,
  type P1MediaBinding,
  type P1PlaylistBinding,
  type ReferenceAudio,
  type ReferenceMediaClip,
  type VisualLayer,
  type RundownItem,
  type RundownItemContent
} from '@tb/schema';
import { parseP1TimeOrigin, programTimeOrigin } from './ma2-time-origin';
import { hasSongLightingTimeOrigin } from './song-lighting-status';
import { readSongMtcStart } from './mtc-start';
import { withSchemaVersion } from './project-schema-version';
import { copyRundownItem } from './copy-rundown-item';

export type LinkCommand = {
  readonly id: string;
  readonly label: string;
  /** Local lighting edits are safe against the immutable playback snapshot. */
  readonly scope?: 'lighting';
  /** Consecutive checkpoints of one read task share a single undo frame. */
  readonly historyGroup?: string | undefined;
  /** A confirmed external baseline survives local undo/redo without adding an edit. */
  readonly rebaseHistory?: (project: LinkProject) => LinkProject;
  readonly historyRebaseKey?: string;
  execute(project: LinkProject): LinkProject;
  undo(before: LinkProject): LinkProject;
};

type TimestampProvider = () => string;

export type P1ImportedRundownItem = {
  title: string;
  importNotes?: string;
  referenceAudio: ReferenceAudio;
  p1Media: P1MediaBinding;
};

export type P1ProjectImportSnapshot = {
  sourceOrder?: string[];
  skippedItems?: import('@tb/schema').P1ImportIssue[];
  sourceSha256: string;
  playlists: P1PlaylistBinding[];
  items: P1ImportedRundownItem[];
};

export type P1ProjectExportSnapshot = {
  skippedItems?: import('@tb/schema').P1ImportIssue[];
  sourceSha256: string;
  playlists: P1PlaylistBinding[];
  itemBindings: Array<{ itemId: string; p1Media: P1MediaBinding }>;
};

export function renameProjectCommand(name: string, now?: TimestampProvider): LinkCommand {
  if (name.trim() === '') throw new Error('工程名称不能为空');
  return createCommand('重命名工程', (project) => {
    project.name = name.trim();
  }, now);
}

/** Every project plays through OBS scenes. The saved field keeps older versions opening the file the same way. */
export function obsSceneOutputCommand(): LinkCommand {
  return createCommand('改用 OBS 场景播放', (project) => { project.obsOutputMode = 'scenes'; });
}

export function setItemPlaybackCommand(itemId: string, playback: NonNullable<RundownItem['playback']>): LinkCommand {
  return createCommand('修改歌曲播放属性', (project) => {
    const item = requireItem(project, itemId);
    const duration = item.referenceAudio?.durationMs;
    const end = playback.endMs || duration;
    if (end !== undefined && (playback.startMs >= end || (duration !== undefined && end > duration))) throw new Error('裁剪范围必须在音频时长内，结束时间必须大于开始时间');
    if (playback.shortcut && project.rundown.some((entry) => entry.id !== itemId && entry.playback?.shortcut.toLowerCase() === playback.shortcut.toLowerCase())) throw new Error('快捷键已被其他歌曲使用');
    item.playback = playback;
  });
}

type ItemPlayback = NonNullable<RundownItem['playback']>;

/** The playback settings of a song that has none saved yet: full volume, the whole audio, no shortcut, and the MTC
 * start the song already plays with (`programTimeOrigin`), so saving one setting never moves its timecode. The only
 * place these defaults live (song volume, 2026-11-09). `mtcOffsetMs`: for a song whose start cannot be read, the value
 * to show meanwhile. */
export function defaultItemPlayback(item: Pick<RundownItem, 'playback' | 'p1Media' | 'lighting'>, mtcOffsetMs = programTimeOrigin(item)): ItemPlayback {
  return { volume: DEFAULT_SONG_VOLUME, startMs: 0, endMs: 0, mtcOffsetMs, shortcut: '' };
}

/** A song plays at its original volume until one is saved for it. */
const DEFAULT_SONG_VOLUME = 100;
/** The song's own volume as saved, 0–100. */
export function savedSongVolume(item: Pick<RundownItem, 'playback'>): number { return item.playback?.volume ?? DEFAULT_SONG_VOLUME; }

/** The song's own volume, saved in the project (2026-11-09). One gesture (a slider drag, a run of key presses in one
 * focus, one edit of the field) is one `gestureId`, and its commands share one undo step. */
export function setItemVolumeCommand(itemId: string, volume: number, gestureId: string): LinkCommand {
  const parsed = rundownItemSchema.shape.playback.unwrap().shape.volume.parse(volume);
  return { ...createCommand('修改歌曲音量', (project) => {
    const item = requireItem(project, itemId);
    item.playback = { ...(item.playback ?? defaultItemPlayback(item)), volume: parsed };
  }), historyGroup: `song-volume:${itemId}:${gestureId}` };
}

export function setProjectFrameRateCommand(frameRate: MtcFrameRate, now?: TimestampProvider): LinkCommand {
  const parsed = mtcFrameRateSchema.parse(frameRate);
  return createCommand('修改工程帧率', (project) => {
    project.timebase.frameRate = parsed;
  }, now);
}

export function setProjectOutputCanvasCommand(outputCanvas: OutputCanvas, now?: TimestampProvider): LinkCommand {
  const parsed = outputCanvasSchema.parse(outputCanvas);
  return createCommand('修改输出画布', (project) => {
    project.outputCanvas = parsed;
  }, now);
}

export function addRundownItemCommand(item: RundownItem, index?: number, now?: TimestampProvider): LinkCommand {
  const parsed = rundownItemSchema.parse(item);
  return createCommand('添加节目', (project) => {
    const target = index ?? project.rundown.length;
    assertInsertIndex(target, project.rundown.length, '节目');
    project.rundown.splice(target, 0, structuredClone(parsed));
  }, now);
}

export function updateRundownItemCommand(
  itemId: string,
  update: Pick<RundownItem, 'title' | 'enabled' | 'notes'>,
  now?: TimestampProvider
): LinkCommand {
  return createCommand('修改节目', (project) => {
    const item = requireItem(project, itemId);
    if (update.title.trim() === '') throw new Error('节目标题不能为空');
    item.title = update.title.trim();
    item.enabled = update.enabled;
    item.notes = update.notes;
  }, now);
}

export function setRundownItemP1StartTriggerCommand(
  itemId: string,
  trigger: P1StartTrigger | null,
  now?: TimestampProvider
): LinkCommand {
  const parsed = trigger === null ? null : p1StartTriggerSchema.parse(trigger);
  return createCommand('配置 P1 播放触发', (project) => {
    const item = requireItem(project, itemId);
    if (parsed === null) delete item.p1StartTrigger;
    else item.p1StartTrigger = structuredClone(parsed);
  }, now);
}

export function synchronizeP1ProjectCommand(
  snapshot: P1ProjectImportSnapshot,
  createId: () => string = () => crypto.randomUUID(),
  now?: TimestampProvider
): LinkCommand {
  const sourceSha256 = parseSha256(snapshot.sourceSha256);
  const playlists = snapshot.playlists.map((playlist) => p1PlaylistBindingSchema.parse(playlist));
  const importedItems = snapshot.items.map((item) => ({
    title: rundownItemSchema.shape.title.parse(item.title),
    importNotes: item.importNotes,
    referenceAudio: referenceAudioSchema.parse(item.referenceAudio),
    p1Media: p1MediaBindingSchema.parse(item.p1Media)
  }));
  return createCommand('从 P1 同步可用音频', (project) => {
    const existingBySourceKey = new Map(
      project.rundown
        .filter(item => item.p1Media || item.p1UnavailableSourceKey)
        .map((item) => [item.p1Media?.sourceKey ?? item.p1UnavailableSourceKey, item])
    );
    const importedKeys = new Set(importedItems.map((item) => item.p1Media.sourceKey));
    const matchedIds = new Set<string>();
    const synchronized = importedItems.map((imported) => {
      const exactAudioMatches = project.rundown.filter((item) => !item.p1Media
        && item.referenceAudio?.sha256 === imported.referenceAudio.sha256);
      const uniqueImportedAudio = importedItems.filter((item) => item.referenceAudio.sha256 === imported.referenceAudio.sha256).length === 1;
      const importedStart = parseP1TimeOrigin(imported.p1Media.midiStartTime);
      let candidate = uniqueImportedAudio && exactAudioMatches.length === 1 ? exactAudioMatches[0] : undefined;
      if (candidate && hasSongLightingTimeOrigin(project, candidate)) {
        const start = readSongMtcStart(candidate);
        if (start.state !== 'set' || start.startMs !== importedStart) candidate = undefined;
      }
      const existing = existingBySourceKey.get(imported.p1Media.sourceKey) ?? candidate;
      const playback = {
        volume: imported.p1Media.muted ? 0 : imported.p1Media.volume,
        startMs: 0, endMs: 0,
        endAction: imported.p1Media.playEndAction === 'playNext' ? 'next' : imported.p1Media.playEndAction,
        shortcut: imported.p1Media.shortcut,
        ...existing?.playback,
        mtcOffsetMs: importedStart
      };
      if (!existing) {
        return rundownItemSchema.parse({
          id: createId(),
          title: imported.title,
          enabled: true,
          notes: imported.importNotes ?? '',
          p1Media: imported.p1Media,
          playback,
          referenceAudio: imported.referenceAudio,
          referenceMediaClips: [],
          cues: []
        });
      }
      matchedIds.add(existing.id);
      return rundownItemSchema.parse({
        ...structuredClone(existing),
        p1UnavailableSourceKey: undefined,
        enabled: existing.p1UnavailableSourceKey ? true : existing.enabled,
        notes: imported.importNotes ?? (existing.p1UnavailableSourceKey ? '' : existing.notes),
        title: imported.title,
        p1Media: imported.p1Media,
        playback,
        referenceAudio: imported.referenceAudio
      });
    });
    const retained = project.rundown
      .filter((item) => !matchedIds.has(item.id) && !importedKeys.has(item.p1Media?.sourceKey ?? item.p1UnavailableSourceKey ?? ''))
      .map((item) => {
        const copy = structuredClone(item);
        const issue = snapshot.skippedItems?.find(issue => issue.sourceKey === (copy.p1Media?.sourceKey ?? copy.p1UnavailableSourceKey));
        if (issue) { copy.enabled = false; copy.p1UnavailableSourceKey = issue.sourceKey; copy.notes = `P1 音频待修复：${issue.reason}`; }
        else delete copy.p1Media;
        return copy;
      });
    project.p1Sync = {
      ...(snapshot.skippedItems?.length ? { skippedItems: structuredClone(snapshot.skippedItems) } : {}),
      format: 'hirender-p1-audio-project',
      sourceSha256,
      importedAt: timestamp(now),
      playlists: structuredClone(playlists)
    };
    const unavailable = (snapshot.skippedItems ?? []).filter(issue => !existingBySourceKey.has(issue.sourceKey)).map(issue => rundownItemSchema.parse({
      id: createId(), title: issue.title, enabled: false, notes: `P1 音频待修复：${issue.reason}`, p1UnavailableSourceKey: issue.sourceKey,
      playlistId: issue.playlistId && (project.playlists === undefined || project.playlists.some(list => list.id === `p1:${issue.playlistId}`)) ? `p1:${issue.playlistId}` : undefined
    }));
    project.rundown = [...synchronized, ...retained, ...unavailable];
    if (snapshot.sourceOrder) {
      const order = new Map(snapshot.sourceOrder.map((key, index) => [key, index]));
      const position = (item: RundownItem): number => order.get(item.p1Media?.sourceKey ?? item.p1UnavailableSourceKey ?? '') ?? Number.MAX_SAFE_INTEGER;
      project.rundown.sort((left, right) => position(left) - position(right));
    }
  }, now);
}

export function applyP1ProjectExportCommand(
  snapshot: P1ProjectExportSnapshot,
  now?: TimestampProvider
): LinkCommand {
  const sourceSha256 = parseSha256(snapshot.sourceSha256);
  const playlists = snapshot.playlists.map((playlist) => p1PlaylistBindingSchema.parse(playlist));
  const bindings = new Map(snapshot.itemBindings.map(({ itemId, p1Media }) => [itemId, p1MediaBindingSchema.parse(p1Media)]));
  return createCommand('记录 P1 工程写回结果', (project) => {
    for (const item of project.rundown) {
      const unavailable = snapshot.skippedItems?.find(issue => (issue.previousSourceKey ?? issue.sourceKey) === (item.p1UnavailableSourceKey ?? item.p1Media?.sourceKey));
      if (unavailable) { item.p1UnavailableSourceKey = unavailable.sourceKey; item.enabled = false; }
      const binding = bindings.get(item.id);
      if (binding) {
        item.p1Media = structuredClone(binding);
        if (item.playback) item.playback.mtcOffsetMs = parseP1TimeOrigin(binding.midiStartTime);
      }
      else delete item.p1Media;
    }
    project.p1Sync = {
      ...(snapshot.skippedItems?.length ? { skippedItems: structuredClone(snapshot.skippedItems) } : {}),
      format: 'hirender-p1-audio-project',
      sourceSha256,
      importedAt: timestamp(now),
      playlists: structuredClone(playlists)
    };
  }, now);
}

export function removeRundownItemCommand(itemId: string, now?: TimestampProvider): LinkCommand {
  return createCommand('删除节目', (project) => {
    const index = project.rundown.findIndex((item) => item.id === itemId);
    if (index < 0) throw new Error(`节目不存在：${itemId}`);
    project.rundown.splice(index, 1);
  }, now);
}

export function moveRundownItemCommand(itemId: string, targetIndex: number, now?: TimestampProvider): LinkCommand {
  return createCommand('移动节目', (project) => {
    const sourceIndex = project.rundown.findIndex((item) => item.id === itemId);
    if (sourceIndex < 0) throw new Error(`节目不存在：${itemId}`);
    assertExistingIndex(targetIndex, project.rundown.length, '节目');
    const removed = project.rundown.splice(sourceIndex, 1)[0];
    if (!removed) throw new Error(`节目不存在：${itemId}`);
    project.rundown.splice(targetIndex, 0, removed);
  }, now);
}

export function duplicateRundownItemCommand(
  itemId: string,
  createId: () => string = () => crypto.randomUUID(),
  now?: TimestampProvider
): LinkCommand {
  return createCommand('复制节目', (project) => {
    const sourceIndex = project.rundown.findIndex((item) => item.id === itemId);
    if (sourceIndex < 0) throw new Error(`节目不存在：${itemId}`);
    const source = project.rundown[sourceIndex];
    if (!source) throw new Error(`节目不存在：${itemId}`);
    const copy = copyRundownItem(source, createId);
    copy.title = `${copy.title} 副本`;
    project.rundown.splice(sourceIndex + 1, 0, copy);
  }, now);
}

function parseSha256(value: string): string {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('P1 工程 SHA-256 格式无效');
  return value;
}

function timestamp(now?: TimestampProvider): string {
  return (now ?? (() => new Date().toISOString()))();
}

export function addMediaAssetCommand(asset: LinkMediaAsset, now?: TimestampProvider): LinkCommand {
  return addMediaAssetsCommand([asset], now);
}

/** Validate a whole drop in one project revision, independent of the file count. */
export function addMediaAssetsCommand(assets: readonly LinkMediaAsset[], now: TimestampProvider = () => new Date().toISOString()): LinkCommand {
  const parsed = assets.map(asset => linkMediaAssetSchema.parse(asset));
  return {
    id: crypto.randomUUID(), label: '添加媒体素材',
    execute(project) {
      const known = new Map(project.mediaAssets.map(asset => [asset.sha256, asset.name]));
      for (const asset of parsed) {
        if (known.has(asset.sha256)) throw new Error(`素材已存在：${known.get(asset.sha256)}`);
        known.set(asset.sha256, asset.name);
      }
      const next = { ...project, mediaAssets: [...project.mediaAssets, ...parsed], updatedAt: linkProjectSchema.shape.updatedAt.parse(now()) };
      validateLinkProjectRelations(next);
      return next;
    },
    undo: before => before
  };
}

export function addMediaFolderCommand(folder: LinkMediaFolder, now?: TimestampProvider): LinkCommand {
  const parsed = linkMediaFolderSchema.parse(folder);
  return createCommand('新建资源文件夹', (project) => {
    if (parsed.parentId !== null) requireMediaFolder(project, parsed.parentId);
    assertFolderNameAvailable(project, parsed.name, parsed.parentId);
    project.mediaFolders.push(structuredClone(parsed));
  }, now);
}

export function renameMediaFolderCommand(folderId: string, name: string, now?: TimestampProvider): LinkCommand {
  return createCommand('重命名资源文件夹', (project) => {
    const folder = requireMediaFolder(project, folderId);
    const trimmed = name.trim();
    if (trimmed === '') throw new Error('文件夹名称不能为空');
    assertFolderNameAvailable(project, trimmed, folder.parentId, folder.id);
    folder.name = trimmed;
  }, now);
}

export function moveMediaFolderCommand(folderId: string, parentId: string | null, now?: TimestampProvider): LinkCommand {
  return createCommand('移动资源文件夹', (project) => {
    const folder = requireMediaFolder(project, folderId);
    if (parentId === folderId) throw new Error('文件夹不能移入自身');
    if (parentId !== null) requireMediaFolder(project, parentId);
    assertFolderNameAvailable(project, folder.name, parentId, folder.id);
    folder.parentId = parentId;
  }, now);
}

export function removeMediaFolderCommand(folderId: string, now?: TimestampProvider): LinkCommand {
  return createCommand('删除资源文件夹', (project) => {
    const index = project.mediaFolders.findIndex((folder) => folder.id === folderId);
    if (index < 0) throw new Error(`资源文件夹不存在：${folderId}`);
    if (project.mediaFolders.some((folder) => folder.parentId === folderId)) {
      throw new Error('文件夹中仍包含子文件夹');
    }
    if (project.mediaAssets.some((asset) => asset.folderId === folderId)) {
      throw new Error('文件夹中仍包含媒体素材');
    }
    project.mediaFolders.splice(index, 1);
  }, now);
}

export function renameMediaAssetCommand(assetId: string, name: string, now?: TimestampProvider): LinkCommand {
  return createCommand('重命名媒体素材', (project) => {
    const asset = requireMediaAsset(project, assetId);
    if (name.trim() === '') throw new Error('素材名称不能为空');
    asset.name = name.trim();
  }, now);
}

export function moveMediaAssetCommand(assetId: string, folderId: string | null, now?: TimestampProvider): LinkCommand {
  return createCommand('移动媒体素材', (project) => {
    const asset = requireMediaAsset(project, assetId);
    if (folderId !== null) requireMediaFolder(project, folderId);
    asset.folderId = folderId;
  }, now);
}

export function removeMediaAssetCommand(assetId: string, now?: TimestampProvider): LinkCommand {
  return createCommand('删除媒体素材', (project) => {
    const index = project.mediaAssets.findIndex((asset) => asset.id === assetId);
    if (index < 0) throw new Error(`媒体素材不存在：${assetId}`);
    const referencedBy = project.rundown.find(item => item.referenceMediaClips.some(clip => clip.assetId === assetId)
      || item.cues.some(cue => cue.actions.some(action => action.kind === 'vj.launch' && action.assetId === assetId)));
    if (referencedBy) throw new Error(`素材还在被节目「${referencedBy.title}」的时间线使用`);
    const group = project.vj?.groups.find(group => group.slots.some(slot => slot.assetId === assetId));
    if (group) throw new Error(`素材还在 VJ 换场「${group.name}」中，请先移除它`);
    const screens = [...(project.vj?.screens ?? []), ...(project.vj?.groups.flatMap(group => group.screens ?? []) ?? [])];
    if (screens.some(screen => screen.regions.some(region => region.source?.kind === 'asset' && region.source.assetId === assetId))) {
      throw new Error('素材还在 VJ 大屏区域使用，请先更换区域来源');
    }
    if (project.vj) project.vj.clips = project.vj.clips.filter(clip => clip.assetId !== assetId);
    project.mediaAssets.splice(index, 1);
  }, now);
}

/** Native edits have their own undo stack. A song undo must never roll the matrix back. */
export function setPhosphorSceneCommand(scene: string): LinkCommand {
  const rebaseHistory = (project: LinkProject): LinkProject => {
    const next = { ...project, phosphorScene: scene };
    return { ...next, schemaVersion: requiredSchemaVersion(next) };
  };
  return {
    ...createCommand('保存 VJ 画面', project => Object.assign(project, rebaseHistory(project))),
    historyRebaseKey: 'phosphorScene', rebaseHistory
  };
}

export function setVjConfigurationCommand(configuration: VjConfiguration): LinkCommand {
  return createCommand('修改 VJ 配置', project => {
    project.vj = structuredClone(configuration);
    const version = requiredSchemaVersion(project);
    if (project.schemaVersion < version) project.schemaVersion = version;
  });
}

export function setReferenceAudioCommand(
  itemId: string,
  referenceAudio: ReferenceAudio | null,
  now?: TimestampProvider
): LinkCommand {
  return createCommand('设置参考音频', (project) => {
    const item = requireItem(project, itemId);
    assertAudioTrackLocks(item, referenceAudio);
    if (referenceAudio === null) {
      for (const clip of item.referenceMediaClips) if (clip.assetId === item.referenceAudio?.sourceMediaAssetId) clip.embeddedAudioEnabled = false;
      delete item.referenceAudio;
      return;
    }
    assertNoAudioBeats(referenceAudio);
    item.referenceAudio = structuredClone(referenceAudio);
  }, now);
}

/** Beats belong to the song (`rundownItem.music`, set by setSongMusicCommand); the old field on the audio is only read from older files. */
function assertNoAudioBeats(audio: ReferenceAudio): void {
  if (audio.beats) throw new Error('节拍已经改存在歌曲上，这次没有修改音频。请重新识别节拍');
}

export function editReferenceAudioCommand(itemId: string, audio: ReferenceAudio, label: string): LinkCommand {
  return createCommand(label, (project) => {
    const item = requireItem(project, itemId);
    // Once a legacy video's sound becomes independently editable, deleting its
    // audio track must not reactivate the video's former embedded sound.
    if (audio.timeline?.tracks) for (const clip of item.referenceMediaClips) if (clip.assetId === item.referenceAudio?.sourceMediaAssetId) clip.embeddedAudioEnabled = false;
    assertNoAudioBeats(audio);
    const parsed = referenceAudioSchema.parse(audio);
    assertAudioTrackLocks(item, parsed);
    item.referenceAudio = parsed;
    // A song that lasts past its music needs schema 3 (requiredSchemaVersion); the version only ever goes up.
    project.schemaVersion = withSchemaVersion(project).schemaVersion;
    if (item.playback && (item.playback.startMs >= audio.durationMs || item.playback.endMs > audio.durationMs)) {
      item.playback = { ...item.playback, startMs: Math.min(item.playback.startMs, audio.durationMs - 1), endMs: Math.min(item.playback.endMs, audio.durationMs) };
    }
  });
}

export function moveVisualLayerCommand(itemId: string, layerId: string, targetIndex: number, now?: TimestampProvider): LinkCommand {
  return createItemContentCommand('调整视觉图层层序', itemId, (item) => {
    const sourceIndex = item.visualLayers.findIndex((layer) => layer.id === layerId);
    if (sourceIndex < 0) throw new Error(`视觉图层不存在：${layerId}`);
    if (item.visualLayers[sourceIndex]?.locked) throw new Error('请先解锁轨道，再移动');
    assertExistingIndex(targetIndex, item.visualLayers.length, '视觉图层');
    const layer = item.visualLayers.splice(sourceIndex, 1)[0];
    if (!layer) throw new Error(`视觉图层不存在：${layerId}`);
    item.visualLayers.splice(targetIndex, 0, layer);
  }, now);
}

/** Row order, visibility and locks change only track metadata. Even a long song keeps
 * its clips, actions, audio, lighting and their indices by reference. */
export function createTrackCommand(label: string, itemId: string,
  change: (item: RundownItem) => Pick<RundownItem, 'visualLayers' | 'editorTracks'>,
  now: TimestampProvider = () => new Date().toISOString()): LinkCommand {
  return {
    id: crypto.randomUUID(), label,
    execute(project) {
      const current = requireItem(project, itemId);
      const { visualLayers, editorTracks } = change(current);
      const next = { ...current, visualLayers, ...(editorTracks && { editorTracks }) };
      const rundown = project.rundown.map(item => item === current ? next : item);
      return withSchemaVersion({ ...project, rundown, updatedAt: linkProjectSchema.shape.updatedAt.parse(now()) });
    },
    undo: before => before
  };
}

export function updateVisualLayerCommand(itemId: string, layer: VisualLayer, now?: TimestampProvider): LinkCommand {
  const parsed = visualLayerSchema.parse(layer);
  return createTrackCommand('修改视觉图层', itemId, (item) => {
    const index = item.visualLayers.findIndex((candidate) => candidate.id === parsed.id);
    if (index < 0) throw new Error(`视觉图层不存在：${parsed.id}`);
    const visualLayers = item.visualLayers.slice();
    visualLayers[index] = structuredClone(parsed);
    return { visualLayers };
  }, now);
}

export function removeVisualLayerCommand(itemId: string, layerId: string, now?: TimestampProvider): LinkCommand {
  return createItemContentCommand('删除视觉图层', itemId, (item) => {
    const index = item.visualLayers.findIndex((layer) => layer.id === layerId);
    if (index < 0) throw new Error(`视觉图层不存在：${layerId}`);
    if (item.visualLayers[index]!.locked) throw new Error('请先解锁轨道，再删除');
    item.referenceMediaClips = item.referenceMediaClips.filter(clip => clip.layerId !== layerId);
    item.cues = item.cues.filter(cue => cue.layerId !== layerId);
    item.visualLayers.splice(index, 1);
  }, now);
}

/** A placed clip stores a pixel scale. Save the base size it was edited
 * against in the same undo step, never as a side effect of connecting OBS. */
export function placeClipPictureCommand(
  itemId: string, clip: ReferenceMediaClip, canvas: OutputCanvas, now?: TimestampProvider
): LinkCommand {
  const base = outputCanvasSchema.parse(canvas);
  const replace = replaceReferenceMediaClipCommand(itemId, clip, now);
  return {
    ...replace,
    execute(project) {
      return replace.execute(project.outputCanvas.width === base.width && project.outputCanvas.height === base.height
        ? project : { ...project, outputCanvas: base });
    }
  };
}

export function replaceReferenceMediaClipCommand(
  itemId: string,
  clip: ReferenceMediaClip,
  now?: TimestampProvider
): LinkCommand {
  const parsed = referenceMediaClipSchema.parse(clip);
  return createItemContentCommand('修改参考素材片段', itemId, (item, project) => {
    requireMediaAsset(project, parsed.assetId);
    const index = item.referenceMediaClips.findIndex((candidate) => candidate.id === parsed.id);
    if (index < 0) throw new Error(`参考素材片段不存在：${parsed.id}`);
    item.referenceMediaClips[index] = structuredClone(parsed);
  }, now);
}

export function replaceCueCommand(itemId: string, cue: LinkCue, now?: TimestampProvider): LinkCommand {
  const parsed = linkCueSchema.parse(cue);
  return createItemContentCommand('修改 Cue', itemId, (item) => {
    const index = item.cues.findIndex((candidate) => candidate.id === parsed.id);
    if (index < 0) throw new Error(`Cue 不存在：${parsed.id}`);
    item.cues[index] = structuredClone(parsed);
  }, now);
}

type ItemContentKey = keyof RundownItemContent;
/** A song as a content command may change it: its tracks, clips and cues are a fresh copy; everything else is the
 * project's own object, shared and never to be changed. */
export type ItemContentDraft = Readonly<Omit<RundownItem, ItemContentKey>> & RundownItemContent;

/** `source` with its own copy of its content, to change. */
export function draftItemContent(source: RundownItem): ItemContentDraft {
  return { ...source, ...(source.editorTracks && { editorTracks: structuredClone(source.editorTracks) }), visualLayers: structuredClone(source.visualLayers),
    referenceMediaClips: structuredClone(source.referenceMediaClips), cues: structuredClone(source.cues) };
}

/** `source` with the draft's content, parsed; every other field stays `source`'s object. */
export function commitItemContent(source: RundownItem, draft: RundownItemContent): RundownItem {
  const content = rundownItemContentSchema.parse(draft);
  return { ...source, ...content };
}

/** An edit of one song's content (tracks, clips, cues). Only that content is copied and parsed, and only that song's
 * relations are checked (validateItemRelations: its ids against the whole project, its clips against the media
 * assets, its times against the frame rate). The song's other fields, its lighting among them, and every other song
 * keep their objects, so history, the recovery copy and the lighting caches see them unchanged. */
export function createItemContentCommand(label: string, itemId: string, mutate: (item: ItemContentDraft, project: LinkProject) => void,
  now: TimestampProvider = () => new Date().toISOString()): LinkCommand {
  return {
    id: crypto.randomUUID(), label,
    execute(project) {
      const index = project.rundown.findIndex(item => item.id === itemId);
      if (index < 0) throw new Error(`节目不存在：${itemId}`);
      const source = project.rundown[index]!;
      const draft = draftItemContent(source);
      mutate(draft, project);
      const item = commitItemContent(source, draft);
      // Opening an older project may split overlapping rows while keeping every child locked.
      // The lock guards user edits here, outside that lossless normalization.
      assertContentTrackLocks(source, item);
      const rundown = [...project.rundown]; rundown[index] = item;
      // A clip whose look goes to OBS needs schema 3 (requiredSchemaVersion); the version only ever goes up.
      const next = withSchemaVersion({ ...project, rundown, updatedAt: linkProjectSchema.shape.updatedAt.parse(now()) });
      validateItemRelations(next, item);
      return next;
    },
    undo: before => before
  };
}

export function addActionCommand(
  itemId: string,
  cueId: string,
  action: LinkAction,
  index?: number,
  now?: TimestampProvider
): LinkCommand {
  const parsed = linkActionSchema.parse(action);
  return createItemContentCommand('添加 Cue 动作', itemId, (item) => {
    const cue = requireCue(item, cueId);
    const target = index ?? cue.actions.length;
    assertInsertIndex(target, cue.actions.length, 'Cue 动作');
    cue.actions.splice(target, 0, structuredClone(parsed));
  }, now);
}

export function replaceActionCommand(
  itemId: string,
  cueId: string,
  action: LinkAction,
  now?: TimestampProvider
): LinkCommand {
  const parsed = linkActionSchema.parse(action);
  return createItemContentCommand('修改 Cue 动作', itemId, (item) => {
    const cue = requireCue(item, cueId);
    const index = cue.actions.findIndex((candidate) => candidate.id === parsed.id);
    if (index < 0) throw new Error(`Cue 动作不存在：${parsed.id}`);
    cue.actions[index] = structuredClone(parsed);
  }, now);
}

export function removeActionCommand(itemId: string, cueId: string, actionId: string, now?: TimestampProvider): LinkCommand {
  return createItemContentCommand('删除 Cue 动作', itemId, (item) => {
    const cue = requireCue(item, cueId);
    const index = cue.actions.findIndex((action) => action.id === actionId);
    if (index < 0) throw new Error(`Cue 动作不存在：${actionId}`);
    cue.actions.splice(index, 1);
  }, now);
}

export function moveActionCommand(
  itemId: string,
  cueId: string,
  actionId: string,
  targetIndex: number,
  now?: TimestampProvider
): LinkCommand {
  return createItemContentCommand('移动 Cue 动作', itemId, (item) => {
    const cue = requireCue(item, cueId);
    const sourceIndex = cue.actions.findIndex((action) => action.id === actionId);
    if (sourceIndex < 0) throw new Error(`Cue 动作不存在：${actionId}`);
    assertExistingIndex(targetIndex, cue.actions.length, 'Cue 动作');
    const removed = cue.actions.splice(sourceIndex, 1)[0];
    if (!removed) throw new Error(`Cue 动作不存在：${actionId}`);
    cue.actions.splice(targetIndex, 0, removed);
  }, now);
}

export function configureP1AutoFollowCommand(config: NonNullable<LinkProject['p1AutoFollow']>): LinkCommand {
  return createCommand('设置 P1 点歌自动联动', (project) => { project.p1AutoFollow = structuredClone(config); });
}

export function setPlaybackSourceCommand(source: 'p1' | 'internal'): LinkCommand {
  return createCommand('切换播放方式', (project) => { project.playbackSource = source; if (source === 'internal' && project.p1AutoFollow) project.p1AutoFollow.enabled = false; });
}

export function setInternalVideoAudioCommand(enabled: boolean): LinkCommand {
  return createCommand('设置视频原声', (project) => { project.internalVideoAudio = enabled; });
}

function createCommand(
  label: string,
  mutate: (project: LinkProject) => void,
  now: TimestampProvider = () => new Date().toISOString()
): LinkCommand {
  return {
    id: crypto.randomUUID(),
    label,
    execute(project) {
      const next = structuredClone(project);
      mutate(next);
      next.updatedAt = now();
      return parseLinkProject(next);
    },
    undo(before) {
      // History stores a previously validated immutable project snapshot.
      return before;
    }
  };
}

function requireItem(project: LinkProject, itemId: string): RundownItem {
  const item = project.rundown.find((candidate) => candidate.id === itemId);
  if (!item) throw new Error(`节目不存在：${itemId}`);
  return item;
}

function requireMediaAsset(project: LinkProject, assetId: string): LinkMediaAsset {
  const asset = project.mediaAssets.find((candidate) => candidate.id === assetId);
  if (!asset) throw new Error(`媒体素材不存在：${assetId}`);
  return asset;
}

function requireMediaFolder(project: LinkProject, folderId: string): LinkMediaFolder {
  const folder = project.mediaFolders.find((candidate) => candidate.id === folderId);
  if (!folder) throw new Error(`资源文件夹不存在：${folderId}`);
  return folder;
}

function assertFolderNameAvailable(
  project: LinkProject,
  name: string,
  parentId: string | null,
  ignoredFolderId?: string
): void {
  const duplicate = project.mediaFolders.find((folder) => (
    folder.id !== ignoredFolderId
    && folder.parentId === parentId
    && folder.name.localeCompare(name, 'zh-CN', { sensitivity: 'accent' }) === 0
  ));
  if (duplicate) throw new Error(`同一层级已存在文件夹“${name}”`);
}

function requireCue(item: RundownItemContent, cueId: string): LinkCue {
  const cue = item.cues.find((candidate) => candidate.id === cueId);
  if (!cue) throw new Error(`Cue 不存在：${cueId}`);
  return cue;
}

function assertInsertIndex(index: number, length: number, label: string): void {
  if (!Number.isInteger(index) || index < 0 || index > length) throw new Error(`${label}插入位置越界：${index}`);
}

function assertExistingIndex(index: number, length: number, label: string): void {
  if (!Number.isInteger(index) || index < 0 || index >= length) throw new Error(`${label}目标位置越界：${index}`);
}
