import { useState, type ReactNode, type Ref } from 'react';
import { Maximize2, Minimize2, Scan, Grid3x3 } from 'lucide-react';
import { IconButton } from '../ui';
import './editor-player.css';

/** Keep the stage, playback controls and the timeline mounted when inspecting a larger frame. */
export function EditorPlayer({ children, source, transportHost, title, expandable }: {
  children: ReactNode; source: ReactNode; transportHost: Ref<HTMLDivElement>; title: string | undefined; expandable: boolean;
}) {
  const [expanded, expand] = useState(false);
  const [outline, showOutline] = useState(true);
  const [grid, showGrid] = useState(false);
  return <section className="editor-player" aria-label="播放器" data-expanded={expanded} data-outline={outline} data-grid={grid}>
    <header>
      <strong>播放器</strong>
      <span title={title}>{title}</span>
      {source}
      <IconButton size="sm" className="player-grid" label="构图辅助线" icon={Grid3x3}
        aria-pressed={grid} onClick={() => showGrid(value => !value)} />
      <IconButton size="sm" className="player-outline" label="素材编辑框" icon={Scan}
        aria-pressed={outline} onClick={() => showOutline(value => !value)} />
      {expandable && <IconButton size="sm" label={expanded ? '还原播放器' : '放大播放器'} icon={expanded ? Minimize2 : Maximize2}
        onClick={() => expand(value => !value)} />}
    </header>
    {children}
    <div className="preview-transport" ref={transportHost} />
  </section>;
}
