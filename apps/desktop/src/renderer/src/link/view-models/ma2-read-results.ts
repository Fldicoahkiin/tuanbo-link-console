import type { Ma2Catalog, Ma2EffectLibrary } from '@tb/schema';

function readStatus(missing: number, failed: number, incomplete?: string, unverified?: boolean) {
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
    status: readStatus(missing, failed, catalog.incomplete, catalog.sourceUnverified),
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
    status: readStatus(missing, failed.size, library.incomplete, library.sourceUnverified),
    count: `${read.length} / ${ids.size} 个序列 · ${read.reduce((n, row) => n + row.cues.length, 0)} 个 Cue`,
    detail: [failed.size && `${failed.size} 个序列读取失败`, missing && `${missing} 个序列还没读到`,
      library.incomplete].filter(Boolean).join(' · '),
  };
}
