import { useEffect, useMemo, useRef, useState } from 'react';
import { Bookmark, ChevronLeft, ChevronRight, ImagePlus, Trash2 } from 'lucide-react';
import type { MtcFrameRate, PixelCue, PixelMaterial } from '@tb/schema';
import { Button, IconButton, TextInput } from '../ui';
import type { MaterialEntry } from '../stores/pixel-material-library';
import { matchesPixelPreset, pixelPresetUses } from '../view-models/pixel-materials';
import { CuePoolGrid } from './CuePoolGrid';
import { dragPixelMaterial } from './pixel-timeline-actions';
import { formatTimelineTimecode } from './timeline-geometry';
import { PresetSample } from './PixelPresetSample';

const tabs = { preset: '预设', imports: '已导入', favorites: '我的收藏', timeline: '本节目' } as const;
type Tab = keyof typeof tabs;
type LibraryView = { tab: Tab; query: string; page: number; reveal?: string };
const pageSize = 12;

function viewFor(source: string): LibraryView {
  const tab = source.startsWith('timeline:') ? 'timeline' : source.startsWith('media:') ? 'imports'
    : source.startsWith('preset:') || source === 'draft' ? 'preset' : 'favorites';
  return { tab, query: '', page: 0, reveal: tab === 'timeline' ? source.slice('timeline:'.length) : source };
}

export function PixelLibraryBrowser({ entries, imports, source, busy, select, remove, presets, timeline, rate, selectedId, read, insertMedia }: {
  insertMedia?: ((key: string) => void) | undefined; timeline: PixelCue[]; rate: MtcFrameRate; selectedId: string | undefined; read: (cue: PixelCue) => void;
  entries: MaterialEntry[]; imports: MaterialEntry[]; source: string; busy: boolean; select: (id: string) => void; remove: (entry: MaterialEntry) => void; presets: { key: string; material: PixelMaterial }[];
}): JSX.Element {
  const [view, setView] = useState(() => viewFor(source));
  const libraryPick = useRef<string | null>(null);
  const { tab, query } = view;
  useEffect(() => {
    const pickedHere = libraryPick.current === source;
    libraryPick.current = null;
    if (!pickedHere && source !== 'draft' && !source.startsWith('timeline:')) setView(viewFor(source));
  }, [source]);
  function pick(key: string): void {
    libraryPick.current = key;
    select(key);
  }
  const term = query.trim().toLocaleLowerCase();
  const collection: (MaterialEntry | PixelCue)[] = tab === 'timeline' ? timeline : tab === 'imports' ? imports : entries;
  const names = useMemo<(MaterialEntry | PixelCue)[]>(() => term ? collection.filter(entry =>
    'startMs' in entry ? matchesPixelPreset(entry, term) : entry.name.toLocaleLowerCase().includes(term)) : collection, [collection, term]);
  const tiles = useMemo(() => presets.filter(({ material }) => !term || matchesPixelPreset(material, term)), [presets, term]);
  const pages = Math.max(1, Math.ceil(names.length / pageSize));
  const revealed = view.reveal && tab !== 'preset' ? names.findIndex(entry => entry.id === view.reveal) : -1;
  const current = revealed >= 0 ? Math.floor(revealed / pageSize) : Math.min(view.page, pages - 1);
  function turnPage(page: number): void { setView({ tab, query, page }); }
  return <section className="pixel-library" aria-label="灯效素材库">
    <header className="pixel-library-tools">
      <div className="pixel-library-tabs" role="group" aria-label="素材分类">
        {(['preset', 'imports', 'favorites', 'timeline'] as const).map(key => <Button key={key} variant="ghost" size="sm" aria-pressed={tab === key}
          onClick={() => { if (key !== tab) setView({ tab: key, query: '', page: 0 }); }}>{tabs[key]}</Button>)}
      </div>
    </header>
    {(tab === 'preset' || collection.length > 0 || query) && <TextInput type="search" aria-label={{ preset: '搜索预设', timeline: '搜索节目灯效', imports: '搜索导入素材', favorites: '搜索收藏' }[tab]}
      placeholder={tab === 'preset' ? '搜索灯效预设' : '搜索' + tabs[tab]} value={query} onChange={e => setView({ tab, query: e.currentTarget.value, page: 0 })} />}
    {tab !== 'preset' ? <>
      <div className="pixel-favorite-list">{names.slice(current * pageSize, (current + 1) * pageSize).map(entry => {
        const cue = 'startMs' in entry ? entry : null;
        return <div className="pixel-library-row" key={entry.id}><Button variant="ghost" size="sm" disabled={busy} icon={cue ? undefined : Bookmark}
          draggable={!cue} onDragStart={event => dragPixelMaterial(event, entry.id)}
          aria-pressed={(cue ? selectedId : source) === entry.id} onClick={() => cue ? read(cue) : pick(entry.id)}>
          {cue && <time>{formatTimelineTimecode(cue.startMs, rate)}</time>}{entry.name}</Button>
          {tab === 'imports' && insertMedia && <IconButton size="sm" icon={ImagePlus} label={'置入当前画布 ' + entry.name} disabled={busy} onClick={() => insertMedia(entry.id)} />}
          {!cue && <IconButton size="sm" icon={Trash2} label={(tab === 'imports' ? '删除导入素材 ' : '删除收藏 ') + entry.name} disabled={busy} onClick={() => remove(entry)} />}
        </div>;
      })}</div>
      {!names.length && <p>{collection.length ? '没有找到匹配的素材' : tab === 'timeline' ? '当前节目还没有灯箱片段' : tab === 'imports' ? '导入图片、视频或灯箱素材后，可在这里再次取用。' : '收藏的灯效会出现在这里，可在其他节目取用。'}</p>}
      {pages > 1 && <div className="pixel-cue-navigation"><span>{current + 1} / {pages}</span>
        <IconButton label="上一页素材" icon={ChevronLeft} size="sm" disabled={!current} onClick={() => turnPage(current - 1)} />
        <IconButton label="下一页素材" icon={ChevronRight} size="sm" disabled={current + 1 === pages} onClick={() => turnPage(current + 1)} /></div>}
    </> : tiles.length ? <div className="pixel-preset-grid"><CuePoolGrid key={term} label="灯箱预设" cellWidth={80} rowHeight={68}
      keys={tiles.map(tile => tile.key)} revealKey={view.reveal ?? null} render={index => {
        const { key, material } = tiles[index]!;
        return <Button variant="ghost" size="sm" title={[material.name, ...pixelPresetUses(material)].join(' · ')} disabled={busy} draggable onDragStart={event => dragPixelMaterial(event, key)}
          aria-pressed={source === key} onClick={() => pick(key)}><PresetSample material={material} /><strong>{material.name}</strong></Button>;
      }} /></div> : <p>没有找到匹配的预设</p>}
  </section>;
}
