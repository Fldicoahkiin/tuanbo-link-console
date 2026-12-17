import { useState } from 'react';
import { MonitorPlay } from 'lucide-react';
import { sameObsProjectorMonitor, vjOutputSceneName } from '@tb/core/link';
import { Button } from '../ui';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import type { useVjMixer } from './VjMixer';

export function StageOutputButton({ mixer, settings, notify }: { mixer: ReturnType<typeof useVjMixer>; settings: () => void;
  notify: (message: string, tone?: 'info' | 'error') => void }) {
  const [opening, setOpening] = useState(false);
  const screens = mixer.state.outputs.filter(screen => screen.confirmed && screen.monitor);
  const open = async () => {
    const screen = screens.find(entry => entry.index === mixer.monitor) ?? (screens.length === 1 ? screens[0] : undefined);
    if (!screen?.monitor) { settings(); return; }
    setOpening(true);
    try {
      const displays = await desktop.readObsProjectorDisplays();
      const monitor = displays.monitors.find(entry => sameObsProjectorMonitor(entry, screen.monitor!));
      if (displays.monitors.length < 2 || !monitor) throw new Error('请连接大屏并在 Windows 中选择扩展显示，再到 OBS 投影设置确认。');
      await desktop.openObsProjector({ connection: displays.connection, monitor, sceneName: vjOutputSceneName(monitor.monitorIndex) });
      notify('OBS 已接受投影请求，请在' + screen.label + '确认画面。');
    } catch (reason) { notify(reason instanceof Error ? reason.message : String(reason), 'error'); }
    finally { setOpening(false); }
  };
  return <Button size="sm" variant="primary" icon={MonitorPlay} loading={opening} disabled={!mixer.connected || !screens.length}
    title={screens.length ? '将 OBS 混合画面投到选定的显示器' : '接入大屏后，在 OBS 投影设置中识别并确认'} onClick={() => void open()}>打开 OBS 投影</Button>;
}
