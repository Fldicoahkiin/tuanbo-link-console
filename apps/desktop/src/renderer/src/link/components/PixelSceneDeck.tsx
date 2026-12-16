import { readPositionPath } from '../view-models/madrix-position';
import { deskMaterialDrag } from './pixel-timeline-actions';
import { compilePixelMotion } from '@tb/core/link';
import { PixelCaptionFields, createPixelCaption } from './PixelCaptionFields';
import type { SetupSlot } from '../view-models/madrix-setup';
import { readScenes, writeScenes } from '../stores/pixel-scene-library';
export type { DeskScene } from '@tb/schema';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { z } from 'zod';
import { triggeredEffects, deskSceneSchema as sceneSchema, type DeskScene, pixelEffectLayerSchema, pixelPaintSchema, type PixelMaterial, type PixelPaint } from '@tb/schema';
import { Button, Select, TextInput } from '../ui';
import { PixelDisplayMacroFields } from './PixelDisplayMacroFields';
import { PixelScriptFields } from './PixelScriptFields';
import { pixelBlendNames } from './PixelMaterialFields';
import { PresetSample } from './PixelPresetSample';
import { ownKeys } from '../keys/key-owner';
import { pixelEffects, pixelPresetCatalog } from '../view-models/pixel-materials';

type Side = 'A' | 'B';
// The library belongs to the workstation. Loading a song may remount its editor.
const deckViews = new Map<Side, { slot: number; bank: number; page: number }>();
type Look = { name: string; paint: PixelPaint };
function look(name: string, effect: PixelPaint['effect'], color: string, secondColor: string, periodMs: number): Look {
  return { name, paint: { effect, color, secondColor, periodMs } };
}
// Slot numbers are persistent. Append future looks without changing existing positions.
const looks: Look[] = [
  ...[0, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26].map(id => {
    const material = pixelPresetCatalog.get('preset:' + id)!;
    return { name: material.name, paint: pixelPaintSchema.strip().parse(material) };
  }),
  look('紫色波浪', 'wave', '#df79bd', '#432572', 3000),
  look('扩散光环', 'rings', '#ffbb70', '#62325c', 2400),
  look('蓝色流光', 'plasma', '#30d4db', '#492784', 3200),
  look('棋盘', 'checker', '#fed272', '#194067', 1000),
  look('斜向追光', 'diagonal', '#62dfbb', '#184239', 1200),
  look('纵向追光', 'vertical', '#88baff', '#183963', 1500),
  look('前后追光', 'depthChase', '#fb8967', '#46245c', 1800),
  look('金色扫光', 'wipe', '#ffcc64', '#6d431c', 2000),
  look('暖白常亮', 'solid', '#ffe2b9', '#000000', 2000),
  look('蓝紫渐变', 'gradient', '#526afa', '#c362d7', 3000),
  look('红色脉冲', 'pulse', '#ff626a', '#410f32', 800),
  look('冰蓝追光', 'chase', '#c1fbff', '#116d9d', 500)
];
const pageSize = 64;
const searchPageSize = 12;
const faderKeys = ownKeys('ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End');
const bankSize = 256;
const banks = 256;
const bankOptions = Array.from({ length: banks }, (_, i) => <option key={i} value={i}>{i + 1}</option>);
const blank: DeskScene = { effect: 'solid', color: '#000000', secondColor: '#409cff', periodMs: 2000 };
const prefix = (side: Side) => 'tblink.lamp.scene.v1.' + side + '.';
const slotNumber = (index: number) => index % bankSize + 1;
const bankNumber = (index: number) => Math.floor(index / bankSize) + 1;
const nameOf = (scene: DeskScene | undefined, index: number) => scene?.sceneName ||
  (scene ? (looks[index]?.paint.effect === scene.effect ? looks[index].name : pixelEffects[scene.effect]) : '空场景');

const bankPrefix = (side: Side) => 'tblink.lamp.bank.v1.' + side + '.';
const bankFile = z.object({ format: z.literal('tblink-lamp-bank'), version: z.literal(1),
  slots: z.array(z.tuple([z.number().int().min(0).max(bankSize - 1), sceneSchema])).min(1).max(bankSize)
}).strict().refine(file => new Set(file.slots.map(([slot]) => slot)).size === file.slots.length, '场景编号重复');
const bankByteLimit = 128 * 1024 * 1024;
const setupFile = z.array(z.tuple([z.number().int().min(0).max(banks * bankSize - 1), sceneSchema])).max(banks * bankSize);
export function usePixelSceneDeck(side: Side) {
  const [initial] = useState(() => {
    const scenes: Record<number, DeskScene> = Object.fromEntries(looks.map((entry, i) => [i, entry.paint]));
    let error = '';
    try {
      const keys = Object.keys(localStorage);
      for (const id of keys.filter(value => value.startsWith(bankPrefix(side)))) {
        const bank = Number(id.slice(bankPrefix(side).length));
        if (!Number.isInteger(bank) || bank < 0 || bank >= banks) continue;
        try {
          const file = bankFile.parse(JSON.parse(localStorage.getItem(id)!));
          for (const [slot, scene] of file.slots) scenes[bank * bankSize + slot] = scene;
        } catch { error = '部分场景库未能读取。'; }
      }
      for (const id of keys.filter(value => value.startsWith(prefix(side)))) {
        const at = Number(id.slice(prefix(side).length));
        if (!Number.isInteger(at) || at < 0 || at >= banks * bankSize) continue;
        try { scenes[at] = sceneSchema.parse(JSON.parse(localStorage.getItem(id)!)); }
        catch { error = '部分场景未能读取，请检查本机场景库。'; }
      }
    } catch { error = '本机场景库无法读取。'; }
    return { scenes, error };
  });
  const [scenes, setScenes] = useState(initial.scenes);
  const [slot, select] = useState(() => deckViews.get(side)?.slot ?? looks.findIndex(entry => entry.paint.effect === (side === 'A' ? 'chase' : 'wave')));
  const [bank, setBank] = useState(() => deckViews.get(side)?.bank ?? 0);
  const [page, setPage] = useState(() => deckViews.get(side)?.page ?? Math.floor(slot % bankSize / pageSize));
  useLayoutEffect(() => { deckViews.set(side,{slot,bank,page}); }, [side,slot,bank,page]);
  const [message, setMessage] = useState(initial.error);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let live = true;
    readScenes(side).then(saved => {
      if (live) { setScenes(previous => ({ ...previous, ...saved })); setReady(true); }
    }).catch(() => { if (live) setMessage('本机场景库无法读取，请检查存储空间后重新打开灯箱。'); });
    return () => { live = false; };
  }, [side]);
  const [selectedLayer, setLayer] = useState(-1);
  const scene = scenes[slot] ?? blank;
  const layers = scene.layers ?? [];
  const paint = layers[selectedLayer] ?? scene;
  function replace(next: DeskScene) {
    setScenes(previous => ({ ...previous, [slot]: next }));
    setMessage('');
  }
  function change(value: PixelPaint) {
    if (selectedLayer < 0) replace({ ...scene, ...value });
    else replace({ ...scene, layers: layers.map((layer, i) => i === selectedLayer ? { ...layer, ...value } : layer) });
  }
  async function save() {
    try { await writeScenes(side, [[slot, scene]], true); setMessage('第 ' + slotNumber(slot) + ' 格已保存'); }
    catch { setMessage('本机无法保存场景，请检查存储空间。'); }
  }
  function choose(index: number, value = scenes[index]) {
    const top = value?.effect === 'solid' && value.color === '#000000' ? value.layers?.reduce((top, layer, i) => layer.hidden ? top : i, -1) : undefined;
    select(index); setLayer(top ?? -1); setBank(bankNumber(index) - 1); setPage(Math.floor((index % bankSize) / pageSize)); setMessage('');
  }
  async function importBank(file: File) {
    try {
      if (file.size > bankByteLimit) throw new Error('场景库文件超过 128 MB');
      const data = bankFile.parse(JSON.parse(await file.text()));
      const occupied = new Set(Object.keys(scenes).map(id => Math.floor(Number(id) / bankSize)));
      let target = 0;
      while (occupied.has(target)) target++;
      if (target >= banks) throw new Error('没有空闲的场景库');
      await writeScenes(side, data.slots.map(([id, scene]) => [target * bankSize + id, scene]), false);
      setScenes(previous => ({ ...previous, ...Object.fromEntries(data.slots.map(([id, scene]) => [target * bankSize + id, scene])) }));
      choose(target * bankSize + data.slots[0]![0]); setMessage('已导入到库 ' + (target + 1));
    } catch (reason) { setMessage('导入失败：' + (reason instanceof Error ? reason.message : String(reason))); }
  }
  async function importSetup(slots: SetupSlot[]): Promise<string> {
    if (!ready) throw new Error('请等本机场景库读取完成');
    const usable = slots.flatMap(slot => slot.scene ? [{ bank: slot.bank, slot: slot.slot, scene: slot.scene }] : []);
    if (!usable.length) throw new Error('没有可导入的场景');
    const sourceBanks = [...new Set(usable.map(s => s.bank))].sort((a,b) => a - b);
    const occupied = new Set(Object.keys(scenes).map(id => Math.floor(Number(id) / bankSize)));
    const mapping = new Map<number,number>();
    for (const bank of sourceBanks) if (!occupied.has(bank)) { mapping.set(bank, bank); occupied.add(bank); }
    for (const bank of sourceBanks) {
      if (mapping.has(bank)) continue;
      let target = 0; while (occupied.has(target)) target++;
      if (target >= banks) throw new Error('空闲场景库不足');
      mapping.set(bank,target); occupied.add(target);
    }
    const imported = setupFile.parse(usable.map(s => [mapping.get(s.bank)! * bankSize + s.slot, s.scene]));
    await writeScenes(side, imported, false);
    setScenes(previous => ({ ...previous, ...Object.fromEntries(imported) }));
    choose(imported[0]![0], imported[0]![1]);
    const message = sourceBanks.map(b => '原库 ' + (b + 1) + ' → 本机库 ' + (mapping.get(b)! + 1)).join('，');
    setMessage(message);
    return message;
  }
  function exportBank() {
    const slots = Object.entries(scenes).filter(([i]) => Math.floor(Number(i) / bankSize) === bank)
      .map(([i, scene]) => [Number(i) % bankSize, scene]);
    if (!slots.length) { setMessage('当前库没有可导出的场景'); return; }
    const data = JSON.stringify({ format: 'tblink-lamp-bank', version: 1, slots });
    const blob = new Blob([data], { type: 'application/json' });
    if (blob.size > bankByteLimit) { setMessage('当前库超过 128 MB，无法导出。'); return; }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a'); link.href = url; link.download = side + '路场景库-' + (bank + 1) + '.tblbank';
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return { side, ready, scenes, scene, slot, page, bank, importSetup, importBank, exportBank, paint, message, change, save, setPage, choose,
    setBank: (next: number) => { setBank(next); setPage(0); }, selectedLayer, setLayer, replace,
    load: (next: DeskScene) => { replace(next); setLayer(-1); } };
}
type Deck = ReturnType<typeof usePixelSceneDeck>;

export function DeskMatrix({ canvas, label, material }: { material?: () => PixelMaterial; canvas: RefObject<HTMLCanvasElement>; label: string }) {
  return <div className="lamp-desk-monitor" {...(material && deskMaterialDrag(material))}><div className="lamp-matrix-image">
    <canvas ref={canvas} aria-label={label} />
  </div></div>;
}

type SceneClipboard = { copiedScene: DeskScene | null; copyScene: (scene: DeskScene) => void };
export function PixelSceneDeck({ deck, canvas, bpm, copiedScene, copyScene, size, duration, deskTime }: SceneClipboard & { duration: number; deskTime: () => number; size: { width: number; height: number }; deck: ReturnType<typeof usePixelSceneDeck>; canvas: RefObject<HTMLCanvasElement>; bpm?: number | null }) {
  const { side, paint, change } = deck;
  const label = side === 'A' ? '左路' : '右路';
  const [panel, setPanel] = useState<'参数' | '效果库' | '图层' | '宏' | '场景管理'>('参数');
  const materialFor = (value: DeskScene, index: number): PixelMaterial => {
    const { sceneName, ...paint } = value;
    return { ...paint, name: sceneName || nameOf(value, index), durationMs: duration };
  };
  const pageCount = Math.ceil(bankSize / pageSize);
  const first = deck.bank * bankSize + deck.page * pageSize;
  const periods = Array.from(new Set([100, 250, 500, 1000, 2000, 3000, 4000, 8000, paint.periodMs])).sort((a, b) => b - a);
  if (!deck.ready) return <section className="lamp-desk-panel" role="status">{deck.message || '正在读取场景库…'}</section>;
  return <section className="lamp-desk-panel" aria-label={side + ' 路灯效'}>
    <header><strong>{label}预览</strong><span>{bankNumber(deck.slot) + ' / ' + String(slotNumber(deck.slot)).padStart(2, '0')} · {nameOf(deck.scenes[deck.slot], deck.slot)}</span></header>
    <div className="lamp-monitor-row"><DeskMatrix canvas={canvas} label={side + ' 路预览'} material={() => materialFor(deck.scene, deck.slot)} />
      <label className="lamp-monitor-fader">速度<input type="range" aria-label={label + '速度'} {...faderKeys} min={0} max={periods.length - 1}
        value={periods.indexOf(paint.periodMs)} aria-valuetext={'每轮 ' + paint.periodMs / 1000 + ' 秒'}
        onChange={e => change({ ...paint, periodMs: periods[e.currentTarget.valueAsNumber]! })} /></label></div>
    <div className="lamp-bank-bar"><strong>{label}场景</strong>
      <label>库 <Select width="auto" aria-label={label + '库编号'} value={deck.bank} onChange={e => deck.setBank(Number(e.target.value))}>
        {bankOptions}</Select></label>
      <Select width="auto" aria-label={label + '场景库'} value={deck.page} onChange={e => deck.setPage(Number(e.target.value))}>
        {Array.from({ length: pageCount }, (_, i) => <option key={i} value={i}>{i * pageSize + 1}–{(i + 1) * pageSize}</option>)}
      </Select></div>
    <div className="lamp-scene-grid" role="group" aria-label={label + '场景格'}>
      {Array.from({ length: Math.min(pageSize, bankSize - deck.page * pageSize) }, (_, i) => {
        const index = first + i;
        const current = deck.scenes[index];
        const name = nameOf(current, index);
        return <Button key={index} size="sm" variant="secondary" aria-pressed={index === deck.slot} data-filled={!!current} aria-label={slotNumber(index) + ' · ' + name} {...(current ? deskMaterialDrag(() => materialFor(current, index)) : { title: name })} onClick={() => deck.choose(index)}>
          <small>{slotNumber(index)}</small>
          <i aria-hidden="true" style={{ backgroundColor: current?.color }} /></Button>;
      })}
    </div>
    <div className="lamp-bank-bar lamp-deck-tabs" role="group" aria-label={label + '编辑工具'}>
      {(['参数', '效果库', '图层', '宏', '场景管理'] as const).map(tab => <Button key={tab} size="sm" variant="ghost" aria-pressed={panel === tab} onClick={() => setPanel(tab)}>{tab}</Button>)}
      <Button size="sm" variant="ghost" onClick={() => void deck.save()}>保存本格</Button></div>
    {panel === '效果库' && <EffectBrowser deck={deck} duration={duration} />}
    {panel === '宏' && <section className="lamp-library" aria-label="场景宏"><span>{deck.selectedLayer < 0 ? '整格混合后执行' : '在所选图层混合前执行'}</span>
      {['simpleShape','shapeField'].includes(paint.effect) && <PositionPathFields paint={paint} change={change} />}
      {paint.effect === 'rings' && <CenterMotionFields paint={paint} change={change} />}
      {deck.selectedLayer >= 0 && deck.scene.layers?.[deck.selectedLayer] && <PixelDisplayMacroFields key={side + ':' + deck.slot + ':' + deck.selectedLayer} layer={deck.scene.layers[deck.selectedLayer]!} height={size.height}
        apply={displayMacro => deck.replace({...deck.scene,layers:deck.scene.layers?.map((layer,i)=>i===deck.selectedLayer?{...layer,displayMacro}:layer)})} />}
      <PixelScriptFields expanded script={deck.selectedLayer < 0 ? deck.scene.script : deck.scene.layers?.[deck.selectedLayer]?.postScript} apply={script => {
        if (deck.selectedLayer < 0) deck.replace({ ...deck.scene, script });
        else deck.replace({ ...deck.scene, layers: deck.scene.layers?.map((layer, i) => i === deck.selectedLayer ? { ...layer, postScript: script } : layer) });
      }} /></section>}
    {panel === '图层' && <DeckLayers deck={deck} size={size} />}
    {panel === '场景管理' && <SceneManager deck={deck} copiedScene={copiedScene} copyScene={copyScene} />}
    {panel === '参数' && <div className="lamp-deck-controls">
      {triggeredEffects.some(effect => effect === paint.effect) && <TriggerPads paint={paint} change={change} duration={duration} deskTime={deskTime} />}
      {paint.effect === 'frequencyFlash' && <label>监听频率<Select value={paint.flashBand ?? 8} onChange={e => change({ ...paint, flashBand:Number(e.target.value) })}>
        {Array.from({length:32},(_,i) => <option key={i} value={i}>{Math.round(20*1000**(i/32))}–{Math.round(20*1000**((i+1)/32))} Hz</option>)}</Select></label>}
      {paint.effect === 'noteFlash' && <label>监听音级<Select value={paint.flashNote ?? 9} onChange={e => change({ ...paint, flashNote:Number(e.target.value) })}>
        {['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'].map((note,i) => <option key={note} value={i}>{note}</option>)}</Select></label>}
      {paint.effect === 'morse' && <label>灯语文字<TextInput aria-label="灯语文字" value={paint.signal?.text ?? 'MADRIX'} maxLength={256} placeholder="输入字母、数字或空格"
        onChange={e => { if (/^[A-Za-z0-9 ]*$/.test(e.target.value)) change({ ...paint,signal:{ fadeIn:0.5,fadeOut:0.5,loop:true,...paint.signal,text:e.target.value } }); }} /></label>}
      {(paint.effect === 'simpleShape' || paint.effect === 'shapeField') && <label>形状<Select value={paint.figure?.shape ?? 'rectangle'} onChange={e => {
        const figure = pixelPaintSchema.shape.figure.unwrap().parse({ cx:0.5,cy:0.5,width:0.6,height:0.6,outline:false,...paint.figure,shape:e.target.value });
        change({ ...paint,figure });
      }}>{[['rectangle','矩形'],['ellipse','椭圆'],['diamond','菱形'],['triangle','三角']].map(([value,name]) => <option key={value} value={value}>{name}</option>)}</Select></label>}
      {deck.selectedLayer >= 0 && <span>正在调整图层 {deck.selectedLayer + 1}</span>}
      <label>动效<Select aria-label={side + ' 路动效'} value={paint.effect} onChange={e => change({ ...paint, effect: pixelPaintSchema.shape.effect.parse(e.target.value) })}>
        {pixelPaintSchema.shape.effect.options.map(effect => <option key={effect} value={effect}>{pixelEffects[effect]}</option>)}</Select></label>
       {paint.palette && <div className="lamp-deck-actions"><span>色表 · {paint.palette.length} 色</span>
        <Button size="sm" variant="secondary" onClick={() => change({ ...paint, palette: undefined })}>改用主辅色</Button>
        {paint.palette.map((stop, i) => <input key={i} type="color" aria-label={'色标 ' + (i + 1)} value={stop.color}
          onChange={e => change({ ...paint, palette: paint.palette?.map((value,j) => j === i ? { ...value, color: e.target.value } : value) })} />)}</div>}
      <div className="lamp-colors">{(['color', 'secondColor'] as const).map((field, i) =>
        <label key={field}>{i ? '辅色' : '主色'}<input type="color" aria-label={side + (i ? ' 路辅色' : ' 路主色')} value={paint[field]} onChange={e => change({ ...paint, [field]: e.target.value })} /></label>)}
        <Button size="sm" variant="secondary" onClick={() => change({ ...paint, color: paint.secondColor, secondColor: paint.color })}>交换颜色</Button>
        <Button size="sm" variant="secondary" aria-pressed={!!paint.reverse} onClick={() => change({ ...paint, reverse: !paint.reverse })}>反向</Button></div>
      <div className="lamp-timing"><label>周期<Select aria-label={side + ' 路周期'} value={paint.periodMs} onChange={e => change({ ...paint, periodMs: Number(e.target.value) })}>
        {periods.slice().reverse()
          .map(ms => <option key={ms} value={ms}>{ms / 1000} 秒</option>)}</Select></label>
        {bpm && <Button size="sm" variant="secondary" onClick={() => change({ ...paint, periodMs: Math.max(100, Math.round(60000 / bpm)) })}>按歌曲一拍</Button>}</div>
    </div>}{deck.message && <span role="status">{deck.message}</span>}
  </section>;
}

function CenterMotionFields({paint,change}: {paint: PixelPaint; change: (value: PixelPaint) => void}) {
  const [error,setError] = useState('');
  async function readMotion(file: File) {
      try {
        if (file.size > 32768) throw new Error('宏文本超过 32 KB');
        const centerMotion = compilePixelMotion(await file.text());
        if (!centerMotion) throw new Error('文件没有支持的中心位置宏');
        change({ ...paint, centerMotion }); setError('');
      } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  return <><label>光环中心<Select value={paint.centerMotion ?? ''} onChange={e => {
    const centerMotion = pixelPaintSchema.shape.centerMotion.parse(e.target.value || undefined);
    change({ ...paint, centerMotion }); setError('');
  }}><option value="">固定</option><option value="horizontal">左右移动</option><option value="vertical">上下移动</option>
    <option value="clockwise">顺时针转动</option><option value="counterclockwise">逆时针转动</option></Select></label>
    <label>导入中心位置宏<input type="file" accept=".mms" onChange={e => {
      const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
      void readMotion(file);
    }} /></label>{error && <span role="alert">{error}</span>}</>;
}
function PositionPathFields({paint, change}: {paint: PixelPaint; change: (p: PixelPaint) => void}) {
  const [error,setError] = useState('');
  async function read(file: File) {
    try {
      if (file.size > 8192) throw new Error('位置宏超过 8 KB');
      change({...paint,positionPath:readPositionPath(await file.text())});
      setError('');
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }
  return <div><label>导入图形位置宏<input type="file" accept=".mms" onChange={e=>{
    const file=e.target.files?.[0]; e.target.value=''; if (file) void read(file);
  }} /></label>{paint.positionPath && <Button size="sm" onClick={()=>change({...paint,positionPath:undefined})}>移除位置宏</Button>}
    {error && <span role="alert">{error}</span>}</div>;
}
function TriggerPads({ paint, change, duration, deskTime }: { paint: PixelPaint; change: (p: PixelPaint) => void; duration: number; deskTime: () => number }) {
  const sequence = paint.triggers ?? { lengthMs:duration, hits:[] };
  function record(pad: number, atMs = deskTime() % sequence.lengthMs) {
    if (sequence.hits.length >= 4096) return;
    const hits = [...sequence.hits, { atMs, pad }].sort((a,b) => a.atMs-b.atMs);
    change({ ...paint, entryHitMs:undefined, triggers:{ ...sequence, hits } });
  }
  return <div><span>触发板 · 每 {sequence.lengthMs / 1000} 秒循环 · 已录 {sequence.hits.length} 次</span>
    <div className="lamp-deck-actions"><Button size="sm" variant="secondary"
      disabled={sequence.hits.length >= 4096 || sequence.hits.some(hit => hit.atMs === 0)}
      onClick={() => record(0, 0)}>第 0 秒触发</Button>{Array.from({length:10}, (_,i) => <Button key={i} size="sm" variant="secondary"
      disabled={sequence.hits.length >= 4096} aria-label={'录入触发 '+(i+1)} onClick={() => record(i)}>{i+1}</Button>)}
      <Button size="sm" variant="ghost" disabled={!sequence.hits.length} onClick={() => change({ ...paint,triggers:{lengthMs:duration,hits:[]} })}>清空触发</Button></div></div>;
}
const categories = {
  '触发': [...triggeredEffects],
  '声控与音高': ['audioEQ','levelMeter','levelColor','levelShape','toneColor','toneSpectrum','audioTubes','toneTubes','audioDrops','audioShapes','toneShapes','toneScroll','waveForm','waveGraph','frequencyFlash','noteFlash','audioColorScroll','noteDrops'],
  '动态纹理': ['fillDrops','flames','clouds','cells','noise','water','metaballs','drops','starfield','fluid','explosions','swarm'],
  '运动图形': ['simpleShape','shapeField','bounce','bars','snakeFill','randomFill','tubes','splitShapes','rotateShape','graph'],
  '颜色': ['levelSimulator','morse','colorCycle','solid', 'gradient', 'pulse', 'beatPulse', 'alternate'],
  '追光': ['chase', 'vertical', 'depthChase', 'diagonal', 'slideX', 'scanY', 'rain', 'radar'],
  '图案': ['checker', 'rings', 'wave', 'plasma', 'spiral', 'diamonds', 'sparkle', 'stripes', 'waves2d'],
  '转场': ['wipe', 'splitX', 'splitY', 'fillUp', 'curtain']
} satisfies Record<string, PixelPaint['effect'][]>;
const categoryNames = Object.keys(categories) as (keyof typeof categories)[];
function EffectBrowser({ deck, duration }: { deck: Deck; duration: number }) {
  const [query, search] = useState('');
  const [category, filter] = useState<keyof typeof categories | '全部'>('全部');
  const { paint } = deck;
  const samples = useMemo(() => {
    const base = pixelPaintSchema.strip().parse(paint);
    return Object.fromEntries(pixelPaintSchema.shape.effect.options.map(effect => [effect,
      { ...base, ...(paint === blank ? { color: '#409cff', secondColor: '#10152a' } : {}), effect, name: pixelEffects[effect], durationMs: 4000 }]));
  }, [paint]);
  const effects = (category === '全部' ? pixelPaintSchema.shape.effect.options : categories[category])
    .filter(effect => pixelEffects[effect].includes(query.trim()));
  return <section className="lamp-library" aria-label="效果库">
    <div className="lamp-library-filter"><TextInput aria-label="搜索效果" placeholder="搜索效果" value={query} onChange={e => search(e.target.value)} />
      <Select aria-label="效果分类" width="auto" value={category} onChange={e => filter(e.target.value as typeof category)}>
        {['全部', ...categoryNames].map(value => <option key={value}>{value}</option>)}</Select></div>
    <span>应用到{deck.selectedLayer < 0 ? '底层' : '图层 ' + (deck.selectedLayer + 1)}</span>
    <div className="lamp-effect-grid">{effects.map(effect => <Button size="sm" variant="secondary" key={effect}
      {...deskMaterialDrag(() => ({ ...samples[effect]!, durationMs: duration }))} aria-pressed={paint.effect === effect} onClick={() => deck.change(pixelPaintSchema.strip().parse(samples[effect]))}>
      <PresetSample material={samples[effect]!} />
      <span>{pixelEffects[effect]}</span></Button>)}</div>
    {!effects.length && <span>没有匹配的效果</span>}
  </section>;
}
function DeckLayers({ deck, size }: { deck: Deck; size: { width: number; height: number } }) {
  const { scene, selectedLayer: selected } = deck;
  const layers = scene.layers ?? [];
  const layer = layers[selected];
  function commit(next: typeof layers, index: number) { deck.replace({ ...scene, layers: next }); deck.setLayer(index); }
  function move(to: number) {
    if (!layer || to < 0 || to >= layers.length) return;
    const next = layers.slice(); next.splice(selected, 1); next.splice(to, 0, layer); commit(next, to);
  }
  const patch = (values: Partial<NonNullable<typeof layer>>) => commit(layers.map((entry, i) => i === selected ? { ...entry, ...values } : entry), selected);
  return <section className="lamp-library" aria-label="场景图层">
    <div className="lamp-bank-bar"><strong>从上到下叠放</strong><Button size="sm" variant="secondary" onClick={() =>
      commit([...layers, { ...pixelPaintSchema.strip().parse(deck.paint), blend: 'normal', opacity: 1 }], layers.length)}>添加效果层</Button><Button size="sm" variant="ghost" onClick={() => commit([...layers, { ...blank, label:'文字', blend:'normal', opacity:1, lettering:createPixelCaption(size) }],layers.length)}>添加文字层</Button></div>
    <div className="lamp-layer-list">{layers.map((entry, i) => <Button key={i} size="sm" variant="ghost" aria-pressed={selected === i} onClick={() => deck.setLayer(i)}>
      {i + 1} · {entry.credits ? '翻字字幕' : entry.displayMacro ? '实时文字宏' : entry.lettering?.text || (entry.textFrames ? '计数文字' : pixelEffects[entry.effect])}{entry.hidden ? '（隐藏）' : ''}</Button>).reverse()}
      <Button size="sm" variant="ghost" aria-pressed={selected < 0} onClick={() => deck.setLayer(-1)}>底层 · {pixelEffects[scene.effect]}</Button></div>
    {layer?.lettering && <PixelCaptionFields caption={layer.lettering} track={size} showRemove={false} change={lettering => patch({ lettering })} />}
    {layer && <><div className="lamp-deck-actions">
      <Button size="sm" variant="secondary" onClick={() => patch({ hidden: !layer.hidden })}>{layer.hidden ? '显示' : '隐藏'}</Button>
      <Button size="sm" variant="secondary" disabled={selected === layers.length - 1} onClick={() => move(selected + 1)}>上移</Button>
      <Button size="sm" variant="secondary" disabled={selected === 0} onClick={() => move(selected - 1)}>下移</Button>
      <Button size="sm" variant="secondary" onClick={() => commit([...layers.slice(0, selected + 1), { ...layer }, ...layers.slice(selected + 1)], selected + 1)}>复制层</Button>
      <Button size="sm" variant="secondary" onClick={() => commit(layers.filter((_, i) => i !== selected), Math.min(selected, layers.length - 2))}>移除层</Button>
    </div>
    <label>混合方式<Select value={layer.blend} onChange={e => patch({ blend: pixelEffectLayerSchema.shape.blend.parse(e.target.value) })}>
      {Object.entries(pixelBlendNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</Select></label>
    <label>不透明度<input type="range" {...faderKeys} min="0" max="100" value={Math.round(layer.opacity * 100)} onChange={e => patch({ opacity: e.target.valueAsNumber / 100 })} />
      <output>{Math.round(layer.opacity * 100)}%</output></label></>}
  </section>;
}
function SceneManager({ deck, copiedScene, copyScene }: SceneClipboard & { deck: Deck }) {
  const [query, search] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const [listPage, turn] = useState(0);
  const entries = useMemo(() => Object.entries(deck.scenes).filter(([id, scene]) =>
    nameOf(scene, Number(id)).includes(query.trim())), [deck.scenes, query]);
  const last = Math.max(0, Math.ceil(entries.length / searchPageSize) - 1), current = Math.min(last, listPage);
  return <section className="lamp-library" aria-label="场景管理">
    <label>本格名称<TextInput maxLength={100} value={deck.scene.sceneName ?? ''} placeholder={nameOf(deck.scene, deck.slot)}
      onChange={e => deck.replace({ ...deck.scene, sceneName: e.target.value })} /></label>
    <div className="lamp-deck-actions"><Button size="sm" variant="secondary" onClick={() => copyScene(deck.scene)}>复制本格</Button>
      <Button size="sm" variant="secondary" disabled={!copiedScene} onClick={() => { if (copiedScene) deck.load(copiedScene); }}>粘贴到本格</Button></div>
    <div className="lamp-deck-actions"><Button size="sm" variant="secondary" onClick={deck.exportBank}>导出当前库</Button>
      <Button size="sm" variant="secondary" onClick={() => fileInput.current?.click()}>导入到新库</Button>
      <input ref={fileInput} type="file" hidden accept=".tblbank" onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void deck.importBank(file); }} /></div>
    <TextInput placeholder="查找所有库中的场景" aria-label="查找场景" value={query} onChange={e => { search(e.target.value); turn(0); }} />
    <div className="lamp-layer-list">{entries.slice(current * searchPageSize, (current + 1) * searchPageSize).map(([id, scene]) => <Button key={id} size="sm" variant="ghost" onClick={() => deck.choose(Number(id))}>
      {bankNumber(Number(id))} / {slotNumber(Number(id))} · {nameOf(scene, Number(id))}</Button>)}</div>
    {last > 0 && <div className="lamp-deck-actions"><Button size="sm" variant="ghost" disabled={!current} onClick={() => turn(current - 1)}>上一页</Button>
      <span>{current + 1} / {last + 1}</span><Button size="sm" variant="ghost" disabled={current === last} onClick={() => turn(current + 1)}>下一页</Button></div>}
    {!entries.length && <span>没有匹配的场景</span>}
  </section>;
}
