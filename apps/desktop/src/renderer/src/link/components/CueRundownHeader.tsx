import { LightingDocumentActions } from './LightingDocumentActions';
import { ProgramTitle } from './TitlebarName';
import type { RundownItem } from '@tb/schema';
import { DocumentActions, type DocumentActionProps } from './DocumentActions';

export function CueRundownHeader({ item, documentActions, lightingWorkspace, notify }: {
  lightingWorkspace: boolean;
  item: RundownItem | null;
  documentActions: DocumentActionProps;
  notify: (message: string, tone?: 'info' | 'error') => void;
}): JSX.Element {
  return <div className="titlebar-document" data-page="editor">
    {item ? <div className="titlebar-program"><span>正在编辑</span><ProgramTitle item={item} notify={notify} /></div> : <span className="titlebar-program-empty">未选择节目</span>}
    <DocumentActions {...documentActions}>{lightingWorkspace ? <LightingDocumentActions disabled={documentActions.disabled} notify={notify} /> : null}</DocumentActions>
  </div>;
}
