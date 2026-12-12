import { formatMtcOffset, ma2ShowStartTicks, readSongMtcStart, sameMtcStart } from '@tb/core/link';
import type { LinkProject, Ma2Catalog } from '@tb/schema';

export type TimelineMark = '常用' | '待确认' | '暂不用';
export type TimelineMarks = Record<string, { fingerprint: string; mark: TimelineMark }>;

export function inventoryRows(project: LinkProject, catalog: Ma2Catalog, marks: TimelineMarks, source: 'scan' | 'project' = 'scan') {
  const references = new Map<number, Set<string>>();
  const note = (target: number | undefined, text: string) => {
    if (!target) return;
    const values = references.get(target) ?? new Set<string>();
    values.add(text);
    references.set(target, values);
  };
  const starts = project.rundown.flatMap(song => {
    const light = song.lighting;
    for (const binding of light?.ma2Bindings ?? []) note(binding.timecode, song.title);
    note(light?.consoleSong?.timecode?.number, song.title);
    note(light?.timelineDestination?.timecode, '预留 · ' + song.title);
    note(light?.detachedTimecode, '曾关联 · ' + song.title);
    const start = readSongMtcStart(song);
    return start.state === 'set' ? [{ ms: start.startMs, title: song.title }] : [];
  });
  for (const archive of project.ma2ReadState?.detachedBindings ?? []) {
    note(archive.binding.timecode, '已归档 · ' + (project.rundown.find(song => song.id === archive.itemId)?.title ?? archive.binding.name));
  }
  const entries = new Map(catalog.entries.map(entry => [entry.target, entry]));
  const verified = source === 'scan' && !catalog.incomplete && !catalog.sourceUnverified;
  const offsets = new Map<number, number>();
  const rows = catalog.directory.entries.map(({ target, name, internal }) => {
    const entry = entries.get(target);
    const facts = entry?.inventory;
    const ticks = entry?.offset == null ? null : ma2ShowStartTicks(entry);
    const issue = entry?.error || ((source === 'scan' && !facts) || entry?.eventCount == null ? '还没读到内容' :
      ticks === null || !Number.isFinite(ticks) ? '起始码无法识别' : '');
    const start = issue ? null : ticks;
    const labels = internal ? [] : [...references.get(target) ?? []];
    const matches = internal || start === null ? [] : starts.filter(song => sameMtcStart(song.ms, start) && !labels.includes(song.title)).map(song => song.title);
    if (!internal && start !== null) offsets.set(start, (offsets.get(start) ?? 0) + 1);
    const fingerprint = verified && !issue && !internal ? facts?.fingerprint : undefined;
    const saved = marks[target];
    const mark = fingerprint && saved?.fingerprint === fingerprint ? saved.mark : null;
    const time = start === null ? '—' : start >= 24 * 3600 * 30 ? (start / 30).toFixed(2) + ' 秒' :
      formatMtcOffset(start * 1000 / 30, project.timebase.frameRate);
    const unrelated = Boolean(fingerprint && !labels.length && !matches.length);
    const usage = internal ? '选曲辅助线' : [...labels, ...matches.map(title => '同起点 · ' + title)].join('、')
      || (unrelated ? '本工程未引用' : '无法确认');
    return { target, name: entry?.name || name, internal, start, time, issue, mark, usage, unrelated, fingerprint, facts,
      slot: entry?.slot, frameFormat: entry?.frameFormat, length: entry?.length, count: issue ? null : entry?.eventCount ?? null };
  });
  return rows.map(row => ({ ...row, duplicate: !row.internal && row.start !== null && (offsets.get(row.start) ?? 0) > 1 }));
}

export type InventoryRow = ReturnType<typeof inventoryRows>[number];
export const inventoryFilters = {
  '全部': () => true,
  '本工程未引用': (row: InventoryRow) => row.unrelated,
  '无事件': (row: InventoryRow) => !row.internal && row.count === 0,
  '起点重复': (row: InventoryRow) => row.duplicate,
  '没读清': (row: InventoryRow) => Boolean(row.issue),
  '常用': (row: InventoryRow) => row.mark === '常用',
  '待确认': (row: InventoryRow) => row.mark === '待确认',
  '暂不用': (row: InventoryRow) => row.mark === '暂不用',
  '隐藏暂不用': (row: InventoryRow) => row.mark !== '暂不用'
};
export function filterInventory(rows: InventoryRow[], filter: string, query: string, order: string) {
  const test = Object.entries(inventoryFilters).find(([key]) => key === filter)?.[1] ?? inventoryFilters.全部;
  const term = query.trim().toLowerCase();
  return rows.filter(row => test(row) && (!term || [row.target, row.name, row.time, row.slot, row.usage,
    ...row.facts?.executors ?? [], ...row.facts?.sequences ?? []].join(' ').toLowerCase().includes(term)))
    .sort((a, b) => (order === '起始码' ? (a.start ?? Infinity) - (b.start ?? Infinity)
      : order === '事件从少到多' ? (a.count ?? Infinity) - (b.count ?? Infinity)
      : order === '名称' ? a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) : 0) || a.target - b.target);
}
