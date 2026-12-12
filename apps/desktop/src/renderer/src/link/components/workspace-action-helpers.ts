import type { LinkAction, ReferenceAudio } from '@tb/schema';
import { addMediaAssetsCommand, type LinkCommand } from '@tb/core/link';
import { currentShowWait } from '../stores/show-state-store';
import { videoSound, type PreparedMedia } from './video-audio-import';
import { assertDocumentSession } from '../stores/document-store';
import { useIntegrationStore } from '../stores/integration-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { linkDesktopViewModel, linkFileViewModel } from '../view-models/link-desktop-view-model';
import { detectMediaKind } from './media-utils';
import type { ObsResource } from './ResourceLibrary';

type ImportRequest = {
  projectPath: string;
  files: File[];
  folderId: string | null;
  documentId: number;
  execute: (command: LinkCommand) => void;
  onImported: (assetId: string, assetName: string) => void;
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
    input.notify(`正在导入 ${index + 1}/${input.files.length}　${file.name}`);
    try {
      const imported = await linkDesktopViewModel.importMediaAsset({
        projectPath: input.projectPath, sourcePath: linkFileViewModel.getPathForFile(file), name: file.name, kind: detectMediaKind(file)
      });
      checkImport(input);
      const existing = known.get(imported.sha256);
      const asset = existing ?? { ...imported, folderId: input.folderId };
      const entry: PreparedMedia = { asset };
      if (asset.kind === 'video' && !input.pictureOnly && (!existing || input.place)) {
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
      const message = file.name + '　' + toMessage(error);
      // Skipping a file in a sequence would move every later cut.
      if (input.place) throw new Error(message + '。这批素材没有放到时间线');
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
      const last = entries.at(-1)?.asset;
      if (last) input.onImported(last.id, last.name);
    }
    const state = assertDocumentSession(input.documentId);
    const summary = input.place ? `已按顺序添加 ${entries.length} 个片段` :
      `已导入 ${added.length} 个素材` + (entries.length > added.length ? `，复用 ${entries.length - added.length} 个已有素材` : '');
    let status = '';
    if (added.length && state.project && !currentShowWait('media.import') && useIntegrationStore.getState().obs.status === 'connected' && useRuntimeStore.getState().state === 'idle') {
      try {
        await linkDesktopViewModel.prepareObsMediaScenes(input.projectPath, { ...state.project, rundown: [], mediaAssets: added }, useDisplayPreferences.getState().preciseSeeking);
        assertDocumentSession(input.documentId);
        const inventory = await linkDesktopViewModel.readObsInventory();
        assertDocumentSession(input.documentId);
        useIntegrationStore.getState().setInventory(inventory);
      } catch (error) { errors.push('素材已保存，OBS 准备失败，请停止播放后同步素材。' + toMessage(error)); }
    } else if (added.length) status = '。请停止播放并连接 OBS 后同步素材';
    if (errors.length) input.notify(summary + '。' + errors.join('。'), 'error');
    else input.notify(summary + status);
  } catch (error) { input.notify(toMessage(error), 'error'); }
  finally { pending.delete(input.documentId); }
}

/** A library scene becomes a camera: one scene switch. */
export function actionsFromObsResource(resource: ObsResource): LinkAction[] {
  return [{ id: crypto.randomUUID(), label: `切换场景 · ${resource.name}`, kind: 'obs.setProgramScene', sceneName: resource.name }];
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
