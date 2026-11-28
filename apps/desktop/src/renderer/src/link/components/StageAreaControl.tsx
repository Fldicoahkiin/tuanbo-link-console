import { useMemo, useRef, useState } from 'react';
import { stageMetricPlacements, stageDrawingArea, stageFrameKey, setStageDrawingArea } from '@tb/core/link';
import { stageAreaSchema, type StageArea } from '@tb/schema';
import { Button, Notice, Select, TextInput } from '../ui';
import { Ma2StageMap, type StageMark } from './Ma2StageMap';
import type { StageEditorProps } from './useStageEditor';

const names = ['台口左端', '台口右端', '后边界上的一点'] as const;
type XY = { x: string; y: string };
const empty = (): XY[] => names.map(() => ({ x: '', y: '' }));

function areaPoints(area?: StageArea) {
  return area ? [area.frontLeft, area.frontRight, area.backPoint].map(p => ({ x: String(p.x), y: String(p.y) })) : empty();
}

function areaMarks(editor: StageEditorProps, unit: StageArea['unit'], layout: number | undefined) {
  const marks = new Map<number, StageMark>();
  if (unit === 'm')
    return [...stageMetricPlacements(editor.plan, editor.lamps, editor.known).values()].map((f) => ({
      id: f.id,
      position: f.position,
      selected: false,
    }));
  if (layout) {
    for (const c of editor.inventory.candidates) {
      if (c.layout === layout)
        for (const p of c.sketch ?? [])
          marks.set(p.id, { id: p.id, position: { x: p.x, y: p.y, z: 0 }, selected: false });
    }
  }
  for (const row of editor.plan.rows) {
    for (const f of row.fixtures) {
      marks.delete(f.id);
      if (row.unit === unit && layout && row.layoutView === layout) {
        marks.set(f.id, { id: f.id, position: f.position, selected: false });
      }
    }
  }
  return [...marks.values()];
}

export function StageAreaControl({ editor }: { editor: StageEditorProps }) {
  const last = editor.plan.area;
  const layouts = [...new Set(editor.inventory.candidates.flatMap((c) => (c.layout ? [c.layout] : [])))];
  const [unit, setUnit] = useState<StageArea['unit']>(() =>
    last?.unit ?? (stageMetricPlacements(editor.plan, editor.lamps, editor.known).size ? 'm' : 'relative'),
  );
  const [layout, setLayout] = useState(last?.unit === 'relative' ? last.layoutView : editor.layoutView ?? layouts[0]);
  const drawing = { unit, layoutView: unit === 'relative' ? layout : undefined };
  const existing = stageDrawingArea(editor.plan, drawing);
  const drafts = useRef(new Map<string, { points: XY[]; selected: number | null }>());
  const marks = useMemo(() => areaMarks(editor, unit, layout), [editor, unit, layout]);
  const [points, setPoints] = useState<XY[]>(() => areaPoints(existing));
  const [selected, select] = useState<number | null>(existing ? null : 0);
  function openDrawing(nextUnit: StageArea['unit'], nextLayout: number | undefined) {
    const next = { unit: nextUnit, layoutView: nextLayout };
    if (stageFrameKey(next) === stageFrameKey(drawing)) return;
    drafts.current.set(stageFrameKey(drawing), { points, selected });
    const draft = drafts.current.get(stageFrameKey(next));
    const saved = stageDrawingArea(editor.plan, next);
    setUnit(nextUnit);
    setLayout(nextLayout);
    setPoints(draft?.points ?? areaPoints(saved));
    select(draft ? draft.selected : saved ? null : 0);
  }
  const parsed = points.map((p) => ({ x: Number(p.x), y: Number(p.y) }));
  const valid =
    points.every((p) => p.x.trim() && p.y.trim()) &&
    stageAreaSchema.safeParse({
      unit,
      ...(unit === 'relative' && layout && { layoutView: layout }),
      frontLeft: parsed[0],
      frontRight: parsed[1],
      backPoint: parsed[2],
    });
  const reset = () => {
    setPoints(empty());
    select(0);
  };
  const place = (value: XY, index: number) => setPoints((old) => old.map((p, i) => (i === index ? value : p)));
  const ready = valid && valid.success ? valid.data : undefined;
  const changed = !existing || !ready || existing.unit !== ready.unit || existing.layoutView !== ready.layoutView ||
    (['frontLeft', 'frontRight', 'backPoint'] as const).some((key) =>
      existing[key].x !== ready[key].x || existing[key].y !== ready[key].y);
  const save = (remove: boolean) =>
    void editor.doWork(async () => {
      if (!remove && !ready) throw Error('请标出不同的台口两端，再指定后边界。');
      await editor.save(setStageDrawingArea(editor.plan, drawing, remove ? undefined : ready));
      if (remove) reset();
      else select(null);
      editor.setMessage(remove ? '表演区已移除。' : '表演区已保存到草图。');
    });
  return (
    <div className="stage-columns stage-area-workspace">
      <section className="stage-panel stage-area-canvas" aria-label="表演区俯视图">
        <Ma2StageMap
          key={stageFrameKey(drawing)}
          marks={marks}
          labels
          fit={marks.length > 0}
          area={ready}
          handles={{
            points: parsed.flatMap((position, i) => points[i]!.x.trim() && points[i]!.y.trim() &&
              Number.isFinite(position.x) && Number.isFinite(position.y)
              ? [{ index: i, position, name: names[i]! }] : []),
            fitArea: existing,
            move: editor.busy ? undefined : (i, p) => place({ x: String(p.x), y: String(p.y) }, i),
          }}
          relative={unit === 'relative'}
          layoutView={layout}
          onMove={undefined}
          ends={[]}
          audience={editor.plan.audience}
          onPoint={
            editor.busy || selected === null
              ? undefined
              : (p) => {
                  place({ x: String(p.x), y: String(p.y) }, selected);
                  const remaining = points.findIndex((value, i) => i !== selected && !(value.x.trim() && value.y.trim()));
                  select(remaining < 0 ? null : remaining);
                }
          }
        />
      </section>
      <section className="stage-panel stage-inspector">
        <header>
          <h2>演员活动范围</h2>
          <span>{existing && !changed ? '已保存范围' : points.some((p) => p.x || p.y) ? '待采用' : '表演区未指定'}</span>
        </header>
        <fieldset className="stage-work stage-score-fields" disabled={editor.busy}>
          <p role="status">{selected === null ? '拖动图上的边界点可以微调。' : '请在图上点出' + names[selected] + '（按观众视角）。'}</p>
          <label>
            坐标依据{' '}
            <Select
              value={unit}
              onChange={(e) => openDrawing(e.target.value === 'm' ? 'm' : 'relative', layout)}
            >
              <option value="relative">相对示意</option>
              <option value="m">onPC 米制坐标</option>
            </Select>
          </label>
          {unit === 'relative' && layouts.length > 0 && (
            <label>
              参照图{' '}
              <Select
                value={layout ?? ''}
                onChange={(e) => openDrawing('relative', e.target.value ? Number(e.target.value) : undefined)}
              >
                <option value="">空白示意图</option>
                {layouts.map((n) => (
                  <option key={n} value={n}>
                    Layout {n}
                  </option>
                ))}
              </Select>
            </label>
          )}
          <p>
            {unit === 'm'
              ? '图上点选为估计位置。有现场尺寸时可输入米数。'
              : '相对范围用于分区。精确打点还需要现场尺寸和光束校准。'}
          </p>
          {names.map((name, i) => (
            <div className="stage-fields" key={name}>
              <Button variant="secondary" size="sm" aria-label={name} aria-pressed={i === selected} onClick={() => select(i)}>
                {i === 2 ? '后边界' : name}
              </Button>
              {(['x', 'y'] as const).map((axis) => (
                <label key={axis}>
                  {axis.toUpperCase()}{' '}
                  <TextInput
                    type="number"
                    step="any"
                    aria-label={name + ' ' + axis.toUpperCase()}
                    value={points[i]![axis]}
                    onChange={(e) => place({ ...points[i]!, [axis]: e.target.value }, i)}
                  />
                </label>
              ))}
            </div>
          ))}
          <div className="stage-actions">
            <Button variant="primary" disabled={!ready || !changed} onClick={() => save(false)}>
              采用这个范围
            </Button>
            {existing && (
              <Button variant="secondary" onClick={() => save(true)}>
                移除表演区
              </Button>
            )}
          </div>
          {points.every((p) => p.x.trim() && p.y.trim()) && valid && !valid.success && (
            <Notice tone="error">请核对台口两端和后边界，三点需要围出一个平面范围。</Notice>
          )}
        </fieldset>
      </section>
    </div>
  );
}
