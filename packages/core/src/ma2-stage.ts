import { stageFrameKey, stagePointSchema } from '@tb/schema';
export { stageFrameKey } from '@tb/schema';
import type {
  StageArea,
  LightingBrief,
  StageCandidate,
  StageFixture,
  StageInventory,
  StagePlan,
  StagePoint,
  StagePositionChannel,
  StageRow,
} from '@tb/schema';

type Audience = NonNullable<StagePlan['audience']>;
export type StageAdjustment = Pick<StageRow['fixtures'][number], 'position' | 'source'>;

/** Measured fixture positions belong to their IDs. Suggested positions belong to slots in the row. */
export function stageOrderAdjustments(before: number[], after: number[], edits: ReadonlyMap<number, StageAdjustment>) {
  const members = new Set(before);
  const reordered = before.length === after.length && after.every((id) => members.has(id));
  const result = new Map<number, StageAdjustment>();
  for (const [index, id] of after.entries()) {
    const own = edits.get(id);
    if (!reordered || (own && own.source !== 'row' && own.source !== 'layout')) {
      if (own) result.set(id, own);
      continue;
    }
    const slot = edits.get(before[index]!);
    if (slot?.source === 'row' || slot?.source === 'layout') result.set(id, slot);
  }
  return { reordered, positions: result };
}
export function stageDrawingArea(plan: StagePlan, drawing: Pick<StageArea, 'unit' | 'layoutView'>) {
  const key = stageFrameKey(drawing);
  return plan.area && stageFrameKey(plan.area) === key ? plan.area : plan.otherAreas?.find(a => stageFrameKey(a) === key);
}

/** The last saved drawing opens first. Other references describe the same performance space in their own coordinates. */
export function setStageDrawingArea(plan: StagePlan, drawing: Pick<StageArea, 'unit' | 'layoutView'>, area?: StageArea): StagePlan {
  const { area: last, otherAreas = [], ...rest } = plan;
  const key = stageFrameKey(drawing);
  if (area && stageFrameKey(area) !== key) throw new Error('表演区和参照图的坐标依据不同');
  const retained = (last ? [last, ...otherAreas] : otherAreas).filter(a => stageFrameKey(a) !== key);
  const [first, ...others] = area ? [area, ...retained] : retained;
  return { ...rest, ...(first && { area: first }), ...(others.length && { otherAreas: others }) };
}

/** An unreferenced sketch of a row has no shared origin with a freehand area sketch. */
export function stageAreaForRow(plan: StagePlan, row: Pick<StageRow, 'unit' | 'layoutView'>) {
  if (row.unit === 'relative' && row.layoutView === undefined) return undefined;
  return stageDrawingArea(plan, row);
}

function keepsFixtureInstallation(before: StageRow, after: StageRow) {
  if (stageFrameKey(before) !== stageFrameKey(after)) return false;
  const original = new Map(before.fixtures.map((f) => [f.id, f]));
  return after.fixtures.every((f) => {
    const old = original.get(f.id);
    return old && sameStagePoint(old.position, f.position) && sameStagePoint(old.rotation, f.rotation, true);
  });
}
export function sameStageInstallation(before: StageRow, after: StageRow) {
  return before.fixtures.length === after.fixtures.length && keepsFixtureInstallation(before, after);
}
const axisKey = (c: Pick<StagePositionChannel, 'instance' | 'attribute'>) => (c.instance ?? 1) + '/' + c.attribute;
export const stagePositionChannelKey = (c: Pick<StagePositionChannel, 'id' | 'instance' | 'attribute'>) => c.id + '/' + axisKey(c);
const requiredAxes = (fixtures: StageFixture[]) => new Map(fixtures.map((f) => [f.id, f.positionAxes]));
function presetCoverage(preset: StageInventory['presets'][number] | undefined, target: Set<number>, fixtureAxes: ReturnType<typeof requiredAxes>) {
  const channels = preset?.channels?.filter((c) => target.has(c.id)) ?? [];
  const axes = new Map<number, Set<string>>();
  const ambiguous = new Set<number>();
  for (const channel of channels) {
    const seen = axes.get(channel.id) ?? new Set<string>();
    const key = axisKey(channel);
    if (seen.has(key)) ambiguous.add(channel.id);
    seen.add(key);
    axes.set(channel.id, seen);
  }
  let reason = '';
  const usable: number[] = [];
  for (const id of target) {
    const required = fixtureAxes.get(id);
    const seen = axes.get(id);
    if (!required?.length) reason ||= '灯号 ' + id + (required ? ' 的灯型没有 Pan 或 Tilt。' : ' 的灯型转动轴还没核实。');
    else {
      const missing = required.find((c) => !seen?.has(axisKey(c)));
      if (missing) reason ||= '灯号 ' + id + (missing.instance ? ' 的第 ' + missing.instance + ' 个实例' : '') + ' 缺少 ' + missing.attribute + '。';
      else if (seen?.size !== required.length || ambiguous.has(id)) reason ||= '灯号 ' + id + ' 的预置轴与灯型对不上。';
      else usable.push(id);
    }
  }
  return { usable, complete: target.size > 0 && usable.length === target.size, channels, reason };
}

export function stageFocusChoices(inventory: StageInventory, ids: number[]) {
  const target = new Set(ids), axes = requiredAxes(inventory.fixtures);
  return inventory.presets.map((p) => {
    const { usable, complete, reason } = presetCoverage(p, target, axes);
    const centerName = /中心|中央|\bcent(?:er|re)(?:stage)?\b/i.test(p.name.replace(/[_-]+/g, ' '));
    return { number: p.number, name: p.name, usable, complete, centerName, reason };
  }).sort((a, b) => Number(b.complete) - Number(a.complete) || b.usable.length - a.usable.length ||
    Number(b.centerName) - Number(a.centerName) || a.number - b.number);
}

export function stagePresetChannels(inventory: StageInventory, number: number, ids: number[]) {
  const { channels, complete, reason } = presetCoverage(inventory.presets.find((p) => p.number === number), new Set(ids), requiredAxes(inventory.fixtures));
  if (!complete)
    throw new Error('位置预置 2.' + number + ' 无法确认整排落点。' + reason + '请拆排、改选预置，或在 onPC 核对。');
  return channels.map((c) => ({ ...c, preset: number }));
}
const forwards = { bottom: [0, 1], top: [0, -1], left: [1, 0], right: [-1, 0] } as const;
export function audienceStageEnds(side: Audience): [StagePoint, StagePoint] {
  const [fx, fy] = forwards[side];
  return [
    { x: 0.5 - fy / 2, y: 0.5 + fx / 2, z: 0 },
    { x: 0.5 + fy / 2, y: 0.5 - fx / 2, z: 0 },
  ];
}
export function stageAreaFrame(area: StageArea) {
  const { frontLeft: a, frontRight: b, backPoint: c } = area;
  const width = Math.hypot(b.x - a.x, b.y - a.y);
  const rightX = (b.x - a.x) / width,
    rightY = (b.y - a.y) / width;
  const offset = (c.x - a.x) * -rightY + (c.y - a.y) * rightX;
  const dx = -rightY * offset,
    dy = rightX * offset;
  return {
    origin: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    rightX,
    rightY,
    forwardX: -rightY * Math.sign(offset),
    forwardY: rightX * Math.sign(offset),
    outline: [a, b, { x: b.x + dx, y: b.y + dy }, { x: a.x + dx, y: a.y + dy }],
    center: { x: (a.x + b.x + dx) / 2, y: (a.y + b.y + dy) / 2 },
  };
}

/** Depth increases from the audience toward the back. Rows can only be compared in the same drawing. */
export function lightingBriefRows(plan: StagePlan, selected: StageRow[]): LightingBrief['rows'] {
  return selected.map((row) => {
    const summary = { name: row.name, count: row.fixtures.length, ...(row.mount && { mount: row.mount }), ...(row.family && { family: row.family }) };
    const area = stageAreaForRow(plan, row);
    if (row.unit === 'relative' && !row.layoutView) return summary;
    if (!area && !plan.audience) return { ...summary, undirectedFrame: stageFrameKey(row) };
    const frame = area && stageAreaFrame(area);
    const [dx, dy] = frame ? [frame.forwardX, frame.forwardY] : forwards[plan.audience!];
    const origin = frame?.origin ?? { x: 0, y: 0 };
    const depths = row.fixtures.map(({ position }) => (position.x - origin.x) * dx + (position.y - origin.y) * dy);
    return { ...summary, depth: { frame: stageFrameKey(row), min: Math.min(...depths), max: Math.max(...depths) } };
  });
}
export function measuredStageEnds(
  ends: [StagePoint, StagePoint],
  side: Audience,
  width: number,
  depth: number,
  height: number,
  lateral: number,
  area?: StageArea,
  alignToFront = false,
): [StagePoint, StagePoint] {
  const frame = area?.unit === 'm' ? stageAreaFrame(area) : undefined;
  const [fx, fy] = frame ? [frame.forwardX, frame.forwardY] : forwards[side];
  const dx = frame && alignToFront ? frame.rightX : ends[1].x - ends[0].x,
    dy = frame && alignToFront ? frame.rightY : ends[1].y - ends[0].y;
  const length = Math.hypot(dx, dy);
  const at = (sign: number) => ({
    x:
      (frame?.origin.x ?? 0) +
      fx * depth +
      (frame?.rightX ?? fy) * lateral +
      (length ? (sign * width * dx) / (2 * length) : 0),
    y:
      (frame?.origin.y ?? 0) +
      fy * depth +
      (frame?.rightY ?? -fx) * lateral +
      (length ? (sign * width * dy) / (2 * length) : 0),
    z: height,
  });
  return [at(-1), at(1)];
}

const pointKey = (p: StagePoint) => [p.x, p.y, p.z].map((v) => v.toFixed(3)).join(',');

/** Move a pair along its measured rig. The entered height refers to the original first endpoint. */
export function shiftedStageRig(ends: [StagePoint, StagePoint], height: number, along: number): [StagePoint, StagePoint] {
  const [a, b] = ends;
  const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
  const length = Math.hypot(dx, dy, dz);
  const t = length ? along / length : 0;
  const move = (p: StagePoint) => ({ x: p.x + t * dx, y: p.y + t * dy, z: height + (p.z - a.z) + t * dz });
  return [move(a), move(b)];
}

/** Identify coincidence with a fixture outside the edited row, using onPC's millimetre precision. */
export function stageOverlapWithOtherRig(fixtures: StageRow['fixtures'], positions: ReturnType<typeof stageMetricPlacements>) {
  const selected = new Set(fixtures.map(f => f.id));
  const occupied = new Map<string, number>();
  for (const [id, f] of positions) if (!selected.has(id)) occupied.set(pointKey(f.position), id);
  for (const f of fixtures) {
    const other = occupied.get(pointKey(f.position));
    if (other !== undefined) return [f.id, other];
  }
  return null;
}

/** Use the saved installation records when reordering or keeping only part of a row. */
export function reorderStageRow(row: StageRow, ids: number[]): StageRow | undefined {
  if (!ids.length || ids.length > row.fixtures.length ||
      (ids.length === row.fixtures.length && ids.every((id, i) => row.fixtures[i]!.id === id))) return;
  const byId = new Map(row.fixtures.map((f) => [f.id, f]));
  const fixtures: StageRow['fixtures'] = [];
  for (const id of ids) {
    const fixture = byId.get(id);
    if (!fixture) return;
    fixtures.push(fixture);
    byId.delete(id);
  }
  return { ...row, checked: true, siteChecked: false, fixtures };
}

export function newStageRowOverlap(before: StageRow, fixtures: StageRow['fixtures']) {
  const original = new Map(before.fixtures.map((f) => [f.id, pointKey(f.position)]));
  const occupied = new Map<string, number>();
  for (const f of fixtures) {
    const at = pointKey(f.position);
    const other = occupied.get(at);
    if (other !== undefined && original.get(other) !== original.get(f.id)) return [other, f.id];
    occupied.set(at, f.id);
  }
  return undefined;
}
export function usableStageIds(fixtures: readonly StageFixture[]): Set<number> {
  const counts = new Map<string, number>();
  for (const f of fixtures)
    if (f.position) {
      const k = pointKey(f.position);
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
  return new Set(
    fixtures
      .filter(
        (f) => f.position && Object.values(f.position).some((n) => n !== 0) && counts.get(pointKey(f.position)) === 1,
      )
      .map((f) => f.id),
  );
}

/** Survey and retain the same unassigned fixtures, even after part of a row was already saved. */
export function remainingStageRows(candidates: StageCandidate[], saved: StageRow[]) {
  const assigned = new Set(saved.flatMap(row => row.fixtures.map(f => f.id)));
  return candidates.flatMap(candidate => {
    if (candidate.source !== 'stage') return [];
    const ids = candidate.ids.filter(id => {
      if (assigned.has(id)) return false;
      assigned.add(id);
      return true;
    });
    if (!ids.length) return [];
    return [{ name: candidate.name, ids, representative: ids[Math.floor(ids.length / 2)]! }];
  });
}

/** Pool numbers and addresses suggest a selection only. Membership and order remain editable. */
export function stageCandidates(inventory: StageInventory): StageCandidate[] {
  const candidates = [...inventory.candidates].sort(
    (a, b) => Number(b.source === 'layout') - Number(a.source === 'layout'),
  );
  const known = usableStageIds(inventory.fixtures);
  const lines = new Map<string, StageFixture[]>();
  const types = new Map<string, number[]>();
  for (const f of inventory.fixtures) {
    if (known.has(f.id) && f.position) {
      const key = [f.position.y.toFixed(2), f.position.z.toFixed(2)].join('/');
      const line = lines.get(key) ?? [];
      line.push(f);
      lines.set(key, line);
    }
    const group = types.get(f.type) ?? [];
    group.push(f.id);
    types.set(f.type, group);
  }
  for (const [key, line] of lines) {
    candidates.push({
      name: 'Stage 灯位 ' + key,
      source: 'stage',
      ids: line.sort((a, b) => a.position!.x - b.position!.x).map((f) => f.id),
    });
  }
  const named = new Map<string, { name: string; ids: number[] }>();
  for (const f of inventory.fixtures) {
    const stem = /^(.+?)[ _-]*\d+$/.exec(f.name)?.[1]?.trim();
    if (!stem) continue;
    const key = f.type + '\u0000' + stem;
    const group = named.get(key) ?? { name: stem, ids: [] };
    group.ids.push(f.id);
    named.set(key, group);
  }
  for (const group of named.values()) if (group.ids.length > 1) candidates.push({ source: 'name', ...group });
  for (const [type, ids] of types) candidates.push({ name: type || '配接灯具', source: 'patch', ids });
  return candidates.sort((a, b) => Number(b.ids.length > 1) - Number(a.ids.length > 1));
}

export function placeStageLine(
  ids: readonly number[],
  start: StagePoint,
  end: StagePoint,
  inventory: StageInventory,
): StageRow['fixtures'] {
  if (ids.length > 1 && pointKey(start) === pointKey(end)) throw new Error('请选择两个不同的端点');
  const byId = new Map(inventory.fixtures.map((f) => [f.id, f]));
  return ids.map((id, index) => {
    const t = ids.length === 1 ? 0 : index / (ids.length - 1);
    const at = (axis: keyof StagePoint) => Math.round((start[axis] + (end[axis] - start[axis]) * t) * 1000) / 1000;
    const f = byId.get(id);
    if (!f) throw new Error('Show 里没有灯号 ' + id);
    return { id, position: { x: at('x'), y: at('y'), z: at('z') }, rotation: f.rotation, source: 'row' };
  });
}

/** Use the full rig order for spacing, even when the operator has filtered down to missing lamps. */
export function stageLineFromKnownEnds(
  order: readonly number[],
  selected: readonly number[],
  positions: ReturnType<typeof stageMetricPlacements>,
  inventory: StageInventory,
) {
  const start = positions.get(order[0]!)?.position, end = positions.get(order.at(-1)!)?.position;
  if (!start || !end || pointKey(start) === pointKey(end) || new Set(order).size !== order.length) return null;
  const available = new Set(inventory.fixtures.map(f => f.id));
  if (order.some(id => !available.has(id))) return null;
  const chosen = new Set(selected);
  const line = placeStageLine(order, start, end, inventory);
  if (new Set(line.map(f => pointKey(f.position))).size !== order.length) return null;
  if (line.some(f => positions.has(f.id) && !sameStagePoint(f.position, positions.get(f.id)!.position))) return null;
  const members = line.filter(f => chosen.has(f.id));
  const missing = members.filter(f => !positions.has(f.id));
  if (!missing.length || members.length !== chosen.size) return null;
  const spacing = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z) / (order.length - 1);
  return { fixtures: members.map(f => positions.get(f.id) ?? f), missing, start, end, spacing };
}

export function replaceStageRow(plan: StagePlan, row: StageRow, editingAnchor?: number): StagePlan {
  const moved = new Set(row.fixtures.map((f) => f.id));
  let replaced = false;
  const rows = plan.rows.flatMap((old) => {
    const fixtures = old.fixtures.filter((f) => !moved.has(f.id));
    if (old.fixtures[0]!.id === editingAnchor) {
      replaced = true;
      if (!fixtures.length) return [row];
      const name = fixtures.length === 1 ? '单灯 ' + fixtures[0]!.id : '拆出灯排 · ' + fixtures[0]!.id + ' 号起';
      return [row, { ...old, name: row.name === old.name ? name : old.name, fixtures }];
    }
    if (fixtures.length === old.fixtures.length) return [old];
    return fixtures.length ? [{ ...old, fixtures }] : [];
  });
  if (!replaced) rows.push(row);
  return { ...plan, rows };
}

export function writableStageRows(plan: StagePlan) {
  return plan.rows.filter((row) => row.checked && row.unit === 'm');
}

/** Reopen the operator's draft against the fixture body positions in this exact Show. */
export function reconcileStageDraft(plan: StagePlan, inventory: StageInventory) {
  const { fixtures, presets } = inventory;
  const byId = new Map(fixtures.map((f) => [f.id, f]));
  const byPreset = new Map(presets.map((p) => [p.number, p]));
  const axes = requiredAxes(fixtures);
  const review: number[] = [];
  const focusReview: string[] = [];
  const rows = plan.rows.map((row) => {
    let needsReview = false;
    const placements = row.fixtures.map((f) => {
      const lamp = byId.get(f.id);
      if (!lamp) throw new Error('已存灯排中的灯号 ' + f.id + ' 不在这份 Show 中，请检查配接。');
      const fromStage = row.unit === 'm' && f.source === 'show';
      const inheritedRotation = f.rotationSource === 'show' || (!f.rotationSource && f.source === 'show');
      if ((fromStage && !sameStagePoint(f.position, lamp.position)) ||
          (row.unit === 'm' && inheritedRotation && !sameStagePoint(f.rotation, lamp.rotation, true))) {
        review.push(f.id);
        needsReview = true;
      }
      return {
        ...f,
        position: fromStage && lamp.position ? lamp.position : f.position,
        rotation: inheritedRotation ? lamp.rotation : f.rotation,
      };
    });
    const next = { ...row, fixtures: placements };
    if (needsReview) {
      next.checked = false;
      next.siteChecked = false;
      delete next.focusPreset;
    } else if (row.focusPreset) {
      const coverage = presetCoverage(byPreset.get(row.focusPreset), new Set(placements.map((f) => f.id)), axes);
      if (!coverage.complete) {
        delete next.focusPreset;
        focusReview.push('「' + row.name + '」的 2.' + row.focusPreset + ' 需要重新确认落点。' + coverage.reason);
      }
    }
    return next;
  });
  return { plan: { ...plan, rows }, review, focusReview };
}

/** The operator's saved placement takes precedence over the source Show, including a switch to relative units. */
export function stageMetricPlacements(plan: StagePlan, fixtures: StageFixture[], known = usableStageIds(fixtures)) {
  const placements = new Map<number, StageRow['fixtures'][number]>();
  for (const fixture of fixtures) {
    if (known.has(fixture.id) && fixture.position)
      placements.set(fixture.id, {
        id: fixture.id,
        position: fixture.position,
        rotation: fixture.rotation,
        source: 'show',
      });
  }
  for (const row of plan.rows)
    for (const f of row.fixtures) {
      if (row.unit === 'm') placements.set(f.id, f);
      else placements.delete(f.id);
    }
  return placements;
}

/** A split inherits its parent's confirmed walk order. Across different rows the operator's selection is the only shared order. */
export function stageRowSelection(plan: StagePlan, ids: readonly number[]) {
  const selected = new Set(ids);
  const matches = plan.rows.flatMap(row => {
    const order = row.fixtures.filter(f => selected.has(f.id)).map(f => f.id);
    return order.length ? [{ row, order }] : [];
  });
  const first = matches[0];
  if (first && first.order.length === selected.size) {
    const whole = first.order.length === first.row.fixtures.length;
    if (whole || first.row.checked) {
      const { mount, family } = first.row;
      return { order: first.order, classification: { mount, family }, existing: whole ? first.row : undefined };
    }
  }
  const allConfirmed = first && matches.every(m => m.row.checked) && matches.reduce((n, m) => n + m.order.length, 0) === selected.size;
  const classification = allConfirmed ? {
    mount: matches.every(m => m.row.mount === first.row.mount) ? first.row.mount : undefined,
    family: matches.every(m => m.row.family === first.row.family) ? first.row.family : undefined,
  } : undefined;
  return { order: [...ids], classification, existing: undefined };
}

export function stageRowForFixtures(plan: StagePlan, ids: readonly number[]) {
  return stageRowSelection(plan, ids).existing;
}

/** Adding a saved row places its walk order at the first member already selected, or after the current selection. */
export function addStageSelection(plan: StagePlan, current: readonly number[], added: readonly number[]) {
  const before = stageRowSelection(plan, current).order;
  const incoming = stageRowSelection(plan, added);
  const selected = new Set(before);
  const extra = incoming.order.filter(id => !selected.has(id));
  if (!extra.length) return before;
  if (incoming.existing?.checked) {
    const members = new Set(incoming.order);
    const first = before.findIndex(id => members.has(id));
    if (first >= 0) return [...before.slice(0, first), ...incoming.order, ...before.slice(first).filter(id => !members.has(id))];
  }
  return [...before, ...extra];
}

/** Relabelling a complete rig keeps its place in the running order and its verified optical aim. */
function saveStageGroup(plan: StagePlan, row: StageRow, keepRigDetails: boolean): StagePlan {
  const previous = stageRowForFixtures(plan, row.fixtures.map(f => f.id));
  if (!previous) {
    // A confirmed preset still aims the same subset when its members keep their mounting poses.
    const preset = row.focusPreset ?? plan.rows.find(r => r.checked && r.focusPreset &&
      r.fixtures.length > row.fixtures.length && keepsFixtureInstallation(r, row))?.focusPreset;
    return replaceStageRow(plan, preset ? { ...row, focusPreset: preset } : row);
  }
  const next = { ...row };
  if (keepRigDetails) {
    next.mount = previous.mount;
    next.family = previous.family;
  }
  if (sameStageInstallation(previous, next)) {
    if (previous.focusPreset && !next.focusPreset) next.focusPreset = previous.focusPreset;
    next.siteChecked = previous.siteChecked && previous.mount === next.mount && previous.family === next.family &&
      previous.fixtures.every((f, i) => f.id === next.fixtures[i]!.id);
  }
  return replaceStageRow(plan, next, previous.fixtures[0]!.id);
}

export function groupStagePlacements(
  plan: StagePlan,
  ids: number[],
  row: string | Pick<StageRow, 'name' | 'mount' | 'family'>,
  positions: ReturnType<typeof stageMetricPlacements>,
  focusPreset?: number,
): StagePlan {
  const fixtures = ids.map((id) => {
    const fixture = positions.get(id);
    if (!fixture) throw new Error('灯号 ' + id + ' 还没有米制灯位，请补尺寸，或按相对位置排灯。');
    return fixture;
  });
  return saveStageGroup(plan, {
    ...(typeof row === 'string' ? { name: row } : row),
    unit: 'm',
    checked: true,
    siteChecked: false,
    fixtures,
    ...(focusPreset && { focusPreset }),
  }, typeof row === 'string');
}

/** Reconcile an estimated line with measured exceptions before it is drawn or saved. */
export function resolveStageLine(
  plan: StagePlan,
  frame: Pick<StageRow, 'unit' | 'layoutView'>,
  line: StageRow['fixtures'],
  edits: ReadonlyMap<number, StageAdjustment>,
  preserve: boolean,
  editingRow: StageRow | null,
) {
  const members = new Set(line.map((f) => f.id));
  const saved = new Map<number, StageRow['fixtures'][number]>();
  const corrections = new Set<number>();
  const incompatible = new Set<number>();
  const targetFrame = stageFrameKey(frame);
  for (const row of plan.rows) {
    const sameFrame =
      stageFrameKey(row) === targetFrame &&
      (targetFrame !== 'relative' || row.fixtures[0]?.id === editingRow?.fixtures[0]?.id);
    for (const f of row.fixtures) {
      if (!members.has(f.id)) continue;
      saved.set(f.id, f);
      if (f.source !== 'manual' && f.source !== 'calibrated') continue;
      corrections.add(f.id);
      if (!sameFrame) incompatible.add(f.id);
    }
  }
  const fixtures = line.map((f) => {
    const previous = saved.get(f.id);
    const adjustment = edits.get(f.id);
    const inherited =
      corrections.has(f.id) &&
      previous &&
      adjustment?.source === previous.source &&
      adjustment.position.x === previous.position.x &&
      adjustment.position.y === previous.position.y &&
      adjustment.position.z === previous.position.z;
    const edit = inherited ? undefined : adjustment;
    const savedPose = preserve && corrections.has(f.id) && !incompatible.has(f.id) ? previous : undefined;
    const position = edit && (edit.source !== 'layout' || !savedPose) ? edit : (savedPose ?? f);
    return {
      ...f,
      rotation: previous?.rotation ?? f.rotation,
      ...(previous?.rotationSource && { rotationSource: previous.rotationSource }),
      position: position.position,
      source: position.source,
    };
  });
  return { fixtures, savedCount: corrections.size, incompatible: preserve ? [...incompatible] : [] };
}

export type StageFixtureEdit = {
  fixture: StageFixture;
  unit: StageRow['unit'];
  position: StagePoint;
  layoutView?: number;
  source?: StageRow['fixtures'][number]['source'];
  rotation?: StagePoint;
};

/** Unspecified axes retain the individual lamp's mounting angle. Unknown axes require a measurement. */
export function stageRotationEdits(
  fixtures: StageFixture[],
  placements: ReturnType<typeof stageMetricPlacements>,
  angles: Partial<StagePoint>,
) {
  const edits: StageFixtureEdit[] = [];
  for (const fixture of fixtures) {
    const at = placements.get(fixture.id);
    if (!at) return { edits: [], reason: '灯号 ' + fixture.id + ' 需要先确定米制位置。' };
    const x = angles.x ?? at.rotation?.x, y = angles.y ?? at.rotation?.y, z = angles.z ?? at.rotation?.z;
    if (x === undefined || y === undefined || z === undefined)
      return { edits: [], reason: '灯号 ' + fixture.id + ' 缺少原有朝向，请填全三个角度。' };
    const rotation = { x, y, z };
    if (!stagePointSchema.safeParse(rotation).success)
      return { edits: [], reason: '安装角度超出可用范围，请检查输入。' };
    if (!sameStagePoint(rotation, at.rotation, true))
      edits.push({ fixture, unit: 'm', position: at.position, source: at.source, rotation });
  }
  return { edits, reason: '' };
}

/** Apply one editing gesture while retaining existing row order and the fixture's installation rotation. */
export function editStageFixturePositions(
  plan: StagePlan,
  edits: StageFixtureEdit[],
  line?: Pick<StageRow, 'name' | 'mount' | 'family'>,
): StagePlan {
  const remaining = new Map(edits.map((edit) => [edit.fixture.id, edit]));
  const retained = new Map(plan.rows.flatMap((r) => r.fixtures.map((f) => [f.id, f] as const)));
  const placement = (edit: StageFixtureEdit) => ({
    id: edit.fixture.id,
    rotation: edit.fixture.rotation,
    ...retained.get(edit.fixture.id),
    position: edit.position,
    source: edit.source ?? ('manual' as const),
    ...(edit.rotation && { rotation: edit.rotation, rotationSource: 'manual' as const }),
  });
  const newRow = (name: string, items: StageFixtureEdit[]): StageRow => ({
    name,
    unit: items[0]!.unit,
    ...(items[0]!.layoutView && { layoutView: items[0]!.layoutView }),
    checked: true,
    siteChecked: false,
    fixtures: items.map(placement),
  });
  if (line && remaining.size) return saveStageGroup(plan, { ...newRow(line.name, [...remaining.values()]), ...line }, false);
  const rows = plan.rows.flatMap((row) => {
    if (!row.fixtures.some((f) => remaining.has(f.id))) return [row];
    const fixtures = row.fixtures.flatMap((f) => {
      const edit = remaining.get(f.id);
      if (!edit) return [f];
      if (!row.checked || stageFrameKey(row) !== stageFrameKey(edit)) return [];
      remaining.delete(f.id);
      return [placement(edit)];
    });
    const next = { ...row, fixtures };
    if (!sameStageInstallation(row, next)) {
      next.siteChecked = false;
      delete next.focusPreset;
    }
    return fixtures.length ? [next] : [];
  });
  for (const edit of remaining.values()) rows.push(newRow('灯号 ' + edit.fixture.id, [edit]));
  return { ...plan, rows };
}

export function editStageFixturePosition(
  plan: StagePlan,
  fixture: StageFixture,
  unit: StageRow['unit'],
  position: StagePoint,
  layoutView?: number,
): StagePlan {
  return editStageFixturePositions(plan, [{ fixture, unit, position, ...(layoutView && { layoutView }) }]);
}

export function stageWriteTargets(plan: StagePlan, inventory: StageInventory, allowRelativeScore = false) {
  const known = new Set(inventory.fixtures.map((f) => f.id));
  for (const row of plan.rows)
    for (const f of row.fixtures) if (!known.has(f.id)) throw new Error('Show 里没有灯号 ' + f.id);
  const targets = writableStageRows(plan).flatMap((r) => r.fixtures);
  if (!targets.length && !allowRelativeScore) throw new Error('请先确认一排灯的位置，补齐排宽、深度和吊高');
  return targets;
}

export function sameStagePoint(a: StagePoint | null, b: StagePoint | null, rotation = false): boolean {
  if (!a || !b) return a === b;
  return (['x', 'y', 'z'] as const).every((axis) => {
    const delta = Math.abs(a[axis] - b[axis]);
    // Allow rounding to the nearest millimetre, while distinguishing adjacent console positions.
    if (!rotation) return delta <= 0.0005 + Number.EPSILON * Math.max(1, Math.abs(a[axis]), Math.abs(b[axis]));
    const angle = delta % 360;
    return Math.min(angle, 360 - angle) <= 0.0011;
  });
}
