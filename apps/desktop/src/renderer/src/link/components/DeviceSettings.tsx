import { useState, type ReactNode } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import type { LinkObsInventory } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';
import { useIntegrationStore } from '../stores/integration-store';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { useMa2ModeStore, type Ma2EditorTransport } from '../stores/ma2-mode-store';
import { legacyAudioDeviceNotice, playerEngineLabel } from '../view-models/internal-audio-engine';
import { Button, Card, Disclosure, Field, Notice, Select, Switch } from '../ui';
import { IntegrationFooter } from './IntegrationOverview';
import { LightingPortField, MscDeviceField } from './LightingMidiSettings';
import { Ma2ConnectionSettings, type Ma2SettingsPane } from './Ma2ConnectionSettings';
import { MtcPortField } from './TimecodeSettings';
import { usePlayerConnections } from './usePlayerConnections';
import type { SettingsCategory } from './settings-navigation';

type Notify = (message: string, tone?: 'info' | 'error') => void;
type Common = { disabled: boolean; notify: Notify; onBusy: (busy: boolean) => void };

export function AudioMidiSettings({ internal, disabled, notify, onBusy, onRefreshMidi, onNavigate }: Common & {
  internal: boolean;
  onRefreshMidi: () => Promise<void>;
  onNavigate: (category: SettingsCategory) => void;
}): JSX.Element {
  const project = useDocumentStore(state => state.project);
  const connections = usePlayerConnections({ disabled, notify, onBusy, watchDevices: internal });
  const [refreshing, setRefreshing] = useState(false);
  const { profile, audioDevices, deviceId, saving, saved, error } = connections;
  const legacy = legacyAudioDeviceNotice(profile?.internalPlayer);
  const refresh = async (): Promise<void> => {
    if (refreshing) return;
    setRefreshing(true); onBusy(true);
    try { await onRefreshMidi(); }
    catch (failure) { notify(failure instanceof Error ? failure.message : String(failure), 'error'); }
    finally { setRefreshing(false); onBusy(false); }
  };
  return <>
    {internal ? <Card title="声音输出" description={`播放引擎：${playerEngineLabel(profile, project)}`}>
      {legacy ? <Notice tone="warning">{legacy}</Notice> : null}
      <Field label="输出设备" help={saved === 'audio' ? '已保存' : '播放节目音乐的扬声器或声卡'}>{props => <Select {...props} aria-label="音乐监听设备" disabled={disabled || saving} value={deviceId} onChange={event => void connections.setAudioDevice(event.currentTarget.value)}>
        <option value="default">Windows 默认播放设备</option>
        {deviceId !== 'default' && !audioDevices.some(device => device.id === deviceId) ? <option value={deviceId}>上次选择的设备（现在找不到）</option> : null}
        {audioDevices.map(device => <option key={device.id} value={device.id}>{device.name || device.id}</option>)}
      </Select>}</Field>
      <Field label="采样率" help={saved === 'rate' ? '已保存' : '与声卡设置一致，通常为 48 kHz'}>{props => <Select {...props} aria-label="音频采样率" disabled={disabled || saving} value={connections.audioSampleRate} onChange={event => void connections.setSampleRate(event.currentTarget.value === '44100' ? 44100 : 48000)}>
        <option value="44100">44.1 kHz</option><option value="48000">48 kHz</option>
      </Select>}</Field>
    </Card> : null}
    <Card title="MIDI 接口" description={internal ? undefined : '跟随 P1 播放，从 P1 接收时间码。'}
      actions={<Button variant="secondary" size="sm" icon={RefreshCw} loading={refreshing} disabled={disabled || refreshing} onClick={() => void refresh()}>刷新接口</Button>}>
      {internal ? <MtcPortField connections={connections} disabled={disabled} /> : <LightingPortField id="p1-mtc" disabled={disabled} notify={notify} onBusy={onBusy} />}
      <Disclosure title="更多 MIDI 设置">
        <LightingPortField id="lighting-events-output" disabled={disabled} notify={notify} onBusy={onBusy} />
        {internal ? <Field label="遥控输入" help={saved === 'remote' ? '已保存' : '外接 MIDI 键盘或按键盒控制播放；不用就关闭'}>{props => <Select {...props} aria-label="播放控制 MIDI 输入" disabled={disabled || saving} value={connections.controlName} onChange={event => void connections.setControlInput(event.currentTarget.value)}>
          <option value="">关闭遥控</option>
          {connections.controlInputs.map(input => <option key={input.name} value={input.name}>{input.name}{input.available ? '' : '（当前不可用）'}</option>)}
        </Select>}</Field> : null}
        <LightingPortField id="lighting-record-input" disabled={disabled} notify={notify} onBusy={onBusy} />
      </Disclosure>
      {connections.nativeError ? <Notice tone="error">Windows 设备检测失败：{connections.nativeError}</Notice> : null}
      {error ? <p className="settings-error" role="alert">{error}</p> : null}
    </Card>
    <footer className="settings-audio-footer">
      {internal && <p className="settings-footnote">使用联动台播放时，请先退出 P1，以免占用 MIDI 接口。</p>}
      <Button variant="ghost" size="sm" icon={ArrowRight} onClick={() => onNavigate('timecode')}>时间码设置</Button>
    </footer>
  </>;
}

/** MA2 控台: how this computer reaches the console. Reading songs from it is saved in the project. */
export function Ma2Settings({ disabled, notify, onBusy, onNavigate }: Common & { onNavigate: (category: SettingsCategory) => void }): JSX.Element {
  const method = useMa2ModeStore(state => state.method);
  const auditionTimelineCue = useDisplayPreferences(state => state.auditionTimelineCue);
  const [maintenanceHost, setMaintenanceHost] = useState<HTMLDivElement | null>(null);
  const [pane, setPane] = useState<Ma2SettingsPane>('connection');
  // Selecting a new transport logs out the old target. The form still owns the
  // selected transport until the new settings are saved.
  const [transport, setTransport] = useState<Ma2EditorTransport>(method === 'network' ? 'saved' : 'midi');
  const showCatalog = method === 'network' || transport === 'network';
  const panes = [
    { id: 'connection', title: '连接与试听' },
    ...(method === 'local' ? [] : [{ id: 'songs' as const, title: showCatalog ? '歌曲导入与同步' : 'MIDI 连接说明' }]),
    { id: 'maintenance', title: '程序与维护' }
  ] as const;
  return <>
    <nav className="settings-pane-picker" aria-label="控台设置分类">
      {panes.map(entry => <Button key={entry.id} variant="ghost" aria-pressed={pane === entry.id} onClick={() => setPane(entry.id)}>{entry.title}</Button>)}
    </nav>
    <div className={pane === 'songs' ? 'settings-stack' : 'settings-columns'}>
      <Ma2ConnectionSettings pane={pane} transport={transport} setTransport={setTransport} showCatalog={showCatalog} onConnection={() => setPane('connection')} disabled={disabled} notify={notify} maintenanceHost={maintenanceHost} onMaintenance={() => setPane('maintenance')} onAudioSettings={() => onNavigate('audio')}>
        <Card title="Cue 试听">
          <Switch label="时间线选中 Cue 试听" help="开启后，单击时间线上的 Cue 可以试听。拖动只调整位置。" checked={auditionTimelineCue} onChange={event => {
            try { useDisplayPreferences.getState().setAuditionTimelineCue(event.currentTarget.checked); }
            catch (error) { notify(`没有保存试听设置：${String(error)}`, 'error'); }
          }} />
        </Card>
      </Ma2ConnectionSettings>
      <div className="settings-stack settings-context" hidden={pane !== 'maintenance'}>
        {method === 'network' && <div ref={setMaintenanceHost} />}
        <Card title="控台 MIDI 地址"><MscDeviceField disabled={disabled} notify={notify} onBusy={onBusy} /></Card>
      </div>
    </div>
  </>;
}

/** 程序维护: start-up settings of OBS and P1, and what the computer detected. */
export function MaintenanceSettings({ disabled, children, onRefresh }: {
  disabled: boolean;
  children: ReactNode;
  onRefresh: () => void;
}): JSX.Element {
  const midiPorts = useIntegrationStore(state => state.midiPorts);
  const inventory: LinkObsInventory | null = useIntegrationStore(state => state.inventory);
  return <div className="settings-columns settings-device-layout">
    <div className="settings-stack">{children}</div>
    <aside className="settings-device-aside" aria-label="设备检测">
      <IntegrationFooter midiPorts={midiPorts} inventory={inventory} actions={<Button variant="secondary" size="sm" icon={RefreshCw} disabled={disabled} onClick={onRefresh}>重新检测程序与设备</Button>} />
    </aside>
  </div>;
}
