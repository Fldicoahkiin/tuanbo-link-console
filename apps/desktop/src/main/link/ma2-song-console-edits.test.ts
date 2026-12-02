import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Ma2SongBinding, Ma2SongSyncRequest } from '@tb/schema';
import { mergeMa2SongConsoleEdits } from './ma2-song-console-edits';
import { ma2SongTimecodeXml } from './ma2-song-timecode';
import { editMa2SongSequence, emptyMa2SequenceXml, inspectMa2SequenceXml } from './ma2-timecode-xml';

const existing = readFileSync(new URL('./fixtures/ma2-timecode-onpc-3.7-100.xml', import.meta.url), 'utf8');
const revision = (xml: string): string => createHash('sha256').update(xml.replace(/<Info\b[^>]*\/>/g, '').replace(/>\s+</g, '><').trim()).digest('hex');
const sequence = (cues: Array<[string, string]>): string => editMa2SongSequence(emptyMa2SequenceXml(9950, '3.7.0.5'), 'GeQu', cues.map(([cue, name]) => ({ cue, name, sources: [] })), []);
/** The song's show as the console holds it: one Goto per [cue, time in ms]. */
function show(sequenceXml: string, fired: Array<[string, number]>): string {
  const cues = inspectMa2SequenceXml(sequenceXml).sequences[0]!.cues;
  return ma2SongTimecodeXml(existing, 9907, { name: 'GeQu', startMs: 480000, executor: '1000.101', executorName: 'GeQu 1000.101', sequence: 9950,
    cues: fired.map(([number, atMs]) => { const cue = cues.find(value => Number(value.number) === Number(number))!; return { atMs, cueIndex: cue.index, number: cue.number, name: cue.name }; }) });
}
const baseXml = sequence([['1.000', 'KaiChang'], ['2.000', 'FuGe'], ['3.000', 'JieWei']]);
const written = show(baseXml, [['1', 0], ['2', 1000], ['3', 2000]]);
const binding: Ma2SongBinding = { endpoint: '192.0.2.1:30000', show: 'test', layout: null, executor: '1000.101', sequence: 9950, name: 'GeQu', baselineXml: baseXml,
  points: [{ id: 'a', cue: '1.000', atMs: 0 }, { id: 'b', cue: '2.000', atMs: 1000 }, { id: 'c', cue: '3.000', atMs: 2000 }],
  timecode: { number: 9907, offset: 14400, slot: 'TC Slot 2', revision: revision(written) } };
const local = (): Ma2SongSyncRequest['points'] => [
  { id: 'a', name: '开场', atMs: 0, cues: [{ sequence: 9950, cue: '1.000', delayMs: 0 }] },
  { id: 'b', name: '副歌', atMs: 1000, cues: [{ sequence: 9950, cue: '2.000', delayMs: 0 }] },
  { id: 'c', name: '结尾', atMs: 2000, cues: [{ sequence: 9950, cue: '3.000', delayMs: 0 }] }
];

it('本曲执行器上已删除 Cue 的空 Goto 随同步移除，其他执行器的动作交回原轨道核对', () => {
  const orphan = written.replace(/step="1"/, 'step="4294967295"').replace(/<Cue\b[^>]*>[\s\S]*?<\/Cue>/, '');
  const result = mergeMa2SongConsoleEdits(binding, local(), baseXml, orphan, 'remote');
  expect(result.edits.removed).toEqual(['a']);
  expect(result.points.map(point => point.id)).toEqual(['b', 'c']);
  expect(() => mergeMa2SongConsoleEdits({ ...binding, executor: '1000.102' }, local(), baseXml, orphan, 'remote')).toThrow('原轨道');
});

it('执行器换了序列后，保留原歌曲点位并指出控台新引用；混合引用也要核对', () => {
  const foreign = '<No>9422</No>';
  for (const xml of [written.replaceAll('<No>9950</No>', foreign), written.replace('<No>9950</No>', foreign)]) {
    expect(xml).not.toBe(written);
    expect(() => mergeMa2SongConsoleEdits(binding, local(), baseXml, xml, 'remote')).toThrow(/Timecode 9907.*9422.*9950/);
  }
});

it.each(['Go', 'Off'])('控台把定位动作改成 %s 后，保留该点和其他点，允许读回原动作', command => {
  const changed = written.replace(/<Event\b[^>]*command="Goto"[^>]*>[\s\S]*?<\/Event>/, `<Event index="0" time="0" command="${command}" pressed="true"/>`);
  expect(changed).not.toBe(written);
  expect(() => mergeMa2SongConsoleEdits(binding, local(), baseXml, changed, 'remote')).toThrow(`Timecode 9907 的 ${command}`);
});

it('控台上没改：什么都不读回', () => {
  const merged = mergeMa2SongConsoleEdits(binding, local(), baseXml, written, 'remote');
  expect(merged.edits).toEqual({ moved: [], removed: [], added: [] });
  expect(merged.points).toEqual(local());
});

it('静音点没有时间码触发时不当作控台删除，其他点的移动照常读回', () => {
  const muted = structuredClone(binding); muted.points[1]!.enabled = false;
  const points = local(); points[1]!.enabled = false;
  const merged = mergeMa2SongConsoleEdits(muted, points, baseXml, show(baseXml, [['1', 0], ['3', 2500]]), 'remote');
  expect(merged.edits.removed).toEqual([]);
  expect(merged.points.find(point => point.id === 'b')).toEqual(points[1]);
  expect(merged.edits.moved).toEqual([{ id: 'c', atMs: 2500 }]);
});

it('控台上挪了时间、删了触发、给控台新录的 Cue 加了触发：联动台跟着挪、删、加；只删触发的 Cue 留在序列里', () => {
  const remote = sequence([['1.000', 'KaiChang'], ['2.000', 'FuGe'], ['3.000', 'JieWei'], ['4.000', 'XinDeng']]);
  const merged = mergeMa2SongConsoleEdits(binding, local(), remote, show(remote, [['1', 0], ['2', 1500], ['4', 3000]]), 'remote', () => 'new');
  expect(merged.edits).toEqual({ moved: [{ id: 'b', atMs: 1500 }], removed: ['c'], added: [{ id: 'new', name: 'XinDeng', atMs: 3000, cue: '4.000' }] });
  expect(merged.points.map(point => [point.id, point.atMs, point.cues[0]!.cue])).toEqual([['a', 0, '1.000'], ['b', 1500, '2.000'], ['new', 3000, '4.000']]);
  // The removed point leaves the base, so planning never frees (deletes) Cue 3; the added one is taken over as it is.
  expect(merged.binding.points).toEqual([{ id: 'a', cue: '1.000', atMs: 0 }, { id: 'b', cue: '2.000', atMs: 1500 }]);
});

// 2026-11-11 用户：“矛盾的时候采用最新的”，取代 2026-10-26 的“以联动台为准”。两边都改了同一个点，按 latest 用后改的那一边。
it('控台上删了 Cue：联动台没动过这个点就跟着删；联动台也改过名字、时间或内容的点用后改的那一边', () => {
  const remote = sequence([['1.000', 'KaiChang'], ['3.000', 'JieWei']]);
  expect(mergeMa2SongConsoleEdits(binding, local(), remote, null, 'local').edits).toEqual({ moved: [], removed: ['b'], added: [] });
  for (const change of [{ name: '副歌二' }, { atMs: 1200 }, { cues: [{ sequence: 12, cue: '1.000', delayMs: 0 }] }]) {
    const points = local().map(point => point.id === 'b' ? { ...point, ...change } : point);
    const kept = mergeMa2SongConsoleEdits(binding, points, remote, null, 'local');
    expect(kept.edits).toEqual({ moved: [], removed: [], added: [], conflicts: { count: 1, winner: 'local' } }); expect(kept.points).toEqual(points);
    const taken = mergeMa2SongConsoleEdits(binding, points, remote, null, 'remote');
    expect(taken.edits).toEqual({ moved: [], removed: ['b'], added: [], conflicts: { count: 1, winner: 'remote' } });
    expect(taken.points.map(point => point.id)).toEqual(['a', 'c']);
  }
});

it('两边都挪了同一个点：联动台后改用联动台的，控台后改用控台的；只改了名字的点照常接受控台挪的时间；同一个 Cue 在节目里触发两次时不猜', () => {
  const moved = show(baseXml, [['1', 0], ['2', 1500], ['3', 2600]]);
  const points = local().map(point => point.id === 'b' ? { ...point, atMs: 1200 } : point.id === 'c' ? { ...point, name: '尾声' } : point);
  const kept = mergeMa2SongConsoleEdits(binding, points, baseXml, moved, 'local');
  expect(kept.edits).toEqual({ moved: [{ id: 'c', atMs: 2600 }], removed: [], added: [], conflicts: { count: 1, winner: 'local' } });
  expect(kept.points.find(point => point.id === 'b')!.atMs).toBe(1200);
  const taken = mergeMa2SongConsoleEdits(binding, points, baseXml, moved, 'remote');
  expect(taken.edits).toEqual({ moved: [{ id: 'b', atMs: 1500 }, { id: 'c', atMs: 2600 }], removed: [], added: [], conflicts: { count: 1, winner: 'remote' } });
  expect(taken.points.find(point => point.id === 'b')!.atMs).toBe(1500);
  expect(taken.binding.points.find(point => point.id === 'b')!.atMs).toBe(1500);
  // Moved to the same frame on both sides: nothing to choose.
  const same = local().map(point => point.id === 'b' ? { ...point, atMs: 1500 } : point);
  expect(mergeMa2SongConsoleEdits(binding, same, baseXml, moved, 'local').edits.conflicts).toBeUndefined();
  expect(() => mergeMa2SongConsoleEdits(binding, local(), baseXml, show(baseXml, [['1', 0], ['2', 1500], ['2', 1800], ['3', 2000]]), 'remote')).toThrow(/Timecode 9907.*Cue 2.*多次触发/);
});

it('不到一帧的差别不算挪动；控台上的时间按帧换算成毫秒', () => {
  const points = local().map(point => point.id === 'b' ? { ...point, atMs: 1010 } : point);
  const merged = mergeMa2SongConsoleEdits(binding, points, baseXml, show(baseXml, [['1', 0], ['2', 1001], ['3', 2033.4]]), 'remote');
  expect(merged.edits.moved).toEqual([{ id: 'c', atMs: 61 * 1000 / 30 }]);
});
