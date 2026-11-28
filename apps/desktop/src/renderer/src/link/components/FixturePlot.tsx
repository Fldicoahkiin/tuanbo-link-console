import { stageAreaForRow } from '@tb/core/link';
import { useEffect, useState, type ReactNode } from 'react';
import { Maximize2, Minimize2, PanelLeft, PanelRight } from 'lucide-react';
import type { StageRow } from '@tb/schema';
import { Button, IconButton } from '../ui';
import type { FixtureDesk } from './useFixtureDesk';
import type { RigEnd } from './StageRigPlacement';
import { Ma2StageMap } from './Ma2StageMap';
import type { DrawingCamera, DrawingOptions } from './StageDrawingTools';

type Drawer = 'catalog' | 'inspector';
export function FixturePlot(desk: FixtureDesk & {
  preview: StageRow['fixtures'] | null;
  expanded: boolean;
  fullScreenTools: ReactNode;
  expand: () => void;
  panel: Drawer | null;
  togglePanel: (panel: Drawer) => void;
  reveal: DrawingOptions['reveal'];
}) {
  const [placingId, place] = useState<number | null>(null);
  const [views] = useState(() => new Map<string, DrawingCamera>());
  const {
    plan,
    busy,
    chosen,
    layoutView,
    setView,
    labels,
    setLabels,
    rigMode,
    ends,
    setEnds,
    pick,
    linePicker,
    metric,
    front,
    iso,
    choose,
    moveOnView,
    points,
  } = desk;
  const frame = metric ? 'stage' : layoutView ?? 'row-' + (desk.placements.get(chosen)?.row.fixtures[0]?.id ?? chosen);
  const viewKey = JSON.stringify([frame, front, iso]);
  const single = desk.selection.length === 1 && !rigMode;
  const placing = single && !iso && placingId === chosen;
  const estimates = (desk.unplacedRow && !metric ? desk.sketch : desk.preview)?.map(f => ({ id: f.id, position: f.position, selected: false, context: 'preview' as const })) ?? [];
  const caption = pick !== null
    ? pick ? '点终点' : desk.selection.length === 1 ? '点选灯位' : '点起点'
    : placing ? '点选灯位' : metric
      ? (estimates.length ? '单位 米 · 菱形为待确认灯位' : desk.references.length ? '单位 米 · 空心点为已有灯位' : '单位 米')
      : layoutView ? 'Layout ' + layoutView : '相对位置';
  useEffect(() => {
    if (placingId !== null && !placing) place(null);
  }, [placing, placingId]);
  return (
    <section className="stage-panel stage-plot stage-drawing-canvas" aria-label="灯位绘图区">
      <div className="stage-map-tools">
        {!desk.expanded && <div className="stage-panel-switch">
          <IconButton size="sm" icon={PanelLeft} label="灯具与同步" aria-expanded={desk.panel === 'catalog'}
            onClick={() => desk.togglePanel('catalog')} />
          <IconButton size="sm" icon={PanelRight} label="灯位属性" aria-expanded={desk.panel === 'inspector'}
            onClick={() => desk.togglePanel('inspector')} />
        </div>}
        <Button size="sm" variant={front || iso ? 'secondary' : 'primary'} onClick={() => setView('top')}>
          俯视 XY
        </Button>
        <Button
          size="sm"
          variant={front ? 'primary' : 'secondary'}
          disabled={!metric || pick !== null}
          onClick={() => setView('front')}
        >
          正视 XZ
        </Button>
        <Button
          size="sm"
          variant={iso ? 'primary' : 'secondary'}
          disabled={!metric || pick !== null}
          onClick={() => setView('iso')}
        >
          三维轴测
        </Button>
        <label>
          <input type="checkbox" checked={labels} onChange={(e) => setLabels(e.target.checked)} />
          灯号
        </label>
        {single && !iso && (
          <Button
            variant="ghost"
            size="sm"
            aria-pressed={placing}
            disabled={busy}
            onClick={() => place(placingId === chosen ? null : chosen)}
          >
            点图定位
          </Button>
        )}
        {desk.fullScreenTools}
        <Button
          size="sm"
          variant="secondary"
          icon={desk.expanded ? Minimize2 : Maximize2}
          aria-label={desk.expanded ? '恢复面板' : '展开绘图区'}
          onClick={desk.expand}
        >{desk.expanded ? '恢复面板' : '铺满窗口'}</Button>
      </div>
      <Ma2StageMap
        key={viewKey}
        drawing={{
          views,
          viewKey,
          layer: desk.layer,
          caption,
          selectedCount: desk.selection.length,
          translate: desk.beginTranslation,
          reveal: desk.reveal,
          placing: pick !== null || placing,
          select: desk.selectMembers,
        }}
        marks={[...desk.references, ...estimates, ...points]}
        ends={rigMode && !front && !iso ? ends.filter((p): p is RigEnd => p !== null) : []}
        anchors={linePicker.first ? [linePicker.first] : []}
        area={stageAreaForRow(plan, { unit: metric ? 'm' : 'relative', layoutView })}
        audience={plan.audience}
        layoutView={layoutView}
        relative={!metric}
        fit
        elevation={front}
        oblique={iso}
        labels={labels}
        rows={plan.rows}
        onSelect={busy || pick !== null || placing ? undefined : (id) => choose([id], false)}
        onMove={undefined}
        onPoint={
          busy || iso
            ? undefined
            : pick !== null
              ? (p) => linePicker.take(p, desk.selection.length === 1, (first, last) => setEnds([first, last]))
              : placing
                ? (p) => {
                    moveOnView(chosen, p);
                    place(null);
                  }
                : undefined
        }
      />
      <output data-drag-readout="" aria-live="off" hidden />
    </section>
  );
}
