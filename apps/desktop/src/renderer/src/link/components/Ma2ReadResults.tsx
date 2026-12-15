import { CircleCheck, CircleDashed, CircleX, Clock3, LoaderCircle, TriangleAlert } from 'lucide-react';
import { useMemo } from 'react';
import { useDocumentStore } from '../stores/document-store';
import { useMa2ReadStore } from '../stores/ma2-read-store';
import { useMa2MaterialReadStore } from '../stores/ma2-material-read-store';
import { materialReadResult, timelineReadResult, readIndicator, type Ma2ReadAttempt } from '../view-models/ma2-read-results';
import { Ma2ReadProgress } from './Ma2ReadProgress';

const icons = { success: CircleCheck, failed: CircleX, reading: LoaderCircle, warning: TriangleAlert, waiting: Clock3, idle: CircleDashed };

function ReadRow({ label, result, source, readAt, indicator, previous }: {
  label: string; result: ReturnType<typeof timelineReadResult> | undefined;
  source: string; readAt: string | undefined; indicator: ReturnType<typeof readIndicator>; previous: boolean;
}) {
  const Icon = icons[indicator.tone];
  const note = 'detail' in indicator ? indicator.detail : !previous && result?.detail;
  return <div className="ma2-read-row" data-tone={indicator.tone}>
    <div className="ma2-read-label" role="status" aria-atomic="true">
      <strong>{label}</strong>
      <span><Icon size={16} strokeWidth={1.5} aria-hidden="true" />{indicator.label}</span>
    </div>
    {result && <>
      <p>{previous && '上次记录 · '}{result.count}</p>
      <small>{[source, readAt && new Date(readAt).toLocaleString()].filter(Boolean).join(' · ')}</small>
    </>}
    {note && <p className="ma2-read-note">{note}</p>}
  </div>;
}

export function Ma2ReadResults({ attempt }: { attempt?: Ma2ReadAttempt | undefined }) {
  const times = useDocumentStore(state => state.project?.ma2ReadState);
  const pool = useDocumentStore(state => state.project?.ma2MaterialLibrary);
  const songs = useDocumentStore(state => state.project?.rundown);
  const doc = useDocumentStore(state => state.documentId);
  const timelines = useMa2ReadStore();
  const materials = useMa2MaterialReadStore();
  const catalog = times?.catalog, library = pool?.library;
  const timeResult = useMemo(() => catalog && timelineReadResult(catalog), [catalog]);
  const cueResult = useMemo(() => library && materialReadResult(library), [library]);
  const timelineBusy = timelines.busy && timelines.documentId === doc;
  const materialBusy = materials.busy && materials.documentId === doc;
  const timelineSource = catalog ? `Show ${catalog.directory.show} · ${times?.source}` : '';
  const materialSource = library ? `Show ${library.directory.show} · ${pool?.source}` : '';
  const commonSource = timelineSource === materialSource ? timelineSource : '';
  const current = attempt?.documentId === doc ? attempt : undefined;
  const oldTime = current && current.timeline === catalog?.readAt;
  const oldMaterial = current && current.material === library?.readAt;
  const time = readIndicator(timeResult, timelines.documentId === doc ? timelines : undefined,
    oldTime && current.state !== 'finished' ? current.state : undefined);
  const cue = readIndicator(cueResult, materials.documentId === doc ? materials : undefined,
    oldMaterial ? current.state === 'reading' ? 'waiting' : 'skipped' : undefined);
  const linked = useMemo(() => songs?.filter(item => item.lighting?.ma2Bindings?.length || item.lighting?.consoleSong?.timecode?.number).length, [songs]);
  return <section className="ma2-read-results" aria-label="最近读取结果">
    <div className="ma2-read-heading"><h3>最近读取结果</h3>
      {songs && <span>工程内已关联歌曲 <strong>{linked} 首</strong></span>}
    </div>
    {!songs ? <p>打开工程后可查看控台读取结果。</p> : <>
      {commonSource && <p className="ma2-read-source">{commonSource}</p>}
      {(timelineBusy || materialBusy) && !(materialBusy && materials.waiting) && <Ma2ReadProgress compact
        progress={materialBusy ? materials.progress : timelines.progress}
        waiting={materialBusy ? '正在读取序列与 Cue' : '正在读取控台时间线'} />}
      <div className="ma2-read-list">
        <ReadRow label="控台时间线" result={timeResult} indicator={time}
          previous={Boolean(oldTime || time.tone === 'failed' || time.tone === 'idle')}
          source={commonSource ? '' : timelineSource} readAt={catalog?.readAt} />
        <ReadRow label="素材 Cue" result={cueResult} indicator={cue}
          previous={Boolean(oldMaterial || cue.tone === 'failed' || cue.tone === 'idle' || cue.tone === 'waiting')}
          source={commonSource ? '' : materialSource} readAt={library?.readAt} />
      </div>
    </>}
  </section>;
}
