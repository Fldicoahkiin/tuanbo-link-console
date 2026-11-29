import { addRundownItemCommand, programPlaylists } from '@tb/core/link';
import type { LinkProject, RundownItem } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { useProgramSelectionStore } from '../stores/program-selection-store';

export function addBlankProgram(project: LinkProject): string {
  const selectedPlaylistId = useProgramSelectionStore.getState().playlistId;
  const item: RundownItem = {
    id: crypto.randomUUID(),
    ...(programPlaylists(project).some((list) => list.id === selectedPlaylistId) ? { playlistId: selectedPlaylistId } : {}),
    title: `节目 ${project.rundown.length + 1}`,
    enabled: true,
    notes: '',
    visualLayers: [{ id: crypto.randomUUID(), name: '图层 2', visible: true, locked: false }, { id: crypto.randomUUID(), name: '图层 1', visible: true, locked: false }],
    referenceMediaClips: [],
    cues: []
  };
  useDocumentStore.getState().execute(addRundownItemCommand(item));
  return item.id;
}
