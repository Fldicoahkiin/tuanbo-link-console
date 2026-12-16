import { useEffect, useId, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { DEFAULT_VJ_SOURCE_LOOK, type LinkMediaAsset, type VjDeck, type VjSourceLook } from '@tb/schema';
import { vjSourceTransform } from '@tb/core/link';
import { Button, Field, Switch } from '../ui';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { PropertyNumberInput } from './PropertyNumberInput';
import { useVjRectangleDrag, VjRectangleShape } from './VjRegionCanvas';
import { VJ_BOX_HANDLES, vjAxisDrag, vjBound, vjCanvasSize, vjPointer, type VjHandle, type VjPoint, type VjRectangle } from './vj-canvas-geometry';

const values = [
  { key: 'x', label: '横向位置（%）', min: -100, max: 100 },
  { key: 'y', label: '纵向位置（%）', min: -100, max: 100 },
  { key: 'scaleX', label: '横向缩放（%）', min: 5, max: 400 },
  { key: 'scaleY', label: '纵向缩放（%）', min: 5, max: 400 },
  { key: 'rotation', label: '旋转（°）', min: -180, max: 180 }
] as const;
export type VjCanvasPreview = { width: number; height: number; live: boolean; host?: HTMLDivElement | null; outputHost?: HTMLDivElement | null };

export function VjSourceLookControls({ look, change, dragLook, crop, dragCrop, previewLook, previewCrop, cancelDrag, disabled, asset, projectPath, preview, deck }: {
  look: VjSourceLook | undefined; change: (look: VjSourceLook | undefined) => void; disabled: boolean;
  asset: LinkMediaAsset | undefined; projectPath: string | null; preview: VjCanvasPreview; deck: VjDeck | undefined;
  dragLook: (look: VjSourceLook) => void; crop: VjRectangle; dragCrop: (crop: VjRectangle) => void;
  previewLook: (look: VjSourceLook) => void; previewCrop: (crop: VjRectangle) => void; cancelDrag: () => void;
}): JSX.Element {
  const value = look ?? DEFAULT_VJ_SOURCE_LOOK;
  const [mode, setMode] = useState<'transform' | 'crop'>('transform');
  const [image, setImage] = useState<{ key: string; url?: string; error?: string } | null>(null);
  const lowPower = useDisplayPreferences(state => state.lowPower);
  const { relativePath, sha256, kind } = asset ?? {};
  const live = preview.live && !lowPower && !asset;
  const key = asset && projectPath ? `${projectPath}:${relativePath}:${sha256}` : live ? deck ?? 'mix' : '';
  useEffect(() => {
    let mounted = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fail = (error: unknown): void => { if (mounted) setImage({ key, error: error instanceof Error ? error.message : String(error) }); };
    const readLive = async (): Promise<void> => {
      try {
        const url = await desktop.readVjFrame(deck ? { deck } : null);
        if (!mounted) return;
        setImage({ key, ...(url ? { url } : {}) });
        timer = setTimeout(() => void readLive(), 700);
      } catch (error) { fail(error); }
    };
    if (projectPath && relativePath && sha256 && kind && kind !== 'audio') {
      const request = kind === 'image' ? desktop.resolveMediaAssetUrl({ projectPath, relativePath })
        : desktop.ensureMediaThumbnailUrl({ projectPath, relativePath, sha256, kind });
      void request.then(url => { if (mounted && url) setImage({ key, url }); }).catch(fail);
    } else if (live) void readLive();
    return () => { mounted = false; clearTimeout(timer); };
  }, [projectPath, relativePath, sha256, kind, live, deck, key]);
  const picture = image?.key === key ? image : null;
  const size = vjCanvasSize(preview.width, preview.height);
  const fit = asset?.width && asset.height ? Math.min(size.x / asset.width, size.y / asset.height) : 0;
  const content = fit && asset?.width && asset.height ? { x: asset.width * fit, y: asset.height * fit } : size;
  const canvas = <SourceCanvas look={value} change={dragLook} crop={crop} cropMode={mode === 'crop'} changeCrop={dragCrop}
    previewLook={previewLook} previewCrop={previewCrop} cancelDrag={cancelDrag}
    disabled={disabled} image={picture?.url} size={size} content={content} />;
  const tools = <div className="vj-canvas-tools" role="group" aria-label="素材画布工具">
    <Button size="sm" variant="ghost" aria-pressed={mode === 'transform'} onClick={() => setMode('transform')}>移动与缩放</Button>
    <Button size="sm" variant="ghost" aria-pressed={mode === 'crop'} onClick={() => setMode('crop')}>取景框</Button>
  </div>;
  const error = picture?.error && <p role="alert" className="device-error">{picture.error}</p>;
  return <div className="vj-live-input">
    {preview.host ? createPortal(<><header><span>素材画布</span><small title={asset?.name}>{asset?.name}</small></header>
      {tools}<div className="vj-look-stage">{canvas}</div>{error}</>, preview.host) : <>{tools}{canvas}{error}</>}
    <div className="vj-map-fields">{values.map(({ key: name, label, min, max }) => <Field key={name} stacked label={label}>
      {field => <PropertyNumberInput {...field} className="ui-input" min={min} max={max} step={0.1} precision={1} disabled={disabled}
        value={value[name]} onCommit={next => change({ ...value, [name]: next })} />}
    </Field>)}</div>
    <div className="vj-matrix-options">
      <Switch label="水平镜像" checked={value.flipX} disabled={disabled} onChange={event => change({ ...value, flipX: event.currentTarget.checked })} />
      <Switch label="垂直镜像" checked={value.flipY} disabled={disabled} onChange={event => change({ ...value, flipY: event.currentTarget.checked })} />
    </div>
    <Field stacked label="素材不透明度">{field => <input {...field} type="range" min={0} max={100} value={Math.round(value.opacity * 100)}
      disabled={disabled} onChange={event => change({ ...value, opacity: event.currentTarget.valueAsNumber / 100 })} />}</Field>
    <Button size="sm" variant="secondary" disabled={disabled} onClick={() => change(undefined)}>重置画布</Button>
  </div>;
}

type LookDrag = { pointer: number; origin: VjPoint; look: VjSourceLook; handle: VjHandle | 'rotate' | null };

function SourceCanvas({ look, change, crop, cropMode, changeCrop, previewLook, previewCrop, cancelDrag, disabled, image, size, content }: {
  look: VjSourceLook; change: (next: VjSourceLook) => void; disabled: boolean; image: string | undefined;
  size: VjPoint; content: VjPoint; crop: VjRectangle; cropMode: boolean; changeCrop: (crop: VjRectangle) => void;
  previewLook: (look: VjSourceLook) => void; previewCrop: (crop: VjRectangle) => void; cancelDrag: () => void;
}): JSX.Element {
  const cropDrag = useVjRectangleDrag(size, (_id, next) => changeCrop(next), (_id, next) => previewCrop(next), cancelDrag);
  const element = cropDrag.canvas;
  const drag = useRef<LookDrag | null>(null);
  const [draft, setDraft] = useState<VjSourceLook | null>(null);
  const clip = useId();
  const start = (event: PointerEvent<SVGElement>, handle: LookDrag['handle']): void => {
    const point = vjPointer(event, element.current);
    if (!point || disabled || event.button !== 0 || drag.current) return;
    drag.current = { pointer: event.pointerId, origin: point, look, handle };
    element.current?.setPointerCapture(event.pointerId);
  };
  const calculate = (event: PointerEvent<SVGSVGElement>): VjSourceLook | null => {
    const state = drag.current, point = vjPointer(event, element.current);
    if (!state || !point || event.pointerId !== state.pointer || Math.hypot(point.x - state.origin.x, point.y - state.origin.y) < 0.3) return null;
    return transformByPointer(state, point, size, content, event);
  };
  const cancel = (): void => { drag.current = null; setDraft(null); };
  const value = draft ?? look;
  const { x: width, y: height } = size;
  const { positionX, positionY, rotation, scaleX, scaleY } = vjSourceTransform(value, width, height);
  const transform = `translate(${positionX},${positionY}) rotate(${rotation}) scale(${scaleX},${scaleY})`;
  const radians = rotation * Math.PI / 180;
  const pointAt = (x: number, y: number): VjPoint => ({
    x: positionX + x * Math.cos(radians) - y * Math.sin(radians), y: positionY + x * Math.sin(radians) + y * Math.cos(radians)
  });
  const top = -content.y * Math.abs(scaleY) / 2, topCenter = pointAt(0, top), rotationHandle = pointAt(0, top - 10);
  return <svg className="vj-look-canvas" viewBox={sourceViewBox(cropMode ? DEFAULT_VJ_SOURCE_LOOK : look, size, cropMode ? size : content)} role="img"
    aria-label={cropMode ? '拖动取景框' : '拖动画布调整素材位置与缩放'} ref={element}
    onPointerMove={cropMode ? cropDrag.move : event => {
      if (drag.current?.pointer !== event.pointerId) return;
      const next = calculate(event);
      setDraft(next);
      if (next || draft) previewLook(next ?? drag.current.look);
    }}
    onPointerUp={cropMode ? cropDrag.finish : event => {
      if (drag.current?.pointer !== event.pointerId) return;
      const next = calculate(event);
      cancel();
      if (next && JSON.stringify(next) !== JSON.stringify(look)) change(next);
      else cancelDrag();
    }}
    onLostPointerCapture={cropMode ? cropDrag.cancel : event => {
      if (drag.current?.pointer !== event.pointerId) return;
      cancel();
      cancelDrag();
    }}>
    <defs><clipPath id={clip}><rect width={width} height={height} /></clipPath></defs>
    <rect width={width} height={height} className="vj-look-boundary" />
    {image && <g clipPath={`url(#${clip})`}><image x={-width / 2} y={-height / 2} width={width} height={height}
      href={image} opacity={value.opacity} transform={transform} /></g>}
    {cropMode ? <VjRectangleShape size={size} rect={cropDrag.draft?.rect ?? crop} selected
      start={(event, handle) => { if (!disabled) cropDrag.start(event, { id: 'crop', rect: crop }, handle, []); }} />
      : <>
        <rect x={-content.x / 2} y={-content.y / 2} width={content.x} height={content.y} transform={transform} className="vj-look-bounds"
          onPointerDown={event => start(event, null)} />
        <line className="vj-rotation-stem" x1={topCenter.x} y1={topCenter.y} x2={rotationHandle.x} y2={rotationHandle.y} />
        {VJ_BOX_HANDLES.map(handle => {
          const point = pointAt(handle.x * content.x * Math.abs(scaleX) / 2, handle.y * content.y * Math.abs(scaleY) / 2);
          return <circle key={`${handle.x},${handle.y}`} data-x={handle.x} data-y={handle.y} cx={point.x} cy={point.y} r={2} className="vj-look-handle"
            onPointerDown={event => start(event, handle)} />;
        })}
        <circle cx={rotationHandle.x} cy={rotationHandle.y} r={2.5} className="vj-rotation-handle" onPointerDown={event => start(event, 'rotate')} />
      </>}
  </svg>;
}

function sourceViewBox(look: VjSourceLook, size: VjPoint, content: VjPoint): string {
  const { positionX, positionY, rotation, scaleX, scaleY } = vjSourceTransform(look, size.x, size.y);
  const radians = rotation * Math.PI / 180;
  const x = content.x * Math.abs(scaleX) / 2, y = content.y * Math.abs(scaleY) / 2;
  const extentX = x * Math.abs(Math.cos(radians)) + y * Math.abs(Math.sin(radians));
  const extentY = x * Math.abs(Math.sin(radians)) + y * Math.abs(Math.cos(radians));
  const left = Math.min(0, positionX - extentX) - 14, top = Math.min(0, positionY - extentY) - 14;
  const right = Math.max(size.x, positionX + extentX) + 14, bottom = Math.max(size.y, positionY + extentY) + 14;
  return `${left} ${top} ${right - left} ${bottom - top}`;
}

function transformByPointer(state: LookDrag, point: VjPoint, size: VjPoint, content: VjPoint, keys: { shiftKey: boolean; ctrlKey: boolean }): VjSourceLook {
  const { look, handle, origin } = state;
  const dx = point.x - origin.x, dy = point.y - origin.y;
  if (!handle) {
    const delta = vjAxisDrag(dx, dy, keys.shiftKey);
    const center = (next: number): number => !keys.ctrlKey && Math.abs(next) < 1.5 ? 0 : vjBound(next, -100, 100);
    return { ...look, x: delta.x === 0 ? look.x : center(look.x + delta.x * 100 / size.x),
      y: delta.y === 0 ? look.y : center(look.y + delta.y * 100 / size.y) };
  }
  if (handle === 'rotate') {
    const center = vjSourceTransform(look, size.x, size.y);
    const angle = (at: VjPoint): number => Math.atan2(at.y - center.positionY, at.x - center.positionX);
    const next = look.rotation + (angle(point) - angle(origin)) * 180 / Math.PI;
    const snapped = keys.shiftKey ? Math.round(next / 15) * 15 : next;
    return { ...look, rotation: vjBound(((snapped + 540) % 360) - 180, -180, 180) };
  }
  const radians = look.rotation * Math.PI / 180;
  const x = handle.x * (dx * Math.cos(radians) + dy * Math.sin(radians)) * 200 / content.x;
  const y = handle.y * (-dx * Math.sin(radians) + dy * Math.cos(radians)) * 200 / content.y;
  const fx = x / look.scaleX, fy = y / look.scaleY;
  const factor = Math.abs(fx) > Math.abs(fy) ? fx : fy;
  return { ...look, scaleX: vjBound(look.scaleX + (keys.shiftKey ? look.scaleX * factor : x), 5, 400),
    scaleY: vjBound(look.scaleY + (keys.shiftKey ? look.scaleY * factor : y), 5, 400) };
}
