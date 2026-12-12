import type { CSSProperties } from 'react';
import type { LightingDocument } from '@tb/schema';
import { TRACK_HEIGHT } from './drag-preview';

type LayoutInput = {
  lightingWorkspace?: boolean;
  sectionRow?: boolean;
  musicRow?: boolean;
  lighting?: { document: { markers: readonly { id: string }[]; tracks: readonly unknown[]; laneIndex?: number | undefined } };
  audioEditor?: { tracks: readonly unknown[] };
  audioRowHeight?: number;
  pictureRows?: { rows: readonly unknown[] } | undefined;
  layers: readonly unknown[];
  referenceAudio: { durationMs: number } | null;
};
type TimelineStyle = CSSProperties & { '--timeline-grid-size': string };

export function timelineMusicLayout(props: { lightingWorkspace?: boolean; musicRow?: boolean; lighting?: { document: LightingDocument } }, display: { sections: boolean }) {
  const sectionRow = Boolean(props.lightingWorkspace && display.sections && props.lighting?.document.music?.sections.some(section => !section.id.startsWith('analysis:')));
  return { sectionRow, rulerHeight: timelineRulerHeight({ ...props, sectionRow }) };
}

export function timelineRulerHeight(props: Pick<LayoutInput, 'lightingWorkspace' | 'lighting' | 'sectionRow' | 'musicRow'>): number {
  return (props.lightingWorkspace ? 44 : 28) + (props.lighting?.document.markers.some(marker => !props.lightingWorkspace || !/^(analysis:|music-beat:)/.test(marker.id)) ? 16 : 0) + (props.sectionRow ? 24 : 0) + (props.musicRow ? 24 : 0);
}

export function timelineLayout(props: LayoutInput, contentWidth: number, pixelsPerSecond: number, gridSize: number) {
  const audioRows = Math.max(1, props.audioEditor?.tracks.length ?? 0), audioHeight = props.audioRowHeight ?? 76;
  const audioTop = timelineRulerHeight(props);
  const rows = [`${audioTop}px`, ...Array.from({ length: audioRows }, () => `${audioHeight}px`), ...props.layers.map(() => `${TRACK_HEIGHT}px`)];
  const lightingIndex = Math.min(props.layers.length, props.lighting?.document.laneIndex ?? 0);
  const lightingHeight = props.lighting && !props.lightingWorkspace ? TRACK_HEIGHT : 0;
  if (lightingHeight) rows.splice(1 + audioRows + lightingIndex, 0, `${lightingHeight}px`);
  if (!props.lightingWorkspace && props.pictureRows) rows.push(...props.pictureRows.rows.map(() => '28px'));
  rows.push(props.lightingWorkspace ? 'minmax(0, 1fr)' : 'minmax(90px, 1fr)');
  const contentStyle: TimelineStyle = { width: contentWidth, gridTemplateRows: rows.join(' '), '--timeline-grid-size': `${gridSize}px` };
  return {
    audioTop, contentStyle,
    headingStyle: { gridTemplateRows: contentStyle.gridTemplateRows },
    visualTracks: { start: audioTop + audioRows * audioHeight, lightingIndex, lightingHeight, coveredTop: audioTop }
  };
}
