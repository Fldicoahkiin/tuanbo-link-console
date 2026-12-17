import { useEffect, useState } from 'react';
import { MonitorPlay, RefreshCw } from 'lucide-react';
import type { LinkMediaAsset, LinkObsSnapshot, ObsProjectorDisplays, VjConfiguration, VjDeckState } from '@tb/schema';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Field, Select } from '../ui';
import type { ObsResource } from './resource-library-model';
import { VjOutputMapping } from './VjOutputMapping';
import type { VjCanvasPreview } from './VjSourceLook';

type PictureSelection = { picture: string | null; onPictureChange: (scene: string | null) => void };
export function VjLedOutput({ obsStatus, scenes, onMapped, outputMappings, configuration, save, assets, projectPath, initialAsset, preview, monitor, monitorRegion, onMonitor, onDragActive, ...picture }: {
  obsStatus: LinkObsSnapshot['status']; scenes: readonly ObsResource[]; onMapped: (index: number, regionId?: string) => Promise<void>;
  outputMappings: VjDeckState['outputs'];
  assets: readonly LinkMediaAsset[]; projectPath: string | null; initialAsset: LinkMediaAsset | null;
  preview: VjCanvasPreview;
  monitor: number | null; monitorRegion: string | null; onMonitor: (index: number) => void;
  onDragActive: (active: boolean) => void;
  configuration: VjConfiguration; save: (next: VjConfiguration) => boolean;
} & PictureSelection): JSX.Element {
  const [mode, setMode] = useState<'internal' | 'scene'>('internal');
  return <div className="vj-live-input">
    <Field stacked label="OBS 投影来源">{field => <Select {...field} value={mode} onChange={event => setMode(event.currentTarget.value === 'scene' ? 'scene' : 'internal')}>
      <option value="internal">OBS 混合画面</option><option value="scene">已有 OBS 场景</option>
    </Select>}</Field>
    {obsStatus === 'connected' ? mode === 'internal' ? <VjOutputMapping onMapped={onMapped} outputs={outputMappings} configuration={configuration}
      save={save} assets={assets} projectPath={projectPath} initialAsset={initialAsset} preview={preview}
      monitorIndex={monitor} monitorRegion={monitorRegion} onMonitor={onMonitor} onDragActive={onDragActive} /> : <Projector scenes={scenes} {...picture} />
      : <p className="vj-note">连接 OBS 后，可选择投影显示器和画面。</p>}
    <details><summary>怎样连接投影显示器</summary>
      <p>把 LED 处理器接到 OBS 电脑的视频输出，在 Windows 显示设置中选择「扩展」，再选处理器对应的显示器。多块屏分别设定取景范围。</p>
    </details>
  </div>;
}

function Projector({ scenes, picture, onPictureChange }: { scenes: readonly ObsResource[] } & PictureSelection): JSX.Element {
  const [revision, setRevision] = useState(0);
  const [displays, setDisplays] = useState<ObsProjectorDisplays | null>(null);
  const [monitorIndex, setMonitorIndex] = useState('');
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const [receipt, setReceipt] = useState('');
  useEffect(() => {
    let active = true;
    void desktop.readObsProjectorDisplays().then(result => {
      if (active) setDisplays(result);
    }).catch((reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : String(reason));
    });
    return () => { active = false; };
  }, [revision]);
  const refresh = (): void => {
    setDisplays(null);
    setMonitorIndex('');
    setError('');
    setReceipt('');
    setRevision(value => value + 1);
  };
  const selected = displays?.monitors.find(monitor => String(monitor.monitorIndex) === monitorIndex);
  const scene = scenes.find(candidate => candidate.name === picture);
  const open = async (): Promise<void> => {
    if (!selected || !displays || !scene || opening) return;
    setOpening(true);
    setError('');
    setReceipt('');
    try {
      await desktop.openObsProjector({ connection: displays.connection, monitor: selected, sceneName: scene.name });
      setReceipt(`OBS 已接受投影请求。请在 ${selected.monitorName} 确认「${scene.name}」画面。`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setOpening(false);
    }
  };
  return <>
    <Field stacked label="OBS 投影场景">{field => <Select {...field} value={scene?.name ?? ''} disabled={opening || !scenes.length}
      onChange={event => { onPictureChange(event.currentTarget.value || null); setReceipt(''); setError(''); }}>
      <option value="">{!scenes.length ? '请先在 OBS 添加大屏场景' : picture && !scene ? '所选场景已移除，请重选' : '选择给大屏用的场景'}</option>
      {scenes.map(source => <option key={source.id} value={source.name}>{source.name}</option>)}
    </Select>}</Field>
    <Field stacked label="LED 显示器">{field => <Select {...field} value={monitorIndex} disabled={!displays?.monitors.length || opening}
      onChange={event => { setMonitorIndex(event.currentTarget.value); setReceipt(''); setError(''); }}>
      <option value="">{displays?.monitors.length === 0 ? 'OBS 没有读到显示器' : '选择大屏对应的显示器'}</option>
      {displays?.monitors.map(monitor => <option key={monitor.monitorIndex} value={monitor.monitorIndex}>
        {monitor.monitorName} · {monitor.monitorWidth} × {monitor.monitorHeight}
      </option>)}
    </Select>}</Field>
    <Button variant="secondary" size="sm" icon={RefreshCw} disabled={opening} onClick={refresh}>刷新显示器</Button>
    <Button variant="primary" size="sm" icon={MonitorPlay} disabled={!selected || !scene} loading={opening} onClick={() => void open()}>投影到所选显示器</Button>
    {!displays && !error ? <p role="status">正在读取 OBS 显示器…</p> : null}
    {error ? <p className="device-error" role="alert">{error}</p> : null}
    {receipt ? <p role="status">{receipt} 关闭时，在投影上右键选择关闭。</p> : null}
  </>;
}
