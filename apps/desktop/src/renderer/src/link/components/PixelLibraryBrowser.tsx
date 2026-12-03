import { useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { renderPixelFrame } from '@tb/core/link';
import type { MtcFrameRate, PixelCue, PixelMaterial } from '@tb/schema';
import { Button, IconButton, TextInput } from '../ui';
import type { MaterialEntry } from '../stores/pixel-material-library';
import { dragPixelMaterial } from './pixel-timeline-actions';
import { formatTimelineTimecode } from './timeline-geometry';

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

export function PixelLibraryBrowser({ entries, imports, source, busy, select, remove, presets, timeline, rate, selectedId, read }: {
  timeline: PixelCue[]; rate: MtcFrameRate; selectedId: string | undefined; read: (cue: PixelCue) => void;
  entries: MaterialEntry[]; imports: MaterialEntry[]; source: string; busy: boolean; select: (id: string) => void; remove: (entry: MaterialEntry) => void; presets: PixelMaterial[];
}): JSX.Element {
  const [tab, setTab] = useState<'preset' | 'imports' | 'favorites' | 'timeline'>('preset');
  const [query, setQuery] = useState(''), [page, setPage] = useState(0);
  useEffect(() => {
    if (source === 'draft') return;
    setTab(source.startsWith('media:') ? 'imports' : source.startsWith('preset:') ? 'preset' : source.startsWith('timeline:') ? 'timeline' : 'favorites');
    setPage(0); setQuery('');
  }, [source]);
  const collection = tab === 'timeline' ? timeline : tab === 'imports' ? imports : entries;
  const names = useMemo(() => {
    const term = query.trim().toLocaleLowerCase();
    return term ? collection.filter(entry => entry.name.toLocaleLowerCase().includes(term)) : collection;
  }, [collection, query]);
  const pages = Math.max(1, Math.ceil(names.length / 12)), current = Math.min(page, pages - 1);
  return <section className="pixel-library" aria-label="灯效素材库">
    <header className="pixel-library-tools">
      <div className="pixel-library-tabs" role="group" aria-label="素材分类">
        {(['preset', 'imports', 'favorites', 'timeline'] as const).map(key => <Button key={key} variant="ghost" size="sm" aria-pressed={tab === key}
          onClick={() => { setTab(key); setQuery(''); setPage(0); }}>{ { preset: '预设', imports: '已导入', favorites: '我的收藏', timeline: '本节目' }[key]}</Button>)}
      </div>
    </header>
    {tab !== 'preset' ? <>
      {collection.length > 0 && <TextInput aria-label={tab === 'timeline' ? '搜索节目灯效' : tab === 'imports' ? '搜索导入素材' : '搜索收藏'} placeholder="搜索灯效" value={query} onChange={e => { setQuery(e.currentTarget.value); setPage(0); }} />}
      <div className="pixel-favorite-list">{names.slice(current * 12, current * 12 + 12).map(entry => {
        const cue = 'startMs' in entry ? entry as PixelCue : null;
        return <div className="pixel-library-row" key={entry.id}><Button variant="ghost" size="sm" disabled={busy} icon={cue ? undefined : Bookmark}
          draggable={!cue} onDragStart={event => dragPixelMaterial(event, entry.id)}
          aria-pressed={(cue ? selectedId : source) === entry.id} onClick={() => cue ? read(cue) : select(entry.id)}>
          {cue && <time>{formatTimelineTimecode(cue.startMs, rate)}</time>}{entry.name}</Button>
          {!cue && <IconButton size="sm" icon={Trash2} label={(tab === 'imports' ? '删除导入素材 ' : '删除收藏 ') + entry.name} disabled={busy} onClick={() => remove(entry)} />}
        </div>;
      })}</div>
      {!names.length && <p>{collection.length ? '没有找到匹配的素材' : tab === 'timeline' ? '当前节目还没有灯箱片段' : tab === 'imports' ? '导入图片、视频或灯箱素材后，可在这里再次取用。' : '收藏的灯效会出现在这里，可在其他节目取用。'}</p>}
      {pages > 1 && <div className="pixel-cue-navigation"><span>{current + 1} / {pages}</span>
        <IconButton label="上一页素材" icon={ChevronLeft} size="sm" disabled={!current} onClick={() => setPage(current - 1)} />
        <IconButton label="下一页素材" icon={ChevronRight} size="sm" disabled={current + 1 === pages} onClick={() => setPage(current + 1)} /></div>}
    </> : <div className="pixel-preset-grid">{presets.map((preset, i) => <Button key={i} variant="ghost" size="sm" disabled={busy} draggable onDragStart={event => dragPixelMaterial(event, 'preset:' + i)}
      aria-pressed={source === 'preset:' + i} onClick={() => select('preset:' + i)}><PresetSample material={preset} /><span>{preset.name}</span></Button>)}</div>}
  </section>;
}
