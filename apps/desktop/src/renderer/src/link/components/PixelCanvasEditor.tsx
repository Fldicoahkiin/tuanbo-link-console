import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { pixelCaptionRect } from '@tb/core/link';
import type { PixelCanvasRect, PixelMaterial, PixelPaint, PixelTrack } from '@tb/schema';
import { RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import { Button, IconButton, Select, TextInput } from '../ui';
import type { EditorPlayhead } from './editor-playhead';
import { useFramedDrag } from './useDragSession';
import { canvasRectPatch, centerCanvasSize, dragCanvasRect, fitCanvasObject, objectCaption, pixelCanvasObjects, scaleCanvasObject, type CanvasHandle, type CanvasObjectId } from './pixel-canvas-geometry';
import './pixel-canvas-editor.css';

const handles = { nw: '左上', n: '上边', ne: '右上', e: '右边', se: '右下', s: '下边', sw: '左下', w: '左边' } as const;
type Pointer = { x: number; y: number; shift: boolean };
type Transform = { material: PixelMaterial; objectId: CanvasObjectId; rect: PixelCanvasRect; patch: Partial<PixelMaterial> | null };
type Props = {
  track: PixelTrack; material: PixelMaterial; elapsed: EditorPlayhead; children: ReactNode;
  onPreview: (patch: Partial<PixelMaterial> | null) => void; onCommit: (patch: Partial<PixelMaterial>) => void;
  objectToolsHost?: HTMLElement | null | undefined;
  selected?: CanvasObjectId | null | undefined;
  onSelect?: ((id: CanvasObjectId) => void) | undefined;
};
const pointer = (event: PointerEvent): Pointer => ({ x: event.clientX, y: event.clientY, shift: event.shiftKey });
const rectStyle = (track: PixelTrack, rect: PixelCanvasRect) => ({
  left: 100 * rect.x / track.width + '%', top: 100 * rect.y / track.height + '%',
  width: 100 * rect.width / track.width + '%', height: 100 * rect.height / track.height + '%'
});

export function PixelCanvasEditor({ track, material, elapsed, children, onPreview, onCommit, objectToolsHost, selected, onSelect }: Props): JSX.Element {
  const stage = useRef<HTMLDivElement>(null), outline = useRef<HTMLDivElement>(null);
  const [wanted, selectLocal] = useState<CanvasObjectId | null>(null);
  const select = onSelect ?? selectLocal;
  const [ratio, setRatio] = useState(true);
  const objects = useMemo(() => pixelCanvasObjects(track, material), [track, material]);
  const previous = useRef(objects);
  useLayoutEffect(() => {
    const added = objects.filter(value => !previous.current.some(before => before.id === value.id));
    previous.current = objects;
    if (added.length && !onSelect) selectLocal(added[added.length - 1]!.id);
  }, [objects, onSelect]);
  const object = objects.find(value => value.id === (onSelect ? selected : wanted)) ?? objects[objects.length - 1]!;
  const session = useFramedDrag<Transform, Pointer>();
  const { current: currentDrag, end: endDrag } = session;
  const drag = session.drag?.material === material ? session.drag : null;
  const patch = drag?.patch ?? null;
  useLayoutEffect(() => { onPreview(patch); }, [onPreview, patch]);
  useLayoutEffect(() => () => onPreview(null), [onPreview]);
  useLayoutEffect(() => { if (currentDrag()?.material !== material) endDrag(); }, [material, currentDrag, endDrag]);
  const rect = drag?.rect ?? object.rect;
  // A scrolling title's handles follow the same position sampled by the renderer, without redrawing React each frame.
  useLayoutEffect(() => {
    const caption = objectCaption(patch ? { ...material, ...patch } : material, object.id);
    if (!caption?.speed) return;
    const follow = (ms: number) => {
      if (outline.current) Object.assign(outline.current.style, rectStyle(track, pixelCaptionRect(track, caption, ms)));
    };
    follow(elapsed.read());
    return elapsed.subscribeFrame(follow);
  }, [object.id, track, material, elapsed, patch]);
  function begin(event: PointerEvent<HTMLDivElement>): void {
    const bounds = stage.current?.getBoundingClientRect();
    if (!event.isPrimary || event.button !== 0 || !bounds?.width || !bounds.height) return;
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-pixel-handle]') : null;
    const handle = (target?.dataset.pixelHandle ?? 'move') as CanvasHandle;
    const point = { x: (event.clientX - bounds.left) * track.width / bounds.width, y: (event.clientY - bounds.top) * track.height / bounds.height };
    const hit = target ? object : [...objects].reverse().find(value => {
      if (value.hidden) return false;
      const caption = objectCaption(material, value.id);
      const box = caption ? pixelCaptionRect(track, caption, elapsed.read()) : value.rect;
      return point.x >= box.x && point.x < box.x + box.width && point.y >= box.y && point.y < box.y + box.height;
    });
    if (!hit) return;
    event.preventDefault(); select(hit.id);
    const press = pointer(event);
    session.begin(event, { material, objectId: hit.id, rect: hit.rect, patch: null }, {
      target: (initial, next) => {
        const dx = next.x - press.x, dy = next.y - press.y;
        if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return initial;
        const result = dragCanvasRect(hit.rect, handle, dx * track.width / bounds.width, dy * track.height / bounds.height, ratio !== next.shift);
        return { ...initial, rect: result, patch: canvasRectPatch(material, hit.id, result) };
      },
      drawn: next => [next.rect.x, next.rect.y, next.rect.width, next.rect.height].join('/')
    });
  }
  const canvas = <div className="pixel-canvas-well">
      <div className="pixel-canvas-stage" ref={stage} aria-label="灯箱排版画布" role="group"
        style={{ '--pixel-aspect': track.width / track.height } as CSSProperties} onDragStart={event => event.preventDefault()}
        onPointerDown={begin} onPointerMove={event => session.move(pointer(event))}
        onPointerCancel={session.end} onLostPointerCapture={session.end} onPointerUp={event => {
          const result = session.release(pointer(event));
          if (result?.material === material && result.patch) onCommit(result.patch);
        }}>
        {children}
        <div ref={outline} className="pixel-object-outline" style={rectStyle(track, rect)} aria-hidden="true">
          {Object.entries(handles).map(([key, label]) => <span key={key} data-pixel-handle={key} title={'缩放' + label} />)}
          <span data-pixel-handle="move" title="移动选中对象" />
        </div>
      </div>
    </div>;
  const tools = <div className="pixel-canvas-tools">
      <Select aria-label="画布对象" width="auto" value={String(object.id)} onChange={event => {
        const match = objects.find(value => String(value.id) === event.currentTarget.value);
        if (match) select(match.id);
      }}>{objects.map(value => <option key={value.id} value={value.id}>{value.name}</option>)}</Select>
      <Button size="sm" variant="ghost" aria-pressed={ratio} title="按住 Shift 临时切换" onClick={() => setRatio(!ratio)}>等比缩放</Button>
      <IconButton size="sm" label="缩小所选对象" icon={ZoomOut} onClick={() => onCommit(canvasRectPatch(material, object.id, scaleCanvasObject(rect, 0.8)))} />
      <IconButton size="sm" label="放大所选对象" icon={ZoomIn} onClick={() => onCommit(canvasRectPatch(material, object.id, scaleCanvasObject(rect, 1.25)))} />
      {(['center', 'fit', 'fill'] as const).map(action => <Button size="sm" variant="ghost" key={action}
        onClick={() => onCommit(canvasRectPatch(material, object.id, fitCanvasObject(track, object, action)))}>
        {{ center: '居中', fit: '适合', fill: '铺满' }[action]}</Button>)}
      <CanvasObjectTools material={material} id={object.id} rect={rect} commit={onCommit} />
    </div>;
  return <div className="pixel-canvas-editor">{canvas}{objectToolsHost ? createPortal(tools, objectToolsHost) : tools}</div>;
}

function CanvasObjectTools({ material, id, rect, commit }: {
  material: PixelMaterial; id: CanvasObjectId; rect: PixelCanvasRect; commit: Props['onCommit'];
}): JSX.Element | null {
  const layer = typeof id === 'number' ? material.layers?.[id] : undefined;
  const content = layer?.content;
  const media = content && content.kind !== 'text' ? content : undefined;
  const caption = objectCaption(material, id);
  const updateLayer = (patch: Partial<NonNullable<PixelMaterial['layers']>[number]>): void => {
    commit({ layers: material.layers?.map((value, index) => index === id ? { ...value, ...patch } : value) });
  };
  if (id === 'media' || media) return <IconButton label="顺时针旋转 90°" icon={RotateCw} size="sm" onClick={() => {
    const orientations = [90, 180, 270, 0] as const;
    const mediaRotation = orientations[((media?.mediaRotation ?? material.mediaRotation) ?? 0) / 90]!;
    const resized = centerCanvasSize(rect, rect.height, rect.width);
    if (media) updateLayer({ content: { ...media, mediaRotation }, paintRect: resized });
    else commit({ mediaRotation, mediaRect: resized });
  }} />;
  const paint = id === 'base' ? material : content ? undefined : layer;
  const color = paint?.color ?? caption?.color;
  if (!color) return null;
  const changePaint = (patch: Partial<PixelPaint>): void => {
    if (id === 'base') commit(patch);
    else updateLayer(patch);
  };
  return <><TextInput aria-label="所选对象颜色" title="所选对象颜色" className="pixel-object-color" type="color" value={color}
    onChange={event => {
      const value = event.currentTarget.value;
      if (id === 'caption' && material.caption) commit({ caption: { ...material.caption, color: value } });
      else if (content?.kind === 'text') updateLayer({ content: { ...content, caption: { ...content.caption, color: value } } });
      else changePaint({ color: value });
    }} />
    {paint && ['slideX', 'splitY', 'fillUp'].includes(paint.effect) && <>
      <Select aria-label="动画周期" width="auto" value={paint.periodMs} onChange={event => changePaint({ periodMs: Number(event.currentTarget.value) })}>
        {[...new Set([500, 1000, 2000, 4000, 8000, paint.periodMs])].sort((a, b) => a - b).map(ms => <option key={ms} value={ms}>{ms / 1000} 秒/轮</option>)}
      </Select>
      <Button size="sm" variant="ghost" aria-pressed={paint.reverse ?? false} onClick={() => changePaint({ reverse: !paint.reverse })}>反向</Button>
    </>}
  </>;
}
