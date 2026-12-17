import { useRef, useState } from 'react';
import { Columns3, ListPlus, MonitorPlay } from 'lucide-react';
import { phosphorPanelSchema, type PhosphorPanel, type LinkProject } from '@tb/schema';
import { nextVjCueIndex, type VjTimelineAction, type VjTimelineCue } from '@tb/core/link';
import { useSelectedProgram } from '../useSelectedProgram';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Select, TextInput } from '../ui';
import { usePlayheadMs, type EditorPlayhead } from './editor-playhead';
import { formatMilliseconds } from './media-utils';

type ProgramProps = {
  cues: readonly VjTimelineCue[];
  seek: ((ms: number) => void) | undefined;
  position: number;
};

function triggerLabel(action: VjTimelineAction): string {
  switch (action.kind) {
    case 'vj.phosphorColumn': return '外接大屏 · 第 ' + action.column + ' 列' + (action.layer ? ' · 单层' : '');
    case 'vj.group': return 'OBS 换场';
    case 'vj.launch': return 'OBS 图层 ' + action.deck + (action.loop ? ' · 循环' : ' · 单次');
  }
}

export function VjProgramList({ cues, position, seek }: ProgramProps) {
  const next = nextVjCueIndex(cues, position);
  return <section className="stage-program-list" aria-label="本首编排">
    {!cues.length && <p>还没有启用的画面。把素材拖到节目时间线上。</p>}
    {cues.map(({ action, at }, index) => {
      const label = triggerLabel(action);
      return <Button type="button" size="sm" variant="ghost" key={action.id}
        aria-label={'定位到 ' + formatMilliseconds(at) + ' ' + action.label + ' ' + label}
        disabled={!seek} title={action.label} onClick={() => seek?.(at)}>
        <time>{formatMilliseconds(at)}</time>
        {seek && index === next && <small>下一处</small>}
        <strong>{action.label}</strong><span>{label}</span>
      </Button>;
    })}
  </section>;
}

type Props = {
  project: LinkProject;
  itemId: string | null;
  locked: boolean;
  notify: (message: string, tone?: 'info' | 'error') => void;
  playhead: EditorPlayhead;
  schedule: (action: VjTimelineAction, at: number) => boolean;
};

function ColumnPlacement({ columns, playhead, schedule, close }: Pick<Props, 'playhead' | 'schedule'> & {
  columns: number[]; close: () => void;
}) {
  const [selected, select] = useState(columns[0]!);
  const [name, rename] = useState('');
  const position = usePlayheadMs(playhead);
  const add = () => {
    const label = name.trim() || '第 ' + selected + ' 列画面';
    if (schedule({ kind: 'vj.phosphorColumn', id: crypto.randomUUID(), column: selected, label }, playhead.read())) close();
  };
  return <section className="stage-effect-columns" aria-label="添加整列画面">
    <p>同一列的画面会一起播放。</p>
    <label>片段区列号<Select value={selected} onChange={event => select(Number(event.currentTarget.value))}>
      {columns.map(column => <option key={column} value={column}>第 {column} 列</option>)}
    </Select></label>
    <TextInput aria-label="片段名称" placeholder="片段名称（选填）" maxLength={64} value={name} onChange={event => rename(event.currentTarget.value)} />
    <Button type="button" variant="primary" size="sm" icon={ListPlus} onClick={add}>添加到 {formatMilliseconds(position)}</Button>
    <Button type="button" variant="ghost" size="sm" onClick={close}>取消</Button>
  </section>;
}

function VjTools({ playhead, schedule, locked }: Pick<Props, 'playhead' | 'schedule' | 'locked'>) {
  const [columns, setColumns] = useState<number[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const request = useRef(0);
  const close = () => {
    request.current++;
    setLoading(false);
    setColumns(null);
    setError('');
  };
  const chooseColumn = async () => {
    const id = ++request.current;
    setLoading(true);
    setError('');
    try {
      const available = await desktop.readPhosphorColumns();
      if (id === request.current) setColumns(available);
    } catch (reason) {
      if (id === request.current) setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (id === request.current) setLoading(false);
    }
  };
  return <details onToggle={event => { if (!event.currentTarget.open) close(); }}>
    <summary>高级工具</summary>
    {columns?.length ? <ColumnPlacement columns={columns} playhead={playhead} schedule={schedule} close={close} />
      : <div className="stage-extra-tools">
        <VjPanelPicker />
        <Button size="sm" variant="secondary" icon={Columns3} loading={loading} disabled={locked || loading}
          onClick={() => void chooseColumn()}>添加整列画面</Button>
        {columns && <p role="status">片段区还没有画面。先把素材放进空格。</p>}
        {error && <p role="alert">{error}</p>}
      </div>}
  </details>;
}

function usePhosphorPanel() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = async (title: PhosphorPanel) => {
    setBusy(true); setError('');
    try { await desktop.showPhosphorPanel(title); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  return { busy, error, open };
}

function DisplaySettings() {
  const { busy, error, open } = usePhosphorPanel();
  return <>
    <Button size="sm" variant="secondary" icon={MonitorPlay} loading={busy} disabled={busy}
      title="选择显示器并设置 VJ 输出" onClick={() => void open('Output & Stats')}>外接大屏</Button>
    {error && <p role="alert">{error}</p>}
  </>;
}

function VjPanelPicker() {
  const { busy, error, open } = usePhosphorPanel();
  return <section className="stage-effect-columns" aria-label="VJ 面板">
    <Select aria-label="打开 VJ 面板" disabled={busy} value="" onChange={event => {
      const panel = phosphorPanelSchema.safeParse(event.currentTarget.value);
      if (panel.success) void open(panel.data);
    }}>
      <option value="" disabled>{busy ? '正在打开…' : '打开 VJ 面板…'}</option>
        <optgroup label="素材与预设"><option value="Presets">预设库</option><option value="Media">媒体素材</option><option value="Inputs">输入来源</option><option value="Online">在线素材</option><option value="Effects">效果库</option><option value="LFOs & Modulators">调制器</option><option value="Designer">节点设计</option><option value="Shader Editor">着色器编辑</option></optgroup>
        <optgroup label="画面与混合"><option value="Preview">混合预览</option><option value="Stack">图层堆叠</option><option value="Layers">图层</option><option value="Clips">片段矩阵</option><option value="Inspector">属性</option><option value="Mixer">混合台</option><option value="Layer Windows">图层窗口</option><option value="Scopes">示波器</option></optgroup>
        <optgroup label="画面与控制"><option value="Timeline">画面关键帧</option><option value="Cues">画面触发点</option><option value="Set List">画面组列表</option><option value="Audio">音频与节拍</option><option value="MIDI / OSC">MIDI 与 OSC</option><option value="Control Surface">控制面板</option><option value="Notes">备注</option></optgroup>
        <optgroup label="舞台与映射"><option value="Mapping">输出映射</option><option value="Mapping Studio">映射工作台</option><option value="Stage">舞台</option><option value="Devices">设备</option><option value="Lasers">激光</option><option value="Output & Stats">外接大屏</option></optgroup>
        <optgroup label="联机与录制"><option value="Session">多机联动</option><option value="Stream & Record">输出与录制</option></optgroup>
    </Select>
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function VjEffectPanel({ project, itemId, locked, notify, schedule, playhead }: Props) {
  const [, selectSong] = useSelectedProgram(notify);
  return <section className="stage-library stage-effects" aria-label="VJ 节目编排">
    <label>当前节目<Select value={itemId ?? ''} disabled={locked || !project.rundown.length} onChange={event => selectSong(event.currentTarget.value)}>
      {!itemId && <option value="">选择节目</option>}
      {project.rundown.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
    </Select></label>
    <DisplaySettings />
    <VjTools key={JSON.stringify([itemId, locked])} playhead={playhead} schedule={schedule} locked={locked || !itemId} />
  </section>;
}
