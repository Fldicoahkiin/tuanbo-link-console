import { useEffect, useRef } from 'react';
import { DEFAULT_VJ_SOURCE_LOOK, type ObsProjectorDisplays, type VjGeometry, type VjRegion } from '@tb/schema';
import { toUserErrorReason } from '@tb/core/link';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { useDocumentStore } from '../stores/document-store';
import { VjGeometrySender, type VjGeometryHandlers } from './vj-geometry-drag';

type Monitor = ObsProjectorDisplays['monitors'][number];
type Options = {
  monitor: Monitor | undefined; connection: number | undefined;
  applied: VjRegion[] | undefined; regions: VjRegion[]; originalDraft: VjRegion[] | undefined;
  isApplying: () => boolean; setBusy: (busy: boolean) => void; setActive: (active: boolean) => void;
  stage: (regions: VjRegion[]) => void; restore: (regions: VjRegion[] | undefined) => void;
  save: (monitor: Monitor, regions: VjRegion[]) => void; showError: (message: string) => void; clearFeedback: () => void;
};

export function useVjGeometryDrag(options: Options): VjGeometryHandlers & { pending: () => boolean } {
  const { monitor, connection, applied, regions, originalDraft, setActive } = options;
  const sender = useRef<VjGeometrySender | null>(null);
  const failed = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    const cancel = (): void => { sender.current?.cancel(); };
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('blur', cancel);
      mounted.current = false;
      cancel();
      setActive(false);
    };
  }, [setActive]);

  const dragFor = (id: string, geometry: VjGeometry): VjGeometrySender | null => {
    if (sender.current) return sender.current.destination.regionId === id && sender.current.kind === geometry.kind ? sender.current : null;
    if (!monitor || connection === undefined || options.isApplying() || failed.current || !applied?.some(entry => entry.id === id)) return null;
    const documentId = useDocumentStore.getState().documentId;
    const session = new VjGeometrySender({ connection, monitor, regionId: id }, geometry.kind, input => desktop.dragVjGeometry(input), (confirmed, failure) => {
      sender.current = null;
      if (!mounted.current) return;
      if (session.finishing) options.setBusy(false);
      setActive(false);
      if (failure) {
        failed.current = !session.finishing;
        options.showError(toUserErrorReason(failure));
      }
      if (session.finishing && (!confirmed || !originalDraft)) options.restore(originalDraft);
      if (confirmed && useDocumentStore.getState().documentId === documentId) options.save(monitor, confirmed);
    });
    sender.current = session;
    setActive(true);
    options.clearFeedback();
    return session;
  };
  return {
    pending: () => sender.current !== null,
    preview: (id, geometry) => { dragFor(id, geometry)?.preview(geometry); },
    finish: (id, geometry) => {
      if (failed.current) { failed.current = false; return true; }
      const session = dragFor(id, geometry);
      if (!session) return false;
      options.setBusy(true);
      options.stage(regions.map(entry => entry.id !== id ? entry : geometry.kind === 'look'
        ? { ...entry, look: { ...(entry.look ?? DEFAULT_VJ_SOURCE_LOOK), ...geometry.value } }
        : geometry.kind === 'slice' ? { ...entry, slice: { ...entry.slice, ...geometry.value } } : { ...entry, destination: geometry.value }));
      session.finish(geometry);
      return true;
    },
    cancel: () => { failed.current = false; sender.current?.cancel(); }
  };
}
