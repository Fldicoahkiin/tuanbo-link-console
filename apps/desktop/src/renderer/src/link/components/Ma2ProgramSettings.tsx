import { useEffect, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { onpcFolderVersion } from '@tb/core/link';
import { useIntegrationStore } from '../stores/integration-store';
import { Button, Card, Field, Notice, StatusBadge, Switch, TextInput } from '../ui';
import type { ConnectionStatus } from '../view-models/connection-status';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';

type SettingsProps = { disabled: boolean; notify: (message: string, tone?: 'info' | 'error') => void };
type ProgramId = 'ma2' | 'ma3d';

export function Ma2ProgramSettings(props: SettingsProps): JSX.Element {
  const [busy, setBusy] = useState(false);
  return <section className="settings-stack" aria-label="本机控台程序">
    <p className="settings-lead">点右上角“一键连接”，已打开的程序会直接使用。程序没打开时，会按下面的开关和启动位置打开。控台连接和 MIDI 输出可在“连接与试听”查看。</p>
    <ProgramCard id="ma2" {...props} disabled={props.disabled || busy} setBusy={setBusy} />
    <ProgramCard id="ma3d" {...props} disabled={props.disabled || busy} setBusy={setBusy} />
  </section>;
}

function ProgramCard({ id, disabled, notify, setBusy }: SettingsProps & { id: ProgramId; setBusy: (busy: boolean) => void }): JSX.Element {
  const settings = useIntegrationStore(state => state.profile?.[id]);
  const process = useIntegrationStore(state => state.processes[id]);
  const [check, setCheck] = useState<'checking' | 'done' | { error: string }>('checking');
  const [request, setRequest] = useState(0);
  useEffect(() => {
    let active = true;
    setCheck('checking');
    void desktop.refreshExternalApplication(id).then(snapshot => {
      if (!active) return;
      useIntegrationStore.getState().setProcess(snapshot);
      setCheck('done');
    }).catch((error: unknown) => {
      if (active) setCheck({ error: error instanceof Error ? error.message : String(error) });
    });
    return () => { active = false; };
  }, [id, request]);

  const update = async (change: 'browse' | boolean | { path: string }): Promise<void> => {
    setBusy(true);
    try {
      const path = change === 'browse' ? await desktop.pickExecutable() : typeof change === 'object' ? change.path : null;
      if (change === 'browse' && !path) return;
      const current = useIntegrationStore.getState().profile;
      if (!current) throw new Error('请先保存本机连接配置');
      const previous = current[id];
      const nextSettings = path ? {
        arguments: [], startupTimeoutMs: 30_000, shutdownTimeoutMs: 10_000, ...previous,
        executablePath: path, workingDirectory: path.replace(/[\\/][^\\/]+$/, ''), connectOnDemand: change === 'browse' || (previous?.connectOnDemand ?? true)
      } : previous && typeof change === 'boolean' ? { ...previous, connectOnDemand: change } : undefined;
      if (!nextSettings) throw new Error('请先选择程序位置');
      const next = { ...current, [id]: nextSettings, updatedAt: new Date().toISOString() };
      await desktop.saveIntegrationProfile({ profile: next });
      useIntegrationStore.getState().setProfile(next);
    } catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
    finally { setBusy(false); }
  };

  const title = id === 'ma2' ? 'MA2 onPC' : 'MA 3D';
  const error = typeof check === 'object' ? check.error : process.error;
  const status: ConnectionStatus = check === 'checking' ? { state: 'checking', value: '检查中', detail: `正在检查 ${title}` }
    : error ? { state: 'error', value: '需检查', detail: error }
    : process.status === 'running' ? { state: 'ready', value: '已运行', detail: `${title} 正在运行` }
    : process.status === 'notRunning' ? { state: 'idle', value: '未运行', detail: `${title} 没有运行` }
    : { state: 'checking', value: process.status === 'stopping' ? '关闭中' : '启动中', detail: title };
  const livePath = check === 'done' && process.pid !== null ? process.executablePath : null;
  const folderVersion = id === 'ma2' ? onpcFolderVersion(livePath) : null;
  const version = process.fileVersion || (folderVersion ? `${folderVersion}（安装目录）` : '版本未知');
  const different = livePath && livePath.toLowerCase().replaceAll('/', '\\') !== settings?.executablePath.toLowerCase().replaceAll('/', '\\');
  return <Card level={3} title={title} actions={<><StatusBadge name={title} status={status} />
    <Button variant="ghost" disabled={check === 'checking'} onClick={() => setRequest(n => n + 1)} aria-label={`刷新 ${title} 运行状态`}>刷新</Button></>}>
    {livePath ? <dl className="settings-facts"><dt>当前版本</dt><dd>{version}</dd><dt>运行位置</dt><dd className="settings-connection-address">{livePath}</dd></dl> : null}
    <Field label="启动位置">{props => <div className="settings-path-control">
      <TextInput {...props} aria-label={`${title} 程序位置`} readOnly value={settings?.executablePath ?? ''} placeholder="选择要启动的程序" />
      <Button variant="secondary" icon={FolderOpen} disabled={disabled} onClick={() => void update('browse')} aria-label={`选择 ${title} 程序`}>浏览</Button>
    </div>}</Field>
    {different && process.status === 'running' ? <Button variant="secondary" disabled={disabled} onClick={() => void update({ path: livePath })}>用当前位置作为启动位置</Button> : null}
    <Switch label={`一键启动 ${title}`} help={settings ? '点“一键连接”时打开' : '先选好启动位置'} checked={settings?.connectOnDemand ?? false} disabled={disabled || !settings} onChange={event => void update(event.target.checked)} />
    {error ? <Notice tone="error">{error}</Notice> : null}
  </Card>;
}
