import { useFixtureHistory } from './useFixtureHistory';
import { StageFixtureModel } from './StageFixtureModels';
import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { editStageFixturePositions, type StageFixtureEdit } from '@tb/core/link';
import { stagePointSchema, type StageFixtureInput, type UnfinishedStage, type StagePlan, type StagePoint } from '@tb/schema';
import { Button, Select, TextInput } from '../ui';
import type { StageEditorProps } from './useStageEditor';

type Fields = StageFixtureInput;
export type StageFixtureDrafts = Map<number, Fields>;
export type FixtureEditorProps = {
  editor: StageEditorProps;
  changes: StageFixtureDrafts;
  setChanges: Dispatch<SetStateAction<StageFixtureDrafts>>;
  resume?: UnfinishedStage | undefined;
};
const fields = (unit: Fields['unit'], position?: StagePoint | null): Fields => ({
  unit,
  x: position ? String(position.x) : '',
  y: position ? String(position.y) : '',
  z: unit === 'relative' ? '0' : position ? String(position.z) : '',
});
const parsed = (value: Fields) => {
  if (![value.x, value.y, value.z].every((v) => v.trim())) return null;
  const result = stagePointSchema.safeParse({ x: Number(value.x), y: Number(value.y), z: Number(value.z) });
  return result.success ? result.data : null;
};

export function useFixturePositions(props: FixtureEditorProps) {
  const { editor, changes } = props;
  const { lamps, plan, known, byId } = editor;
  const [chosen, select] = useState(props.resume?.chosen ?? lamps[0]!.id);
  const [preferredLayout, preferLayout] = useState<number>();
  const placements = useMemo(
    () => new Map(plan.rows.flatMap((row) => row.fixtures.map((f) => [f.id, { row, fixture: f }] as const))),
    [plan.rows],
  );
  const sketches = useMemo(() => {
    const drawings = new Map<number, Map<number, StagePoint>>();
    for (const candidate of editor.inventory.candidates) {
      if (!candidate.layout) continue;
      for (const p of candidate.sketch ?? []) {
        const views = drawings.get(p.id) ?? new Map<number, StagePoint>();
        if (!views.has(candidate.layout)) views.set(candidate.layout, { x: p.x, y: p.y, z: 0 });
        drawings.set(p.id, views);
      }
    }
    return drawings;
  }, [editor.inventory.candidates]);
  const original = (id: number, view = preferredLayout) => {
    const item = placements.get(id);
    if (item)
      return {
        ...fields(item.row.unit, item.fixture.position),
        ...(item.row.layoutView && { layoutView: item.row.layoutView }),
      };
    if (known.has(id)) return fields('m', byId.get(id)?.position);
    const views = sketches.get(id);
    const layout = view && views?.has(view) ? view : views?.keys().next().value;
    return layout ? { ...fields('relative', views?.get(layout)), layoutView: layout } : fields('m');
  };
  const current = changes.get(chosen) ?? original(chosen);
  const row = placements.get(chosen)?.row;
  const layoutView = current.unit === 'relative' ? current.layoutView : undefined;
  const draftPlan = (values: StageFixtureDrafts, base = plan) => {
    const edits: StageFixtureEdit[] = [];
    for (const [id, fields] of values) {
      const p = parsed(fields);
      if (!p) return null;
      const rotation = fields.rotation && parsed({ unit: 'm', ...fields.rotation });
      if (fields.rotation && !rotation) return null;
      const layout = fields.unit === 'relative' ? fields.layoutView : undefined;
      edits.push({
        fixture: byId.get(id)!,
        unit: fields.unit,
        position: p,
        ...(rotation && { rotation }),
        ...(layout && { layoutView: layout }),
      });
    }
    return edits.length ? editStageFixturePositions(base, edits) : base;
  };
  const history = useFixtureHistory(props, draftPlan);
  const { change } = history;
  const update = (id: number, value: Partial<Fields>, input?: symbol) =>
    change(new Map(changes).set(id, { ...(changes.get(id) ?? original(id, layoutView)), ...value }), input);
  const clear = (id: number) => {
    const next = new Map(changes);
    next.delete(id);
    change(next);
  };
  const here = parsed(current);
  const marksFor = (unit: Fields['unit'], hiddenAxis?: 'y' | 'z') => lamps.flatMap((lamp) => {
    const item = placements.get(lamp.id);
    const value = changes.get(lamp.id) ?? original(lamp.id, layoutView);
    if (
      unit === 'relative' &&
      lamp.id !== chosen &&
      (layoutView ? value.layoutView !== layoutView : !row || item?.row !== row)
    )
      return [];
    const missingAxis = unit === 'm' && hiddenAxis && !value[hiddenAxis].trim() ? hiddenAxis : undefined;
    // A 2D projection only needs its two visible axes. The stand-in never enters the fixture draft.
    const point = value.unit === unit && parsed(missingAxis ? { ...value, [missingAxis]: '0' } : value);
    return point ? [{ id: lamp.id, position: point, selected: lamp.id === chosen, missingAxis }] : [];
  });
  const marks = marksFor(current.unit, 'z');
  const move = (id: number, p: Pick<StagePoint, 'x' | 'y'>) => update(id, { x: String(p.x), y: String(p.y) });
  function swapPositions(first: (typeof marks)[number], second: (typeof marks)[number]) {
    const next = new Map(changes);
    for (const [from, to] of [[first, second], [second, first]] as const) {
      const value = changes.get(from.id) ?? original(from.id, layoutView);
      const { x, y, z } = to.position;
      next.set(from.id, { ...value, x: String(x), y: String(y), z: String(z) });
    }
    history.change(next);
  }
  return {
    chosen,
    select,
    preferLayout,
    changes,
    original,
    current,
    row,
    layoutView,
    update,
    clear,
    here,
    marks,
    marksFor,
    move,
    swapPositions,
    placements,
    draftPlan,
    history,
  };
}

export function StageFixtureProperties({
  editor,
  form,
  choose,
  group,
  proposed,
  apply,
}: {
  editor: StageEditorProps;
  form: ReturnType<typeof useFixturePositions>;
  choose: (id: number) => void;
  group: () => void;
  proposed: StagePlan | null;
  apply: (next: StagePlan) => Promise<void>;
}) {
  const { busy, lamps, known, positionSync, doWork } = editor;
  const { chosen, current, row, original, update, clear, placements, changes, here } = form;
  const input = useRef<symbol>(undefined);
  const metric = current.unit === 'm';
  const missing = metric ? (['x', 'y', 'z'] as const).filter(axis => !current[axis].trim()) : [];
  return (
    <fieldset
      className="stage-work stage-score-fields"
      disabled={busy}
      onFocusCapture={() => {
        input.current = Symbol();
      }}
    >
      <label>
        编辑灯号
        <Select value={chosen} onChange={(e) => choose(Number(e.target.value))}>
          {lamps.map((f) => (
            <option key={f.id} value={f.id}>
              {f.id} · {f.name}
            </option>
          ))}
        </Select>
      </label>
      <p>
        {row?.name ?? (known.has(chosen) ? '来自 Show 的 Stage 灯位' : '待定位')} · {editor.byId.get(chosen)?.type}
      </p>
      <StageFixtureModel fixture={editor.byId.get(chosen)!} />
      <label>
        坐标单位
        <Select
          value={current.unit}
          onChange={(e) => {
            const unit = e.target.value === 'm' ? 'm' : 'relative',
              base = original(chosen);
            update(chosen, base.unit === unit ? base : fields(unit));
          }}
        >
          <option value="m">米</option>
          <option value="relative">相对位置</option>
        </Select>
      </label>
      <div className="stage-fixture-coordinates">
        {(['x', 'y', 'z'] as const)
          .filter((a) => metric || a !== 'z')
          .map((a) => (
            <label key={a}>
              {a === 'z' ? 'Z 高度' : a.toUpperCase()}
              <TextInput
                type="number"
                step="any"
                aria-label={'灯位 ' + a.toUpperCase()}
                value={current[a]}
                onChange={(e) => update(chosen, { [a]: e.target.value }, input.current)}
              />
            </label>
          ))}
      </div>
      {metric && (
        <details>
          <summary>安装朝向（度）</summary>
          <div className="stage-fixture-coordinates">
            {(['x', 'y', 'z'] as const).map((axis) => {
              const from = placements.get(chosen)?.fixture.rotation ?? editor.byId.get(chosen)?.rotation;
              const values = current.rotation ?? {
                x: String(from?.x ?? ''),
                y: String(from?.y ?? ''),
                z: String(from?.z ?? ''),
              };
              return (
                <label key={axis}>
                  {axis.toUpperCase()}
                  <TextInput
                    aria-label={'旋转 ' + axis.toUpperCase()}
                    type="number"
                    step="any"
                    value={values[axis]}
                    onChange={(e) => update(chosen, { rotation: { ...values, [axis]: e.target.value } }, input.current)}
                  />
                </label>
              );
            })}
          </div>
        </details>
      )}
      <small>
        {missing.length === 3
          ? '在俯视图点选灯位，再补高度；也可直接输入三个坐标。'
          : missing.length
          ? '还需填写' + missing.map(axis => ({ x: '横向 X', y: '纵深 Y', z: '高度 Z' })[axis]).join('、') + '。'
          : metric
          ? positionSync.enabled
            ? '米制修改实时送到工作副本。'
            : '启用实时同步后，MA 3D 可跟随工作副本。'
          : '相对位置仅用于草图。选择米制并补齐高度后即可同步。'}
      </small>
      <Button
        variant="primary"
        disabled={!here || !changes.has(chosen) || !proposed}
        onClick={() =>
          void doWork(async () => {
            if (proposed) await apply(proposed);
          })
        }
      >
        {changes.size > 1 ? '保存全部调整' : '保存此灯位置'}
      </Button>
      <Button variant="secondary" disabled={!changes.has(chosen)} onClick={() => clear(chosen)}>
        撤回本次调整
      </Button>
      <Button variant="secondary" onClick={group}>
        设置安装位置或批量排灯
      </Button>
    </fieldset>
  );
}

export function StageMissingCoordinate({ axis, ids, form, busy }: {
  axis: 'z' | 'y'; ids: number[]; form: ReturnType<typeof useFixturePositions>; busy: boolean;
}) {
  const [value, setValue] = useState('');
  const label = axis === 'z' ? '高度 Z' : '纵深 Y';
  const valid = Boolean(value.trim()) && stagePointSchema.shape[axis].safeParse(Number(value)).success;
  function complete() {
    const next = new Map(form.changes);
    for (const id of ids) {
      const fields = next.get(id);
      if (fields) next.set(id, { ...fields, [axis]: value });
    }
    form.history.change(next);
  }
  return <fieldset className="stage-work stage-score-fields" disabled={busy}>
    <label>补齐{label}（米）
      <TextInput type="number" step="any" value={value} onChange={e => setValue(e.target.value)} />
    </label>
    <Button variant="primary" disabled={!valid} onClick={complete}>为 {ids.length} 台补齐{label}</Button>
  </fieldset>;
}
