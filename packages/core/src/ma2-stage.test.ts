import { describe, expect, it } from 'vitest';
import { stagePlanSchema, type StageFixture, type StageInventory } from '@tb/schema';
import {
  audienceStageEnds,
  editStageFixturePosition,
  editStageFixturePositions,
  groupStagePlacements,
  lightingBriefRows,
  reconcileStageDraft,
  remainingStageRows,
  stageRowSelection,
  addStageSelection,
  resolveStageLine,
  stageMetricPlacements,
  stageRotationEdits,
  stageOrderAdjustments,
  reorderStageRow,
  newStageRowOverlap,
  sameStageInstallation,
  stageFocusChoices,
  stagePresetChannels,
  measuredStageEnds,
  stageAreaFrame,
  placeStageLine,
  stageLineFromKnownEnds,
  shiftedStageRig,
  stageOverlapWithOtherRig,
  replaceStageRow,
  sameStagePoint,
  stageCandidates,
  stageWriteTargets,
  usableStageIds,
} from './ma2-stage';

it('只从尚未分排的 Stage 灯号选择代表灯，同一灯体只抽查和沿用一次', () => {
  const r = stagePlanSchema.parse({ version: 1, audience: null, rows: [{ name: '已保留', unit: 'm', checked: true,
    fixtures: [{ id: 3, position: { x: 2, y: 1, z: 3 }, rotation: null, source: 'show' }] }] });
  expect(remainingStageRows([
    { source: 'group', name: '旧组', ids: [1, 2, 3, 4] }, { source: 'stage', name: '前', ids: [1, 2, 3, 4] },
    { source: 'stage', name: '侧', ids: [4, 5, 5] }, { source: 'stage', name: '已用', ids: [3] },
  ], r.rows)).toEqual([{ name: '前', ids: [1, 2, 4], representative: 2 }, { name: '侧', ids: [5], representative: 5 }]);
});

const pos = (x: number, y: number, z: number) => ({ x, y, z });
function lamp(id: number): StageFixture {
  return {
    id,
    name: 'H' + id,
    type: 'Wash',
    instances: 38,
    patches: ['1'],
    position: pos(0, 0, 0),
    rotation: pos(0, 0, -180),
  };
}
const inventory: StageInventory = {
  fixtures: Array.from({ length: 12 }, (_, i) => lamp(i + 1)),
  candidates: [],
  presets: [],
  warnings: [],
};
describe('现场 Show 灯位', () => {
  it('从一排拆出几台时沿用已核对的走灯顺序，跨排或未经确认时沿用选灯顺序', () => {
    const row = { name: '地排', mount: 'floor', family: 'beam', unit: 'relative', checked: true,
      fixtures: placeStageLine([1, 3, 2, 4], pos(0, 0, 0), pos(1, 0, 0), inventory) };
    const plan = stagePlanSchema.parse({ version: 1, rows: [row], audience: null });
    const parent = plan.rows[0];
    const classification = { mount: 'floor', family: 'beam' };
    expect(stageRowSelection(plan, [2, 3])).toEqual({ order: [3, 2], classification, existing: undefined });
    expect(stageRowSelection(plan, [4, 2, 1, 3])).toEqual({ order: [1, 3, 2, 4], classification, existing: parent });
    expect(stageRowSelection(plan, [4, 5, 2])).toEqual({ order: [4, 5, 2], classification: undefined, existing: undefined });
    const pending = { ...plan, rows: plan.rows.map(r => ({ ...r, checked: false })) };
    expect(stageRowSelection(pending, [2, 3])).toEqual({ order: [2, 3], classification: undefined, existing: undefined });
  });
  it('整排加选沿用两排分别确认的顺序，半选再补全时每台只出现一次', () => {
    const plan = stagePlanSchema.parse({ version: 1, audience: null, rows: [[2, 1, 3], [6, 4, 5]].map((ids, i) => ({
      name: '排' + ids[0], unit: 'm', checked: true, mount: 'floor', family: i ? 'rattlesnake' : 'beam',
      fixtures: placeStageLine(ids, pos(0, 1, 2), pos(3, 1, 2), inventory),
    })) });
    expect(addStageSelection(plan, [1, 2, 3], [4, 5, 6])).toEqual([2, 1, 3, 6, 4, 5]);
    expect(addStageSelection(plan, [6, 4, 5], [3, 2, 1])).toEqual([6, 4, 5, 2, 1, 3]);
    expect(addStageSelection(plan, [8, 4, 1, 6], [4, 5, 6])).toEqual([8, 6, 4, 5, 1]);
    expect(addStageSelection(plan, [2, 1, 3, 6, 4, 5], [5])).toEqual([2, 1, 3, 6, 4, 5]);
    expect(stageRowSelection(plan, [1, 4]).classification).toEqual({ mount: 'floor', family: undefined });
    expect(stageRowSelection(plan, [1, 4, 8]).classification).toBeUndefined();
  });
  it('复用斜吊架时沿真实长度错开，保留两端高差，辨认其他灯排的重合点', () => {
    const ends: [ReturnType<typeof pos>, ReturnType<typeof pos>] = [pos(2, 3, 4), pos(2, 7, 7)];
    expect(shiftedStageRig(ends, 6, 2.5)).toEqual([pos(2, 5, 7.5), pos(2, 9, 10.5)]);
    expect(shiftedStageRig(ends, 4, -2.5)).toEqual([pos(2, 1, 2.5), pos(2, 5, 5.5)]);
    const fixtures = placeStageLine([1, 2], ...ends, inventory);
    const occupied = new Map(fixtures.map(f => [f.id, f]));
    expect(stageOverlapWithOtherRig(fixtures, occupied)).toBeNull();
    expect(stageOverlapWithOtherRig([{...fixtures[0]!, id:3}], occupied)).toEqual([3,1]);
    expect(stageOverlapWithOtherRig([{...fixtures[0]!, id:3, position:pos(2,3,4.01)}], occupied)).toBeNull();
  });
  it('按整排原始次序和两端的高度计算缺位，筛掉的灯仍占一个间距', () => {
    const plan = stagePlanSchema.parse({version:1, audience:null, rows:[]});
    const order = [1, 3, 6, 2, 5];
    const fixtures = inventory.fixtures.map(f => ({...f, position: f.id === 1 ? pos(4,8,6) : f.id === 5 ? pos(-4,0,2) : null}));
    const positions = stageMetricPlacements(plan, fixtures);
    const source = { ...inventory, fixtures };
    const result = stageLineFromKnownEnds(order, [2,3], positions, source);
    expect(result?.spacing).toBe(3);
    expect(result?.missing.map(f => [f.id,f.position,f.source])).toEqual([[3,pos(2,6,5),'row'],[2,pos(-2,2,3),'row']]);
    expect(stageLineFromKnownEnds(order, order, positions, source)?.fixtures[0]).toBe(positions.get(1));
    expect(stageLineFromKnownEnds(order, [1,5], positions, source)).toBeNull();
    expect(stageLineFromKnownEnds(order, [9], positions, source)).toBeNull();
    positions.set(6,{...positions.get(1)!,id:6,position:pos(0,3,4)});
    expect(stageLineFromKnownEnds(order, [2,3], positions, source)).toBeNull();
    positions.delete(5);
    expect(stageLineFromKnownEnds(order, [2,3], positions, source)).toBeNull();
  });
  it('给编灯模型的前后范围按台口或观众侧投影，相对灯排只在对应图纸内有前后依据', () => {
    const fixture = { id: 1, position: pos(2, 4, 7), rotation: null, source: 'row' };
    const plan = stagePlanSchema.parse({version: 1, audience: 'right',
      area: { unit: 'relative', layoutView: 2, frontLeft: {x: 0,y: 6}, frontRight: {x: 3,y: 6}, backPoint: {x: 1,y: 1} },
      rows: [{name: 'A', unit:'m', mount:'flown', checked:true, fixtures:[fixture]},
        {name:'B', unit:'relative', layoutView:2, checked:true, fixtures:[{...fixture,id:2}]},
        {name:'C', unit:'relative', checked:true, fixtures:[{...fixture,id:3}]}] });
    expect(lightingBriefRows(plan,plan.rows)).toEqual([
      { name:'A', count:1, mount:'flown', depth:{frame:'m',min:-2,max:-2} },
      { name:'B', count:1, depth:{frame:'layout-2',min:2,max:2} }, {name:'C',count:1},
    ]);
    expect(lightingBriefRows({...plan, audience:null},plan.rows)[0]?.depth).toBeUndefined();
  });
  it('整排旋转只改指定轴，保留逐灯位置和其余朝向，缺少原角时整批等待', () => {
    const fixtures = [lamp(1), lamp(2)].map((f,i) => ({ ...f, position: pos(i,2,0.3), rotation: pos(0,i*10,45*i) }));
    const plan = stagePlanSchema.parse({ version: 1, audience: 'bottom', rows: [] });
    const metric = stageMetricPlacements(plan, fixtures, new Set([1,2]));
    const rotated = stageRotationEdits(fixtures, metric, { x: 180 });
    expect(rotated.edits.map(e=>[e.source,e.position,e.rotation])).toEqual([
      ['show',pos(0,2,0.3),pos(180,0,0)],['show',pos(1,2,0.3),pos(180,10,45)],
    ]);
    expect(stageRotationEdits(fixtures, metric, { x: 360 }).edits).toHaveLength(0);
    metric.set(2,{ ...metric.get(2)!, rotation: null });
    const incomplete = stageRotationEdits(fixtures, metric, { x: 180 });
    expect(incomplete.edits).toHaveLength(0);
    expect(incomplete.reason).toContain('灯号 2');
    expect(stageRotationEdits(fixtures, metric, pos(180,0,0)).edits).toHaveLength(2);
  });
  it('重开旧草图时，以灯体安装点更新来自 Show 的旧像素坐标，保留手调、校准和相对位置', () => {
    const actual = [1,2,3,4].map((id)=>({...lamp(id), position:pos(id,1,5),rotation:pos(0,0,45)}));
    const rows = actual.map((f)=>({
      name: '排'+f.id, unit:f.id===4?'relative':'m', checked:true, siteChecked:true, focusPreset:3,
      fixtures:[{ id:f.id, position:pos(-4.465,4.175,5.3), rotation:pos(90,0,0),
        source: f.id===1?'show':f.id===2?'manual':f.id===3?'calibrated':'layout',
        rotationSource: f.id===1?'show':f.id===3?'calibrated':'manual' }],
    }));
    const draft=stagePlanSchema.parse({version:1,audience:'bottom',rows});
    const channels=actual.map((f)=>({id:f.id,attribute:'TILT' as const,value:40}));
    const source={...inventory, fixtures:actual.map(f=>({...f,positionAxes:[{attribute:'TILT' as const}]})),
      presets:[{number:3,name:'原落点',channels}]};
    const next=reconcileStageDraft(draft,source);
    expect(next.review).toEqual([1]);
    expect(next.plan.rows[0]).toMatchObject({
      checked:false,siteChecked:false,fixtures:[{id:1,position:actual[0]!.position,rotation:actual[0]!.rotation}],
    });
    expect(next.plan.rows[0]?.focusPreset).toBeUndefined();
    expect(next.plan.rows.slice(1)).toEqual(draft.rows.slice(1));
    expect(draft.rows[0]!.checked).toBe(true);
    expect(reconcileStageDraft(next.plan,source).review).toEqual([]);
    const partial=reconcileStageDraft(next.plan,{...source,presets:[{...source.presets[0]!,channels:channels.filter(c=>c.id!==2)}]});
    expect(partial.focusReview).toHaveLength(1);
    expect(partial.plan.rows[1]).toMatchObject({checked:true,siteChecked:true, fixtures:draft.rows[1]!.fixtures});
    expect(partial.plan.rows[1]!.focusPreset).toBeUndefined();
    expect(()=>reconcileStageDraft(draft, {...source,fixtures:source.fixtures.slice(1)})).toThrow('灯号 1');
  });
  it('绝对坐标可在观众方向未知时同步。分出地排保留原安装朝向，未核实的其余灯仍待确认', () => {
    const old = inventory.fixtures
      .slice(0, 3)
      .map((f) => ({ id: f.id, position: pos(f.id, 0, 6), rotation: f.rotation, source: 'show' as const }));
    const input = stagePlanSchema.parse({
      version: 1,
      audience: null,
      rows: [{ name: '原排', unit: 'm', checked: false, fixtures: old }],
    });
    const plan = editStageFixturePositions(
      input,
      [3, 1].map((id) => ({
        fixture: inventory.fixtures[id - 1]!,
        unit: 'm',
        position: pos(id, 2, 0.3),
      })),
      { name: '地排 · 光束', mount: 'floor' },
    );
    expect(plan.rows.map((r) => [r.name, r.checked, r.mount, r.fixtures.map((f) => f.id)])).toEqual([
      ['原排', false, undefined, [2]],
      ['地排 · 光束', true, 'floor', [3, 1]],
    ]);
    expect(stageWriteTargets(plan, inventory)).toEqual(plan.rows[1]!.fixtures);
    expect(plan.rows[1]!.fixtures[0]?.rotation).toEqual(inventory.fixtures[2]!.rotation);
    expect(input.rows[0]!.fixtures).toHaveLength(3);
  });
  it('整排改名、分层或改选灯顺序保留原预置和排次，移动灯位或跨排重新组合后重新确认落点', () => {
    const lamps = [1, 2, 3].map((id) => ({ ...lamp(id), position: pos(id, 0, 0.2) }));
    const edits = lamps.map((fixture) => ({ fixture, unit: 'm' as const, position: fixture.position, source: 'show' as const }));
    const plan = stagePlanSchema.parse({ version: 1, audience: null, rows: [
      { name: '第一排', mount: 'floor', unit: 'm', checked: true, siteChecked: true, focusPreset: 6,
        fixtures: edits.slice(0, 2).map(({ fixture, position, source }) => ({ id: fixture.id, rotation: fixture.rotation, position, source })) },
      { name: '侧灯', unit: 'm', checked: true, fixtures: [{ id: 3, position: lamps[2]!.position, rotation: lamps[2]!.rotation, source: 'show' }] },
    ] });
    const positions = stageMetricPlacements(plan, lamps);
    const renamed = groupStagePlacements(plan, [1, 2], '地排', positions);
    expect(renamed.rows.map((r) => r.name)).toEqual(['地排', '侧灯']);
    expect(renamed.rows[0]).toMatchObject({ mount: 'floor', siteChecked: true, focusPreset: 6 });
    const reclassified = groupStagePlacements(renamed, [1, 2], { name: '架 A', mount: 'flown' }, positions);
    expect(reclassified.rows[0]).toMatchObject({ mount: 'flown', focusPreset: 6, siteChecked: false });
    const beam = groupStagePlacements(plan, [1, 2], { name: '架乙', mount: 'floor', family: 'beam' }, positions);
    expect(beam.rows[0]).toMatchObject({ family: 'beam', siteChecked: false, focusPreset: 6 });
    expect(groupStagePlacements(beam, [1, 2], '灯排二', positions).rows[0]?.family).toBe('beam');
    const unclassified = groupStagePlacements(beam, [1, 2], { name: '架 A' }, positions);
    expect(unclassified.rows[0]?.mount).toBeUndefined();
    expect(unclassified.rows[0]?.family).toBeUndefined();
    expect(unclassified.rows[0]?.fixtures).toEqual(plan.rows[0]?.fixtures);
    const reversed = groupStagePlacements(renamed, [2, 1], '反向', positions);
    expect(reversed.rows[0]).toMatchObject({ mount: 'floor', siteChecked: false, focusPreset: 6 });
    const tagged = editStageFixturePositions(plan, edits.slice(0, 2), { name: '待分层' });
    expect(tagged.rows[0]).toMatchObject({ name: '待分层', focusPreset: 6, siteChecked: false });
    expect(tagged.rows[0]?.mount).toBeUndefined();
    const split = editStageFixturePositions(plan, [edits[1]!], { name: '中心右' });
    expect(split.rows.map(r => [r.name, r.focusPreset])).toEqual([['第一排', 6], ['侧灯', undefined], ['中心右', 6]]);
    const rotated = editStageFixturePositions(plan, [{ ...edits[1]!, rotation: pos(0, 5, -180) }], { name: '转向' });
    expect(rotated.rows.find(r => r.name === '转向')?.focusPreset).toBeUndefined();
    const unmeasured = editStageFixturePositions(plan, [{ ...edits[1]!, unit: 'relative' }], { name: '另画' });
    expect(unmeasured.rows.find(r => r.name === '另画')?.focusPreset).toBeUndefined();
    const moved = editStageFixturePositions(plan, [edits[0]!, { ...edits[1]!, position: pos(2, 1, 0.2) }], { name: '新位置' });
    expect(moved.rows[0]?.name).toBe('新位置');
    expect(moved.rows[0]?.focusPreset).toBeUndefined();
    const combined = groupStagePlacements(plan, [1, 3], '新排', positions);
    expect(combined.rows.find((r) => r.name === '新排')?.focusPreset).toBeUndefined();
  });
  it('单灯修正后认同一排，采用所选顺序、单灯坐标和朝向。重估整排可明确放弃原修正', () => {
    const lamps = [1, 2, 3].map((id) => ({ ...lamp(id), position: pos(id, 1, 6) }));
    const empty = stagePlanSchema.parse({ version: 1, audience: 'bottom', rows: [] });
    const edited = editStageFixturePosition(empty, lamps[1]!, 'm', pos(2.25, 1.1, 6.2));
    const positions = stageMetricPlacements(edited, lamps);
    const grouped = groupStagePlacements(edited, [3, 2, 1], '后排', positions);
    expect(grouped.rows).toHaveLength(1);
    expect(grouped.rows[0]?.fixtures.map((f) => [f.id, f.position.z, f.source])).toEqual([
      [3, 6, 'show'],
      [2, 6.2, 'manual'],
      [1, 6, 'show'],
    ]);
    const estimate = placeStageLine([1, 2, 3], pos(-4, 5, 6), pos(4, 5, 6), { ...inventory, fixtures: lamps });
    const retained = resolveStageLine(edited, { unit: 'm' }, estimate, new Map(), true, null);
    expect(retained.fixtures[1]).toMatchObject({
      position: pos(2.25, 1.1, 6.2),
      rotation: lamps[1]!.rotation,
      source: 'manual',
    });
    expect(retained.incompatible).toEqual([]);
    expect(resolveStageLine(edited, { unit: 'relative' }, estimate, new Map(), true, null).incompatible).toEqual([2]);
    const relative = editStageFixturePosition(edited, lamps[1]!, 'relative', pos(0.5, 0.5, 0));
    expect(() => groupStagePlacements(relative, [1, 2, 3], '后排', stageMetricPlacements(relative, lamps))).toThrow(
      '灯号 2',
    );
    expect(resolveStageLine(edited, { unit: 'm' }, estimate, new Map(), false, null).fixtures[1]?.position).toEqual(
      pos(0, 5, 6),
    );
    const rotated = stagePlanSchema.parse({
      ...grouped,
      rows: grouped.rows.map((row) => ({
        ...row,
        fixtures: row.fixtures.map((f) =>
          f.id === 1 ? { ...f, rotation: pos(90, 0, 45), rotationSource: 'manual' } : f,
        ),
      })),
    });
    const nudged = pos(2.2501, 1.1, 6.2);
    const adjusted = resolveStageLine(
      rotated,
      { unit: 'm' },
      estimate,
      new Map([[2, { position: nudged, source: 'manual' }]]),
      true,
      rotated.rows[0]!,
    );
    expect(adjusted.fixtures[0]).toMatchObject({ rotation: pos(90, 0, 45), rotationSource: 'manual' });
    expect(adjusted.fixtures[1]?.position).toEqual(nudged);
  });
  it('重新打开灯排调整顺序，现场修正跟灯号，Layout 和整排估算跟位置', () => {
    const before = [1, 2, 3, 4];
    const adjustments = new Map([
      [1, { position: pos(-2.4, 5, 6.4), source: 'manual' as const }],
      [2, { position: pos(-1, 5, 6), source: 'row' as const }],
      [3, { position: pos(1, 5, 6), source: 'layout' as const }],
      [4, { position: pos(2, 5, 6), source: 'show' as const }],
    ]);
    const { positions, reordered } = stageOrderAdjustments(before, [2, 1, 4, 3], adjustments);
    expect(reordered).toBe(true);
    expect([...positions]).toEqual([
      [1, adjustments.get(1)],
      [4, adjustments.get(4)],
    ]);
    const exchanged = stageOrderAdjustments(before, [1, 3, 2, 4], adjustments);
    expect(exchanged.positions.get(2)).toBe(adjustments.get(3));
    expect(exchanged.positions.get(3)).toBe(adjustments.get(2));
    const split = stageOrderAdjustments(before, [2, 3], adjustments);
    expect(split.reordered).toBe(false);
    expect(split.positions.get(2)).toBe(adjustments.get(2));
  });
  it('只改选灯顺序保留原安装记录，重排时识别新产生的重叠', () => {
    const fixtures = [32, 33, 34].map((id) => ({
      id, position: pos(id, 1, 0.22), rotation: pos(id, 0, 0), source: 'manual' as const,
    }));
    const row = { name: '响尾蛇', unit: 'm' as const, fixtures, focusPreset: 2, checked: true, siteChecked: true };
    const changed = reorderStageRow(row, [33, 32, 34])!;
    expect(changed.fixtures).toEqual([fixtures[1], fixtures[0], fixtures[2]]);
    expect(sameStageInstallation(row, changed)).toBe(true);
    const beam = { ...row, name: '光束', fixtures: [{ ...fixtures[0]!, id: 38 }] };
    const edited = replaceStageRow({ version: 1, audience: 'bottom', rows: [row, beam] }, changed, 32);
    expect(edited.rows).toEqual([changed, beam]);
    expect(changed).toMatchObject({ focusPreset: 2, siteChecked: false });
    expect(reorderStageRow(row, [33, 33, 34])).toBeUndefined();
    const subset = reorderStageRow(row, [34, 33])!;
    const split = replaceStageRow({ version: 1, audience: null, rows: [row, beam] }, subset, 32);
    expect(split.rows).toEqual([subset, { ...row, name: '单灯 32', fixtures: [fixtures[0]] }, beam]);
    expect(subset).toMatchObject({ fixtures: [fixtures[2], fixtures[1]], focusPreset: 2 });
    expect(reorderStageRow(row, [34, 99])).toBeUndefined();
    expect(reorderStageRow(row, [])).toBeUndefined();
    expect(newStageRowOverlap(row, changed.fixtures)).toBeUndefined();
    const overlapped = changed.fixtures.map((f) => f.id === 33 ? { ...f, position: fixtures[0]!.position } : f);
    expect(sameStageInstallation(row, { ...changed, fixtures: overlapped })).toBe(false);
    expect(newStageRowOverlap(row, overlapped)).toEqual([33, 32]);
    expect(newStageRowOverlap({ ...row, fixtures: overlapped }, overlapped)).toBeUndefined();
  });
  it('位置预置按实际覆盖排序，重复轴只影响对应灯号，名称只能提示可能的中心', () => {
    const pan = (id: number) => ({ id, attribute: 'PAN' as const, value: 25 });
    const presets = [
      { number: 1, name: 'center_stage', channels: [pan(61), pan(61), pan(62)] },
      { number: 2, name: '侧翼', channels: [pan(61), pan(62)] },
      { number: 3, name: '中心雕塑', channels: [pan(61), pan(62)] },
      { number: 4, name: '舞台中央' },
    ];
    const source = { ...inventory, presets, fixtures: [61, 62].map((id) => ({ ...lamp(id), positionAxes: [{attribute: 'PAN' as const}] })) };
    const choices = stageFocusChoices(source, [62, 61]);
    expect(choices.map((p) => p.number)).toEqual([3, 2, 1, 4]);
    expect(choices[2]).toMatchObject({ usable: [62], complete: false, centerName: true });
    expect(choices[3]?.usable).toEqual([]);
    expect(() => stagePresetChannels(source, 1, [61, 62])).toThrow();
    expect(stagePresetChannels(source, 1, [62])).toHaveLength(1);
    const dual = { ...source, fixtures: [
      { ...lamp(61), positionAxes: [{attribute: 'PAN' as const}, {attribute: 'TILT' as const, instance: 3}] },
      source.fixtures[1]!,
    ] };
    const partial = stageFocusChoices(dual, [61, 62]).find((p) => p.number === 3);
    expect(partial?.usable).toEqual([62]);
    expect(partial?.reason).toContain('TILT');
    expect(() => stagePresetChannels(dual, 3, [61])).toThrow('第 3 个实例');
    expect(() => stagePresetChannels({ ...source, fixtures: [lamp(61)] }, 3, [61])).toThrow('灯型');
  });
  it('第一步改单灯保留灯序与朝向，更新已保存排位并重新核实落点', () => {
    const fixtures = [lamp(4), lamp(2)].map((f) => ({
      id: f.id,
      rotation: f.rotation,
      position: pos(f.id, 1, 6),
      source: 'show' as const,
    }));
    const plan = stagePlanSchema.parse({
      version: 1,
      audience: 'bottom',
      rows: [{ name: '后排', unit: 'm', checked: true, siteChecked: true, focusPreset: 6, fixtures }],
    });
      const unchanged = editStageFixturePosition(plan, lamp(4), 'm', fixtures[0]!.position);
      expect(unchanged.rows[0]).toMatchObject({ focusPreset: 6, siteChecked: true });
      const next = editStageFixturePosition(plan, lamp(4), 'm', pos(3, 2, 7));
    expect(next.rows).toHaveLength(1);
    expect(next.rows[0]).toMatchObject({ name: '后排', checked: true, siteChecked: false });
    expect(next.rows[0]?.focusPreset).toBeUndefined();
    expect(next.rows[0]?.fixtures).toEqual([{ ...fixtures[0], source: 'manual', position: pos(3, 2, 7) }, fixtures[1]]);
    const relative = editStageFixturePosition(plan, lamp(4), 'relative', pos(0.5, 0.2, 0), 3);
    expect(relative.rows.map((r) => [r.unit, r.fixtures.map((f) => f.id)])).toEqual([
      ['m', [2]],
      ['relative', [4]],
    ]);
    expect(stageWriteTargets(relative, inventory).map((f) => f.id)).toEqual([2]);
  });
  it('观众右手方向随台口改变，原点为台口中点', () => {
    expect(measuredStageEnds(audienceStageEnds('bottom'), 'bottom', 8, 5, 6, 0)).toEqual([pos(-4, 5, 6), pos(4, 5, 6)]);
    expect(measuredStageEnds(audienceStageEnds('left'), 'left', 8, 5, 6, 1)).toEqual([pos(5, 3, 6), pos(5, -5, 6)]);
  });
  it('表演区由台口和后界指定，米制灯排从该台口量距，相对范围只用于示意', () => {
    const area = {
      unit: 'm' as const,
      frontLeft: { x: 10, y: 4 },
      frontRight: { x: 10, y: 0 },
      backPoint: { x: 16, y: 1 },
    };
    expect(stageAreaFrame(area).center).toEqual({ x: 13, y: 2 });
    expect(measuredStageEnds(audienceStageEnds('bottom'), 'bottom', 4, 5, 6, 0, area, true)).toEqual([
      pos(15, 4, 6),
      pos(15, 0, 6),
    ]);
    expect(
      measuredStageEnds(audienceStageEnds('bottom'), 'bottom', 4, 5, 6, 0, { ...area, unit: 'relative' }, true),
    ).toEqual([pos(-2, 5, 6), pos(2, 5, 6)]);
    expect(
      stagePlanSchema.safeParse({ version: 1, audience: null, rows: [], area: { ...area, backPoint: area.frontLeft } })
        .success,
    ).toBe(false);
  });
  it('原点、重复位置留给认排，部分独立灯位可保留', () => {
    const f = inventory.fixtures.map((l) => ({ ...l, position: pos(l.id < 3 ? 0 : l.id < 5 ? 3 : l.id, 0, 0) }));
    expect([...usableStageIds(f)]).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
    expect(stageCandidates(inventory)[0]).toMatchObject({
      source: 'name',
      name: 'H',
      ids: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    });
  });
  it('中间交换两台，保留朝向和其余灯位', () => {
    const ids = [1, 2, 3, 4, 5, 7, 6, 8, 9, 10, 11, 12];
    const placed = placeStageLine(ids, pos(-4, 5, 6), pos(4, 5, 6), inventory);
    expect(placed[5]).toMatchObject({ id: 7, position: pos(-0.364, 5, 6), rotation: pos(0, 0, -180) });
    expect(placed[6]).toMatchObject({ id: 6, position: pos(0.364, 5, 6) });
    expect(placed.at(-1)?.position).toEqual(pos(4, 5, 6));
    const row = { name: '后排', checked: true, unit: 'm' as const, fixtures: placed };
    const plan = replaceStageRow(
      { version: 1, audience: 'bottom', rows: [row] },
      { ...row, name: '侧排', fixtures: [placed[2]!] },
    );
    expect(plan.rows.map((r) => r.fixtures.length)).toEqual([11, 1]);
    const edited = replaceStageRow(
      plan,
      { ...plan.rows[0]!, fixtures: plan.rows[0]!.fixtures.slice(2) },
      plan.rows[0]!.fixtures[0]!.id,
    );
    expect(edited.rows.map((r) => r.fixtures.length)).toEqual([9, 2, 1]);
    expect(edited.rows[1]?.fixtures).toEqual(plan.rows[0]!.fixtures.slice(0, 2));
    expect(stageWriteTargets(edited, inventory)).toHaveLength(12);
    expect(stageWriteTargets(plan, inventory)).toHaveLength(12);
    expect(() => stagePlanSchema.parse({ ...plan, rows: [row, row] })).toThrow();
    for (const r of [
      { ...row, checked: false },
      { ...row, unit: 'relative' as const },
    ])
      expect(() => stageWriteTargets({ ...plan, rows: [r] }, inventory)).toThrow();
    expect(sameStagePoint(pos(0, 0, 180), pos(0, 0, -180), true)).toBe(true);
  });
});
