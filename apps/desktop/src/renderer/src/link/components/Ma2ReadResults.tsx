import { useMemo } from 'react';
import { useDocumentStore } from '../stores/document-store';
import { useMa2ReadStore } from '../stores/ma2-read-store';
import { useMa2MaterialReadStore } from '../stores/ma2-material-read-store';
import { materialReadResult, timelineReadResult } from '../view-models/ma2-read-results';
import { Ma2ReadProgress } from './Ma2ReadProgress';
import { Card, Notice } from '../ui';

function ReadRow({ label, result, source, readAt }: {
  label: string; result: ReturnType<typeof timelineReadResult> | undefined;
  source: string; readAt: string | undefined;
}) {
  return <section className="ma2-read-row">
    <header><h3>{label}</h3><span>{result?.status ?? '还没读取'}</span></header>
    {result && <>
      <p>{result.count}</p>
      {result.detail && <p className="settings-unsaved">{result.detail}</p>}
      <small className="settings-footnote">{[source, readAt && new Date(readAt).toLocaleString()].filter(Boolean).join(' · ')}</small>
    </>}
  </section>;
}

export function Ma2ReadResults() {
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
  return <Card className="ma2-read-results" title="最近读取结果" description={commonSource}>
    {!songs ? <p>打开工程后可查看控台读取结果。</p> : <>
      {(timelineBusy || materialBusy) && <Ma2ReadProgress compact
        progress={materialBusy ? materials.progress : timelines.progress}
        waiting={materialBusy ? '正在读取序列与 Cue' : '正在读取控台时间线'} />}
      {materials.documentId === doc && materials.error && <Notice tone="error">本次素材读取失败 · {materials.error}</Notice>}
      <div className="ma2-read-list">
        <ReadRow label="控台时间线" result={timeResult} source={commonSource ? '' : timelineSource} readAt={catalog?.readAt} />
        <ReadRow label="素材 Cue" result={cueResult} source={commonSource ? '' : materialSource} readAt={library?.readAt} />
      </div>
      <dl className="ma2-read-total"><dt>工程内已关联歌曲</dt><dd>{songs.filter(item => item.lighting?.ma2Bindings?.length || item.lighting?.consoleSong?.timecode?.number).length} 首</dd></dl>
    </>}
  </Card>;
}
