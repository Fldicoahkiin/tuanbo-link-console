import { useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Plus, RefreshCw } from 'lucide-react';
import { obsOutputSceneName, setVjConfigurationCommand, type LinkObsInventory, type LinkObsSnapshot, type VjTimelineAction } from '@tb/core/link';
import { DEFAULT_VJ_CONFIGURATION, type LinkMediaAsset, type LinkCue, type MtcFrameRate, type VjConfiguration } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { Button, Disclosure, Field, IconButton, Select, TextInput } from '../ui';
import { OBS_DRAG_TYPE, type ObsResource } from './resource-library-model';
import { VjLedOutput } from './VjLedOutput';
import { spoutReceiverScenes } from './vj-spout-scenes';
import { VjCueList } from './VjCueList';
import { VjMixer, type useVjMixer } from './VjMixer';
import { VjTriggerMatrix, type VjTriggerOptions } from './VjTriggerMatrix';
import { VjShowGroups } from './VjShowGroups';
import './vj-resource-panel.css';

const views = { media: '素材', matrix: '触发矩阵', groups: '整组换场', mixer: '混合与效果', live: '直播场景', midi: 'MIDI 触发', led: 'LED 输出' } as const;
type VjView = keyof typeof views;

export type VjWorkspace = {
  inspectorHost: HTMLDivElement | null;
  mixer: ReturnType<typeof useVjMixer>;
  schedule: ((action: VjTimelineAction) => boolean) | undefined;
  cues: readonly LinkCue[]; frameRate: MtcFrameRate; onSelectCue: (id: string) => void; onTool: () => void;
};

type LiveInputProps = {
  inventory: LinkObsInventory | null;
  scenes: ObsResource[];
  obsStatus: LinkObsSnapshot['status'];
  hasProgram: boolean;
  onRefresh: () => void;
  onAddScene: (scene: ObsResource) => boolean;
};

export function VjResourcePanel({ children, midiTrigger, workspace, asset, addMaterial, assetMissing, matrix, ...props }: LiveInputProps & {
  children: ReactNode; midiTrigger: ReactNode; workspace: VjWorkspace; asset: LinkMediaAsset | null;
  matrix: Pick<React.ComponentProps<typeof VjTriggerMatrix>, 'assets' | 'missing' | 'projectPath' | 'preview'>;
  addMaterial: (id: string, count: number, stillDurationMs?: number) => void; assetMissing: boolean;
}): JSX.Element {
  const [view, setView] = useState<VjView>('media');
  const [outputAsset, setOutputAsset] = useState<LinkMediaAsset | null>(null);
  const [triggerOptions, setTriggerOptions] = useState<VjTriggerOptions>({ loop: true, take: true });
  const [sceneName, setSceneName] = useState('');
  const [ledScene, setLedScene] = useState<string | null>(null);
  const configuration = useDocumentStore(state => state.project?.vj ?? DEFAULT_VJ_CONFIGURATION);
  const execute = useDocumentStore(state => state.execute);
  const [error, setError] = useState('');
  const canvas = props.inventory?.videoSettings;
  const preview = { width: canvas?.baseWidth ?? 1920, height: canvas?.baseHeight ?? 1080, live: workspace.mixer.connected };
  const save = (next: VjConfiguration): boolean => {
    try { execute(setVjConfigurationCommand(next)); setError(''); return true; }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); return false; }
  };
  const available = useMemo(() => props.obsStatus === 'connected'
    ? props.scenes.filter(scene => obsOutputSceneName(scene.name) === scene.name) : [], [props.scenes, props.obsStatus]);
  const selected = available.find(scene => scene.name === sceneName);
  const properties = view === 'matrix' ? <VjTriggerMatrix {...matrix} selected={asset} schedule={workspace.schedule} mixer={workspace.mixer}
    options={triggerOptions} onOptions={setTriggerOptions} configuration={configuration} save={save} />
    : view === 'groups' ? <VjShowGroups configuration={configuration} assets={matrix.assets} projectPath={matrix.projectPath}
      mixer={workspace.mixer} save={save} schedule={workspace.schedule} preview={preview} />
    : view === 'mixer' ? <VjMixer control={workspace.mixer} configuration={configuration} save={save}
      assets={matrix.assets} projectPath={matrix.projectPath} /> : view === 'midi' ? midiTrigger : view === 'led'
    ? <VjLedOutput obsStatus={props.obsStatus} scenes={available} picture={ledScene} onPictureChange={setLedScene}
      outputMappings={workspace.mixer.state.outputs} onMapped={workspace.mixer.refreshOutputs} configuration={configuration} save={save}
      assets={matrix.assets} projectPath={matrix.projectPath} initialAsset={outputAsset}
      preview={{ ...preview, host: workspace.mixer.previewHost, outputHost: workspace.mixer.outputHost }}
      monitor={workspace.mixer.monitor} monitorRegion={workspace.mixer.monitorRegion} onMonitor={workspace.mixer.setMonitor} onDragActive={workspace.mixer.setDragging} />
    : view === 'live' ? <VjLiveProperties selected={selected} {...props} />
    : asset && asset.kind !== 'audio' ? <VjMaterialProperties key={asset.id} asset={asset} missing={assetMissing}
      hasProgram={props.hasProgram} addMaterial={addMaterial} openMatrix={() => setView('matrix')}
      openCanvas={() => { setOutputAsset(asset); setView('led'); }} />
      : <p className="vj-note">选素材在左侧预览。用「触发矩阵」播放到 VJ 大屏。</p>;
  return <section className="vj-resource-panel" aria-label="VJ">
    <div className="vj-view-picker" role="group" aria-label="VJ 工具">
      {(Object.keys(views) as VjView[]).map(id => <Button key={id} type="button" variant="ghost" size="sm"
        aria-pressed={view === id} onClick={() => { if (view !== id) setOutputAsset(null); setView(id); workspace.onTool(); }}>{views[id]}</Button>)}
    </div>
    {view === 'media' || view === 'led' ? children : view === 'live' ? <VjScenePicker {...props} scenes={available} selected={selected}
      onSelect={name => { setSceneName(name); workspace.onTool(); }} />
      : view === 'midi' || view === 'matrix' ? <VjCueList mode={view === 'matrix' ? 'internal' : 'midi'}
        cues={workspace.cues} frameRate={workspace.frameRate} onSelect={workspace.onSelectCue} /> : null}
    {workspace.inspectorHost && createPortal(<div className="vj-tool-content">{properties}{error && <p role="alert" className="device-error">{error}</p>}</div>, workspace.inspectorHost)}
  </section>;
}

function VjMaterialProperties({ asset, missing, hasProgram, addMaterial, openMatrix, openCanvas }: {
  asset: LinkMediaAsset; missing: boolean; hasProgram: boolean; addMaterial: (id: string, count: number, stillDurationMs?: number) => void;
  openMatrix: () => void; openCanvas: () => void;
}): JSX.Element {
  const [repeat, setRepeat] = useState('1');
  const maxStillMs = Math.min(asset.durationMs ?? 3_600_000, 3_600_000);
  const minStillMs = Math.min(100, maxStillMs);
  const [seconds, setSeconds] = useState(() => String(Math.min(5_000, maxStillMs) / 1_000));
  const video = asset.kind === 'video';
  const count = video ? Number(repeat) : 1;
  const stillDurationMs = Math.round(Number(seconds) * 1_000);
  const valid = video ? Number.isInteger(count) && count >= 1 && count <= 64 : stillDurationMs >= minStillMs && stillDurationMs <= maxStillMs;
  return <div className="vj-live-input">
    <strong>{asset.name}</strong>
    {asset.width && asset.height ? <p className="vj-note">{asset.width} × {asset.height}</p> : null}
    {missing && <p className="device-error">文件缺失，请先找回工程素材。</p>}
    <Button size="sm" variant="secondary" onClick={openMatrix}>打开大屏触发矩阵</Button>
    <Button size="sm" variant="secondary" disabled={missing} onClick={openCanvas}>调整大屏素材画布</Button>
    {!hasProgram && <p className="vj-note">选择节目后即可把素材加入时间线。</p>}
    {video ? <Field stacked label="播放次数" help="连续生成静音片段，每次从头播放。">
      {field => <TextInput {...field} type="number" min={1} max={64} step={1} value={repeat} onChange={event => setRepeat(event.currentTarget.value)} />}
    </Field> : <Field stacked label="停留时长（秒）">
      {field => <TextInput {...field} type="number" min={minStillMs / 1_000} max={maxStillMs / 1_000} step="any" value={seconds} onChange={event => setSeconds(event.currentTarget.value)} />}
    </Field>}
    <Button variant="primary" size="sm" icon={Plus} disabled={!hasProgram || missing || !valid}
      onClick={() => addMaterial(asset.id, count, video ? undefined : stillDurationMs)}>添加到直播时间线</Button>
  </div>;
}

function VjScenePicker({ inventory, scenes, obsStatus, onRefresh, selected, onSelect, hasProgram }: LiveInputProps & {
  selected: ObsResource | undefined; onSelect: (name: string) => void;
}): JSX.Element {
  const withSpout = useMemo(() => spoutReceiverScenes(inventory), [inventory]);
  const spoutScenes = scenes.filter(scene => withSpout.has(scene.name));
  const otherScenes = scenes.filter(scene => !withSpout.has(scene.name));
  const options = (items: ObsResource[]) => items.map(scene => <option key={scene.id} value={scene.name}>{scene.name}</option>);
  return <div className="vj-live-input">
    <Field stacked label="接收 VJ 的 OBS 场景">{field => <div className="vj-live-select">
      <Select {...field} value={selected?.name ?? ''} disabled={!scenes.length} onChange={event => onSelect(event.currentTarget.value)}>
        <option value="">选择场景</option>
        {spoutScenes.length > 0 && <optgroup label="含 Spout2 Capture">{options(spoutScenes)}</optgroup>}
        {otherScenes.length > 0 && <optgroup label="其他场景">{options(otherScenes)}</optgroup>}
      </Select>
      <IconButton type="button" size="sm" label="刷新 OBS 场景" icon={RefreshCw} disabled={obsStatus !== 'connected'} onClick={onRefresh} />
    </div>}</Field>
    {selected && hasProgram && <div className="vj-scene-drag" draggable onDragStart={event => {
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData(OBS_DRAG_TYPE, JSON.stringify(selected));
    }}>拖入时间线</div>}
  </div>;
}

function VjLiveProperties({ selected, obsStatus, hasProgram, onAddScene }: Pick<LiveInputProps, 'obsStatus' | 'hasProgram' | 'onAddScene'> & { selected: ObsResource | undefined }): JSX.Element {
  return <div className="vj-live-input">
    <p className="vj-note">中央画布显示直播输出。添加场景后，在节目时间线上安排它何时进入直播。</p>
    <Button type="button" variant="secondary" size="sm" icon={Plus} disabled={!hasProgram || !selected}
      onClick={() => { if (selected) onAddScene(selected); }}>在播放头添加场景</Button>
    {obsStatus !== 'connected' ? <p className="vj-note">到设备设置连接 OBS，再刷新场景。</p>
      : !selected ? <p className="vj-note">请选择接收 VJ 的 OBS 场景。新建场景后点刷新。</p>
      : !hasProgram ? <p className="vj-note">先选择节目，再添加场景。</p> : null}
    <Disclosure title="怎样连接 Resolume">
      <ol><li>在 Resolume 的 Output 菜单开启 Spout 输出。</li>
        <li>在同一台电脑安装与 OBS 版本匹配的 Spout2 插件，在场景里添加 Spout2 Capture，选择 Resolume 的发送端。</li>
        <li>在 OBS 预览中确认画面，再回到这里刷新并选择该场景。</li></ol>
    </Disclosure>
  </div>;
}
