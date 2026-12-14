import { useDocumentStore } from './stores/document-store';
import { useIntegrationStore } from './stores/integration-store';
import { linkDesktopViewModel as desktop } from './view-models/link-desktop-view-model';

export function subscribeObsSceneSync(notify: (message: string, tone?: 'info' | 'error') => void): () => void {
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let version = 0;
  const refresh = (): void => {
    const requestVersion = ++version;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (cancelled || useIntegrationStore.getState().obs.status !== 'connected') return;
      void desktop.readObsInventory().then((inventory) => {
        if (!cancelled && requestVersion === version) useIntegrationStore.getState().setInventory(inventory);
      }).catch((error: unknown) => {
        if (cancelled || requestVersion !== version) return;
        useIntegrationStore.getState().setInventory(null);
        const message = `OBS 场景同步失败：${error instanceof Error ? error.message : String(error)}。请检查 OBS 连接后点“刷新”。`;
        notify(message, 'error');
        void desktop.recordLog({ level: 'error', category: 'device', device: 'obs', result: 'failed', message })
          .catch((logError: unknown) => { if (!cancelled) notify(`场景同步日志写入失败：${String(logError)}`, 'error'); });
      });
    }, 100);
  };
  // The editor unmounts when switching pages. Keep its last confirmed size
  // across page changes, but never lend a lost connection's size to another file.
  const unsubscribeDocument = useDocumentStore.subscribe(state => state.documentId, () => {
    const { obsCanvas, lastEditorCanvas } = useIntegrationStore.getState();
    if (lastEditorCanvas && !obsCanvas) useIntegrationStore.setState({ lastEditorCanvas: null });
  });
  const unsubscribeInventory = desktop.onObsInventoryChanged(refresh);
  // A hot reload attaches to an already connected OBS. Its initial snapshot comes through the
  // store without a new socket event. Observe both sources once, including a later reconnect.
  const unsubscribeStatus = useIntegrationStore.subscribe((next, previous) => {
    if (next.obs.status === previous.obs.status && next.obs.connection === previous.obs.connection) return;
    if (next.obs.status === 'connected') refresh();
    else ++version;
  });
  if (useIntegrationStore.getState().obs.status === 'connected') refresh();
  return () => { cancelled = true; if (timer) clearTimeout(timer); unsubscribeDocument(); unsubscribeInventory(); unsubscribeStatus(); };
}
