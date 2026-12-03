import { useSettingsAutosave } from '../useSettingsExit';
import { Monitor } from 'lucide-react';
import { Button, Card, Field, Notice, PasswordInput, Switch, TextInput } from '../ui';
import { ObsPreviewSetup } from './ObsPreviewSetup';
import { originalVideoNotice } from '../view-models/status-center';
import { refreshConnectedObsInventory, refreshConnectedObsProfile, rememberObsConnection } from '../view-models/connected-obs';
import { useEffect, useRef, useState } from 'react';
import { useIntegrationStore } from '../stores/integration-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { createDefaultIntegrationProfile } from '../view-models/local-integration-profile';
import { toUserErrorMessage } from '@tb/core/link';
import { obsWebSocketUrlSchema, localObsConnectionResultSchema } from '@tb/schema';

export function ObsDeviceSettings({ url, password, passwordEdited, onUrl, onPassword, disabled, onBusy, notify }: {
  notify: (message: string, tone?: 'info' | 'error') => void;
  onBusy: (busy: boolean) => void; url: string; password: string; passwordEdited: boolean; onUrl: (value: string) => void; onPassword: (value: string) => void; disabled: boolean;
}): JSX.Element {
  const obs = useIntegrationStore((state) => state.obs);
  const sourceSizeErrors = useIntegrationStore((state) => state.inventory?.sourceSizeErrors);
  const profile = useIntegrationStore((state) => state.profile);
  const savedAddress = useRef(profile?.obs.webSocketUrl);
  savedAddress.current = profile?.obs.webSocketUrl;
  const [connectedAddress, setConnectedAddress] = useState<string | undefined>(profile?.obs.webSocketUrl);
  useEffect(() => { if (obs.status === 'connected') setConnectedAddress(savedAddress.current); }, [obs.status, obs.connection]);
  const [operation, setOperation] = useState<'local' | 'connecting' | 'saving' | 'disconnecting' | 'preference' | null>(null);
  const busy = operation !== null;
  const [preferenceFeedback, setPreferenceFeedback] = useState('');
  const [error, setError] = useState('');
  const [feedbackTarget, setFeedbackTarget] = useState<'local' | 'manual'>('manual');
  const [saved, setSaved] = useState(false);
  const [addressError, setAddressError] = useState('');
  const addressInput = useRef<HTMLInputElement>(null);
  useEffect(() => { if (addressError && !busy && !disabled) addressInput.current?.focus(); }, [addressError, busy, disabled]);
  const dirty = url !== (profile?.obs.webSocketUrl ?? createDefaultIntegrationProfile().obs.webSocketUrl) || passwordEdited;
  const reportReadError = (message: string): void => setError(previous => previous ? `${previous} ${message}` : message);
  const save = async (connect: boolean, silent = false): Promise<boolean> => {
    setFeedbackTarget('manual');
    if (disabled || busy) { setError('现在无法保存 OBS 设置，请稍后再试。'); return false; }
    setOperation(connect ? 'connecting' : 'saving'); onBusy(true); setError(''); setSaved(false);
    try {
      const current = useIntegrationStore.getState().profile ?? createDefaultIntegrationProfile();
      const parsedAddress = obsWebSocketUrlSchema.safeParse(url);
      if (!parsedAddress.success) {
        const message = parsedAddress.error.issues.map(issue => issue.message).join('；');
        setAddressError(message);
        throw new Error(message);
      }
      setAddressError('');
      onUrl(parsedAddress.data);
      const next = { ...current, updatedAt: new Date().toISOString(), obs: { ...current.obs, connectionMethod: 'manual' as const, webSocketUrl: parsedAddress.data } };
      await linkDesktopViewModel.saveIntegrationProfile({ profile: next, ...(passwordEdited || !profile ? { obsPassword: password } : {}) });
      useIntegrationStore.getState().setProfile(next); onPassword(''); setSaved(!silent);
      if (connect) {
        const result = await linkDesktopViewModel.connectObs();
        rememberObsConnection(result);
        await refreshConnectedObsInventory(reportReadError);
      }
      return true;
    } catch (failure) {
      const raw = typeof failure === 'object' && failure !== null && 'message' in failure ? String(failure.message) : String(failure);
      const technicalError = password ? raw.replaceAll(password, '[REDACTED]') : raw;
      const reason = toUserErrorMessage(technicalError);
      setError(reason);
      await linkDesktopViewModel.recordLog({ level: 'error', category: 'device', device: 'obs', result: 'failed', message: reason,
        details: { step: connect ? 'save-and-connect' : 'save', technicalError } }).catch(console.error);
      return false;
    }
    finally { setOperation(null); onBusy(false); }
  };
  useSettingsAutosave('obs', dirty, () => save(false, true));
  const disconnect = async (): Promise<void> => {
    setFeedbackTarget('local'); setSaved(false);
    setOperation('disconnecting'); onBusy(true); setError('');
    try { await linkDesktopViewModel.disconnectObs(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { setOperation(null); onBusy(false); }
  };
  const automatic = async (): Promise<void> => {
    if (disabled || busy) return;
    setFeedbackTarget('local');
    setOperation('local'); onBusy(true); setError(''); setSaved(false);
    try {
      if (!useIntegrationStore.getState().profile) await linkDesktopViewModel.saveIntegrationProfile({ profile: createDefaultIntegrationProfile() });
      const result = localObsConnectionResultSchema.parse(await linkDesktopViewModel.connectLocalObs());
      rememberObsConnection(result.snapshot);
      onUrl(result.address); onPassword('');
      setSaved(true);
      await refreshConnectedObsProfile(reportReadError);
      const current = useIntegrationStore.getState().obs;
      if (current.status === 'connected' && current.connection === result.snapshot.connection) {
        setConnectedAddress(result.address);
        await refreshConnectedObsInventory(reportReadError);
      }
    } catch (failure) { setError(toUserErrorMessage(failure)); }
    finally { setOperation(null); onBusy(false); }
  };
  const saveAutoConnect = async (value: boolean): Promise<void> => {
    if (disabled || busy) return;
    setFeedbackTarget('local'); setSaved(false);
    setOperation('preference'); onBusy(true); setError(''); setPreferenceFeedback('');
    try {
      const current = useIntegrationStore.getState().profile ?? createDefaultIntegrationProfile();
      const next = { ...current, updatedAt: new Date().toISOString(), obs: { ...current.obs, autoConnectOnLaunch: value } };
      await linkDesktopViewModel.saveIntegrationProfile({ profile: next });
      useIntegrationStore.getState().setProfile(next);
      setPreferenceFeedback('已保存到本机');
    } catch (failure) { setError(toUserErrorMessage(failure)); }
    finally { setOperation(null); onBusy(false); }
  };
  const sourceErrors = Object.entries(sourceSizeErrors ?? {});
  const connected = obs.status === 'connected';
  const videoNotice = originalVideoNotice(obs);
  const feedback = <>
    {saved && <Notice tone="success">连接配置已保存到本机。</Notice>}
    {error && <Notice tone="error">{error}</Notice>}
  </>;
  return <section className="settings-columns settings-device-layout" aria-label="OBS 连接设置" aria-busy={busy}>
    <div className="settings-stack">
      <Card className="settings-device-lead" title={connected ? 'OBS 已连接' : operation === 'connecting' || operation === 'local' ? '正在连接 OBS' : 'OBS 还没连接'}
        description={connected ? connectedAddress ?? '还没读到连接地址' : '自动查找这台电脑上正在运行的 OBS。'}
        actions={connected ? <Button variant="secondary" loading={operation === 'disconnecting'} disabled={disabled || busy} onClick={() => void disconnect()}>断开 OBS</Button>
          : <Button variant={dirty ? 'secondary' : 'primary'} icon={Monitor} loading={operation === 'local'} disabled={disabled || busy} onClick={() => void automatic()}>连接本机 OBS</Button>}>
        <Switch label="启动时自动连接 OBS" checked={profile?.obs.autoConnectOnLaunch !== false} disabled={disabled || busy} onChange={event => void saveAutoConnect(event.currentTarget.checked)} />
        {feedbackTarget === 'local' && feedback}
        {preferenceFeedback && <span className="settings-saved" role="status">{preferenceFeedback}</span>}
      </Card>
      <Card title="预览画面检查">
        {videoNotice && <Notice tone="warning">{videoNotice}</Notice>}
        {sourceErrors.length ? <Notice tone="warning" title={`${sourceErrors.length} 个来源要检查，其他场景可以正常用`}><ul className="settings-list">{sourceErrors.map(([name, reason]) => <li key={name}><strong>{name}</strong>：{reason}</li>)}</ul></Notice> : null}
        <ObsPreviewSetup disabled={disabled || busy} notify={notify} beforeRepair={() => dirty
          ? Promise.reject(new Error('请先保存或撤销手动连接的修改，再修复预览组件'))
          : Promise.resolve()} />
      </Card>
    </div>
    <aside className="settings-device-aside settings-stack" aria-label="按地址连接 OBS">
      <Card title="手动连接" description="在 OBS 的「工具 → WebSocket 服务器设置」中查看地址和密码。">
        <Field label="WebSocket 地址" help="本机只需填端口，其他电脑填 IP 和端口" error={addressError || null}>{field => <TextInput {...field} ref={addressInput} aria-label="WebSocket 地址" placeholder="127.0.0.1:4455" value={url} disabled={disabled || busy} onChange={event => { onUrl(event.currentTarget.value); setSaved(false); setAddressError(''); }} />}</Field>
        <Field label="WebSocket 密码" help="留空沿用已保存的密码">{field => <PasswordInput {...field} aria-label="OBS 密码" placeholder="填写 OBS 服务器密码" value={password} disabled={disabled || busy} onChange={event => { onPassword(event.currentTarget.value); setSaved(false); }} />}</Field>
        <div className="settings-actions-row">
          <Button variant={dirty ? 'primary' : 'secondary'} loading={operation === 'connecting'} disabled={disabled || busy} onClick={() => void save(true)}>保存并连接 OBS</Button>
          {dirty && <Button variant="ghost" loading={operation === 'saving'} disabled={disabled || busy} onClick={() => void save(false)}>仅保存 OBS</Button>}
          {dirty && <span className="settings-unsaved">有修改还没保存</span>}
        </div>
      </Card>
      {feedbackTarget === 'manual' && feedback}
    </aside>
  </section>;
}
