import { Ma2ReadResults } from './Ma2ReadResults';
import { Button, Card, ChoiceGroup, Notice, StatusBadge } from '../ui';
import { setMa2Method, useMa2ModeStore, type Ma2EditorTransport } from '../stores/ma2-mode-store';
import { P1ProjectSyncPanel } from './P1ProjectSyncPanel';
import { Download } from 'lucide-react';
import { connectLocalMa2, useLocalMa2Store } from '../stores/ma2-connection-store';
import { SettingsSaves } from '../useSettingsExit';
import { Ma2MidiInstallGuide } from './Ma2MidiInstallGuide';
import { useContext, useRef, useState, type ReactNode } from 'react';
import { Ma2NetworkSettings, type Ma2NetworkView } from './Ma2NetworkSettings';
import { ma2EditingConnectionStatus } from '../view-models/connection-status';
import { useLiveConnectionChecks } from '../useStatusCenter';
import { Ma2CatalogSettings } from './Ma2CatalogSettings';
import { Ma2ProgramSettings } from './Ma2ProgramSettings';

export type Ma2SettingsPane = 'connection' | 'songs' | 'maintenance';

export function Ma2ConnectionSettings({ pane, transport, setTransport, showCatalog, onConnection, disabled, notify, maintenanceHost, onMaintenance, onAudioSettings, children }: {
  children?: ReactNode;
  transport: Ma2EditorTransport; setTransport: (transport: Ma2EditorTransport) => void; showCatalog: boolean;
  pane: Ma2SettingsPane; onConnection: () => void;
  disabled: boolean; notify: (message: string, tone?: 'info' | 'error') => void;
  onAudioSettings: () => void;
  maintenanceHost: HTMLDivElement | null; onMaintenance: () => void;
}): JSX.Element {
  const forms = useContext(SettingsSaves);
  const installGuide = useRef<HTMLDivElement>(null);
  const method = useMa2ModeStore((state) => state.method);
  const setMethod = async (value: 'midi' | 'local' | 'network'): Promise<void> => {
    setBusy(true);
    try {
      const save = forms?.get('ma2');
      if (save && !await save()) return;
      // Leave the old target before showing another one. An incomplete form
      // must not let quick connect or an edit reach the previous desk.
      await setMa2Method(value === 'local' ? 'local' : 'midi');
      setNetwork(null);
      setTransport(value === 'network' ? 'network' : 'midi');
    }
    catch (error) { notify(`切换连接方式失败：${String(error)}`, 'error'); }
    finally { setBusy(false); }
  };
  const [busy, setBusy] = useState(false);
  const [networkBusy, setNetworkBusy] = useState(false);
  const [network, setNetwork] = useState<Ma2NetworkView | null>(null);
  const networkConnected = network?.state === 'connected';
  const selected = method === 'local' ? 'local' : transport === 'saved' ? network?.transport ?? 'midi' : transport;
  const bridge = useLiveConnectionChecks().bridge;
  const exportPlugin = async (): Promise<void> => {
    setBusy(true);
    try { const path = await window.tbLink.exportMa2Plugin(); if (path) notify(`插件与安装说明已导出：${path}`); }
    catch (error) { notify(`导出控台插件失败：${String(error)}`, 'error'); }
    finally { setBusy(false); }
  };
  const local = useLocalMa2Store();
  // The heading tells the same state, in the same colours, as 编辑灯光 in the top bar (2026-10-28, picture 6).
  const connection = ma2EditingConnectionStatus({ method, network, midiEditor: selected === 'midi', networkError: null, local, bridge });
  const connectLocal = async (): Promise<void> => {
    if (busy || disabled) return;
    setBusy(true);
    try {
      await connectLocalMa2();
      setTransport('saved');
      notify('本机 onPC 已登录。需要节目 Cue 时，在“歌曲导入与同步”里点读取。');
    } catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
    finally { setBusy(false); }
  };
  const locked = disabled || busy;
  const switchingLocked = locked || networkBusy || (transport === 'saved' && !network);
  return <>
    <section className="settings-stack" aria-label="MA2 连接设置" onFocus={event => { if (event.target === event.currentTarget) onConnection(); }}>
    <Card hidden={pane !== 'connection'} className="settings-primary-form" title="控台连接" actions={method === 'midi' && !showCatalog ? null : <StatusBadge name="MA2 控台" status={connection} />}>
      <div className="ma2-methods">
        <ChoiceGroup label="MA2 连接方式" value={selected} disabled={switchingLocked} onChange={value => void setMethod(value)}
          choices={[{ value: 'midi', title: 'MIDI（默认）' }, { value: 'network', title: '网线（局域网）' }, { value: 'local', title: '本机 onPC' }]} />
      </div>
      <Button className="ma2-install-jump" size="sm" variant="secondary" onClick={() => {
        installGuide.current?.focus({ preventScroll: true });
        installGuide.current?.scrollIntoView({ block: 'start' });
      }}>查看 MIDI 插件安装步骤</Button>
      {selected === 'midi' ? <>
        <p>只播放时间码无需安装插件。要在灯光工作台读取和同步 Cue，请先安装 MIDI 插件。</p>
        <div className="settings-actions-row"><Button variant="secondary" disabled={locked} onClick={onAudioSettings}>设置播放用的 MIDI 端口</Button>
          {method === 'network' && network?.transport === 'midi' ? <Button variant="ghost" disabled={locked || networkBusy} onClick={() => void setMethod('midi')}>停用双向编辑</Button> : null}
        </div>
      </> : method === 'local' ? <>
        <p>连接本机地址 127.0.0.1，不需要网线或选择数据目录。请先在 onPC 中开启 Telnet（Login Enabled）。连接成功后使用同一套网络连接和同步设置。</p>
        {local.error ? <Notice tone="error">{local.error}</Notice> : null}
        <div className="settings-actions-row">
          <Button variant="primary" disabled={locked} onClick={() => void connectLocal()}>连接本机 onPC</Button>
          <Button variant="ghost" disabled={locked} onClick={() => void setMethod('network')}>查看地址和登录设置</Button>
        </div>
      </> : null}
      {method !== 'local' ? <Ma2NetworkSettings key={transport} transport={transport} onInvalidDraft={onConnection} onStatus={setNetwork} onBusy={setNetworkBusy} disabled={disabled || busy} notify={notify} maintenanceHost={maintenanceHost} onMaintenance={onMaintenance} /> : <Ma2ReadResults />}
    </Card>
    {!showCatalog && method === 'midi' && pane === 'songs' ? <Card title="MIDI 连接说明" description="控台接收设置与 P1 歌曲导入">
      <p>联动台播放时，在“MIDI 输出（到灯控台）”选择发给控台的 MIDI 接口。跟随 P1 时，让控台接收 P1 发出的时间码。播放后查看控台的时码槽是否在走，再打开起始码相同的 Timecode，查看执行器是否按顺序切换 Cue。</p>
      <p>只发时间码时不需要 IP、登录账号或联动插件。要读取 Cue，请在控台连接中配置双向编辑接口。接口可用只说明电脑这边正常，控台有没有收到时间码，要在控台上看。</p>
      <P1ProjectSyncPanel purpose="audio" disabled={locked} notify={notify} />
    </Card> : null}
    {showCatalog && method !== 'local' ? <div hidden={pane !== 'songs'}><Ma2CatalogSettings connected={networkConnected} method="network" directory="" disabled={disabled || networkBusy} notify={notify} onBusy={setBusy} /></div> : null}
    {pane === 'maintenance' && <Ma2ProgramSettings disabled={locked} notify={notify} />}
    {method === 'local' && pane === 'maintenance' ? <Card title="控台插件与安装说明">
      <p>插件已经内置，可以离线导出到 U 盘，在控台导入 XML 和 Lua 后运行。只用音乐和时间码跑灯时无需安装插件。</p>
      <div className="settings-actions-row"><Button variant="secondary" icon={Download} disabled={locked} onClick={() => void exportPlugin()}>导出控台插件</Button></div>
    </Card> : null}
    </section>
    <div ref={installGuide} tabIndex={-1} className="settings-stack settings-context ma2-install-column" hidden={pane !== 'connection'}>
      <Ma2MidiInstallGuide selected={selected} disabled={locked || networkBusy} switchingLocked={switchingLocked}
        target={selected === 'network' ? network?.installTarget ?? null : null}
        onSwitch={value => void setMethod(value)} onBusy={setBusy} onExport={() => void exportPlugin()} />
      {children}
    </div>
  </>;
}
