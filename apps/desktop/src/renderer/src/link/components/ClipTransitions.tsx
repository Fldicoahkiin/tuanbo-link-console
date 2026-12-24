import { useLayoutEffect, useMemo, useState, type DragEvent } from 'react';
import { createLucideIcon } from 'lucide-react';
import { clipJunctions } from '@tb/core/link';
import { isClipTransition, type VisualLayer } from '@tb/schema';
import { Button } from '../ui';
import { blockTitle, CUT_DRAG } from './picture-tracks';
import { dragLibraryEffect } from './PictureLibrary';
import type { ContentTracksProps } from './ContentTracks';
import { useTimelineBox } from './timeline-marquee';
import './clip-transitions.css';

const MOVE_CUT = 'application/x-tblink-move-transition';
const CutIcon = createLucideIcon('ClipTransition', [['path', { d: 'M2 5v14L22 5v14Z', key: 'cut' }]]);

export function useClipTransitions(props: ContentTracksProps) {
  const { clips, frameRate, assets, pictureRows: panel, viewport, group } = props;
  const { pixelsPerSecond: scale, view } = viewport;
  const box = useTimelineBox();
  const [dropped, setDropped] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (!dropped) return;
    setDropped(null);
    const block = panel?.inline.find(entry => entry.parent.id === dropped);
    if (block) panel?.select(block);
  }, [dropped, panel]);
  const junctions = useMemo(() => {
    const visual = clips.filter(clip => {
      const kind = assets.get(clip.assetId)?.kind;
      return kind === 'image' || kind === 'video';
    });
    return [...clipJunctions(visual, frameRate).values()];
  }, [clips, assets, frameRate]);
  const blocked = new Set(panel?.rows.flatMap(row => row.blocks.filter(block => 'before' in block).map(block => block.parent.id)));
  const clear = (event: DragEvent<HTMLElement>) => {
    event.currentTarget.style.removeProperty('--cut-x');
    event.currentTarget.style.removeProperty('--effect-x');
  };
  const drag = (event: DragEvent<HTMLElement>, layer: VisualLayer, drop: boolean) => {
    const data = event.dataTransfer;
    const move = data.types.includes(MOVE_CUT);
    if (!move && !data.types.includes(CUT_DRAG)) return dragLibraryEffect(event, panel, scale, layer.locked, props.focusTimeline, layer.id);
    event.stopPropagation();
    event.preventDefault();
    clear(event);
    const at = viewport.timeAtClientX(event.clientX);
    let distance = 28 * 1000 / scale;
    let target: typeof junctions[number] | undefined;
    if (!layer.locked && panel) for (const junction of junctions) {
      const delta = Math.abs(junction.atMs - at);
      if (junction.right.layerId === layer.id && delta <= distance) {
        target = junction;
        distance = delta;
      }
    }
    if (!target || blocked.has(target.right.id)) { data.dropEffect = 'none'; return true; }
    if (!drop) {
      data.dropEffect = move ? 'move' : 'copy';
      event.currentTarget.style.setProperty('--cut-x', target.atMs * scale / 1000 + 'px');
      return true;
    }
    const id = target.right.id;
    if (move) {
      const source = panel?.inline.find(block => block.key === data.getData(MOVE_CUT));
      if (!source || source.locked || source.parent.id === id) return true;
      group.editPicture([id], { transition: source.effect, durationMs: source.duration,
        moveFrom: { clipId: source.parent.id, effectId: source.id } });
    } else {
      const [kind, length] = data.getData(CUT_DRAG).split('/');
      const durationMs = Number(length);
      if (!kind || !isClipTransition(kind) || !Number.isInteger(durationMs) || durationMs < 1 || durationMs > 20000) return true;
      group.editPicture([id], { transition: kind, durationMs });
    }
    setDropped(id);
    props.focusTimeline();
    return true;
  };
  const markers = (layer: VisualLayer) => <>
    <span className="clip-effect-preview" aria-hidden="true" />
    <span className="clip-cut-preview" aria-hidden="true"><CutIcon /></span>
    {panel?.inline.map(block => {
      const x = (block.start + block.before) * scale / 1000;
      if (block.layerId !== layer.id || x < view.left - 64 || x > view.left + view.width + 64) return null;
      const label = blockTitle(block) + ' · ' + block.duration + ' 毫秒';
      const movable = !block.locked && !block.disabled;
      return <Button key={block.key} className="clip-cut" style={{ left: x, width: Math.min(64, block.duration * scale / 1000) }}
        data-box-key={'block:' + block.key} data-box-locked={block.locked}
        aria-pressed={box?.has('block:' + block.key) ?? panel.selected?.key === block.key} aria-label={label} data-paused={!block.before || block.disabled}
        title={label + (!block.before ? '，素材未相接，转场已暂停' : movable ? '，拖动可换到其他切点' : '')}
        draggable={movable} onDragStart={event => {
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData(MOVE_CUT, block.key);
        }}
        onPointerDown={event => event.stopPropagation()}
        onClick={event => { event.stopPropagation(); props.focusTimeline(); panel.select(block); }}>
        <CutIcon aria-hidden="true" />
      </Button>;
    })}
  </>;
  return { drag, clear, markers };
}
