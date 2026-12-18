import { useEffect, useState, type DragEvent, type PointerEvent } from 'react';
import { dragLibraryEffect } from './PictureLibrary';
import { ArrowLeftToLine, ArrowRightToLine, CopyPlus, Eye, EyeOff, MousePointer2, ScissorsLineDashed, Scissors, Trash2 } from 'lucide-react';
import { commandKeyLabel } from '../stores/shortcut-store';
import type { useBladeTool } from './useBladeTool';
import { type MtcFrameRate } from '@tb/schema';
import { type KeyHandlers } from '../keys/key-router';
import { Button, IconButton, WithUnit } from '../ui';
import { TimelineNewLayerDrop, type NewLayerDrop } from './TimelineNewLayerDrop';
import { hitPosition } from '@tb/core/link';
import { DanceControls } from './DanceControls';
import { PictureParameters, PictureType } from './PictureProperties';
import { PropertyNumberInput } from './PropertyNumberInput';
import { useFrameValue } from './useFrameValue';
import { intersects, selectionRectangle, type Point, type Rectangle } from './program-grid-geometry';
import { useDragEdgeScroll } from './useDragEdgeScroll';
import { useDragSession, useFramedDrag } from './useDragSession';
import { blockTitle, draggedSpan, type Block, type Edge, type PictureRows, type Span } from './picture-tracks';
import './picture-tracks.css';

export function PictureInspector({ panel, block, transitions = [] }: { panel: PictureRows; block: Block; transitions?: readonly string[] }) {
  const effect = block.kind === 'effect';
  if (effect && panel.selectedKeys.size > 1) return <section className="picture-attributes" aria-label="片段属性">
    <strong>已选 {panel.selectedKeys.size} 个特效</strong>
    <Button variant="secondary" size="sm" icon={Trash2} onClick={() => panel.change(block, 'remove')}>删除所选特效</Button>
    <small>按 Delete 一次删除，按 Ctrl+Z 一起恢复。</small>
  </section>;
  const update = (span: Span) => panel.change(block, span);
  return <section className="picture-attributes" aria-label="片段属性">
    <small title={block.parentName}>{block.parentName}</small>
    <PictureType panel={panel} block={block} transitions={transitions} />
    <label>开始位置<WithUnit unit="秒"><PropertyNumberInput className="ui-input" label="开始位置" step={0.001} precision={3}
      value={block.start / 1000} disabled={!effect || block.locked} min={0}
      onCommit={value => update({ start: Math.round(value * 1000), duration: block.duration })} /></WithUnit></label>
    <label>持续时间<WithUnit unit="秒"><PropertyNumberInput className="ui-input" label="持续时间" step={0.001} precision={3}
      value={block.duration / 1000} disabled={block.locked} min={effect ? 0.001 : Math.min(0.05, (block.limit - block.start) / 1000)} max={(block.limit - block.start) / 1000}
      onCommit={value => update({ start: block.start, duration: Math.round(value * 1000) })} /></WithUnit></label>
    {block.kind === 'effect' && <DanceControls key={block.key + block.effect} panel={panel} block={block} />}
    <PictureParameters key={block.key} panel={panel} block={block} />
    {block.locked && <small>请先解锁所属轨道。</small>}
    {block.kind === 'transition' && <small>{'scene' in block
      ? (transitions.length ? '转场从切入机位时开始。固定时长由 OBS 决定。' : '连接 OBS 并刷新转场列表后可换类型。固定时长由 OBS 决定。')
      : block.before ? '拖动转场可移到其他切点。' : '两段素材未相接，转场已暂停。'}</small>}
    {!('scene' in block) && <Button size="sm" disabled={block.locked} icon={block.disabled ? Eye : EyeOff} onClick={() => panel.change(block, 'toggle')}>
      {block.disabled ? '启用' : '停用'}{effect ? '特效' : '转场'}</Button>}
    <Button variant="secondary" size="sm" icon={Trash2} disabled={block.locked} onClick={() => panel.change(block, 'remove')}>{effect ? '删除特效' : '移除转场'}</Button>
  </section>;
}

export function pictureEditKeys(panel: PictureRows): KeyHandlers | undefined {
  const block = panel.selected;
  if (!block) return panel.hasBlockFocus ? {} : undefined;
  return { 'edit.delete': () => panel.change(block, 'remove'),
    ...(panel.selectedKeys.size === 1 ? { 'edit.toggleEnabled': () => panel.change(block, 'toggle') } : {}) };
}

type TimelineProps = {
  newLayer?: NewLayerDrop;
  panel: PictureRows; positions?: ReadonlyMap<string, number>; rate: MtcFrameRate; scale: number; view: { left: number; width: number };
  focus: () => void; seek: (ms: number) => void; snapAt: (ms: number) => number;
};

type Box = { rect: Rectangle | null; keys: string[]; start: Point };

function useEffectBox({ panel, scale, focus, seek }: TimelineProps) {
  const box = useFramedDrag<Box, Point>();
  const { follow, stop } = useDragEdgeScroll(box.move);
  const active = !!box.drag;
  useEffect(() => { if (!active) stop(); }, [active, stop]);
  const pointer = (event: PointerEvent) => ({ x: event.clientX, y: event.clientY });
  const handlers = {
    onPointerDown(event: PointerEvent<HTMLDivElement>) {
      if (event.target !== event.currentTarget || event.button !== 0 || !event.isPrimary) return;
      const content = event.currentTarget.parentElement;
      if (!content) return;
      event.preventDefault();
      focus();
      const area = content.getBoundingClientRect();
      const start = { x: event.clientX - area.left, y: event.clientY - area.top };
      const base = event.ctrlKey || event.metaKey || event.shiftKey ? [...panel.selectedKeys] : [];
      const targets = panel.rows.flatMap((row, index) => {
        if (row.kind !== 'effect' || row.locked) return [];
        const lane = content.querySelector<HTMLElement>('[data-effect-row="' + index + '"]')?.getBoundingClientRect();
        if (!lane) return [];
        return row.blocks.filter(block => !block.locked).map(block => ({
          key: block.key, top: lane.top - area.top, height: lane.height,
          left: block.start * scale / 1000, width: Math.max(4, block.duration * scale / 1000)
        }));
      });
      box.begin(event, { start, rect: null, keys: base }, {
        target(initial, point) {
          const bounds = content.getBoundingClientRect();
          const rect = selectionRectangle(start, {
            x: Math.min(bounds.width, Math.max(0, point.x - bounds.left)),
            y: Math.min(bounds.height, Math.max(0, point.y - bounds.top))
          });
          if (Math.max(rect.width, rect.height) < 3) return initial;
          const keys = new Set(base);
          for (const target of targets) if (intersects(rect, target)) keys.add(target.key);
          return { start, rect, keys: [...keys] };
        },
        drawn: frame => JSON.stringify(frame.rect)
      });
    },
    onPointerMove(event: PointerEvent<HTMLDivElement>) {
      if (!event.isPrimary || !box.current()) return;
      const viewport = event.currentTarget.closest<HTMLElement>('.timeline-viewport');
      if (viewport) follow(viewport, pointer(event));
      box.move(pointer(event));
    },
    onPointerUp(event: PointerEvent<HTMLDivElement>) {
      if (!event.isPrimary || event.button !== 0 || !box.current()) return;
      stop();
      const result = box.release(pointer(event));
      if (!result) return;
      panel.selectEffects(result.keys);
      if (!result.rect) seek(result.start.x * 1000 / scale);
    },
    onPointerCancel() { if (box.current()) { stop(); box.end(); } }
  };
  return { handlers, rect: box.drag?.rect, selection: box.drag?.rect ? new Set(box.drag.keys) : panel.selectedKeys };
}

export function PictureLanes(props: TimelineProps) {
  const { panel, view, scale } = props;
  const box = useEffectBox(props);
  const drop = (locked: boolean) => (event: DragEvent<HTMLElement>) => {
    dragLibraryEffect(event, panel, scale, locked, props.focus);
  };
  return <>{panel.rows.map((row, index) =>
    <div key={row.renderKey ?? row.id} data-effect-row={row.kind === 'effect' ? index : undefined} className="timeline-lane picture-lane" data-locked={row.locked} style={{ order: props.positions?.get(row.id) ?? 900000 + index }} data-kind={row.kind}
      onDragOver={row.kind === 'effect' ? drop(row.locked) : undefined} onDrop={row.kind === 'effect' ? drop(row.locked) : undefined}
      onDragLeave={event => event.currentTarget.style.removeProperty('--effect-x')}
      onContextMenu={event => event.preventDefault()} {...(row.kind === 'effect' ? box.handlers : { onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
        if (event.button !== 0 || event.target !== event.currentTarget) return;
        props.focus();
        props.seek((event.clientX - event.currentTarget.getBoundingClientRect().left) * 1000 / scale);
      } })}>
      {row.kind === 'effect' && <span className="clip-effect-preview" aria-hidden="true" />}
      {row.blocks.map(block => (panel.selected?.key === block.key || (block.start * scale / 1000 <= view.left + view.width + 100 &&
        (block.start + block.duration) * scale / 1000 >= view.left - 100)) ? <PictureBlock key={block.key} {...props} block={block} selected={box.selection.has(block.key)} /> : null)}
    </div>)}
    {props.newLayer && <TimelineNewLayerDrop {...props.newLayer} selection={panel.rows.some(row => row.kind === 'effect') ? box.handlers : undefined} />}
    {box.rect && <div className="effect-selection-box" aria-hidden="true" style={box.rect} />}
  </>;
}

function PictureBlock({ panel, block, rate, scale, focus, seek, snapAt, selected }: TimelineProps & { block: Block; selected: boolean }) {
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
    const anchor = block.start + (hold.edge === 'right' ? block.duration :
      hold.edge === 'move' && block.kind === 'effect' ? Math.round(block.duration * hitPosition(block.effect,block.tuning?.rhythm)) : 0);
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
    aria-label={title} aria-pressed={selected} data-muted={block.disabled || block.trackHidden} data-held={!!draft}
    style={{ left: span.start * scale / 1000, width: span.duration * scale / 1000 }}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.preventDefault(); focus();
      if (block.kind === 'effect' && (event.ctrlKey || event.metaKey || event.shiftKey)) {
        if (block.locked) return;
        const keys = new Set(panel.selectedKeys);
        if (keys.has(block.key)) keys.delete(block.key);
        else keys.add(block.key);
        panel.selectEffects([...keys]);
        return;
      }
      panel.select(block);
      const edge = event.target instanceof HTMLElement ? event.target.dataset.edge : undefined;
      if (block.locked || (block.kind === 'transition' && !edge)) { seek(block.start); return; }
      session.begin(event, { edge: edge === 'left' || edge === 'right' ? edge : 'move', x: event.clientX,
        pointer: event.pointerId, start: block.start, duration: block.duration });
    }}
    onPointerMove={event => move(event, false)} onPointerUp={event => move(event, true)}
    onPointerCancel={session.end} onLostPointerCapture={session.lostCapture}
    onClick={event => { if (event.detail === 0) { panel.select(block); seek(block.start); } }}>
    {!block.locked && block.kind === 'effect' && <i data-edge="left" />}
    {block.kind === 'effect' && hitPosition(block.effect,block.tuning?.rhythm) > 0 && <b className="dance-hit" style={{ left: hitPosition(block.effect,block.tuning?.rhythm) * 100 + '%' }} />}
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
