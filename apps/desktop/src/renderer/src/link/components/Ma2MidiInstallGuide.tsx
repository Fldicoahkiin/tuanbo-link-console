import { useState } from 'react';
import { Cable, Monitor, Usb } from 'lucide-react';
import type { Ma2PluginInstall } from '@tb/schema';
import type { Ma2ConnectionMethod } from '../stores/ma2-mode-store';
import { Button, Card, Notice } from '../ui';

type Props = {
  selected: Ma2ConnectionMethod;
  target: Extract<Ma2PluginInstall, { kind: 'console' }> | null;
  disabled: boolean;
  switchingLocked: boolean;
  onBusy: (busy: boolean) => void;
  onSwitch: (method: 'network' | 'midi') => void;
  onExport: () => void;
};

export function Ma2MidiInstallGuide({ selected, target, disabled, switchingLocked, onBusy, onSwitch, onExport }: Props): JSX.Element {
  const [pending, setPending] = useState<Ma2PluginInstall['kind'] | null>(null);
  const [message, setMessage] = useState('');
  const [last, setLast] = useState<Ma2PluginInstall | null>(null);
  const [error, setError] = useState('');
  const install = async (destination: Ma2PluginInstall): Promise<void> => {
    if (disabled || pending) return;
    onBusy(true); setPending(destination.kind); setError(''); setLast(null);
    setMessage(destination.kind === 'console' ? '正在核对控台和插件，请保持连接…' : '正在准备插件文件…');
    try {
      const result = await window.tbLink.exportMa2Plugin(destination);
      setMessage(result ?? '');
      if (result) setLast(destination);
    } catch (reason) {
      setMessage('');
      setError((reason instanceof Error ? reason.message : String(reason)) +
        (destination.kind === 'console' ? ' 请先核对控台上的插件，再决定是否继续。' : ' 请检查目标位置和写入权限。'));
    } finally { setPending(null); onBusy(false); }
  };
  const lan = selected === 'network';
  return <Card title="MIDI 插件安装" className="ma2-midi-install"
    description="首次安装任选一种。先停播，再打开已保存的 Show 副本。"
    actions={<Button variant="ghost" size="sm" disabled={disabled} onClick={onExport}>导出插件文件</Button>}>
    <div className="ma2-install-methods">
      <div>
        <span><Cable aria-hidden="true" />网线直装</span>
        <Button variant="secondary" size="sm" disabled={lan ? disabled || !target : switchingLocked}
          loading={pending === 'console'} onClick={() => {
            if (!lan) onSwitch('network');
            else if (target) void install(target);
          }}>{lan ? '安装到控台' : '切换到网线'}</Button>
        <p>{target ? `已连接 ${target.network.host}。确认副本后，自动导入两个空闲插件位。` :
          lan ? '填写控台 IP，点“连接控台”。登录后即可安装。' : '首次用网线连接实体控台，安装后可改用 MIDI。'}</p>
      </div>
      <div>
        <span><Usb aria-hidden="true" />U 盘安装</span>
        <Button variant="secondary" size="sm" disabled={disabled} loading={pending === 'usb'} onClick={() => void install({ kind: 'usb' })}>写入 U 盘</Button>
        <p>选择 U 盘根目录，写入后将 U 盘插到控台。</p>
      </div>
      <div>
        <span><Monitor aria-hidden="true" />本机 onPC</span>
        <Button variant="secondary" size="sm" disabled={disabled} loading={pending === 'onpc'} onClick={() => void install({ kind: 'onpc' })}>写入本机 onPC</Button>
        <p>先打开要用的 onPC，软件会找到对应的插件目录。</p>
      </div>
    </div>
    <div role="status" className="ma2-install-result">{last && '上次操作 · '}{message}</div>
    {error && <Notice tone="error">{error}</Notice>}
    <div className="ma2-install-guide">
      <h3>安装后怎么用</h3>
      <ol>
        {(last?.kind !== 'console' || last.connection !== target?.connection) && <li>U 盘或本机安装时，在 Plugin 池选两个空位，分别点 Edit → Import，导入 Setup 和主插件的 XML。网线直装可跳过。</li>}
        <li>关闭 MIDI Thru。确认时码槽无信号且 MIDI Remote 为空，再运行一次 TBLINK MIDI Setup 并确认。已有映射时先核对，勿重复运行。</li>
        <li>启动主插件 TBLINK MIDI。若要随 Show 启动，只给主插件勾选 Execute on Load，再保存副本。</li>
        <li>选 MIDI，指定收发口，点“连接 MIDI 编辑”。检查读写通信后点“读取 Cue”，再到灯光工作台编辑和同步。</li>
      </ol>
      {selected !== 'midi' && <Button variant="secondary" size="sm" disabled={switchingLocked} onClick={() => onSwitch('midi')}>切换到 MIDI</Button>}
    </div>
  </Card>;
}
