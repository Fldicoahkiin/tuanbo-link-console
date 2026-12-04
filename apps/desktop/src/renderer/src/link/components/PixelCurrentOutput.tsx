import { useEffect, useRef, useState } from 'react';
import type { PixelCurrentOutput as Current } from '@tb/schema';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { Button, Select } from '../ui';

export function PixelCurrentOutput(): JSX.Element {
  const lowPower = useDisplayPreferences(state => state.lowPower);
  const [enabled, setEnabled] = useState(false);
  return <section className="pixel-current-output" aria-label="当前灯箱输出">
    {lowPower && <Button size="sm" variant="ghost" aria-pressed={enabled} onClick={() => setEnabled(!enabled)}>
      {enabled ? '关闭输出预览' : '查看当前输出'}
    </Button>}
    {(!lowPower || enabled) && <OutputMonitor />}
  </section>;
}

function OutputMonitor(): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [label, setLabel] = useState('正在读取输出');
  const [route, setRoute] = useState('');
  const [visible, setVisible] = useState(false);
  const [error, setError] = useState('');
  const [depth, setDepth] = useState(1);
  const [slice, setSlice] = useState(0);
  const requestedSlice = useRef(0);
  useEffect(() => {
    let mounted = true;
    let timer: ReturnType<typeof setTimeout>;
    function draw(output: Current): void {
      const element = canvas.current;
      if (!element) return;
      if (!output) {
        setVisible(false);
        setLabel('未输出'); setRoute(''); setDepth(1);
        return;
      }
      const { source, frame } = output;
      const context = element.getContext('2d');
      if (!context) throw new Error('无法打开输出画布');
      setVisible(true);
      if (element.width !== frame.width) element.width = frame.width;
      if (element.height !== frame.height) element.height = frame.height;
      context.putImageData(new ImageData(Uint8ClampedArray.from(frame.rgba), frame.width, frame.height), 0, 0);
      setDepth(frame.depth);
      setLabel((source === 'audition' ? '实灯试调' : '节目输出') + ' · ' + (frame.name ?? '黑场'));
      setRoute(frame.viaRelay ? '已交给本机网卡 · 经灯箱电脑转发' : '已交给本机网卡 · 直连接收器');
    }
    async function read(): Promise<void> {
      try {
        const sliceAtRequest = requestedSlice.current;
        const output = await linkDesktopViewModel.readPixelOutput(sliceAtRequest);
        if (mounted && sliceAtRequest === requestedSlice.current) { draw(output); setError(''); }
      } catch (reason) {
        if (mounted) {
          setVisible(false);
          setLabel('无法确认输出'); setRoute(''); setError(String(reason));
        }
      }
      if (mounted) timer = setTimeout(() => void read(), 180);
    }
    void read();
    return () => { mounted = false; clearTimeout(timer); };
  }, []);
  return <>
    <div className="pixel-output-heading">
      <span>当前输出</span><strong role="status">{label}</strong>
      {depth > 1 && <Select aria-label="输出层" width="auto" value={Math.min(slice, depth - 1)} onChange={event => {
        requestedSlice.current = Number(event.currentTarget.value);
        setSlice(requestedSlice.current);
      }}>
        {Array.from({ length: depth }, (_, layer) => <option key={layer} value={layer}>第 {layer + 1} 层</option>)}
      </Select>}
    </div>
    <canvas hidden={!visible} ref={canvas} role="img" aria-label="已发送的灯箱画面" />
    {route && <p>{route}</p>}{error && <p role="alert">{error}</p>}
  </>;
}
