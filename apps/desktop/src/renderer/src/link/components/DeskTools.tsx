import { useState } from 'react';
import { deskCardSchema,type DeskBook } from '@tb/schema';
import { deskDuration,deskTime } from '@tb/core/link';
import { meters } from './DeskMeters';
import { DESK_KEYS } from '../keys/keymap';
import { Bind,Btn,Check,Devices,Num,Pick,Text,modes,type DeskUI,type Tab } from './desk-controls';
import { DeskClip,DeskTracks } from './DeskClip';
import { DeskSchedule,DeskScript,DeskShow } from './DeskShow';

export const deskThemes:Record<string,string>={'深色':'#409cff','浅色':'#0066cc','海蓝':'#49a3ff','靛蓝':'#929afa','青绿':'#41c8bd','松石':'#5ed4db','紫罗兰':'#b798ea','珊瑚':'#ff9388','玫瑰':'#f28ec0','琥珀':'#eab759','薄荷':'#6be3a1','银灰':'#bac3d0'};
const fadeActions=[['resume','继续'],['pause','暂停'],['stop','停止'],['mute','静音'],['unmute','取消静音']] as const;
function DeskStatusColors({book,set}:{book:DeskBook;set:(change:Partial<DeskBook>)=>void}){
  return <><strong>卡片状态颜色</strong>{([['playing','播放中'],['paused','已暂停'],['disabled','已禁用']] as const).map(([key,label])=><label key={key}>{label}<input type="color" value={book.statusColors[key]} onChange={e=>set({statusColors:{...book.statusColors,[key]:e.target.value}})}/></label>)}</>;
}
function DeskFadePolicy({book,set}:{book:DeskBook;set:(change:Partial<DeskBook>)=>void}){
  return <details><summary>独立淡化策略</summary><small>每台电脑保存。关闭总开关会同时关闭这些淡化动作。</small>{fadeActions.map(([key,label])=>{const action=book.fadePolicy[key];const patch=(change:Partial<typeof action>)=>set({fadePolicy:{...book.fadePolicy,[key]:{...action,...change}}});return <div className="desk-box" key={key}><Check label={label+'时淡化'} value={action.enabled} change={enabled=>patch({enabled})}/><Num label="时长（秒）" value={action.duration} max={30} step={0.01} change={duration=>patch({duration})}/></div>;})}</details>;
}
export function DeskTools({ui,tab}:{ui:DeskUI;tab:Tab}){
  const {book,p,c,live,data,edit,send,selected,set,group}=ui;
  const [monitor,listen]=useState('');
  const [levels,adjust]=useState<Record<string,number>>({});
  const [inputs,select]=useState<string[]>([]),[pin,password]=useState(''),[room,pair]=useState(''),[rank,number]=useState(2);
  const [format,formatAs]=useState<'wav'|'flac'|'mp3'|'ogg'>('wav'),[small,compress]=useState(false),[click,beat]=useState(false),[query,find]=useState('');
  const chosen=p.cards.filter(a=>selected.includes(a.id)&&a.file),total=chosen.reduce((s,a)=>s+deskDuration(a),0);
  const voices=live.voices;
  switch(tab){
    case '属性':case '裁剪':return c?<DeskClip key={c.id} ui={ui} c={c} cut={tab==='裁剪'}/>:<p>选择一张卡片，查看播放设置。</p>;
    case '素材库':{
      const results=data.files?.filter(f=>f.name.toLowerCase().includes(query.toLowerCase()))??[];
      return <>
        <Text label="本机素材" value={query} change={find}/>
        <small>已归档 {results.length} 首。移除卡片不会删除声音，可以从这里再次使用。</small>
        <Btn disabled={!chosen.length||voices.length>0} act={()=>send({kind:'balance',ids:selected})}>自动平衡已选素材</Btn>
        {results.map(f=><div key={f.id} className="desk-box">
          <strong>{f.name}</strong><span>{deskTime(f.size/192000)} · {(f.size/1048576).toFixed(1)} MB</span>
          <Btn disabled={f.missing} act={()=>edit(a=>a.cards.push(deskCardSchema.parse({
            id:crypto.randomUUID(),file:f.id,group,name:f.name,icon:f.preview?'视频':'音乐',duration:f.size/192000,bpm:f.bpm||120,after:book.defaultAfter
          })))}>{f.missing?'文件缺失':'添加到当前分组'}</Btn>
        </div>)}
      </>;
    }
    case '多轨':return <DeskTracks ui={ui}/>;
    case '节目单':return <DeskShow ui={ui}/>;
    case '定时':return <DeskSchedule ui={ui}/>;
    case '主持稿':return <DeskScript ui={ui}/>;
    case '录音':return <>
      <strong>选择要录制的声音</strong>
      {[{id:'loopback',name:'电脑声音 · 默认播放设备'},...data.inputs??[]].map(d=>
        <div key={d.id}>
          <Check label={d.name} value={inputs.includes(d.id)} change={on=>{if(!live.recording)select(on?[...inputs,d.id]:inputs.filter(k=>k!==d.id));}}/>
          {inputs.includes(d.id)&&(live.recording?<meter aria-label={d.name} min={0} max={1} value={live.inputPeaks[d.id]??0}/>:<Num label="录音增益 %" value={levels[d.id]??100} max={300} change={v=>adjust({...levels,[d.id]:v})}/>)}
        </div>)}
      {live.monitoring!==undefined&&inputs.some(id=>id!=='loopback')&&!live.recording&&<>
        <Pick label="实时监听输出" value={monitor} items={Object.fromEntries<string>([['','关闭'],...(data.outputs??[]).map(s=>[s.id,s.name] as const)])} change={listen}/>
        {monitor&&<small>请戴好耳机，先调低耳机音量。外放可能啸叫。录制电脑声音时请用另一块声卡监听。</small>}
      </>}
      {live.monitoring&&<small>正在监听麦克风。Shift+Esc 可立即关闭监听，录音继续。</small>}
      <small>支持多路麦克风混录。录制前请征得参与者同意。停止后保存到当前分组，可试听、裁剪和导出。</small>
      <Btn act={()=>send({kind:'scan'})}>重新扫描设备</Btn>
      {live.recording?<Btn act={()=>send({kind:'finish',group})}>停止并保存 · {deskTime((Date.now()-live.recording)/1000)}</Btn>:
        <Btn disabled={!inputs.length} act={()=>{
          send({kind:'record',inputs,levels,monitor:inputs.some(id=>id!=='loopback')?monitor:''});listen('');
        }}>开始录音</Btn>}
    </>;
    case '手机':return <>
      <strong>局域网遥控与传文件</strong><small>只在可信网络开启。扫码者可以操作主播放器、查看主持稿和上传音视频。请勿分享二维码。</small>
      {live.link?<><img width={208} height={208} src={live.qr} alt="扫码打开手机遥控"/><span>已连接 {live.clients} 台</span>
        <Btn act={()=>send({kind:'remote',enable:false,pin:''})}>关闭遥控并作废二维码</Btn></>:<>
        <label>访问密码<input type="password" maxLength={64} placeholder="可选" value={pin} onChange={e=>password(e.target.value)}/></label>
        <Btn act={()=>send({kind:'remote',enable:true,pin})}>开启手机遥控</Btn></>}
      {live.uploads.map(u=><Btn key={u.id} act={()=>send({kind:'receive',id:u.id,group})}>添加到分组 · {u.name}</Btn>)}
    </>;
    case '热备':return <>
      <small>仅在可信局域网使用。两台电脑校准系统时间，输入相同口令。序号最小的电脑主控，其余静音跟随主播放。网络分区可能导致两台同时出声，演出前请先断网测试。</small>
      {live.backup?<><strong>{live.backup}</strong>{live.peers.map(a=><span key={a}>{a}</span>)}
      <Btn act={()=>send({kind:'mirror'})}>同步主机素材到新项目</Btn>
      <Btn act={()=>send({kind:'backup',rank:0,room:''})}>退出热备</Btn></>:<>
        <Num label="本机序号" min={1} max={99} value={rank} change={number}/>
        <label>配对口令<input type="password" value={room} placeholder="至少 12 位" maxLength={80} onChange={e=>pair(e.target.value)}/></label>
        <Btn disabled={room.length<12} act={()=>send({kind:'backup',rank,room})}>启用热备</Btn></>}
    </>;
    case '设备':return <>
      <Btn act={()=>send({kind:'scan'})}>重新扫描设备</Btn>
      <Devices ui={ui} ids={book.outputs} change={outputs=>set({outputs})} label="主输出"/>
      <Pick label="MIDI 输出" items={Object.fromEntries<string>([['','不发送'],...(data.ports??[]).map(s=>[s,s] as const)])} value={book.port} change={port=>set({port})}/>
      <Pick label="帧率" items={['24','25','29.97df','30'] as const} value={book.fps} change={fps=>set({fps})}/>
      <div><Btn disabled={!book.port||voices.length>0} act={()=>send({kind:'midi',test:true})}>发送测试音符</Btn>
      <Btn disabled={!voices.some(v=>v.slot==='main'&&v.mtc>0)} act={()=>send({kind:'midi',test:false})}>发送时间码全帧</Btn></div>
      <small>要发送 MTC，请在素材属性开启时间码。每次只从主播放的第一个设备发出。</small>
      {data.outputs?.map(d=>{
        const device=book.devices.find(v=>v.id===d.id)??{id:d.id,name:'',color:book.accent,delay:0,icon:'音箱' as const};
        const patch=(x:Partial<DeskBook['devices'][number]>)=>set({devices:[...book.devices.filter(v=>v.id!==d.id),{...device,...x}]});
        return <div key={d.id} className="desk-box"><strong style={{color:device.color}}>{d.name}</strong>
          <Text label="别名" value={device.name} change={name=>patch({name})}/>
          <label>颜色<input type="color" value={device.color} onChange={e=>patch({color:e.target.value})}/></label>
          <Pick label="用途" value={device.icon} items={['音箱','耳机','监听'] as const} change={icon=>patch({icon})}/>
          <Num label="延迟 ms" value={device.delay} max={2000} step={10} change={delay=>patch({delay})}/></div>;
      })}
    </>;
    case '导出':return <>
      <strong>已选 {chosen.length} 首 · {deskTime(total)}</strong>
      <Pick label="格式" value={format} items={['wav','flac','mp3','ogg'] as const} change={formatAs}/>
      {(format==='mp3'||format==='ogg')&&<Check label="压缩音频" value={small} change={compress}/>}
      <Check label="混入节拍器" value={click} change={beat}/>
      <small>保留裁剪、声道、倒放、音量、倍速和淡入淡出。已有同名文件会跳过，请选择空文件夹。</small>
      <Btn disabled={!chosen.length} act={()=>send({kind:'export',ids:selected,format,small,click})}>选择目录并导出</Btn>
      {chosen.map(a=><span key={a.id}>{a.name} · {deskTime(deskDuration(a))}</span>)}
    </>;
    case '快捷键':return <>
      <small>点输入框后按组合键，Backspace 清除。Shift+Esc 随时停止。</small>
      <Text label="搜索操作" value={query} change={find}/>
      {Object.entries(DESK_KEYS).filter(([k])=>k.includes(query)).map(([k,v])=><Bind key={k} label={k} value={book.keys[k]??v} change={s=>set({keys:{...book.keys,[k]:s}})}/>)}
      <Btn act={()=>set({keys:{}})}>恢复默认键位</Btn>
    </>;
    case '设置':return <>
      <details><summary>工作空间与演出备份</summary>
        <p style={{overflowWrap:'anywhere'}}>{data.workspace}</p>
        <small>更换目录时复制本机全部归档，保留原文件。备份只带当前项目和用到的音频。导入为新项目，定时、系统快捷键和时间码默认关闭。</small>
        <Btn act={()=>send({kind:'workspace',action:'migrate'})}>更换工作空间</Btn>
        <Btn act={()=>send({kind:'workspace',action:'pack'})}>备份当前演出</Btn>
        <Btn act={()=>send({kind:'workspace',action:'unpack'})}>导入演出副本</Btn>
      </details>
      <Pick label="切换过渡" value={book.transition} items={['关闭','淡入淡出','智能过渡'] as const} change={transition=>set({transition})}/>
      <Num label="过渡秒数" value={book.fade} max={30} step={0.1} change={fade=>set({fade})}/>
      <Check label="暂停、继续、停止时平滑过渡" value={book.smooth} change={smooth=>set({smooth})}/>
      <Check label="播放时自动跳过首尾静音" value={book.trimSilence} change={trimSilence=>set({trimSilence})}/>
      <Check label="独立播放窗口始终置顶" value={book.alwaysOnTop} change={ui.setAlwaysOnTop}/>
      <DeskFadePolicy book={book} set={set}/>
      <Num label="闪避音量 %" value={book.duck} min={5} max={100} change={duck=>set({duck})}/>
      <Check label="允许音量超过 100%（最高 300%）" value={book.limit===300} change={on=>set({limit:on?300:100})}/>
      <Pick label="重复点播" value={book.again} items={['忽略','暂停','重播'] as const} change={again=>set({again})}/>
      <Pick label="默认接播" value={book.defaultAfter} items={modes} change={defaultAfter=>set({defaultAfter})}/>
      <strong>编号与外观</strong>
      <Text label="编号前缀" value={book.number} max={24} change={v=>set({number:v})}/>
      <Num label="起始编号" value={book.start} change={start=>set({start})}/>
      <Num label="位数" value={book.digits} min={1} max={6} change={digits=>set({digits})}/>
      <Pick label="主题" items={Object.keys(deskThemes)} value={book.theme} change={theme=>set({theme,accent:deskThemes[theme]!})}/>
      <label>标记色<input type="color" value={book.accent} onChange={e=>set({accent:e.target.value})}/></label>
      <Num label="缩放" value={book.scale} min={0.75} max={2} step={0.05} change={scale=>set({scale})}/>
      <Num label="卡片列数（0 自动）" value={book.columns} min={0} max={8} change={columns=>set({columns})}/>
      <Num label="卡片高度（0 默认）" value={book.cardHeight} min={0} max={300} change={cardHeight=>set({cardHeight})}/>
      <Num label="波形高度" value={book.waveHeight} min={40} max={200} change={waveHeight=>set({waveHeight})}/>
      <Pick label="波形样式" value={book.waveStyle} items={['缎带','柱状','镜像','线条','填充','方块','双向','单向'] as const} change={waveStyle=>set({waveStyle})}/>
      <Pick label="时间字体" value={book.clock} items={['Consolas','Cascadia Mono','Arial','Segoe UI','Impact','Georgia','Courier New','Verdana','Tahoma','Microsoft YaHei','Times New Roman']} change={clock=>set({clock})}/>
      <details><summary>动态图 · {book.meters.length} / 4</summary>
        {book.meters.map((name,i)=><div className="desk-box" key={i} draggable onDragOver={event=>event.preventDefault()} onDragStart={event=>event.dataTransfer.setData('text/plain',String(i))} onDrop={event=>{
          const from=Number(event.dataTransfer.getData('text/plain'));
          if(!Number.isInteger(from)||from===i)return;
          const next=[...book.meters],item=next.splice(from,1)[0];
          if(item)next.splice(i,0,item);
          set({meters:next});
        }}>
          <Pick label={'位置 '+(i+1)} items={meters} value={name} change={k=>set({meters:book.meters.map((old,j)=>j===i?k:old)})}/>
          <Btn act={()=>set({meters:book.meters.filter((_,j)=>i!==j)})}>移除</Btn>
        </div>)}
        <Btn disabled={book.meters.length>=4} act={()=>set({meters:[...book.meters,'频谱']})}>添加动态图</Btn>
      </details>
      <Check label="显示备注" value={book.showNote} change={showNote=>set({showNote})}/>
      <Check label="显示卡片波形" value={book.showWave} change={showWave=>set({showWave})}/>
      <Check label="显示时长" value={book.showTime} change={showTime=>set({showTime})}/>
      <Check label="显示卡片图标" value={book.showIcon} change={showIcon=>set({showIcon})}/>
      <Check label="显示卡片标识" value={book.showTag} change={showTag=>set({showTag})}/>
      <DeskStatusColors book={book} set={set}/>
    </>;
    case '帮助':return <>
      <strong>第一次使用</strong><p>把音视频拖到中间，或点“导入”。视频只取声音，文件保存在本机。单击选中，双击或按 Enter 播放。Ctrl 加单击可多选，Shift 加单击可连续选择。</p>
      <p>在“属性”设置播完后做什么。“裁剪”可以分段保留、倒放和设置节拍器。多轨和主播放彼此独立，主播放的静音和闪避只影响音乐。</p>
      <p>在“设备”选择输出。修改设备、裁剪、倍速或时间码后，重新播放生效。离开独立播放会停止全部音轨、关闭遥控和热备。</p>
      <p>已保存 {p.cards.length} 张卡片 · 当前 {voices.length} 路</p>
      <Btn act={()=>{edit((_,b)=>{b.guide=false;});ui.choose('属性');}}>开始使用</Btn>
    </>;
  }
}
