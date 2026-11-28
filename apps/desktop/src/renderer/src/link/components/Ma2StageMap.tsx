import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Move } from 'lucide-react';
import { stageAreaFrame, stageFrameKey } from '@tb/core/link';
import type { StageArea, StagePoint, StageRow } from '@tb/schema';
import { StageFixtureMenu } from './StageFixtureMenu';
import { StageDrawingTools, useStageDrawing, type DrawingCamera, type DrawingOptions } from './StageDrawingTools';
import { StageAreaHandles, type AreaHandles } from './StageAreaHandles';
import { useStageSurveyPointer } from './useStageSurveyPointer';
import { areaCaptionPoint, canvasPoint, projectFloor } from './stage-projection';

export type StageMark = { id: number; position: StagePoint; selected: boolean; level?: number | 'inherited' | undefined; representative?: boolean; context?: 'reference' | 'preview'; missingAxis?: 'y' | 'z' | undefined };
type Point = Pick<StagePoint, 'x' | 'y'>;
function gridTicks(min: number, max: number, slots: number) {
  const span = (max - min) / slots;
  const power = 10 ** Math.floor(Math.log10(Math.max(span, 0.001)));
  const step = ([1, 2, 5, 10].find((n) => n * power >= span) ?? 10) * power;
  const first = Math.ceil(min / step);
  return Array.from({ length: Math.max(0, Math.floor(max / step) - first + 1) }, (_, i) =>
    Number(((first + i) * step).toFixed(3)),
  );
}
type CanvasBounds = { width: number; height: number; left: number; right: number; top: number; bottom: number };
function cameraProjection(bounds: CanvasBounds, camera: { cx: number; cy: number; scale: number }) {
  const { width, height, left, right, top, bottom } = bounds;
  const { cx, cy, scale } = camera;
  const midX = (width + left - right) / 2,
    midY = (height + top - bottom) / 2;
  return {
    ...bounds,
    ...camera,
    midX,
    midY,
    x: (v: number) => midX + (v - cx) * scale,
    y: (v: number) => midY - (v - cy) * scale,
    ticksX: gridTicks(cx + (left - midX) / scale, cx + (width - right - midX) / scale, 7),
    ticksY: gridTicks(cy + (midY - height + bottom) / scale, cy + (midY - top) / scale, 5),
  };
}
type MapOptions = {
  marks: StageMark[];
  area?: StageArea | undefined;
  anchors?: Point[];
  handles?: AreaHandles;
  ends: Point[];
  onPoint: ((p: Point) => void) | undefined;
  onMove: ((id: number, p: Point) => void) | undefined;
  onSelect?: ((id: number) => void) | undefined;
  audience: string | null;
  relative: boolean;
  layoutView?: number | undefined;
  fit?: boolean;
  fill?: boolean;
  highlightFixture?: number | null | undefined;
  elevation?: boolean;
  labels?: boolean | 'representatives';
  oblique?: boolean;
  rows?: StageRow[];
  drawing?: DrawingOptions;
};
function projection(
  { marks, ends, area, handles, relative, layoutView, elevation, oblique, onPoint, fit, drawing }: MapOptions,
  viewport: { width: number; height: number } | null,
) {
  const width = viewport?.width ?? 600;
  const padding = viewport
    ? { left: 40, right: 20, top: 40, bottom: 36 }
    : { left: 54, right: 36, top: 42, bottom: 44 };
  const { left, right, top, bottom } = padding;
  const drawingFrame: Pick<StageRow, 'unit' | 'layoutView'> = { unit: relative ? 'relative' : 'm', layoutView };
  const frame = !elevation && area ? stageAreaFrame(area) : undefined;
  const project = (p: StagePoint) =>
    oblique ? projectFloor(p) : { x: p.x, y: elevation ? p.z : p.y };
  const projected = marks.map((m) => ({ ...m, original: m.position, position: project(m.position) }));
  const outline = frame?.outline.map((p) => project({ ...p, z: 0 }));
  // The grid covers the displayed fixtures. Only a separately confirmed area represents the performance space.
  const floorGrid: [Point, Point][] = [];
  if (oblique && marks.length) {
    const xs = marks.map((m) => m.position.x),
      ys = marks.map((m) => m.position.y);
    const x0 = Math.floor(Math.min(...xs)) - 1,
      x1 = Math.ceil(Math.max(...xs)) + 1;
    const y0 = Math.floor(Math.min(...ys)) - 1,
      y1 = Math.ceil(Math.max(...ys)) + 1;
    for (const x of gridTicks(x0, x1, 10)) floorGrid.push([project({ x, y: y0, z: 0 }), project({ x, y: y1, z: 0 })]);
    for (const y of gridTicks(y0, y1, 10)) floorGrid.push([project({ x: x0, y, z: 0 }), project({ x: x1, y, z: 0 })]);
  }
  const floor = floorGrid.flat();
  // Editing a boundary must not move the drawing under the pointer.
  const saved = handles?.fitArea;
  const fitOutline = handles
    ? saved && stageFrameKey(saved) === stageFrameKey(drawingFrame)
      ? stageAreaFrame(saved).outline.concat(saved.backPoint)
      : []
    : outline ?? [];
  const points = [...projected.map((m) => m.position), ...ends, ...fitOutline, ...floor],
    grid = !relative && Boolean(onPoint || handles);
  const fitRelative = fit && relative && points.length > 0;
  const tight = fit && points.length > 0;
  const xmin = Math.min(tight ? Infinity : grid ? -5 : 0, ...points.map((p) => p.x)),
    xmax = Math.max(tight ? -Infinity : grid ? 5 : relative ? 1 : 0, ...points.map((p) => p.x));
  const ymin = Math.min(tight && !elevation ? Infinity : grid && !elevation ? -2 : 0, ...points.map((p) => p.y)),
    ymax = Math.max(tight ? -Infinity : grid ? 8 : relative ? 1 : 0, ...points.map((p) => p.y));
  const compact = fitRelative && ymax - ymin <= (xmax - xmin) * 0.15;
  const height = viewport?.height ?? (compact ? 145 : 368);
  const scale = Math.min(
    (width - left - right) / Math.max(xmax - xmin, 0.001),
    (height - top - bottom) / Math.max(ymax - ymin, 0.001),
    // In the editor a row should use the available screen, including after expanding the canvas.
    // Keep some surroundings when zooming to a single point or nearly coincident fixtures.
    drawing && viewport ? Math.min(width - left - right, height - top - bottom) / (relative ? 0.25 : 1) : relative ? 560 : 90,
  );
  const cx = (xmin + xmax) / 2,
    cy = (ymin + ymax) / 2;
  const ordered = [...projected.filter((m) => !m.selected), ...projected.filter((m) => m.selected)];
  const plotted = new Map(projected.filter(m => m.context !== 'preview').map((m) => [m.id, m.position]));
  return {
    frame,
    floorGrid,
    outline,
    project,
    plotted,
    projected,
    ordered,
    compact,
    ...cameraProjection({ width, height, ...padding }, { cx, cy, scale }),
  };
}
function StageGuides({ geometry, options }: { geometry: ReturnType<typeof projection>; options: MapOptions }) {
  const { frame, floorGrid, outline, project, plotted, x, y, width, height, left, right, top, bottom, ticksX, ticksY } =
    geometry;
  const { marks, oblique, relative, rows = [] } = options;
  const movable = new Set(options.drawing && !options.drawing.placing
    ? marks.filter(m => m.selected && !m.context).map(m => m.id) : []);
  const screenOutline = outline?.map(p => ({ x: x(p.x), y: y(p.y) }));
  const [leftEnd, rightEnd] = oblique ? [] : screenOutline ?? [];
  const caption = screenOutline && areaCaptionPoint(screenOutline,
    geometry.projected.map(({ position: p }) => ({ x: x(p.x), y: y(p.y) })), width, height);
  return (
    <>
      {oblique && (
        <g className="stage-grid">
          {floorGrid.map(([a, b], i) => (
            <line key={i} x1={x(a.x)} y1={y(a.y)} x2={x(b.x)} y2={y(b.y)} />
          ))}
        </g>
      )}
      {!oblique && (
        <g className="stage-grid">
          {ticksX.map((v) => (
            <g key={v}>
              <line x1={x(v)} x2={x(v)} y1={options.drawing ? 0 : top - 12} y2={options.drawing ? height : height - bottom + 10} />
              {!relative && (
                <text x={x(v)} y={height - 19} textAnchor="middle">
                  {v} m
                </text>
              )}
            </g>
          ))}
          {ticksY.map((v) => (
            <g key={v}>
              <line x1={options.drawing ? 0 : left - 12} x2={options.drawing ? width : width - right + 12} y1={y(v)} y2={y(v)} />
              {!relative && (
                <text x="4" y={y(v) + 4}>
                  {v} m
                </text>
              )}
            </g>
          ))}
        </g>
      )}
      {frame && screenOutline && (
        <g className="stage-region" pointerEvents="none">
          <polygon aria-label="表演区" points={screenOutline.map(p => p.x + ',' + p.y).join(' ')} />
          {leftEnd && rightEnd && <>
            <line x1={leftEnd.x} y1={leftEnd.y} x2={rightEnd.x} y2={rightEnd.y} />
            <text className="stage-audience" x={x(frame.origin.x) - 12 * frame.forwardX}
              y={y(frame.origin.y) + 12 * frame.forwardY} dominantBaseline="central"
              textAnchor={Math.abs(frame.forwardX) < 0.5 ? 'middle' : frame.forwardX > 0 ? 'end' : 'start'}>
              台口 · 观众侧
            </text>
            {Math.hypot(leftEnd.x - rightEnd.x, leftEnd.y - rightEnd.y) >= 160 &&
              [leftEnd, rightEnd].map((end, i) => (
                <text key={i} x={end.x - 12 * frame.forwardX} y={end.y + 12 * frame.forwardY}
                  dominantBaseline="central" textAnchor="middle">{i === 0 ? '左端' : '右端'}</text>
              ))}
          </>}
          {caption && <text x={caption.x} y={caption.y} textAnchor="middle">表演区</text>}
        </g>
      )}
      {rows.map((r) => {
        const line = r.fixtures.flatMap((f) => {
          const p = plotted.get(f.id);
          return p ? [{ id: f.id, point: x(p.x) + ',' + y(p.y) }] : [];
        });
        const points = line.map(p => p.point).join(' ');
        const rowGrip = r.fixtures.every(f => movable.has(f.id)) && line.length === r.fixtures.length;
        return (
          line.length > 1 && (
            <g key={r.fixtures[0]!.id}>
              <polyline className="stage-rig-line" data-mount={r.mount}
                data-rig-fixtures={line.map((p) => p.id).join(' ')} points={points}>
                <title>{r.name}</title>
              </polyline>
              {rowGrip && <polyline className="stage-rig-grip" data-drag-row={line[0]!.id} points={points}>
                <title>拖动所选灯具 · {r.name}</title>
              </polyline>}
            </g>
          )
        );
      })}
      {oblique &&
        marks
          .filter((m) => m.selected)
          .map((m) => {
            const p = project(m.position),
              base = project({ ...m.position, z: 0 });
            return (
              <line key={m.id} className="stage-height-guide" data-guide-fixture={m.id}
                x1={x(p.x)} y1={y(p.y)} x2={x(base.x)} y2={y(base.y)} />
            );
          })}
    </>
  );
}
function SelectionGrip({ geometry }: { geometry: ReturnType<typeof projection> }) {
  const { projected, x, y, width, height } = geometry;
  const selected = projected.filter(m => m.selected && !m.context);
  if (selected.length < 2) return null;
  const xs = selected.map(m => x(m.position.x)), ys = selected.map(m => y(m.position.y));
  const left = Math.min(...xs) - 10, right = Math.max(...xs) + 10;
  const top = Math.min(...ys) - 20, bottom = Math.max(...ys) + 10;
  if (right < 0 || left > width || bottom < 0 || top > height) return null;
  const gripX = Math.max(14, Math.min(width - 14, (Math.max(0, left) + Math.min(width, right)) / 2));
  const gripY = Math.min(height - 50, Math.max(50, top > 60 ? top - 14 : bottom + 14));
  return (
    <g data-selection-anchor={selected[0]!.id} className="stage-selected-set">
      <g data-drag-row={selected[0]!.id} className="stage-selection-outline">
        <title>{'拖边框移动选中的 ' + selected.length + ' 台灯'}</title>
        <rect className="stage-rig-grip" x={left} y={top} width={right - left} height={bottom - top} />
        <rect pointerEvents="none" x={left} y={top} width={right - left} height={bottom - top} />
      </g>
      <g transform={`translate(${gripX} ${gripY})`} data-drag-row={selected[0]!.id} className="stage-selection-grip">
        <title>{'拖动选中的 ' + selected.length + ' 台灯'}</title>
        <rect x="-14" y="-14" width="28" height="28" rx="4" />
        <Move x="-8" y="-8" width="16" height="16" strokeWidth={1.5} pointerEvents="none" />
      </g>
    </g>
  );
}
function useCanvasSize(enabled: boolean) {
  const svg = useRef<SVGSVGElement>(null);
  const [viewport, resize] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const node = svg.current;
    if (!enabled || !node) return;
    const measure = (width: number, height: number) => {
      if (width >= 130 && height >= 120)
        resize((old) => (old?.width === width && old.height === height ? old : { width, height }));
    };
    // A new projection must be ready to grab on its first painted frame.
    measure(node.clientWidth, node.clientHeight);
    const observer = new ResizeObserver(([entry]) => {
      if (entry) measure(Math.round(entry.contentRect.width), Math.round(entry.contentRect.height));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [enabled]);
  return { svg, viewport };
}
export function Ma2StageMap(props: MapOptions) {
  const { marks, anchors = [], ends, audience, relative, elevation, labels, oblique } = props;
  const { svg, viewport } = useCanvasSize(Boolean(props.drawing || props.handles || props.fit || props.fill));
  const base = useMemo(() => projection(props, viewport), [props, viewport]);
  const { width } = base;
  const rowsByFixture = new Map(props.rows?.flatMap(row => row.fixtures.map(f => [f.id, row] as const)));
  const drawing = useStageDrawing(svg, props.drawing, base, base.projected.filter(m => !m.context));
  const [surveyCamera, pinSurveyCamera] = useState<DrawingCamera | null>(null);
  const camera = props.drawing ? drawing.camera : surveyCamera;
  const geometry = camera ? { ...base, ...cameraProjection(base, camera) } : base;
  const { x, y, height, compact, midX, midY, scale, cx, cy } = geometry;
  const grabbed = drawing.singleDrag === null ? undefined : geometry.ordered.find(m => !m.context && m.id === drawing.singleDrag);
  const ordered = grabbed ? [...geometry.ordered.filter(m => m !== grabbed), grabbed] : geometry.ordered;
  function locate(ex: number, ey: number) {
    const p = svg.current && canvasPoint(svg.current, { clientX: ex, clientY: ey });
    if (!p) return null;
    return {
      x: Math.round(((p.x - midX) / scale + cx) * 1000) / 1000,
      y: Math.round(((midY - p.y) / scale + cy) * 1000) / 1000,
    };
  }
  const survey = useStageSurveyPointer(svg, props, geometry, pinSurveyCamera, locate);
  return (
    <>
      {props.drawing && <StageDrawingTools drawing={drawing} placing={props.drawing.placing} />}
      <svg
        ref={svg}
        {...(props.drawing && drawing.events)}
        data-pan={(props.drawing && (drawing.isPan || drawing.panning)) || undefined}
        data-single-drag={grabbed?.id}
        viewBox={`0 0 ${width} ${height}`}
        className="stage-map"
        data-compact={compact || undefined}
        aria-label={
          oblique ? '米制灯位轴测图' : elevation ? '米制灯位正视图' : relative ? '相对灯位俯视图' : '米制灯位俯视图'
        }
        {...survey.events}
        onContextMenu={props.drawing && props.onSelect ? drawing.openOverlap : undefined}
        onLostPointerCapture={e => {
          drawing.events.onLostPointerCapture(e);
          survey.events.onLostPointerCapture(e);
        }}
      >
        <StageGuides geometry={geometry} options={props} />
        {props.drawing && (
          <text className="stage-drawing-unit" x={width - 6} y={height - 8} textAnchor="end" pointerEvents="none">
            {props.drawing.caption}
          </text>
        )}
        {audience && !geometry.frame && !elevation && !oblique && (
          <text
            className="stage-audience"
            pointerEvents="none"
            x={audience === 'left' ? 20 : audience === 'right' ? width - 20 : midX}
            y={audience === 'top' ? 17 : audience === 'bottom' ? height - 3 : midY}
            textAnchor="middle"
          >
            观众侧
          </text>
        )}
        {props.drawing && !props.drawing.placing && <SelectionGrip geometry={geometry} />}
        {anchors.map((p, i) => (
          <circle key={i} className="stage-anchor" cx={x(p.x)} cy={y(p.y)} r="6" />
        ))}
        {ends.length === 2 && <line x1={x(ends[0]!.x)} y1={y(ends[0]!.y)} x2={x(ends[1]!.x)} y2={y(ends[1]!.y)} />}
        {ordered.map((m) => (
          <g
            key={(m.context ?? 'fixture') + m.id}
            data-fixture-id={m.context ? undefined : m.id}
            data-reference-id={m.context === 'reference' ? m.id : undefined}
            data-preview-id={m.context === 'preview' ? m.id : undefined}
            pointerEvents={m.context ? 'none' : undefined}
            data-active={m.selected}
            data-drag-target={m === grabbed || undefined}
            data-dimmer={m.level}
            data-missing-axis={m.missingAxis}
            className="stage-fixture"
            transform={`translate(${x(m.position.x)} ${y(m.position.y)})`}
            onPointerDown={e => survey.pressFixture(e, m)}
          >
            <title>
              {'灯号 ' +
                m.id +
                ' · ' +
                [m.original.x, m.missingAxis === 'y' ? '待补纵深' : m.original.y,
                  ...(relative ? [] : [m.missingAxis === 'z' ? '待补高度' : m.original.z])].join(', ') +
                (relative ? '' : ' m') +
                (m.level === undefined ? '' : m.level === 'inherited' ? ' · 尚未指定亮度' : ' · 亮度 ' + m.level + '%')}
            </title>
            {(props.drawing || props.onSelect) && !m.context && <rect className="stage-hit-area" x="-9" y="-9" width="18" height="18" />}
            {m.context === 'preview' ? <path className="stage-estimate" d="M0 -5 5 0 0 5 -5 0Z" /> : <circle r={m.selected ? 5 : 4} />}
            {m.representative && <circle className="stage-representative" r="8"><title>抽查代表灯 {m.id}</title></circle>}
            {props.highlightFixture === m.id && !m.context && <circle className="stage-order-anchor" r="9" pointerEvents="none" />}
            {props.drawing && rowsByFixture.get(m.id)?.mount && (
              <path className="stage-mount-mark" d={rowsByFixture.get(m.id)?.mount === 'floor' ? 'M-5 6h10' : 'M-4 -5v3m8-3v3'} />
            )}
            <text
              className={props.highlightFixture !== m.id && !m.representative && (labels === 'representatives' ||
                (!labels && !m.selected && m.context !== 'preview' && marks.length > 24)) ? 'stage-context-label' : undefined}
              textAnchor="middle"
              y={m.representative ? -12 : -9}
            >
              {m.id}{m.selected && props.drawing?.selectedCount === 1 && m.missingAxis &&
                (m.missingAxis === 'z' ? ' · 待补高度' : ' · 待补纵深')}
            </text>
          </g>
        ))}
        {ends.map((p, i) => (
          <circle key={i} cx={x(p.x)} cy={y(p.y)} r="7" className="stage-end" pointerEvents="none" />
        ))}
        {props.handles && <StageAreaHandles handles={props.handles} x={x} y={y} locate={locate} />}
        {props.drawing && <g aria-hidden="true" pointerEvents="none">
          <rect ref={drawing.marquee} className="stage-selection-box" visibility="hidden" />
          <g ref={drawing.boxLabel} className="stage-box-caption" visibility="hidden">
            <rect height="22" rx="4" />
            <text x="6" y="15" className="stage-selection-count" />
          </g>
        </g>}
      </svg>
      {props.drawing && props.onSelect && drawing.overlap && <StageFixtureMenu
        at={drawing.overlap} marks={marks} rows={rowsByFixture} relative={relative} elevation={Boolean(elevation)}
        selectedCount={props.drawing.selectedCount} select={props.drawing.select} close={drawing.closeOverlap}
      />}
    </>
  );
}
