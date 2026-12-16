import { useMemo } from 'react';
import type { LinkCue, MtcFrameRate } from '@tb/schema';
import { timecodeToMilliseconds } from '@tb/core/link';
import { VJ_MIDI_OUTPUT } from '../view-models/vj-midi';
import { Button } from '../ui';
import { formatTimelineTimecode } from './timeline-geometry';

export function VjCueList({ cues, frameRate, onSelect, mode }: {
  cues: readonly LinkCue[]; frameRate: MtcFrameRate; onSelect: (id: string) => void; mode: 'internal' | 'midi';
}): JSX.Element {
  const points = useMemo(() => cues.filter(cue => cue.actions.some(action => mode === 'internal' ? action.kind === 'vj.launch' || action.kind === 'vj.group' || action.kind === 'vj.phosphorColumn'
    : action.kind === 'midi.noteOn' && action.portProfileId === VJ_MIDI_OUTPUT))
    .map(cue => ({ cue, at: timecodeToMilliseconds(cue.timecode, frameRate) })).sort((a, b) => a.at - b.at), [cues, frameRate, mode]);
  return <section className="vj-cue-list" aria-label="本节目 VJ 触发点"><header>本节目触发点</header>
    {points.length ? points.map(({ cue, at }) => <Button key={cue.id} variant="ghost" onClick={() => onSelect(cue.id)}>
      <time>{formatTimelineTimecode(at, frameRate)}</time><span>{cue.name}</span>{!cue.enabled && <small>已停用</small>}
    </Button>) : <p className="vj-note">{mode === 'midi' ? '在右侧设置音符，再把触发点加到播放头。' : '在右侧选素材，再把触发点加到播放头。'}</p>}
  </section>;
}
