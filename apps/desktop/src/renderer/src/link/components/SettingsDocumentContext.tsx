import { FolderOpen } from 'lucide-react';
import { renameProjectCommand } from '@tb/core/link';
import { MenuButton, MenuItem } from '../ui';
import { useDocumentStore } from '../stores/document-store';
import { useSelectedProgram } from '../useSelectedProgram';
import { ProgramTitle, TitlebarName } from './TitlebarName';

export function SettingsDocumentContext({ notify, editingLocked, openDisabled, onOpen }: {
  notify: (message: string, tone?: 'info' | 'error') => void;
  editingLocked: boolean; openDisabled: boolean; onOpen: () => void;
}) {
  const project = useDocumentStore(state => state.project);
  const documentId = useDocumentStore(state => state.documentId);
  const [selected, select] = useSelectedProgram(notify);
  const song = project?.rundown.find(item => item.id === selected);
  return <div className="titlebar-settings-context" role="group" aria-label="节目与工程">
    <MenuButton label="节目" title="选择当前节目" menuLabel="选择节目" size="sm" disabled={!song || editingLocked}>
      {close => project?.rundown.map(item => <MenuItem key={item.id} checked={selected === item.id}
        onSelect={() => { close(); select(item.id); }}>{item.title}</MenuItem>)}
    </MenuButton>
    {song ? <ProgramTitle key={documentId} item={song} disabled={editingLocked} notify={notify} /> : <span>未选择节目</span>}
    <MenuButton label="工程" title="选择当前工程" menuLabel="选择工程" size="sm" disabled={openDisabled}>
      {close => <MenuItem icon={FolderOpen} onSelect={() => { close(); onOpen(); }}>打开工程</MenuItem>}
    </MenuButton>
    {project ? <TitlebarName key={documentId + ':' + project.name} value={project.name} subject="工程" disabled={editingLocked}
      notify={notify} onSave={name => useDocumentStore.getState().executeForDocument(documentId, renameProjectCommand(name))} /> : <span>未打开工程</span>}
  </div>;
}
