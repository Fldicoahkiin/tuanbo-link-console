import {
  lightingFamilyNames,
  lightingScoreSchema,
  type LightingPhrase,
  type LightingBrief,
  type LightingScore,
  type StagePlan,
  type StageRow,
  type StagePositionChannel,
  type StageInventory,
} from '@tb/schema';
import { audienceStageEnds, lightingBriefRows, stageAreaForRow, stageAreaFrame, stagePresetChannels } from './ma2-stage';

export class StageScoreFocusError extends Error {
  constructor(readonly row: StageRow) {
    super('请到「位置预置与校准」确认「' + row.name + '」的落点，或取消使用位置预置，只编排亮灭。');
  }
}

export const movementNames: Record<LightingPhrase['movement'], string> = {
  sweepRight: '从观众左向右',
  sweepLeft: '从观众右向左',
  rowOrder: '按排内顺序',
  reverseRowOrder: '按排内倒序',
  inward: '两翼向中间',
  outward: '中间向两翼',
  alternateRows: '逐排交替',
  together: '选中灯排全亮',
  dark: '选中灯排收黑',
};
export type LightingStep = { lit: number[]; holdMs: number; phrase: number };
export type ScoreFocus = StagePositionChannel & { preset: number };
export type CompiledLightingScore = {
  fixtures: number[];
  steps: LightingStep[];
  level: number;
  durationMs: number;
  focus?: ScoreFocus[];
  firstDimmerCue?: Record<number, number>;
};

/** Undefined leaves this dimmer under its existing playback until the specified Cue. */
export function scoreDimmerLevel(score: CompiledLightingScore, lit: ReadonlySet<number>, cue: number, id: number) {
  if (cue < (score.firstDimmerCue?.[id] ?? 1)) return undefined;
  return lit.has(id) ? score.level : 0;
}

/** Changes stored in each native Cue. Other dimmers keep their preceding level. */
export function scoreDimmerCues(score: CompiledLightingScore) {
  const previous = new Map<number, number>();
  let elapsed = 0;
  return score.steps.map((step, index) => {
    const cue = index + 1;
    const atMs = elapsed;
    elapsed += step.holdMs;
    const lit = new Set(step.lit);
    const levels = new Map<number, number>();
    for (const id of score.fixtures) {
      const level = scoreDimmerLevel(score, lit, cue, id);
      if (level === undefined || previous.get(id) === level) continue;
      levels.set(id, level);
      previous.set(id, level);
    }
    return { cue, atMs, levels };
  });
}

function displayRowName(value: string) {
  const chars = Array.from(value);
  return '「' + (chars.length <= 24 ? value : chars.slice(0, 24).join('') + '…') + '」';
}

/** Compare depth only across one drawing. A side picker can resolve only a drawing without its own directed frame. */
export function depthRowCandidates(criteria: NonNullable<LightingPhrase['rowCriteria']>, rows: LightingBrief['rows'], direction: 'known' | 'unknown') {
  if (!criteria.depth) return [];
  const pool = rows.map((row, i) => ({ row, number: i + 1 }))
    .filter(({ row }) => (!criteria.mount || !row.mount || row.mount === criteria.mount) &&
      (!criteria.family || !row.family || row.family === criteria.family));
  const frameOf = (row: LightingBrief['rows'][number]) => direction === 'known' ? row.depth?.frame : row.undirectedFrame;
  const frame = pool[0] && frameOf(pool[0].row);
  if (!frame || pool.some(({ row }) => frameOf(row) !== frame || (criteria.mount && !row.mount) || (criteria.family && !row.family))) return [];
  return pool.filter(({ row }) => criteria.count === undefined || row.count === criteria.count).map(entry => entry.number);
}

type RowDepth = NonNullable<LightingBrief['rows'][number]['depth']>;

function separatedAlongAxis(lower: number, upper: number, resolution: number) {
  const gap = upper - lower;
  const rounding = 8 * Number.EPSILON * Math.max(1, Math.abs(lower), Math.abs(upper));
  return gap > rounding && gap + rounding >= resolution;
}

/** Only disjoint projected ranges can rank whole rows. A console position is recorded to a millimetre. */
function nearer(a: RowDepth, b: RowDepth) {
  return a.frame === b.frame && separatedAlongAxis(a.max, b.min, a.frame === 'm' ? 0.001 : 0);
}

/** Validate the physical requirement again before writing the saved actions. */
export function lightingRowMismatch(
  criteria: NonNullable<LightingPhrase['rowCriteria']>, rows: LightingBrief['rows'], target: LightingPhrase['row'],
) {
  const addressed = typeof target === 'number' ? rows.filter((_row, i) => i + 1 === target) : rows;
  const { mount, depth, count, family } = criteria;
  if (family && (!addressed.length || addressed.some(row => row.family !== family)))
    return '这段动作指定了' + lightingFamilyNames[family] + '灯排。请核对所选灯排的安装记录，或按完整排名编排。';
  if (count !== undefined) {
    const scope = mount === 'floor' ? '地排' : mount === 'flown' ? '顶挂排' : '灯排';
    const pool = rows.filter(row => (!mount || row.mount === mount) && (!family || row.family === family));
    if (pool.length && !pool.some(row => row.count === count)) {
      const sizes = [...new Set(pool.map(row => row.count))].sort((a, b) => a - b);
      return '要求使用一排 ' + count + ' 台灯，当前选中的' + scope + '有 ' + sizes.slice(0, 8).join('、') +
        (sizes.length > 8 ? ' 等台数' : ' 台') + '。请核对台数或调整选排。';
    }
    if (addressed.length !== 1 || addressed[0]!.count !== count) {
      const selected = addressed.length === 1 ? displayRowName(addressed[0]!.name) + '有 ' + addressed[0]!.count + ' 台。' : '';
      return '要求使用一排 ' + count + ' 台灯。' + selected + '请核对台数或直接指定灯排名。';
    }
  }
  const first = mount && addressed.find(row => row.mount !== mount);
  if (first) {
    const recorded = first.mount ? '的安装记录是' + (first.mount === 'floor' ? '地排' : '顶挂') : '还没有安装位置记录';
    return '这段动作指定了' + (mount === 'floor' ? '地排' : '顶挂') + '，' + displayRowName(first.name) + recorded + '。请到「灯位编辑」核实，或直接按完整组名编排。';
  }
  if (!depth) return;
  const row = addressed.length === 1 ? addressed[0] : undefined;
  const targetDepth = row?.depth;
  const others = rows.filter(other => row !== other && (!mount || !other.mount || other.mount === mount) &&
    (!family || !other.family || other.family === family));
  const precedes = depth === 'nearest' ? nearer : (a: RowDepth, b: RowDepth) => nearer(b, a);
  const beyond = targetDepth && others.find(other => (!mount || other.mount === mount) && (!family || other.family === family) &&
    other.depth && precedes(other.depth, targetDepth));
  if (row && beyond)
    return displayRowName(beyond.name) + '比' + displayRowName(row.name) + (depth === 'nearest' ? '更靠近观众' : '离观众更远') + '。请核对观众侧或选用的灯排。';
  const unresolved = targetDepth && others.find(other => !other.depth || !precedes(targetDepth, other.depth));
  if (row && targetDepth && unresolved?.depth?.frame === targetDepth.frame && !precedes(unresolved.depth, targetDepth))
    return displayRowName(row.name) + '与' + displayRowName(unresolved.name) + '的纵深范围重叠或太接近，无法区分整排的远近。请核对台口方向和灯位，或按排名选灯。';
  if (!targetDepth || unresolved) {
    return '还无法从当前图纸区分哪一排离观众最近或最远。请确认观众侧和同一张图上的灯位，或改用灯排名称。';
  }
}

export class StageScoreDirectionError extends Error {
  constructor(message: string, readonly needsAudience = true,
    readonly overlap?: { row: number; fixtures: number[]; phraseIndex: number; canUseRowOrder: boolean }) {
    super(message);
  }
}

export class StageScoreDepthError extends StageScoreDirectionError {
  constructor(mismatch: string, needsAudience: boolean, readonly phraseIndex: number, readonly comparedRows: number[]) {
    super(mismatch, needsAudience);
  }
}

function rightAxis(row: StageRow, plan: StagePlan) {
  const area = stageAreaForRow(plan, row);
  if (area) return stageAreaFrame(area);
  if (!plan.audience)
    throw new StageScoreDirectionError('「' + row.name + '」的左右方向待确认。请选择这张图的观众侧，或改用「按排内顺序」。');
  const [a, b] = audienceStageEnds(plan.audience);
  return { rightX: b.x - a.x, rightY: b.y - a.y };
}
function audienceOrder(row: StageRow, plan: StagePlan, phrase: LightingPhrase, phraseIndex: number): number[] {
  const axis = rightAxis(row, plan);
  const sorted = row.fixtures
    .map((f, index) => ({ id: f.id, index, x: f.position.x * axis.rightX + f.position.y * axis.rightY }))
    .sort((a, b) => a.x - b.x);
  const allowed = new Set(phrase.orderedTies?.map(ids => ids.join(',')));
  const result: number[] = [];
  for (let first = 0; first < sorted.length;) {
    let end = first + 1;
    while (end < sorted.length && !separatedAlongAxis(sorted[end - 1]!.x, sorted[end]!.x, 0.001)) end++;
    if (end === first + 1) result.push(sorted[first]!.id);
    else {
      const group = sorted.slice(first, end).sort((a, b) => a.index - b.index);
      const fixtures = group.map(f => f.id);
      // A chain of close projections can span a distinguishable distance end to end.
      let furthest = -Infinity;
      const canUseRowOrder = group.every(f => {
        furthest = Math.max(furthest, f.x);
        return !separatedAlongAxis(f.x, furthest, 0.001);
      });
      if (!canUseRowOrder || !allowed.has(fixtures.join(','))) {
        const hasArea = Boolean(stageAreaForRow(plan, row));
        const ids = fixtures.slice(0, 6).join('、') + (fixtures.length > 6 ? ' 等 ' + fixtures.length + ' 台灯' : ' 号');
        const reason = '第 ' + (phraseIndex + 1) + ' 段「' + row.name + '」的 ' + ids + '从观众方向看左右重叠。请核对灯位和' +
          (hasArea ? '台口方向' : '观众侧') +
          (canUseRowOrder ? '，或确认同位灯的先后顺序。' : '。其中部分灯仍能区分左右，排内顺序与图纸方向不一致。');
        throw new StageScoreDirectionError(reason, !hasArea, { row: row.fixtures[0]!.id, fixtures, phraseIndex, canUseRowOrder });
      }
      result.push(...fixtures);
    }
    first = end;
  }
  return result;
}
/** A column can contain several lamps at different heights on the same side of the stage. */
function movementColumns(columns: number[][], movement: 'inward' | 'outward' | 'sweepRight' | 'sweepLeft') {
  if (movement === 'sweepRight') return columns;
  if (movement === 'sweepLeft') return [...columns].reverse();
  const pairs = columns.slice(0, Math.ceil(columns.length / 2)).map((left, i) => {
    const opposite = columns.length - 1 - i;
    return opposite === i ? left : [...left, ...columns[opposite]!];
  });
  return movement === 'inward' ? pairs : pairs.reverse();
}

export function liveRigGroups(inventory: StageInventory) {
  const groups = inventory.candidates.flatMap((candidate, i) => candidate.source === 'group'
    ? [{ key: candidate.group ? 'pool-' + candidate.group : 'group-' + i,
      name: candidate.group && candidate.name !== 'Group ' + candidate.group ? 'Group ' + candidate.group + ' · ' + candidate.name : candidate.name,
      ids: candidate.ids }] : []);
  const types = new Map<string, number[]>();
  for (const fixture of inventory.fixtures) {
    const type = fixture.type || fixture.name || '未命名灯型';
    const ids = types.get(type) ?? [];
    ids.push(fixture.id);
    types.set(type, ids);
  }
  return [...groups, ...Array.from(types, ([type, ids]) => ({ key: 'type-' + type, name: '灯型 · ' + type, ids }))];
}

export function rigColumns(inventory: StageInventory, ids: number[], order: import('@tb/schema').RigPreview['groups'][number]['order'],
  audience: import('@tb/schema').RigPreview['audience'], columnsText = '') {
  if (order === 'manual') {
    const text = columnsText.trim();
    const columns = text.split(/[\s,，、]+/).map(column => column.split('+').map(id => /^\d+$/.test(id) ? Number(id) : NaN));
    const members = columns.flat(), known = new Set(ids);
    if (members.length !== ids.length || new Set(members).size !== members.length || members.some(id => !known.has(id)))
      throw new Error('请从左到右填全本组灯号，每台只填一次。同一列的灯号用 + 相连。');
    return columns;
  }
  if (order !== 'model') return (order === 'reverse' ? [...ids].reverse() : ids).map(id => [id]);
  const [a, b] = audienceStageEnds(audience);
  const fixtures = new Map(inventory.fixtures.map(f => [f.id, f]));
  const points = ids.map(id => {
    const p = fixtures.get(id)?.position;
    if (!p) throw new Error('灯号 ' + id + ' 缺少坐标，请在 MA 3D 摆好后重新读取，或确认灯号顺序。');
    return { id, p, x: p.x * (b.x - a.x) + p.y * (b.y - a.y) };
  }).sort((l, r) => l.x - r.x);
  const locations = new Set<string>();
  const columns: number[][] = [];
  let previous = -Infinity;
  for (const { id, x, p } of points) {
    const location = [p.x, p.y, p.z].map(v => Math.round(v * 1000)).join('/');
    if (locations.has(location)) throw new Error('灯号 ' + id + ' 与其他灯位重叠，请在 MA 3D 调整，或确认灯号顺序。');
    locations.add(location);
    if (x - previous >= 0.001) { columns.push([]); previous = x; }
    columns[columns.length - 1]!.push(id);
  }
  return columns;
}

export function alignedRigSteps(inventory: StageInventory, input: import('@tb/schema').RigPreview) {
  const available = new Map(liveRigGroups(inventory).map(g => [g.key, g]));
  const selected = new Set<number>();
  const rows = input.groups.map(({ key, order, columns }) => {
    const group = available.get(key);
    if (!group) throw new Error('灯组有变化，请重新读取当前 Show。');
    for (const id of group.ids) {
      if (selected.has(id)) throw new Error('选中的组都包含灯号 ' + id + '，请只选其中一组。');
      selected.add(id);
    }
    // Whole-group intensity has no spatial dependency.
    if (input.movement === 'pulse' || input.movement === 'alternateRows') return [group.ids];
    return rigColumns(inventory, group.ids, order, input.audience, columns);
  });
  if (input.movement === 'pulse') return [[...selected], []];
  if (input.movement === 'oddEven') {
    const sides = [0, 1].map(side => rows.flatMap(row => row.filter((_, i) => i % 2 === side).flat()));
    if (!sides[1]!.length) throw new Error('隔灯交替需要一组里至少有两列灯。');
    return sides;
  }
  if (input.movement === 'matrix') {
    if (input.groups.some(g => g.order !== 'model')) throw new Error('跨组镜像需要 MA 3D 里的实际坐标。');
    const [left, right] = audienceStageEnds(input.audience);
    const points = inventory.fixtures.filter(f => selected.has(f.id)).map(f => ({
      id: f.id, x: f.position!.x * (right.x - left.x) + f.position!.y * (right.y - left.y),
    }));
    const xs = points.map(p => p.x);
    const center = (Math.min(...xs) + Math.max(...xs)) / 2;
    const byRadius = points.map(p => ({ ...p, radius: Math.abs(p.x - center) })).sort((a, b) => b.radius - a.radius);
    const bands: typeof byRadius[] = [];
    for (const point of byRadius) {
      const band = bands.at(-1);
      if (band && band[0]!.radius - point.radius <= 0.05) band.push(point);
      else bands.push([point]);
    }
    return bands.map(band => {
      if (band[0]!.radius > 0.05 && !(band.some(p => p.x < center) && band.some(p => p.x > center)))
        throw new Error('灯号 ' + band.map(p => p.id).join('、') + ' 在另一侧没有对应灯位，请检查选组或使用组内两翼效果。');
      return band.map(p => p.id);
    });
  }
  if (input.movement === 'alternateRows') {
    if (rows.length < 2) throw new Error('组间交替需要选两个或更多灯组。');
    return rows.map(row => row.flat());
  }
  const movement = input.movement;
  const paths = rows.map(row => {
    if (movement !== 'pairedChase') return movementColumns(row, movement);
    const pairs: number[][] = [];
    for (let i = 0; i < row.length; i += 2) pairs.push([...row[i]!, ...(row[i + 1] ?? [])]);
    return pairs;
  });
  const count = Math.max(...paths.map(path => path.length));
  // All selected groups reach both endpoints on the same beats, including shorter and odd-sized groups.
  return Array.from({ length: count }, (_, i) => paths.flatMap(path =>
    path[Math.floor(i * (path.length - 1) / Math.max(1, count - 1))]!));
}
function phraseGroups(phrase: LightingPhrase, rows: StageRow[], plan: StagePlan, phraseIndex: number): number[][] {
  const { movement } = phrase;
  const ids = rows.map((r) => r.fixtures.map((f) => f.id));
  if (movement === 'dark') return [[]];
  if (movement === 'together') return [ids.flat()];
  if (movement === 'alternateRows') {
    if (rows.length < 2) throw new Error('逐排交替需要确认并选中至少两排灯');
    return ids;
  }
  const sequences = rows.map((r, i) => {
    const byRow = movement === 'rowOrder' || movement === 'reverseRowOrder';
    const order = byRow ? ids[i]! : audienceOrder(r, plan, phrase, phraseIndex);
    return movementColumns(order.map(id => [id]), movement === 'rowOrder' ? 'sweepRight' :
      movement === 'reverseRowOrder' ? 'sweepLeft' : movement);
  });
  // Each row advances on the same beat. A shorter row goes dark after its last step.
  return Array.from({ length: Math.max(...sequences.map((s) => s.length)) }, (_, i) =>
    sequences.flatMap((s) => s[i] ?? []),
  );
}
export function compileLightingScore(
  plan: StagePlan,
  input: LightingScore,
  inventory?: StageInventory,
): CompiledLightingScore {
  const score = lightingScoreSchema.parse(input);
  const byAnchor = new Map(plan.rows.map((row) => [row.fixtures[0]!.id, row]));
  const rows = score.rows.map((anchor) => {
    const row = byAnchor.get(anchor);
    if (!row?.checked) throw new Error('选中的灯排有变化，请重新选择已确认的排位');
    return row;
  });
  if (new Set(rows).size !== rows.length) throw new Error('同一排灯只能选一次');
  if (score.phrases.some(p => p.rowCriteria)) {
    const facts = lightingBriefRows(plan, rows);
    for (const [index, phrase] of score.phrases.entries()) {
      const mismatch = phrase.rowCriteria && lightingRowMismatch(phrase.rowCriteria, facts, phrase.row);
      if (mismatch) {
        const selected = phrase.row ?? (rows.length === 1 ? 1 : undefined);
        if (phrase.rowCriteria?.depth) {
          const undirected = plan.audience ? lightingBriefRows({ ...plan, audience: null }, rows) : facts;
          const needsAudience = typeof selected === 'number' && depthRowCandidates(phrase.rowCriteria, undirected, 'unknown').includes(selected);
          throw new StageScoreDepthError(mismatch, needsAudience, index, depthRowCandidates(phrase.rowCriteria, facts, 'known'));
        }
        throw new Error(mismatch + ' 也可以按当前灯位重新生成编排。');
      }
    }
  }
  // The selection is the available palette. A phrase naming a row should only program that row.
  const targets = score.phrases.map((phrase) => {
    // An inherited blackout adds no fixtures. Its empty lit set turns off the fixtures already in the score.
    if (phrase.row === 'used') return [];
    if (phrase.row === undefined) return rows;
    const row = rows[phrase.row - 1];
    if (!row) throw new Error('动作选中的灯排已不在本次编排中');
    return [row];
  });
  const used = new Set(targets.flat());
  const activeRows = rows.filter((row) => used.has(row));
  const fixtures = activeRows.flatMap((r) => r.fixtures.map((f) => f.id));
  const steps: LightingStep[] = [];
  const needsEndpoint = score.phrases.at(-1)!.beats > 0;
  const maxPhraseSteps = needsEndpoint ? 511 : 512;
  let elapsedBeats = 0;
  let elapsedMs = 0;
  const firstBlackout = new Map<number, number>();
  for (const [phraseIndex, phrase] of score.phrases.entries()) {
    const addressed = targets[phraseIndex]!;
    const groups = phraseGroups(phrase, addressed, plan, phraseIndex);
    if (phrase.movement === 'dark') {
      for (const row of addressed) for (const { id } of row.fixtures) {
        if (!firstBlackout.has(id)) firstBlackout.set(id, steps.length + 1);
      }
    }
    if (steps.length + groups.length * phrase.repeat > maxPhraseSteps || fixtures.length > 512)
      throw new Error('一份素材最多 512 台灯、512 步，请减少重复或选灯范围');
    for (let repeat = 0; repeat < phrase.repeat; repeat++) {
      for (const lit of groups) {
        elapsedBeats += phrase.beats;
        const endMs = Math.round((60000 * elapsedBeats) / score.bpm);
        steps.push({ lit, holdMs: endMs - elapsedMs, phrase: phraseIndex });
        elapsedMs = endMs;
      }
    }
  }
  const lit = new Set(steps.flatMap((s) => s.lit));
  if (!lit.size) throw new Error('这段编排只有收黑，请加入至少一个亮灯动作');
  const delayed = [...firstBlackout].filter(([id, cue]) => cue > 1 && !lit.has(id));
  const focus = score.useFocusPresets && activeRows.flatMap((row) => {
    const ids = row.fixtures.filter((f) => lit.has(f.id)).map((f) => f.id);
    if (!ids.length) return [];
    if (!row.focusPreset) throw new StageScoreFocusError(row);
    if (!inventory) throw new Error('请先读取 Show 的灯型和位置预置。');
    return stagePresetChannels(inventory, row.focusPreset, ids);
  });
  // MA2 times a cue from the preceding one. The last timed state needs an endpoint,
  // including when its dimmers were already at zero for an explicit blackout hold.
  if (needsEndpoint) steps.push({ lit: [], holdMs: 0, phrase: -1 });
  return {
    fixtures,
    steps,
    level: score.level,
    durationMs: elapsedMs,
    ...(delayed.length > 0 && { firstDimmerCue: Object.fromEntries(delayed) }),
    ...(focus && { focus }),
  };
}
