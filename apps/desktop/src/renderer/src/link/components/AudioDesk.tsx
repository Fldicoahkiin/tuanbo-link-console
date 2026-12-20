import { createPortal } from 'react-dom';
import { useCallback,useEffect,useImperativeHandle,useLayoutEffect,useMemo,useRef,useState,type RefObject,type CSSProperties,type KeyboardEvent,type DragEvent } from 'react';
import { AudioLines,ChevronUp,ChevronDown,Mic,Pause,Play,SkipBack,SkipForward,Square,Lock,Unlock,Volume2,VolumeX,Minimize2,Maximize2,Plus,FolderOpen,Music2,Undo2,Redo2 } from 'lucide-react';
import { deskCardSchema,type DeskBook,type DeskCard,type DeskRequest,type DeskResult } from '@tb/schema';
import { deskCurrent,deskProject,deskDuration,deskTime,deskWave,deskSearch,formatMtcOffset,parseMtcOffset } from '@tb/core/link';
import { Button,IconButton,TextInput } from '../ui';
import { chordOf } from '../keys/key-chord';
import { ownKeys } from '../keys/key-owner';
import { useKeyCommands,useKeyOverlay } from '../keys/useKeyCommands';
import { useShortcutStore } from '../stores/shortcut-store';
import { DESK_KEYS } from '../keys/keymap';
import { Bind,Btn,Pick,Text,Seek,Wave,move,tabs,modes,type Tab,type DeskUI } from './desk-controls';
import { DeskMeter } from './DeskMeters';
import { DeskTools } from './DeskTools';
import './audio-desk.css';

const uid=()=>crypto.randomUUID();
const errorText=(error:unknown)=>error instanceof Error?error.message:String(error);
const setWindowAlwaysOnTop=(enabled:boolean):Promise<void>=>{
  const action=window.tbLink.setWindowAlwaysOnTop;
  return typeof action==='function'?action(enabled):Promise.resolve();
};
const modeKey='tblink.dev.independentAudio';
type ModeHandle={leave:(next:()=>void)=>void};
export function useAudioDeskMode(notify:(s:string,t:'error')=>void){
  const [initial,show]=useState<DeskResult>();
  const opening=useRef(false),mode=useRef<ModeHandle>(null);
  const open=useCallback((entered?:()=>void)=>{

    if(opening.current||initial)return;
    opening.current=true;
    void window.tbLink.audioDesk({kind:'open'}).then(result=>{
      entered?.();show(result);
      if(import.meta.hot)sessionStorage.setItem(modeKey,'open');
    }).catch((e:unknown)=>notify(errorText(e),'error')).finally(()=>{opening.current=false;});
  },[initial,notify]);
  // Vite occasionally reloads the renderer while the same main-process session is still open.
  useEffect(()=>{
    if(!import.meta.hot||initial||sessionStorage.getItem(modeKey)!=='open')return;
    sessionStorage.removeItem(modeKey);
    open();
  },[initial,open]);
  const navigate=useCallback((next:()=>void)=>{
    if(opening.current)return;
    if(mode.current)mode.current.leave(next);
    else next();
  },[]);
  return {active:Boolean(initial),open,navigate,render:(sidebar:HTMLDivElement|null,toolbar:HTMLDivElement|null)=>
    initial?<AudioDesk initial={initial} mode={mode} sidebar={sidebar} toolbar={toolbar} leave={()=>{
      if(import.meta.hot)sessionStorage.removeItem(modeKey);
      show(undefined);
    }}/>:null};
}
const views=['卡片','列表','紧凑','大字'] as const;
type AudioDeskProps={initial:DeskResult;mode:RefObject<ModeHandle|null>;sidebar:HTMLDivElement|null;toolbar:HTMLDivElement|null;leave:()=>void};
function useDesk({initial,leave,mode}:AudioDeskProps){
  const destination=useRef<(()=>void)|null>(null);
  const panel=useRef<HTMLDivElement>(null);
  useLayoutEffect(()=>{panel.current?.focus({preventScroll:true});},[]);
  const [data,update]=useState(initial),[groupId,groupBy]=useState(''),[ids,select]=useState<string[]>([]);
  const [tab,choose]=useState<Tab>(initial.book?.guide?'帮助':'属性'),[filter,find]=useState(''),[mini,shrink]=useState(false);
  const [error,warn]=useState(''),[message,info]=useState(''),[confirm,ask]=useState(false);
  const undo=useRef<DeskBook[]>([]),redo=useRef<DeskBook[]>([]),search=useRef<HTMLInputElement>(null);
  const book=data.book!,live=data.live!,p=deskCurrent(book);
  const accept=(s:DeskResult)=>{
    update(prev=>({...prev,...s}));
    if(s.message!==undefined)info(s.message);
  };
  const send=(q:DeskRequest)=>{
    warn('');info('');
    void window.tbLink.audioDesk(q).then(result=>{if(q.kind==='exit'){leave();destination.current?.();}else accept(result);}).catch((e:unknown)=>warn(errorText(e)));
  };
  useEffect(()=>{
    const off=window.tbLink.onAudioDesk(accept);
    void window.tbLink.audioDesk({kind:'scan'}).then(accept).catch((e:unknown)=>warn(errorText(e)));
    return off;
  },[]);
  useEffect(()=>{
    void setWindowAlwaysOnTop(book.alwaysOnTop).catch((e:unknown)=>warn(errorText(e)));
    return ()=>{void setWindowAlwaysOnTop(false).catch(()=>undefined);};
  },[book.alwaysOnTop]);
  const control:DeskUI['control']=q=>send({kind:'control',control:q});
  const stopAll=()=>control({op:'stopAll'});
  useKeyCommands('home',{'transport.stop':stopAll});
  useKeyCommands('timeline',{'transport.stop':stopAll});
  useKeyCommands('global',{'transport.stop':stopAll});
  const group=p.groups.find(g=>g.id===groupId)??p.groups[0]!;
  const list=useMemo(()=>p.cards.filter(a=>(filter||a.group===group.id)&&deskSearch(a,filter)),[p,group.id,filter]);
  const c=p.cards.find(a=>a.id===ids.at(-1))??list[0];
  const selected=ids.length?ids:c?[c.id]:[];
  const voice=live.voices.find(v=>v.slot==='main');
  const playing=p.cards.find(a=>a.id===voice?.id)??c;
  const waves=useMemo(()=>{
    const source=new Map((data.files??[]).map(f=>[f.id,f.wave]));
    return new Map(p.cards.map(a=>[a.id,deskWave(a,source.get(a.file??'')??[])]));
  },[data.files,p.cards]);
  const wave=(a:DeskCard)=>waves.get(a.id)??[];
  const duration=voice?.duration??(playing?deskDuration(playing):0);
  const position=voice?.position??0;
  const running=voice?.state==='播放中';
  const save=(b:DeskBook)=>{accept({book:b});send({kind:'save',book:b});};
  const edit:DeskUI['edit']=fn=>{
    if(live.locked)return;
    const b=structuredClone(book);fn(deskCurrent(b),b);
    if(b.active!==book.active&&(live.busy||live.recording||live.voices.length)){warn('切换项目前请先停止播放和录音，并等待文件处理完成');return;}
    undo.current=[...undo.current.slice(-39),book];redo.current=[];save(b);
  };
  const history=(back:boolean)=>{
    const b=(back?undo:redo).current.pop();if(!b)return;
    (back?redo:undo).current.push(book);save(b);
  };
  const set:DeskUI['set']=fields=>edit((_,b)=>Object.assign(b,fields));
  const setAlwaysOnTop:DeskUI['setAlwaysOnTop']=enabled=>{
    void setWindowAlwaysOnTop(enabled).then(()=>set({alwaysOnTop:enabled})).catch((e:unknown)=>warn(errorText(e)));
  };
  const patch:DeskUI['patch']=fields=>edit(a=>{const card=a.cards.find(s=>s.id===c?.id);if(card)Object.assign(card,fields);});
  const ui:DeskUI={book,p,c,selected,edit,set,patch,send,control,setAlwaysOnTop,live,data,group:group.id,choose};
  const switchGroup=(id:string)=>{groupBy(id);find('');select([]);};
  const showCard=(id:string)=>{select([id]);choose('属性');};
  const add=(paths:string[]=[],folder=false,g=group.id)=>{
    switchGroup(g);choose('属性');send({kind:'import',group:g,folder,paths});
  };
  const text=()=>{
    const id=uid();
    edit(a=>a.cards.push(deskCardSchema.parse({id,group:group.id,file:null,name:'文字提示',icon:'提示',duration:10,note:'等待主持人上台'})));
    find('');showCard(id);
  };
  const remove=()=>{edit(a=>{a.cards=a.cards.filter(card=>!selected.includes(card.id));});select([]);};
  const copy=()=>edit(a=>{a.cards.push(...a.cards.filter(r=>selected.includes(r.id)).map(r=>({...r,id:uid(),name:r.name.slice(0,250)+' 副本',hotkey:'',systemKey:'',playerKey:''})));});
  const drop=(e:DragEvent,target?:string,id?:string)=>{
    e.preventDefault();e.stopPropagation();
    if(e.dataTransfer.files.length){add([...e.dataTransfer.files].map(file=>window.tbFile.getPathForFile(file)),false,target??group.id);return;}
    const key=e.dataTransfer.getData('application/x-desk');
    const from=p.cards.findIndex(a=>a.id===key);
    if(from<0)return;
    edit(a=>{
      if(target)a.cards[from]!.group=target;
      if(id)move(a.cards,from,p.cards.findIndex(x=>x.id===id));
    });
  };
  const toggle=()=>control(running?{op:'pause'}:voice?.state==='已暂停'?{op:'resume'}:{op:'play',id:c?.id});
  const play=(a:DeskCard|undefined)=>{if(a&&!a.disabled)control({op:'play',id:a.id});};
  const seek=(value:number)=>control({op:voice&&voice.state!=='已结束'?'seek':'restart',id:playing?.id,value});
  const next=(offset:number)=>switchGroup(p.groups[(p.groups.indexOf(group)+offset+p.groups.length)%p.groups.length]!.id);
  const act=(event:KeyboardEvent)=>{
    if(event.repeat&&event.code==='Enter'){event.preventDefault();return;}
    if(event.defaultPrevented||event.nativeEvent.isComposing||event.target instanceof HTMLInputElement||event.target instanceof HTMLTextAreaElement||event.target instanceof HTMLSelectElement)return;
    const key=chordOf(event.nativeEvent),action=Object.keys(DESK_KEYS).find(k=>(book.keys[k]??DESK_KEYS[k])===key);
    if(event.repeat&&action!=='音量增加'&&action!=='音量减小')return;
    if(live.locked&&action!=='锁定')return;
    if(event.code==='Enter'&&event.target instanceof HTMLButtonElement&&!event.target.classList.contains('desk-tile'))return;
    const card=p.cards.find(a=>a.playerKey===key||(a.group===group.id&&a.hotkey===key)),g=p.groups.find(a=>a.hotkey===key),t=p.tracks.find(a=>a.hotkey===key);
    if(!action&&!card&&!g&&!t)return;
    if(live.recording&&action&&tabs.some(name=>name===action&&name!=='录音'))return;
    event.preventDefault();
    if(card){play(card);return;}
    if(t){control({op:'restart',slot:t.id,id:t.card});return;}
    if(g){switchGroup(g.id);return;}
    const focus=(n:number)=>{const item=list[n];if(item)select([item.id]);};
    const current=c?list.indexOf(c):-1;
    const reorder=(direction:number)=>{const to=list[current+direction];if(c&&to)edit(a=>move(a.cards,p.cards.indexOf(c),p.cards.indexOf(to)));};
    const ops:Record<string,()=>void>={
      '导入文件夹':()=>add([],true),'禁用或启用':()=>patch({disabled:!c?.disabled}),'上移素材':()=>reorder(-1),'下移素材':()=>reorder(1),
      '上一张':()=>focus(current-1),'下一张':()=>focus(current+1),'第一张':()=>focus(0),'最后一张':()=>focus(list.length-1),
      '单曲循环':()=>patch({after:'loop'}),'播完停止':()=>patch({after:'stop'}),'连续接播':()=>patch({after:'next'}),
      '取消裁剪':()=>patch({parts:[] }),'倒放':()=>patch({reverse:!c?.reverse}),'节拍器':()=>patch({click:!c?.click}),
      '倍速加':()=>patch({speed:Math.min(2,(c?.speed??1)+0.25)}),'倍速减':()=>patch({speed:Math.max(0.5,(c?.speed??1)-0.25)}),'原速':()=>patch({speed:1}),
      '素材音量加':()=>patch({volume:Math.min(book.limit,(c?.volume??100)+10)}),'素材音量减':()=>patch({volume:Math.max(0,(c?.volume??100)-10)}),
      '主音量复位':()=>set({volume:100}),'退回 10 秒':()=>seek(position-10),'前进 10 秒':()=>seek(position+10),'剩余 10 秒':()=>seek(duration-10),'剩余 30 秒':()=>seek(duration-30),
      '卡片视图':()=>set({view:'卡片'}),'列表视图':()=>set({view:'列表'}),'紧凑视图':()=>set({view:'紧凑'}),'大字视图':()=>set({view:'大字'}),
      '显示时长':()=>set({showTime:!book.showTime}),'显示备注':()=>set({showNote:!book.showNote}),'显示波形':()=>set({showWave:!book.showWave}),
      '放大界面':()=>set({scale:Math.min(2,book.scale+0.1)}),'缩小界面':()=>set({scale:Math.max(0.75,book.scale-0.1)}),'恢复缩放':()=>set({scale:1}),
      '下一条节目音频':()=>{const order=p.shows[0]!.items.flatMap(s=>s.cards);const id=order[order.indexOf(voice?.id??'')+1];if(id)control({op:'restart',id});},
      '重播当前':()=>control({op:'restart',id:playing?.id}),'清空搜索':()=>find(''),
      '播放或暂停':toggle,'播放所选':()=>play(c),'停止':()=>control({op:'stop'}),'全部停止':stopAll,'上一首':()=>control({op:'previous'}),'下一首':()=>control({op:'next'}),
      '前进 5 秒':()=>seek(position+5),'后退 5 秒':()=>seek(position-5),'从头播放':()=>seek(0),'闪避':()=>control({op:'duck'}),'静音':()=>control({op:'mute'}),
      '音量增加':()=>control({op:'volume',value:book.volume+10}),'音量减小':()=>control({op:'volume',value:book.volume-10}),
      '撤销':()=>history(true),'重做':()=>history(false),'全选':()=>select(list.map(a=>a.id)),'复制':copy,'移除':remove,'导入':()=>add(),
      '搜索':()=>search.current?.focus(),'文字提示':text,'锁定':()=>control({op:'lock'}),'迷你模式':()=>shrink(!mini),'刷新设备':()=>send({kind:'scan'}),
      '切换视图':()=>set({view:views[(views.indexOf(book.view)+1)%4]!}),'下个分组':()=>next(1),'上个分组':()=>next(-1)
    };
    if(action?.startsWith('多轨')&&action!=='多轨')p.tracks.forEach(r=>control({op:action==='多轨全播'?'play':action==='多轨暂停'?'pause':'stop',slot:r.id,id:r.card}));
    else if(action&&ops[action])ops[action]();
    else { const selectedTab=tabs.find(name=>name===action);if(selectedTab)choose(selectedTab); }
  };
  useImperativeHandle(mode,()=>({leave(next){
    if(live.locked){warn('操作已锁定，请先解锁');return;}
    if(live.recording){choose('录音');shrink(false);warn('请先停止并保存录音');return;}
    if(live.busy){warn('请等待文件处理完成');return;}
    destination.current=next;
    if(live.voices.some(v=>v.state!=='已结束')||live.link||live.backup)ask(true);
    else send({kind:'exit'});
  }}));
  useKeyOverlay(true,{blocks:true,panel,close:()=>{
    if(confirm)ask(false);
    else if(!useShortcutStore.getState().switchesOff.has('plainEscapeStops'))stopAll();
  }});
  let mtc='';
  if(playing?.mtc&&voice&&voice.mtc>0)try{mtc=formatMtcOffset(parseMtcOffset(playing.offset,book.fps)+position*1000,book.fps);}catch{mtc='请检查起始时间码';}
  return {ui,play,mini,act,panel,stopAll,shrink,confirm,ask,mtc,voice,playing,wave,running,toggle,seek,position,duration,
    switchGroup,group,add,text,showCard,find,select,search,filter,drop,list,history,copy,remove,undo,redo,error,message,warn,tab};
}
function AudioDesk(props:AudioDeskProps){
  const {ui,play,mini,act,panel,stopAll,shrink,confirm,ask,mtc,voice,playing,wave,running,toggle,seek,position,duration,
    switchGroup,group,add,text,find,select,search,filter,drop,list,history,copy,remove,undo,redo,error,message,warn,tab,showCard}=useDesk(props);
  const {book,p,c,live,selected,set,edit,control,send,choose,data}=ui;
  const files=data.files??[];
  const videoRef=useRef<HTMLVideoElement>(null);
  const preview=playing?.file?files.find(file=>file.id===playing.file)?.preview:undefined;
  useEffect(()=>{
    const video=videoRef.current;
    if(!video)return;
    if(video.src!==preview){video.src=preview??'';video.load();}
  },[preview]);
  useEffect(()=>{
    const video=videoRef.current;
    if(!video)return;
    if(running)void video.play().catch(()=>undefined);else video.pause();
  },[running,playing?.id]);
  useEffect(()=>{
    const video=videoRef.current;
    if(video&&running&&Math.abs(video.currentTime-position)>0.35)video.currentTime=position;
  },[position,running]);
  return <div ref={panel} tabIndex={-1} role="region" aria-label="独立播放" className="audio-desk" data-theme={book.theme==='浅色'?'light':'dark'} data-mini={mini} style={{'--desk-accent':book.accent,zoom:book.scale} as CSSProperties}
      {...ownKeys('Space','Enter','ArrowLeft','ArrowRight')} onKeyDown={act}>
      {props.toolbar&&createPortal(<div className="desk-titlebar">
        <span title={p.name}><AudioLines size={16} strokeWidth={1.5}/><strong>{p.name}</strong></span>
        {live.recording>0&&<Btn act={()=>choose('录音')}><Mic/> 录音中 {deskTime((Date.now()-live.recording)/1000)}</Btn>}
        <Btn act={stopAll}>全部停止</Btn>
        <IconButton label={live.locked?'解锁':'锁定'} icon={live.locked?Lock:Unlock} onClick={()=>control({op:'lock'})}/>
        <IconButton label={mini?'展开':'迷你模式'} icon={mini?Maximize2:Minimize2} onClick={()=>shrink(!mini)}/>
      </div>,props.toolbar)}
      {live.backup&&<div className="desk-row">{live.backup}</div>}
      {confirm&&<div className="desk-row"><span>离开将停止全部播放、遥控与热备。</span><Btn act={()=>ask(false)}>取消</Btn><Btn act={()=>send({kind:'exit'})}>停止并离开</Btn></div>}
      <fieldset disabled={live.locked}>
      <section className="desk-deck">
        <div className="desk-transport">
          <strong title={playing?.name}>{playing?.name??'未选择素材'}</strong>
          <div><IconButton label="上一首" icon={SkipBack} onClick={()=>control({op:'previous',id:playing?.id})}/>
            <IconButton label={running?'暂停':'播放'} icon={running?Pause:Play} variant="primary" onClick={toggle}/>
            <IconButton label="停止" icon={Square} onClick={()=>control({op:'stop'})}/>
            <IconButton label="下一首" icon={SkipForward} onClick={()=>control({op:'next',id:playing?.id})}/></div>
          <small>{voice?.state??'已停止'} {playing?.speed??1}× {mtc?' · MTC '+mtc:''}</small>
        </div>
        <div className="desk-monitor">
          <div className="desk-row" style={{fontFamily:book.clock}}><time>{deskTime(position)}</time>
            <span className="desk-spectrum">{voice?.spectrum.map((n,i)=><i key={i} style={{height:Math.max(1,n/2.55)+'%'}}/>)}</span>
            <time>−{deskTime(duration-position)}</time></div>
          <div className="desk-charts">{preview&&<video ref={videoRef} className="desk-video-preview" muted playsInline preload="metadata" aria-label="视频预览"/>}{playing&&!playing.file?<div className="desk-prompt" style={{fontSize:playing.fontSize,textAlign:playing.align,fontWeight:playing.bold?500:400,color:playing.color}}>{playing.note}</div>:
            <div style={{height:book.waveHeight}}><Seek data={playing?wave(playing):[]} at={position} duration={duration} style={book.waveStyle} change={seek}/></div>}
            {book.meters.map((kind,i)=><DeskMeter key={i} kind={kind} color={book.accent} voice={voice}/>)}</div>
        </div>
        <div className="desk-master">
          <div className="desk-row"><IconButton label={live.muted?'取消静音':'静音'} icon={live.muted?VolumeX:Volume2} onClick={()=>control({op:'mute'})}/>
          <span>{Math.min(book.volume,book.limit)}%</span><Btn act={()=>control({op:'duck'})} on={live.ducking}>闪避 {book.duck}%</Btn></div>
          <input aria-label="主音量" type="range" max={book.limit} value={Math.min(book.volume,book.limit)} onChange={e=>set({volume:+e.target.value})}/>
          {[0,1].map(i=><meter key={i} aria-label={i?'右声道':'左声道'} min={0} max={1} high={0.9} value={voice?.peaks[i]??0}/>)}
        </div>
      </section>
      {!mini&&<>
      <nav aria-label="播放工具">{tabs.map(name=><Btn key={name} disabled={Boolean(live.recording)&&name!=='录音'} act={()=>choose(name)} on={tab===name}>{name}</Btn>)}</nav>
      {props.sidebar&&createPortal(<fieldset disabled={live.locked} className="desk-content desk-sidebar">
        <aside aria-label="项目与分组">
          <Pick label="项目" value={p.id} items={Object.fromEntries(book.projects.map(a=>[a.id,a.name]))} change={active=>{if(live.voices.length){warn('请先停止播放');return;}set({active});switchGroup('');}}/>
          <details><summary>管理项目</summary>
            <Text label="名称" value={p.name} change={s=>edit(a=>{a.name=s;})}/>
            <Btn act={()=>{if(live.voices.length){warn('请先停止播放');return;}const id=uid();edit((_,b)=>{b.projects.push(deskProject(id,'新项目'));b.active=id;});switchGroup('');}}>新建项目</Btn>
            <Btn disabled={book.projects.length<2||Boolean(live.voices.length)} act={()=>{edit((_,b)=>{b.projects=b.projects.filter(s=>s.id!==p.id);b.active=b.projects[0]!.id;});switchGroup('');}}>移除本项目</Btn>
          </details>
          <div className="desk-row"><strong>分组</strong><span className="desk-spacer"/><IconButton label="新建分组" icon={Plus} onClick={()=>{const id=uid();edit(a=>a.groups.push({id,name:'分组 '+(a.groups.length+1),color:book.accent,hotkey:''}));switchGroup(id);}}/></div>
          {p.groups.map(g=><Button variant="ghost" className="desk-group" key={g.id} aria-pressed={g.id===group.id}
            onClick={()=>switchGroup(g.id)} onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e,g.id)}>
            <i style={{background:g.color}}/><span title={g.name}>{g.name}</span><small>{p.cards.filter(a=>a.group===g.id).length}</small>
          </Button>)}
          <details><summary>编辑分组</summary>
            <Text label="名称" value={group.name} change={s=>edit(a=>{a.groups[p.groups.indexOf(group)]!.name=s;})}/>
            <label>颜色<input type="color" value={group.color} onChange={e=>edit(a=>{a.groups[p.groups.indexOf(group)]!.color=e.target.value;})}/></label>
            <Bind label="快捷键" value={group.hotkey} change={s=>edit(a=>{a.groups[p.groups.indexOf(group)]!.hotkey=s;})}/>
            <IconButton label="上移分组" icon={ChevronUp} onClick={()=>edit(a=>move(a.groups,p.groups.indexOf(group),p.groups.indexOf(group)-1))}/>
            <IconButton label="下移分组" icon={ChevronDown} onClick={()=>edit(a=>move(a.groups,p.groups.indexOf(group),p.groups.indexOf(group)+1))}/>
            <Btn disabled={p.groups.length===1} act={()=>{edit(a=>{a.groups=a.groups.filter(g=>g.id!==group.id);for(const item of a.cards)if(item.group===group.id)item.group=a.groups[0]!.id;});switchGroup('');}}>移除并归入首组</Btn>
          </details>
        </aside>
      </fieldset>,props.sidebar)}
      <div className="desk-content">
        <section className="desk-library" onDragOver={e=>e.preventDefault()} onDrop={e=>drop(e)}>
          <div className="desk-row">
            <TextInput ref={search} type="search" aria-label="搜索素材" placeholder="搜索名称、拼音、备注" value={filter} onChange={e=>{find(e.target.value);select([]);}}/>
            <Button variant="primary" icon={Plus} onClick={()=>add()}>导入</Button>
            <IconButton label="导入文件夹" icon={FolderOpen} onClick={()=>add([],true)}/>
            <Btn act={text}>文字提示</Btn>
            <select aria-label="视图" value={book.view} onChange={e=>set({view:e.target.value as DeskBook['view']})}>{views.map(a=><option key={a}>{a}</option>)}</select>
          </div>
          <div className="desk-grid" data-view={book.view} style={book.columns?{gridTemplateColumns:`repeat(${book.columns},minmax(0,1fr))`}:undefined}>
            {!list.length&&<div className="desk-empty"><Music2/><strong>{filter?'没有匹配的素材':'拖入音频、视频或文件夹'}</strong>
              <span>{filter?'试试拼音首字母或清空搜索':'视频只导入声音。双击卡片或按 Enter 播放。'}</span>
              <Btn act={()=>filter?find(''):add()}>{filter?'清空搜索':'选择本机文件'}</Btn></div>}
            {list.map((a,i)=>{
              const statusColor=voice?.id===a.id?(voice.state==='播放中'?book.statusColors.playing:voice.state==='已暂停'?book.statusColors.paused:undefined):a.disabled?book.statusColors.disabled:undefined;
              return <Button key={a.id} className="desk-tile" title={a.name+' '+a.note} draggable aria-pressed={selected.includes(a.id)}
              data-current={voice?.id===a.id} style={{borderLeftColor:a.color,minHeight:book.cardHeight||undefined,...(statusColor?{borderColor:statusColor}:{})}} onDragStart={e=>e.dataTransfer.setData('application/x-desk',a.id)} onDrop={e=>drop(e,a.group,a.id)}
              onContextMenu={e=>{e.preventDefault();showCard(a.id);}}
              onClick={e=>{
                const from=list.findIndex(x=>x.id===selected[0]);
                if(e.shiftKey&&from>=0)select(list.slice(Math.min(i,from),Math.max(i,from)+1).map(x=>x.id));
                else if(e.ctrlKey)select(selected.includes(a.id)?selected.filter(k=>k!==a.id):[...selected,a.id]);
                else select([a.id]);
              }} onDoubleClick={()=>play(a)}>
              <small>{book.showIcon?a.icon+' ':''}{book.number}{String(i+book.start).padStart(book.digits,'0')} {book.showTag?a.tag:''} {a.hotkey} {a.mtc?'MTC':''}</small>
              <strong>{a.name}</strong>
              {book.showWave&&a.file&&book.view==='卡片'&&<Wave data={wave(a)}/>}
              {book.showNote&&a.note&&<span>{a.note}</span>}
              <small>{a.disabled?'已禁用':a.file&&files.find(f=>f.id===a.file)?.missing?'文件缺失':voice?.id===a.id?voice.state:modes[a.after]} {book.showTime?deskTime(deskDuration(a)):''}</small>
            </Button>;
            })}
          </div>
          <div className="desk-row"><span>{list.length} 张 · 选中 {selected.length}</span><span className="desk-spacer"/>
            <Btn act={()=>select(list.map(a=>a.id))}>全选</Btn><Btn act={copy} disabled={!c}>复制</Btn><Btn act={remove} disabled={!c}>移除</Btn>
            <IconButton label="撤销" icon={Undo2} disabled={!undo.current.length} onClick={()=>history(true)}/>
            <IconButton label="重做" icon={Redo2} disabled={!redo.current.length} onClick={()=>history(false)}/></div>
        </section>
        <aside className="desk-tool" aria-label={tab}><DeskTools key={p.id} tab={tab} ui={ui}/></aside>
      </div></>}
      </fieldset>
      <footer role={error||live.message?'alert':'status'}>{error||live.message||live.busy||message||(live.locked?'已锁定 · 点击锁形按钮解锁':'双击播放 · 空格暂停或继续 · Shift+Esc 全部停止')}</footer>
    </div>;
}
