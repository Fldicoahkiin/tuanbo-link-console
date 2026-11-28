import { describe, expect, it } from 'vitest';
import { lightingDecisionSchema, lightingScoreSchema, stagePlanSchema, type RigPreview, type StageInventory, type LightingScore, type StagePlan, type StageRow } from '@tb/schema';
import { alignedRigSteps, compileLightingScore, scoreDimmerCues } from './lighting-score';
import { setStageDrawingArea, stageDrawingArea } from './ma2-stage';

function row(ids: number[], y: number): StageRow {
  return {
    name: '后排',
    unit: 'relative',
    checked: true,
    fixtures: ids.map((id, x) => ({ id, position: { x, y, z: 0 }, rotation: null, source: 'row' })),
  };
}
const plan: StagePlan = {
  version: 1,
  audience: 'bottom',
  rows: [row([14, 15, 16, 17, 18, 20, 19, 21, 22, 23, 24, 25], 0)],
};
const score: LightingScore = {
  brief: '从左到右，再两翼向中间',
  rows: [14],
  bpm: 120,
  level: 35,
  phrases: [
    { movement: 'sweepRight', beats: 1, repeat: 1 },
    { movement: 'inward', beats: 1, repeat: 1 },
  ],
};
describe('按现场排位编排调光', () => {
  it('单灯拍点只包含真实亮度变化，单独参加收黑的灯在指定步之前沿用原亮度', () => {
    const cues = scoreDimmerCues({
      fixtures: [14, 50], level: 35, durationMs: 1667, firstDimmerCue: { 50: 3 },
      steps: [
        { lit: [14], holdMs: 556, phrase: 0 }, { lit: [14], holdMs: 555, phrase: 0 },
        { lit: [], holdMs: 556, phrase: 1 }, { lit: [], holdMs: 0, phrase: -1 },
      ],
    });
    expect(cues.map(({ cue, atMs, levels }) => [cue, atMs, [...levels]])).toEqual([
      [1, 0, [[14, 35]]], [2, 556, []], [3, 1111, [[14, 0], [50, 0]]], [4, 1667, []],
    ]);
  });
  it('分别记住两张 Layout 的台口方向，移除一张后另一张仍能编排', () => {
    const front = { unit: 'relative' as const, layoutView: 3, frontLeft: { x: 0, y: 0 },
      frontRight: { x: 2, y: 0 }, backPoint: { x: 1, y: 2 } };
    const mirrored = { ...front, layoutView: 4, frontLeft: front.frontRight, frontRight: front.frontLeft };
    const original = { ...plan, audience: null, area: front, rows: [
      { ...row([1, 2], 1), layoutView: 3 }, { ...row([3, 4], 2), layoutView: 4 },
    ] };
    const saved = stagePlanSchema.parse(setStageDrawingArea(original, mirrored, mirrored));
    const chase: LightingScore = { ...score, rows: [1, 3], phrases: [score.phrases[0]!] };
    expect(compileLightingScore(saved, chase).steps.map(s => s.lit)).toEqual([[1, 4], [2, 3], []]);
    expect(stageDrawingArea(saved, { unit: 'm' })).toBeUndefined();
    expect(stagePlanSchema.safeParse({ ...saved, otherAreas: [mirrored] }).success).toBe(false);
    expect(setStageDrawingArea(saved, mirrored)).toEqual(original);
    expect(() => compileLightingScore(original, chase)).toThrow();
  });
  it('同位灯的现场决定仅适用于该段、同一组灯及同一排内次序', () => {
    const group = row([14, 18, 16, 15, 19], 1);
    const stage = { ...plan, rows: [{ ...group, fixtures: group.fixtures.map((f, i) =>
      ({ ...f, position: { ...f.position, x: [4, 2.0004, 2, 2.0002, 0][i]! } })) }] };
    const first = { ...score.phrases[0]!, orderedTies: [[18, 16, 15]] };
    const compile = (phrases: LightingScore['phrases']) => compileLightingScore(stage, { ...score, phrases });
    expect(compile([first]).steps.map(s => s.lit)).toEqual([[19], [18], [16], [15], [14], []]);
    expect(compile([{ ...first, movement: 'inward' }]).steps.map(s => s.lit)).toEqual([[19, 14], [18, 15], [16], []]);
    expect(() => compile([first, score.phrases[1]!])).toThrow('第 2 段');
    expect(() => compile([{ ...first, orderedTies: [[18, 16]] }])).toThrow('重叠');
    expect(() => compile([{ ...first, orderedTies: [[15, 16, 18]] }])).toThrow('重叠');
    const chain = { ...plan, rows: [{ ...group, fixtures: group.fixtures.map((f, i) =>
      ({ ...f, position: { ...f.position, x: [4, 2.0016, 2.0008, 2, 0][i]! } })) }] };
    expect(() => compileLightingScore(chain, { ...score, phrases: [first] })).toThrow('排内顺序与图纸方向不一致');
    expect(lightingScoreSchema.safeParse({ ...score, phrases: [{ ...first, orderedTies: [[18, 16], [16, 15]] }] }).success).toBe(false);
    expect(lightingDecisionSchema.safeParse({ kind: 'arrangement', phrases: [first], bpm: 120, level: 35 }).success).toBe(false);
  });
  it('米制灯位只改高度时保留左右追逐，横向跨过一毫米时按新位置编排', () => {
    const group = row([14, 15], 0);
    const chase = { ...score, phrases: [score.phrases[0]!] };
    const steps = (x: number, z: number) => compileLightingScore({ ...plan, rows: [{
      ...group, unit: 'm', fixtures: group.fixtures.map((lamp, i) => ({
        ...lamp, position: i ? { x: 3, y: 1.5, z: 0.22 } : { x, y: 2.2, z },
      })),
    }] }, chase).steps.map(step => step.lit);
    expect(steps(2.999, 0.22)).toEqual([[14], [15], []]);
    expect(steps(2.999, 1.22)).toEqual([[14], [15], []]);
    expect(() => steps(3, 1.22)).toThrow('左右重叠');
    expect(steps(3.001, 1.22)).toEqual([[15], [14], []]);
  });
  it('写回时再次核对这段动作指定的整排台数', () => {
    const asked: LightingScore = { ...score, rows: [32], phrases: [
      { row: 1, rowCriteria: { count: 6, mount: 'floor' }, movement: 'rowOrder', beats: 1, repeat: 1 },
    ] };
    const run = (ids: number[]) => compileLightingScore({ ...plan, rows: [{ ...row(ids, 1), mount: 'floor' }] }, asked);
    expect(run([32, 33, 34, 35, 36, 37]).steps).toHaveLength(7);
    expect(() => run([32, 33, 34, 35, 36])).toThrow('一排 6 台灯');
  });
  it('安装位置或前后关系改变时重新核实原动作的选排依据，撤销后可沿用原编排', () => {
    const front: StageRow = { ...row([14, 20], 1), mount: 'floor', unit: 'm' };
    const back: StageRow = { ...row([17, 19], 3), mount: 'floor', unit: 'm' };
    const selected: LightingScore = { ...score, rows: [14, 17], phrases: [
      { row: 1, rowCriteria: { mount: 'floor', depth: 'nearest' }, movement: 'rowOrder', beats: 1, repeat: 1 },
    ] };
    const compile = (a: StageRow, b: StageRow) => compileLightingScore({ ...plan, rows: [a, b] }, selected);
    const original = compile(front, back);
    expect(() => compile({ ...front, mount: 'flown' }, back)).toThrow('安装记录是顶挂');
    expect(() => compile(front, { ...back, fixtures: row([17, 19], 0).fixtures })).toThrow('更靠近观众');
    expect(compile({ ...front, name: '场地新排名' }, back)).toEqual(original);
    expect(compile(front, back).steps.map(s => s.lit)).toEqual([[14], [20], []]);
    const manual = { ...selected, phrases: [{ ...selected.phrases[0]!, rowCriteria: undefined }] };
    expect(compileLightingScore({ ...plan, rows: [{ ...front, mount: 'flown' }, back] }, manual)).toEqual(original);
  });
  it('斜台口方向上两排首尾等深时不指定近排，挪开后才能按远近排灯', () => {
    const snake = row([32, 37], 1.5), beam = row([38, 47], 2.4);
    const place = (r: StageRow, halfWidth: number, shift: number): StageRow => ({ ...r, unit: 'm', mount: 'floor',
      fixtures: r.fixtures.map((f, i) => ({ ...f, position: { ...f.position, x: i ? halfWidth : -halfWidth, y: f.position.y + shift } })) });
    const area = { unit: 'm' as const, frontLeft: { x: -3.3, y: -0.327 }, frontRight: { x: 3.3, y: 0.573 }, backPoint: { x: 0, y: 5 } };
    const run = (shift: number, depth: 'nearest' | 'farthest', target: number) => compileLightingScore(
      { ...plan, area, rows: [place(snake, 3, shift), place(beam, 3.6, 0)] },
      { ...score, rows: [32, 38], phrases: [{ movement: 'together', beats: 1, repeat: 1, row: target, rowCriteria: { depth } }] });
    for (const [depth, target] of [['nearest', 1], ['farthest', 2]] as const) {
      expect(() => run(0, depth, target)).toThrow();
      expect(() => run(-0.0005, depth, target)).toThrow();
      expect(run(-0.2, depth, target).steps[0]?.lit).toEqual(target === 1 ? [32, 37] : [38, 47]);
    }
  });
  it('米制图能区分相隔一毫米的排，同一张二维 Layout 按自己的坐标单位比较', () => {
    const nearest: LightingScore = { ...score, rows: [32, 38], phrases: [
      { movement: 'together', row: 1, rowCriteria: { depth: 'nearest' }, beats: 1, repeat: 1 },
    ] };
    const run = (unit: StageRow['unit'], gap: number) => compileLightingScore({ ...plan,
      rows: [row([32, 37], 32), row([38, 47], 32 + gap)].map(r => ({ ...r, unit, ...(unit === 'relative' && { layoutView: 3 }) })),
    }, nearest);
    expect(run('m', 0.001).steps[0]?.lit).toEqual([32, 37]);
    expect(() => run('m', 0.0005)).toThrow('纵深范围');
    expect(run('relative', 0.0005).steps[0]?.lit).toEqual([32, 37]);
  });
  it('排内倒序按每排当前的灯号顺序回走，短排走完后熄灭', () => {
    const source = { ...plan, audience: null, rows: [row([20, 19, 21], 0), row([8, 3], 4)] };
    const compiled = compileLightingScore(source, { ...score, rows: [20, 8], phrases: [
      { movement: 'reverseRowOrder', beats: 0.5, repeat: 2 },
    ] });
    expect(compiled.steps.map(s => s.lit)).toEqual([[21, 3], [19, 8], [20], [21, 3], [19, 8], [20], []]);
    expect(compiled.durationMs).toBe(1500);
    expect(source.rows[0]?.fixtures.map(f => f.id)).toEqual([20, 19, 21]);
  });
  it('未选观众侧仍可按确认顺序、整排或逐排编排；只有左右动作需要方向', () => {
    const source = { ...plan, audience: null, rows: [row([7, 3], 4), row([11, 10], 2)] };
    const result = compileLightingScore(source, { ...score, rows: [7, 11], phrases: [
      { movement: 'rowOrder', beats: 1, repeat: 1 },
      { movement: 'alternateRows', beats: 1, repeat: 1 },
      { movement: 'together', beats: 1, repeat: 1 },
      { movement: 'dark', beats: 0, repeat: 1 },
    ] });
    expect(result.steps.map(s => s.lit)).toEqual([[7, 11], [3, 10], [7, 3], [11, 10], [7, 3, 11, 10], []]);
    for (const movement of ['sweepRight', 'sweepLeft', 'inward', 'outward'] as const)
      expect(() => compileLightingScore(source, { ...score, rows: [7], phrases: [{ movement, beats: 1, repeat: 1 }] })).toThrow('左右方向待确认');
  });
  it('最后收黑立即结束；指定黑场拍数时，控台计时到保持结束', () => {
    const on = { movement: 'together', beats: 2, repeat: 1 } as const;
    const ending = (beats: 0 | 4) => compileLightingScore(plan, { ...score, phrases: [on, { movement: 'dark', beats, repeat: 1 }] });
    expect(ending(0).steps.map((step) => step.holdMs)).toEqual([1000, 0]);
    const held = ending(4);
    expect(held.steps.slice(1)).toEqual([{ lit: [], holdMs: 2000, phrase: 1 }, { lit: [], holdMs: 0, phrase: -1 }]);
    expect(held.durationMs).toBe(3000);
    expect(() => compileLightingScore(plan, { ...score, phrases: [{ movement: 'dark', beats: 0, repeat: 1 }, on] })).toThrow('最后');
  });
  it('即时收黑可以占第 512 步，定时黑场还需要一个结束拍点', () => {
    const full = { ...plan, rows: [row(Array.from({ length: 511 }, (_, i) => i + 1), 0)] };
    const chase = { movement: 'rowOrder', beats: 0.25, repeat: 1 } as const;
    const end = { movement: 'dark', beats: 0, repeat: 1 } as const;
    expect(compileLightingScore(full, { ...score, rows: [1], phrases: [chase, end] }).steps.length).toBe(512);
    expect(() => compileLightingScore(full, { ...score, rows: [1], phrases: [chase, { ...end, beats: 1 }] })).toThrow('512');
  });
  it('只编地排时，前后动作和结尾收黑都只占用实际参与的灯具', () => {
    const source = {...plan,rows:[row([1,2],4),row([32,33],1),row([38,39],2)]};
    const selection = {...score,rows:[1,32,38]};
    const phrases: LightingScore['phrases'] = [
      {row:2,movement:'sweepRight',beats:1,repeat:1},
      {row:3,movement:'inward',beats:1,repeat:1},
    ];
    const ground = compileLightingScore(source,{...selection,phrases});
    expect(ground.fixtures).toEqual([32,33,38,39]);
    expect(ground.steps.map((s)=>s.lit)).toEqual([[32],[33],[38,39],[]]);
    const all = compileLightingScore(source,{...selection,phrases:[...phrases,{movement:'dark',beats:1,repeat:1}]});
    expect(all.fixtures).toEqual([1,2,32,33,38,39]);
    expect(all.firstDimmerCue).toEqual({1:4,2:4});
    const narrow = compileLightingScore(source,{...selection,phrases:[...phrases,{movement:'dark',row:'used',beats:4,repeat:1}]});
    expect(narrow.fixtures).toEqual(ground.fixtures);
    expect(narrow.steps.slice(-2).map((s) => [s.lit, s.holdMs])).toEqual([[[],2000],[[],0]]);
    expect(() => compileLightingScore(source,{...selection,phrases:[{movement:'rowOrder',row:'used',beats:1,repeat:1}]})).toThrow('仅收黑动作');
  });
  it('137 BPM 的长追逐每个点都落在对应拍点，毫秒取整不逐步累积', () => {
    const actual = compileLightingScore(plan, {
      ...score,
      bpm: 137,
      phrases: [{ movement: 'rowOrder', beats: 0.25, repeat: 4 }],
    });
    let atMs = 0;
    for (const [index, step] of actual.steps.entries()) {
      expect(atMs).toBe(Math.round((index * 15000) / 137));
      atMs += step.holdMs;
    }
    expect(actual.durationMs).toBe(Math.round((48 * 15000) / 137));
  });
  it('在未测米数和表演区未知时仍使用排内真实灯号，每拍半秒，结尾收黑', () => {
    const actual = compileLightingScore(plan, score);
    expect(actual.steps).toHaveLength(19);
    expect(actual.steps.slice(5, 7).map((s) => s.lit)).toEqual([[20], [19]]);
    expect(actual.steps.slice(12).map((s) => s.lit)).toEqual([
      [14, 25],
      [15, 24],
      [16, 23],
      [17, 22],
      [18, 21],
      [20, 19],
      [],
    ]);
    expect(actual.durationMs).toBe(9000);
    expect(compileLightingScore({ ...plan, audience: 'top' }, score).steps[0]!.lit).toEqual([25]);
  });
  it('不同长度的排逐排交替，收光的奇数中灯只出现一次', () => {
    const second = row([40, 41, 42], 1),
      short = { ...plan, rows: [plan.rows[0]!, second] };
    expect(
      compileLightingScore(short, {
        ...score,
        rows: [14, 40],
        phrases: [{ movement: 'alternateRows', beats: 0.5, repeat: 2 }],
      }).steps.map((s) => s.lit.length),
    ).toEqual([12, 3, 12, 3, 0]);
    expect(
      compileLightingScore(short, {
        ...score,
        rows: [40],
        phrases: [{ movement: 'outward', beats: 2, repeat: 1 }],
      }).steps.map((s) => s.lit),
    ).toEqual([[41], [40, 42], []]);
  });
  it('两张 Layout 的原点和方向独立，表演区只影响操作员标记的那张图', () => {
    const area = {
      unit: 'relative' as const,
      layoutView: 7,
      frontLeft: { x: 1, y: 0 },
      frontRight: { x: 0, y: 0 },
      backPoint: { x: 0, y: -1 },
    };
    const venue = {
      ...plan,
      area,
      rows: [
        { ...plan.rows[0]!, layoutView: 7 },
        { ...row([50, 51], 0), layoutView: 9 },
      ],
    };
    const result = compileLightingScore(venue, {
      ...score,
      rows: [14, 50],
      phrases: [{ movement: 'sweepRight', beats: 1, repeat: 1 }],
    });
    expect(result.steps[0]!.lit).toEqual([25, 50]);
    const withoutSide = { ...venue, audience: null };
    expect(compileLightingScore(withoutSide, score).steps[0]!.lit).toEqual([25]);
    expect(() => compileLightingScore(withoutSide, { ...score, rows: [50] })).toThrow('左右方向待确认');
    expect(() => compileLightingScore({ ...plan, audience: null, area: { ...area, layoutView: undefined } }, score)).toThrow('左右方向待确认');
  });
  it('排位撤回、左右重叠或缺少第二排会说明原因', () => {
    expect(() => compileLightingScore({ ...plan, rows: [{ ...plan.rows[0]!, checked: false }] }, score)).toThrow(
      '确认',
    );
    expect(() => compileLightingScore({ ...plan, audience: 'left' }, score)).toThrow('重叠');
    expect(() =>
      compileLightingScore(plan, { ...score, phrases: [{ movement: 'alternateRows', beats: 1, repeat: 1 }] }),
    ).toThrow('至少两排');
  });
  it('只有操作员采用并且每台灯均有对应预置值时才附加光束方向', () => {
    const venue = { ...plan, rows: [{ ...row([14, 15], 0), focusPreset: 7 }] };
    const preset = { number: 7, name: '中心', channels: [14, 15].map((id) => ({ id, attribute: 'TILT' as const, value: 50 })) };
    const inventory = { fixtures: [14, 15].map((id) => ({id, type: '条灯', name: '', instances: 1, patches: [], position: null,
      rotation: null, positionAxes: [{ attribute: 'TILT' as const }] })), candidates: [], warnings: [], presets: [preset] };
    expect(compileLightingScore(venue, score, inventory).focus).toBeUndefined();
    const picked = { ...score, useFocusPresets: true as const };
    expect(compileLightingScore(venue, picked, inventory).focus).toHaveLength(2);
    const mixed = { ...venue, rows: [...venue.rows, row([40, 41], 1)] };
    const scoped = { ...picked, rows: [14, 40], phrases: picked.phrases.map((p) => ({ ...p, row: 1 })) };
    expect(compileLightingScore(mixed, scoped, inventory).focus?.map((f) => f.id)).toEqual([14, 15]);
    const withBlackout = compileLightingScore(mixed, { ...scoped, phrases: [
      ...scoped.phrases, { row: 2, movement: 'dark', repeat: 1, beats: 1 },
    ] }, inventory);
    expect(withBlackout.fixtures).toEqual([14, 15, 40, 41]);
    expect(withBlackout.focus?.map((f) => f.id)).toEqual([14, 15]);
    expect(() => compileLightingScore(mixed, { ...scoped, phrases: picked.phrases }, inventory)).toThrow('落点');
    expect(() =>
      compileLightingScore(venue, picked, { ...inventory, presets: [{ ...preset, channels: preset.channels.slice(1) }] }),
    ).toThrow('缺少');
  });
  it('用户选择后排在前，逐段指定的排位按同一顺序解析，其他选中排当步熄灯', () => {
    const second = { ...row([40, 41], 1), name: '前排' };
    const venue = { ...plan, rows: [second, plan.rows[0]!] };
    const refs = {
      ...score,
      rows: [14, 40],
      phrases: [
        { movement: 'together' as const, row: 2, repeat: 1, beats: 1 as const },
        { movement: 'inward' as const, row: 1, repeat: 1, beats: 1 as const },
      ],
    };
    const result = compileLightingScore(venue, refs);
    expect(result.steps.slice(0, 2).map((s) => s.lit)).toEqual([
      [40, 41],
      [14, 25],
    ]);
    expect(() => compileLightingScore(venue, { ...refs, phrases: [{ ...refs.phrases[0]!, row: 3 }] })).toThrow('灯排');
  });
});

describe('当前 Show 的灯组对齐', () => {
  const inventory: StageInventory = { fixtures: [], presets: [], warnings: [], candidates: [] };
  for (const [name, xs] of [['光束', [-4, -2, 0, 2, 4]], ['响尾蛇', [3, 0, -3]]] as const) {
    const ids = xs.map(x => {
      const id = inventory.fixtures.length + 1;
      inventory.fixtures.push({ id, name, type: name, position: { x, y: name === '光束' ? 0 : 2, z: 1 },
        rotation: null, instances: 1, patches: [] });
      return id;
    });
    inventory.candidates.push({ ids, name, source: 'group' });
  }
  const input: RigPreview = { token: '964cc8fc-b694-4889-99a1-1d815157727c', audience: 'bottom',
    groups: ['group-0', 'group-1'].map(key => ({ key, order: 'model' })), movement: 'inward', level: 30, bpm: 120, beats: 0.5 };
  it('两组灯号方向相反、台数不同，左右追逐与两翼收束仍同拍开始、同拍结束', () => {
    expect(alignedRigSteps(inventory, input)).toEqual([[1,5,8,6], [2,4,8,6], [3,7]]);
    const right = alignedRigSteps(inventory, { ...input, movement: 'sweepRight' });
    expect(right).toEqual([[1,8], [2,8], [3,7], [4,7], [5,6]]);
    expect(alignedRigSteps(inventory, { ...input, movement: 'sweepRight', audience: 'top' })[0]).toEqual([5,6]);
  });
  it('按空间列隔灯交替、相邻双列追逐，重拍与整组交替可直接使用没有坐标的灯', () => {
    expect(alignedRigSteps(inventory, { ...input, movement: 'oddEven' })).toEqual([[1,3,5,8,6], [2,4,7]]);
    expect(alignedRigSteps(inventory, { ...input, movement: 'pairedChase' })).toEqual([[1,2,8,7], [3,4,8,7], [5,6]]);
    const missing = { ...inventory, fixtures: inventory.fixtures.map(f => ({ ...f, position: null })) };
    expect(alignedRigSteps(missing, { ...input, movement: 'pulse' })).toEqual([[1,2,3,4,5,6,7,8], []]);
    expect(alignedRigSteps(missing, { ...input, movement: 'alternateRows' })).toEqual([[1,2,3,4,5], [6,7,8]]);
  });
  it('跨组镜像按共同中线同时点亮，同一组重复选入会指出具体灯号', () => {
    expect(alignedRigSteps(inventory, { ...input, movement: 'matrix' })).toEqual([[1,5],[6,8],[2,4],[3,7]]);
    expect(() => alignedRigSteps(inventory, { ...input, groups: [input.groups[0]!, input.groups[0]!] })).toThrow('灯号 1');
  });
  it('没有灯位时要求操作员确认清单方向，跨组镜像必须能从坐标找对侧', () => {
    const missing = { ...inventory, fixtures: inventory.fixtures.map(f => ({ ...f, position: null })) };
    expect(() => alignedRigSteps(missing, input)).toThrow('灯号 1');
    expect(alignedRigSteps(missing, { ...input, movement: 'sweepRight',
      groups: [{key: 'group-0', order: 'group'}, {key: 'group-1', order: 'reverse'}] })[0]).toEqual([1,8]);
    const manual: RigPreview = { ...input, groups: [{ key: 'group-0', order: 'manual', columns: '5+3 1 2+4' }] };
    expect(alignedRigSteps(missing, manual)).toEqual([[5,3,2,4], [1]]);
    expect(() => alignedRigSteps(missing, { ...manual, groups: [{ key: 'group-0', order: 'manual', columns: '5 3 1 2 3' }] })).toThrow('每台只填一次');
    const skewed = { ...inventory, fixtures: inventory.fixtures.map(f => f.id === 2 ? { ...f, position: { x: -1, y: 0, z: 1 } } : f) };
    expect(() => alignedRigSteps(skewed, { ...input, movement: 'matrix' })).toThrow('没有对应灯位');
  });
});
