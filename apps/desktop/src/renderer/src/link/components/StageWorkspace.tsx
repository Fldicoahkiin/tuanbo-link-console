import { useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ListVideo, WandSparkles, FolderOpen, MonitorPlay, ListPlus, RotateCcw, SlidersHorizontal, Monitor, Film, Image as ImageIcon, Layers } from 'lucide-react';
import { DEFAULT_VJ_CONFIGURATION, type LinkProject, type LinkMediaAsset, type VjConfiguration, type VjDeck, vjDeckSchema } from '@tb/schema';
import { setVjConfigurationCommand, vjGroupMedia, vjClipSpeed, vjTimelineCues, type LinkObsInventory, type VjTimelineAction } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import { useSelectedProgram } from '../useSelectedProgram';
import { Button, Select, TextInput } from '../ui';
import { AssetThumbnail } from './AssetThumbnail';
import { StageClipGrid } from './StageClipGrid';
import { StageCanvas } from './StageCanvas';
import { VjEffectPanel, VjProgramList } from './VjProgramPanel';
import { PhosphorEditor } from './PhosphorEditor';
import { StageOutputButton } from './StageOutputButton';
import { VjOutputStage } from './VjStage';
import { VjBeatControls } from './VjTriggerMatrix';
import { VjShowGroups } from './VjShowGroups';
import { VjMixer, type useVjMixer } from './VjMixer';
import { VjLedOutput } from './VjLedOutput';
import { buildObsVisualResources, MEDIA_DRAG_TYPE, readMediaDrag, setMediaDrag } from './resource-library-model';
import { formatMilliseconds } from './media-utils';
import { usePlayheadValue, type EditorPlayhead } from './editor-playhead';
import { allowStageFileDrop, stageDragOptions, STAGE_DECK_DRAG_TYPE, type StageClipPlacement } from './stage-file-drop';
import './stage-workspace.css';

function stageAssetCue(project: LinkProject, id: string): Extract<VjTimelineAction, { kind: 'vj.launch' }> | null {
  const asset = project.mediaAssets.find(entry => entry.id === id);
  return asset && asset.kind !== 'audio' ? { kind: 'vj.launch', assetId: id, label: asset.name,
    id: crypto.randomUUID(), deck: 'A', loop: true, take: true } : null;
}

export function placeStageClip(project: LinkProject, schedule: (action: VjTimelineAction, at: number, track?: string | null) => boolean,
  placeMedia: (path: string, at: number, track?: string | null) => void,
  placeNative?: (id: string, at: number, track?: string | null) => void): StageClipPlacement {
  return (source, at, layer) => {
    if (source.kind === 'phosphor') {
      if ('mediaPath' in source) return placeMedia(source.mediaPath, at, layer);
      schedule({ id: crypto.randomUUID(), kind: 'vj.phosphorColumn', column: source.column,
        ...(source.layer && { layer: source.layer }), label: source.label }, at, layer);
      return;
    }
    if (placeNative) return placeNative(source.assetId, at, layer);
    const action = stageAssetCue(project, source.assetId);
    if (action) schedule({ ...action, ...source.options }, at, layer);
  };
}

export type StageTab = 'phosphor' | 'desk' | 'screen';
type Props = {
  project: LinkProject; path: string | null; itemId: string | null; mixer: ReturnType<typeof useVjMixer>;
  tab: StageTab; changeTab: (tab: StageTab) => void; sidebar: HTMLElement | null; lowPower: boolean;
  inventory: LinkObsInventory | null; playhead: EditorPlayhead; midi: ReactNode; locked: boolean;
  addPicture: (assetId: string) => void;
  seek: ((ms: number) => void) | undefined; schedule: (action: VjTimelineAction, at?: number) => boolean; importFiles: (files: File[], place?: (id: string) => void) => void;
  importedAssetId?: string | null; inspect: (id: string | null) => void; details: ReactNode; notify: (message: string, tone?: 'info' | 'error') => void;
};

function useStageSelection(assets: LinkMediaAsset[], config: VjConfiguration, library: boolean, picked: VjTimelineAction | null,
  importedAssetId: string | null | undefined, targetDeck: VjDeck) {
  const cards = useMemo(() => {
    const clips = assets.filter(asset => asset.kind !== 'audio').map((asset): VjTimelineAction => ({
      id: asset.id, kind: 'vj.launch', label: asset.name, assetId: asset.id, deck: 'A', loop: true, take: true
    }));
    return [...clips, ...config.groups.map((group): VjTimelineAction => ({
      id: group.id, kind: 'vj.group', label: group.name, groupId: group.id
    }))];
  }, [assets, config.groups]);
  const card = cards.find(action => action.id === (picked?.id ?? importedAssetId)) ?? cards[0];
  const selected = card?.kind === 'vj.launch' && library ? { ...card, deck: targetDeck, loop: picked?.kind === 'vj.launch' && picked.id === card.id ? picked.loop : card.loop } : card;
  const assetFor = (action: VjTimelineAction | undefined) => {
    const group = action?.kind === 'vj.group' ? config.groups.find(group => group.id === action.groupId) : undefined;
    const id = action?.kind === 'vj.launch' ? action.assetId : group?.slots[0]?.assetId ?? group?.screens?.flatMap(screen =>
      screen.regions.flatMap(region => region.source?.kind === 'asset' ? [region.source.assetId] : []))[0];
    return assets.find(asset => asset.id === id);
  };
  return { cards, selected, assetFor };
}

export function StageWorkspace({ project, path, itemId, mixer, tab, changeTab, sidebar, lowPower, inventory, playhead, midi, locked, addPicture, seek, schedule, importedAssetId, importFiles, notify, inspect, details }: Props) {
  const [, selectSong] = useSelectedProgram(notify);
  const [picked, pick] = useState<VjTimelineAction | null>(null);
  const [library, setLibrary] = useState(true);
  const [toolsOpen, setToolsOpen] = useState(false);
  const [draggingCard, setDraggingCard] = useState(false);
  const [targetDeck, setTargetDeck] = useState<VjDeck>('A');
  const [query, setQuery] = useState('');
  const [scene, setScene] = useState<string | null>(null);
  const [fileOver, setFileOver] = useState(false);
  const addFiles = (files: File[]): void => {
    if (!files.length) return;
    setQuery('');
    pick(null);
    setLibrary(true);
    importFiles(files);
  };
  const config = project.vj ?? DEFAULT_VJ_CONFIGURATION;
  const song = mixer.state.song;
  const songId = song?.itemId ?? itemId;
  const cues = useMemo(() => songId ? vjTimelineCues(project, songId) : [], [project, songId]);
  const assets = project.mediaAssets;
  const { cards, selected, assetFor } = useStageSelection(assets, config, library, picked, importedAssetId, targetDeck);
  const previewAsset = assetFor(selected);
  const deckLabel = (deck: VjDeck) => {
    const label = mixer.state.loaded?.find(slot => slot.deck === deck)?.label ?? (deck === 'A' || deck === 'B' ? mixer.state[deck] : null);
    return assets.find(asset => asset.relativePath.split(/[\\/]/).pop() === label)?.name ?? label ?? '空图层';
  };
  const save = (next: VjConfiguration): boolean => {
    try { useDocumentStore.getState().execute(setVjConfigurationCommand(next)); return true; }
    catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); return false; }
  };
  const canTake = mixer.connected && mixer.state.outputs.some(output => output.confirmed);
  const canvas = inventory?.videoSettings;
  const preview = { width: canvas?.baseWidth ?? project.outputCanvas.width, height: canvas?.baseHeight ?? project.outputCanvas.height,
    live: (tab === 'desk' && mixer.connected) || canTake || (tab === 'screen' && mixer.connected && mixer.state.outputs.some(output => output.index === mixer.monitor)), host: mixer.previewHost, outputHost: mixer.outputHost };
  const editPosition = usePlayheadValue(playhead, ms => Math.floor(ms / 1000));
  const select = (action: VjTimelineAction): void => { pick(action); inspect(null); };
  const selectLayer = (deck: VjDeck) => {
    setTargetDeck(deck);
    const label = deckLabel(deck);
    const asset = assets.find(entry => entry.name === label);
    if (asset) { const action = stageAssetCue(project, asset.id); if (action) { setLibrary(true); select({ ...action, deck, id: asset.id }); } }
  };
  const chooseAsset = (id: string, deck: VjDeck, loop: boolean): void => {
    const current = useDocumentStore.getState().project ?? project;
    const asset = current.mediaAssets.find(entry => entry.id === id);
    const action = stageAssetCue(current, id);
    if (!asset || !action) return;
    setTargetDeck(deck); setLibrary(true); select({ ...action, id, deck, loop });
    if (!path || !mixer.connected) { notify(!path ? '请先保存工程，再将素材拖入画布。' : '请先连接本机 OBS。', 'error'); return; }
    const currentConfig = current.vj ?? DEFAULT_VJ_CONFIGURATION;
    void mixer.launch(deck, asset, path, loop, false, vjClipSpeed(currentConfig, id), currentConfig.mix);
  };
  const status = mixer.state.manual ? '手动接管' : song ? '跟歌中' : '等待节目播放';
  const settings = tab === 'screen';
  const program = { cues, position: (song?.second ?? editPosition) * 1000, seek: locked || song || settings ? undefined : seek };
  if (tab === 'phosphor') return <>
    <PhosphorEditor />
    {sidebar && createPortal(<VjEffectPanel playhead={playhead} project={project} itemId={itemId} locked={locked}
      notify={notify} schedule={schedule} />, sidebar)}
  </>;
  return <section className="stage-workspace" aria-label="OBS 混合" data-tab={tab} data-file-over={fileOver}
    onDragOverCapture={event => {
      if (event.target instanceof Element && event.target.closest('.stage-bank-pad, .stage-composition')) return;
      if (allowStageFileDrop(event)) setFileOver(true);
    }}
    onDragLeave={event => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setFileOver(false);
    }}
    onDropCapture={event => {
      if (event.target instanceof Element && event.target.closest('.stage-bank-pad, .stage-composition')) return;
      if (!allowStageFileDrop(event)) return;
      setFileOver(false);
      addFiles(Array.from(event.dataTransfer.files));
    }}>
    <nav className="stage-bar" aria-label="OBS 混合工具">
      <Button size="sm" variant="secondary" icon={WandSparkles} onClick={() => changeTab('phosphor')}>返回编辑器</Button>
      <Select width="auto" aria-label="选择编排的歌曲" value={songId ?? ''} disabled={locked || Boolean(song)}
        onChange={event => { pick(null); selectSong(event.currentTarget.value); }}>{project.rundown.map(item =>
          <option key={item.id} value={item.id}>{item.title}</option>)}</Select>
      <time>{formatMilliseconds((song?.second ?? editPosition) * 1000).slice(0, 5)}</time>
      <span className="stage-status">{status}{song?.next && ' · 下一画面 ' + song.next.label}</span>
      {!settings && <Button size="sm" variant="ghost" icon={SlidersHorizontal} aria-expanded={toolsOpen || Boolean(details)} onClick={() => { if (details) inspect(null); setToolsOpen(!(toolsOpen || details)); }}>素材与效果</Button>}
      {!settings && <StageOutputButton mixer={mixer} settings={() => changeTab('screen')} notify={notify} />}
      <Button size="sm" variant={settings ? 'primary' : 'secondary'} icon={Monitor} aria-pressed={settings}
        onClick={() => changeTab(settings ? 'desk' : 'screen')}>{settings ? '返回混合台' : 'OBS 投影设置'}</Button>
    </nav>
    {sidebar && createPortal(<StageLibrary cards={cards} selectedId={selected?.id} program={<VjProgramList {...program} />} library={library || settings}
      toggle={settings ? undefined : () => setLibrary(!library)} assetFor={assetFor} path={path} lowPower={lowPower} fileOver={fileOver}
      query={query} setQuery={setQuery} select={select} setDraggingCard={setDraggingCard} addFiles={addFiles} />, sidebar)}
    <div className="stage-console" data-tools={!settings && (toolsOpen || Boolean(details))} data-settings={settings}
      data-card-drag={draggingCard}
      onDragOver={event => {
        if (settings || !event.dataTransfer.types.includes(MEDIA_DRAG_TYPE)) return;
        event.preventDefault(); event.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={event => {
        if (settings) return;
        const media = readMediaDrag(event.dataTransfer);
        if (!media) return;
        event.preventDefault(); event.stopPropagation(); setDraggingCard(false);
        const deck = event.target instanceof Element ? event.target.closest<HTMLElement>('[data-stage-deck]')?.dataset.stageDeck : null;
        const parsed = vjDeckSchema.safeParse(deck);
        const options = stageDragOptions(event.dataTransfer);
        const target = parsed.success ? parsed.data : event.dataTransfer.types.includes(STAGE_DECK_DRAG_TYPE) ? options.deck : targetDeck;
        chooseAsset(media.assetId, target, options.loop);
      }}>
      {!settings && <StageClipGrid assets={assets} config={config} mixer={mixer} path={path} lowPower={lowPower} locked={locked}
        target={selected?.kind === 'vj.launch' ? selected.deck : targetDeck} selected={previewAsset?.id} group={selected?.kind === 'vj.group' ? selected.groupId : undefined}
        deckLabel={deckLabel} chooseDeck={selectLayer}
        choose={chooseAsset} chooseGroup={id => { const group = config.groups.find(entry => entry.id === id);
          if (group) { setLibrary(true); select({ kind: 'vj.group', id, groupId: id, label: group.name });
            if (path && mixer.connected) {
              try {
                const launch = vjGroupMedia(project, path, id);
                if (!canTake && !launch.clips.length) notify('这个换场只包含屏幕分区，请在 OBS 投影设置中查看。');
                else void mixer.launchGroup(canTake ? launch : { mix: launch.mix, clips: launch.clips }, true);
              }
              catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
            }
          } }}
        save={save} importFiles={importFiles} />}
      {settings ? <VjOutputStage mixer={mixer} lowPower={lowPower} mappingPreview /> : <>
        <StageCanvas key={path ?? 'new'} still={path && previewAsset && !lowPower ? { path, asset: previewAsset } : null} mixer={mixer} deck={targetDeck} selectDeck={selectLayer} assets={assets} config={config} ratio={preview.width / preview.height}
          lowPower={lowPower} save={save} load={chooseAsset} importFiles={importFiles} />
        <div className="stage-actions">
          <Button size="sm" variant="secondary" icon={ListPlus} title="在播放头添加 OBS 混合片段" disabled={locked || !selected || !itemId || !library || songId !== itemId} onClick={() => selected && schedule({ ...selected, id: crypto.randomUUID() })}>添加混合片段</Button>
          <Button size="sm" variant="secondary" icon={ListVideo} title="在当前节目的播放头添加静音画面片段，可继续剪辑"
            disabled={locked || !library || !itemId || songId !== itemId || selected?.kind !== 'vj.launch' || !previewAsset}
            onClick={() => selected?.kind === 'vj.launch' && addPicture(selected.assetId)}>加入节目画面</Button>
          {mixer.state.manual && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => void mixer.resume()}>恢复跟歌</Button>}
        </div></>}
      {(settings || toolsOpen || details) && <aside className="stage-controls">
      {tab === 'screen' ? <><div ref={mixer.setPreviewHost} /><VjLedOutput scenes={buildObsVisualResources(inventory)}
        obsStatus={mixer.connected ? 'connected' : 'disconnected'} picture={scene} onPictureChange={setScene}
        onMapped={mixer.refreshOutputs} outputMappings={mixer.state.outputs} configuration={config} save={save}
        assets={assets} projectPath={path} initialAsset={null} preview={preview} monitor={mixer.monitor} monitorRegion={mixer.monitorRegion}
        onMonitor={mixer.setMonitor} onDragActive={mixer.setDragging} /></> : <>
          {details}
          {previewAsset?.kind === 'video' && selected?.kind === 'vj.launch' && <VjBeatControls key={previewAsset.id} assetId={previewAsset.id} configuration={config} save={save} />}
          <details><summary>整组换场</summary><VjShowGroups configuration={config} assets={assets} projectPath={path} mixer={mixer} save={save} schedule={locked ? undefined : schedule} preview={preview} /></details>
          <details><summary>混合与效果</summary><VjMixer configuration={config} assets={assets} projectPath={path} control={mixer} save={save} /></details>
          <details><summary>外部 MIDI 触发</summary>{midi}</details>
        {!mixer.connected && <p>连接本机 OBS 后可以打开投影。</p>}
        {!path && <p>先保存工程，再把素材发给 OBS。</p>}
        {mixer.connected && !mixer.state.outputs.length && <Button variant="secondary" onClick={() => changeTab('screen')}>选择舞台显示器</Button>}
      </>}
      </aside>}
    </div>
  </section>;
}

function StageLibrary({ cards, selectedId, program, library, toggle, assetFor, path, lowPower, fileOver, query, setQuery, select, setDraggingCard, addFiles }: {
  cards: VjTimelineAction[]; selectedId: string | undefined; program: ReactNode; library: boolean; toggle: (() => void) | undefined;
  assetFor: (action: VjTimelineAction) => LinkMediaAsset | undefined; path: string | null; lowPower: boolean; fileOver: boolean;
  query: string; setQuery: (query: string) => void; select: (action: VjTimelineAction) => void; setDraggingCard: (active: boolean) => void; addFiles: (files: File[]) => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const visible = cards.filter(action => action.label.toLowerCase().includes(query.trim().toLowerCase()));
  return <section className="stage-library" aria-label="OBS 混合素材">
      {toggle && <div className="stage-library-tabs" role="group" aria-label="浏览画面">
        <Button type="button" size="sm" variant="ghost" aria-pressed={library} onClick={() => !library && toggle()}>素材库</Button>
        <Button type="button" size="sm" variant="ghost" aria-pressed={!library} onClick={() => library && toggle()}>本首编排</Button>
      </div>}
      {library ? <>
      <Button variant="secondary" icon={FolderOpen} onClick={() => file.current?.click()}>导入素材</Button>
      <input hidden ref={file} type="file" accept="image/*,video/*,.mkv,.mov" multiple onChange={event => {
        addFiles(Array.from(event.currentTarget.files ?? [])); event.currentTarget.value = '';
      }} />
      <TextInput aria-label="搜索画面" placeholder="搜索画面" value={query} onChange={event => setQuery(event.currentTarget.value)} />
      <div className="stage-cards">{visible.map(action => {
        const asset = assetFor(action);
        return <button type="button" key={action.id} aria-label={action.label} aria-pressed={selectedId === action.id} draggable={action.kind === 'vj.launch'}
          onDragEnd={() => setDraggingCard(false)} onDragStart={event => { setDraggingCard(true); event.dataTransfer.effectAllowed = 'copy'; if (action.kind === 'vj.launch') setMediaDrag(event.dataTransfer, action.assetId, true); }}
          onClick={() => select(action)}><span className="stage-tile-picture">{!lowPower && path && asset
            ? <AssetThumbnail asset={asset} projectPath={path} /> : <MonitorPlay />}</span>
          <span className="stage-tile-name">{action.kind === 'vj.group' ? <Layers /> : asset?.kind === 'image' ? <ImageIcon /> : <Film />}{action.label}</span></button>; })}</div>
      {fileOver ? <p role="status">松开以导入素材</p> : !visible.length && <p role="status">{cards.length ? '没有匹配的画面，换个名称搜索。' : '从文件夹拖入视频或图片，或点「导入素材」。'}</p>}
      </> : program}
    </section>;
}
