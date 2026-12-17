import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { FULL_VJ_SLICE, vjRegionsSchema, type LinkMediaAsset, type ObsProjectorDisplays, type VjConfiguration, type VjDeckState, type VjRegion } from '@tb/schema';
import { vjRegionMedia } from '@tb/core/link';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Field, Select } from '../ui';
import { VjRegionControls } from './VjRegionControls';
import { VjRegionCanvas } from './VjRegionCanvas';
import { vjCanvasSize } from './vj-canvas-geometry';
import type { VjCanvasPreview } from './VjSourceLook';
import { useVjGeometryDrag } from './useVjGeometryDrag';
import { useDocumentStore } from '../stores/document-store';

const firstId = '00000000-0000-4000-8000-000000000001';
const full = { left: 0, top: 0, right: 100, bottom: 100 };
const inset = { left: 25, top: 25, right: 75, bottom: 75 };
function newRegion(index: number): VjRegion {
  return { id: index === 0 ? firstId : crypto.randomUUID(), name: '区域 ' + (index + 1), slice: FULL_VJ_SLICE, destination: index === 0 ? full : inset };
}
type Props = {
  onMapped: (index: number, regionId?: string) => Promise<void>; outputs: VjDeckState['outputs']; configuration: VjConfiguration;
  assets: readonly LinkMediaAsset[]; projectPath: string | null; initialAsset: LinkMediaAsset | null;
  preview: VjCanvasPreview;
  monitorIndex: number | null; monitorRegion: string | null; onMonitor: (index: number) => void;
  onDragActive: (active: boolean) => void;
  save: (next: VjConfiguration) => boolean;
};

export function VjOutputMapping({ onMapped, outputs, configuration, save, assets, projectPath, initialAsset, preview, monitorIndex, monitorRegion, onMonitor, onDragActive }: Props): JSX.Element {
  const [displays, setDisplays] = useState<ObsProjectorDisplays | null>(null);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState('');
  const [logical, setLogical] = useState<number | null>(null);
  const [regionId, setRegionId] = useState('');
  const [useInitialAsset, setUseInitialAsset] = useState(Boolean(initialAsset));
  const [drafts, setDrafts] = useState<Record<string, VjRegion[]>>({});
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [error, setError] = useState('');
  const [receipt, setReceipt] = useState('');
  useEffect(() => {
    let active = true;
    void desktop.readObsProjectorDisplays().then(value => {
      if (!active) return;
      setDisplays(value);
      if (value.monitors.length === 1) {
        const index = value.monitors[0]!.monitorIndex;
        setSelected(String(index));
        onMonitor(index);
      }
    }).catch((failure: unknown) => {
      if (active) setError(failure instanceof Error ? failure.message : String(failure));
    });
    return () => { active = false; };
  }, [revision, onMonitor]);
  const monitor = displays?.monitors.find(entry => String(entry.monitorIndex) === selected);
  const key = monitor ? JSON.stringify([monitor, logical]) : '';
  const mapping = outputs.find(entry => entry.index === monitor?.monitorIndex && entry.label === monitor.monitorName);
  const logicalIndex = logical ?? mapping?.logicalIndex ?? monitor?.monitorIndex ?? 0;
  const logicalOptions = [...new Set([0, logicalIndex, ...configuration.screens.map(entry => entry.index), ...(displays?.monitors.map(entry => entry.monitorIndex) ?? [])])].sort((a, b) => a - b);
  const saved = configuration.screens.find(entry => entry.index === logicalIndex);
  const existing = (logical !== null && logical !== mapping?.logicalIndex ? saved?.regions : mapping?.regions) ?? saved?.regions ?? [{ ...newRegion(0), slice: mapping?.slice ?? FULL_VJ_SLICE, mesh: mapping?.mesh }];
  const regions = drafts[key] ?? (useInitialAsset && initialAsset ? existing.map((entry, index) => index === 0
    ? { ...entry, source: { kind: 'asset' as const, assetId: initialAsset.id, loop: true } } : entry) : existing);
  const region = regions.find(entry => entry.id === regionId) ?? regions[0]!;
  const parsed = vjRegionsSchema.safeParse(regions);
  const change = (next: VjRegion[]): void => { setDrafts(current => ({ ...current, [key]: next })); setReceipt(''); };
  const update = (next: VjRegion): void => change(regions.map(entry => entry.id === next.id ? next : entry));
  const inLayout = monitor?.monitorIndex === monitorIndex && monitorRegion === null;
  const saveScreen = (_display: NonNullable<typeof monitor>, next: VjRegion[]) => saveStageScreen(configuration, logicalIndex, next, save);
  const restoreDraft = (draft?: VjRegion[]): void => setDrafts(current => draft ? { ...current, [key]: draft }
    : Object.fromEntries(Object.entries(current).filter(([entry]) => entry !== key)));
  const liveDrag = useVjGeometryDrag({
    monitor, connection: displays?.connection, applied: mapping?.regions, regions, originalDraft: drafts[key],
    isApplying: () => working.current, setBusy, setActive: onDragActive, stage: change, restore: restoreDraft, showError: setError,
    save: (display, next) => setReceipt(saveScreen(display, next) ? '已保存大屏位置。' : '大屏已更新，工程保存失败。'),
    clearFeedback: () => { setError(''); setReceipt(''); }
  });

  const run = async (mode: 'apply' | 'open' | 'test' | 'show' | 'confirm' | 'cancel', candidate = regions, focus = region.id, keepLayout = false): Promise<void> => {
    const checked = vjRegionsSchema.safeParse(candidate);
    if (!monitor || !displays || working.current || liveDrag.pending() || (mode !== 'test' && !checked.success)) return;
    working.current = true;
    setBusy(true); setError(''); setReceipt('');
    try {
      if (mode === 'show' || mode === 'confirm' || mode === 'cancel') {
        if (mode === 'confirm' && (!mapping?.regions || mapping.logicalIndex !== logicalIndex)) {
          await desktop.mapVjOutput({ connection: displays.connection, monitor, slice: FULL_VJ_SLICE, regions, open: false,
            assets: projectPath ? vjRegionMedia({ mediaAssets: [...assets], vj: configuration }, projectPath, regions) : [] });
          if (!saveScreen(monitor, regions)) throw new Error('大屏布局未能保存，请检查工程后重试');
        }
        await desktop.setVjTestPattern({ connection: displays.connection, monitor, enabled: mode === 'show', identify: mode, logicalIndex });
        setReceipt(mode === 'show' ? '请在舞台上核对编号和向上箭头。' : mode === 'confirm' ? '已确认这块舞台屏。' : '已关闭编号。');
      } else if (mode === 'test') {
        await desktop.setVjTestPattern({ connection: displays.connection, monitor, enabled: !mapping?.test });
        setReceipt(mapping?.test ? '已关闭校正测试图。' : '已显示网格、中心线和色条。');
      } else if (checked.success) {
        const live = checked.data[0]!;
        if (!projectPath && checked.data.some(entry => entry.source?.kind === 'asset')) throw new Error('请先保存工程，再把素材应用到大屏。');
        const media = projectPath ? vjRegionMedia({ mediaAssets: [...assets], vj: configuration }, projectPath, checked.data) : [];
        await desktop.mapVjOutput({ connection: displays.connection, monitor, slice: live.slice, mesh: live.mesh ?? null, regions: checked.data, open: mode === 'open', assets: media });
        const stored = saveScreen(monitor, checked.data);
        setUseInitialAsset(false);
        restoreDraft();
        setReceipt(mode === 'open' ? 'OBS 已接受投影请求，请在显示器确认画面。' : stored ? '已应用并保存到工程。' : '大屏已更新，工程保存失败。');
      }
      await onMapped(monitor.monitorIndex, mode !== 'apply' || keepLayout ? undefined : focus);
    } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
    finally { working.current = false; setBusy(false); }
  };
  const commitGesture = (next: VjRegion): void => {
    const candidate = regions.map(entry => entry.id === next.id ? next : entry);
    change(candidate);
    if (mapping?.regions && !drafts[key] && !useInitialAsset) void run('apply', candidate, next.id, inLayout);
  };
  const layout = monitor && inLayout && preview.outputHost ? createPortal(<VjRegionCanvas regions={regions} selected={region.id}
    select={setRegionId} disabled={busy} size={vjCanvasSize(preview.width, preview.height)}
    previewPosition={(id, value) => liveDrag.preview(id, { kind: 'destination', value })}
    cancelDrag={liveDrag.cancel}
    commit={(id, destination) => {
      const item = regions.find(entry => entry.id === id);
      if (item && !liveDrag.finish(id, { kind: 'destination', value: destination })) commitGesture({ ...item, destination });
    }}
    assign={(id, assetId) => {
      const item = regions.find(entry => entry.id === id);
      const asset = assets.find(entry => entry.id === assetId);
      if (!item || !asset || asset.kind === 'audio') return;
      setRegionId(id);
      commitGesture({ ...item, source: { kind: 'asset', assetId, loop: true } });
    }} />, preview.outputHost) : null;
  return <div className="vj-live-input">
    {layout}
    <Field stacked label="OBS 投影显示器">{field => <Select {...field} value={selected} disabled={!displays?.monitors.length || busy}
      onChange={event => {
        const next = event.currentTarget.value;
        liveDrag.cancel(); setLogical(null); setSelected(next); setRegionId(''); setReceipt(''); setError('');
        if (next !== '') onMonitor(Number(next));
      }}>
      <option value="">{displays?.monitors.length === 0 ? 'OBS 没有读到显示器' : '选择显示器'}</option>
      {displays?.monitors.map(entry => <option key={entry.monitorIndex} value={entry.monitorIndex}>{entry.monitorName} · {entry.monitorWidth} × {entry.monitorHeight}</option>)}
    </Select>}</Field>
    {monitor && <>
      <Field stacked label="工程里的舞台屏">{field => <Select {...field} value={logicalIndex} disabled={busy || mapping?.identifying}
        onChange={event => setLogical(Number(event.currentTarget.value))}>{logicalOptions.map(index =>
          <option key={index} value={index}>舞台屏 {index + 1}</option>)}</Select>}</Field>
      <p>{mapping?.confirmed && mapping.logicalIndex === logicalIndex ? '此舞台屏已由操作员确认' : '等待现场确认'} · 屏幕 {monitor.monitorIndex + 1}</p>
      {mapping?.identifying ? <div className="vj-map-fields">
        <Button size="sm" variant="primary" disabled={busy} onClick={() => void run('confirm')}>就是这块屏</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run('cancel')}>取消识别</Button>
      </div> : <Button size="sm" variant="primary" disabled={busy} onClick={() => void run('show')}>显示屏幕编号</Button>}
      <details><summary>分区或校正</summary><div className="vj-live-input">
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => void run('test')}>
        {mapping?.test ? '关闭校正测试图' : '显示校正测试图'}
      </Button>
      <Field stacked label="输出区域">{field => <Select {...field} value={region.id} disabled={busy} onChange={event => setRegionId(event.currentTarget.value)}>
        {regions.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
      </Select>}</Field>
      <div className="vj-map-fields">
        <Button size="sm" variant="secondary" disabled={busy || regions.length >= 12} onClick={() => {
          const added = newRegion(regions.length); change([...regions, added]); setRegionId(added.id);
        }}>添加区域</Button>
        <Button size="sm" variant="secondary" disabled={busy || regions.length < 2}
          onClick={() => { change(regions.filter(entry => entry.id !== region.id)); setRegionId(''); }}>移除当前区域</Button>
      </div>
      <div className="vj-map-fields">
        <Button size="sm" variant="secondary" aria-pressed={inLayout} disabled={busy} onClick={() => onMonitor(monitor.monitorIndex)}>在右侧摆位</Button>
        <Button size="sm" variant="secondary" disabled={busy || !mapping?.regions?.some(entry => entry.id === region.id)}
          onClick={() => void onMapped(monitor.monitorIndex, region.id).catch((failure: unknown) => setError(failure instanceof Error ? failure.message : String(failure)))}>
          监看当前区域
        </Button>
      </div>
      <div className="vj-map-fields">
        <Button size="sm" variant="secondary" disabled={!parsed.success || busy} onClick={() => void run('apply')}>应用映射</Button>
        <Button size="sm" variant="primary" disabled={!parsed.success || (displays?.monitors.length ?? 0) < 2} loading={busy} onClick={() => void run('open')}>输出到此屏</Button>
      </div>
      <VjRegionControls key={region.id + key} region={region} update={update} commit={commitGesture} liveDrag={liveDrag} disabled={busy}
        assets={assets} mix={configuration.mix} projectPath={projectPath} preview={preview} />
      {!parsed.success && <p className="device-error" role="alert">请检查区域名称、边界、网格或遮罩。</p>}
      <Button size="sm" variant="secondary" disabled={busy} onClick={() => update({ ...region, slice: FULL_VJ_SLICE })}>重置取景</Button>
      </div></details>
    </>}
    <Button size="sm" variant="secondary" disabled={busy} onClick={() => { setDisplays(null); setSelected(''); setReceipt(''); setError(''); setRevision(value => value + 1); }}>刷新显示器</Button>
    {!displays && !error && <p role="status">正在读取 OBS 显示器…</p>}
    {error && <p role="alert" className="device-error">{error}</p>}
    {receipt && <p role="status">{receipt}</p>}
  </div>;
}

function saveStageScreen(configuration: VjConfiguration, index: number, regions: VjRegion[], save: Props['save']): boolean {
  const current = useDocumentStore.getState().project?.vj ?? configuration;
  return save({ ...current, screens: [...current.screens.filter(entry => entry.index !== index), { index, regions }] });
}
