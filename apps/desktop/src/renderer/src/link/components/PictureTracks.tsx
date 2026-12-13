import { useState, type DragEvent, type PointerEvent } from 'react';
import { dragLibraryEffect } from './PictureLibrary';
import { ArrowLeftToLine, ArrowRightToLine, CopyPlus, Eye, EyeOff, MousePointer2, ScissorsLineDashed, Scissors, Trash2 } from 'lucide-react';
import { commandKeyLabel } from '../stores/shortcut-store';
import type { useBladeTool } from './useBladeTool';
import { type MtcFrameRate } from '@tb/schema';
import { type KeyHandlers } from '../keys/key-router';
import { Button, IconButton, WithUnit } from '../ui';
import { PropertyNumberInput } from './PropertyNumberInput';
import { useFrameValue } from './useFrameValue';
import { useDragSession } from './useDragSession';
import { blockTitle, draggedSpan, type Block, type Edge, type PictureRows, type Span } from './picture-tracks';
import './picture-tracks.css';

export function PictureInspector({ panel, block }: { panel: PictureRows; block: Block }) {
  const effect = block.kind === 'effect';
  const update = (span: Span) => panel.change(block, span);
  return <section className="picture-attributes" aria-label="片段属性">
    <strong>{blockTitle(block)}</strong><small>{block.parentName}</small>
    <label>开始位置<WithUnit unit="秒"><PropertyNumberInput className="ui-input" label="开始位置" step={0.001} precision={3}
      value={block.start / 1000} disabled={!effect || block.locked} min={0}
      onCommit={value => update({ start: Math.round(value * 1000), duration: block.duration })} /></WithUnit></label>
    <label>持续时间<WithUnit unit="秒"><PropertyNumberInput className="ui-input" label="持续时间" step={0.001} precision={3}
      value={block.duration / 1000} disabled={block.locked} min={effect ? 0.001 : Math.min(0.05, (block.limit - block.start) / 1000)} max={(block.limit - block.start) / 1000}
      onCommit={value => update({ start: block.start, duration: Math.round(value * 1000) })} /></WithUnit></label>
    {block.locked ? <small>请先解锁所属轨道。</small> : effect ?
      <Button size="sm" disabled={block.locked} icon={block.disabled ? Eye : EyeOff} onClick={() => panel.change(block, 'toggle')}>{block.disabled ? '启用特效' : '停用特效'}</Button>
      : <small>{'scene' in block ? '转场从切入机位时开始。固定时长由 OBS 决定。' :
        block.before ? '拖动转场可移到其他切点。' : '两段素材未相接，转场已暂停。'}</small>}
    <Button variant="secondary" size="sm" icon={Trash2} disabled={block.locked} onClick={() => panel.change(block, 'remove')}>{effect ? '删除特效' : '移除转场'}</Button>
  </section>;
}

type TimelineProps = {
  panel: PictureRows; positions?: ReadonlyMap<string, number>; rate: MtcFrameRate; scale: number; view: { left: number; width: number };
  focus: () => void; seek: (ms: number) => void; snapAt: (ms: number) => number;
};

export function PictureLanes(props: TimelineProps) {
  const { panel, view, scale } = props;
  const drop = (locked: boolean) => (event: DragEvent<HTMLElement>) => {
    dragLibraryEffect(event, panel, scale, locked, props.focus);
  };
  return <>{panel.rows.map((row, index) =>
    <div key={row.id} className="timeline-lane picture-lane" data-locked={row.locked} style={{ order: props.positions?.get(row.id) ?? 900000 + index }} data-kind={row.kind}
      onDragOver={row.kind === 'effect' ? drop(row.locked) : undefined} onDrop={row.kind === 'effect' ? drop(row.locked) : undefined}
      onDragLeave={event => event.currentTarget.style.removeProperty('--effect-x')}
      onContextMenu={event => event.preventDefault()} onPointerDown={event => {
        if (event.button !== 0 || event.target !== event.currentTarget) return;
        props.focus();
        props.seek((event.clientX - event.currentTarget.getBoundingClientRect().left) * 1000 / scale);
      }}>
      {row.kind === 'effect' && <span className="clip-effect-preview" aria-hidden="true" />}
      {row.blocks.map(block => (panel.selected?.key === block.key || (block.start * scale / 1000 <= view.left + view.width + 100 &&
        (block.start + block.duration) * scale / 1000 >= view.left - 100)) ? <PictureBlock key={block.key} {...props} block={block} /> : null)}
    </div>)}</>;
}

function PictureBlock({ panel, block, rate, scale, focus, seek, snapAt }: TimelineProps & { block: Block }) {
  const [draft, draw] = useState<Span | null>(null);
  const frame = useFrameValue(draw);
  const session = useDragSession<{ edge: Edge; x: number; pointer: number; start: number; duration: number }>(value => {
    if (!value) { frame.cancel(); draw(null); }
  });
  const title = blockTitle(block), span = draft ?? block;
  const move = (event: PointerEvent, commit: boolean) => {
    const hold = session.current();
    if (!hold || hold.pointer !== event.pointerId) return;
    if (hold.start !== block.start || hold.duration !== block.duration || block.locked) { session.end(); return; }
    const distance = event.clientX - hold.x;
    if (Math.abs(distance) < 3) {
      if (commit) { session.end(); seek(block.start); }
      else frame.push(null);
      return;
    }
    const anchor = block.start + (hold.edge === 'right' ? block.duration : 0);
    const delta = snapAt(anchor + distance * 1000 / scale) - anchor;
    const next = draggedSpan(block, hold.edge, delta, rate);
    if (!commit) {
      if (hold.edge === 'move' && block.kind === 'effect') {
        const target = panel.landing(next.start, block);
        frame.push(target && !target.locked ? target : null);
      } else frame.push(next);
      return;
    }
    session.end();
    if (next.duration !== block.duration || next.start !== block.start) panel.change(block, next);
  };
  return <button type="button" className="picture-block" title={title + ' · ' + (span.duration / 1000).toFixed(2) + ' 秒'}
    aria-label={title} aria-pressed={panel.selected?.key === block.key} data-muted={block.disabled || block.trackHidden} data-held={!!draft}
    style={{ left: span.start * scale / 1000, width: span.duration * scale / 1000 }}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault(); focus(); panel.select(block);
      const edge = event.target instanceof HTMLElement ? event.target.dataset.edge : undefined;
      if (block.locked || (block.kind === 'transition' && !edge)) { seek(block.start); return; }
      session.begin(event, { edge: edge === 'left' || edge === 'right' ? edge : 'move', x: event.clientX,
        pointer: event.pointerId, start: block.start, duration: block.duration });
    }}
    onPointerMove={event => move(event, false)} onPointerUp={event => move(event, true)}
    onPointerCancel={session.end} onLostPointerCapture={session.lostCapture}
    onClick={event => { if (event.detail === 0) { panel.select(block); seek(block.start); } }}>
    {!block.locked && block.kind === 'effect' && <i data-edge="left" />}
    <span>{title}</span>
    {!block.locked && <i data-edge="right" />}
    {draft && <output>{(draft.start / 1000).toFixed(2)} 秒 · {(draft.duration / 1000).toFixed(2)} 秒</output>}
  </button>;
}

export function EditButtons({ keys, active, tool }: { keys: KeyHandlers; active: boolean; tool: ReturnType<typeof useBladeTool> }) {
  return <div className="picture-edit-buttons">
    <IconButton size="sm" icon={MousePointer2} label="选择工具" title={'选择工具 ' + commandKeyLabel('edit.pointer', 'editor')}
      aria-pressed={!tool.blade} onClick={tool.pointer} />
    <IconButton size="sm" icon={ScissorsLineDashed} label="分割工具" title={'分割工具 ' + commandKeyLabel('edit.blade', 'editor') + '，点击素材分割'}
      aria-pressed={tool.blade} onClick={tool.cut} />
    {([
      ['edit.split', '分割', Scissors], ['edit.trimLeft', '向左修剪至播放头', ArrowLeftToLine],
      ['edit.trimRight', '向右修剪至播放头', ArrowRightToLine], ['edit.duplicate', '创建副本', CopyPlus],
      ['edit.delete', '删除所选片段', Trash2]
    ] as const).map(([id, label, icon]) => <IconButton key={id} label={label} title={id === 'edit.split' ? '在播放头分割 ' + commandKeyLabel(id, 'timeline') : label} size="sm" icon={icon} disabled={!active || !keys[id]}
      onClick={() => keys[id]?.({ target: null, global: () => undefined })} />)}
  </div>;
}
