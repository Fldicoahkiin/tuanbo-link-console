import {
  measuredStageEnds,
  placeStageLine,
  resolveStageLine,
  stageFrameKey,
  stageDrawingArea,
  stageMetricPlacements,
  shiftedStageRig,
  stageOverlapWithOtherRig,
  type StageAdjustment,
} from '@tb/core/link';
import { point, type Pair, type StageEditorState } from './useStageEditorState';
export function stageEditorMap(state: StageEditorState) {
  const {
    inventory,
    plan,
    editingRow,
    choice,
    ids,
    keep,
    ends,
    picking,
    width,
    depth,
    height,
    offset,
    unit,
    exceptions,
    direct,
    picked,
    lamps,
    known,
    candidates,
  } = state;
  const heightLabel = state.mount === 'floor' ? '灯位高度' : '吊高';
  const metricArea = stageDrawingArea(plan, { unit: 'm' });
  const missing = [
    !direct && !plan.audience && !metricArea && '观众侧或米制台口',
    direct && !picked && '图上两端',
    !direct && !(Number(width) > 0) && '大于零的排宽',
    !direct && !depth.trim() && '距台口',
    !height.trim() && heightLabel,
  ].filter(Boolean);
  const hasNumbers = missing.length === 0;
  function endpoints(): Pair {
    if (unit === 'relative' || !hasNumbers) return ends;
    if (direct) return shiftedStageRig(ends, Number(height), Number(offset));
    return measuredStageEnds(
      ends,
      plan.audience ?? 'bottom',
      Number(width),
      Number(depth),
      Number(height),
      Number(offset),
      metricArea,
      !picked,
    );
  }
  const [a, b] = endpoints();
  const estimate =
    ids.length && (ids.length === 1 || a.x.toFixed(3) !== b.x.toFixed(3) || a.y.toFixed(3) !== b.y.toFixed(3))
      ? placeStageLine(ids, a, b, inventory)
      : editingRow && editingRow.fixtures.length === ids.length && ids.every((id) => exceptions.has(id))
        ? editingRow.fixtures
        : [];
  const relative = !keep && (unit === 'relative' || (!direct && (!hasNumbers || picking !== null)));
  const selected = new Set(ids);
  const metric = stageMetricPlacements(plan, lamps, known);
  const layoutView = relative ? (editingRow ? editingRow.layoutView : candidates[choice]?.layout) : undefined;
  const frame = stageFrameKey({ unit: relative ? 'relative' : 'm', layoutView });
  // Show-derived positions can include irregular spacing. Move these with the rig, while individual corrections stay fixed.
  const dx = a.x - ends[0].x, dy = a.y - ends[0].y, dz = a.z - ends[0].z;
  const adjustments = direct && unit === 'm' && hasNumbers && (dx || dy || dz)
    ? new Map<number, StageAdjustment>([...exceptions].map(([id, edit]) => {
        if (edit.source === 'manual' || edit.source === 'calibrated') return [id, edit];
        const p = edit.position;
        return [id, { source: 'row', position: point(p.x + dx, p.y + dy, p.z + dz) }];
      }))
    : exceptions;
  const resolved = resolveStageLine(
    plan,
    { unit, ...(layoutView && { layoutView }) },
    estimate,
    adjustments,
    state.preservePositions,
    editingRow,
  );
  const line = resolved.fixtures;
  const overlap = !relative && !keep && hasNumbers && picking === null ? stageOverlapWithOtherRig(line, metric) : null;
  const savedMarks = plan.rows
    .filter((row) => stageFrameKey(row) === frame)
    .flatMap((row) => row.fixtures.filter((f) => !selected.has(f.id)).map((f) => ({ ...f, selected: false })));
  const savedInFrame = new Set(savedMarks.map((f) => f.id));
  const assigned = new Set(plan.rows.flatMap((row) => row.fixtures.map((f) => f.id)));
  const marks = keep
    ? [...metric.values()].map((f) => ({ id: f.id, position: f.position, selected: selected.has(f.id) }))
    : picking !== null
      ? []
      : line.map((f) => ({ id: f.id, position: f.position, selected: true }));
  const reference =
    !relative && !keep
      ? lamps
          .filter((f) => known.has(f.id) && !selected.has(f.id) && !assigned.has(f.id))
          .map((f) => ({ id: f.id, position: f.position!, selected: false }))
      : [];
  const otherLayout =
    relative && !keep && layoutView !== undefined
      ? candidates
          .filter((c) => c.layout === layoutView)
          .flatMap((c) => c.sketch ?? [])
          .filter((p) => !selected.has(p.id) && !savedInFrame.has(p.id))
          .map((p) => ({ id: p.id, selected: false, position: point(p.x, p.y) }))
      : [];
  const marksWithSaved = [
    ...otherLayout,
    ...reference,
    ...(!keep && (!relative || layoutView !== undefined) ? savedMarks : []),
    ...marks,
  ];
  return {
    missing,
    metricArea,
    heightLabel,
    hasNumbers,
    a,
    b,
    line,
    relative,
    layoutView,
    selected,
    marks,
    marksWithSaved,
    metric,
    savedCount: resolved.savedCount,
    overlap,
    incompatible: resolved.incompatible,
  };
}
