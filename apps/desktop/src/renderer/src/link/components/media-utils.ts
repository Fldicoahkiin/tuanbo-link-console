import type { LinkMediaKind, ReferenceMediaClip } from '@tb/schema';

import { mediaKindForPath } from '@tb/core/link';

export function formatTimecode(value: ReferenceMediaClip['startTimecode']): string {
  return [value.hours, value.minutes, value.seconds, value.frames]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

export function formatMilliseconds(milliseconds: number): string {
  const rounded = Math.max(0, Math.round(milliseconds));
  const totalSeconds = Math.floor(rounded / 1_000);
  return `${String(Math.floor(totalSeconds / 60)).padStart(2, '0')}:${String(totalSeconds % 60).padStart(2, '0')}.${String(rounded % 1_000).padStart(3, '0')}`;
}

export function formatBytes(value: number): string {
  return value >= 1_048_576
    ? `${(value / 1_048_576).toFixed(1)} MB`
    : `${Math.max(1, Math.round(value / 1_024))} KB`;
}

export function detectMediaKind(file: Pick<File, 'name'>): LinkMediaKind {
  return mediaKindForPath(file.name);
}

export function formatDuration(durationMs: number): string {
  const totalSeconds = Math.max(0, Math.round(durationMs / 1_000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

