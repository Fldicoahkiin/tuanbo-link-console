import { useState } from 'react';
import { useDocumentStore } from '../stores/document-store';
import { useIntegrationStore } from '../stores/integration-store';

/** Only the editor can reuse the last base size while offline. A new OBS connection
 * must supply its own dimensions before the operator can fit or edit a clip. */
export function useEditorCanvas() {
  const documentId = useDocumentStore(state => state.documentId);
  const address = useIntegrationStore(state => state.profile?.obs.webSocketUrl);
  const path = useIntegrationStore(state => state.profile?.obs.executablePath);
  const connected = useIntegrationStore(state => state.obs.status === 'connected');
  const live = useIntegrationStore(state => state.obsCanvas);
  const [previous, remember] = useState({ documentId, address, path, canvas: live });
  const same = previous.documentId === documentId && previous.address === address && previous.path === path;
  if (!same || (live && previous.canvas !== live)) remember({ documentId, address, path, canvas: live });
  return { obsCanvas: live ?? (same && !connected ? previous.canvas : null), readingCanvas: connected && !live };
}
