import { useState, type DragEvent, type HTMLAttributes } from 'react';
import { MEDIA_DRAG_TYPE, OBS_DRAG_TYPE } from './ResourceLibrary';

export type NewLayerDrop = { stageOutput?: 'VJ' | 'OBS' | undefined; active: boolean; onDrop: (event: DragEvent<HTMLElement>) => void };
type Selection = Pick<HTMLAttributes<HTMLDivElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel'>;

export function TimelineNewLayerDrop({ active, onDrop, selection, stageOutput }: NewLayerDrop & { selection?: Selection | undefined }): JSX.Element {
  const [hover, setHover] = useState(false);
  const stageHint = stageOutput === 'VJ' ? '拖入预设、片段或素材，新建 VJ 轨道' : '拖入素材，添加到 OBS 混合';
  const hint = stageOutput ? stageHint : '可一次拖入多个文件，按顺序排列。按住 Shift 拖入视频只添加画面';
  return <div {...selection} className={`timeline-new-layer-drop ${hover || active ? 'is-drop-target' : ''}`} data-new-visual-layer="" title={hint} aria-label="拖到此处新建时间线"
    onDragOver={(event) => {
      if (!event.dataTransfer.types.some((type) => type === 'Files' || type === MEDIA_DRAG_TYPE || type === OBS_DRAG_TYPE)) return;
      event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setHover(true);
    }}
    onDragLeave={(event) => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setHover(false); }}
    onDrop={(event) => { setHover(false); onDrop(event); }}>
    <span>{hover || active ? '松开新建轨道' : stageOutput ? stageHint : '拖入文件或素材新建轨道，按住 Shift 只添加视频画面'}</span>
  </div>;
}
