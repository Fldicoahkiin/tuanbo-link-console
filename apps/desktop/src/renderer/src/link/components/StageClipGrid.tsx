import { Fragment, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Film, Grid2X2, Layers, Plus } from 'lucide-react';
import { DEFAULT_VJ_CONFIGURATION, type LinkMediaAsset, type VjConfiguration, type VjDeck, type VjGroup } from '@tb/schema';
import { vjLayerLabel, vjLayerOrder } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import { IconButton } from '../ui';
import { AssetThumbnail } from './MediaResourceTable';
import { dragStageClip } from './stage-file-drop';
import { MEDIA_DRAG_TYPE, readMediaDrag } from './resource-library-model';
import type { useVjMixer } from './VjMixer';

type Column = { group?: VjGroup; source?: LinkMediaAsset };
type Target = { column: Column; index: number; deck: VjDeck };
type Props = {
  assets: LinkMediaAsset[]; config: VjConfiguration; mixer: ReturnType<typeof useVjMixer>; path: string | null;
  lowPower: boolean; locked: boolean; target: VjDeck; selected: string | undefined; group: string | undefined;
  deckLabel: (deck: VjDeck) => string; chooseDeck: (deck: VjDeck) => void;
  choose: (asset: string, deck: VjDeck, loop: boolean) => void; chooseGroup: (id: string) => void;
  save: (config: VjConfiguration) => boolean; importFiles: (files: File[], place?: (id: string) => void) => void;
};

const pageSize = 6;

export function StageClipGrid(props: Props): JSX.Element {
  const { config, assets, mixer, path, locked } = props;
  const [page, setPage] = useState(0);
  const [hover, setHover] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const destination = useRef<Target | null>(null);
  const mix = mixer.connected ? mixer.state.mix : config.mix;
  const columns = useMemo(() => {
    const used = new Set(config.groups.flatMap(group => group.slots.map(slot => slot.assetId)));
    const layout = new Map<number, Column>();
    for (const group of config.groups) if (group.column !== undefined) layout.set(group.column, { group });
    const unplaced = [...config.groups.filter(group => group.column === undefined).map(group => ({ group })),
      ...assets.filter(asset => asset.kind !== 'audio' && !used.has(asset.id)).map(source => ({ source }))];
    let index = 0;
    for (const column of unplaced) {
      while (layout.has(index)) index++;
      layout.set(index++, column);
    }
    return layout;
  }, [config.groups, assets]);
  const assetMap = useMemo(() => new Map(assets.map(asset => [asset.id, asset])), [assets]);
  const count = Array.from(columns.keys()).reduce((end, index) => Math.max(end, index + 2), 1);
  const lastPage = Math.floor((count - 1) / pageSize);
  const currentPage = Math.min(lastPage, page);
  const start = currentPage * pageSize;
  const visible: Column[] = Array.from({ length: pageSize }, (_, i) => columns.get(start + i) ?? {});
  const place = ({ column, index, deck }: Target, id: string): boolean => {
    const project = useDocumentStore.getState().project;
    const latest = project?.vj ?? DEFAULT_VJ_CONFIGURATION;
    const asset = project?.mediaAssets.find(entry => entry.id === id && entry.kind !== 'audio');
    if (!asset || locked) return false;
    const existing = latest.groups.find(group => group.id === column.group?.id);
    if (column.group && !existing) return false;
    const slots = existing?.slots ?? (column.source ? [{ deck: 'A' as const, assetId: column.source.id, loop: true }] : []);
    const group = { ...existing, column: index, id: existing?.id ?? crypto.randomUUID(), name: existing?.name ?? ('换场 ' + (index + 1)),
      slots: [...slots.filter(slot => slot.deck !== deck), { deck, assetId: id, loop: slots.find(slot => slot.deck === deck)?.loop ?? true }] };
    const groups = existing ? latest.groups.map(value => value.id === existing.id ? group : value) : [...latest.groups, group];
    if (!props.save({ ...latest, groups })) return false;
    setPage(Math.floor(index / pageSize));
    props.choose(id, deck, group.slots.find(slot => slot.deck === deck)?.loop ?? true);
    return true;
  };
  const importTo = (target: Target, files: File[]) => {
    let next = target;
    props.importFiles(files, id => {
      if (place(next, id)) {
        let index = next.index + 1;
        while (columns.has(index)) index++;
        next = { index, deck: target.deck, column: {} };
      }
    });
  };
  return <section className="stage-bank" aria-label="片段矩阵">
    <header><strong><Grid2X2 />片段矩阵</strong><small>{vjLayerOrder(mix).length} 层 · {columns.size} 列</small>
      {lastPage > 0 && <div className="stage-bank-pages"><IconButton icon={ChevronLeft} size="sm" label="上一页片段" disabled={!currentPage} onClick={() => setPage(currentPage - 1)} />
        <span>{currentPage + 1} / {lastPage + 1}</span><IconButton icon={ChevronRight} label="下一页片段" size="sm" disabled={currentPage === lastPage} onClick={() => setPage(currentPage + 1)} /></div>}
    </header>
    <input ref={picker} hidden type="file" multiple accept="image/*,video/*,.mkv,.mov" onChange={event => {
      if (destination.current) importTo(destination.current, Array.from(event.currentTarget.files ?? []));
      event.currentTarget.value = '';
    }} />
    <div className="stage-bank-scroll"><div className="stage-bank-grid">
      <span className="stage-bank-corner">图层 / 片段</span>
      {visible.map(({ group, source }, i) => <span className="stage-bank-col" key={start + i}>
        <span>{String(start + i + 1).padStart(2, '0')}</span>{group ? <button type="button" aria-label={'预选整列 ' + group.name} aria-pressed={props.group === group.id} onClick={() => props.chooseGroup(group.id)}><Layers />{group.name}</button>
          : source ? source.name : '空列'}
      </span>)}
      {vjLayerOrder(mix).map(deck => <Fragment key={deck}>
        <button type="button" className="stage-bank-layer" data-stage-deck={deck} aria-label={'预备到图层 ' + deck}
          aria-pressed={deck === props.target} onClick={() => props.chooseDeck(deck)}>
          <b>{deck}</b><span>{vjLayerLabel(mix, deck)}<small>{props.deckLabel(deck)}</small></span>
        </button>
        {visible.map((column, i) => {
          const slot = column.group?.slots.find(item => item.deck === deck);
          const asset = slot ? assetMap.get(slot.assetId) : deck === 'A' ? column.source : undefined;
          const key = String(start + i) + deck;
          const active = deck === props.target && asset && props.selected === asset.id && !props.group;
          const target = { column, index: start + i, deck };
          const label = asset ? `预览 ${asset.name} · 图层 ${deck}` : `放入素材 · 第 ${start + i + 1} 列图层 ${deck}`;
          return <button type="button" className="stage-bank-pad" key={key} title={label} aria-label={label}
            aria-pressed={Boolean(active)} data-empty={!asset} data-over={hover === key} disabled={!asset && locked}
            draggable={Boolean(asset)} onDragStart={event => { if (asset) dragStageClip(event.dataTransfer, asset.id, deck, slot?.loop ?? true); }}
            onClick={() => {
              if (asset) props.choose(asset.id, deck, slot?.loop ?? true);
              else { destination.current = target; picker.current?.click(); }
            }}
            onDragOver={event => {
              if (locked || !event.dataTransfer.types.some(type => type === 'Files' || type === MEDIA_DRAG_TYPE)) return;
              event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; setHover(key);
            }}
            onDragLeave={() => setHover(null)}
            onDrop={event => {
              event.preventDefault(); event.stopPropagation(); setHover(null);
              if (locked) return;
              const clip = readMediaDrag(event.dataTransfer);
              if (clip) place(target, clip.assetId);
              else if (event.dataTransfer.files.length) importTo(target, Array.from(event.dataTransfer.files));
            }}>
            {asset ? <><span className="stage-tile-picture">{path && !props.lowPower ? <AssetThumbnail asset={asset} projectPath={path} /> : <Film />}</span>
              <span className="stage-pad-name">{asset.name}</span></> : <Plus />}
          </button>;
        })}
      </Fragment>)}
    </div></div>
  </section>;
}
