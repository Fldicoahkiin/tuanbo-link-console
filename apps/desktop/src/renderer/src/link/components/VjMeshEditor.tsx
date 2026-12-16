import { useRef, useState, type PointerEvent } from 'react';
import { FULL_VJ_MESH, VJ_MESH_TRIANGLES, vjMeshSchema, type VjMesh, type VjMeshPoint } from '@tb/schema';
import { Button, Field, Select, Switch, TextInput } from '../ui';
import { vjBound, vjPointer } from './vj-canvas-geometry';

export function VjMeshEditor({ mesh, disabled, onChange, onCommit = onChange }: {
  mesh: VjMesh | null; disabled: boolean; onChange: (mesh: VjMesh | null) => void; onCommit?: (mesh: VjMesh) => void;
}): JSX.Element {
  const [selected, setSelected] = useState(4);
  const [draft, setDraft] = useState<VjMesh>();
  const drag = useRef<{ index: number; pointer: number; origin: VjMeshPoint } | null>(null);
  const outline = useRef<SVGSVGElement>(null);
  const setPoint = (index: number, point: VjMeshPoint): void => {
    if (mesh) onChange(mesh.map((before, at) => at === index ? point : before));
  };
  const move = (event: PointerEvent<SVGSVGElement>): VjMesh | undefined => {
    const active = drag.current, cursor = vjPointer(event, outline.current);
    if (!active || active.pointer !== event.pointerId || !cursor || !mesh || disabled) return undefined;
    const dx = cursor.x - active.origin.x, dy = cursor.y - active.origin.y;
    if (Math.hypot(dx, dy) < 0.4) return undefined;
    return mesh.map((entry, at) => at === active.index ? { x: vjBound(entry.x + dx, 0, 100), y: vjBound(entry.y + dy, 0, 100) } : entry);
  };
  const cancel = (): void => { drag.current = null; setDraft(undefined); };
  const displayed = draft ?? mesh;
  const point = mesh?.[selected];
  const valid = !displayed || vjMeshSchema.safeParse(displayed).success;
  return <div className="vj-live-input">
    <Switch label="网格校正" checked={mesh !== null} disabled={disabled}
      onChange={event => onChange(event.currentTarget.checked ? FULL_VJ_MESH : null)} />
    {mesh && displayed && point && <>
      <svg className="vj-mesh-editor" data-invalid={!valid} ref={outline} viewBox="-6 -6 112 112"
        role="img" aria-label="大屏校正网格，可拖动九个控制点"
        onPointerMove={event => { if (drag.current) setDraft(move(event)); }}
        onPointerUp={event => { const next = move(event); cancel(); if (next && vjMeshSchema.safeParse(next).success) onCommit(next); }}
        onLostPointerCapture={cancel}>
        <rect x={0} y={0} width={100} height={100} className="vj-mesh-bounds" />
        {VJ_MESH_TRIANGLES.map(triangle => <polygon key={triangle.join('-')}
          points={triangle.map(index => `${displayed[index]!.x},${displayed[index]!.y}`).join(' ')} />)}
        {displayed.map(({ x, y }, index) => <circle key={index} cx={x} cy={y} r={3} data-selected={index === selected}
          onPointerDown={event => {
            const origin = vjPointer(event, outline.current);
            if (!origin || disabled || event.button !== 0 || !outline.current) return;
            setSelected(index);
            drag.current = { index, pointer: event.pointerId, origin };
            outline.current.setPointerCapture(event.pointerId);
          }} />)}
      </svg>
      <Field stacked label="校正点">{field => <Select {...field} disabled={disabled} value={selected}
        onChange={event => setSelected(Number(event.currentTarget.value))}>
        {mesh.map((_entry, index) => <option key={index} value={index}>{pointLabels[index]}</option>)}
      </Select>}</Field>
      <div className="vj-map-fields">{(['x', 'y'] as const).map(axis => <Field key={axis} stacked label={axis === 'x' ? '横向（%）' : '纵向（%）'}>
        {field => <TextInput {...field} type="number" min={0} max={100} step={0.1} disabled={disabled}
          value={point[axis]} onChange={event => {
            const value = event.currentTarget.valueAsNumber;
            if (Number.isFinite(value)) setPoint(selected, { ...point, [axis]: Math.min(100, Math.max(0, value)) });
          }} />}
      </Field>)}</div>
      <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onChange(FULL_VJ_MESH)}>重置网格</Button>
      {!valid && <p className="device-error" role="alert">网格发生交叉或折叠，请拉开控制点。</p>}
    </>}
  </div>;
}

const pointLabels = ['左上', '上中', '右上', '左中', '中心', '右中', '左下', '下中', '右下'];
