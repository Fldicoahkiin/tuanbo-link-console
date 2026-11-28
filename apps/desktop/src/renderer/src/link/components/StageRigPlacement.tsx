import { useState } from 'react';
import {
  editStageFixturePositions,
  audienceStageEnds,
  measuredStageEnds,
  stageDrawingArea,
  placeStageLine,
  resolveStageLine,
  type stageMetricPlacements,
  stageRotationEdits,
  type stageRowSelection,
  type StageFixtureEdit,
} from '@tb/core/link';
import { stagePointSchema, type StageCandidate, type StagePlan, type StagePoint, type StageRow } from '@tb/schema';
import { Button, Select, TextInput } from '../ui';
import { StageRigFields, useStageRigName } from './StageRigSelect';
import { StageKnownEnds } from './StageKnownEnds';
import type { StageEditorProps } from './useStageEditor';

export type RigEnd = Pick<StagePoint, 'x' | 'y'>;
type Props = {
  editor: StageEditorProps;
  selection: ReturnType<typeof stageRowSelection>;
  metric: ReturnType<typeof stageMetricPlacements>;
  candidate: Pick<StageCandidate, 'ids' | 'name'> | undefined;
  previewLine: (fixtures: StageRow['fixtures'] | null) => void;
  ends: [RigEnd | null, RigEnd | null];
  setEnds: (ends: [RigEnd | null, RigEnd | null]) => void;
  picking: boolean;
  pick: () => void;
  apply: (plan: StagePlan) => Promise<void>;
  blocked: boolean;
};

export type StageRigFormProps = Props & {
  ids: number[];
  existing: StageRow | undefined;
};

function useRigPlacement({ editor, ids, ends, apply, metric, existing, selection }: StageRigFormProps) {
  const first = metric.get(ids[0]!)?.position;
  const last = metric.get(ids.at(-1)!)?.position;
  const [method, setMethod] = useState(() => {
    if (existing?.unit === 'm') return 'height';
    return ids.length > 1 && ids.every(id => metric.has(id)) ? 'tag' : 'line';
  });
  const [span, setSpan] = useState({ width: '', depth: '' });
  const lineMode = method === 'line' || method === 'span';
  const defaultName = (ids.length === 1 ? '灯号 ' : '灯排 ') + ids[0];
  const rigName = useStageRigName(defaultName, existing, selection.classification);
  const { name, mount, family } = rigName;
  const [z, setZ] = useState(first && ids.every((id) => metric.get(id)?.position.z === first.z) ? String(first.z) : '');
  const [preserve, setPreserve] = useState(true);
  const [shift, setShift] = useState({ x: '', y: '', z: '' });
  const [angles, setAngles] = useState({ x: '', y: '', z: '' });
  const [coordinates, setCoordinates] = useState([
    first ? [String(first.x), String(first.y)] : ['', ''],
    last ? [String(last.x), String(last.y)] : ['', ''],
  ]);
  const numeric = (s: string) => s.trim() !== '' && Number.isFinite(Number(s));
  const point = (i: number) =>
    ends[i] ??
    (coordinates[i]!.every(numeric) ? { x: Number(coordinates[i]![0]), y: Number(coordinates[i]![1]) } : null);
  const side = editor.plan.audience,
    area = stageDrawingArea(editor.plan, { unit: 'm' });
  const measured =
    method === 'span' &&
    (side || area?.unit === 'm') &&
    numeric(span.width) &&
    Number(span.width) > 0 &&
    numeric(span.depth) &&
    numeric(z)
      ? measuredStageEnds(
          audienceStageEnds(side ?? 'bottom'),
          side ?? 'bottom',
          Number(span.width),
          Number(span.depth),
          Number(z),
          0,
          area,
          true,
        )
      : null;
  const a = method === 'span' ? measured?.[0] : point(0),
    b = method === 'span' ? measured?.[1] : ids.length === 1 ? a : point(1);
  const lineReady = Boolean(a && b && (ids.length === 1 || a.x !== b.x || a.y !== b.y) && name.trim() && numeric(z));
  const selected = new Set(ids);
  const corrected = editor.plan.rows.some((r) =>
    r.fixtures.some((f) => selected.has(f.id) && (f.source === 'manual' || f.source === 'calibrated')),
  );
  const missing = ids.filter((id) => !metric.has(id));
  const rotation =
    method === 'rotate' &&
    stageRotationEdits(
      ids.map((id) => editor.byId.get(id)!),
      metric,
      Object.fromEntries(
        Object.entries(angles)
          .filter(([, value]) => numeric(value))
          .map(([axis, value]) => [axis, Number(value)]),
      ),
    );
  const canApply = rotation
    ? rotation.edits.length > 0
    : lineMode
      ? lineReady
      : !missing.length &&
        (method === 'tag'
          ? Boolean(name.trim())
          : method === 'height'
            ? numeric(z) && ids.some((id) => metric.get(id)?.position.z !== Number(z))
            : Object.values(shift).some((value) => numeric(value) && Number(value) !== 0));
  const commit = () =>
    editor.doWork(async () => {
      let edits: StageFixtureEdit[], row: Pick<StageRow, 'name' | 'mount' | 'family'> | undefined;
      if (rotation) {
        edits = rotation.edits;
      } else if (lineMode && a && b) {
        const placed = placeStageLine(ids, { ...a, z: Number(z) }, { ...b, z: Number(z) }, editor.inventory);
        const resolved = resolveStageLine(editor.plan, { unit: 'm' }, placed, new Map(), preserve, null);
        if (resolved.incompatible.length)
          throw new Error(
            '灯号 ' + resolved.incompatible.join('、') + ' 的修正来自相对图。核实后可取消保留，采用米制排位。',
          );
        edits = resolved.fixtures.map((f) => ({
          fixture: editor.byId.get(f.id)!,
          unit: 'm',
          position: f.position,
          source: f.source,
        }));
      } else if (method === 'tag') {
        edits = ids.map((id) => ({
          fixture: editor.byId.get(id)!,
          unit: 'm',
          position: metric.get(id)!.position,
          source: metric.get(id)!.source,
        }));
      } else {
        edits = ids.map((id) => {
          const at = metric.get(id)!.position;
          const position =
            method === 'height'
              ? { ...at, z: Number(z) }
              : { x: at.x + Number(shift.x), y: at.y + Number(shift.y), z: at.z + Number(shift.z) };
          return { fixture: editor.byId.get(id)!, position, unit: 'm' };
        });
      }
      if (lineMode || method === 'tag') row = { name: name.trim(), ...(mount && { mount }), ...(family && { family }) };
      if (edits.some((e) => !stagePointSchema.safeParse(e.position).success)) throw new Error('灯位超出可用坐标范围');
      await apply(editStageFixturePositions(editor.plan, edits, row));
    });
  return {
    method,
    setMethod,
    lineMode,
    span,
    setSpan,
    ...rigName,
    z,
    setZ,
    preserve,
    setPreserve,
    shift,
    setShift,
    angles,
    setAngles,
    rotation,
    coordinates,
    setCoordinates,
    corrected,
    missing,
    canApply,
    commit,
  };
}
function StageSpanFields({
  plan,
  span,
  setSpan,
}: { plan: StagePlan } & Pick<ReturnType<typeof useRigPlacement>, 'span' | 'setSpan'>) {
  const area = stageDrawingArea(plan, { unit: 'm' });
  return (
    <>
      <label>
        排宽（米）
        <TextInput
          type="number"
          step="any"
          value={span.width}
          onChange={(e) => setSpan({ ...span, width: e.target.value })}
        />
      </label>
      <label>
        {area ? '距台口（米）' : '距原点纵深（米）'}
        <TextInput
          type="number"
          step="any"
          value={span.depth}
          onChange={(e) => setSpan({ ...span, depth: e.target.value })}
        />
      </label>
      <small>
        {area
          ? '从已标出的台口中心量起，灯排与台口平行。'
          : plan.audience
            ? '从 onPC 原点沿观众面向舞台的方向量起，灯排左右居中。'
            : '先选观众侧，或在「画表演区」标出台口。'}
      </small>
    </>
  );
}
export function StageRigPlacement(props: Props) {
  const {
    selection: { existing, order, classification },
    metric,
  } = props;
  const key = JSON.stringify([
    existing?.name,
    classification?.mount,
    classification?.family,
    existing?.unit,
    order.map((id) => [id, metric.get(id)?.position, metric.get(id)?.rotation]),
  ]);
  const form = { ...props, ids: order, existing };
  return <>
    <StageKnownEnds key={JSON.stringify([key, props.candidate?.ids])} {...form} />
    <RigPlacementForm key={key} {...form} />
  </>;
}

function RigAxisInputs({
  value,
  setValue,
  label,
  placeholder,
}: {
  value: Record<keyof StagePoint, string>;
  setValue: (next: Record<keyof StagePoint, string>) => void;
  label: (axis: keyof StagePoint) => string;
  placeholder: (axis: keyof StagePoint) => string;
}) {
  return (
    <div className="stage-fixture-coordinates">
      {(['x', 'y', 'z'] as const).map((axis) => (
        <label key={axis}>
          {label(axis)}
          <TextInput
            type="number"
            step="any"
            placeholder={placeholder(axis)}
            value={value[axis]}
            onChange={(e) => setValue({ ...value, [axis]: e.target.value })}
          />
        </label>
      ))}
    </div>
  );
}

function RigPlacementForm(props: StageRigFormProps) {
  const { editor, ids, ends, setEnds, picking, pick, blocked } = props;
  const angleHint = (axis: keyof StagePoint) => {
    const values = new Set(ids.map((id) => props.metric.get(id)?.rotation?.[axis]));
    if (values.has(undefined)) return '原角度待确认';
    return values.size === 1 ? '保留 ' + [...values][0] + '°' : '逐灯保留';
  };
  const form = useRigPlacement(props);
  const { method, lineMode, rotation, coordinates, missing } = form;
  return (
    <fieldset className="stage-work stage-score-fields" disabled={blocked || editor.busy}>
      <label>
        批量操作
        <Select
          value={method}
          onChange={(e) => {
            if (picking) pick();
            form.setMethod(e.target.value);
          }}
        >
          <option value="line">两端之间等距排灯</option>
          {ids.length > 1 && <option value="span">按排宽和纵深排灯</option>}
          <option value="tag">按现有灯位分排</option>
          <option value="height">统一灯位高度</option>
          <option value="move">整体平移</option>
          <option value="rotate">修改安装朝向</option>
        </Select>
      </label>
      {(lineMode || method === 'tag') && <StageRigFields {...form} />}
      {method === 'line' && (
        <>
          <Button variant="secondary" size="sm" onClick={pick}>
            {picking ? '取消取点' : ids.length === 1 ? '在俯视图点灯位' : '在俯视图点两端'}
          </Button>
          {(ids.length === 1 ? [0] : [0, 1]).map((i) => (
            <div key={i} className="stage-rig-end">
              <span>{i ? '终点' : '起点'}</span>
              {(['x', 'y'] as const).map((axis, j) => (
                <TextInput
                  type="number"
                  step="any"
                  key={axis}
                  placeholder={axis.toUpperCase()}
                  aria-label={(i ? '终点 ' : '起点 ') + axis.toUpperCase()}
                  value={ends[i]?.[axis] ?? coordinates[i]![j]}
                  onChange={(e) => {
                    const next = coordinates.map((pair, index) =>
                      ends[index] ? [String(ends[index].x), String(ends[index].y)] : [...pair],
                    );
                    next[i]![j] = e.target.value;
                    form.setCoordinates(next);
                    setEnds(i ? [ends[0], null] : [null, ends[1]]);
                  }}
                />
              ))}
            </div>
          ))}
        </>
      )}
      {method === 'span' && <StageSpanFields plan={editor.plan} span={form.span} setSpan={form.setSpan} />}
      {lineMode && form.corrected && (
        <label>
          <input type="checkbox" checked={form.preserve} onChange={(e) => form.setPreserve(e.target.checked)} />
          沿用逐灯修正
        </label>
      )}
      {(lineMode || method === 'height') && (
        <label>
          灯位高度 Z（米）
          <TextInput
            type="number"
            step="any"
            placeholder={method === 'height' ? '输入统一高度' : undefined}
            value={form.z}
            onChange={(e) => form.setZ(e.target.value)}
          />
        </label>
      )}
      {(method === 'move' || rotation) && (
        <RigAxisInputs
          value={rotation ? form.angles : form.shift}
          setValue={rotation ? form.setAngles : form.setShift}
          label={(axis) => (rotation ? axis.toUpperCase() + ' 轴（度）' : 'Δ' + axis.toUpperCase())}
          placeholder={(axis) => (rotation ? angleHint(axis) : '0')}
        />
      )}
      <small>
        {rotation
          ? rotation.reason || '填写要统一的轴，其余轴保留每台灯原有的角度。'
          : lineMode
            ? '按下方灯号顺序从起点排到终点。高度以灯体在 onPC 的定位点为准。'
            : missing.length
              ? missing.length + ' 台缺少米制灯位，可先用两端排列。'
              : '所选灯以现有米制位置为基准。'}
      </small>
      <div className="stage-rig-order" aria-label="选灯顺序">
        {ids.join(' · ')}
      </div>
      <Button variant="primary" disabled={!form.canApply || !ids.length || picking} onClick={() => void form.commit()}>
        应用到 {ids.length} 台灯
      </Button>
    </fieldset>
  );
}
