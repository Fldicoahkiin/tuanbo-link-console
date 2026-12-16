import { useEffect, useRef, useState } from 'react';
import type { PixelMaterial } from '@tb/schema';
import type { SetupImport } from '../view-models/madrix-setup';
import { PixelOutputSettings } from './PixelOutputSettings';
import { Button, Dialog, Select } from '../ui';
import type { ImportResponse } from './madrix-setup.worker';

export function MadrixSetupImport({ apply, close, place, resize, reviewStage }: {
  place?: ((entries: { offset: number; material: PixelMaterial }[]) => void) | undefined;
  reviewStage?: ((stage: NonNullable<SetupImport['stage']>) => void) | undefined;
  resize?: ((matrix: NonNullable<SetupImport['matrix']>) => void) | undefined;
  apply: (result: SetupImport, side: 'A' | 'B') => Promise<string>; close: () => void;
}) {
  const [result, setResult] = useState<SetupImport | null>(null);
  const [includePartial, setPartial] = useState(false);
  const [side, setSide] = useState<'A' | 'B'>('A');
  const [filename, setFilename] = useState(''), [busy, setBusy] = useState(false);
  const [error, setError] = useState(''), [report, setReport] = useState('');
  const [placed, setPlaced] = useState(false), [resized, setResized] = useState(false);
  const [writing, setWriting] = useState(false);
  const [page, setPage] = useState(0);
  const worker = useRef<Worker | null>(null);
  useEffect(() => () => worker.current?.terminate(), []);
  function read(file: File) {
    worker.current?.terminate(); setPartial(false); setPlaced(false); setResized(false); setPage(0); setResult(null); setReport(''); setError(''); setFilename(file.name); setBusy(true);
    function finish() { worker.current?.terminate(); worker.current = null; setBusy(false); }
    try {
      const reader = new Worker(new URL('./madrix-setup.worker.ts', import.meta.url), { type: 'module' });
      worker.current = reader;
      reader.onmessage = (event: MessageEvent<ImportResponse>) => {
        finish();
        if ('error' in event.data) setError(event.data.error); else setResult(event.data.result);
      };
      reader.onerror = e => { finish(); setError('读取工程失败：' + e.message); };
      reader.postMessage(file);
    } catch (e) { finish(); setError(String(e)); }
  }
  const total = result?.slots.length ?? 0, complete = result?.slots.filter(s => s.scene).length ?? 0;
  const partial = result?.slots.filter(s => s.partial).length ?? 0;
  const slots = (result?.slots ?? []).map(s => includePartial && s.partial ? { ...s, scene:s.partial } : s);
  const count = complete + (includePartial ? partial : 0);
  const byId = new Map(slots.map(slot => [slot.bank * 256 + slot.slot, slot.needsTriggers ? undefined : slot.scene]));
  const sequence = (result?.cues ?? []).flatMap(cue => {
    const scene = byId.get(cue.bank * 256 + cue.slot);
    if (!scene) return [];
    const { sceneName, script, layers, ...paint } = scene;
    const material: PixelMaterial = { ...paint, layers, name: cue.name || sceneName || '导入场景', durationMs: cue.duration, script };
    if (result?.globalScript) {
      material.layers = [{ ...paint, mixLayers: layers, blend: 'normal', opacity: 1, postScript: script }];
      material.script = result.globalScript;
    }
    return [{ offset: cue.start, material }];
  });
  async function saveScenes() {
      if (!result) return;
      setWriting(true);
      try { setReport(await apply({...result,slots},side)); setError(''); } catch (e) { setError('导入失败：' + String(e)); } finally { setWriting(false); }
  }
  return <Dialog title="导入 MADRIX 工程" onClose={() => { if (!writing) close(); }} size="lg" actions={<>
    <Button variant="ghost" disabled={writing} onClick={close}>{report ? '完成' : '取消'}</Button>
    <Button variant="primary" disabled={!result || !count || !!report || writing} onClick={() => void saveScenes()}>导入 {count} 个场景</Button></>}>
    <div className="lamp-setup-import">
      <label>工程或场景文件<input aria-label="选择 MADRIX 工程" type="file" disabled={writing} accept=".msz,.msx,.mspz,.mspx" onChange={e => {
        const file = e.target.files?.[0]; e.target.value = ''; if (file) read(file);
      }} /></label>
      {busy && <p role="status">正在读取 {filename}…</p>}
      {result && <><p>{filename} · 共 {total} 个场景，可转换 {complete} 个。效果使用灯箱算法重建，原厂特有参数可能影响画面。</p>
        {partial > 0 && <label><input type="checkbox" checked={includePartial} disabled={writing || !!report || placed}
          onChange={e => setPartial(e.target.checked)} />同时取回另外 {partial} 个场景的可用图层（缺少的效果见下表）</label>}
        <label>导入到 <Select value={side} disabled={!!report || writing} onChange={e => setSide(e.target.value === 'B' ? 'B' : 'A')}><option value="A">左路</option><option value="B">右路</option></Select></label>
        <p>场景格号保留，已占用的库会移到空闲库。{result.globalScript ? '本次同时应用工程中的总输出宏。' : ''}</p>
        {result.sections.length > 0 && <p>转换说明：{result.sections.join('、')}</p>}
        {result.route && <details><summary>原厂 sACN 路由 · {(result.route.bindings?.length ?? 0)+1} 路输出，共 {result.route.universes + (result.route.bindings ?? []).reduce((sum,b)=>sum+b.universes,0)} 个域</summary>
          <PixelOutputSettings imported={result.route} disabled={false} onBusy={setWriting} /></details>}
        {result.stage && <Button size="sm" disabled={!reviewStage || writing} onClick={() => result.stage && reviewStage?.(result.stage)}>核对导入的 {result.stage.groups.length} 组配灯</Button>}
        {result.matrix && <div>工程画布 {result.matrix.width} × {result.matrix.height} × {result.matrix.depth}
          <Button size="sm" disabled={!resize || resized} onClick={() => {
            try { if (result.matrix) resize?.(result.matrix); setResized(true); setError(''); } catch (e) { setError(String(e)); }
          }}>{resized ? '已应用尺寸' : '本首歌采用此尺寸'}</Button></div>}
        {result.cues.length > 0 && <div>顺序 Cue {result.cues.length} 个，可放置 {sequence.length} 个。跳过的场景保留空位，按原时长直切。
          <Button size="sm" disabled={!place || placed || !sequence.length} onClick={() => {
            try { place?.(sequence); setPlaced(true); setError(''); } catch (e) { setError(String(e)); }
          }}>{placed ? '已放入节目' : '从播放头写入节目时间线'}</Button></div>}
        <table><thead><tr><th>库 / 格</th><th>场景</th><th>转换结果</th></tr></thead>
          <tbody>{result.slots.slice(page * 12, page * 12 + 12).map(s => <tr key={s.bank * 256 + s.slot}>
            <td>{s.bank + 1} / {s.slot + 1}</td><td>{s.name}</td><td>{s.scene ? (s.needsTriggers ? '需录入触发 · ' : '可导入 · ') + s.effects.length + ' 层' : (s.partial ? '可取回 ' + (s.partial.layers?.length ?? 0) + ' 层 · ' : '跳过 · ') + s.issues.join('、')}</td>
          </tr>)}</tbody></table>
        {total > 12 && <div><Button size="sm" disabled={!page} onClick={() => setPage(page - 1)}>上一页</Button>
          <span>{page + 1} / {Math.ceil(total / 12)}</span><Button size="sm" disabled={(page + 1) * 12 >= total} onClick={() => setPage(page + 1)}>下一页</Button></div>}</>}
      {error && <p role="alert">{error}</p>}{report && <p role="status">导入完成 · {report}</p>}
    </div>
  </Dialog>;
}
