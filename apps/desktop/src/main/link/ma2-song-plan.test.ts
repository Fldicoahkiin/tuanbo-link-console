import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ma2SongSyncRequestSchema, type Ma2SongSyncRequest } from '@tb/schema';
import { planMa2SongSync } from './ma2-song-plan';
import { editMa2SongSequence, emptyMa2SequenceXml, inspectMa2SequenceXml, inspectMa2CueData, ma2SequenceCueFingerprints } from './ma2-timecode-xml';

function request(): Ma2SongSyncRequest { return { network: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test' }, expectedSource: { show: 'test', generation: 'g', version: '3.7.0.5' }, projectId: randomUUID(), itemId: 'song', requestId: randomUUID(), settings: { layout: 1000, name: '歌曲', nextSequence: 9000, columns: 8 }, name: '歌曲', points: Array.from({ length: 40 }, (_, i) => ({ id: `point-${i}`, name: `段落 ${i + 1}`, atMs: i * 1000, cues: [] })) }; }
function linked() {
  const input = request(); const plan = planMa2SongSync(input, null);
  const xml = editMa2SongSequence(emptyMa2SequenceXml(9000, '3.7.0.5'), input.name, plan.changes.map(value => ({ ...value, sources: [] })), []);
  input.binding = { endpoint: '192.0.2.1:30000', show: 'test', layout: 1000, sequence: 9000, name: '歌曲', baselineXml: xml, points: plan.points };
  input.points = input.points.map((point, index) => ({ ...point, cues: [{ sequence: 9000, cue: plan.points[index]!.cue, delayMs: 0 }] }));
  return { input, xml };
}
it('当前节目修改同一序列里的原素材时分配独立 Cue，覆盖模式也保留原素材', () => {
  const { input, xml } = linked();
  input.writeMode = 'overwrite';
  const point = input.points[0]!;
  point.cues[0]!.valueEdits = [{ key: '1///0/44494d', before: 70, value: 19.45 }];
  const original = point.cues[0]!.cue;
  const plan = planMa2SongSync(input, xml);
  expect(plan.preservedSourceCues).toContain(original);
  expect(plan.deletions).not.toContain(original);
  expect(plan.points[0]!.cue).not.toBe(original);
  expect(plan.changes[0]).toMatchObject({ cue: plan.points[0]!.cue, refs: point.cues });
  input.binding!.points = plan.points;
  input.binding!.preservedSourceCues = plan.preservedSourceCues;
  point.cues = [{ sequence: 9000, cue: plan.points[0]!.cue, delayMs: 0 }];
  expect(planMa2SongSync(input, xml).deletions).not.toContain(original);
});
it('灯具属性复制与改名保留其他步，改名不清除本步灯光数据', () => {
  const source = readFileSync(new URL('./fixtures/ma2-cue-attributes-3.7.xml', import.meta.url), 'utf8');
  const { xml } = linked();
  const changed = editMa2SongSequence(xml, '歌曲', [{ cue: '3.000', name: '位置颜色', sources: [{ xml: source, cue: '1.000' }] }], []);
  expect(inspectMa2CueData(changed, 3)).toEqual(inspectMa2CueData(source, 1));
  const renamed = editMa2SongSequence(changed, '歌曲', [{ cue: '3.000', name: '新名称' }], []);
  expect(inspectMa2CueData(renamed, 3)).toEqual(inspectMa2CueData(source, 1));
  expect(ma2SequenceCueFingerprints(renamed).get('4.000')).toBe(ma2SequenceCueFingerprints(xml).get('4.000'));
});
it('40 个时间线点位生成同一序列的 40 个 Cue，保存后稳定且不重复创建', () => {
  const { input, xml } = linked(); const report = inspectMa2SequenceXml(xml).sequences[0]!;
  expect(report.cues).toHaveLength(40); expect(report.cues[39]).toMatchObject({ number: '40.000', name: 'DuanLuo 40' });
  const next = planMa2SongSync(input, xml); expect(next.changes).toEqual([]); expect(next.points).toEqual(input.binding?.points);
});
it('控台编灯和软件改名可以合并，名称变化不覆盖控台刚编的灯光', () => {
  const { input, xml } = linked();
  const source = readFileSync(new URL('./fixtures/ma2-cue-attributes-3.7.xml', import.meta.url), 'utf8');
  const remote = editMa2SongSequence(xml, '歌曲', [{ cue: '1.000', name: 'DuanLuo 1', sources: [{ xml: source, cue: '1.000' }] }], []);
  input.points[0]!.name = '电脑新名称';
  const plan = planMa2SongSync(input, remote);
  expect(plan.changes).toEqual([{ cue: '1.000', name: 'DianNaoXinMingCheng' }]);
  const merged = editMa2SongSequence(remote, plan.name, plan.changes, []);
  expect(inspectMa2CueData(merged, 1)).toEqual(inspectMa2CueData(source, 1));
});
it('控台改名和软件更换内容可以合并，内容指纹不误含名称', () => {
  const { input, xml } = linked();
  input.points[0]!.cues = [{ sequence: 2, cue: '1.000', delayMs: 0 }];
  const remote = editMa2SongSequence(xml, '歌曲', [{ cue: '1.000', name: '控台新名称' }], []);
  expect(planMa2SongSync(input, remote).changes).toEqual([{ cue: '1.000', name: '控台新名称', refs: input.points[0]!.cues }]);
});
it('软件重命名写出，控台重命名回读；两边都改同一个名称时以软件为准', () => {
  const { input, xml } = linked(); input.points[0]!.name = '电脑修改';
  expect(planMa2SongSync(input, xml).changes).toEqual([{ cue: '1.000', name: 'DianNaoXiuGai' }]);
  const remote = editMa2SongSequence(xml, '控台歌名', [{ cue: '1.000', name: '控台修改' }], []);
  expect(planMa2SongSync(input, remote)).toMatchObject({ name: '控台歌名', changes: [{ cue: '1.000', name: 'DianNaoXiuGai' }] });
  input.points[0]!.name = '段落 1'; expect(planMa2SongSync(input, remote)).toMatchObject({ name: '控台歌名', changes: [] });
});
it('软件删除的点位直接删除控台 Cue，不再等待核对清单', () => {
  const { input, xml } = linked(); input.points.shift();
  expect(planMa2SongSync(input, xml)).toMatchObject({ changes: [], deletions: ['1.000'] });
  // The console edited that Cue meanwhile: the timeline still decides.
  expect(planMa2SongSync(input, editMa2SongSequence(xml, '歌曲', [{ cue: '1.000', name: '新改' }], [])).deletions).toEqual(['1.000']);
});
it('3.3.4 的合并保留控台单独添加和编辑的 Cue，直接写入保留原步', () => {
  const { input, xml } = linked();
  input.expectedSource.version = '3.3.4.3';
  input.points = [];
  const originalNumbers = input.binding!.points.map(point => point.cue);
  const external = editMa2SongSequence(xml, input.name, [{ cue: '99.000', name: 'Operator', sources: [] }], []);
  expect(planMa2SongSync(input, external)).toMatchObject({ deletions: originalNumbers, changes: [] });
  expect(planMa2SongSync({ ...input, writeMode: 'direct' }, xml)).toMatchObject({ deletions: [], changes: [] });
  const empty = planMa2SongSync(input, xml).emptySequenceCue!;
  const parked = editMa2SongSequence(xml, input.name, [{ cue: empty, name: 'Empty', sources: [] }], originalNumbers);
  input.binding = { ...input.binding!, baselineXml: parked, points: [], emptySequenceCue: empty };
  expect(planMa2SongSync({ ...input, writeMode: 'overwrite' }, parked)).toMatchObject({ deletions: [], changes: [], emptySequenceCue: empty });
  const customized = editMa2SongSequence(parked, input.name, [{ cue: empty, name: 'Operator' }], []);
  input.points = [{ id: 'new', name: 'New', cues: [], atMs: 1000 }];
  expect(planMa2SongSync(input, customized).deletions).toEqual([]);
});
it('30 个 Cue 全删后重新添加 30 个，控台仍是 30 个 Cue，编号从 1 重新用起', () => {
  // 2026-10-24 现场：删掉重加后控台从 30 个变成 65 个。
  const { input, xml } = linked();
  const synced = { ...input, points: input.points.slice(0, 30), binding: { ...input.binding!, points: input.binding!.points.slice(0, 30), baselineXml: editMa2SongSequence(xml, '歌曲', [], Array.from({ length: 10 }, (_, i) => `${31 + i}.000`)) } };
  const remote = synced.binding.baselineXml;
  synced.points = Array.from({ length: 30 }, (_, i) => ({ id: `again-${i}`, name: `新段落 ${i + 1}`, atMs: i * 1000, cues: [{ sequence: 2, cue: String(i + 1), delayMs: 0 }] }));
  const plan = planMa2SongSync(synced, remote);
  expect(plan.points.map(point => point.cue)).toEqual(Array.from({ length: 30 }, (_, i) => `${i + 1}.000`));
  expect(plan.deletions).toHaveLength(30);
  expect(plan.changes).toHaveLength(30);
  const result = editMa2SongSequence(remote, plan.name, plan.changes.map(change => ({ ...change, sources: [] })), plan.deletions);
  expect(inspectMa2SequenceXml(result).sequences[0]!.cues).toHaveLength(30);
  // The next sync of the same timeline is a no-op.
  synced.binding = { ...synced.binding, baselineXml: result, points: plan.points };
  synced.points = synced.points.map((point, i) => ({ ...point, cues: [{ sequence: 9000, cue: plan.points[i]!.cue, delayMs: 0 }] }));
  expect(planMa2SongSync(synced, result)).toMatchObject({ changes: [], deletions: [] });
});
it('剪切后粘贴回来的点位仍指向原 Cue 时沿用该 Cue，不删除也不重写', () => {
  const { input, xml } = linked();
  const [first] = input.points.splice(0, 1);
  input.points.unshift({ ...first!, id: 'pasted' });
  expect(planMa2SongSync(input, xml)).toMatchObject({ changes: [], deletions: [] });
  expect(planMa2SongSync(input, xml).points[0]).toEqual({ id: 'pasted', cue: '1.000' });
});
it('控台删掉的 Cue 和整条序列按上次确认的内容重建；延迟组合不能静默压平，控台新增 Cue 保留原时间未猜测', () => {
  const { input, xml } = linked();
  const missing = planMa2SongSync(input, editMa2SongSequence(xml, '歌曲', [], ['1.000']));
  expect(missing.restored).toEqual(['1.000']);
  expect(missing.changes).toEqual([{ cue: '1.000', name: 'DuanLuo 1', refs: input.points[0]!.cues, restore: true }]);
  const gone = planMa2SongSync(input, null);
  expect(gone.restored).toHaveLength(40); expect(gone.deletions).toEqual([]);
  expect(gone.changes.every(change => change.restore)).toBe(true);
  input.points[0]!.cues[0]!.delayMs = 100; expect(() => planMa2SongSync(input, xml)).toThrow('带有延迟');
  input.points[0]!.cues[0]!.delayMs = 0;
  const added = editMa2SongSequence(xml, '歌曲', [{cue:'41.000',name:'控台新建',sources:[]}],[]);
  expect(planMa2SongSync(input, added)).toMatchObject({ changes: [], deletions: [] });
  expect(inspectMa2SequenceXml(added).sequences[0]?.cues).toHaveLength(41);
  input.points.push({ id: 'adopted', name: '控台新建', atMs: 41000, cues: [{ sequence: 9000, cue: '41', delayMs: 0 }] });
  const adopted = planMa2SongSync(input, added);
  expect(adopted.points.at(-1)).toEqual({ id: 'adopted', cue: '41.000' });
  expect(adopted.changes).toEqual([]);
});
it('native Import 的节点顺序与空默认时间不影响内容指纹，实际 timing 修改仍可检测', () => {
  const base = '<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA" major_vers="3" minor_vers="7" stream_vers="0"><Sequ index="0"><Cue index="1" name="原名"><Number number="1" sub_number="0"/><CuePart index="0" name="原名"/><CueDatas><CueData><Channel fixture_id="1" attribute_name="DIM"/><Value>70</Value></CueData></CueDatas></Cue></Sequ></MA>';
  const native = base.replace('<CuePart index="0" name="原名"/>', '').replace('</CueDatas>', '</CueDatas><CuePart index="0" name="新名"><CuePartPresetTiming><PresetTiming/><PresetTiming/></CuePartPresetTiming></CuePart>');
  expect(ma2SequenceCueFingerprints(base, false)).toEqual(ma2SequenceCueFingerprints(native, false));
  expect(ma2SequenceCueFingerprints(base)).not.toEqual(ma2SequenceCueFingerprints(native));
  expect(ma2SequenceCueFingerprints(native.replace('<PresetTiming/>', '<PresetTiming fade="2"/>'), false)).not.toEqual(ma2SequenceCueFingerprints(base, false));
});
it('删除中间步后内部index连续，显示Cue编号与名称保持原对应关系', () => {
  const { xml } = linked();
  const edited = editMa2SongSequence(xml, '歌曲', [], ['3.000']);
  const cues = inspectMa2SequenceXml(edited).sequences[0]!.cues;
  expect(cues[2]).toMatchObject({ index: 3, number: '4.000', name: 'DuanLuo 4' });
  expect(cues.at(-1)).toMatchObject({ index: 39, number: '40.000', name: 'DuanLuo 40' });
});
it('已绑定歌曲清空时删除全部 Cue，保留空序列；未绑定空曲不能新建', () => {
  const { input, xml } = linked(); input.points = [];
  expect(ma2SongSyncRequestSchema.parse(input).points).toEqual([]);
  const cleared = planMa2SongSync(input, xml);
  expect(cleared.deletions).toHaveLength(40); expect(cleared.points).toEqual([]);
  const empty = editMa2SongSequence(xml, input.name, [], cleared.deletions);
  expect(inspectMa2SequenceXml(empty).sequences[0]).toMatchObject({ number: 9000, name: '歌曲', cues: [] });
  expect(ma2SongSyncRequestSchema.safeParse({ ...input, binding: undefined }).success).toBe(false);
});

describe('写入方式（2026-11-04 用户可选）', () => {
  it('合并：控台上加的 Cue、改的名字和重新存的灯都保留', () => {
    const { input, xml } = linked();
    const source = readFileSync(new URL('./fixtures/ma2-cue-attributes-3.7.xml', import.meta.url), 'utf8');
    const remote = editMa2SongSequence(xml, '控台歌名', [{ cue: '41.000', name: '控台新建', sources: [] }, { cue: '2.000', name: '控台改名' }, { cue: '3.000', name: 'DuanLuo 3', sources: [{ xml: source, cue: '1.000' }] }], []);
    expect(planMa2SongSync({ ...input, writeMode: 'merge' }, remote)).toMatchObject({ name: '控台歌名', changes: [], deletions: [] });
  });

  it('覆盖：控台序列只留时间线上的 Cue，名字和内容按联动台写回', () => {
    const { input, xml } = linked();
    const source = readFileSync(new URL('./fixtures/ma2-cue-attributes-3.7.xml', import.meta.url), 'utf8');
    const remote = editMa2SongSequence(xml, '控台歌名', [{ cue: '41.000', name: '控台新建', sources: [] }, { cue: '2.000', name: '控台改名' }, { cue: '3.000', name: 'DuanLuo 3', sources: [{ xml: source, cue: '1.000' }] }], []);
    const plan = planMa2SongSync({ ...input, writeMode: 'overwrite' }, remote);
    expect(plan.name).toBe('GeQu');
    expect(plan.deletions).toEqual(['41.000']);
    expect(plan.changes).toEqual([
      { cue: '2.000', name: 'DuanLuo 2' },
      // The point names its own Cue, so its content comes back from the last confirmed snapshot.
      { cue: '3.000', name: 'DuanLuo 3', refs: input.points[2]!.cues, restore: true }
    ]);
    // Written back, the next sync has nothing left to do.
    const written = editMa2SongSequence(xml, plan.name, [], []);
    expect(planMa2SongSync({ ...input, writeMode: 'overwrite', binding: { ...input.binding!, baselineXml: written } }, written)).toMatchObject({ changes: [], deletions: [] });
  });

  it('直接写入：联动台删掉的点，控台上的 Cue 不删，编号也不给新点用', () => {
    const { input, xml } = linked();
    input.points.shift();
    input.points.push({ id: 'new', name: '新加', atMs: 50_000, cues: [{ sequence: 2, cue: '5', delayMs: 0 }] });
    const merged = planMa2SongSync({ ...input, writeMode: 'merge' }, xml);
    expect(merged.deletions).toEqual(['1.000']);
    const direct = planMa2SongSync({ ...input, writeMode: 'direct' }, xml);
    expect(direct.deletions).toEqual([]);
    expect(direct.points.at(-1)).toEqual({ id: 'new', cue: '41.000' });
    expect(direct.changes).toEqual([{ cue: '41.000', name: 'XinJia', refs: [{ sequence: 2, cue: '5', delayMs: 0 }] }]);
    // The Cue left behind stays on the next sync too.
    const result = editMa2SongSequence(xml, direct.name, direct.changes.map(change => ({ ...change, sources: [] })), []);
    const next = { ...input, writeMode: 'direct' as const, binding: { ...input.binding!, baselineXml: result, points: direct.points },
      points: input.points.map((point, index) => ({ ...point, cues: [{ sequence: 9000, cue: direct.points[index]!.cue, delayMs: 0 }] })) };
    expect(planMa2SongSync(next, result)).toMatchObject({ changes: [], deletions: [] });
    expect(planMa2SongSync({ ...next, writeMode: 'overwrite' }, result).deletions).toEqual(['1.000']);
  });
});
