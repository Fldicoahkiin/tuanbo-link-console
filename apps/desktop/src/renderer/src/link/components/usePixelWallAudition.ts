import { useCallback, useEffect, useRef, useState } from 'react';
import type { PixelMusicFrame, PixelCue, PixelTrack } from '@tb/schema';
import { pixelCueFrameUpdate, toUserErrorReason } from '@tb/core/link';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { useDocumentStore } from '../stores/document-store';

type Frame = { track: PixelTrack; cue: PixelCue | null; ms: number; level: number; music?: PixelMusicFrame | undefined };
type Session = { lease: string; active: boolean; sending: boolean; next: Frame | null; sent: Frame | null };
const off = { active: false, pending: false, failed: false, message: '' };

export function usePixelWallAudition(itemId: string, enabled: boolean) {
  const documentId = useDocumentStore(state => state.documentId);
  const owner = useRef<Session | null>(null);
  const latestLease = useRef<string | null>(null);
  const [status, setStatus] = useState(off);
  useEffect(() => {
    setStatus(off);
    if (!enabled) return;
    const unsubscribe = desktop.onPixelWallEnded(event => {
      if (event.lease !== latestLease.current) return;
      owner.current = null;
      setStatus(previous => previous.failed && !event.failed ? previous
        : { ...off, failed: event.failed, message: toUserErrorReason(event.message) });
    });
    return () => {
      unsubscribe();
      const session = owner.current;
      owner.current = null;
      latestLease.current = null;
      if (session) void desktop.controlPixelWall({ action: 'stop', lease: session.lease })
        .catch((error: unknown) => console.error('实灯试调未能随界面停止', error));
    };
  }, [itemId, documentId, enabled]);

  const draw = useCallback((track: PixelTrack, cue: PixelCue | null, ms: number, level: number, music?: PixelMusicFrame): void => {
    const session = owner.current;
    if (!session?.active) return;
    session.next = { track, cue, ms, level, music };
    if (session.sending) return;
    session.sending = true;
    // Only send the newest pending position. Assets and patch data only cross IPC when they change.
    async function flush(current: Session): Promise<void> {
      try {
        while (owner.current === current && current.active && current.next) {
          const frame = current.next; current.next = null;
          const layoutChanged = frame.track !== current.sent?.track;
          await desktop.controlPixelWall({ action: 'frame', lease: current.lease, ms: frame.ms, level: frame.level, music: frame.music,
            ...(layoutChanged ? { layout: { ...frame.track, cues: [] } } : {}),
            ...(layoutChanged || frame.cue !== current.sent?.cue ? pixelCueFrameUpdate(layoutChanged ? null : current.sent?.cue ?? null, frame.cue) : {}) });
          current.sent = frame;
        }
      } catch (error) {
        if (owner.current !== current) return;
        current.active = false;
        const message = toUserErrorReason(error);
        setStatus({ ...off, failed: true, message });
        try { await desktop.controlPixelWall({ action: 'stop', lease: current.lease }); }
        catch (stopError) {
          if (latestLease.current === current.lease) {
            setStatus({ ...off, failed: true, message: message + '。停止实灯试调失败：' + toUserErrorReason(stopError) });
          }
        }
        if (owner.current === current) owner.current = null;
      } finally { current.sending = false; }
    }
    void flush(session);
  }, []);

  function toggle(): void {
    if (!enabled || status.pending) return;
    const existing = owner.current;
    if (existing && !existing.active) return;
    const session: Session = existing ?? { lease: crypto.randomUUID(), active: false, sending: false, next: null, sent: null };
    owner.current = session;
    latestLease.current = session.lease;
    session.active = false;
    setStatus({ ...off, pending: true });
    void desktop.controlPixelWall({ action: existing ? 'stop' : 'start', lease: session.lease }).then(() => {
      if (owner.current !== session) return;
      if (existing) { owner.current = null; setStatus(off); }
      else { session.active = true; setStatus({ ...off, active: true }); }
    }, (error: unknown) => {
      if (owner.current === session) {
        owner.current = null;
        setStatus({ ...off, failed: true, message: toUserErrorReason(error) });
      }
    });
  }
  return { ...status, draw, toggle };
}
