import { useRef, useState, type PointerEvent } from 'react';
import { vjDeckSchema, type LinkMediaAsset, type VjMeshPoint, type VjMix, type VjRegion } from '@tb/schema';
import { vjLayerLabel, vjLayerOrder } from '@tb/core/link';
import { Button, Disclosure, Field, Select, Switch, TextInput } from '../ui';
import { VjMeshEditor } from './VjMeshEditor';
import { VjSourceLookControls, type VjCanvasPreview } from './VjSourceLook';
import { vjBound, vjPointer } from './vj-canvas-geometry';
import type { VjGeometry, VjSourceLook } from '@tb/schema';
import type { VjGeometryHandlers } from './vj-geometry-drag';

const edges = [['left', '左'], ['top', '上'], ['right', '右'], ['bottom', '下']] as const;
const rotations = [0, 90, 180, 270] as const;
const initialMask = [{ x: 10, y: 10 }, { x: 90, y: 10 }, { x: 90, y: 90 }, { x: 10, y: 90 }];

export function VjRegionControls({ region, update, commit = update, liveDrag, disabled, assets, mix, projectPath, preview }: {
  region: VjRegion; update: (region: VjRegion) => void; disabled: boolean;
  commit?: (region: VjRegion) => void;
  liveDrag?: VjGeometryHandlers;
  assets: readonly LinkMediaAsset[]; mix: VjMix; projectPath: string | null; preview: VjCanvasPreview;
}): JSX.Element {
  const source = region.source;
  const decks = vjLayerOrder(mix);
  const materials = assets.filter(asset => asset.kind !== 'audio');
  const asset = source?.kind === 'asset' ? materials.find(entry => entry.id === source.assetId) : undefined;
  const lookGeometry = ({ x, y, scaleX, scaleY, rotation }: VjSourceLook): VjGeometry => ({
    kind: 'look', value: { x, y, scaleX, scaleY, rotation }
  });
  const sliceValue = (slice: VjRegion['destination']): VjRegion['slice'] => ({ ...slice, rotation: region.slice.rotation });
  const cropGeometry = ({ left, top, right, bottom }: VjRegion['destination']): VjGeometry => ({ kind: 'slice', value: { left, top, right, bottom } });
  return <>
    <Field stacked label="区域画面来源">{field => <Select {...field} disabled={disabled} value={source?.kind ?? 'mix'}
      onChange={event => {
        const kind = event.currentTarget.value;
        if (kind === 'layer') update({ ...region, source: { kind, deck: decks[0] ?? 'A' } });
        else if (kind === 'asset' && materials[0]) update({ ...region, source: { kind, assetId: materials[0].id, loop: true } });
        else if (kind === 'mix') update({ ...region, source: undefined });
      }}>
      <option value="mix">完整混合画面</option><option value="layer">单独图层</option>
      <option value="asset" disabled={!materials.length}>单独素材</option>
    </Select>}</Field>
    {source?.kind === 'layer' && <Field stacked label="区域图层">{field => <Select {...field} disabled={disabled} value={source.deck}
      onChange={event => update({ ...region, source: { kind: 'layer', deck: vjDeckSchema.parse(event.currentTarget.value) } })}>
      {decks.map(deck => <option key={deck} value={deck}>{vjLayerLabel(mix, deck)}</option>)}
    </Select>}</Field>}
    {source?.kind === 'asset' && <>
      <Field stacked label="区域素材">{field => <Select {...field} disabled={disabled} value={source.assetId}
        onChange={event => update({ ...region, source: { ...source, assetId: event.currentTarget.value } })}>
        {materials.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </Select>}</Field>
      {asset?.kind === 'video' && <Switch label="区域素材循环" disabled={disabled} checked={source.loop}
        onChange={event => update({ ...region, source: { ...source, loop: event.currentTarget.checked } })} />}
    </>}
    <strong>素材画布与参数</strong>
    <VjSourceLookControls look={region.look} change={look => update({ ...region, look })} disabled={disabled}
      dragLook={look => { if (!liveDrag?.finish(region.id, lookGeometry(look))) commit({ ...region, look }); }}
      previewLook={look => liveDrag?.preview(region.id, lookGeometry(look))}
      crop={region.slice} dragCrop={next => { if (!liveDrag?.finish(region.id, cropGeometry(next))) commit({ ...region, slice: sliceValue(next) }); }}
      previewCrop={slice => liveDrag?.preview(region.id, cropGeometry(slice))}
      cancelDrag={() => liveDrag?.cancel()}
      asset={asset} projectPath={projectPath} preview={preview} deck={source?.kind === 'layer' ? source.deck : undefined} />
    <Field stacked label="区域名称">{field => <TextInput {...field} disabled={disabled} maxLength={120}
      value={region.name} onChange={event => update({ ...region, name: event.currentTarget.value })} />}</Field>
    <RegionRectangle label="边界" value={region.slice} disabled={disabled} change={slice => update({ ...region, slice: { ...region.slice, ...slice } })} />
    <Field stacked label="输出旋转">{field => <Select {...field} disabled={disabled} value={region.slice.rotation}
      onChange={event => {
        const rotation = rotations.find(value => String(value) === event.currentTarget.value);
        if (rotation !== undefined) update({ ...region, slice: { ...region.slice, rotation } });
      }}>
      {rotations.map(rotation => <option key={rotation} value={rotation}>{rotation}°</option>)}
    </Select>}</Field>
    <Disclosure title="屏上位置">
      <RegionRectangle label="位置" value={region.destination} disabled={disabled} change={destination => update({ ...region, destination })} />
    </Disclosure>
    <VjMeshEditor mesh={region.mesh ?? null} disabled={disabled} onChange={mesh => update({ ...region, mesh: mesh ?? undefined })}
      onCommit={mesh => commit({ ...region, mesh })} />
    <VjMaskControls mask={region.mask} disabled={disabled} change={mask => update({ ...region, mask })}
      commit={mask => commit({ ...region, mask })} />
  </>;
}

function RegionRectangle({ label, value, disabled, change }: {
  label: string; value: VjRegion['destination']; disabled: boolean; change: (value: VjRegion['destination']) => void;
}): JSX.Element {
  return <div className="vj-map-fields">{edges.map(([edge, side]) => <Field key={edge} stacked label={side + label + '（%）'}>
    {field => <TextInput {...field} type="number" min={0} max={100} step="any" disabled={disabled} value={value[edge]}
      onChange={event => { if (Number.isFinite(event.currentTarget.valueAsNumber)) change({ ...value, [edge]: event.currentTarget.valueAsNumber }); }} />}
  </Field>)}</div>;
}

function VjMaskControls({ mask, disabled, change, commit }: {
  mask: VjMeshPoint[] | undefined; disabled: boolean; change: (value: VjMeshPoint[] | undefined) => void;
  commit: (value: VjMeshPoint[]) => void;
}): JSX.Element {
  const [selected, setSelected] = useState(0);
  const [draft, setDraft] = useState<VjMeshPoint[]>();
  const canvas = useRef<SVGSVGElement>(null);
  const drag = useRef<{ index: number; pointer: number; origin: VjMeshPoint } | null>(null);
  const index = Math.min(selected, (mask?.length ?? 1) - 1);
  const point = mask?.[index];
  const move = (event: PointerEvent<SVGSVGElement>): VjMeshPoint[] | undefined => {
    const active = drag.current, cursor = vjPointer(event, canvas.current);
    if (!active || !cursor || active.pointer !== event.pointerId) return undefined;
    const dx = cursor.x - active.origin.x, dy = cursor.y - active.origin.y;
    if (Math.hypot(dx, dy) < 0.4) return undefined;
    return mask?.map((entry, at) => at === active.index ? { x: vjBound(entry.x + dx, 0, 100), y: vjBound(entry.y + dy, 0, 100) } : entry);
  };
  const cancel = (): void => { drag.current = null; setDraft(undefined); };
  const add = (): void => {
    if (!mask || !point || mask.length >= 8) return;
    const following = mask[(index + 1) % mask.length]!;
    const next = [...mask];
    next.splice(index + 1, 0, { x: (point.x + following.x) / 2, y: (point.y + following.y) / 2 });
    change(next);
    setSelected(index + 1);
  };
  return <Disclosure title="多边形遮罩" description={mask ? '已开启' : undefined}>
    <Switch label="启用遮罩" checked={!!mask} disabled={disabled}
      onChange={event => { setSelected(0); change(event.currentTarget.checked ? initialMask : undefined); }} />
    {mask && point && <>
      <svg className="vj-mesh-editor" viewBox="-6 -6 112 112" role="img" aria-label="当前区域遮罩" ref={canvas}
        onPointerMove={event => { if (drag.current) setDraft(move(event)); }}
        onPointerUp={event => { const next = move(event); cancel(); if (next) commit(next); }}
        onLostPointerCapture={cancel}>
        <rect x={0} y={0} width={100} height={100} className="vj-mesh-bounds" />
        <polygon points={(draft ?? mask).map(({ x, y }) => x + ',' + y).join(' ')} />
        {(draft ?? mask).map(({ x, y }, at) => <circle key={at} cx={x} cy={y} r={3} data-selected={at === index}
          onPointerDown={event => {
            const origin = vjPointer(event, canvas.current);
            if (!origin || disabled || event.button !== 0) return;
            setSelected(at);
            drag.current = { pointer: event.pointerId, index: at, origin };
            canvas.current?.setPointerCapture(event.pointerId);
          }} />)}
      </svg>
      <Field stacked label="遮罩顶点">{field => <Select {...field} value={index} disabled={disabled} onChange={event => setSelected(Number(event.currentTarget.value))}>
        {mask.map((_, at) => <option value={at} key={at}>{at + 1}</option>)}
      </Select>}</Field>
      <div className="vj-map-fields">{(['x', 'y'] as const).map(axis => <Field key={axis} stacked label={axis === 'x' ? '遮罩横向（%）' : '遮罩纵向（%）'}>
        {field => <TextInput {...field} type="number" min={0} max={100} step="any" disabled={disabled} value={point[axis]}
          onChange={event => {
            const value = event.currentTarget.valueAsNumber;
            if (Number.isFinite(value)) change(mask.map((entry, at) => at === index ? { ...point, [axis]: value } : entry));
          }} />}
      </Field>)}</div>
      <div className="vj-map-fields">
        <Button size="sm" variant="secondary" disabled={disabled || mask.length >= 8} onClick={add}>添加顶点</Button>
        <Button size="sm" variant="secondary" disabled={disabled || mask.length <= 3} onClick={() => change(mask.filter((_, at) => at !== index))}>移除顶点</Button>
      </div>
    </>}
  </Disclosure>;
}
