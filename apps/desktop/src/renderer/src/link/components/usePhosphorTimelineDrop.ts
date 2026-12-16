import { useEffect, useRef, type RefObject } from 'react';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { stageDropTrack, type StageClipPlacement } from './stage-file-drop';

export function usePhosphorTimelineDrop(item: string | null | undefined, projectPath: string | null | undefined,
  timeline: RefObject<HTMLElement | null>, timeAt: (x: number) => number, place: StageClipPlacement | undefined,
  failed: (message: string) => void, locked: (track: string) => boolean) {
  const latest = useRef({ timeAt, place, failed, locked });
  latest.current = { timeAt, place, failed, locked };
  useEffect(() => {
    if (!item || !desktop.onPhosphorDrop) return;
    let active = true;
    const off = desktop.onPhosphorDrop(({ id, x, y }) => {
      const el = document.elementFromPoint(x, y);
      if (!latest.current.place || !timeline.current?.contains(el) || !el?.closest('.timeline-content') ||
          !el.closest('[data-visual-layer-id],[data-new-visual-layer]') || !document.querySelector('.phosphor-editor[data-ready="true"]')) return;
      const track = stageDropTrack(el), at = latest.current.timeAt(x);
      if (track && latest.current.locked(track)) { latest.current.failed('这条轨道已锁定。'); return; }
      void desktop.acceptPhosphorDrop(id).then(source => {
        if (active) latest.current.place?.({ kind: 'phosphor', ...source }, at, track);
      }).catch((error: unknown) => { if (active) latest.current.failed(error instanceof Error ? error.message : String(error)); });
    });
    return () => { active = false; off(); };
  }, [item, projectPath, timeline]);
}
