import { allocateP1TimecodeRanges, configureP1AutoFollowCommand, applyP1ProjectExportCommand } from '@tb/core/link';
import { assertDocumentSession, useDocumentStore } from '../stores/document-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';

/** Both entry points preview the same export and require the same source digest. */
export async function exportP1Copy(p1ProjectPath: string, autoFollow: boolean, fromTimeline = false) {
  const document = useDocumentStore.getState();
  if (!document.project || !document.path) throw new Error('请先保存 .tblink 工程。');
  const targetDocumentId = document.documentId;
  const sourcePath = p1ProjectPath || await linkDesktopViewModel.pickP1Project();
  if (!sourcePath) return;
  const config = autoFollow || document.project.p1AutoFollow?.enabled ? allocateP1TimecodeRanges(document.project) : document.project.p1AutoFollow;
  const exportDocument = config ? configureP1AutoFollowCommand(config).execute(document.project) : document.project;
  const preview = await linkDesktopViewModel.previewP1ProjectExport({
    p1ProjectPath: sourcePath,
    linkProjectPath: document.path,
    project: exportDocument
  });
  const check = () => {
    assertDocumentSession(targetDocumentId);
    if (useDocumentStore.getState().project !== document.project) throw new Error('工程有变化，请重新预览 P1 同步工程');
  };
  check();
  if (fromTimeline && preview.targetPath === sourcePath) throw new Error('请选择原始 P1 工程，以便另存为联动台副本');
  const confirmed = window.confirm([
    '确认生成 P1 同步工程？',
    `播放列表：${preview.playlistCount}`,
    `更新音频：${preview.updatedCount}`,
    `新增音频：${preview.addedCount}`,
    `移除音频：${preview.removedCount}`,
    `没有参考音频、不会写入 P1：${preview.ignoredCount}`,
    `输出：${preview.targetPath}`,
    '',
    '联动台的 OBS、视频和灯光 Cue 保存在 .tblink 里，由 P1 的 MTC 驱动，不会写入 P1。'
  ].join('\n'));
  if (!confirmed) return;
  check();
  const exported = await linkDesktopViewModel.exportP1Project({
    p1ProjectPath: sourcePath,
    linkProjectPath: document.path,
    project: exportDocument,
    expectedSourceSha256: preview.sourceSha256
  });
  check();
  useDocumentStore.getState().executeForDocument(targetDocumentId, applyP1ProjectExportCommand(exported));
  if (config) useDocumentStore.getState().executeForDocument(targetDocumentId, configureP1AutoFollowCommand(config));
  return exported;
}
