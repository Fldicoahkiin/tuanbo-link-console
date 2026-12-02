import type { AutomaticMusicCandidates } from '@tb/schema';

export function AutomaticMusicPreview({ candidates, left, width, pixelsPerSecond, onSeek, sectionsOnly = false }: {
  candidates: AutomaticMusicCandidates; left: number; width: number; pixelsPerSecond: number; onSeek: (ms: number) => void; sectionsOnly?: boolean;
}): JSX.Element {
  const visible = candidates.items.filter(item => (item.kind === 'section') === sectionsOnly && (item.endMs ?? item.startMs) / 1000 * pixelsPerSecond >= left && item.startMs / 1000 * pixelsPerSecond <= left + width);
  return <div className="analysis-timeline-preview" aria-label={sectionsOnly ? '候选段落预览' : '音乐分析候选预览'}>{visible.map(item => item.kind === 'section'
    ? <button type="button" key={item.id} className="analysis-section-candidate" title={`${item.name} · 待确认`} style={{ left: item.startMs / 1000 * pixelsPerSecond, width: (item.endMs! - item.startMs) / 1000 * pixelsPerSecond }} onClick={event => { event.stopPropagation(); onSeek(item.startMs); }}>{item.name}</button>
    : <span key={item.id} className="analysis-beat-candidate" data-kind={item.kind} style={{ left: item.startMs / 1000 * pixelsPerSecond }} />)}</div>;
}
