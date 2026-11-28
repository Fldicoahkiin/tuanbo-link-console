import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addStageSelection, audienceStageEnds, placeStageLine, stageRowSelection, writableStageRows, stageMetricPlacements } from '@tb/core/link';
import { stagePointSchema, type StageCandidate, type StagePlan, type StageRow } from '@tb/schema';
import { useFixturePositions, type FixtureEditorProps } from './StageFixtureProperties';
import type { FixtureTranslation } from './stage-fixture-drag';
import { unprojectFloorDelta } from './stage-projection';
import type { RigEnd } from './StageRigPlacement';
import { useStageLinePicker } from './useStageLinePicker';

function useRelativeRowSurvey(
  editor: FixtureEditorProps['editor'],
  form: ReturnType<typeof useFixturePositions>,
  selection: number[],
  setSelection: (ids: number[]) => void,
) {
  const { plan } = editor;
  const { select, marks, layoutView, placements } = form;
  const surveyStart = useRef<StagePlan['rows'] | null>(null);
  useEffect(() => {
    const row = editor.editingRow;
    if (!surveyStart.current || surveyStart.current === plan.rows || !row || !plan.rows.includes(row)) return;
    surveyStart.current = null;
    const ids = row.fixtures.map((f) => f.id);
    setSelection(ids);
    select(ids[0]!);
  }, [plan.rows, editor.editingRow, select, setSelection]);
  const frameMarks = new Map(marks.map((f) => [f.id, f.position]));
  const outsideFrame = selection.filter((id) => !frameMarks.has(id)).length;
  const unplacedRow = selection.length > 0 && selection.every((id) => {
    const fields = form.changes.get(id) ?? form.original(id);
    return fields.unit === 'm' && !fields.x && !fields.y;
  });
  const rowSelection = useMemo(() => stageRowSelection(plan, selection), [plan, selection]);
  const { existing: saved, order } = rowSelection;
  function relativeSketch(): StageRow['fixtures'] {
    if (unplacedRow) return placeStageLine(order, ...audienceStageEnds(plan.audience ?? 'bottom'), editor.inventory);
    if (form.current.unit !== 'relative' || outsideFrame) return [];
    return order.map(id => {
      const old = placements.get(id)?.fixture;
      return { ...old, id, position: frameMarks.get(id)!, rotation: old ? old.rotation : editor.byId.get(id)!.rotation,
        source: old?.source ?? 'layout' };
    });
  }
  function prepareRowSurvey() {
    surveyStart.current = plan.rows;
    if (saved?.unit === 'relative') {
      editor.loadRow(saved, false);
      return;
    }
    const indices = editor.candidates.flatMap((c, i) => (c.layout === layoutView ? [i] : []));
    const match = indices.find((i) => selection.every((id) => editor.candidates[i]!.ids.includes(id)));
    const index = match ?? (layoutView ? indices[0] : undefined);
    editor.choose(
      {
        name: match !== undefined ? editor.candidates[match]!.name : '自选灯排',
        source: layoutView ? 'layout' : 'patch',
        ids: order,
      },
      index ?? -1,
    );
    editor.setKeep(false);
    if (!unplacedRow) editor.setExceptions(new Map(relativeSketch().map(f => [f.id, { position: f.position, source: f.source }])));
  }
  return {
    outsideFrame,
    rowSelection,
    relativeSketch,
    unplacedRow,
    prepareRowSurvey,
    cancel: () => {
      surveyStart.current = null;
    },
  };
}

type TranslationOptions = Pick<FixtureEditorProps, 'editor'> & {
  form: ReturnType<typeof useFixturePositions>;
  points: ReturnType<typeof useFixturePositions>['marks'];
  selection: number[];
  choose: (ids: number[], group: boolean) => void;
  proposed: StagePlan | null;
  metric: boolean;
  front: boolean;
  iso: boolean;
};

function fixtureTranslation(options: TranslationOptions) {
  const { form, editor, points, selection, choose, proposed, metric, front, iso } = options;
  const { busy, positionSync, setMessage } = editor;
  const { changes, layoutView, draftPlan } = form;
  const selected = new Set(selection);
  function beginTranslation(id: number): FixtureTranslation | null {
    const before = proposed;
    if (busy) return null;
    const members = selected.has(id) ? points.filter((f) => f.selected) : points.filter((f) => f.id === id);
    if (!members.length || (!before && !members.some(f => f.missingAxis))) return null;
    const ids = members.map((f) => f.id);
    // In the axonometric view, drag on the horizontal plane at the original height.
    const offset = (d: RigEnd) => (iso ? unprojectFloorDelta(d) : d);
    const moved = (delta: RigEnd) => {
      const { x: dx, y: dy } = offset(delta);
      const next = new Map(changes);
      for (const f of members) {
        const start = changes.get(f.id) ?? form.original(f.id, layoutView);
        const axis = front ? 'z' : 'y';
        const x = Number((f.position.x + dx).toFixed(3)), shifted = Number((f.position[axis] + dy).toFixed(3));
        if (!stagePointSchema.safeParse({ ...f.position, x, [axis]: shifted }).success) return null;
        next.set(f.id, {
          ...start,
          x: String(x),
          [axis]: String(shifted),
        });
      }
      return next;
    };
    return {
      ids,
      oblique: iso,
      describe(delta, axis) {
        const d = offset(delta);
        const direction = axis ? '　沿 ' + (front && axis === 'Y' ? 'Z' : axis) + ' 轴' : '';
        const target = members.length === 1 ? '1 台 · ' + id + ' 号' : members.length + ' 台';
        return '移动 ' + target + direction + '　ΔX ' + (axis === 'Y' ? 0 : d.x).toFixed(3) +
          (front ? '　ΔZ ' : '　ΔY ') + (axis === 'X' ? 0 : d.y).toFixed(3) + (metric ? ' m' : '');
      },
      ...(before && { preview(delta: RigEnd) {
        const next = moved(delta);
        const preview = next && draftPlan(next);
        if (preview) positionSync.preview(preview);
      }, cancel: () => positionSync.preview(before) }),
      commit(delta) {
        const next = moved(delta);
        if (!next) {
          if (before) positionSync.preview(before);
          setMessage('灯位超出可用范围，已撤回这次拖动。');
          return;
        }
        if (!selected.has(id)) choose(ids, false);
        form.history.change(next);
      },
    };
  }
  return beginTranslation;
}

function useFixtureVisibility({ lamps, plan, known }: FixtureEditorProps['editor'], placements: ReturnType<typeof useFixturePositions>['placements']) {
  const [hidden, setHidden] = useState<Set<number>>(() => new Set());
  const [filter, setFilter] = useState('');
  const [layer, setLayer] = useState('all');
  const metricFixtures = useMemo(() => stageMetricPlacements(plan, lamps, known), [plan, lamps, known]);
  const inLayer = (id: number) => layer === 'all' || (layer === 'unplaced' ? !metricFixtures.has(id)
    : layer === (placements.get(id)?.row.mount ?? (metricFixtures.has(id) ? 'unclassified' : 'unplaced')));
  const visible = (id: number) => inLayer(id) && !hidden.has(id);
  const query = filter.trim().toLowerCase();
  const shown = lamps.filter(lamp => visible(lamp.id) &&
    [lamp.id, lamp.name, lamp.type, placements.get(lamp.id)?.row.name ?? ''].some(s => String(s).toLowerCase().includes(query)));
  function setVisible(ids: number[], show: boolean) {
    setHidden((previous) => {
      const next = new Set(previous);
      for (const id of ids) {
        if (show) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }
  return { hidden, setVisible, filter, setFilter, layer, setLayer, inLayer, visible, shown, metricFixtures };
}

export function useFixtureDesk(props: FixtureEditorProps) {
  const { editor } = props;
  const { lamps, plan, known, save, doWork, busy, setMessage, positionSync } = editor;
  const form = useFixturePositions(props);
  const { chosen, select, changes, current, layoutView, update, marks, move, placements, draftPlan } = form;
  const [selection, setSelection] = useState<number[]>(props.resume?.selection ?? [chosen]);
  const [candidate, setCandidate] = useState<Pick<StageCandidate, 'name' | 'ids' | 'layout'>>();
  const { cancel: cancelSurvey, relativeSketch, ...survey } = useRelativeRowSurvey(editor, form, selection, setSelection);
  const { hidden, setVisible, filter, setFilter, layer, setLayer, inLayer, visible, shown, metricFixtures } = useFixtureVisibility(editor, placements);
  const [view, setView] = useState<'top' | 'front' | 'iso'>(props.resume?.view ?? 'top');
  const [labels, setLabels] = useState(false);
  const [rigMode, setRigMode] = useState(selection.length > 1);
  const [measuring, setMeasuring] = useState<boolean | null>(null);
  const [ends, setEnds] = useState<[RigEnd | null, RigEnd | null]>([null, null]);
  const linePicker = useStageLinePicker();
  const selected = new Set(selection);
  const metric = (rigMode ? measuring : null) ?? (current.unit === 'm');
  const sketch = rigMode && !metric ? relativeSketch() : [];
  const front = view === 'front' && metric;
  const iso = view === 'iso' && metric;
  const resetEnds = () => {
    linePicker.cancel();
    setEnds([null, null]);
  };
  const choose = (ids: number[], group: boolean, from?: typeof candidate) => {
    cancelSurvey();
    setCandidate(from);
    if (from) form.preferLayout(from.layout);
    else if (layoutView) form.preferLayout(layoutView);
    if (ids.some((id) => hidden.has(id))) setVisible(ids, true);
    if (ids.some((id) => !inLayer(id))) setLayer('all');
    setSelection(ids);
    if (ids.length) select(ids[0]!);
    setRigMode(group || ids.length > 1);
    setMeasuring(null);
    resetEnds();
  };
  useLayoutEffect(() => {
    if (layer === 'all' && !hidden.size) return;
    if (selection.some(id => !visible(id))) {
      const remaining = selection.filter(visible);
      choose(remaining, remaining.length > 1);
      if (remaining.length) return;
    }
    // An empty selection still needs a visible fixture's drawing frame.
    if (!visible(chosen)) {
      const first = lamps.find(lamp => visible(lamp.id));
      if (first) select(first.id);
    }
  });
  function selectMembers(ids: number[], mode: 'replace' | 'add' | 'remove', group = false) {
    if (busy) return;
    const hits = new Set(ids);
    const next = mode === 'add' ? addStageSelection(plan, selection, ids)
      : mode === 'remove' ? survey.rowSelection.order.filter(id => !hits.has(id)) : ids;
    if (mode !== 'replace' && next.length === selection.length) return;
    choose(next, group || next.length !== 1);
  }
  const apply = async (next: StagePlan) => {
    await form.history.apply(next);
    resetEnds();
    setMessage('灯位已保存到草图。');
  };
  const moveOnView = (id: number, p: RigEnd) => (front ? update(id, { x: String(p.x), z: String(p.y) }) : move(id, p));
  const frame = front || iso ? form.marksFor('m', front ? 'y' : undefined)
    : metric === (current.unit === 'm') ? marks : metric ? form.marksFor('m', 'z') : [];
  const points = frame.filter(f => visible(f.id)).map(f => ({ ...f, selected: selected.has(f.id) }));
  const drawn = new Set(points.filter(f => f.selected).map(f => f.id));
  const drawnSelection = survey.rowSelection.order.filter(id => drawn.has(id));
  const proposed = draftPlan(changes);
  const [first, second] = selection.length === 2 ? points.filter(point => point.selected) : [];
  const swapPositions = first && second && proposed && metric === (current.unit === 'm') &&
    (first.position.x !== second.position.x || first.position.y !== second.position.y || first.position.z !== second.position.z)
    ? () => { form.swapPositions(first, second); resetEnds(); } : undefined;
  const beginTranslation = fixtureTranslation({
    form,
    editor,
    points,
    selection,
    choose,
    proposed,
    metric,
    front,
    iso,
  });
  const count = proposed ? writableStageRows(proposed).reduce((n, r) => n + r.fixtures.length, 0) : 0;
  return {
    editor,
    lamps,
    plan,
    known,
    save,
    doWork,
    busy,
    setMessage,
    positionSync,
    form,
    chosen,
    changes,
    layoutView,
    marks,
    placements,
    selection,
    filter,
    candidate,
    setFilter,
    layer,
    hidden,
    showFixtures: setVisible,
    filterLayer: setLayer,
    setView,
    view,
    labels,
    setLabels,
    rigMode,
    setRigMode,
    setMeasuring,
    ends,
    setEnds,
    pick: linePicker.step,
    linePicker,
    selected,
    metric,
    front,
    iso,
    shown,
    metricFixtures,
    choose,
    selectMembers,
    apply,
    moveOnView,
    swapPositions,
    beginTranslation,
    points,
    drawnSelection,
    references: layer === 'unplaced' && metric
      ? [...metricFixtures.values()].filter(f => !hidden.has(f.id)).map(f => ({ id: f.id, position: f.position, selected: false, context: 'reference' as const }))
      : [],
    sketch,
    ...survey,
    proposed,
    count,
  };
}
export type FixtureDesk = ReturnType<typeof useFixtureDesk>;
