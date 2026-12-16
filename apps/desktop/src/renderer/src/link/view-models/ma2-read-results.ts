import type { Ma2Catalog, Ma2EffectLibrary } from '@tb/schema';

function readStatus(read: number, missing: number, failed: number, incomplete?: string, unverified?: boolean) {
  if (!read && failed) return '读取失败';
  if (unverified) return '来源还没确认';
  if (failed || missing || incomplete) return '未读完整';
  return '已读完';
}

export function timelineReadResult(catalog: Ma2Catalog) {
  const ids = new Set(catalog.directory.entries.map(row => row.target));
  const rows = catalog.entries.filter(row => ids.has(row.target));
  const failed = rows.filter(row => row.error).length;
  const read = rows.filter(row => !row.error);
  const missing = ids.size - new Set(rows.map(row => row.target)).size;
  const conversions = read.filter(row => row.conversionError).length;
  return {
    status: readStatus(read.length, missing, failed, catalog.incomplete, catalog.sourceUnverified),
    count: `${read.length} / ${ids.size} 条时间线 · ${read.reduce((n, row) => n + row.events.length, 0)} 项时间线动作`,
    detail: [failed && `${failed} 条读取失败`, missing && `${missing} 条还没读到`,
      conversions && `${conversions} 条已读取，转成歌曲 Cue 时出错`, catalog.incomplete].filter(Boolean).join(' · '),
  };
}

export function materialReadResult(library: Ma2EffectLibrary) {
  const ids = new Set(library.directory.entries.map(row => row.target));
  const failed = new Set(library.errors.map(error => error.sequence).filter(id => ids.has(id)));
  const read = library.sequences.filter(row => ids.has(row.sequence) && !failed.has(row.sequence));
  const missing = ids.size - new Set([...failed, ...read.map(row => row.sequence)]).size;
  return {
    status: readStatus(read.length, missing, failed.size, library.incomplete, library.sourceUnverified),
    count: `${read.length} / ${ids.size} 个序列 · ${read.reduce((n, row) => n + row.cues.length, 0)} 个 Cue`,
    detail: [failed.size && `${failed.size} 个序列读取失败`, missing && `${missing} 个序列还没读到`,
      library.incomplete].filter(Boolean).join(' · '),
  };
}

export type Ma2ReadAttempt = {
  documentId: number;
  state: 'reading' | 'failed' | 'finished';
  timeline: string | undefined;
  material: string | undefined;
};

type Job = { busy: boolean; waiting?: boolean; error: string; message: string };
export function readIndicator(result: ReturnType<typeof timelineReadResult> | undefined, job?: Job,
  pending?: 'reading' | 'waiting' | 'failed' | 'skipped') {
  if (job?.waiting) return { tone: 'waiting', label: '等待中', detail: job.message } as const;
  if (job?.busy || pending === 'reading') return { tone: 'reading', label: '读取中' } as const;
  if (pending === 'waiting') return { tone: 'waiting', label: '等待读取' } as const;
  if (job?.error || pending === 'failed') return { tone: 'failed', label: '读取失败', detail: job?.error } as const;
  if (job?.message === '读取已取消') return { tone: 'idle', label: '已取消' } as const;
  if (pending === 'skipped') return { tone: 'idle', label: '本次未读取' } as const;
  if (!result) return { tone: 'idle', label: '还没读取' } as const;
  if (result.status === '读取失败') return { tone: 'failed', label: '读取失败', detail: result.detail } as const;
  if (result.status === '来源还没确认') return { tone: 'warning', label: result.status } as const;
  if (result.status !== '已读完' || result.detail)
    return { tone: 'warning', label: result.status === '已读完' ? '转换有误' : result.status } as const;
  return { tone: 'success', label: '读取成功' } as const;
}
