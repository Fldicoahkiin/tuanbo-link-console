import { useRef, useState } from 'react';
import { PropertyNumberInput } from './PropertyNumberInput';
import { Button, IconButton, WithUnit, Notice, Switch } from '../ui';
import { LayoutNumber } from './LayoutNumber';
import { clipLookOnlyInPreview, lookPartsOf, quarterTurn, withLookParts } from '@tb/core/link';
import type { LinkMediaAsset, ReferenceCanvasCrop, ReferenceCanvasTransform, ReferenceMediaClip } from '@tb/schema';
import type { ClipGroup } from './clip-selection';
import type { EditorPlayhead } from './editor-playhead';
import { Scissors, Paintbrush, ChevronsLeft, ChevronsRight, Crosshair, FlipHorizontal2, FlipVertical2, Maximize, MonitorUp, RotateCcw, RotateCcwSquare, RotateCwSquare, Trash2, Undo2 } from 'lucide-react';
import { formatBytes, formatMilliseconds, formatTimecode } from './media-utils';
import { VideoAudioSource } from './VideoAudioSource';
import { useDocumentStore } from '../stores/document-store';
import { centerMediaCanvasTransform, fitMediaCanvasTransform, originalMediaCanvasTransform, REFERENCE_CANVAS_HEIGHT, REFERENCE_CANVAS_WIDTH } from './media-canvas-transform';

export function ClipGroupInspector({ group, anchor, playhead }: { group: ClipGroup; anchor: ReferenceMediaClip; playhead: EditorPlayhead }): JSX.Element {
  return <div className="inspector-body clip-inspector">
    <section className="visual-layout-editor media-layout-editor">
      <h3>批量剪辑</h3>
      <p className="inspector-note">只处理经过播放头的选中片段。不会移动机位、灯光和独立音轨。</p>
      <div className="layout-preset-row">
        <Button variant="secondary" size="sm" icon={Scissors} onClick={() => group.cutAt([...group.selected], playhead.read(), 'split')}>分割</Button>
        <Button variant="secondary" size="sm" icon={ChevronsLeft} onClick={() => group.cutAt([...group.selected], playhead.read(), 'start')}>删左侧</Button>
        <Button variant="secondary" size="sm" icon={ChevronsRight} onClick={() => group.cutAt([...group.selected], playhead.read(), 'end')}>删右侧</Button>
      </div>
      <h3>统一画面</h3>
      <p className="inspector-note">将「{anchor.label}」的位置、大小、旋转、镜像、裁剪和不透明度应用到所有选中片段。</p>
      <div className="layout-preset-row">
        <Button variant="secondary" size="sm" icon={Paintbrush} onClick={() => group.editPicture([...group.selected], { transform: anchor.canvasTransform })}>应用画面属性</Button>
        <Button variant="ghost" size="sm" onClick={() => group.select([])}>取消选择</Button>
      </div>
      <p className="inspector-note">右键选中片段可以整组移动或复制。右键素材库里的图片或视频可以替换选中的画面。</p>
    </section>
  </div>;
}

/** Keep pointer movement local. A drag writes one project revision on release,
 * while keyboard steps on the same focused slider share one undo entry. */
function Adjustment({ label, unit, value, min, max, reset, locked, onCommit }: {
  label: string; unit: string; value: number; min: number; max: number; reset: number; locked: boolean;
  onCommit: (next: number, group?: string) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const pointer = useRef<number | null>(null);
  const gesture = useRef('');
  const commit = (next: number, group?: string) => { if (!locked && value !== next) onCommit(clamp(next, min, max), group); };
  const cancel = () => { pointer.current = null; setDraft(null); };
  return <div className="clip-adjust">
    <span>{label}</span>
    <input type="range" aria-label={label} min={min} max={max} step={1} disabled={locked} value={draft ?? value}
      onPointerDown={event => {
        if (event.button !== 0) return;
        pointer.current = event.pointerId;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={event => {
        if (event.pointerId !== pointer.current) return;
        const next = event.currentTarget.valueAsNumber;
        cancel();
        gesture.current = crypto.randomUUID();
        commit(next);
      }}
      onLostPointerCapture={cancel} onPointerCancel={cancel}
      onFocus={() => { gesture.current = crypto.randomUUID(); }} onBlur={cancel}
      onChange={event => {
        const next = event.currentTarget.valueAsNumber;
        if (pointer.current !== null) setDraft(next);
        else commit(next, gesture.current);
      }} />
    <WithUnit unit={unit}><PropertyNumberInput className="ui-input" label={label + '数值'} value={draft ?? value}
      precision={2} step={0.01} min={min} max={max} disabled={locked} onCommit={next => commit(next)} /></WithUnit>
    <IconButton label={'重置' + label} size="sm" icon={RotateCcw} disabled={locked || value === reset} onClick={() => commit(reset)} />
  </div>;
}

export function ClipInspector(props: {
  itemId: string;
  notify: (message: string, tone?: 'info' | 'error') => void;
  clip: ReferenceMediaClip;
  asset: LinkMediaAsset;
  /** The clip's track is locked: its look is not edited (E17). */
  locked?: boolean;
  /** `group`: one drag of the opacity slider, undone as one step. */
  onTransform: (transform: ReferenceCanvasTransform, group?: string) => void;
  /** Sends the position adjusted before 0.5.9 to OBS from now on (E16). */
  onSendLookToObs: () => void;
  /** Leaves the clip as OBS has it, dropping the editor's own position. */
  onUseObsLook: () => void;
  onEmbeddedAudioEnabled: (enabled: boolean) => void;
  onRemove: () => void;
}): JSX.Element {
  const project = useDocumentStore((state) => state.project);
  const internal = project?.playbackSource === 'internal';
  const master = internal && project?.rundown.find((item) => item.id === props.itemId)?.referenceAudio?.sourceMediaAssetId === props.asset.id;
  const videoSoundAvailable = !master && (!internal || project?.internalVideoAudio === true);
  const transform = props.clip.canvasTransform;
  const isVisual = props.asset.kind === 'video' || props.asset.kind === 'image';
  const sourceWidth = props.asset.width ?? REFERENCE_CANVAS_WIDTH;
  const sourceHeight = props.asset.height ?? REFERENCE_CANVAS_HEIGHT;
  const patch = (values: Partial<ReferenceCanvasTransform>): void => props.onTransform({ ...transform, ...values });
  // A preset only places the picture: its mirror, crop and opacity stay (E17).
  const place = (placed: ReferenceCanvasTransform): void => props.onTransform({ ...placed, ...lookPartsOf(transform) });
  const locked = props.locked === true;
  const crop: ReferenceCanvasCrop = transform.crop ?? { top: 0, right: 0, bottom: 0, left: 0 };
  // Opposite sides leave at least 5% of the picture.
  const cropSide = (side: keyof ReferenceCanvasCrop, opposite: keyof ReferenceCanvasCrop, percent: number): void =>
    props.onTransform(withLookParts(transform, { crop: { ...crop, [side]: clamp(percent / 100, 0, 0.95 - crop[opposite]) } }));
  const [active, setTab] = useState<'basic' | 'crop' | 'sound'>('basic');
  const tab = active === 'sound' && props.asset.kind !== 'video' ? 'basic' : active;
  return <div className="inspector-body clip-inspector">
    {locked && isVisual ? <p className="inspector-note">轨道已锁定，解锁后可调整画面。</p> : null}
    {isVisual ? <section className="visual-layout-editor media-layout-editor">
      {clipLookOnlyInPreview(props.clip) ? <Notice tone="warning" title="这个位置只在编辑器预览里，正式画面用的是 OBS 里的样子"
        actions={<>
          <Button variant="secondary" size="sm" icon={MonitorUp} disabled={locked} onClick={props.onSendLookToObs}>送到 OBS</Button>
          <Button variant="ghost" size="sm" icon={Undo2} disabled={locked} onClick={props.onUseObsLook}>用 OBS 里的样子</Button>
        </>}>
        以前在这里调的位置和大小没有送到 OBS。要让正式画面也这样摆，点「送到 OBS」；想让正式画面照 OBS 里原来的样子摆，点「用 OBS 里的样子」。
      </Notice> : null}
      <div className="clip-tabs" role="group" aria-label="画面属性">
        <Button variant="ghost" size="sm" aria-pressed={tab === 'basic'} onClick={() => setTab('basic')}>基础</Button>
        <Button variant="ghost" size="sm" aria-pressed={tab === 'crop'} onClick={() => setTab('crop')}>裁剪</Button>
        {props.asset.kind === 'video' && <Button variant="ghost" size="sm" aria-pressed={tab === 'sound'} onClick={() => setTab('sound')}>声音</Button>}
      </div>
      {tab === 'basic' && <>
        <div className="layout-preset-row">
          <Button variant="secondary" size="sm" icon={RotateCcw} disabled={locked} onClick={() => place(originalMediaCanvasTransform())}>原始大小</Button>
          <Button variant="secondary" size="sm" icon={Crosshair} disabled={locked} onClick={() => props.onTransform(centerMediaCanvasTransform(transform))}>居中</Button>
          <Button variant="secondary" size="sm" icon={Maximize} disabled={locked} onClick={() => place(fitMediaCanvasTransform(sourceWidth, sourceHeight))}>适应画布</Button>
        </div>
        <Adjustment label="缩放" unit="%" value={transform.scale * 100} min={5} max={800} reset={100} locked={locked}
          onCommit={(value, group) => props.onTransform({ ...transform, scale: value / 100 }, group)} />
        <Adjustment label="旋转" unit="°" value={transform.rotation} min={-180} max={180} reset={0} locked={locked}
          onCommit={(value, group) => props.onTransform({ ...transform, rotation: value }, group)} />
        <Adjustment label="不透明度" unit="%" value={(transform.opacity ?? 1) * 100} min={0} max={100} reset={100} locked={locked}
          onCommit={(value, group) => props.onTransform(withLookParts(transform, { opacity: value / 100 }), group)} />
        <div className="visual-layout-grid">
          <LayoutNumber label="位置 X" unit="px" disabled={locked} value={transform.x * REFERENCE_CANVAS_WIDTH} onCommit={(value) => patch({ x: clamp(value / REFERENCE_CANVAS_WIDTH, -1, 2) })} />
          <LayoutNumber label="位置 Y" unit="px" disabled={locked} value={transform.y * REFERENCE_CANVAS_HEIGHT} onCommit={(value) => patch({ y: clamp(value / REFERENCE_CANVAS_HEIGHT, -1, 2) })} />
          <LayoutNumber label="宽度" unit="%" disabled={locked} value={transform.scale * transform.scaleX * 100} onCommit={(value) => patch({ scaleX: clamp(value / 100 / transform.scale, 0.05, 8) })} />
          <LayoutNumber label="高度" unit="%" disabled={locked} value={transform.scale * transform.scaleY * 100} onCommit={(value) => patch({ scaleY: clamp(value / 100 / transform.scale, 0.05, 8) })} />
        </div>
        <div className="layout-preset-row">
          <Button variant="secondary" size="sm" icon={RotateCcwSquare} disabled={locked} onClick={() => props.onTransform(quarterTurn(transform, -1))}>向左转 90°</Button>
          <Button variant="secondary" size="sm" icon={RotateCwSquare} disabled={locked} onClick={() => props.onTransform(quarterTurn(transform, 1))}>向右转 90°</Button>
        </div>
        {props.clip.obsTransform === 'project' ? <Button variant="ghost" size="sm" icon={Undo2} disabled={locked} onClick={props.onUseObsLook}>用 OBS 里的样子</Button> : null}
      </>}
      {tab === 'crop' && <>
        <div className="layout-preset-row">
          <Button variant="secondary" size="sm" icon={FlipHorizontal2} aria-pressed={transform.flipX === true} disabled={locked} onClick={() => props.onTransform(withLookParts(transform, { flipX: transform.flipX !== true }))}>左右镜像</Button>
          <Button variant="secondary" size="sm" icon={FlipVertical2} aria-pressed={transform.flipY === true} disabled={locked} onClick={() => props.onTransform(withLookParts(transform, { flipY: transform.flipY !== true }))}>上下镜像</Button>
        </div>
        <div className="visual-layout-grid">
          <LayoutNumber label="上裁剪" unit="%" value={crop.top * 100} disabled={locked} onCommit={(value) => cropSide('top', 'bottom', value)} />
          <LayoutNumber label="下裁剪" unit="%" value={crop.bottom * 100} disabled={locked} onCommit={(value) => cropSide('bottom', 'top', value)} />
          <LayoutNumber label="左裁剪" unit="%" value={crop.left * 100} disabled={locked} onCommit={(value) => cropSide('left', 'right', value)} />
          <LayoutNumber label="右裁剪" unit="%" value={crop.right * 100} disabled={locked} onCommit={(value) => cropSide('right', 'left', value)} />
        </div>
        <Button variant="ghost" size="sm" icon={RotateCcw} disabled={locked || !transform.crop} onClick={() => props.onTransform(withLookParts(transform, { crop: { left: 0, top: 0, right: 0, bottom: 0 } }))}>重置裁剪</Button>
      </>}
    </section> : null}
    {props.asset.kind === 'video' && tab === 'sound' ? <section className="inspector-section">
      {internal ? <VideoAudioSource itemId={props.itemId} asset={props.asset} notify={props.notify} /> : null}
      <Switch className="inspector-toggle" label="片段声音"
      help={master ? '这段视频的声音已经作为歌曲音轨播放，这里不再重复混入' : videoSoundAvailable ? '通过 OBS 媒体源混入直播声音' : '要先在「播放习惯」里打开“视频素材原声”'}
      disabled={locked || !videoSoundAvailable} checked={videoSoundAvailable && props.clip.embeddedAudioEnabled !== false} onChange={(event) => props.onEmbeddedAudioEnabled(event.currentTarget.checked)} />
    </section> : null}
    <footer className="inspector-footer"><small className="inspector-file-info">
      <span>{props.clip.label}</span>
      <span>开始 {formatTimecode(props.clip.startTimecode)} · 时长 {formatMilliseconds(props.clip.durationMs)}</span>
      <span>{isVisual && props.asset.width && props.asset.height ? `${props.asset.width} × ${props.asset.height} · ` : ''}{formatBytes(props.asset.byteLength)}</span></small>
      <Button variant="ghost" size="sm" icon={Trash2} disabled={locked} onClick={props.onRemove}>从时间线移除</Button>
    </footer>
  </div>;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
