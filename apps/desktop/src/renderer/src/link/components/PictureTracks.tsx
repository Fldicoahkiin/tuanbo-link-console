import { useState, type PointerEvent } from 'react';
import { ArrowLeftToLine, ArrowRightToLine, CopyPlus, Eye, EyeOff, GalleryHorizontalEnd, Scissors, Sparkles, Trash2 } from 'lucide-react';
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
      value={block.start / 1000} disabled={!effect || block.locked} min={block.origin / 1000} max={(block.limit - block.duration) / 1000}
      onCommit={value => update({ start: Math.round(value * 1000), duration: block.duration })} /></WithUnit></label>
    <label>持续时间<WithUnit unit="秒"><PropertyNumberInput className="ui-input" label="持续时间" step={0.001} precision={3}
      value={block.duration / 1000} disabled={block.locked} min={effect ? 0.001 : 0.05} max={(block.limit - block.start) / 1000}
      onCommit={value => update({ start: block.start, duration: Math.round(value * 1000) })} /></WithUnit></label>
    {block.locked ? <small>请先解锁所属轨道。</small> : effect ?
      <Button size="sm" icon={block.disabled ? Eye : EyeOff} onClick={() => panel.change(block, 'toggle')}>{block.disabled ? '启用特效' : '停用特效'}</Button>
      : <small>转场从切入机位时开始。固定时长由 OBS 决定。</small>}
    <Button variant="secondary" size="sm" icon={Trash2} disabled={block.locked} onClick={() => panel.change(block, 'remove')}>{effect ? '删除特效' : '移除转场'}</Button>
  </section>;
}

type TimelineProps = {
  panel: PictureRows; rate: MtcFrameRate; scale: number; view: { left: number; width: number };
  focus: () => void; seek: (ms: number) => void; snapAt: (ms: number) => number;
};

export function PictureHeadings({ panel }: Pick<TimelineProps, 'panel'>) {
  return <>{panel.rows.map((row, index) => {
    const Icon = row.kind === 'effect' ? Sparkles : GalleryHorizontalEnd;
    return <div key={index} className="track-heading picture-heading" style={{ order: 900000 + index }} data-kind={row.kind}>
      <Icon /><span>{row.kind === 'effect' ? '特效' : '转场'}</span>
    </div>;
  })}</>;
}

export function PictureLanes(props: TimelineProps) {
  const { panel, view, scale } = props;
  return <>{panel.rows.map((row, index) =>
    <div key={index} className="timeline-lane picture-lane" style={{ order: 900000 + index }} data-kind={row.kind}
      onContextMenu={event => event.preventDefault()} onPointerDown={event => {
        if (event.button !== 0 || event.target !== event.currentTarget) return;
        props.focus();
        props.seek((event.clientX - event.currentTarget.getBoundingClientRect().left) * 1000 / scale);
      }}>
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
    if (!commit) { frame.push(next); return; }
    session.end();
    if (next.duration !== block.duration || next.start !== block.start) panel.change(block, next);
  };
  return <button type="button" className="picture-block" title={title + ' · ' + (span.duration / 1000).toFixed(2) + ' 秒'}
    aria-label={title} aria-pressed={panel.selected?.key === block.key} data-muted={block.disabled} data-held={!!draft}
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

export function EditButtons({ keys, active }: { keys: KeyHandlers; active: boolean }) {
  return <div className="picture-edit-buttons">
    {([
      ['edit.split', '分割', Scissors], ['edit.trimLeft', '向左修剪至播放头', ArrowLeftToLine],
      ['edit.trimRight', '向右修剪至播放头', ArrowRightToLine], ['edit.duplicate', '创建副本', CopyPlus],
      ['edit.delete', '删除所选片段', Trash2]
    ] as const).map(([id, label, icon]) => <IconButton key={id} label={label} size="sm" icon={icon} disabled={!active || !keys[id]}
      onClick={() => keys[id]?.({ target: null, global: () => undefined })} />)}
  </div>;
}
