import { useEffect, useRef, type RefObject } from 'react';
import { createObsProgramSnapshot, itemNeedsObs } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { reportCoordinatorError } from './runtime-action-log';

/** Only local audition uses this clock. The native player already owns its picture. */
export function useEditorPreviewPicture(enabled: boolean, itemId: string, audioRef: RefObject<HTMLAudioElement>,
  clock: { subscribeFrame: (listener: (ms: number) => void) => () => void }, report: (message: string) => void): void {
  const latest = useRef(report);
  latest.current = report;
  useEffect(() => {
    const audio = audioRef.current;
    if (!enabled || !audio) return;
    let session: string | null = null;
    let sending: string | null = null;
    let failure: string | null = null;
    const warn = (reason: unknown): void => {
      const message = `试听画面：${reason instanceof Error ? reason.message : String(reason)}`;
      latest.current(message);
      reportCoordinatorError(message, latest.current);
    };
    const stop = (): void => {
      const id = session;
      session = null;
      if (id) void desktop.editorPreviewPicture({ kind: 'stop', sessionId: id }).catch(warn);
    };
    const failed = (id: string, reason: unknown): void => { if (session === id) { stop(); warn(reason); } };
    const status = (id: string, fault: string | null): void => {
      if (session !== id || fault === failure) return;
      failure = fault;
      if (fault) warn(fault);
    };
    const start = (): void => {
      if (session || audio.paused || audio.seeking || audio.ended || audio.readyState < audio.HAVE_FUTURE_DATA) return;
      const { project, path, revision } = useDocumentStore.getState();
      if (!project || !itemNeedsObs(project, itemId)) return;
      if (!path) { warn('请先保存工程，再播放节目画面'); return; }
      const snapshot = createObsProgramSnapshot(project, itemId, revision);
      const visualAssets = new Set(snapshot.assets.filter(asset => asset.kind !== 'audio').map(asset => asset.id));
      snapshot.item.referenceMediaClips = snapshot.item.referenceMediaClips.filter(clip => visualAssets.has(clip.assetId))
        .map(clip => ({ ...clip, embeddedAudioEnabled: false }));
      const id = crypto.randomUUID();
      session = id; failure = null;
      void desktop.editorPreviewPicture({ kind: 'start', version: 1, sessionId: id, projectPath: path, snapshot,
        preciseSeeking: useDisplayPreferences.getState().preciseSeeking, positionMs: audio.currentTime * 1000 })
        .then(fault => status(id, fault), error => failed(id, error));
    };
    const unsubscribe = clock.subscribeFrame(() => {
      const id = session;
      if (!id || sending === id || audio.paused || audio.ended || audio.seeking) return;
      sending = id;
      void desktop.editorPreviewPicture({ kind: 'position', sessionId: id, positionMs: audio.currentTime * 1000 })
        .then(fault => status(id, fault), error => failed(id, error)).finally(() => { if (sending === id) sending = null; });
    });
    const ends = ['pause', 'ended', 'seeking', 'waiting', 'error'] as const;
    for (const event of ends) audio.addEventListener(event, stop);
    audio.addEventListener('playing', start);
    audio.addEventListener('seeked', start);
    start();
    return () => {
      unsubscribe();
      for (const event of ends) audio.removeEventListener(event, stop);
      audio.removeEventListener('playing', start);
      audio.removeEventListener('seeked', start);
      stop();
    };
  }, [enabled, audioRef, clock, itemId]);
}
