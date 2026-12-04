import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowLeftRight, ArrowUp, ChevronsUpDown, Copy, Eye, EyeOff, Square, Trash2 } from 'lucide-react';
import type { PixelLayer, PixelMaterial, PixelPaint, PixelTrack } from '@tb/schema';
import { ownKeys } from '../keys/key-owner';
import { Button, IconButton, Select } from '../ui';
import { pixelEffects } from '../view-models/pixel-materials';
import { PixelCaptionFields } from './PixelCaptionFields';
import { ColorField, NumberField, PixelPaintFields, pixelBlendNames } from './PixelMaterialFields';
import { lampOrderedLayers, orderedLayerIndex, orderedLayersPatch, pixelLayerName } from './pixel-layer-edit';
import type { CanvasObjectId } from './pixel-canvas-geometry';

export function useLampLayers(draft: PixelMaterial, source: string, change: (patch: Partial<PixelMaterial>) => void) {
  const [selection, setSelection] = useState<{ source: string; id: CanvasObjectId } | null>(null);
  const selected = selection?.source === source ? selection.id : 'base';
  function select(id: CanvasObjectId): void { setSelection({ source, id }); }
  function add(layer: PixelLayer): void {
    const layers = lampOrderedLayers(draft);
    change(orderedLayersPatch([...layers, layer]));
    select(layers.length);
  }
  return { selected, select, add };
}

export function PixelLayerEditor({ draft, track, selected, select, change, children }: {
  draft: PixelMaterial; track: PixelTrack; selected: CanvasObjectId; children: ReactNode;
  select: (id: CanvasObjectId) => void; change: (patch: Partial<PixelMaterial>) => void;
}): JSX.Element {
  const layers = lampOrderedLayers(draft);
  const index = selected === 'base' ? -1 : orderedLayerIndex(draft, selected);
  const layer = layers[index];
  const legacyMedia = Number(!!draft.image) + Number(!!draft.video);
  function replace(next: PixelLayer[], at: number): void {
    change(orderedLayersPatch(next));
    select(at < 0 ? 'base' : at);
  }
  const update = (patch: Partial<PixelLayer>): void => replace(layers.map((entry, n) => n === index ? { ...entry, ...patch } : entry), index);
  function move(to: number): void {
    if (!layer || to < 0 || to >= layers.length) return;
    const next = layers.slice();
    next.splice(index, 1);
    next.splice(to, 0, layer);
    replace(next, to);
  }
  return <div className="pixel-layer-editor" role="group" aria-label="素材图层">
    <div className="pixel-layer-workspace">
      <strong>图层</strong>
      <div className="pixel-layer-list">
        <Button size="sm" variant="ghost" aria-pressed={!layer} onClick={() => select('base')}>底层灯效</Button>
        {layers.map((entry, n) => {
          const id = n < legacyMedia ? 'media' : n < legacyMedia + (draft.layers?.length ?? 0) ? n - legacyMedia : 'caption';
          return <Button size="sm" key={n} variant="ghost" aria-pressed={index === n} title={pixelLayerName(entry, n)}
            icon={entry.hidden ? EyeOff : Eye} onClick={() => {
              if (n < legacyMedia && legacyMedia > 1) replace(layers, n);
              else select(id);
            }}>{pixelLayerName(entry, n)}</Button>;
        })}
      </div>
    </div>
    {layer && !layer.content && <label>形状<Select value={layer.shape ?? 'rectangle'} onChange={event => {
      const value = event.currentTarget.value;
      update({ shape: value === 'ellipse' || value === 'triangle' ? value : undefined });
    }}><option value="rectangle">矩形</option><option value="ellipse">椭圆</option><option value="triangle">三角形</option></Select></label>}
    {!layer?.content && <PixelMotionControls paint={layer ?? draft} change={layer ? update : change} />}
    {layer && <>
      <div className="pixel-device-actions">
        <IconButton size="sm" label={layer.hidden ? '显示图层' : '隐藏图层'} icon={layer.hidden ? EyeOff : Eye} onClick={() => update({ hidden: !layer.hidden })} />
        <IconButton size="sm" label="上移图层" icon={ArrowUp} disabled={index === layers.length - 1} onClick={() => move(index + 1)} />
        <IconButton size="sm" label="下移图层" icon={ArrowDown} disabled={index === 0} onClick={() => move(index - 1)} />
        <IconButton size="sm" label="复制图层" icon={Copy} onClick={() => replace([...layers.slice(0, index + 1), layer, ...layers.slice(index + 1)], index + 1)} />
        <IconButton size="sm" label="移除图层" icon={Trash2} onClick={() => replace(layers.filter((_, n) => n !== index), index > 0 ? index - 1 : layers.length > 1 ? 0 : -1)} />
      </div>
      <label>混合方式<Select value={layer.blend} onChange={event => update({ blend: event.currentTarget.value as PixelLayer['blend'] })}>
        {Object.entries(pixelBlendNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </Select></label>
      <LayerOpacity key={index} value={layer.opacity} change={opacity => update({ opacity })} />
    </>}
    {children}
    {layer ? <LayerContent layer={layer} track={track} update={update} /> : <details><summary>底层效果</summary><PixelPaintFields paint={draft} onChange={change} /></details>}
  </div>;
}

const quickMotions = { solid: Square, slideX: ArrowLeftRight, splitY: ChevronsUpDown, fillUp: ArrowUp } as const;

function PixelMotionControls({ paint, change }: { paint: PixelPaint; change: (patch: Partial<PixelPaint>) => void }): JSX.Element {
  return <div className="pixel-motion-controls" role="group" aria-label="常用动效">
    <strong>常用动效</strong>
    <div className="pixel-motion-options">
      {Object.entries(quickMotions).map(([key, icon]) => {
        const effect = key as keyof typeof quickMotions;
        const label = pixelEffects[effect];
        return <Button key={effect} size="sm" variant="secondary" icon={icon} aria-label={'应用' + label} aria-pressed={paint.effect === effect} onClick={() => {
          if (paint.effect === effect) return;
          const color = paint.color === '#000000' && paint.secondColor === '#000000' && effect !== 'solid' ? '#ffffff' : paint.color;
          change({ effect, color });
        }}>{label}</Button>;
      })}
    </div>
  </div>;
}

function LayerOpacity({ value, change }: { value: number; change: (value: number) => void }): JSX.Element {
  const [held, setHeld] = useState<number | null>(null);
  const percent = Math.round((held ?? value) * 100);
  function commit(): void {
    if (held !== null && held !== value) change(held);
    setHeld(null);
  }
  return <label className="pixel-layer-opacity">不透明度<input type="range"
    {...ownKeys('ArrowLeft', 'ArrowRight', 'ArrowDown', 'ArrowUp', 'Home', 'End', 'PageUp', 'PageDown')}
    min={0} max={100} value={percent} onChange={event => setHeld(event.currentTarget.valueAsNumber / 100)}
    onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)} onPointerCancel={() => setHeld(null)}
    onPointerUp={commit} onKeyUp={commit} onBlur={commit} /><output>{percent}%</output></label>;
}

function LayerContent({ layer, track, update }: { layer: PixelLayer; track: PixelTrack; update: (patch: Partial<PixelLayer>) => void }): JSX.Element {
  const { content } = layer;
  if (content?.kind === 'text') {
    return <PixelCaptionFields track={track} caption={{ ...content.caption, rect: layer.paintRect ?? content.caption.rect }}
      change={caption => { if (caption) update({ content: { ...content, caption }, paintRect: caption.rect }); }} showRemove={false} />;
  }
  if (!content) return <details><summary>动效参数</summary>
    <PixelPaintFields paint={layer} onChange={update} />
  </details>;
  return <details><summary>{content.kind === 'video' ? '视频设置' : '图片设置'}</summary>
    <ColorField label="滤色" color={content.mediaTint ?? '#ffffff'} change={mediaTint => update({ content: { ...content, mediaTint } })} />
    <div className="pixel-device-actions">
      <Button size="sm" variant="secondary" aria-pressed={!!content.mediaMirrorX} onClick={() => update({ content: { ...content, mediaMirrorX: !content.mediaMirrorX } })}>水平镜像</Button>
      <Button size="sm" variant="secondary" aria-pressed={!!content.mediaMirrorY} onClick={() => update({ content: { ...content, mediaMirrorY: !content.mediaMirrorY } })}>垂直镜像</Button>
      <Button size="sm" variant="secondary" aria-pressed={!!content.mediaGray} onClick={() => update({ content: { ...content, mediaGray: !content.mediaGray } })}>灰度</Button>
      {content.kind === 'video' && <>
        <Button size="sm" variant="secondary" aria-pressed={!!content.videoReverse} onClick={() => update({ content: { ...content, videoReverse: !content.videoReverse } })}>倒放</Button>
        <Button size="sm" variant="secondary" aria-pressed={content.videoLoop !== false} onClick={() => update({ content: { ...content, videoLoop: content.videoLoop === false } })}>循环</Button>
        <NumberField label="播放速度（%）" min={10} max={400} value={Math.round((content.videoSpeed ?? 1) * 100)}
          change={value => update({ content: { ...content, videoSpeed: value / 100 } })} />
      </>}
    </div>
  </details>;
}
