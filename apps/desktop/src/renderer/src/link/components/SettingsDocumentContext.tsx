import { FolderOpen } from 'lucide-react';
import { renameProjectCommand } from '@tb/core/link';
import { MenuButton, MenuItem } from '../ui';
import { useDocumentStore } from '../stores/document-store';
import { TitlebarName } from './TitlebarName';

export function SettingsDocumentContext({ notify, editingLocked, openDisabled, onOpen }: {
  notify: (message: string, tone?: 'info' | 'error') => void;
  editingLocked: boolean; openDisabled: boolean; onOpen: () => void;
}) {
  const project = useDocumentStore(state => state.project);
  const documentId = useDocumentStore(state => state.documentId);
  return <div className="titlebar-settings-context" role="group" aria-label="工程">
    <MenuButton label="工程" title="选择当前工程" menuLabel="选择工程" size="sm" disabled={openDisabled}>
      {close => <MenuItem icon={FolderOpen} onSelect={() => { close(); onOpen(); }}>打开工程</MenuItem>}
    </MenuButton>
    {project ? <TitlebarName key={documentId + ':' + project.name} value={project.name} subject="工程" disabled={editingLocked}
      notify={notify} onSave={name => useDocumentStore.getState().executeForDocument(documentId, renameProjectCommand(name))} /> : <span>未打开工程</span>}
  </div>;
}
