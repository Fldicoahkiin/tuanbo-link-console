import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { Maximize, RotateCcw, SlidersHorizontal, Play, Pause } from 'lucide-react';
import { DEFAULT_VJ_CONFIGURATION, type LinkMediaAsset, type VjConfiguration, type VjDeck, type VjEffect, type VjMix } from '@tb/schema';
import { vjFaderWeight, vjLayerOrder, vjLayerSettings, withVjLayerSettings } from '@tb/core/link';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { AssetThumbnail } from './AssetThumbnail';
import { Button, IconButton } from '../ui';
import { ownKeys } from '../keys/key-owner';
import { chordOf } from '../keys/key-chord';
import { animationFrames } from './drag-preview';
import { LiveFrameLoop } from './obs-live-frames';
import type { useVjMixer } from './VjMixer';
import { MEDIA_DRAG_TYPE, readMediaDrag } from './resource-library-model';
import { STAGE_DECK_DRAG_TYPE, stageDragOptions } from './stage-file-drop';

type Mixer = ReturnType<typeof useVjMixer>;
type Placement = NonNullable<VjEffect['placement']>;
const centered: Placement = { x: 0, y: 0, scale: 100 };
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
type Props = {
  still: { path: string; asset: LinkMediaAsset } | null;
  mixer: Mixer; deck: VjDeck; selectDeck: (deck: VjDeck) => void; assets: LinkMediaAsset[]; config: VjConfiguration; ratio: number; lowPower: boolean;
  save: (next: VjConfiguration) => boolean; load: (assetId: string, deck: VjDeck, loop: boolean) => void;
  importFiles: (files: File[], place: (id: string) => void) => void;
};

function MixPicture({ active, lowPower }: { active: boolean; lowPower: boolean }) {
  const surface = useRef<HTMLCanvasElement>(null);
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(!document.hidden);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const changed = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  }, []);
  useEffect(() => {
    if (!active || !visible) return;
    let cancelled = false;
    const image = new Image();
    const ctx = surface.current?.getContext('2d', { alpha: false });
    const loop = new LiveFrameLoop({
      fetch: async () => {
        const url = await desktop.readVjFrame(null);
        if (cancelled || !url) return false;
        image.src = url;
        await image.decode();
        return true;
      },
      draw: ready => {
        const canvas = surface.current;
        if (!ready || !canvas || !ctx) return;
        if (canvas.width !== image.naturalWidth || canvas.height !== image.naturalHeight) {
          canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
        }
        ctx.drawImage(image, 0, 0);
      },
      editingCanvas: () => false,
      failed: reason => setError(reason instanceof Error ? reason.message : String(reason))
    }, lowPower ? { frames: animationFrames, now: () => performance.now(), timelineMoving: () => true } : undefined);
    setError(''); loop.start();
    return () => { cancelled = true; loop.stop(); };
  }, [active, lowPower, visible, attempt]);
  return <><canvas ref={surface} aria-label="最终混合画面" hidden={!active} />
    {active && error && <div className="stage-canvas-message" role="alert">{error}
      <Button size="sm" onClick={() => setAttempt(value => value + 1)}>重新读取画面</Button></div>}</>;
}

export function StageCanvas({ still, mixer, deck, selectDeck, assets, config, ratio, lowPower, save, load, importFiles }: Props) {
  const surface = useRef<HTMLDivElement>(null);
  const grab = useRef<{ layer: VjDeck; pointer: number; initialSettings: VjEffect; startX: number; startY: number; initial: Placement; corner: string | undefined; width: number; height: number } | null>(null);
  const draft = useRef<VjEffect | null>(null);
  const sliding = useRef(false);
  const [editing, setEditing] = useState<VjEffect | null>(null);
  const [over, setOver] = useState(false);
  const mix = mixer.connected ? mixer.state.mix : config.mix;
  const properties = editing ?? vjLayerSettings(mix, deck) ?? DEFAULT_VJ_CONFIGURATION.mix.A;
  const placement = properties.placement ?? centered;
  const lastSavedMix = useRef(config.mix);
  const control = useRef(mixer);
  control.current = mixer;
  useEffect(() => {
    const changed = JSON.stringify(lastSavedMix.current) !== JSON.stringify(config.mix);
    lastSavedMix.current = config.mix;
    if (changed && control.current.connected && JSON.stringify(config.mix) !== JSON.stringify(control.current.state.mix)) void control.current.mix(config.mix);
  }, [config.mix]);
  const { A, B, loaded } = mixer.state;
  const titleFor = (layer: VjDeck) => loaded?.find(entry => entry.deck === layer)?.label ?? (layer === 'A' ? A : layer === 'B' ? B : null);
  const label = titleFor(deck);
  const active = mixer.connected && Boolean(A || B || loaded?.length);
  const offline = !mixer.connected && still;
  const assetFor = (title: string | null) => assets.find(entry => entry.name === title || entry.relativePath.split(/[\\/]/).pop() === title);
  const asset = assetFor(label);
  const fit = (source: LinkMediaAsset | undefined) => {
    const aspect = source?.width && source.height ? source.width / source.height : ratio;
    return { w: Math.min(1, aspect / ratio), h: Math.min(1, ratio / aspect) };
  };
  const readyToEdit = mixer.connected && active && !mixer.state.song && !mixer.state.outputs.some(s => s.confirmed);
  useEffect(() => {
    if (readyToEdit) void control.current.canvasTransport('prepare');
  }, [readyToEdit]);
  const send = (value: VjEffect, finish: boolean, target = deck) => {
    draft.current = value;
    const next: VjMix = withVjLayerSettings(mix, target, value);
    setEditing(finish ? null : value);
    if (finish) { draft.current = null; save({ ...config, mix: next }); }
    void mixer.mix(next);
  };
  const finish = () => {
    const target = grab.current?.layer ?? deck;
    sliding.current = false; grab.current = null;
    if (draft.current) send(draft.current, true, target);
  };
  const down = (event: PointerEvent<HTMLElement>, layer: VjDeck, initial: Placement) => {
    if (!surface.current || event.button !== 0) return;
    const { width, height } = surface.current.getBoundingClientRect();
    const corner = event.target instanceof HTMLElement ? event.target.dataset.corner : undefined;
    event.currentTarget.focus({ preventScroll: true });
    const initialSettings = vjLayerSettings(mix, layer);
    if (!initialSettings) return;
    grab.current = { layer, pointer: event.pointerId, initialSettings, startX: event.clientX, startY: event.clientY, initial, corner, width, height };
    event.currentTarget.setPointerCapture(event.pointerId); event.preventDefault();
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    const drag = grab.current;
    if (!drag || event.pointerId !== drag.pointer) return;
    const dx = (event.clientX - drag.startX) * 100 / drag.width;
    const dy = (event.clientY - drag.startY) * 100 / drag.height;
    const { initial, corner } = drag;
    const { w: fitW, h: fitH } = fit(assetFor(titleFor(drag.layer)));
    const scale = corner ? clamp(initial.scale + ((corner.endsWith('w') ? -dx : dx) / fitW + (corner.startsWith('n') ? -dy : dy) / fitH), 5, 400) : initial.scale;
    const next = corner ? { ...initial, scale } : { ...initial, x: clamp(initial.x + dx, -100, 100), y: clamp(initial.y + dy, -100, 100) };
    send({ ...drag.initialSettings, placement: next }, false, drag.layer);
  };
  return <>
    <section className="stage-composition" aria-label="OBS 混合画布" data-over={over}
      onDragOver={event => { if (!event.dataTransfer.types.some(type => type === 'Files' || type === MEDIA_DRAG_TYPE)) return;
        event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'copy'; setOver(true); }}
      onDragLeave={event => { if (!event.currentTarget.contains(event.relatedTarget instanceof Node ? event.relatedTarget : null)) setOver(false); }}
      onDrop={event => {
        event.preventDefault(); event.stopPropagation(); setOver(false);
        const media = readMediaDrag(event.dataTransfer);
        const options = stageDragOptions(event.dataTransfer);
        const target = event.dataTransfer.types.includes(STAGE_DECK_DRAG_TYPE) ? options.deck : deck;
        if (media) load(media.assetId, target, options.loop);
        else if (event.dataTransfer.files.length) {
          const decks = [target, ...vjLayerOrder(mix).filter(layer => layer !== target && !titleFor(layer))];
          let next = 0;
          importFiles(Array.from(event.dataTransfer.files), id => { const layer = decks[next++]; if (layer) load(id, layer, true); });
        }
      }}>
      <header><strong>{offline ? '素材缩略图 · 未连接 OBS' : '混合画布'}</strong><Button size="sm" variant="ghost" icon={mixer.state.canvasPlaying ? Pause : Play}
        disabled={!vjLayerOrder(mix).some(layer => titleFor(layer) && assetFor(titleFor(layer))?.kind !== 'image') ||
          !mixer.connected || mixer.busy || mixer.launchPending || Boolean(mixer.state.song && !mixer.state.manual)}
        onClick={() => void mixer.canvasTransport(mixer.state.canvasPlaying ? 'pause' : 'play')}>{mixer.state.canvasPlaying ? '暂停预览' : '播放预览'}</Button></header>
      <div className="stage-canvas-viewport"><div ref={surface} className="stage-canvas-frame" style={{ '--stage-aspect': ratio } as CSSProperties}>
        <MixPicture active={mixer.connected && active} lowPower={lowPower} />
        {offline && <span className="stage-still"><AssetThumbnail key={offline.asset.id} asset={offline.asset} projectPath={offline.path} /></span>}
        {!active && !offline && <p className="stage-canvas-message">{mixer.connected ? '从素材库或文件夹拖入视频、图片' : '连接本机 OBS 后即可预览混合画面'}</p>}
        {active && vjLayerOrder(mix).map(layer => {
          const title = titleFor(layer);
          if (!title) return null;
          const selected = deck === layer;
          const rect = selected ? placement : vjLayerSettings(mix, layer)?.placement ?? centered;
          const { w, h } = fit(assetFor(title));
          return <div key={layer} role="group" aria-label={'移动图层 ' + layer} className="stage-selection" data-selected={selected}
            tabIndex={0} aria-keyshortcuts="Delete" title="选中后按 Delete 移出画布" {...ownKeys('Delete')}
            onFocus={() => { if (!selected) selectDeck(layer); }}
            onKeyDown={event => {
              if (chordOf(event) !== 'Delete') return;
              event.preventDefault();
              if (selected && !event.repeat && !grab.current) void mixer.eject(layer);
            }}
            data-invisible={(vjLayerSettings(mix, layer)?.level ?? 0) * vjFaderWeight(layer, mix) === 0}
            style={{ left: (50 + rect.x) + '%', top: (50 + rect.y) + '%', width: (w * rect.scale) + '%', height: (h * rect.scale) + '%' }}
            onPointerDown={event => down(event, layer, rect)} onPointerMove={move} onPointerUp={finish} onLostPointerCapture={finish}>
            {selected && ['nw', 'ne', 'sw', 'se'].map(corner => <i key={corner} data-corner={corner} />)}</div>;
        })}
      </div></div>
      {(mixer.error || mixer.state.cueFault) && <p className="device-error" role="alert">{mixer.error ?? mixer.state.cueFault}</p>}
    </section>
    <aside className="stage-channel" aria-label="图层属性"><header><SlidersHorizontal />图层属性</header>
      <div className="stage-channel-body"><strong>{deck} · {asset?.name ?? label ?? '空图层'}</strong>
        <div className="stage-property"><Maximize />变换<IconButton size="sm" icon={RotateCcw} label="重置位置和缩放" disabled={!label} onClick={() => send({ ...properties, placement: centered }, true)} /></div>
        {(['x', 'y', 'scale', 'level'] as const).map((key, index) => {
          const value = key === 'level' ? properties.level * 100 : placement[key];
          const name = ['水平位置', '垂直位置', '缩放', '不透明度'][index];
          return <label className="stage-range" key={key}>{name}<output>{Math.round(value)}%</output>
            <input type="range" aria-label={name} onPointerDown={() => { sliding.current = true; }} min={key === 'scale' ? 5 : key === 'level' ? 0 : -100} max={key === 'scale' ? 400 : 100} value={value} disabled={!label}
              onChange={event => { const n = event.currentTarget.valueAsNumber; send(key === 'level' ? { ...properties, level: n / 100 } : { ...properties, placement: { ...placement, [key]: n } }, !sliding.current); }}
              onPointerUp={finish} onPointerCancel={finish} onBlur={finish} /></label>;
        })}
      </div></aside>
  </>;
}
