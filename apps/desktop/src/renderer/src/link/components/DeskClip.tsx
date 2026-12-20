import { useState } from 'react';
import { deskDuration,deskTime,deskWave } from '@tb/core/link';
import type { DeskCard } from '@tb/schema';
import { Bind,Btn,Check,Devices,Num,Pick,Seek,Text,modes,move,options,type DeskUI } from './desk-controls';

export function DeskClip({ui,c,cut}:{ui:DeskUI;c:DeskCard;cut:boolean}){
  const {book,p,patch,send,group,control}=ui;
  const media=ui.data.files?.find(f=>f.id===c.file),wave=media?.wave??[];
  const [mark,setMark]=useState(0),[taps,setTaps]=useState<number[]>([]);
  const parts=c.parts.length?c.parts:[{start:0,end:c.duration,keep:true}];
  const split=()=>{
    const i=parts.findIndex(q=>mark>q.start&&mark<q.end);
    if(i<0)return;
    const a=parts[i]!,next=[...parts];next.splice(i,1,{...a,end:mark},{...a,start:mark});
    patch({parts:next});
  };
  const edge=(n:number,end:boolean)=>{
    const first=end?wave.reduce((last,x,i)=>x>0.012?i:last,-1):wave.findIndex(x=>x>0.012);
    const pos=n?Math.min(n,c.duration):first<0?c.duration:end?c.duration-(first+1)/wave.length*c.duration:first/wave.length*c.duration;
    if(n)patch({parts:[{start:end?c.duration-pos:0,end:end?c.duration:pos,keep:true}]});
    else if(pos<c.duration)patch({parts:[{start:end?0:pos,end:end?c.duration-pos:c.duration,keep:true}]});
  };
  if(cut&&c.file)return <>
    <strong>{c.name} · 保留 {deskTime(deskDuration(c))}</strong>
    <Seek data={wave} at={mark} duration={c.duration} change={setMark}/>
    <Num label="剪裁点（秒）" max={c.duration} step={0.001} value={mark} change={setMark}/>
    <div><Btn act={split}>在此分割</Btn><Btn act={()=>patch({parts:[]})}>恢复完整音频</Btn></div>
    {parts.map((r,i)=><div className="desk-box" key={i}>
      <Check label={'保留第 '+(i+1)+' 段'} value={r.keep} change={keep=>{if(keep||parts.some((v,j)=>v.keep&&j!==i))patch({parts:parts.map((a,j)=>i===j?{...a,keep}:a)});}}/>
      {(['start','end'] as const).map(k=>{
        const min=k==='start'?(parts[i-1]?.end??0):r.start+0.001,max=k==='end'?(parts[i+1]?.start??c.duration):r.end-0.001;
        const change=(value:number)=>patch({parts:parts.map((a,j)=>i===j?{...a,[k]:value}:a)});
        const label=k==='start'?'入点':'出点';
        return <div key={k}><Num label={label+'（秒）'} value={r[k]} min={min} max={max} step={0.001} change={change}/>
          <input aria-label={label} type="range" value={r[k]} min={min} max={max} step="0.001" onChange={e=>change(+e.target.value)}/></div>;
      })}
      {i>0&&<Btn act={()=>{const next=[...parts];next.splice(i-1,2,{...r,start:parts[i-1]!.start,keep:r.keep||parts[i-1]!.keep});patch({parts:next});}}>合并到上一段</Btn>}
    </div>)}
    <div><Btn act={()=>edge(30,false)}>前 30 秒</Btn><Btn act={()=>edge(30,true)}>后 30 秒</Btn>
    <Btn act={()=>edge(0,false)}>去开头静音</Btn><Btn act={()=>edge(0,true)}>去结尾静音</Btn></div>
    <Check label="倒放" value={c.reverse} change={reverse=>patch({reverse})}/>
    <Btn act={()=>control({op:'restart',id:c.id})}>从头试听</Btn>
    <strong>节拍器</strong>
    <Num label="BPM" min={30} max={300} step={0.1} value={c.bpm} change={bpm=>patch({bpm})}/>
    <div><Btn disabled={!media?.bpm} act={()=>patch({bpm:media!.bpm})}>用检测值 {media?.bpm||'未知'}</Btn>
    <Btn act={()=>patch({bpm:Math.max(30,c.bpm/2)})}>半速</Btn><Btn act={()=>patch({bpm:Math.min(300,c.bpm*2)})}>倍速</Btn>
    <Btn act={()=>{const t=performance.now(),a=t-(taps.at(-1)??0)>2000?[t]:[...taps.slice(-7),t];setTaps(a);if(a.length>1)patch({bpm:Math.max(30,Math.min(300,Math.round(600000*(a.length-1)/(t-a[0]!))/10))});}}>Tap 跟打</Btn></div>
    <Check label="播放时加入节拍器" value={c.click} change={click=>patch({click})}/>
    <Num label="首拍（秒）" value={c.beat} step={0.001} change={beat=>patch({beat})}/>
    <Btn act={()=>patch({beat:mark})}>首拍对齐剪裁点</Btn>
    <Num label="每小节拍数" min={1} max={16} value={c.beats} change={beats=>patch({beats})}/>
    <Pick label="音色" value={c.tone} items={['电子','木鱼','蜂鸣','方波','鼓边','牛铃'] as const} change={tone=>patch({tone})}/>
    <Num label="节拍器音量 %" value={c.clickVolume} max={100} change={clickVolume=>patch({clickVolume})}/>
    <Devices ui={ui} label="节拍器输出" ids={c.clickOutputs} change={clickOutputs=>patch({clickOutputs})}/>
  </>;
  const apply=(fields:Partial<DeskCard>)=>ui.edit(project=>{for(const a of project.cards)if(ui.selected.includes(a.id))Object.assign(a,fields);});
  return <>
    <Text label="名称" value={c.name} change={name=>patch({name})}/>
    <Pick label="卡片图标" value={c.icon} items={['音乐','视频','提示','广告','话筒','灯光','其他'] as const} change={icon=>apply({icon})}/>
    <Text label="标识" value={c.tag} change={tag=>patch({tag})}/>
    <label>{c.file?'备注':'提示内容'}<textarea value={c.note} maxLength={8000} onChange={e=>patch({note:e.target.value})}/></label>
    {ui.selected.length>1&&<strong>批量修改 {ui.selected.length} 张卡片</strong>}
    <label>颜色<input type="color" value={c.color} onChange={e=>apply({color:e.target.value})}/></label>
    <Pick label="分组" items={Object.fromEntries(p.groups.map(g=>[g.id,g.name]))} value={c.group} change={g=>apply({group:g})}/>
    <Pick label="播完后" value={c.after} items={modes} change={after=>apply({after})}/>
    {c.after==='target'&&<Pick label="接播" value={c.target} items={options(p.cards)} change={target=>apply({target})}/>}
    <Check label="禁用卡片" value={c.disabled} change={disabled=>apply({disabled})}/>
    {c.file?<><Num label="素材音量 %" max={book.limit} value={c.volume} change={volume=>apply({volume})}/>
      <Num label="倍速" min={0.5} step={0.05} max={2} value={c.speed} change={speed=>apply({speed})}/>
      <Num label="淡入（秒）" max={60} step={0.1} value={c.fadeIn} change={fadeIn=>apply({fadeIn})}/>
      <Num label="淡出（秒）" max={60} step={0.1} value={c.fadeOut} change={fadeOut=>apply({fadeOut})}/>
      <Pick label="声道" value={c.channel} items={{stereo:'立体声',left:'仅左',right:'仅右',mono:'单声道转立体声'}} change={channel=>apply({channel})}/>
      <Devices label="独立输出" ui={ui} ids={c.outputs} change={outputs=>apply({outputs})}/>
      <Check label="发送 MIDI 时间码" value={c.mtc} change={mtc=>patch({mtc})}/>
      {c.mtc&&<Text label="起始码" value={c.offset} max={11} change={offset=>patch({offset})}/>}
      <small>修改裁剪、速度和输出后，下次起播生效。</small>
      <Btn act={()=>send({kind:'import',group,folder:false,paths:[],replace:c.id})}>重新关联音频</Btn>
    </>:<>
      <Num label="等待（秒）" min={1} value={c.duration} change={duration=>patch({duration})}/>
      <Num label="字号" min={12} max={48} value={c.fontSize} change={fontSize=>patch({fontSize})}/>
      <Check label="加粗" value={c.bold} change={bold=>patch({bold})}/>
      <Pick label="对齐" items={{left:'左',right:'右',center:'居中'}} value={c.align} change={align=>patch({align})}/>
    </>}
    <Bind label="分组内快捷键" value={c.hotkey} change={hotkey=>patch({hotkey})}/>
    <Bind label="播放器快捷键" value={c.playerKey} change={playerKey=>patch({playerKey})}/>
    <Bind label="系统快捷键" value={c.systemKey} change={systemKey=>patch({systemKey})}/>
  </>;
}
export function DeskTracks({ui}:{ui:DeskUI}){
  const {p,c,edit,control,live}=ui;
  const [id,set]=useState(p.banks[0]!.id);
  const bank=p.banks.find(b=>b.id===id)??p.banks[0]!;
  const rows=p.tracks.filter(t=>t.bank===bank.id);
  return <>
    <Pick label="多轨分组" items={Object.fromEntries(p.banks.map(b=>[b.id,b.name]))} value={bank.id} change={set}/>
    <Text label="分组名" value={bank.name} change={name=>edit(a=>{a.banks.find(b=>b.id===bank.id)!.name=name;})}/>
    <Num label="分组音量 %" value={bank.volume} max={ui.book.limit} change={v=>edit(a=>{a.banks.find(b=>b.id===bank.id)!.volume=v;})}/>
    <div><Btn act={()=>{const key=crypto.randomUUID();edit(a=>a.banks.push({id:key,name:'多轨 '+(p.banks.length+1),volume:100,hotkey:''}));set(key);}}>新建分组</Btn>
    <Btn disabled={!c?.file} act={()=>{if(c)edit(a=>a.tracks.push({id:crypto.randomUUID(),name:c.name,bank:bank.id,card:c.id,volume:100,loop:false,mute:false,outputs:[],hotkey:''}));}}>添加所选音轨</Btn></div>
    <div><Btn act={()=>control({op:'playAll',id:bank.id})}>全部播放</Btn>
    <Btn act={()=>rows.forEach(t=>control({op:live.voices.some(v=>v.slot===t.id&&v.state==='已暂停')?'resume':'pause',id:t.card,slot:t.id}))}>全部暂停</Btn>
    <Btn act={()=>rows.forEach(t=>control({op:'stop',id:t.card,slot:t.id}))}>全部停止</Btn></div>
    {rows.map(t=>{
      const voice=live.voices.find(v=>v.slot===t.id),card=p.cards.find(a=>a.id===t.card);
      const patch=(change:Partial<typeof t>)=>edit(a=>Object.assign(a.tracks.find(r=>r.id===t.id)!,change));
      return <div className="desk-box" key={t.id}>
        <Text label="音轨" value={t.name} change={name=>patch({name})}/>
        {card&&<Seek data={deskWave(card,ui.data.files?.find(f=>f.id===card.file)?.wave??[])} at={voice?.position??0} duration={deskDuration(card)} change={value=>control({op:voice?'seek':'play',slot:t.id,id:t.card,value})}/>}
        <small>{voice?.state??(card?'已停止':'找不到素材')} · {deskTime(voice?.position??0)}</small>
        <div><Btn act={()=>control({op:voice?.state==='播放中'?'pause':voice?.state==='已暂停'?'resume':'play',slot:t.id,id:t.card})}>{voice?.state==='播放中'?'暂停':'播放'}</Btn>
        <Btn act={()=>control({op:'stop',slot:t.id})}>停止</Btn><Btn on={t.mute} act={()=>patch({mute:!t.mute})}>静音</Btn><Btn on={t.loop} act={()=>patch({loop:!t.loop})}>循环</Btn></div>
        <Num label="音量 %" max={ui.book.limit} value={t.volume} change={volume=>patch({volume})}/>
        <Devices label="音轨输出" ids={t.outputs} ui={ui} change={outputs=>patch({outputs})}/>
        <Bind label="快捷键" value={t.hotkey} change={hotkey=>patch({hotkey})}/>
        <div><Btn act={()=>edit(a=>move(a.tracks,p.tracks.indexOf(t),p.tracks.indexOf(t)-1))}>上移</Btn>
        <Btn act={()=>{control({op:'stop',slot:t.id});edit(a=>{a.tracks=a.tracks.filter(r=>r.id!==t.id);});}}>移除音轨</Btn></div>
      </div>;
    })}
  </>;
}
