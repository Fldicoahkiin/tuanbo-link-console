import { existsSync } from 'node:fs';
import { join,basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import { writeFile,rename,readFile } from 'node:fs/promises';
import { dialog,globalShortcut } from 'electron';
import { deskBookSchema,deskRequestSchema,type DeskResult,type DeskControl,type DeskLive } from '@tb/schema';
import { deskCurrent,deskDue,deskParts,newDeskBook } from '@tb/core/link';
import { DeskMedia,deskError,deskFiles,deskFormats } from './audio-desk-media';
import { DeskTransport } from './audio-desk-transport';
import { packDesk,unpackDesk } from './audio-desk-workspace';
import { DeskNetwork } from './audio-desk-network';
import { deskDocument } from './audio-desk-document';
import type { MidiPortBroker } from './midi-port-broker';
import { readNativePlaybackDevices } from './native-playback-client';

export class AudioDeskService {
  private book=newDeskBook();
  private media:DeskMedia;
  private player:DeskTransport;
  private net:DeskNetwork;
  private timer:ReturnType<typeof setInterval>|null=null;
  private init:Promise<void>|null=null;
  private saveTail=Promise.resolve();
  private message='';
  private busy='';
  private capturing=false;
  private previous=0;
  private stopCount=0;
  private slotStops=new Map<string,number>();
  private nextBeat=0;
  private registered=new Set<string>();
  private shortcuts='';
  private error=(e:unknown)=>{this.message=deskError(e);this.deps.log(this.message);};
  constructor(private deps:{root:string;ffmpeg:string;engine:string;ports:MidiPortBroker;emit:(s:DeskResult)=>void;
    log:(s:string)=>void;authorize:()=>Promise<void>;check:()=>void}){
    this.media=new DeskMedia(deps.root,deps.ffmpeg,deps.engine);
    const common={media:this.media,book:()=>this.book,error:this.error};
    this.player=new DeskTransport({...common,engine:deps.engine,ports:deps.ports,authorize:async()=>{
      await deps.authorize();deps.check();
      if(!this.timer)throw new Error('请先打开独立播放');
    },changed:()=>this.changed()});
    this.net=new DeskNetwork({...common,player:this.player,control:c=>{
      if(c.op==='stop')this.slotStops.set('main',(this.slotStops.get('main')??0)+1);
      return this.control(c);
    }});
  }
  private detached=false;
  async pageGone(){
    if(!this.timer)return;
    this.detached=true;
    this.cleanupKeys();
    await this.net.mobile(false,'');
    if(this.media.started){
      try{
        const p=deskCurrent(this.book);
        const card=await this.media.finish(p.groups[0]!.id);
        p.cards.push(card);
        await this.save();
        this.message='界面中断，录音已保存到第一个分组';
      }catch(e){this.error(e);}
    }
  }
  get active(){return this.capturing||this.player.active||Boolean(this.media.started)||Boolean(this.busy);}
  private get path(){return join(this.deps.root,'book.json');}
  private async load(){
    await this.media.init();
    if(existsSync(this.path))this.book=deskBookSchema.parse(JSON.parse(await readFile(this.path,'utf8')));
  }
  private save(){
    const data=JSON.stringify(this.book);
    const operation=this.saveTail.then(async()=>{
      const temp=this.path+'.'+randomUUID();
      await writeFile(temp,data);
      await rename(temp,this.path);
    });
    this.saveTail=operation.catch(this.error);
    return operation;
  }
  private changed(){
    this.deps.emit({book:this.book});
    void this.save();
  }
  private cleanupKeys(){
    for(const key of this.registered)globalShortcut.unregister(key);
    this.registered.clear();this.shortcuts='';
  }
  private keys(){
    const cards=deskCurrent(this.book).cards.filter(c=>c.systemKey&&!c.disabled);
    const signature=JSON.stringify(cards.map(c=>[c.id,c.systemKey]));
    if(this.shortcuts===signature)return;
    this.cleanupKeys();this.shortcuts=signature;
    for(const c of cards){
      const key=c.systemKey.replace(/Key([A-Z])$/,'$1').replace(/Digit([0-9])$/,'$1');
      if(!/^(Ctrl|Alt)\+/.test(key)){this.error('系统快捷键需要包含 Ctrl 或 Alt');continue;}
      try{
        if(globalShortcut.register(key,()=>{if(!this.player.locked)void this.control({op:'play',id:c.id}).catch(this.error);}))this.registered.add(key);
        else this.error('快捷键已占用，请更换 '+key);
      }catch(e){this.error(e);}
    }
  }
  private status():DeskLive{
    return {voices:this.player.voices,muted:this.player.muted,ducking:this.player.ducking,locked:this.player.locked,
      recording:this.media.started,monitoring:this.media.monitoring,inputPeaks:this.media.inputPeaks,message:this.message,busy:this.busy,link:this.net.link,qr:this.net.qr,
      uploads:this.net.uploads.map(({id,name})=>({id,name})),backup:this.net.backup,peers:this.net.other,clients:this.net.connections};
  }
  private tick(){
    const now=Date.now();
    this.player.tick();
    if(now>=this.nextBeat){this.nextBeat=now+600;void this.net.heartbeat().catch(this.error);}
    const p=deskCurrent(this.book);
    for(const task of this.detached?[]:p.tasks){
      const at=deskDue(task,Math.max(this.previous+1,now-1200));
      if(at===null||at>now)continue;
      const skip=task.skip||this.player.locked||this.player.standby||(!task.force&&this.player.voices.some(v=>v.slot==='main'&&v.state!=='已结束'));
      task.done++;task.skip=false;
      if(task.repeat==='一次'||(task.limit&&task.done>=task.limit))task.enabled=false;
      if(!skip)void this.player.play(p.cards.find(c=>c.id===task.card.id)??task.card).catch(this.error);
      this.changed();
    }
    this.previous=now;
    this.deps.emit({live:this.status()});
  }
  async close(){
    if(this.timer)clearInterval(this.timer);
    this.stopCount++;this.timer=null;this.cleanupKeys();this.media.cancel();
    await this.net.mobile(false,'');await this.net.join(0,'');
    await this.player.stop();this.player.locked=false;
    await this.saveTail;
  }
  private async control(c:DeskControl){
    const slot=c.slot??'main',epoch=this.stopCount,stops=this.slotStops.get(slot);
    if(!['pause','stop','stopAll'].includes(c.op))await this.deps.authorize();
    if(!this.timer||epoch!==this.stopCount||stops!==this.slotStops.get(slot))return;
    if(this.player.standby&&['play','restart','next','previous'].includes(c.op))throw new Error('请先退出热备，再手动播放');
    if(c.op==='stopAll')this.media.stopMonitor();
    if(c.op==='stopAll'&&this.player.standby){
      await this.net.join(0,'');
      this.message='已全部停止，重新配对后才能跟随主机';
      return;
    }
    await this.player.control(c);
  }
  async request(value:unknown,authorize:(value:unknown)=>Promise<void>):Promise<DeskResult>{
    const q=deskRequestSchema.parse(value);
    const slot=q.kind==='control'?q.control.slot:'main';
    if(q.kind==='control'){
      if(q.control.op==='stopAll')this.stopCount++;
      if(q.control.op==='stop')this.slotStops.set(slot,(this.slotStops.get(slot)??0)+1);
    }
    const epoch=this.stopCount,stops=this.slotStops.get(slot);
    await authorize(q);
    if(q.kind==='control'&&(epoch!==this.stopCount||stops!==this.slotStops.get(slot)))return {};
    if(q.kind==='open'){
      this.deps.check();
      await (this.init??=this.load());
      if(this.detached){this.detached=false;this.keys();}
      if(!this.timer){
        this.previous=Date.now();
        this.timer=setInterval(()=>this.tick(),100);
        this.keys();
      }
      return {book:this.book,files:this.media.resultFiles(),workspace:this.media.root,live:this.status()};
    }
    if(q.kind==='exit'){
      if(this.busy||this.media.started||this.capturing)throw new Error('请先停止录音，并等待文件处理完成');
      await this.close();return {};
    }
    if(!this.timer)throw new Error('请重新打开独立播放');
    const p=deskCurrent(this.book);
    if(q.kind==='control'){
      this.message='';await this.control(q.control);return {live:this.status()};
    }
    if(q.kind==='save'){
      if(this.player.locked)throw new Error('操作已锁定，请先解锁');
      if(q.book.active!==this.book.active&&this.active)throw new Error('切换项目前请先停止播放和录音');
      for(const c of deskCurrent(q.book).cards)deskParts(c);
      this.book=q.book;this.keys();
      await this.save();await this.player.levels();return {};
    }
    if(q.kind==='midi'){
      this.deps.check();
      if(!q.test){
        await this.player.locate();
        return {message:'时间码全帧已交给接口，请在接收端确认'};
      }
      if(!this.book.port||this.player.active)throw new Error('请先停止独立播放，并选择 MIDI 输出');
      const handle=await this.deps.ports.open('output',this.book.port);
      try{
        await this.deps.ports.send(handle,[0x90,60,64]);
        await new Promise(resolve=>setTimeout(resolve,150));
        await this.deps.ports.send(handle,[0x80,60,0]);
      }finally{await this.deps.ports.close(handle);}
      return {message:'测试音符已交给接口，请在接收端确认'};
    }
    if(q.kind==='scan'){
      const result:DeskResult={};
      try{result.outputs=(await readNativePlaybackDevices(this.deps.engine)).audio;}catch(e){this.error(e);}
      try{result.inputs=await this.media.microphones();}catch(e){this.error(e);}
      try{result.ports=(await this.deps.ports.listPorts(true)).outputs.map(o=>o.name);}catch(e){this.error(e);}
      return result;
    }
    if(q.kind==='balance'){
      if(this.player.locked||this.player.active||this.media.started)throw new Error('自动平衡前请先停止播放和录音');
      const cards=p.cards.filter(card=>q.ids.includes(card.id)&&card.file);
      if(!cards.length)throw new Error('请选择至少一张有音频的卡片');
      const values=await Promise.all(cards.map(async card=>({card,db:await this.media.loudnessDb(card.file!)})));
      for(const {card,db} of values){
        const target=-18;
        const adjusted=card.volume*Math.pow(10,(target-db)/20);
        card.volume=Math.max(0,Math.min(this.book.limit,Math.round(adjusted)));
      }
      this.changed();
      return {book:this.book,message:'已按参考响度平衡 '+values.length+' 张素材'};
    }
    if(q.kind==='remote'){await this.net.mobile(q.enable,q.pin);return {live:this.status()};}
    if(q.kind==='backup'){
      if(q.rank&&this.player.active)throw new Error('配对前请先停止播放');
      await this.net.join(q.rank,q.room);return {live:this.status()};
    }
    if(q.kind==='workspace'){
      if(this.active||this.player.locked||this.net.backup||this.net.link)throw new Error('请先解锁，停止播放与录音，关闭遥控和热备，并等待文件处理完成');
      this.busy='正在选择文件夹';
      try{
        const {filePaths}=await dialog.showOpenDialog({title:q.action==='unpack'?'选择含演出.json 的副本文件夹':'选择存放位置，软件会新建文件夹',
          properties:q.action==='unpack'?['openDirectory']:['openDirectory','createDirectory']});
        const directory=filePaths[0];
        if(!directory)return {};
        const progress=(s:string)=>{this.busy=s;};
        if(q.action==='pack'){
          const dest=await packDesk(this.media,p,directory,progress);
          return {message:'演出副本已保存到 '+dest};
        }
        if(q.action==='migrate'){
          await this.media.migrate(directory,progress);
          return {message:'已更换工作空间，原文件仍保留',workspace:this.media.root,files:this.media.resultFiles()};
        }
        const imported=await unpackDesk(this.media,directory,progress);
        this.book.projects.push(imported);
        await this.save();
        return {message:'已导入 '+imported.name+'，请在项目列表选择',book:this.book,files:this.media.resultFiles()};
      }finally{this.busy='';}
    }
    if(q.kind==='record'){
      if(this.capturing||this.busy)throw new Error('设备正在准备，请稍等');
      this.capturing=true;
      try{
        if(q.monitor){
          const output=(await readNativePlaybackDevices(this.deps.engine)).audio.find(d=>d.id===q.monitor);
          if(!output||q.inputs.every(id=>id==='loopback'))throw new Error('请选择麦克风和已连接的耳机输出');
          if(output.isDefault&&q.inputs.includes('loopback'))throw new Error('同时录制电脑声音时，请选择另一台设备监听，避免人声录入两次');
        }
        await this.media.record(q.inputs,q.levels,this.error,q.monitor,()=>!this.detached&&Boolean(this.timer)&&epoch===this.stopCount);
        return {live:this.status()};
      }
      finally{this.capturing=false;}
    }
    if(this.busy)throw new Error('请等上一个文件处理完成');
    this.busy='正在准备文件';this.message='';
    const errors:string[]=[];
    try{
      if(q.kind==='document'){
        const file=await dialog.showSaveDialog({defaultPath:q.format==='script'?'主持稿.txt':'节目单.'+q.format});
        if(file.filePath)await writeFile(file.filePath,deskDocument(p,q.id,q.format),{flag:'wx'});
        return {message:file.canceled?'':'已导出'};
      }
      if(q.kind==='export'){
        const folder=await dialog.showOpenDialog({properties:['openDirectory','createDirectory']});
        if(!folder.filePaths[0])return {};
        let count=0,skipped=0;
        for(const c of p.cards.filter(c=>q.ids.includes(c.id))){
          if(!c.file){skipped++;continue;}
          this.busy='正在导出 '+c.name;
          const file=c.name.replace(/[<>:"/\\|?*]/g,'_').slice(0,100);
          try{await this.media.output(c,join(folder.filePaths[0],file+'.'+q.format),q.small,q.click);count++;}
          catch(e){errors.push(c.name+' '+deskError(e));}
        }
        if(errors.length)this.error(errors.join('\n'));
        return {message:'已导出 '+count+' 首，跳过 '+skipped+' 张文字卡，失败 '+errors.length+' 首'};
      }
      const added=[];
      if(q.kind==='mirror'){
        const project=await this.net.mirror();
        this.book.projects.push(project);this.book.active=project.id;
      }else if(q.kind==='finish')added.push(await this.media.finish(q.group));
      else if(q.kind==='receive'){
        const upload=this.net.uploads.find(f=>f.id===q.id);
        if(!upload)throw new Error('找不到手机文件，请重新上传');
        added.push(await this.media.add(upload.path,q.group,upload.name));
        this.net.uploads=this.net.uploads.filter(f=>f.id!==q.id);
      }else{
        const paths=q.paths.length?q.paths:(await dialog.showOpenDialog({properties:q.folder?['openDirectory']:q.replace?['openFile']:['openFile','multiSelections'],filters:[{name:'音视频',extensions:deskFormats}]})).filePaths;
        if(!paths.length)return {};
        for(const path of await deskFiles(paths)){
          this.busy='正在导入 '+basename(path);
          try{
            const c=await this.media.add(path,q.group);
            c.after=this.book.defaultAfter;
            if(q.replace){
              const old=p.cards.find(card=>card.id===q.replace);
              if(old){old.file=c.file;old.duration=c.duration;old.parts=[];}
              break;
            }
            added.push(c);
          }catch(e){errors.push(basename(path)+' '+deskError(e));}
        }
      }
      const current=deskCurrent(this.book);
      for(const card of added){
        if(!current.groups.some(g=>g.id===card.group))card.group=current.groups[0]!.id;
        current.cards.push(card);
      }
      await this.save();this.keys();
      if(errors.length)this.error(errors.join('\n'));
      return {book:this.book,files:this.media.resultFiles(),message:errors.length?'导入失败 '+errors.length+' 个，请检查文件':''};
    }finally{this.busy='';}
  }
}
