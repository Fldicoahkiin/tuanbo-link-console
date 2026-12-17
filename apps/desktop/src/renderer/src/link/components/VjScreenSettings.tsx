import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeftRight, Monitor, MonitorPlay, RefreshCw, Square } from 'lucide-react';
import type { PhosphorScreenRequest, PhosphorScreens } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { useShowGate } from '../stores/show-state-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Card, Disclosure, Field, Notice, Select, Switch, TextInput, WithUnit } from '../ui';
import './vj-screen-settings.css';

type Action = PhosphorScreenRequest['action'];
type Screen = PhosphorScreens['screens'][number];
type Output = PhosphorScreens['outputs'][number];
type Draft = { key: string; automatic: boolean; width: string; height: string };
const sizes = ['1280×720', '1920×1080', '1920×1200', '2560×1440', '3840×2160', '1080×1920'];
const splits = ['2×1', '3×1', '1×2', '1×3', '2×2', '3×3'];
function initial(data: PhosphorScreens, row: Output): Draft {
  const automatic = !row.width || !row.height;
  return { key: row.screen, automatic, width: String(automatic ? data.canvasWidth : row.width), height: String(automatic ? data.canvasHeight : row.height) };
}

function position(screen: Screen, screens: Screen[]) {
  const peers = screens.filter(d => !d.main && d.x > 0 && d.y + d.height > 0).sort((a, b) => a.x - b.x || a.y - b.y);
  if (screen.main) return '主屏';
  if (screen.y + screen.height <= 0) return '上方';
  if (screen.x + screen.width <= 0) return '左侧';
  return screen.x > 0 ? peers.length > 1 ? '右侧 ' + (peers.indexOf(screen) + 1) : '右侧' : '下方';
}

function label(output: Output, index: number) {
  const name = output.name.replace(/^Screen (\d+)$/, '分屏 $1');
  return '输出 ' + (index + 1) + (name && !/^(Output|输出) \d+$/.test(name) ? ' · ' + name : '');
}

export function VjScreenSettings({ onCreate, onOpen, busy }: { onCreate: () => void; onOpen: () => void; busy: boolean }) {
  const session = useDocumentStore(state => state.project ? state.sessionId : null);
  if (!session) return <Card title="选择工程" description="每个工程可以使用不同的大屏尺寸和拼接方式。">
    <div className="vj-screen-actions">
      <Button variant="primary" onClick={onOpen} disabled={busy}>打开工程</Button>
      <Button variant="secondary" onClick={onCreate} disabled={busy}>新建工程</Button>
    </div>
  </Card>;
  return <ScreenForm key={session} sessionId={session} busy={busy} />;
}

function ScreenForm({ sessionId, busy }: { sessionId: string; busy: boolean }) {
  const [data, setData] = useState<PhosphorScreens>();
  const [selected, select] = useState('');
  const [draft, edit] = useState<Draft>();
  const [confirmed, confirm] = useState(false);
  const [layout, setLayout] = useState(splits[0]!);
  const [pending, setPending] = useState<Action['kind'] | null>('read');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const requests = useRef({ latest: 0 });
  const gate = useShowGate('settings.devices');
  const locked = busy || pending !== null || gate.kind === 'wait';
  const choose = useCallback((state: PhosphorScreens, row: Output) => {
    select(row.id); edit(initial(state, row)); confirm(false); setError(''); setMessage('');
  }, []);
  const run = useCallback(async (action: Action, preferred?: string) => {
    const request = ++requests.current.latest;
    setPending(action.kind); setError(''); setMessage('');
    try {
      const result = await desktop.phosphorScreens({ sessionId, action });
      if (request !== requests.current.latest) return;
      const row = result.outputs.find(o => o.id === (result.first ?? preferred)) ?? result.outputs[0]!;
      setData(result); choose(result, row);
      if (action.kind === 'apply') setMessage('设置已应用。保存工程后，下次打开会保留选屏和尺寸。');
      if (action.kind === 'open') setMessage('已请求全屏显示，请在所选屏幕上核对画面。');
      if (action.kind === 'identify') setMessage('请在大屏上核对输出编号，编号会显示 3 秒。');
      if (action.kind === 'split') setMessage('已新增 ' + action.cols * action.rows + ' 路输出。请依次选择每一路，指定显示器。');
    } catch (reason) {
      if (request === requests.current.latest) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (request === requests.current.latest) setPending(null);
    }
  }, [sessionId, choose]);
  useEffect(() => {
    const counter = requests.current;
    void run({ kind: 'read' });
    return () => { counter.latest++; };
  }, [run]);
  const submit = (action: Action) => void run(action, selected);
  const refresh = <Button variant="secondary" size="sm" icon={RefreshCw} loading={pending === 'read'} disabled={pending !== null}
    onClick={() => submit({ kind: 'read' })}>刷新显示器</Button>;
  const row = data?.outputs.find(o => o.id === selected);
  if (!data || !row || !draft) return <Card title="显示器" actions={refresh}>
    {error ? <Notice tone="error">{error}</Notice> : <p role="status">正在读取显示器和 VJ 输出…</p>}
  </Card>;
  const screen = data.screens.find(s => s.key === draft.key);
  const target = screen ? { key: screen.key, token: screen.token } : null;
  const disabled = locked || row.open;
  const set = (change: Partial<Draft>) => { edit({ ...draft, ...change }); setMessage(''); setError(''); confirm(false); };
  const size = draft.width + '×' + draft.height;
  const width = draft.automatic ? 0 : Number(draft.width);
  const height = draft.automatic ? 0 : Number(draft.height);
  const valid = draft.automatic || [width, height].every(value => Number.isInteger(value) && value >= 1 && value <= 8192);
  const dirty = row.screen !== draft.key || row.width !== width || row.height !== height;
  const missing = Boolean(draft.key && !screen);
  const output = row.id;
  const dimension = (axis: 'width' | 'height', name: string) => <Field stacked label={name}>{field =>
    <WithUnit unit="px"><TextInput {...field} type="number" min={1} max={8192} disabled={disabled} value={draft[axis]}
      onChange={event => set({ [axis]: event.currentTarget.value, automatic: false })} /></WithUnit>}</Field>;
  return <>
    <Card className="settings-primary-form" title="选择显示器" actions={refresh}>
      <div className="vj-screen-header">
        <Field label="VJ 输出">{field => <Select {...field} value={output} disabled={pending !== null}
          onChange={event => choose(data, data.outputs[event.currentTarget.selectedIndex]!)}>
          {data.outputs.map((o, i) => <option key={o.id} value={o.id}>{label(o, i)}</option>)}
        </Select>}</Field>
        <span>{row.open ? row.fullscreen ? '全屏窗口已打开' : '输出窗口已打开' : '输出已关闭'}</span>
      </div>
      <div className="vj-screen-monitors" role="group" aria-label="可用显示器">
        {data.screens.slice().sort((a, b) => a.x - b.x || a.y - b.y).map(d =>
          <Button key={d.token} variant="secondary" disabled={disabled} aria-pressed={draft.key === d.key}
            onClick={() => set({ key: draft.key === d.key ? '' : d.key })}>
            <Monitor aria-hidden="true" /><span>{d.key}</span><small>{position(d, data.screens)} · {d.width} × {d.height}</small>
          </Button>)}
      </div>
      {missing && <Notice tone="warning" actions={<Button variant="secondary" size="sm" disabled={disabled} onClick={() => set({ key: '' })}>取消绑定</Button>}>
        找不到「{draft.key}」，请重新接线或选择其他显示器。</Notice>}
      {data.screens.length < 2 && <Notice>请将大屏接到电脑，在 Windows 中按 Win + P 选择「扩展」，再刷新显示器。</Notice>}
      {row.open ? <p>更换显示器或调整尺寸前，请先关闭这路输出。</p> : screen?.main && !dirty &&
        <Switch label="允许在主屏全屏显示" help="开启后会遮住操作窗口。可在输出窗口连按两次 Esc 关闭。" checked={confirmed}
          disabled={locked} onChange={event => confirm(event.currentTarget.checked)} />}
    </Card>
    <Card className="settings-primary-form" title="屏幕尺寸">
      <div className="vj-screen-dimensions">
        <Field stacked label="分辨率">{field => <Select {...field} disabled={disabled} value={draft.automatic ? 'canvas' : sizes.includes(size) ? size : 'custom'}
          onChange={event => {
            const value = event.currentTarget.value;
            if (value === 'canvas') set({ ...initial(data, { ...row, width: 0, height: 0 }), key: draft.key });
            else if (value === 'custom') set({ width: '', height: '', automatic: false });
            else { const [w,h] = value.split('×'); set({ width: w!, height: h!, automatic: false }); }
          }}>
          <option value="canvas">与画布相同</option>
          {sizes.map(value => <option key={value} value={value}>{value}{value === '1080×1920' ? ' 竖屏' : ''}</option>)}
          <option value="custom">自定义</option>
        </Select>}</Field>
        {dimension('width', '宽度')}
        <Button variant="secondary" icon={ArrowLeftRight} disabled={disabled || !valid} title="交换宽高" aria-label="交换宽高"
          onClick={() => set({ width: draft.height, height: draft.width, automatic: false })} />
        {dimension('height', '高度')}
        <Button variant="secondary" disabled={disabled || !screen || screen.width > 8192 || screen.height > 8192}
          onClick={() => screen && set({ width: String(screen.width), height: String(screen.height), automatic: false })}>匹配显示器</Button>
      </div>
      {!valid && <Notice tone="error">宽度和高度都要填 1 到 8192 之间的整数。</Notice>}
      <div className="vj-screen-actions">
        <Button variant={dirty ? 'primary' : 'secondary'} disabled={disabled || !valid || !dirty || missing} loading={pending === 'apply'}
          onClick={() => submit({ kind: 'apply', output, width, height, target })}>应用设置</Button>
        {row.open ? <>
          <Button variant="secondary" disabled={locked} onClick={() => submit({ kind: 'identify', output })}>显示编号 3 秒</Button>
          <Button variant="danger" icon={Square} disabled={pending !== null} onClick={() => submit({ kind: 'close', output })}>关闭大屏</Button>
        </> : <Button variant="primary" icon={MonitorPlay} disabled={locked || !row.enabled || dirty || !target || (screen?.main && !confirmed)}
          onClick={() => target && submit({ kind: 'open', output, target, mainConfirmed: confirmed })}>开启大屏</Button>}
        {!screen && !dirty && !row.open && <span>选择上方的显示器后，点击「应用设置」。</span>}
        {!row.enabled && <span>请先在 VJ 里启用这路输出。</span>}
        {dirty && !error && valid && <span>应用后才会生效，屏幕不会自动打开。</span>}
      </div>
      {gate.kind === 'wait' && <Notice tone="warning">{gate.message}</Notice>}
      {error ? <Notice tone="error">{error}</Notice> : message && <p role="status">{message}</p>}
    </Card>
    <Disclosure title="多屏拼接" description="将同一幅画面分给多块屏幕，每块屏幕单独选择输出。">
      <div className="vj-screen-actions">
        <Field label="排列方式">{field => <Select {...field} disabled={locked || dirty} value={layout} onChange={event => setLayout(event.currentTarget.value)}>
          {splits.map(value => <option key={value} value={value}>{value.replace('×', ' 列 × ')} 行</option>)}
        </Select>}</Field>
        <Button variant="secondary" disabled={locked || dirty} onClick={() => {
          const [cols, rows] = layout.split('×').map(Number);
          submit({ kind: 'split', cols: cols!, rows: rows! });
        }}>新增拼接输出</Button>
        <span>保留已有输出。可在 VJ 的映射工作台调整分区。</span>
      </div>
    </Disclosure>
  </>;
}
