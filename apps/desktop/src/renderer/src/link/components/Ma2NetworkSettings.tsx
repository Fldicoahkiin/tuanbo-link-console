import { Ma2ReadResults } from './Ma2ReadResults';
import type { Ma2ReadAttempt } from '../view-models/ma2-read-results';
import { ma2EditorProfile, setMa2Method, useMa2ModeStore, type Ma2EditorTransport } from '../stores/ma2-mode-store';
import { useIntegrationStore } from '../stores/integration-store';
import { useDocumentStore } from '../stores/document-store';
import { prepareMa2Editing } from '../runtime/ma2-editing-session';
import { useSettingsAutosave } from '../useSettingsExit';
import { Ma2DiscoveryResults } from './Ma2DiscoveryResults';
import { Ma2ComputerNetwork, useMa2ComputerNetwork } from './Ma2ComputerNetwork';
import { Button, Card, Disclosure, Field, Notice, PasswordInput, Select, Switch, TextInput } from '../ui';
import { ma2AddressInput } from '../view-models/ma2-address-input';
import { useMa2NetworkStatusStore } from '../stores/ma2-network-status-store';
import { checkNetworkMa2 } from '../stores/ma2-connection-store';
import { createPortal } from 'react-dom';
import { useEffect, useRef, useState, type JSX } from 'react';
import { ma2NetworkStatusSchema, ma2NetworkSaveSchema, ma2DiscoverySchema, type Ma2Discovery, type Ma2NetworkSettings as NetworkSettings, type Ma2NetworkStatus, type Ma2PluginInstall } from '@tb/schema';
import { useMa2NetworkStatus } from './useMa2NetworkStatus';
import { ma2CredentialsForTarget } from '../view-models/ma2-credentials';

async function loadConnectedMa2(target: NetworkSettings, documentId: number, progress: (message: string) => void, notify: (message: string) => void): Promise<void> {
  if (!useDocumentStore.getState().project) { notify('MA2 已连接，打开工程后就能读取节目 Cue。'); return; }
  progress('正在从控台读取节目和素材 Cue…');
  notify(await prepareMa2Editing({ dataDirectory: '', network: { host: target.host, port: target.port, monitorPort: target.monitorPort, username: target.username } }, documentId, true));
}

/** The connection as the settings heading shows it: the console these fields name, and whether it is logged in. */
export type Ma2NetworkView = Pick<Ma2NetworkStatus, 'state' | 'error'> & {
  transport: 'midi' | 'network';
  installTarget: Extract<Ma2PluginInstall, { kind: 'console' }> | null;
};

function useMa2ConsoleSearch(reportError: (message: string) => void) {
  const [found, setFound] = useState<Ma2Discovery | null>(null);
  const [searching, setSearching] = useState(false);
  const search = async (): Promise<void> => {
    setSearching(true); setFound(null);
    try { setFound(ma2DiscoverySchema.parse(await window.tbLink.discoverMa2())); }
    catch (error) { reportError(error instanceof Error ? error.message : String(error)); }
    finally { setSearching(false); }
  };
  return { found, searching, search };
}

type ConnectionProps = { transport: Ma2EditorTransport; onInvalidDraft: () => void; maintenanceHost: HTMLDivElement | null; onMaintenance: () => void; disabled: boolean; notify: (message: string, tone?: 'info' | 'error') => void; onBusy: (busy: boolean) => void; onStatus: (status: Ma2NetworkView) => void };

function useConnectionForm({ transport, onInvalidDraft, disabled, notify, onBusy, onStatus }: ConnectionProps) {
  const [error, setError] = useState('');
  const [touched, setTouched] = useState(false);
  const [saved, setSaved] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const { found, searching, search } = useMa2ConsoleSearch(message => { setError(message); notify(message, 'error'); });
  const editing = useMa2ModeStore(state => state.method === 'network');
  const [host, setHost] = useState(transport === 'network' ? '' : 'midi');
  const [pair, setPair] = useState({ input: '', output: '' });
  const playbackPorts = useIntegrationStore(state => state.profile?.midiPortProfiles);
  const conflict = playbackPorts?.find(p => p.portName && p.portName === pair[p.direction]);
  const midi = host === 'midi';
  const [port, setPort] = useState(30000);
  const [monitorPort, setMonitorPort] = useState(30001);
  const [username, setUsername] = useState(() => transport === 'network' ? 'administrator' : crypto.randomUUID());
  const [password, setPassword] = useState('admin');
  const [passwordEdited, setPasswordEdited] = useState(true);
  const [autoConnect, setAutoConnect] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { onBusy(busy || searching); return () => onBusy(false); }, [busy, searching, onBusy]);
  const [progress, setProgress] = useState('');
  const [readResult, setReadResult] = useState('');
  const [readAttempt, setReadAttempt] = useState<Ma2ReadAttempt>();
  const openDocument = useDocumentStore(state => state.documentId);
  const [reading, setReading] = useState(false);
  const [readRevision, setReadRevision] = useState(0);
  const { status, setStatus, loaded, pluginReady, setPluginReady } = useMa2NetworkStatus(readRevision, next => {
    if (touched || busy) return;
    const settings = ma2EditorProfile(transport, next);
    if (!settings) return;
    if (settings.midi) setPair(settings.midi);
    setHost(settings.host); setPort(settings.port); setMonitorPort(settings.monitorPort); setUsername(settings.username);
    setAutoConnect(settings.autoConnect); setPassword(''); setPasswordEdited(false);
  }, message => { setError(message); notify(message, 'error'); });
  const hostInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (fieldError && !busy && !disabled && loaded) hostInput.current?.focus(); }, [fieldError, busy, disabled, loaded]);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [adapterRevision, setAdapterRevision] = useState(0);
  const computerNetwork = useMa2ComputerNetwork(loaded && !midi, adapterRevision);
  const clearNetworkPlan = computerNetwork.setPlan;
  useEffect(() => { clearNetworkPlan(null); }, [host, clearNetworkPlan]);
  const changeCredentialTarget = (target: { host: string; username: string; port: number; monitorPort: number }): void => {
    const credential = ma2CredentialsForTarget(status?.profiles ?? [], target);
    setPassword(credential.password); setPasswordEdited(credential.edited);
  };
  const choose = (profile?: NetworkSettings, address?: { host: string; port: number }): void => {
    setError(''); setFieldError(''); setTouched(true); setSaved(false);
    if (midi) setPair(profile?.midi ?? { input: '', output: '' });
    setHost(midi ? 'midi' : profile?.host ?? address?.host ?? ''); setPort(profile?.port ?? address?.port ?? 30000); setMonitorPort(profile?.monitorPort ?? 30001);
    setUsername(profile?.username ?? (midi ? crypto.randomUUID() : 'administrator')); setAutoConnect(profile?.autoConnect ?? false); setPassword(profile ? '' : 'admin'); setPasswordEdited(!profile);
  };
  const readCues = async (): Promise<void> => {
    const documentId = useDocumentStore.getState().documentId;
    const project = useDocumentStore.getState().project;
    const attempt = { documentId, timeline: project?.ma2ReadState?.catalog.readAt, material: project?.ma2MaterialLibrary?.library?.readAt };
    setReadAttempt({ ...attempt, state: 'reading' });
    setBusy(true); setReading(true); setReadResult(''); setError(''); setProgress('正在读取 Cue…');
    try {
      if (!status?.settings || status.state !== 'connected') throw new Error('请先连接所选控台');
      await loadConnectedMa2(status.settings, documentId, setProgress, message => { setReadResult(message); notify(message); });
      setReadAttempt({ ...attempt, state: 'finished' });
    } catch (failure) {
      setReadAttempt({ ...attempt, state: 'failed' });
      const message = failure instanceof Error ? failure.message : String(failure);
      setError(message); notify(message, 'error');
    }
    finally { setBusy(false); setReading(false); setProgress(''); }
  };
  const check = async (): Promise<void> => {
    setBusy(true); setError(''); setPluginReady(false);
    try {
      const checked = await checkNetworkMa2(); setStatus(checked);
      if (!checked.settings) throw new Error('请先连接控台');
      setPluginReady(true);
    }
    catch (error) { const message = error instanceof Error ? error.message : String(error); setError(message); notify(message, 'error'); }
    finally { setBusy(false); }
  };
  const save = async (connect: boolean, silent = false): Promise<boolean> => {
    if (disabled || busy || searching || !loaded) { setError('现在无法保存控台设置，请稍后再试。'); return false; }
    setBusy(true); setError(''); setFieldError(''); setSaved(false); setProgress(silent ? '' : '正在保存连接设置…');
    try {
      let address: string;
      try { address = midi ? 'midi' : ma2AddressInput(host); } catch (failure) { setFieldError(String(failure)); throw failure; }
      if (midi && conflict) throw new Error('「' + conflict.portName + '」已用于播放，请选择独立的 MIDI 编辑接口');
      if (midi && (!pair.input || !pair.output)) throw new Error('请选择发往控台和接收控台回复的两个 MIDI 接口');
      const parsed = ma2NetworkSaveSchema.safeParse({ settings: { host: address, port, monitorPort, username: username.trim(), autoConnect, ...(midi ? { midi: pair } : {}) }, ...(passwordEdited && !midi ? { password } : {}) });
      if (!parsed.success && midi) throw new Error('编辑接口无效，请重新选择 MIDI 收发口');
      if (!parsed.success) throw new Error('请填写有效的控台 IPv4 地址、端口与用户名；用户名和密码不能包含引号、反斜杠或换行');
      const saved = ma2NetworkStatusSchema.parse(await window.tbLink.saveMa2Network(parsed.data));
      useMa2NetworkStatusStore.setState({ status: saved, error: null });
      await setMa2Method('network');
      setHost(address); setPassword(''); setPasswordEdited(false); setStatus(saved); setSaved(!silent); setTouched(false);
      if (connect) {
        setProgress(midi ? '正在等待控台 MIDI 回复…' : `正在连接 ${host.trim()}:${port}，并验证登录…`);
        setPluginReady(false);
        // connectFromForm may add an address even if the following login fails.
        // Refresh in the background so restoration is available immediately.
        const connected = ma2NetworkStatusSchema.parse(await window.tbLink.connectMa2Network(midi ? undefined : { host: address, ...computerNetwork.options() })
          .finally(() => { if (!midi) setAdapterRevision(value => value + 1); }));
        setStatus(connected);
        useMa2NetworkStatusStore.setState({ status: connected, error: null });
        if (connected.error) { setError(connected.error); notify(connected.error, 'error'); }
        else if (connected.state === 'connected') {
              notify(midi ? 'MIDI 已连接。需要节目 Cue 时，点读取 Cue。' : '控台已登录。需要节目 Cue 时，点读取 Cue。');
        }
        else { const message = midi ? 'MA2 没有回复，请检查编辑接口和 MIDI 插件' : 'MA2 没有连上。请检查控台的远程设置和网络，然后重新连接'; setError(message); notify(message, 'error'); }
      } else if (!silent) notify('MA2 连接设置已保存');
      return true;
    } catch (error) { const reason = error instanceof Error ? error.message : String(error); const message = reason; setError(message); notify(message, 'error'); return false; }
    finally { setBusy(false); setProgress(''); }
  };
  const disconnect = async (): Promise<void> => {
    try { setStatus(ma2NetworkStatusSchema.parse(await window.tbLink.disconnectMa2Network())); }
    catch (error) { const message = error instanceof Error ? error.message : String(error); setError(message); notify(message, 'error'); }
  };
  const locked = disabled || busy || !loaded;
  const runNetwork = (operation: () => Promise<unknown>): void => {
    setBusy(true); setError('');
    void operation().catch((failure: unknown) => { const message = failure instanceof Error ? failure.message : String(failure); setError(message); notify(message, 'error'); }).finally(() => setBusy(false));
  };
  const matching = editing && status?.settings?.host === host.trim() && status.settings.port === port && status.settings.monitorPort === monitorPort && status.settings.username === username.trim();
  const connected = matching && status?.state === 'connected';
  const targetHost = host.trim();
  const localTarget = targetHost.startsWith('127.') || computerNetwork.state?.adapters.some(adapter => adapter.addresses.some(entry => entry.address === targetHost));
  const showNetworkRepair = !midi && matching && !connected && status?.unreachable && !localTarget;
  const networkPanel = <Ma2ComputerNetwork network={computerNetwork} host={host} disabled={locked || searching} run={runNetwork} />;
  const viewState: Ma2NetworkView['state'] = connected ? 'connected' : busy ? 'connecting' : matching && status ? status.state : 'disconnected';
  const viewError = matching ? status?.error ?? null : null;
  const dirty = status?.settings ? !matching || passwordEdited || autoConnect !== status.settings.autoConnect
    : Boolean(host.trim() || username !== 'administrator' || password !== 'admin' || autoConnect || port !== 30000 || monitorPort !== 30001);
  const login = username.trim();
  const connection = status?.connection;
  useEffect(() => {
    if (loaded || error) onStatus({
      state: viewState, error: viewError ?? (error || null), transport: midi ? 'midi' : 'network',
      installTarget: !midi && !dirty && viewState === 'connected' && connection !== undefined
        ? { kind: 'console', network: { host: targetHost, port, monitorPort, username: login }, connection } : null
    });
  }, [viewState, viewError, onStatus, midi, loaded, error, dirty, connection, targetHost, port, monitorPort, login]);
  useSettingsAutosave('ma2', touched && dirty && (!midi || Boolean(pair.input && pair.output)), async () => {
    const savedDraft = await save(false, true);
    if (!savedDraft) onInvalidDraft();
    return savedDraft;
  });
  useEffect(() => { setReadResult(''); setReadAttempt(undefined); }, [host, status?.connection, connected, openDocument]);

  const profiles = (status?.profiles ?? []).filter(profile => Boolean(profile.midi) === midi);
  const selected = profiles.findIndex((profile) => profile.host === host && profile.port === port && profile.monitorPort === monitorPort && profile.username === username);
  const connectLabel = reading ? '正在读取 Cue…' : busy ? '连接中…' : connected && !dirty ? '读取 Cue' : midi ? '连接 MIDI 编辑' : '连接控台';
  return { host, port, monitorPort, username, password, pair, midi, autoConnect, status, profiles, selected, locked, busy, saved, loaded,
    error, progress, fieldError, readResult, readAttempt, pluginReady, matching, connected, connectLabel, dirty, advancedOpen, hostInput,
    showNetworkRepair, networkPanel, choose, found, searching, search, save, readCues, disconnect, check,
    setPair, setUsername, setTouched, setSaved, setError, setHost, setFieldError, changeCredentialTarget, setReadRevision,
    setAdvancedOpen, setPassword, setPasswordEdited, setAutoConnect, setPort, setMonitorPort };
}

export function Ma2NetworkSettings(props: ConnectionProps): JSX.Element {
  const { maintenanceHost, onMaintenance, notify } = props;
  const ports = useIntegrationStore(state => state.midiPorts);
  const playbackPorts = useIntegrationStore(state => state.profile?.midiPortProfiles);
  const { host, port, monitorPort, username, password, pair, midi, autoConnect, status, profiles, selected, locked, busy, saved, loaded,
    error, progress, fieldError, readResult, readAttempt, pluginReady, matching, connected, connectLabel, dirty, advancedOpen, hostInput,
    showNetworkRepair, networkPanel, choose, found, searching, search, save, readCues, disconnect, check,
    setPair, setUsername, setTouched, setSaved, setError, setHost, setFieldError, changeCredentialTarget, setReadRevision,
    setAdvancedOpen, setPassword, setPasswordEdited, setAutoConnect, setPort, setMonitorPort } = useConnectionForm(props);
  return <div className="ma2-network-settings">
    {profiles.length ? <Ma2RecentConsoles profiles={profiles} selected={selected} disabled={locked || searching} onChoose={index => choose(profiles[index])} /> : null}
    {midi ? <>
      <p>编辑请用独立的 MIDI 收发口，避开 P1 和演出输出。电脑 OUT 接控台 IN，控台 OUT 接电脑 IN。</p>
      {(['output', 'input'] as const).map(direction => {
        const names = ports.filter(p => p.direction === direction && p.state === 'connected').map(p => p.name);
        return <Field key={direction} label={direction === 'input' ? '接收控台回复' : '发往控台'}>{props =>
          <Select {...props} value={pair[direction]} disabled={locked} onChange={event => {
            const next = { ...pair, [direction]: event.target.value };
            setPair(next);
            setUsername(profiles.find(p => p.midi?.input === next.input && p.midi.output === next.output)?.username ?? crypto.randomUUID());
            setTouched(true); setSaved(false); setError('');
          }}>
            <option value="">{names.length ? '选择 MIDI 接口' : '未检测到接口，请连接 MIDI 设备'}</option>
            {pair[direction] && !names.includes(pair[direction]) ? <option value={pair[direction]}>{pair[direction]}（未连接）</option> : null}
            {[...new Set(names)].map(name => {
              const reserved = playbackPorts?.some(p => p.direction === direction && p.portName === name);
              return <option key={name} value={name} disabled={reserved}>{name}{reserved ? '（已用于播放）' : ''}</option>;
            })}
          </Select>}</Field>;
      })}
      <div className="settings-actions-row">
        <Button variant="primary" disabled={locked || !pair.input || !pair.output} onClick={() => void (connected && !dirty ? readCues() : save(true))}>{connectLabel}</Button>
        {connected ? <Button variant="secondary" disabled={locked} onClick={() => void disconnect()}>断开</Button> : null}
        {connected ? <Button variant="secondary" disabled={locked} onClick={() => void check()}>{pluginReady ? '读写通信正常' : '检查读写通信'}</Button> : null}
      </div>
    </> : <>
    <form className="ma2-connect-form" onSubmit={event => { event.preventDefault(); if (!locked && !searching) void (connected && !dirty ? readCues() : save(true)); }}>
      <Field label="控台 IP" help="填写控台屏幕上的 IP。需要给电脑增加地址时，确认后会继续连接。">{props => <div className="settings-path-control">
        <TextInput {...props} ref={hostInput} aria-label="MA2 控台 IP" aria-invalid={fieldError ? true : undefined} placeholder="例如 2.0.0.1" value={host} disabled={locked} onChange={event => { const value = event.target.value; setError(''); setTouched(true); setSaved(false); setHost(value); setFieldError(''); changeCredentialTarget({ host: value.trim(), port, monitorPort, username: username.trim() }); }} />
        <Button type="submit" variant="primary" disabled={locked || searching}>{connectLabel}</Button>
        {connected ? <Button type="button" variant="secondary" disabled={locked || searching} onClick={() => void disconnect()}>断开</Button> : null}
      </div>}</Field>
    </form>
    <div className="settings-actions-row ma2-address-actions">
      <Button variant="ghost" size="sm" loading={searching} disabled={locked || searching} onClick={() => void search()}>{searching ? '搜索中…' : '搜索控台'}</Button>
      <Button variant="ghost" size="sm" disabled={locked || searching} onClick={() => { choose(status?.profiles?.find(profile => profile.host === '127.0.0.1'), { host: '127.0.0.1', port: 30000 }); }}>使用本机 onPC</Button>
      {searching || busy && progress.startsWith('正在发现') ? <Button variant="ghost" size="sm" onClick={() => { void window.tbLink.cancelMa2Discovery().catch((failure: unknown) => notify(String(failure), 'error')); }}>取消搜索</Button> : null}
    </div>
    {found ? <Ma2DiscoveryResults result={found} disabled={locked} selectedHost={host} onChoose={address => choose(profiles.find(profile => profile.host === address.host && profile.port === address.port), address)} /> : null}
    </>}
    <Ma2ReadResults attempt={readAttempt} />
    {readResult && <p className="settings-footnote">{readResult}</p>}
    <Ma2ConnectionFeedback loaded={loaded} error={error || (matching ? status?.error ?? '' : '')} progress={progress} busy={busy} saved={saved}
      onRetry={() => { setError(''); setReadRevision(value => value + 1); }} />
    {showNetworkRepair ? networkPanel : null}
    {!midi && <Disclosure className="ma2-advanced-settings" title="账号、网卡与端口" open={advancedOpen} onToggle={setAdvancedOpen}>
      <Field label="登录用户">{props => <TextInput {...props} aria-label="MA2 登录用户" autoComplete="off" value={username} disabled={locked} onChange={event => { setError(''); setTouched(true); setSaved(false); setUsername(event.target.value); changeCredentialTarget({ host: host.trim(), port, monitorPort, username: event.target.value.trim() }); }} />}</Field>
      <Field label="登录密码" help="密码只存在这台电脑上；换控台时不会沿用上一个控台的密码">{props => <PasswordInput {...props} key={`${host}:${port}:${monitorPort}:${username}`} aria-label="MA2 登录密码" placeholder={matching && status?.passwordSaved ? '已保存，留空不修改' : '控台用户的密码'} value={password} disabled={locked} onChange={event => { setTouched(true); setSaved(false); setPassword(event.target.value); setPasswordEdited(true); }} />}</Field>
      <Switch label="启动时自动连接" aria-label="启动时自动连接 MA2" checked={autoConnect} disabled={locked} onChange={event => { setTouched(true); setAutoConnect(event.target.checked); }} />
      <div className="settings-actions-row">
        <Button variant="secondary" disabled={locked} onClick={() => { setTouched(true); setUsername('administrator'); setPassword('admin'); setPasswordEdited(true); setError(''); }}>使用默认账号</Button>
        {dirty ? <Button variant="secondary" disabled={locked || searching} onClick={() => void save(false)}>仅保存</Button> : null}
      </div>
      {showNetworkRepair ? null : networkPanel}
      <Field label="远程端口">{props => <TextInput {...props} aria-label="MA2 远程端口" type="number" min={1} max={65535} value={Number.isNaN(port) ? '' : port} disabled={locked} onChange={event => { setTouched(true); setPort(event.target.valueAsNumber); setPassword(''); setPasswordEdited(false); }} />}</Field>
      <Field label="监视端口">{props => <TextInput {...props} aria-label="MA2 监视端口" type="number" min={1} max={65535} value={Number.isNaN(monitorPort) ? '' : monitorPort} disabled={locked} onChange={event => { setTouched(true); setMonitorPort(event.target.valueAsNumber); setPassword(''); setPasswordEdited(false); }} />}</Field>
      {connected ? <div className="settings-actions-row">
        <Button variant="secondary" disabled={locked} onClick={() => void check()}>检查读写通信</Button><span role="status" className="settings-saved">{pluginReady ? '读写通信正常' : '还没检查读写通信'}</span><Button variant="ghost" onClick={onMaintenance}>更多诊断</Button>
      </div> : null}
      <p>连接不上时，请确认电脑和控台在同一网络，并在控台的 Setup → Console → Global Settings 中打开 Telnet → Login Enabled。登录账号在 User &amp; Profiles Setup 中查看。</p>
    </Disclosure>}

    {maintenanceHost && !midi ? createPortal(<Ma2CompatibilityCard host={host} disabled={locked} connected={matching && status?.state === 'connected' ? status : null} onCheck={() => void check()} />, maintenanceHost) : null}
  </div>;
}

/** What the last read, connect or save did; only one message at a time. */
function Ma2ConnectionFeedback({ loaded, error, progress, busy, saved, onRetry }: {
  loaded: boolean; error: string; progress: string; busy: boolean; saved: boolean; onRetry: () => void;
}): JSX.Element {
  return <div className="ma2-connection-feedback" aria-live="polite">
    {!loaded ? error ? <Button variant="secondary" onClick={onRetry}>重新读取连接设置</Button> : <p role="status">正在读取连接设置…</p> : null}
    {progress ? <p role="status">{progress}</p> : null}
    {error ? <Notice tone="error">{error}</Notice>
      : !busy && saved ? <p role="status">连接设置已保存。</p> : null}
  </div>;
}

/** On 程序维护: whether this console's version and plugin work with the program. */
function Ma2CompatibilityCard({ host, disabled, connected, onCheck }: { host: string; disabled: boolean; connected: Ma2NetworkStatus | null; onCheck: () => void }): JSX.Element {
  const capabilities = connected?.capabilities;
  return <Card level={3} title="MA2 控台" description={host || '还没选控台'} actions={<Button variant="secondary" size="sm" disabled={disabled || !connected} onClick={onCheck}>检查版本和时码槽</Button>}>
    {capabilities ? <p role="status">MA2 {capabilities.version} · {capabilities.lua} · {capabilities.message}</p>
      : connected ? <p role="status">已连接 · {connected.version ? `MA2 ${connected.version}` : '版本未知'}</p>
      : <p>连上控台后，可以核对版本、插件和这台控台的 MIDI 时码槽。</p>}
  </Card>;
}

function Ma2RecentConsoles({ profiles, selected, disabled, onChoose }: { profiles: NonNullable<Ma2NetworkStatus['profiles']>; selected: number; disabled: boolean; onChoose: (index: number) => void }): JSX.Element {
  return <Field label="最近使用">{props => <Select {...props} aria-label="已保存 MA2 控台" value={selected} disabled={disabled} onChange={event => onChoose(Number(event.target.value))}>
    <option value={-1}>其他控台</option>
    {profiles.map((profile, index) => <option key={`${profile.host}:${profile.port}:${profile.monitorPort}:${profile.username}`} value={index}>{profile.midi ? 'MIDI · ' + profile.midi.output + ' → ' + profile.midi.input : profile.host + ' · ' + profile.username}</option>)}
  </Select>}</Field>;
}
