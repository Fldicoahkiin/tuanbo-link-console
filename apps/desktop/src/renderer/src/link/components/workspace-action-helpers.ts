import type { LinkAction } from '@tb/schema';
import type { LinkCommand, VjTimelineAction } from '@tb/core/link';
import { assertDocumentSession } from '../stores/document-store';
import { useIntegrationStore } from '../stores/integration-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { linkDesktopViewModel, linkFileViewModel } from '../view-models/link-desktop-view-model';
import type { WorkspaceActionsInput } from './workspace-actions';
import { detectMediaKind, formatMilliseconds } from './media-utils';
import type { ObsResource } from './ResourceLibrary';

export type WorkspaceMediaImportMode = 'library' | 'vj-library' | 'vj-at-playhead';

export async function importWorkspaceMedia(input: {
  projectPath: string;
  mode: WorkspaceMediaImportMode;
  files: File[];
  folderId: string | null;
  documentId: number;
  execute: (command: LinkCommand) => void;
  addAsset: (asset: Awaited<ReturnType<typeof linkDesktopViewModel.importMediaAsset>> & { folderId: string | null }) => LinkCommand;
  onImported: (assetId: string, assetName: string, existing?: boolean) => void;
  notify: (message: string, tone?: 'info' | 'error') => void;
}): Promise<void> {
  const pictureOnly = input.mode !== 'library';
  for (const file of input.files) {
    try {
      assertDocumentSession(input.documentId);
      input.notify(`正在导入并读取素材信息：${file.name}`);
      const metadata = { kind: detectMediaKind(file) };
      if (pictureOnly && metadata.kind === 'audio') throw new Error('请选择视频或图片作为 VJ 素材');
      const asset = await linkDesktopViewModel.importMediaAsset({
        projectPath: input.projectPath,
        sourcePath: linkFileViewModel.getPathForFile(file),
        name: file.name,
        kind: metadata.kind,
      });
      assertDocumentSession(input.documentId);
      if (asset.kind === 'video' && !pictureOnly) {
        if (!asset.durationMs) throw new Error('读不到视频时长，无法提取原声');
        const directory = input.projectPath.slice(0, Math.max(input.projectPath.lastIndexOf('/'), input.projectPath.lastIndexOf('\\')) + 1);
        try {
          await linkDesktopViewModel.importReferenceAudio({ projectPath: input.projectPath, sourcePath: directory + asset.relativePath, durationMs: asset.durationMs });
        } catch (error) {
          if (!(error instanceof Error) || !error.message.includes('素材不包含音频轨道')) throw error;
        }
      }
      const document = assertDocumentSession(input.documentId);
      const existing = input.mode === 'vj-library' && document.project?.mediaAssets.find(entry => entry.sha256 === asset.sha256);
      if (existing) {
        input.onImported(existing.id, existing.name, true);
        continue;
      }
      // A newly imported video becomes draggable only after its sound is ready.
      // Preparation does not hold a document command or expose a half-ready clip.
      input.execute(input.addAsset({ ...asset, folderId: input.folderId }));
      if (pictureOnly) input.onImported(asset.id, asset.name);
      if (input.mode === 'vj-library') continue;
      if (document.project && useIntegrationStore.getState().obs.status === 'connected' && useRuntimeStore.getState().state === 'idle') {
        await linkDesktopViewModel.prepareObsMediaScenes(input.projectPath, { ...document.project, rundown: [], mediaAssets: [asset] }, useDisplayPreferences.getState().preciseSeeking);
        assertDocumentSession(input.documentId);
        const inventory = await linkDesktopViewModel.readObsInventory();
        assertDocumentSession(input.documentId);
        useIntegrationStore.getState().setInventory(inventory);
      } else input.notify(`${asset.name} 已导入。停止播放并连接 OBS 后，点“同步素材到 OBS”完成准备。`);
      if (!pictureOnly) input.onImported(asset.id, asset.name);
    } catch (error) {
      input.notify(`${file.name}：${toMessage(error)}`, 'error');
    }
  }
}

/** A multi-file drop starts on the chosen frame and keeps the remaining clips on the first clip's track. */
export function placeVjFiles(input: Pick<WorkspaceActionsInput, 'item' | 'documentId' | 'notify'>,
  schedule: (action: VjTimelineAction, at: number, target?: string | null) => boolean, start: number, target?: string | null) {
  const songId = input.item?.id;
  const song = () => assertDocumentSession(input.documentId).project?.rundown.find(item => item.id === songId);
  return (assetId: string, name: string): void => {
    const asset = assertDocumentSession(input.documentId).project?.mediaAssets.find(entry => entry.id === assetId);
    if (!song() || !asset) throw new Error('节目或素材已移除，请重新拖入。');
    const action: VjTimelineAction = { kind: 'vj.launch', id: crypto.randomUUID(), assetId, label: name, deck: 'A', loop: true, take: true };
    if (!schedule(action, start, target)) return;
    target = song()?.cues.find(cue => cue.actions.some(entry => entry.id === action.id))?.layerId;
    input.notify(`已在 ${formatMilliseconds(start)} 添加 VJ 画面「${name}」。`);
    start += asset.durationMs ?? 5000;
  };
}

/** A library scene becomes a camera: one scene switch. */
export function actionsFromObsResource(resource: ObsResource): LinkAction[] {
  return [{ id: crypto.randomUUID(), label: `切换场景 · ${resource.name}`, kind: 'obs.setProgramScene', sceneName: resource.name }];
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
