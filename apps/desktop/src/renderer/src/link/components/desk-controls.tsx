import { useState, type ReactNode } from 'react';
import type { DeskBook,DeskProject,DeskCard,DeskRequest,DeskResult,DeskLive,DeskControl } from '@tb/schema';
import { chordOf } from '../keys/key-chord';
import { ownKeys } from '../keys/key-owner';
import { Button, TextInput } from '../ui';

export const tabs=['属性','素材库','裁剪','多轨','录音','节目单','定时','主持稿','手机','热备','设备','导出','设置','快捷键','帮助'] as const;
export type Tab=typeof tabs[number];
export type DeskUI={
  book:DeskBook;p:DeskProject;c:DeskCard|undefined;live:DeskLive;data:DeskResult;group:string;selected:string[];
  edit:(fn:(p:DeskProject,book:DeskBook)=>void)=>void;
  patch:(change:Partial<DeskCard>)=>void;set:(change:Partial<DeskBook>)=>void;
  send:(q:DeskRequest)=>void;control:(q:DeskControl)=>void;setAlwaysOnTop:(enabled:boolean)=>void;choose:(tab:Tab)=>void;
};
export const modes={stop:'停止',loop:'循环',next:'下一首',target:'指定素材'};
export function move<T>(rows:T[],from:number,to:number){
  if(from>=0&&from<rows.length&&to>=0&&to<rows.length)rows.splice(to,0,rows.splice(from,1)[0]!);
}
export function Btn({children,act,disabled=false,on=false,title}:{children:ReactNode;act:()=>void;disabled?:boolean;on?:boolean;title?:string}){
  return <Button variant="secondary" size="sm" title={title} className={on?'desk-on':''} disabled={disabled} onClick={act}>{children}</Button>;
}
export function Num({label,value,min=0,max=86399,step=1,change}:{label:string;value:number;min?:number;max?:number;step?:number;change:(n:number)=>void}){
  const [draft,setDraft]=useState<string|null>(null);
  return <label>{label}<TextInput type="number" min={min} max={max} step={step} value={draft??Number(value.toFixed(3))} onChange={e=>{setDraft(e.target.value);if(e.target.value&&e.target.validity.valid)change(+e.target.value);}} onBlur={()=>setDraft(null)}/></label>;
}
export function Text({label,value,change,max=256}:{label:string;value:string;change:(s:string)=>void;max?:number}){
  return <label>{label}<TextInput maxLength={max} value={value} onChange={e=>change(e.target.value)}/></label>;
}
export function Check({label,value,change}:{label:string;value:boolean;change:(b:boolean)=>void}){
  return <label className="desk-check"><input type="checkbox" checked={value} onChange={e=>change(e.target.checked)}/>{label}</label>;
}
export function Pick<T extends string>({label,value,items,change}:{label:string;value:T;items:readonly T[]|Record<T,string>;change:(s:T)=>void}){
  const options=Array.isArray(items)?items.map((s:string)=>[s,s]):Object.entries(items);
  return <label>{label}<select value={value} onChange={e=>change(e.target.value as T)}>{options.map(([k,s])=><option key={k} value={k}>{String(s)}</option>)}</select></label>;
}
export function Bind({label,value,change}:{label:string;value:string;change:(s:string)=>void}){
  return <label>{label}<TextInput {...ownKeys('*')} readOnly value={value.replace('Key','').replace('Digit','')} placeholder="按键设置" onKeyDown={e=>{
    if(e.code==='Tab')return;
    e.preventDefault();
    if(!e.repeat&&!/^(Shift|Control|Alt|Meta)/.test(e.code)&&e.code!=='Escape')change(e.code==='Backspace'?'':chordOf(e));
  }}/></label>;
}
export function options(rows:{id:string;name:string}[],blank='请选择'){
  return Object.fromEntries<string>([['',blank],...rows.map(r=>[r.id,r.name] as const)]);
}
export function Devices({ui,ids,change,label}:{ui:DeskUI;ids:string[];change:(x:string[])=>void;label:string}){
  return <details><summary>{label} · {ids.length||'跟随默认'}</summary>
    {ui.data.outputs?.map(d=>{
      const info=ui.book.devices.find(a=>a.id===d.id);
      return <Check key={d.id} label={(info?.name||d.name)+(info?.delay?' · '+info.delay+' ms':'')} value={ids.includes(d.id)}
        change={yes=>change(yes?[...ids,d.id]:ids.filter(k=>k!==d.id))}/>;
    })}
    {ids.filter(k=>!ui.data.outputs?.some(d=>d.id===k)).map(k=><Btn key={k} act={()=>change(ids.filter(s=>s!==k))}>移除断开的设备</Btn>)}
    <Btn act={()=>ui.send({kind:'scan'})}>重新扫描</Btn></details>;
}
export function Wave({data,progress=0,style='双向'}:{data:number[];progress?:number;style?:DeskBook['waveStyle']}){
  const path:string[]=[];
  const top:string[]=[];
  const bottom:string[]=[];
  const blocks:{x:number;height:number}[]=[];
  const step=Math.max(1,Math.ceil(data.length/420));
  for(let i=0;i<data.length;i+=step){
    const h=Math.max(0.8,Math.max(...data.slice(i,i+step))*48);
    const x=i/Math.max(1,data.length)*1000;
    if(style==='单向')path.push('M'+x+' 100v-'+h);
    else if(style==='线条'){top.push((top.length?'L':'M')+x+' '+(50-h));bottom.push('L'+x+' '+(50+h));}
    else if(style==='填充'){top.push((top.length?'L':'M')+x+' '+(50-h));bottom.push('L'+x+' 50');}
    else if(style==='方块')blocks.push({x,height:h});
    else path.push('M'+x+' '+(style==='镜像'||style==='柱状'?50+h:50+h)+'v-'+(style==='镜像'?h*2:h*2));
  }
  const line=style==='线条'?[...top,...bottom.reverse(),'Z'].join(''):style==='填充'?[...top,...bottom.reverse(),'Z'].join(''):path.join('');
  const overlay=style==='方块'?blocks.map((block,index)=><rect key={index} x={block.x} y={50-block.height} width={Math.max(1,1000/Math.max(1,data.length/step)-1)} height={block.height*2}/>):null;
  return <svg className="desk-wave" aria-hidden="true" viewBox="0 0 1000 100" preserveAspectRatio="none">
    {overlay??<path d={line} fill={style==='填充'?'currentColor':'none'} stroke="currentColor" strokeWidth={style==='线条'?1:2}/>}
    <svg width={progress*100+'%'} height="100%" overflow="hidden">{overlay??<path d={line} fill={style==='填充'?'var(--desk-accent)':'none'} stroke="var(--desk-accent)" strokeWidth="2"/>}</svg>
    <path d={'M'+progress*1000+' 0v100'} stroke="var(--color-playhead)" strokeWidth="3"/>
  </svg>;
}
export function Seek({data,at,duration,change,style}:{data:number[];at:number;duration:number;change:(n:number)=>void;style?:DeskBook['waveStyle']}){
  const [preview,set]=useState<number|null>(null);
  return <div className="desk-seek"><Wave data={data} progress={(preview??at)/Math.max(duration,0.001)} style={style??'双向'}/>
    <input type="range" step="0.001" min={0} max={duration} aria-label="定位播放位置" value={preview??at} onChange={e=>set(+e.target.value)}
      onPointerUp={e=>{change(+e.currentTarget.value);set(null);}} onKeyUp={e=>{change(+e.currentTarget.value);set(null);}} {...ownKeys('ArrowLeft','ArrowRight')}/></div>;
}
