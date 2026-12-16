import { useState } from 'react';
import { ArrowLeft, Columns3, ListPlus, RefreshCw } from 'lucide-react';
import { phosphorPanelSchema, type PhosphorPanel, type LinkProject } from '@tb/schema';
import { nextVjCueIndex, type VjTimelineAction, type VjTimelineCue } from '@tb/core/link';
import { useSelectedProgram } from '../useSelectedProgram';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Select, TextInput } from '../ui';
import { formatMilliseconds } from './media-utils';

type ProgramProps = {
  cues: readonly VjTimelineCue[];
  seek: ((ms: number) => void) | undefined;
  position: number;
};

function triggerLabel(action: VjTimelineAction): string {
  switch (action.kind) {
    case 'vj.phosphorColumn': return '特效第 ' + action.column + ' 列' + (action.layer ? ' · 单层' : '');
    case 'vj.group': return '整组换场';
    case 'vj.launch': return '图层 ' + action.deck + (action.loop ? ' · 循环' : ' · 单次');
  }
}

export function VjProgramList({ cues, position, seek }: ProgramProps) {
  const next = nextVjCueIndex(cues, position);
  return <section className="stage-program-list" aria-label="本首编排">
    {!cues.length ? <p>还没有启用的画面。选中素材，点「加到播放头」，或直接拖到时间线上。</p>
      : <p>{seek ? '点时间定位，不会直接上屏。' : '播放期间可查看编排，停止后可定位。'}</p>}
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

type Props = ProgramProps & {
  project: LinkProject;
  itemId: string | null;
  locked: boolean;
  back: () => void;
  notify: (message: string, tone?: 'info' | 'error') => void;
  schedule: (action: VjTimelineAction) => boolean;
};

function EffectColumns({ locked, schedule, notify }: Pick<Props, 'locked' | 'schedule' | 'notify'>) {
  const [columns, setColumns] = useState<number[] | null>(null);
  const [selected, select] = useState<number | null>(null);
  const [name, rename] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const read = async () => {
    setLoading(true); setError(''); setColumns(null); select(null); rename('');
    try {
      const available = await desktop.readPhosphorColumns();
      setColumns(available); select(available[0] ?? null);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      setError(message); notify(message, 'error');
    } finally { setLoading(false); }
  };
  const add = () => {
    if (locked || selected === null || !columns?.includes(selected)) return;
    const label = name.trim() || '特效第 ' + selected + ' 列';
    if (schedule({ kind: 'vj.phosphorColumn', id: crypto.randomUUID(), column: selected, label })) {
      notify('已将「' + label + '」加到当前节目的播放头。');
    }
  };
  return <section className="stage-effect-columns" aria-label="整列编排">
    <Button type="button" variant="secondary" size="sm" icon={columns ? RefreshCw : Columns3}
      loading={loading} onClick={() => void read()}>{loading ? '正在读取…' : columns ? '刷新特效列' : '读取特效列'}</Button>
    {error && <p role="alert">{error}</p>}
    {columns && !columns.length && <p role="status">没有可用的列。先把素材放进右侧空格，再刷新。</p>}
    {selected !== null && columns && <>
      <label>特效列<Select value={selected} onChange={event => { select(Number(event.currentTarget.value)); rename(''); }}>
        {columns.map(column => <option key={column} value={column}>第 {column} 列</option>)}
      </Select></label>
      <label>时间线名称<TextInput maxLength={64} value={name} placeholder={'特效第 ' + selected + ' 列'}
        onChange={event => rename(event.currentTarget.value)} /></label>
      <Button type="button" variant="secondary" size="sm" icon={ListPlus} disabled={locked} onClick={add}>加到播放头</Button>
    </>}
  </section>;
}

function VjPanelPicker() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = async (title: PhosphorPanel) => {
    setBusy(true); setError('');
    try { await desktop.showPhosphorPanel(title); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(false); }
  };
  return <section className="stage-effect-columns" aria-label="VJ 面板">
    <div className="stage-library-tabs">
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void open('Presets')}>预设库</Button>
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void open('Effects')}>效果库</Button>
    </div>
    <Select aria-label="打开 VJ 面板" disabled={busy} value="" onChange={event => {
      const panel = phosphorPanelSchema.safeParse(event.currentTarget.value);
      if (panel.success) void open(panel.data);
    }}>
      <option value="" disabled>{busy ? '正在打开…' : '全部面板'}</option>
        <optgroup label="素材与预设"><option value="Presets">预设库</option><option value="Media">媒体素材</option><option value="Inputs">输入来源</option><option value="Online">在线素材</option><option value="Effects">效果库</option><option value="LFOs & Modulators">调制器</option><option value="Designer">节点设计</option><option value="Shader Editor">着色器编辑</option></optgroup>
        <optgroup label="画面与混合"><option value="Preview">混合预览</option><option value="Stack">图层堆叠</option><option value="Layers">图层</option><option value="Clips">片段矩阵</option><option value="Inspector">属性</option><option value="Mixer">混合台</option><option value="Layer Windows">图层窗口</option><option value="Scopes">示波器</option></optgroup>
        <optgroup label="节目与控制"><option value="Timeline">特效时间线</option><option value="Cues">触发点</option><option value="Set List">特效节目单</option><option value="Audio">音频与节拍</option><option value="MIDI / OSC">MIDI 与 OSC</option><option value="Control Surface">控制面板</option><option value="Notes">备注</option></optgroup>
        <optgroup label="舞台与映射"><option value="Mapping">输出映射</option><option value="Mapping Studio">映射工作台</option><option value="Stage">舞台</option><option value="Devices">设备</option><option value="Lasers">激光</option><option value="Output & Stats">输出与统计</option></optgroup>
        <optgroup label="联机与账号"><option value="Session">多机联动</option><option value="Stream & Record">输出与录制</option><option value="Account">账号</option></optgroup>
    </Select>
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function VjEffectPanel({ project, itemId, locked, back, notify, schedule, ...program }: Props) {
  const [, selectSong] = useSelectedProgram(notify);
  return <section className="stage-library stage-effects" aria-label="VJ 节目编排">
    <Button size="sm" variant="secondary" icon={ArrowLeft} onClick={back}>返回编排台</Button>
    <label>当前节目<Select value={itemId ?? ''} disabled={locked || !project.rundown.length} onChange={event => selectSong(event.currentTarget.value)}>
      {!itemId && <option value="">选择节目</option>}
      {project.rundown.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}
    </Select></label>
    <VjPanelPicker />
    <p>从预设库的「节目预设」搜索，拖到下方时间线。也可以拖单个片段或整列，添加时不会上屏。</p>
    <EffectColumns locked={locked || !itemId} schedule={schedule} notify={notify} />
    <details><summary>本首编排 · {program.cues.length}</summary><VjProgramList {...program} /></details>
    <details><summary>特效使用说明</summary>
      <p>素材和效果保存在 Phosphor 工程。换电脑时需要一起复制，演出前打开对应工程并核对列号。</p>
      <p>在「MIDI 与 OSC」打开 OSC 后读取特效列。画面全黑时，先把来源或媒体拖进空格播放，再选图层刷新效果。</p>
      <p>要拖动画面，在图层效果末尾加上 Layer Position，选中该层，点亮预览下方的鼠标按钮。</p>
    </details>
  </section>;
}
