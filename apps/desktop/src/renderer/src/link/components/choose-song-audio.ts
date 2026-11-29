import { setReferenceAudioCommand } from '@tb/core/link';
import { requireProjectLocation } from '../project-document';
import { assertDocumentSession, useDocumentStore } from '../stores/document-store';
import { currentShowWait } from '../stores/show-state-store';
import { linkDesktopViewModel, linkFileViewModel } from '../view-models/link-desktop-view-model';
import { readMediaMetadata } from './media-utils';

export function chooseSongAudio(itemId: string, notify: (message: string, tone?: 'info' | 'error') => void): void {
  const { documentId, project } = useDocumentStore.getState();
  const item = project?.rundown.find(entry => entry.id === itemId);
  if (!item) return;
  const wait = () => currentShowWait('media.import') ?? currentShowWait('song.audio.edit', itemId);
  const blocked = wait();
  if (blocked) { notify(blocked); return; }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'audio/*,video/mp4,.wav,.mp3,.flac,.m4a,.aac,.ogg,.mp4';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file) return;
    try {
      assertDocumentSession(documentId);
      const projectPath = await requireProjectLocation('添加音频');
      if (!projectPath) return;
      assertDocumentSession(documentId);
      const { durationMs } = await readMediaMetadata(file);
      if (!durationMs) throw new Error('无法读取音频时长');
      const reference = await linkDesktopViewModel.importReferenceAudio({ projectPath, sourcePath: linkFileViewModel.getPathForFile(file), durationMs });
      const state = assertDocumentSession(documentId);
      const current = state.project?.rundown.find(entry => entry.id === itemId);
      if (state.path !== projectPath || !current || current.referenceAudio?.sha256 !== item.referenceAudio?.sha256) throw new Error('工程位置、节目或音频已变更，请重新选择文件');
      const reason = wait();
      if (reason) { notify(reason); return; }
      state.executeForDocument(documentId, setReferenceAudioCommand(itemId, reference));
      notify('已添加节目音频');
    } catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
  };
  input.click();
}
