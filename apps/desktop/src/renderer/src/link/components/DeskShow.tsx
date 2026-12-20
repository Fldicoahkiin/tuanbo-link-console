import { useState } from 'react';
import { deskDue,deskDuration,deskTime } from '@tb/core/link';
import type { DeskTask } from '@tb/schema';
import { Btn,Check,Num,Pick,Text,move,options,type DeskUI } from './desk-controls';

export function DeskShow({ui}:{ui:DeskUI}){
  const {p,c,edit,send,control}=ui;
  const [id,set]=useState(p.shows[0]!.id);
  const show=p.shows.find(s=>s.id===id)??p.shows[0]!;
  const update=(fn:(s:typeof show)=>void)=>edit(a=>{
    const current=a.shows.find(s=>s.id===show.id)!;
    const last=a.history[0];
    if(!last||last.id!==show.id||last.items.length!==current.items.length||last.name!==current.name){
      a.history.unshift(structuredClone(current));a.history.length=Math.min(30,a.history.length);
    }
    fn(current);
  });
  const v=ui.live.voices.find(a=>a.slot==='main'),index=show.items.findIndex(r=>v&&r.cards.includes(v.id));
  const order=show.items.flatMap(s=>s.cards),next=order[(v?order.indexOf(v.id):-1)+1];
  return <>
    <Pick label="节目单" items={Object.fromEntries(p.shows.map(s=>[s.id,s.name]))} value={show.id} change={set}/>
    <Text label="名称" value={show.name} change={name=>update(s=>{s.name=name;})}/>
    <div><Btn act={()=>{const key=crypto.randomUUID();edit(a=>a.shows.push({id:key,name:'节目单 '+(a.shows.length+1),items:[]}));set(key);}}>新建节目单</Btn>
    <Btn act={()=>update(s=>s.items.push({id:crypto.randomUUID(),name:c?.name??'新节目',audio:true,duration:0,owner:'',cards:c?[c.id]:[],mics:[],note:''}))}>添加节目</Btn></div>
    <strong>{index<0?'尚未开始':'#'+(index+1)+' '+show.items[index]!.name} · 缺音频 {show.items.filter(r=>r.audio&&!r.cards.some(k=>p.cards.some(a=>a.id===k&&a.file))).length}</strong>
    <Btn disabled={!next} act={()=>control({op:'restart',id:next})}>播放下一条音频</Btn>
    <details><summary>话筒管理 · {p.mics.length} 支</summary>
    {p.mics.map((m,i)=><div className="desk-box" key={m.id}>
      {(['kind','name','note'] as const).map((k,j)=><Text key={k} label={['类型','编号 / 名称','备注'][j]!} value={m[k]} change={s=>edit(a=>{a.mics[i]![k]=s;})}/>)}
      <Btn act={()=>edit(a=>a.mics.splice(i,1))}>移除话筒</Btn>
    </div>)}
    <Btn act={()=>edit(a=>a.mics.push({id:crypto.randomUUID(),name:'手持 '+(a.mics.length+1),kind:'手持',note:''}))}>添加话筒</Btn></details>
    {show.items.map((row,i)=>{
      const patch=(x:Partial<typeof row>)=>update(s=>Object.assign(s.items[i]!,x));
      const duration=(cards:string[])=>cards.reduce((sum,k)=>{const a=p.cards.find(item=>item.id===k);return sum+(a?deskDuration(a):0);},0);
      const total=row.duration||duration(row.cards);
      const left=total-(i===index&&v?duration(row.cards.slice(0,row.cards.indexOf(v.id)))+v.position:0);
      return <details key={row.id} className="desk-box" data-current={i===index}>
        <summary>{i+1}. {row.name} · {row.owner} {i===index?'剩余 ':''}{deskTime(left)}</summary>
        <Text label="节目" value={row.name} change={name=>patch({name})}/>
        <Text label="负责人" value={row.owner} change={owner=>patch({owner})}/>
        <Num label="秒数（0 自动）" value={row.duration} change={duration=>patch({duration})}/>
        <Check label="需要音频" value={row.audio} change={audio=>patch({audio})}/>
        <Text label="特殊要求" value={row.note} change={note=>patch({note})}/>
        {p.mics.map(m=><Check key={m.id} label={m.name} value={row.mics.includes(m.id)} change={on=>patch({mics:on?[...row.mics,m.id]:row.mics.filter(k=>k!==m.id)})}/>)}
        {row.cards.map((k,j)=><div key={j}><Btn act={()=>control({op:'restart',id:k})}>{p.cards.find(a=>a.id===k)?.name??'素材缺失'}</Btn>
          <Btn act={()=>patch({cards:row.cards.filter((_,n)=>n!==j)})}>移除</Btn></div>)}
        <Pick label="添加音频" items={options(p.cards)} value="" change={key=>{if(key)patch({cards:[...row.cards,key]});}}/>
        <div><Btn act={()=>update(s=>move(s.items,i,i-1))}>上移</Btn><Btn act={()=>update(s=>move(s.items,i,i+1))}>下移</Btn>
        <Btn act={()=>update(s=>s.items.splice(i,1))}>移除节目</Btn></div>
      </details>;
    })}
    <div><Btn act={()=>send({kind:'document',id:show.id,format:'xlsx'})}>导出 Excel</Btn><Btn act={()=>send({kind:'document',id:show.id,format:'txt'})}>导出文本</Btn></div>
    <details><summary>历史节目单</summary>{p.history.map((s,i)=><Btn key={i} act={()=>{const key=crypto.randomUUID();edit(a=>a.shows.push({...s,id:key,name:s.name+' 副本'}));set(key);}}>恢复副本 · {s.name} · {s.items.length} 项</Btn>)}</details>
  </>;
}

export function DeskSchedule({ui}:{ui:DeskUI}){
  const {c,p,edit}=ui;
  const [at,setAt]=useState(()=>{const date=new Date(Date.now()+60000);return new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,19);});
  const [repeat,setRepeat]=useState<DeskTask['repeat']>('一次'),[limit,setLimit]=useState(0),[force,setForce]=useState(false);
  const now=Date.now();
  return <>
    <strong>{c?.name??'先选择素材'}</strong>
    <label>首次播放<input type="datetime-local" step="1" value={at} onChange={e=>setAt(e.target.value)}/></label>
    <Pick label="重复" value={repeat} items={['一次','每分钟','每小时','每天','每周','每月','每年'] as const} change={setRepeat}/>
    <Num label="次数（0 不限）" value={limit} change={setLimit}/>
    <Check label="播放中也强制切歌" value={force} change={setForce}/>
    <Btn disabled={!c||!(Date.parse(at)>now)} act={()=>{if(c)edit(a=>a.tasks.push({id:crypto.randomUUID(),at:Date.parse(at),card:structuredClone(c),repeat,limit,force,enabled:true,skip:false,done:0}));}}>添加任务</Btn>
    <small>仅在本项目的独立播放界面打开期间执行。移除卡片后，任务仍会使用添加时的音频。</small>
    {p.tasks.map((t,i)=>{
      const due=deskDue(t,now);
      return <div className="desk-box" key={t.id}><strong>{t.card.name} · {t.repeat} {t.force?'强制':''}</strong>
        <span>{due?new Date(due).toLocaleString()+' · '+deskTime((due-now)/1000):t.enabled?'已结束':'已停用'}</span>
        <div><Btn act={()=>edit(a=>{a.tasks[i]!.enabled=!t.enabled;})}>{t.enabled?'停用':'启用'}</Btn>
          <Btn act={()=>edit(a=>{a.tasks[i]!.skip=!t.skip;})}>{t.skip?'取消跳过':'跳过本次'}</Btn>
          <Btn act={()=>edit(a=>a.tasks.splice(i,1))}>移除</Btn></div></div>;
    })}
  </>;
}

export function DeskScript({ui}:{ui:DeskUI}){
  const {p,edit}=ui;
  const add=(name:string,body='',template:'自定义'|'开场'|'转场'|'广告'|'收尾'='自定义')=>edit(a=>a.scripts.push({id:crypto.randomUUID(),name,body,prompt:'',cards:[],template,segments:[]}));
  return <>
    <div><Btn act={()=>add('新环节')}>添加环节</Btn><Btn act={()=>add('开场','各位来宾，欢迎来到今天的演出。','开场')}>使用开场模板</Btn>
    <Btn act={()=>add('转场','接下来请欣赏下一段节目。','转场')}>使用转场模板</Btn><Btn act={()=>add('收尾','感谢大家的到来，我们下次再见。','收尾')}>使用收尾模板</Btn>
    <Btn act={()=>ui.send({kind:'document',id:p.id,format:'script'})}>导出文本</Btn></div>
    {p.scripts.map((s,i)=>{
      const patch=(x:Partial<typeof s>)=>edit(a=>Object.assign(a.scripts[i]!,x));
      return <div key={s.id} className="desk-box">
        <Text label="环节" value={s.name} change={name=>patch({name})}/>
        <Pick label="模板" value={s.template} items={['自定义','开场','转场','广告','收尾'] as const} change={template=>patch({template})}/>
        <label>主持稿<textarea rows={7} maxLength={50000} value={s.body} onChange={e=>patch({body:e.target.value})}/></label>
        <Text label="舞台提示" value={s.prompt} change={prompt=>patch({prompt})}/>
        <details><summary>分段提示 · {s.segments.length}</summary>
          {s.segments.map((segment,j)=><div className="desk-box" key={segment.id}>
            <Text label="段落" value={segment.name} change={name=>patch({segments:s.segments.map((old,k)=>k===j?{...old,name}:old)})}/>
            <Num label="提示时间（秒）" value={segment.at} max={86399} step={0.1} change={at=>patch({segments:s.segments.map((old,k)=>k===j?{...old,at}:old)})}/>
            <label>段落内容<textarea rows={3} maxLength={50000} value={segment.body} onChange={e=>patch({segments:s.segments.map((old,k)=>k===j?{...old,body:e.target.value}:old)})}/></label>
            <Check label="已完成" value={segment.done} change={done=>patch({segments:s.segments.map((old,k)=>k===j?{...old,done}:old)})}/>
            <Btn act={()=>patch({segments:s.segments.filter((_,k)=>k!==j)})}>移除段落</Btn>
          </div>)}
          <Btn act={()=>patch({segments:[...s.segments,{id:crypto.randomUUID(),name:'新段落',body:'',at:0,done:false}]})}>添加段落提示</Btn>
        </details>
        {s.cards.map((k,n)=><Btn key={n} act={()=>patch({cards:s.cards.filter((_,j)=>j!==n)})}>移除 {p.cards.find(c=>c.id===k)?.name}</Btn>)}
        <Pick label="插入点播按钮" items={options(p.cards)} value="" change={k=>{if(k)patch({cards:[...s.cards,k]});}}/>
        <div><Btn act={()=>edit(a=>move(a.scripts,i,i-1))}>上移</Btn><Btn act={()=>edit(a=>move(a.scripts,i,i+1))}>下移</Btn><Btn act={()=>edit(a=>a.scripts.splice(i,1))}>移除</Btn></div>
      </div>;
    })}
    <Btn act={()=>ui.choose('手机')}>手机看稿和点播</Btn>
  </>;
}
