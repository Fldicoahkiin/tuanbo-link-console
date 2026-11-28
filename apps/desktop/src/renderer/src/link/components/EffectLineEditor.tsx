import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { effectLineSchema, type EffectLine } from '@tb/schema';
import { Button, Select, TextInput } from '../ui';

const attributes:Record<string,string>={DIM:'亮度',PAN:'水平',TILT:'垂直',COLORRGB1:'红色',COLORRGB2:'绿色',COLORRGB3:'蓝色',COLORRGB5:'白色',COLOR1:'第一色轮',COLOR2:'第二色轮',COLOR3:'第三色轮',CTO:'色温',ZOOM:'光束角',IRIS:'光圈',FOCUS:'聚焦',FROST:'雾化',GOBO1:'图案轮',GOBO1_POS:'图案转角',SHUTTER:'快门'};
const curves=['Sin','Cos','Pwm','Chase','Random','Bump','Ramp Plus','Ramp Minus','Ramp','Ramp 50','Circle','Flyout','Wave','Cross','Swing','Phase 1','Phase 2','Phase 3','Flat Low','Flat High','Stomp','Release'];
type NumberKey='low'|'high'|'phase'|'span'|'width'|'rate'|'groups'|'blocks'|'wings'|'graph'|'attack'|'decay'|'lowEnd'|'highEnd'|'widthEnd';
export function EffectLineEditor({lines,onChange}:{lines:EffectLine[];onChange:(next:EffectLine[])=>void}) {
  const [row,setRow]=useState(0);
  const index=Math.min(row,lines.length-1);
  const current=lines[index]!;
  const patch=(delta:Partial<EffectLine>)=>onChange(lines.map((l,i)=>i===index?{...l,...delta}:l));
  const free=Object.keys(attributes).find(a=>!lines.some(l=>l.attribute===a));
  function numeric(key:NumberKey,label:string,min:number,max:number,fallback=0,step='any') {
    const value=current[key]??fallback;
    return <label>{label}<TextInput aria-label={label} key={current.attribute+key+String(value)} type="number" min={min} max={max}
      step={step} defaultValue={value} onBlur={e=>{const n=e.currentTarget.valueAsNumber;
        if(e.currentTarget.validity.valid && Number.isFinite(n) && n!==value)patch(key==='width'?{width:n,autoWidth:false}:{[key]:n});
        else e.currentTarget.value=String(value);}}/></label>;
  }
  return <div className="fx-editor">
    <div className="fx-line-tabs">{lines.map((l,i)=><Button key={l.attribute} size="sm" aria-pressed={i===index}
      onClick={()=>setRow(i)}>{attributes[l.attribute]??l.attribute}</Button>)}
      <Button size="sm" icon={Plus} disabled={!free} onClick={()=>{if(free){onChange([...lines,effectLineSchema.parse({attribute:free,form:'Sin',low:0,high:100})]);setRow(lines.length);}}}>添加行</Button>
      <Button size="sm" icon={Minus} disabled={lines.length===1} onClick={()=>{onChange(lines.filter((_,i)=>i!==index));setRow(Math.max(0,index-1));}}>移除行</Button></div>
    <div className="fx-fields">
      <label>灯具属性<TextInput list="fx-attributes" defaultValue={current.attribute} key={current.attribute}
        onBlur={e=>{const value=e.currentTarget.value.trim().toUpperCase();if(/^[A-Z][A-Z0-9_]{0,47}$/.test(value)&&!lines.some((l,i)=>i!==index&&l.attribute===value))patch({attribute:value});else e.currentTarget.value=current.attribute;}}/></label>
      <datalist id="fx-attributes">{Object.entries(attributes).map(([a,n])=><option key={a} value={a}>{n}</option>)}</datalist>
      <label>控台曲线<TextInput list="fx-forms" defaultValue={current.form} key={current.attribute+current.form}
        onBlur={e=>{const form=e.currentTarget.value.trim();if(form!==current.form&&effectLineSchema.safeParse({...current,form}).success)patch({form,graph:0});else e.currentTarget.value=current.form;}}/></label>
      <datalist id="fx-forms">{curves.map(form=><option key={form} value={form}/>)}</datalist>
      <label>基准<Select value={current.mode} onChange={e=>{const mode=e.target.value;if(mode==='absolute'||mode==='relative'||mode==='focus')patch({mode});}}>
        <option value="absolute">绝对值</option><option value="relative">相对当前值</option><option value="focus">围绕默认值</option></Select></label>
      {numeric('low','低值',-10000,10000)}{numeric('high','高值',-10000,10000)}
      {numeric('rate','速度倍率',0.001,32)}{numeric('phase','起始相位 °',-3600,3600)}{numeric('span','相位跨度 °',-3600,3600)}
      {numeric('width','亮段宽度 %',0,100)}{numeric('groups','分组 Groups',0,999,0,'1')}
      {numeric('blocks','并排 Blocks',0,999,0,'1')}{numeric('wings','镜像 Wings',0,999,0,'1')}
    </div>
    <details><summary>曲线细节与末灯数值</summary><div className="fx-fields">
      {numeric('graph','子曲线（从 0 起）',0,31,0,'1')}
      {numeric('lowEnd','末灯低值',-10000,10000,current.low)}{numeric('highEnd','末灯高值',-10000,10000,current.high)}
      {numeric('widthEnd','末灯宽度 %',0,100,current.width)}
      {['Pwm','Chase','Random'].includes(current.form)&&<>{numeric('attack','脉冲上升 %',0,100)}{numeric('decay','脉冲回落 %',0,100)}</>}
      <label>接力顺序<Select value={current.order??'straight'} onChange={event=>{
        const order=event.target.value;
        if(order==='straight'||order==='outside-in'||order==='inside-out'||order==='odd-return')patch({order});
      }}><option value="straight">按选灯顺序</option><option value="outside-in">左右交替向中间</option><option value="inside-out">从中间交替向外</option><option value="odd-return">单号向前，双号折返</option></Select></label>
      <label>镜像动作<Select value={current.mirrorAxis?'flip':'same'} onChange={e=>patch({mirrorAxis:e.target.value==='flip'})}><option value="same">两翼同向</option><option value="flip">两翼相向</option></Select></label>
      <label>运行方向<Select value={current.reverse?'back':'front'} onChange={e=>patch({reverse:e.target.value==='back'})}><option value="front">正向</option><option value="back">反向</option></Select></label>
    </div></details>
  </div>;
}
