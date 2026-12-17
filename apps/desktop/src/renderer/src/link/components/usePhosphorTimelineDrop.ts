import { useEffect, useRef, type RefObject } from 'react';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { stageDropTrack, type StageClipPlacement } from './stage-file-drop';

export function usePhosphorTimelineDrop(item: string | null | undefined, projectPath: string | null | undefined,
  timeline: RefObject<HTMLElement | null>, position: () => number, timeAt: (x: number) => number, place: StageClipPlacement | undefined,
  failed: (message: string) => void, locked: (track: string) => boolean) {
  const latest = useRef({ position, timeAt, place, failed, locked });
  latest.current = { position, timeAt, place, failed, locked };
  useEffect(() => {
    if (!item || !desktop.onPhosphorDrop) return;
    let active = true;
    const off = desktop.onPhosphorDrop(offer => {
      const { id } = offer;
      if (!latest.current.place || !document.querySelector('.phosphor-editor[data-ready="true"]')) return;
      let track: string | null | undefined;
      let at: number;
      if ('placement' in offer) {
        at = latest.current.position();
      } else {
        const el = document.elementFromPoint(offer.x, offer.y);
        // Audio and the ruler provide the same time coordinate as the picture tracks.
        if (!timeline.current?.contains(el) || !el?.closest('.timeline-content')) return;
        track = stageDropTrack(el);
        at = latest.current.timeAt(offer.x);
      }
      if (track && latest.current.locked(track)) { latest.current.failed('这条轨道已锁定。'); return; }
      void desktop.acceptPhosphorDrop(id).then(source => {
        if (active) latest.current.place?.({ kind: 'phosphor', ...source }, at, track);
      }).catch((error: unknown) => { if (active) latest.current.failed(error instanceof Error ? error.message : String(error)); });
    });
    return () => { active = false; off(); };
  }, [item, projectPath, timeline]);
}
