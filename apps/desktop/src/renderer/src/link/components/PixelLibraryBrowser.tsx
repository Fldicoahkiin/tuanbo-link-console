import { useEffect, useRef, useState } from 'react';
import { Bookmark, ChevronLeft, ChevronRight, FolderInput, Plus } from 'lucide-react';
import { renderPixelFrame } from '@tb/core/link';
import type { PixelMaterial } from '@tb/schema';
import { Button, IconButton, TextInput } from '../ui';
import type { MaterialEntry } from '../stores/pixel-material-library';
import { pixelPresets } from '../view-models/pixel-materials';

const sample = { width: 56, height: 16, cues: [] };
function PresetSample({ material }: { material: PixelMaterial }): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d', { alpha: false });
    if (!ctx) return;
    const image = ctx.createImageData(sample.width, sample.height);
    renderPixelFrame(sample, { ...material, startMs: 0, id: 'sample' }, material.periodMs / 4, image.data);
    ctx.putImageData(image, 0, 0);
  }, [material]);
  return <canvas ref={canvas} width={sample.width} height={sample.height} aria-hidden="true" />;
}

export function PixelLibraryBrowser({ entries, source, busy, select, create, open }: {
  entries: MaterialEntry[]; source: string; busy: boolean; select: (id: string) => void; create: () => void; open: () => void;
}): JSX.Element {
  const [favorites, setFavorites] = useState(!source.startsWith('preset:') && source !== 'draft');
  const [query, setQuery] = useState(''), [page, setPage] = useState(0);
  const names = favorites ? entries.filter(entry => entry.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())) : [];
  const pages = Math.max(1, Math.ceil(names.length / 12)), current = Math.min(page, pages - 1);
  return <section className="pixel-library" aria-label="灯效素材库">
    <header className="pixel-library-tools">
      <div className="pixel-library-tabs" role="group" aria-label="素材分类">
        <Button variant="ghost" size="sm" aria-pressed={!favorites} onClick={() => setFavorites(false)}>预设</Button>
        <Button variant="ghost" size="sm" aria-pressed={favorites} onClick={() => setFavorites(true)}>我的收藏</Button>
      </div>
      <IconButton label="新建素材" icon={Plus} disabled={busy} size="sm" onClick={create} />
      <IconButton label="导入素材" icon={FolderInput} disabled={busy} size="sm" onClick={open} />
    </header>
    {favorites ? <>
      {entries.length > 0 && <TextInput aria-label="搜索收藏" placeholder="搜索收藏" value={query} onChange={e => { setQuery(e.currentTarget.value); setPage(0); }} />}
      <div className="pixel-favorite-list">{names.slice(current * 12, current * 12 + 12).map(entry =>
        <Button key={entry.id} variant="ghost" size="sm" icon={Bookmark} disabled={busy} aria-pressed={source === entry.id} onClick={() => select(entry.id)}>{entry.name}</Button>)}</div>
      {!names.length && <p>{entries.length ? '没有找到匹配的素材' : '收藏的灯效会出现在这里，可在其他节目取用。'}</p>}
      {pages > 1 && <div className="pixel-cue-navigation"><span>{current + 1} / {pages}</span>
        <IconButton label="上一页收藏" icon={ChevronLeft} size="sm" disabled={!current} onClick={() => setPage(current - 1)} />
        <IconButton label="下一页收藏" icon={ChevronRight} size="sm" disabled={current + 1 === pages} onClick={() => setPage(current + 1)} /></div>}
    </> : <div className="pixel-preset-grid">{pixelPresets.map((preset, i) => <Button key={preset.name} variant="ghost" size="sm" disabled={busy}
      aria-pressed={source === 'preset:' + i} onClick={() => select('preset:' + i)}><PresetSample material={preset} /><span>{preset.name}</span></Button>)}</div>}
  </section>;
}
