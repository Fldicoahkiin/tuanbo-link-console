import { useCallback, useEffect, useRef, type RefObject } from 'react';
import { itemNeedsObs } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { reportCoordinatorError } from './runtime-action-log';
import { EditorPreviewRevision } from './editor-preview-revision';

/** Only local audition uses this clock. The native player already owns its picture. */
export function useEditorPreviewPicture(enabled: boolean, itemId: string, audioRef: RefObject<HTMLAudioElement>,
  report: (message: string) => void): (positionMs: number) => void {
  const latest = useRef(report);
  latest.current = report;
  const sample = useRef<((positionMs: number) => void) | null>(null);
  useEffect(() => {
    const audio = audioRef.current;
    if (!enabled || !audio) return;
    let session: { id: string; documentId: number; path: string; picture: EditorPreviewRevision } | null = null;
    let sending: string | null = null;
    let failure: string | null = null;
    let seeking = false;
    let seekPending = false;
    const warn = (reason: unknown): void => {
      const message = `试听画面：${reason instanceof Error ? reason.message : String(reason)}`;
      latest.current(message);
      reportCoordinatorError(message, latest.current);
    };
    const stop = (): void => {
      const id = session?.id;
      session = null;
      seeking = false; seekPending = false;
      if (id) void desktop.editorPreviewPicture({ kind: 'stop', sessionId: id }).catch(warn);
    };
    const failed = (id: string, reason: unknown): void => { if (session?.id === id) { stop(); warn(reason); } };
    const status = (id: string, fault: string | null): void => {
      if (session?.id !== id || fault === failure) return;
      failure = fault;
      if (fault) warn(fault);
    };
    const start = (): void => {
      if (session || audio.paused || audio.seeking || audio.ended || audio.readyState < audio.HAVE_FUTURE_DATA) return;
      const { project, path, revision, documentId } = useDocumentStore.getState();
      if (!project || !itemNeedsObs(project, itemId)) return;
      if (!path) { warn('请先保存工程，再播放节目画面'); return; }
      const picture = new EditorPreviewRevision({ project, revision }, itemId);
      const id = crypto.randomUUID();
      session = { id, documentId, path, picture }; failure = null;
      void desktop.editorPreviewPicture({ kind: 'start', version: 1, sessionId: id, projectPath: path, snapshot: picture.initial,
        preciseSeeking: useDisplayPreferences.getState().preciseSeeking, positionMs: audio.currentTime * 1000 })
        .then(fault => status(id, fault), error => failed(id, error));
    };
    const position = (positionMs = audio.currentTime * 1000): void => {
      if (!session || sending === session.id || audio.paused || audio.ended || audio.seeking || seeking || audio.readyState < audio.HAVE_FUTURE_DATA) return;
      const { project, path, revision, documentId } = useDocumentStore.getState();
      if (!project || path !== session.path || documentId !== session.documentId) { stop(); return; }
      const { id, picture } = session;
      const snapshot = picture.changed(project, revision);
      const seek = seekPending;
      seekPending = false;
      sending = id;
      void desktop.editorPreviewPicture({ kind: 'position', sessionId: id, positionMs,
        ...(seek ? { seek: true as const } : {}), ...(snapshot ? { snapshot } : {}) })
        .then(fault => status(id, fault), error => {
          if (snapshot && session?.id === id) warn(error);
          else failed(id, error);
        }).finally(() => { if (sending === id) { sending = null; if (seekPending) position(); } });
    };
    const onSeeking = (): void => { seeking = true; };
    const onSeeked = (): void => {
      seeking = false;
      if (session) { seekPending = true; position(); }
      else start();
    };
    const onWaiting = (): void => { if (!audio.seeking && !seeking && !seekPending) stop(); };
    const onPlaying = (): void => { start(); position(); };
    sample.current = position;
    const ends = ['pause', 'ended', 'error'] as const;
    for (const event of ends) audio.addEventListener(event, stop);
    audio.addEventListener('playing', onPlaying);
    audio.addEventListener('waiting', onWaiting);
    audio.addEventListener('seeking', onSeeking);
    audio.addEventListener('seeked', onSeeked);
    start();
    return () => {
      sample.current = null;
      for (const event of ends) audio.removeEventListener(event, stop);
      audio.removeEventListener('playing', onPlaying);
      audio.removeEventListener('waiting', onWaiting);
      audio.removeEventListener('seeking', onSeeking);
      audio.removeEventListener('seeked', onSeeked);
      stop();
    };
  }, [enabled, audioRef, itemId]);
  return useCallback((positionMs: number) => sample.current?.(positionMs), []);
}
