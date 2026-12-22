import { useRef, useState, type PointerEvent } from 'react';
import { beatCardPositions, danceLayer, danceLayers, dancePoint, peakFraction, recommendedBeats } from '@tb/core/link';
import { cardEffectKinds, isCardEffect, choreographyKinds, isChoreography, type ChoreographyLayer, type ChoreographyPoint } from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { Button, TextInput, Select, Notice } from '../ui';
import { danceLengths, saveDance, useDanceLibrary } from './dance-library';
import { PropertyNumberInput } from './PropertyNumberInput';
import { Adjustment } from './ClipAdjustment';
import { effectName } from './picture-catalog';
import { DancePreview } from './DancePreview';
import type { Block, PictureRows } from './picture-tracks';
import './dance.css';

type Props = { block: Extract<Block,{kind:'effect'}>; panel: PictureRows };
const fields: [keyof ChoreographyPoint,string,number,number,string][] = [
  ['power','单层强度',0,100,'%'],['size','范围',5,200,'%'],['x','水平位置',0,100,'%'],['y','垂直位置',0,100,'%'],
  ['angle','方向',-180,180,'°'],['hue','色相',0,360,'°'],['speed','速度',25,200,'%'],['count','喷口数量',1,6,''],['protect','中央留白',0,100,'%']
];
const cardFields: typeof fields = [
  ['size','卡片大小',5,200,'%'],['angle','卡片倾角',-180,180,'°'],['speed','飘动速度',25,200,'%'],
  ['protect','主画面推近',0,100,'%'],['x','水平焦点',0,100,'%'],['y','垂直焦点',0,100,'%'],['power','单层强度',0,100,'%']
];
export function DanceControls({ block, panel }: Props) {
  const [count,setCount] = useState(recommendedBeats(block.effect));
  const peak = peakFraction(block.effect);
  return <>
    {panel.hasBeats && <div className="dance-line">
      <Select aria-label="按拍设置" disabled={block.locked} value={count} onChange={e => setCount(Number(e.currentTarget.value))}>
        {danceLengths.map(n => <option value={n} key={n}>{n} 拍</option>)}
      </Select>
      <Button size="sm" disabled={block.locked} title="将起点对齐播放头附近的节拍" onClick={() => panel.align?.(block,count,false)}>起点对拍</Button>
      {peak > 0 && <Button size="sm" disabled={block.locked} title="将爆发点对齐播放头附近的节拍" onClick={() => panel.align?.(block,count,true)}>爆发对拍</Button>}
    </div>}
    {isChoreography(block.effect) && <Layers block={block} panel={panel} />}
  </>;
}

const cornerNames = ['左上','右上','右下','左下'];
type Corners = NonNullable<ChoreographyLayer['corners']>;
function Layers({block,panel}: Props) {
  const [corner, setCorner] = useState(0);
  const [draft, setDraft] = useState<Corners | null>(null);
  const drag = useRef<{ id: number; pointer: number; x: number; y: number; area: DOMRect } | null>(null);
  const [index,setIndex] = useState(0);
  const [at,setAt] = useState(50);
  const [editing,setEditing] = useState<number | null>(null);
  const [name,setName] = useState('');
  const [compare,setCompare] = useState(false);
  const [material,setMaterial] = useState(false);
  const library = useDanceLibrary();
  const status = useIntegrationStore(s => s.obs.choreography);
  const cardsStatus = useIntegrationStore(s => s.obs.cards);
  const kind = block.effect;
  if (!isChoreography(kind)) return null;
  const layers = block.tuning?.layers ?? danceLayers(kind);
  const i = Math.min(index,layers.length-1);
  const layer = layers[i]!;
  const cards = isCardEffect(layer.kind);
  const cardGroup = isCardEffect(kind);
  const choices = cardGroup ? cardEffectKinds : choreographyKinds;
  const selected = layer.keys.find(k => k.at === editing);
  const value = selected ?? layer;
  const defaults = danceLayer(layer.kind);
  const update = (next: ChoreographyLayer[], gesture?: string) => {
    panel.configure(block,kind,{...block.tuning,layers:next},gesture);
  };
  const patch = (change: Partial<ChoreographyLayer>, gesture?: string) => {
    update(layers.map((item,j) => i===j ? {...item,...change} : item),gesture);
  };
  const set = (change: Partial<ChoreographyPoint>, gesture?: string) => {
    if (selected) patch({keys:layer.keys.map(k => k.at===selected.at ? {...k,...change} : k)},gesture);
    else patch(change,gesture);
  };
  const corners = layer.corners ?? beatCardPositions;
  const positions = draft ?? corners;
  const place = (id: number, change: Partial<Corners[number]>): Corners =>
    corners.map((point,j) => j===id ? {...point,...change} : point);
  const move = (e: PointerEvent<HTMLButtonElement>, commit: boolean) => {
    const start = drag.current;
    if (!start || e.pointerId!==start.pointer) return;
    const point = corners[start.id]!;
    const limit = (n:number) => Math.max(0,Math.min(100,Math.round(n)));
    const next = place(start.id, {
      x:limit(point.x+(e.clientX-start.x)*100/start.area.width),
      y:limit(point.y+(e.clientY-start.y)*100/start.area.height)
    });
    if (!commit) { setDraft(next); return; }
    drag.current=null;
    setDraft(null);
    if (!block.locked && (next[start.id]!.x!==point.x || next[start.id]!.y!==point.y)) patch({corners:next});
  };
  const ai = layers.some(l => choreographyKinds.indexOf(l.kind)<8);
  const mode = choreographyKinds.indexOf(layer.kind);
  const positioned = mode>=8 && ![18,19,20,26,27].includes(mode);
  const used = library.data.saved.some(s => s.name===name.trim());
  return <>
    {cardsStatus==='missing' && layers.some(l => isCardEffect(l.kind)) &&
      <Notice tone="warning">OBS 缺少悬浮卡片滤镜。请在设备设置中更新组件后重开 OBS。</Notice>}
    {status==='missing' && layers.some(l => !isCardEffect(l.kind)) && <Notice tone="warning">OBS 缺少舞台效果，请在设备设置中安装或更新组件后重开 OBS。</Notice>}
    {layer.kind==='beatCards' ? <small>拖动预览中的数字调整各张卡片。点击画面空白处设置推近焦点。</small> :
      cards && <small>卡片显示同一画面的全景。点预览设置推近焦点，推近调到 0% 保留原景。</small>}
    {ai && <small>人物效果会在本机启用 GPU 识别。示例使用模拟人形，实际请看 OBS。识别不到时保留原画。</small>}
    {!panel.hasBeats && <small>识别节拍或手动标出两拍后，可对齐音乐。</small>}
    <DancePreview kind={kind} tuning={draft ? {...block.tuning,layers:layers.map((l,j)=>j===i?{...l,corners:draft}:l)} : block.tuning} duration={block.duration} original={compare} material={material}
      cursor={draft ? (layer.start+.4*(layer.end-layer.start))/100 : selected ? Math.max(layer.start/100,Math.min((layer.end-.1)/100,(layer.start + (layer.end-layer.start)*selected.at/100)/100)) : undefined}
      clipIds={block.clipIds} onPoint={block.locked || !positioned ? undefined : (x,y) => set({x,y})}>
      {layer.kind==='beatCards' && !compare && positions.map(({x,y},j) =>
        <button type="button" key={j} className="dance-corner" aria-label={`移动${cornerNames[j]}卡片`} aria-pressed={j===corner}
          disabled={block.locked} style={{left:`${x}%`,top:`${y}%`}} onClick={()=>setCorner(j)}
          onPointerDown={e=>{
            if (!e.isPrimary || e.button!==0) return;
            setCorner(j);
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current={id:j,pointer:e.pointerId,x:e.clientX,y:e.clientY,area:e.currentTarget.parentElement!.getBoundingClientRect()};
          }} onPointerMove={e=>move(e,false)} onPointerUp={e=>move(e,true)}
          onLostPointerCapture={()=>{drag.current=null; setDraft(null);}}>{j+1}</button>)}
    </DancePreview>
    {layer.kind==='beatCards' && <div className="dance-line">
      <Select aria-label="卡片位置" value={corner} onChange={e=>setCorner(Number(e.currentTarget.value))}>
        {cornerNames.map((label,j)=><option key={label} value={j}>{j+1} {label}</option>)}
      </Select>
      {(['x','y'] as const).map(axis=><label key={axis}>{axis.toUpperCase()}
        <PropertyNumberInput className="ui-input" label={axis==='x'?'卡片水平位置':'卡片垂直位置'} disabled={block.locked}
          min={0} max={100} value={positions[corner]![axis]} onCommit={n=>patch({corners:place(corner,{[axis]:n})})} />%</label>)}
      <Button size="sm" disabled={block.locked} onClick={()=>patch({corners:place(corner,beatCardPositions[corner]!)})}>复位</Button>
    </div>}
    <div className="dance-line">
      <Button size="sm" aria-pressed={compare} onClick={() => setCompare(!compare)}>{compare?'看效果':'看原画'}</Button>
      <Button size="sm" aria-pressed={material} onClick={() => setMaterial(!material)}>{material?'舞蹈示例':'当前素材'}</Button>
      <span>{selected?'关键帧':'循环预览'}</span>
    </div>
    <label>效果层<Select aria-label="效果层" value={i} onChange={e=>{setIndex(Number(e.currentTarget.value));setEditing(null);}}>
      {layers.map((l,j) => <option key={j} value={j}>{j+1} · {effectName(l.kind)}</option>)}
    </Select></label>
    <div className="dance-line">
      <Select aria-label="更换单层" disabled={block.locked} value={layer.kind} onChange={e=>{
        const k=choices.find(k=>k===e.currentTarget.value);
        if(k){patch(danceLayer(k,layer.start,layer.end));setEditing(null);}
      }}>{!choices.some(k => k === layer.kind) && <option value={layer.kind}>{effectName(layer.kind)}</option>}{choices.map(k=><option key={k} value={k}>{effectName(k)}</option>)}</Select>
      <Button size="sm" disabled={block.locked || layers.length===4} onClick={()=>{update([...layers,danceLayer(cardGroup ? 'flipCards' : 'bloomLights')]);setIndex(layers.length);setEditing(null);}}>加层</Button>
      <Button size="sm" disabled={block.locked || layers.length===1} onClick={()=>{update(layers.filter((_,j)=>j!==i));setIndex(0);setEditing(null);}}>移除</Button>
    </div>
    <div className="dance-line">
      {(['start','end'] as const).map(k=><label key={k}>{k==='start'?'起':'止'}
        <PropertyNumberInput className="ui-input" label={k==='start'?'单层开始':'单层结束'} value={layer[k]} disabled={block.locked}
          min={k==='start'?0:layer.start+1} max={k==='start'?layer.end-1:100}
          onCommit={n=>patch({[k]:n})} />%</label>)}
    </div>
    <div className="dance-line">
      <Select aria-label="编辑关键帧" value={selected?.at??-1} onChange={e=>{const n=Number(e.currentTarget.value); setEditing(n<0?null:n); if(n>=0)setAt(n);}}>
        <option value={-1}>初始参数</option>{layer.keys.map(k=><option key={k.at} value={k.at}>关键帧 {k.at}%</option>)}
      </Select>
      <Button size="sm" disabled={block.locked || !selected} onClick={()=>{patch({keys:layer.keys.filter(k=>k.at!==editing)});setEditing(null);}}>删关键帧</Button>
    </div>
    <div className="dance-line"><TextInput type="number" aria-label="关键帧位置" value={at} min={0} max={100}
      onChange={e=>setAt(Math.min(100,Math.max(0,Math.round(Number(e.currentTarget.value)))))} />%
      <Button size="sm" disabled={block.locked || layer.keys.length>=32 || layer.keys.some(k=>k.at===at)}
        onClick={()=>{patch({keys:[...layer.keys,{...dancePoint(layer,at),at}].sort((a,b)=>a.at-b.at)});setEditing(at);}}>添加关键帧</Button>
    </div>
    {(cards ? cardFields : fields).map(([key,label,min,max,unit]) => {
      if ((key==='x'||key==='y') && !positioned) return null;
      if (key==='angle' && !cards && ![2,8,9,10,11,12,13,14,15,19,20,25,27,28,29,30,32,33].includes(mode)) return null;
      if (key==='size' && [0,1,4,5,6,26].includes(mode)) return null;
      if (key==='count' && ![8,10,11,12,13].includes(mode)) return null;
      if (key==='speed' && !(mode>=8 && mode<16 || mode===29 || (cards && layer.kind!=='beatCards'))) return null;
      if (key==='hue' && ![3,4,6,7,8,9,10,11,12,13,14,15,18,19,20,22,24,30,31].includes(mode)) return null;
      return <Adjustment key={key} label={label} unit={unit} min={min} max={max} reset={defaults[key]} locked={block.locked}
        live integer value={value[key]} make={n=>n} onTransform={(n,gesture)=>set({[key]:n},gesture)} />;
    })}
    <div className="dance-line"><TextInput placeholder="本机预设名" aria-label="本机预设名" maxLength={32} value={name} onChange={e=>setName(e.currentTarget.value)} />
      <Button size="sm" disabled={!name.trim()||used||library.data.saved.length>=80} onClick={()=>{saveDance(name,kind,{...block.tuning,layers},block.duration);setName('');}}>保存预设</Button></div>
    {used && <small>名称已用，请换一个名字。</small>}
    {library.error && <Notice tone="warning">{library.error}</Notice>}
  </>;
}
