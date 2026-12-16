import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Monitor, Pause, Play, RefreshCw } from 'lucide-react';
import type { LinkMediaAsset } from '@tb/schema';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, IconButton, Select, Switch } from '../ui';
import { usePreviewMediaLifecycle } from './usePreviewMediaLifecycle';
import { MEDIA_DRAG_TYPE, readMediaDrag } from './resource-library-model';
import type { useVjMixer } from './VjMixer';

type Mixer = ReturnType<typeof useVjMixer>;

export type VjStageProps = { asset: LinkMediaAsset | null; assets: readonly LinkMediaAsset[]; projectPath: string | null; mixer: Mixer };

export function VjPreviewStage({ asset, assets, projectPath, mixer, lowPower }: VjStageProps & { lowPower: boolean }): JSX.Element {
  const [loop, setLoop] = useState(true);
  return <section className="vj-stage-panel" aria-label="VJ 素材预览">
    <div className="vj-source-preview-host" ref={mixer.setPreviewHost} />
    <header><span>素材预览</span><small title={asset?.name}>{asset?.name}</small></header>
    <div className="vj-stage-picture">
      {lowPower ? <p>低功耗模式暂停预览</p> : asset && projectPath && asset.kind !== 'audio'
        ? <VjAssetPreview key={JSON.stringify([projectPath, asset.id, asset.sha256, asset.relativePath])} asset={asset} path={projectPath} />
        : <p>从素材库选择视频或图片</p>}
    </div>
    <div className="vj-deck-launchers">{(['A', 'B'] as const).map(deck => <Button key={deck} size="sm" variant="secondary" icon={Play}
      disabled={mixer.busy || !mixer.connected || !projectPath}
      onDragOver={event => { if (projectPath && event.dataTransfer.types.includes(MEDIA_DRAG_TYPE)) event.preventDefault(); }}
      onDrop={event => {
        event.preventDefault();
        const entry = readMediaDrag(event.dataTransfer);
        const dragged = entry && assets.find(candidate => candidate.id === entry.assetId);
        if (dragged && projectPath) void mixer.launch(deck, dragged, projectPath, loop);
      }}
      onClick={() => { if (asset && projectPath) void mixer.launch(deck, asset, projectPath, loop); }}>触发 {deck}</Button>)}</div>
    <Switch label="视频循环" checked={loop} onChange={event => setLoop(event.currentTarget.checked)} />
  </section>;
}

export function VjAssetPreview({ asset, path, audition = false }: { asset: LinkMediaAsset; path: string; audition?: boolean }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [compat, setCompat] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  usePreviewMediaLifecycle(video, url);
  const { relativePath, sha256, kind } = asset;
  useEffect(() => {
    let active = true;
    const request = compat ? desktop.ensureMediaPreviewUrl({ projectPath: path, relativePath, sha256, kind })
      : desktop.resolveMediaAssetUrl({ projectPath: path, relativePath });
    void request.then(value => { if (active) setUrl(value); }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : String(failure));
    });
    return () => { active = false; };
  }, [compat, path, relativePath, sha256, kind]);
  const fail = () => setError('无法预览此素材，请检查素材文件');
  const prepareCompatible = () => {
    if (compat) { fail(); return; }
    setUrl(null); setError(''); setCompat(true);
  };
  if (error) return <div className="vj-preview-message"><p role="alert">{error}</p>
    {!compat && kind === 'video' && <Button size="sm" variant="secondary" onClick={prepareCompatible}>生成兼容预览</Button>}
  </div>;
  if (!url) return <p role="status">{compat ? '正在准备兼容预览…' : '正在读取素材…'}</p>;
  return kind === 'image' ? <img src={url} alt={asset.name} onError={fail} />
    : <video key={url} aria-label={asset.name} ref={video} src={url} autoPlay={audition} muted playsInline controls preload="auto"
      onLoadedData={event => { if (!event.currentTarget.videoWidth || !event.currentTarget.videoHeight) prepareCompatible(); }}
      onError={event => { if (event.currentTarget.error?.code === 4 || event.currentTarget.error?.code === 3) prepareCompatible(); else fail(); }} />;
}

export function VjOutputStage({ mixer, lowPower, followControl, mappingPreview = false }: { mixer: Mixer; lowPower: boolean; followControl?: ReactNode; mappingPreview?: boolean }): JSX.Element {
  const [frame, setFrame] = useState<{ key: string; url: string | null }>();
  const [error, setError] = useState('');
  const [restart, setRestart] = useState(0);
  const { A, B, mix, outputs } = mixer.state;
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(!document.hidden);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);
  const screens = mappingPreview ? outputs : outputs.filter(output => output.confirmed);
  const display = screens.find(entry => entry.index === mixer.monitor) ?? (mixer.monitor === null && screens.length === 1 && screens[0]?.confirmed ? screens[0] : undefined);
  const index = display?.index ?? null;
  const regionId = display?.regions?.find(entry => entry.id === mixer.monitorRegion)?.id;
  const target = index === null ? '' : regionId ? `${index}:${regionId}` : String(index);
  const ready = mixer.connected && index !== null;
  const running = ready && !lowPower && !paused && visible;
  useEffect(() => {
    if (!running || index === null) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const read = async (): Promise<void> => {
      try {
        const started = performance.now();
        const next = await desktop.readVjFrame(regionId ? { monitorIndex: index, regionId } : index);
        if (!active) return;
        setFrame({ key: target, url: next });
        const elapsed = performance.now() - started;
        timer = setTimeout(() => void read(), Math.max(100 - elapsed, elapsed));
      } catch (failure) {
        if (active) setError(failure instanceof Error ? failure.message : String(failure));
      }
    };
    void read();
    return () => { active = false; clearTimeout(timer); };
  }, [running, restart, target, index, regionId]);
  const url = ready && !lowPower && frame?.key === target ? frame.url : null;
  const waiting = !mixer.connected ? '连接 OBS 后可监看' : !screens.length ? '尚未确认舞台屏，请在屏幕设置中识别显示器'
    : !display ? '请选择要监看的舞台屏' : lowPower ? '低功耗模式暂停监看' : paused ? '监看已暂停' : '正在读取舞台屏画面…';
  return <section className="vj-stage-panel" aria-label="VJ 大屏监看">
    <header><span>{mappingPreview ? '屏幕布局预览' : '大屏信号监看'}{display && ' · ' + display.label}</span>{followControl}
      {ready && !lowPower && <IconButton size="sm" icon={paused ? Play : Pause} label={paused ? '继续监看' : '暂停监看'} onClick={() => setPaused(value => !value)} />}
      {error && ready && <IconButton size="sm" label="重新读取大屏画面" icon={RefreshCw}
      onClick={() => { setError(''); setRestart(value => value + 1); }} />}</header>
    {screens.length > 0 && <Select aria-label="大屏监看来源" value={target} onChange={event => {
      const [nextIndex, nextRegion] = event.currentTarget.value.split(':');
      setError(''); mixer.setMonitor(nextIndex ? Number(nextIndex) : null, nextRegion ?? null);
    }}>
      <option value="" disabled>选择舞台屏</option>
      {screens.map(output => <optgroup key={output.index} label={output.label}>
        <option value={output.index}>整个显示器</option>
        {output.regions?.map(region => <option key={region.id} value={`${output.index}:${region.id}`}>{region.name}</option>)}
      </optgroup>)}
    </Select>}
    <div className="vj-stage-picture vj-output-picture">{url ? <img src={url} alt={regionId ? 'VJ 区域输出' : 'VJ 显示器输出'} />
      : <p><Monitor />{waiting}</p>}
      <div className="vj-output-layout-host" ref={mixer.setOutputHost} />
    </div>
    {error && running && <p role="alert" className="device-error">{error}</p>}
    {mixer.launchPending && <p role="status">正在切换画面…</p>}
    {(mixer.state.cueFault || mixer.error) && <p role="alert" className="device-error">{mixer.error ?? mixer.state.cueFault}</p>}
    <div className="vj-output-strip"><div className="vj-crossfader"><span title={A ?? '图层 A 为空'}>A</span><input type="range" aria-label="VJ 交叉推子" min={0} max={100} value={Math.round(mix.crossfade * 100)}
      disabled={!display?.confirmed} onChange={event => void mixer.mix({ ...mix, layered: undefined, crossfade: event.currentTarget.valueAsNumber / 100 })} /><span title={B ?? '图层 B 为空'}>B</span></div>
    <Switch label="大屏黑场" disabled={!display?.confirmed} checked={mix.blackout} onChange={event => void mixer.blackout(event.currentTarget.checked)} /></div>
  </section>;
}
