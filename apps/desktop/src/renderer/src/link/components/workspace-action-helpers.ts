import type { LinkAction, ReferenceAudio } from '@tb/schema';
import { isVjTimelineAction, vjTimelineMedia, vjGroupMedia, addMediaAssetsCommand, type VjTimelineAction, type LinkCommand } from '@tb/core/link';
import { currentShowWait } from '../stores/show-state-store';
import { videoSound, type PreparedMedia } from './video-audio-import';
import { assertDocumentSession, useDocumentStore } from '../stores/document-store';
import { useIntegrationStore } from '../stores/integration-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { linkDesktopViewModel, linkFileViewModel } from '../view-models/link-desktop-view-model';
import type { WorkspaceActionsInput } from './workspace-actions';
import { detectMediaKind, formatMilliseconds } from './media-utils';
import type { ObsResource } from './ResourceLibrary';

export type WorkspaceMediaImportMode = 'library' | 'vj-library' | 'vj-timeline' | 'vj-at-playhead';

export type WorkspaceMediaSource = File | { name: string; nativePath: string };

type ImportRequest = {
  projectPath: string;
  mode?: WorkspaceMediaImportMode;
  files: WorkspaceMediaSource[];
  folderId: string | null;
  documentId: number;
  execute: (command: LinkCommand) => void;
  onImported: (assetId: string, assetName: string) => void | Promise<void>;
  notify: (message: string, tone?: 'info' | 'error') => void;
  pictureOnly?: boolean;
  place?: (entries: PreparedMedia[], library?: LinkCommand) => Promise<void>;
  isCurrent?: () => boolean;
};

const pending = new Set<number>();

function checkImport(input: ImportRequest) {
  const state = assertDocumentSession(input.documentId);
  if (state.path !== input.projectPath || !state.project || input.isCurrent?.() === false) throw new Error('工程位置或节目变了，已取消导入');
  const wait = currentShowWait('media.import');
  if (wait) throw new Error(wait);
  return state;
}

async function prepareFiles(input: ImportRequest) {
  const initial = checkImport(input);
  const known = new Map(initial.project!.mediaAssets.map(asset => [asset.sha256, asset]));
  const added = [];
  const sounds = new Map<string, ReferenceAudio | null>();
  const entries: PreparedMedia[] = [];
  const errors: string[] = [];
  for (const [index, file] of input.files.entries()) {
    checkImport(input);
    if (input.mode !== 'vj-timeline' || input.files.length > 1) input.notify(`正在导入 ${index + 1}/${input.files.length}　${file.name}`);
    try {
      const kind = detectMediaKind(file);
      if ((input.mode?.startsWith('vj-') || 'nativePath' in file) && kind === 'audio') throw new Error('请选择视频或图片作为 VJ 素材');
      const imported = await linkDesktopViewModel.importMediaAsset({
        projectPath: input.projectPath, sourcePath: 'nativePath' in file ? file.nativePath : linkFileViewModel.getPathForFile(file), name: file.name, kind
      });
      checkImport(input);
      const existing = known.get(imported.sha256);
      const asset = existing ?? { ...imported, folderId: input.folderId };
      const entry: PreparedMedia = { asset };
      if (asset.kind === 'video' && !input.pictureOnly && !input.mode?.startsWith('vj-') && (!existing || input.place)) {
        const cached = sounds.get(asset.id);
        entry.sound = cached === undefined ? await videoSound(input.projectPath, asset) : cached;
        sounds.set(asset.id, entry.sound);
      }
      if (!existing) {
        known.set(asset.sha256, asset);
        added.push(asset);
      }
      entries.push(entry);
    } catch (error) {
      const message = file.name + (input.mode?.startsWith('vj-') ? '：' : '　') + toMessage(error);
      // Skipping a file in a sequence would move every later cut.
      if (input.place || input.mode === 'vj-timeline') throw new Error(message + '。这批素材没有放到时间线');
      errors.push(message);
    }
  }
  const state = checkImport(input);
  if (state.revision !== initial.revision) throw new Error('导入期间工程被修改了，请重新选择素材');
  return { entries, added, errors };
}

/** Sequential probing, then a single document commit and a single OBS inventory read. */
export async function importWorkspaceMedia(input: ImportRequest): Promise<void> {
  if (!input.files.length) return;
  if (pending.has(input.documentId)) { input.notify('上一次导入还没完成，请稍后再添加素材'); return; }
  pending.add(input.documentId);
  try {
    const { entries, added, errors } = await prepareFiles(input);
    const command = added.length ? addMediaAssetsCommand(added) : undefined;
    if (input.place) await input.place(entries, command);
    else {
      if (command) input.execute(command);
      const selected = input.mode === 'vj-library' || input.mode === 'vj-timeline' ? entries : entries.slice(-1);
      for (const { asset } of selected) await input.onImported(asset.id, asset.name);
      if (input.mode === 'vj-timeline') return;
      if (input.mode === 'vj-library') {
        if (errors.length) input.notify(errors.join('。'), 'error');
        else if (entries.length === 1 && !added.length) input.notify('素材库已有「' + entries[0]!.asset.name + '」，已选中。');
        else input.notify('已导入 ' + added.length + ' 个 VJ 素材');
        return;
      }
    }
    const state = assertDocumentSession(input.documentId);
    const summary = input.place ? `已按顺序添加 ${entries.length} 个片段` :
      `已导入 ${added.length} 个素材` + (entries.length > added.length ? `，复用 ${entries.length - added.length} 个已有素材` : '');
    let status = '';
    // 普通素材只写入工程。播放和编辑器预览会按当前时间线准备 OBS 来源，
    // 这样把大量文件放进素材库不会提前为每个文件创建解码器和显存纹理。
    // VJ 在播放头即时触发时仍需先准备这一份素材，保证原有即时预览行为。
    const needsImmediateObsPreparation = input.mode === 'vj-at-playhead';
    if (added.length && needsImmediateObsPreparation && state.project && !currentShowWait('media.import')
      && useIntegrationStore.getState().obs.status === 'connected' && useRuntimeStore.getState().state === 'idle') {
      try {
        await linkDesktopViewModel.prepareObsMediaScenes(input.projectPath, { ...state.project, rundown: [], mediaAssets: added }, useDisplayPreferences.getState().preciseSeeking);
        assertDocumentSession(input.documentId);
        const inventory = await linkDesktopViewModel.readObsInventory();
        assertDocumentSession(input.documentId);
        useIntegrationStore.getState().setInventory(inventory);
      } catch (error) { if (input.mode === 'vj-at-playhead') { input.notify(input.files[0]!.name + '：' + toMessage(error), 'error'); return; }
        errors.push('素材已保存，OBS 准备失败，请停止播放后同步素材。' + toMessage(error)); }
    } else if (added.length) status = '。播放或编辑预览时按需准备，或停止播放后点“同步素材到 OBS”';
    if (errors.length) input.notify(summary + '。' + errors.join('。'), 'error');
    else input.notify(summary + status);
  } catch (error) { input.notify(toMessage(error), 'error'); }
  finally { pending.delete(input.documentId); }
}

/** A multi-file drop starts on the chosen frame and keeps the remaining clips on the first clip's track. */
export function placeVjFiles(input: Pick<WorkspaceActionsInput, 'item' | 'documentId' | 'notify' | 'isCurrent'>,
  schedule: (action: VjTimelineAction, at: number, target?: string | null, durationMs?: number) => boolean,
  start: number, target?: string | null, native = false) {
  const songId = input.item?.id;
  const song = () => assertDocumentSession(input.documentId).project?.rundown.find(item => item.id === songId);
  return async (assetId: string, name: string): Promise<void> => {
    const { project, path, sessionId } = assertDocumentSession(input.documentId);
    const asset = project?.mediaAssets.find(entry => entry.id === assetId);
    if (!song() || !asset || input.isCurrent?.() === false) throw new Error('节目或素材已变更，请重新拖入。');
    if (asset.kind === 'audio') throw new Error('请选择视频或图片作为大屏素材。');
    const id = crypto.randomUUID();
    let action: VjTimelineAction;
    if (native) {
      if (!path) throw new Error('请先保存工程，再添加大屏素材。');
      const slot = await linkDesktopViewModel.placePhosphorMedia({ sessionId, projectPath: path, relativePath: asset.relativePath, label: name });
      const current = assertDocumentSession(input.documentId);
      if (!song() || input.isCurrent?.() === false || current.path !== path || !current.project?.mediaAssets.some(entry => entry.id === assetId && entry.relativePath === asset.relativePath)) throw new Error('节目或工程已切换，未添加大屏片段。');
      action = { kind: 'vj.phosphorColumn', id, label: name, ...slot };
    } else {
      action = { kind: 'vj.launch', id, assetId, label: name, deck: 'A', loop: true, take: true };
    }
    if (!schedule(action, start, target, asset.durationMs)) return;
    const placed = song()?.cues.find(cue => cue.actions.some(entry => entry.id === id));
    target = placed?.layerId;
    input.notify(`已在 ${formatMilliseconds(start)} 添加${native ? '大屏画面' : 'OBS 混合画面'}「${name}」。`);
    start += placed?.durationMs ?? asset.durationMs ?? 5000;
  };
}

/** A library scene becomes a camera: one scene switch. */
export function actionsFromObsResource(resource: ObsResource): LinkAction[] {
  return [{ id: crypto.randomUUID(), label: `切换场景 · ${resource.name}`, kind: 'obs.setProgramScene', sceneName: resource.name }];
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createIntegrationActions(input: WorkspaceActionsInput) {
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

export function runMutation(input: WorkspaceActionsInput, operation: () => void): boolean {
  try {
    operation();
    return true;
  } catch (error) {
    useDocumentStore.getState().clearError();
    input.notify(toMessage(error), 'error');
    return false;
  }
}
