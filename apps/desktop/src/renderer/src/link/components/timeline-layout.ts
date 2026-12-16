import type { CSSProperties } from 'react';
import { orderedTracks, type EditorTracks } from '@tb/core/link';
import type { LightingDocument } from '@tb/schema';
import { TRACK_HEIGHT } from './drag-preview';

type LayoutInput = {
  workspaceMode?: 'visual' | 'lighting' | 'pixel' | 'stage';
  lightingWorkspace?: boolean;
  pixelRow?: boolean;
  deskRow?: boolean;
  sectionRow?: boolean;
  musicRow?: boolean;
  lighting?: { document: { markers: readonly { id: string }[]; tracks: readonly unknown[]; laneIndex?: number | undefined } };
  audioEditor?: { tracks: readonly { id: string }[] };
  musicItem?: { editorTracks?: EditorTracks | undefined } | undefined;
  audioRowHeight?: number;
  pictureRows?: { rows: readonly { id: string }[] } | undefined;
  layers: readonly { id: string }[];
  referenceAudio: { durationMs: number } | null;
};
type TimelineStyle = CSSProperties & { '--timeline-grid-size': string };

export function timelineMusicLayout(props: { lightingWorkspace?: boolean; musicRow?: boolean; lighting?: { document: LightingDocument } }, display: { sections: boolean }) {
  const sectionRow = Boolean(props.lightingWorkspace && display.sections && props.lighting?.document.music?.sections.some(section => !section.id.startsWith('analysis:')));
  return { sectionRow, rulerHeight: timelineRulerHeight({ ...props, sectionRow }) };
}

export function timelineRulerHeight(props: Pick<LayoutInput, 'lightingWorkspace' | 'workspaceMode' | 'lighting' | 'sectionRow' | 'musicRow'>): number {
  return (props.lightingWorkspace || props.workspaceMode === 'stage' ? 44 : 28) + (props.lighting?.document.markers.some(marker => !props.lightingWorkspace || !/^(analysis:|music-beat:)/.test(marker.id)) ? 16 : 0) + (props.sectionRow ? 24 : 0) + (props.musicRow ? 24 : 0);
}

export function timelineLayout(props: LayoutInput, contentWidth: number, pixelsPerSecond: number, gridSize: number) {
  const ruler = timelineRulerHeight(props), audioHeight = props.audioRowHeight ?? 76;
  const showAudioTracks = props.workspaceMode !== 'stage';
  const audio = showAudioTracks ? props.audioEditor?.tracks.map(track => 'a:' + track.id) ?? [] : [];
  if (showAudioTracks && !audio.length) audio.push('a:');
  const visual = props.layers.map(layer => 'v:' + layer.id);
  const lightingIndex = Math.min(visual.length, props.lighting?.document.laneIndex ?? 0);
  const lightingHeight = props.lighting && !props.lightingWorkspace ? TRACK_HEIGHT : 0;
  const base = [...audio, ...visual];
  if (lightingHeight) base.splice(audio.length + lightingIndex, 0, 'lighting');
  if (!props.lightingWorkspace && props.pictureRows) base.push(...props.pictureRows.rows.map(row => row.id));
  const order = orderedTracks(base, props.lightingWorkspace ? undefined : props.musicItem?.editorTracks?.order);
  const positions = new Map<string, number>(), tops = new Map<string, number>();
  let bottom = ruler;
  const rows = [ruler + 'px'];
  order.forEach((id, index) => {
    positions.set(id, index + 1);
    tops.set(id, bottom);
    const height = id.startsWith('a:') ? audioHeight : id.startsWith('v:') || id === 'lighting' ? TRACK_HEIGHT : 28;
    rows.push(height + 'px');
    bottom += height;
  });
  if (props.deskRow) rows.push(TRACK_HEIGHT + 'px');
  if (props.pixelRow) rows.push(TRACK_HEIGHT + 'px');
  rows.push(props.lightingWorkspace ? 'minmax(0, 1fr)' : showAudioTracks ? 'minmax(90px, 1fr)' : 'minmax(36px, 1fr)');
  const contentStyle: TimelineStyle = { width: contentWidth, gridTemplateRows: rows.join(' '), '--timeline-grid-size': `${gridSize}px` };
  return {
    order, positions, showAudioTracks, audioTop: audio.length ? Math.min(...audio.map(key => tops.get(key)!)) : ruler, contentStyle,
    headingStyle: { gridTemplateRows: contentStyle.gridTemplateRows },
    visualTracks: { start: ruler + audio.length * audioHeight, lightingIndex, lightingHeight, coveredTop: ruler,
      tops: visual.map(key => tops.get(key)!), orders: visual.map(key => positions.get(key)!), bottom }
  };
}
