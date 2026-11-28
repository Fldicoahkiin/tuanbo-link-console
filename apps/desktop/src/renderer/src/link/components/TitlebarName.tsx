import { useState } from 'react';
import { Pencil } from 'lucide-react';
import type { RundownItem } from '@tb/schema';
import { updateRundownItemCommand } from '@tb/core/link';
import { Button, TextInput } from '../ui';
import { ownKeys } from '../keys/key-owner';
import { useDocumentStore } from '../stores/document-store';

type EditProps = { disabled?: boolean; notify: (message: string, tone?: 'info' | 'error') => void };

export function TitlebarName({ subject, value, onSave, disabled, notify }: EditProps & {
  subject: '节目' | '工程'; value: string; onSave: (name: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const name = draft.trim();
    try {
      if (!name) throw new Error(subject + '名称不能为空。');
      if (!disabled && name !== value) onSave(name);
      setDraft(null);
    } catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
  };
  if (draft !== null && !disabled) return <TextInput autoFocus aria-label={'当前' + subject + '名称'} {...ownKeys('Escape')}
    value={draft} onFocus={event => event.currentTarget.select()} onChange={event => setDraft(event.currentTarget.value)}
    onBlur={commit} onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
      if (event.key === 'Escape') { event.preventDefault(); setDraft(null); }
    }} />;
  return <Button variant="ghost" disabled={disabled} className="titlebar-program-name" title={value}
    aria-label={'修改' + subject + '名称：' + value} onClick={() => setDraft(value)}><strong>{value}</strong><Pencil aria-hidden="true" /></Button>;
}

export function ProgramTitle({ item, ...edit }: EditProps & { item: RundownItem }) {
  const documentId = useDocumentStore(state => state.documentId);
  return <TitlebarName key={item.id + ':' + item.title} subject="节目" value={item.title} {...edit} onSave={title => {
    const store = useDocumentStore.getState();
    const current = store.project?.rundown.find(candidate => candidate.id === item.id);
    if (current) store.executeForDocument(documentId, updateRundownItemCommand(current.id, { title, enabled: current.enabled, notes: current.notes }));
  }} />;
}
