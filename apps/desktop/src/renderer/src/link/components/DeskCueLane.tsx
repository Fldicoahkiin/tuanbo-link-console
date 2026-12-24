import { deskCueTime, deskPoint, type DeskArrangement } from '@tb/core/link';
import type { DeskTrack } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { Button } from '../ui';
import { timeToX } from './timeline-geometry';
import { useTimelineBox } from './timeline-marquee';
import './desk-cue-lane.css';

type Props = {
  track: DeskTrack;
  view: { left: number; width: number };
  scale: number;
  duration: number;
  playing: boolean;
  seek: (ms: number) => void;
  preview?: { draft: DeskArrangement; current: number; focus: (index: number) => void };
  edit?: { selected: number | null; pick: (at: number, ms: number) => void; handlers: React.DOMAttributes<HTMLDivElement>; overlay: React.ReactNode };
};

export function deskCueWindow({ track, view, scale, duration }: Pick<Props, 'track' | 'view' | 'scale' | 'duration'>) {
  const first = Math.max(0, deskPoint(track, view.left * 1000 / scale).index);
  const points = [];
  for (let i = first; i < track.cues.length; i++) {
    const cue = track.cues[i]!;
    const ms = deskCueTime(track, cue);
    const left = timeToX(ms, scale);
    if (left > view.left + view.width || ms >= duration) break;
    const next = track.cues[i + 1];
    const end = next ? Math.min(duration, deskCueTime(track, next)) : duration;
    const width = Math.max(2, timeToX(end, scale) - left - 1);
    points.push({ cue, ms, left, width });
  }
  return points;
}

export function DeskCueLane(props: Props) {
  const box = useTimelineBox();
  const scenes = useDocumentStore(s => s.project?.desk?.scenes);
  const draft = props.preview?.draft;
  const names = new Map((draft?.rig.scenes ?? scenes)?.map(s => [s.slot, s.name]));
  const proposed = new Map(draft?.rows.map((row, i) => [row.at, i]));
  return <div className="desk-cue-lane" aria-label={draft ? '软件控台场景草稿' : '软件控台场景'} role="group" tabIndex={props.edit ? 0 : undefined} {...props.edit?.handlers}>
    {deskCueWindow(props).map(({ cue, ms, left, width }) => {
      const name = names.get(cue.slot) ?? '场景 ' + (cue.slot + 1);
      const index = proposed.get(ms);
      const row = index === undefined ? undefined : draft?.rows[index];
      const label = (row ? '草稿 · ' : '软件控台 · ') + name + ' · ' + (ms / 1000).toFixed(3) + ' 秒';
      return <Button key={ms} variant="ghost" aria-label={label} data-draft={row?.at} title={label + (row ? ' · ' + row.reason : '') + ' · 延迟 ' + props.track.delay + ' ms · 渐变 ' + cue.fade + ' ms'}
        data-box-key={'desk:' + cue.at} data-box-locked={props.playing} data-at={props.edit ? cue.at : undefined} aria-pressed={props.edit ? props.edit.selected === cue.at : row ? props.preview?.current === index : box?.has('desk:' + cue.at)}
        style={{ left, width }} disabled={props.playing} onClick={event => {
          if (index !== undefined && props.preview) props.preview.focus(index);
          else if (!props.edit) props.seek(ms);
          else if (!event.detail) props.edit.pick(cue.at, ms);
        }}>
        {props.edit && <small>{cue.slot + 1}</small>}
        <span>{name}</span>
      </Button>;
    })}
    {props.edit?.overlay}
  </div>;
}
