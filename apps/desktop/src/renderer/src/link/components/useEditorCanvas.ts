import { useIntegrationStore } from '../stores/integration-store';

/** Only the editor can reuse the last base size while offline. A new OBS connection
 * must supply its own dimensions before the operator can fit or edit a clip. */
export function useEditorCanvas() {
  const connected = useIntegrationStore(state => state.obs.status === 'connected');
  const obsCanvas = useIntegrationStore(state => state.obs.status === 'connected' ? state.obsCanvas : state.lastEditorCanvas);
  return { obsCanvas, readingCanvas: connected && !obsCanvas };
}
