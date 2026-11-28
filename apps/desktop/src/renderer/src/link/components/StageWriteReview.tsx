import { useState } from 'react';
import { stageAreaForRow, stageDrawingArea, writableStageRows } from '@tb/core/link';
import type { StageSaveResult, StagePlan, StageRow } from '@tb/schema';
import { Button, Select } from '../ui';
import { Ma2StageMap } from './Ma2StageMap';
import type { StageEditorProps } from './useStageEditor';

export const audienceNames = { bottom: '图下方', top: '图上方', left: '图左侧', right: '图右侧' } as const;

function positions(row: StageRow) {
  const first = row.fixtures[0]!.position,
    last = row.fixtures.at(-1)!.position;
  const xyz = (p: typeof first) => [p.x, p.y, p.z].join(', ');
  return xyz(first) + (row.fixtures.length > 1 ? ' → ' + xyz(last) : '');
}
export function StageWriteReview({ plan, inventory, known, busy, openFixtures }: Pick<StageEditorProps, 'plan' | 'inventory' | 'known' | 'busy'> & {
  openFixtures: (row?: StageRow) => void;
}) {
  const [drawing, setDrawing] = useState<number | 'm' | null>(null);
  const rows = writableStageRows(plan);
  const sketches = plan.rows.filter(r => r.checked && r.unit === 'relative');
  const placements = new Map(rows.flatMap((row) => row.fixtures.map((f) => [f.id, f] as const)));
  const marks = inventory.fixtures.flatMap((f) => {
    const update = placements.get(f.id);
    const position = update?.position ?? (known.has(f.id) ? f.position : null);
    return position ? [{ id: f.id, position, selected: Boolean(update) }] : [];
  });
  const sketch = drawing === 'm' ? undefined : sketches.find(r => r.fixtures[0]!.id === drawing) ?? (marks.length ? undefined : sketches[0]);
  const plotted = sketch ? sketch.fixtures.map(f => ({ id: f.id, position: f.position, selected: true })) : marks;
  return (
    <div className="stage-columns">
      <section className="stage-panel stage-plot">
        <header>
          <h2>{sketch ? '相对灯位草图' : '写入后的俯视图'}</h2>
          {sketches.length ? <Select aria-label="核对图纸" width="auto" value={sketch?.fixtures[0]?.id ?? 'm'}
            onChange={e => setDrawing(e.target.value === 'm' ? 'm' : Number(e.target.value))}>
            <option value="m">米制灯位</option>
            {sketches.map(r => <option key={r.fixtures[0]!.id} value={r.fixtures[0]!.id}>{r.name} · {r.fixtures.length} 台</option>)}
          </Select> : <span>米制</span>}
        </header>
        {plotted.length > 0 ? <Ma2StageMap
          marks={plotted}
          area={sketch ? stageAreaForRow(plan, sketch) : stageDrawingArea(plan, { unit: 'm' })}
          layoutView={sketch?.layoutView}
          rows={sketch ? [sketch] : []}
          ends={[]}
          relative={Boolean(sketch)}
          fit={Boolean(sketch)}
          audience={plan.audience}
          onPoint={undefined}
          onMove={undefined}
        /> : <p>尚无可核对的米制灯位。可在摆灯位中选灯、标位置。</p>}
        {!sketch && (plotted.length ? <p className="stage-key">
          <i />
          本次写入 <i />
          保留原位
        </p> : <div><Button size="sm" variant="secondary" disabled={busy} onClick={() => openFixtures()}>去摆灯位</Button></div>)}
      </section>
      <section className="stage-panel stage-checklist">
        <header>
          <h2>{sketch ? '灯排顺序与尺寸' : '写入清单'}</h2>
          <span>
            {placements.size} 台灯位可写
          </span>
        </header>
        {sketch && <>
          <p>{sketch.layoutView ? 'Layout ' + sketch.layoutView + ' 相对坐标' : '已确认排内顺序'} · {sketch.siteChecked ? '现场已核实' : '待现场核实'}</p>
          <strong className="stage-ids">{sketch.fixtures.map(f => f.id).join(' · ')}</strong>
          <p>{sketch.fixtures.length === 1 ? '按米定位时，点安装位置并填高度。' : '直线等距的一排，只需在米制图定两端并填同排高度。'}</p>
          <div><Button size="sm" disabled={busy} onClick={() => openFixtures(sketch)}>为「{sketch.name}」补尺寸</Button></div>
        </>}
        {!sketch && rows.length > 0 && <p>{plan.audience ? '观众在' + audienceNames[plan.audience] : '观众侧待确认，米制灯位可先写入'}。展开灯排核对顺序与坐标。</p>}
        {!sketch && rows.map((row) => (
          <details key={row.fixtures[0]!.id} open={rows.length === 1}>
            <summary>
              {row.name} · {row.fixtures.length} 台
            </summary>
            <p>{row.siteChecked ? '现场已核实' : '待现场核实'} · 灯号顺序</p>
            <strong className="stage-ids">{row.fixtures.map((f) => f.id).join(' · ')}</strong>
            <p>两端 X、Y、Z（米）</p>
            <strong>{positions(row)}</strong>
          </details>
        ))}
        <p>{inventory.fixtures.length - placements.size} 台沿用原 Show。{sketches.length > 0 && '另存 ' + sketches.length + ' 排相对草图，可用于按排内顺序编灯。'}</p>
      </section>
    </div>
  );
}
export type StageReceipt = StageSaveResult & { name: string; plan: StagePlan; total: number };
