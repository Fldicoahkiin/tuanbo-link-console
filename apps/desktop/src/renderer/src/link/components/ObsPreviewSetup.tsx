import { Button, Notice } from '../ui';
import { useState } from 'react';
import { Download, RefreshCw, Wrench } from 'lucide-react';
import { obsReleaseStatusSchema, type ObsReleaseStatus } from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { useConnectionCheckStore } from '../stores/connection-check-store';
import { useLiveConnectionChecks } from '../useStatusCenter';

export function ObsPreviewSetup({ disabled, notify, beforeRepair }: {
  disabled: boolean;
  notify: (message: string, tone?: 'info' | 'error') => void;
  beforeRepair: () => Promise<void>;
}): JSX.Element {
  const [job, setJob] = useState<'preview' | 'components' | 'check' | 'install' | null>(null);
  const [release, setRelease] = useState<ObsReleaseStatus | null>(null);
  const [error, setError] = useState('');
  const cards = useIntegrationStore(state => state.obs.cards);
  const particles = useIntegrationStore(state => state.obs.particles);
  const shutter = useIntegrationStore(state => state.obs.slowShutter);
  const busy = job !== null;
  const canInstall = release?.action === 'install' || release?.action === 'update';
  const status = useLiveConnectionChecks().preview;
  const prepare = async (action: NonNullable<typeof job>): Promise<void> => {
    if (busy || disabled) return;
    setJob(action);
    setError('');
    try {
      if (action === 'check') {
        setRelease(null);
        setRelease(obsReleaseStatusSchema.parse(await linkDesktopViewModel.checkObsRelease()));
        return;
      }
      if (action === 'install') {
        if (!release) return;
        await linkDesktopViewModel.launchObsInstaller(release.version);
        setRelease(null);
        notify('已打开官方安装程序。安装完成后，请重新检查 OBS 版本。');
        return;
      }
      await beforeRepair();
      await linkDesktopViewModel.repairObsBridge(action === 'components' ? 'components' : undefined);
      useConnectionCheckStore.getState().finish('preview', 'ready', '组件已就绪，画面检查通过');
      notify(action === 'components' ? '已确认 OBS 预览、慢门、粒子和悬浮卡片滤镜可用。' : 'OBS 内置组件检查完成。');
    }
    catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      // Cancelled maintenance must not overwrite a live frame check.
      setError(message);
    }
    finally { setJob(null); }
  };
  return <>
    <p>联动台启动本机 OBS 前会自动更新配套组件。正在使用的 OBS 不会自动重启。</p>
    {cards === 'missing' && <Notice tone="warning">当前 OBS 没有加载悬浮卡片滤镜。请在节目停止后安装或更新组件，重开 OBS。</Notice>}
    {particles === 'missing' && <Notice tone="warning">当前 OBS 没有加载粒子滤镜，无法显示下雪等特效。请在节目停止后安装或更新组件，重开 OBS。</Notice>}
    {shutter === 'missing' && <Notice tone="warning">当前 OBS 没有加载慢门滤镜，请在节目停止后安装或更新组件。</Notice>}
    {shutter === 'unknown' && <Notice tone="warning">无法确认慢门、粒子和悬浮卡片滤镜是否可用，请检查 OBS 连接和版本。</Notice>}
    <div className="settings-actions-row">
      <Button variant="secondary" icon={Wrench} loading={job === 'preview'} disabled={disabled || busy} onClick={() => void prepare('preview')}>检查并修复组件</Button>
      <Button variant="secondary" icon={RefreshCw} loading={job === 'components'} disabled={disabled || busy} onClick={() => void prepare('components')}>安装或更新组件</Button>
      <Button variant="secondary" icon={Download} loading={job === 'check'} disabled={disabled || busy} onClick={() => void prepare('check')}>检查 OBS 更新</Button>
    </div>
    {release && <Notice tone="info">
      {release.executable && <div>本机 OBS {release.installed ?? '版本未知'} · {release.executable}</div>}
      <div>官方稳定版 {release.version}　{{ install: '未检测到本机 OBS', update: '有新版本', current: '已是最新版本', newer: '本机版本较新', unknown: '请先核对程序位置' }[release.action]}</div>
    </Notice>}
    {release && canInstall && <div className="settings-actions-row">
      <Button variant="primary" icon={Download} loading={job === 'install'} disabled={disabled || busy} onClick={() => void prepare('install')}>
        {job === 'install' ? '正在下载并校验…' : (release.action === 'install' ? '安装 OBS ' : '更新 OBS 到 ') + release.version}
      </Button>
    </div>}
    {error && <Notice tone="error">{error}</Notice>}
    {status ? <Notice tone={status.state === 'error' ? 'error' : status.state === 'ready' ? 'success' : status.state === 'checking' ? 'busy' : 'info'}>{status.detail}</Notice> : null}
  </>;
}
