import { stat } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { deskCurrent,deskDuration,deskNext,deskOverlap,deskWave,parseMtcOffset } from '@tb/core/link';
import { deskControlSchema,type DeskBook,type DeskCard,type DeskControl,type DeskLive,type NativePlaybackCommand } from '@tb/schema';
import type { MidiClaim,MidiPortBroker } from './midi-port-broker';
import { NativePlaybackClient } from './native-playback-client';
import type { DeskMedia } from './audio-desk-media';

type Voice=DeskLive['voices'][number];
type Strip={client:NativePlaybackClient;click:boolean;delay:number};
type Run={voice:Voice;card:DeskCard;strips:Strip[];claim?:MidiClaim;since:number;offset:number;overlap:number;ending:boolean;fade?:AbortController;closed?:Promise<void>};
type Payload<T> = T extends NativePlaybackCommand ? Omit<T,'generation'|'protocol'|'requestId'> : never;
type Command = Payload<NativePlaybackCommand>;

export class DeskTransport {
  private serial=0;
  private slots=new Map<string,Run>();
  private tails=new Set<Run>();
  private pending=new Map<string,Run>();
  muted=false;
  ducking=false;
  locked=false;
  standby=false;
  constructor(private deps:{book:()=>DeskBook;media:DeskMedia;engine:string;ports:MidiPortBroker;authorize:()=>Promise<void>;
    error:(e:unknown)=>void;changed:()=>void}){}
  get active(){return this.pending.size>0||this.tails.size>0||this.voices.some(v=>v.state!=='已结束');}
  get voices(){return [...this.slots.values(),...this.pending.values()].map(r=>r.voice);}
  private send(strip:Strip,c:Command){
    return strip.client.command({...c,requestId:++this.serial,generation:1,protocol:4});
  }
  private all(r:Run,c:Command){
    return Promise.all(r.strips.map(s=>this.send(s,c)));
  }
  private async gain(r:Run){
    const book=this.deps.book(),project=deskCurrent(book);
    const track=project.tracks.find(t=>t.id===r.voice.slot);
    const bank=project.banks.find(b=>b.id===track?.bank);
    const card=project.cards.find(c=>c.id===r.card.id)??r.card;
    const cap=(v:number)=>Math.min(v,book.limit)/100;
    const gain=track?(track.mute?0:cap(track.volume)*cap(bank?.volume??100)):cap(book.volume)*cap(card.volume);
    await Promise.all(r.strips.map(s=>this.send(s,{kind:'deck-gain',volume:s.click?1:gain})));
  }
  async locate(){
    const main=this.slots.get('main');
    if(!main?.claim||main.closed||!main.strips[0])throw new Error('请先播放开启了时间码的素材');
    await this.send(main.strips[0],{kind:'locate-mtc'});
  }
  async levels(){
    if(this.standby)await this.cutTails();
    await Promise.all([...this.slots.values()].map(async r=>{
      if(r.closed)return;
      await this.gain(r);
      await this.envelope(r,this.deps.book().smooth?140:0);
    }));
  }
  private envelope(r:Run,durationMs:number){
    const book=this.deps.book();
    const volume=this.standby||this.muted?0:this.ducking?book.duck/100:1;
    return Promise.all(r.strips.map(s=>this.send(s,{kind:'volume',durationMs,
      volume:this.standby?0:r.voice.slot==='main'&&!s.click?volume:1})));
  }
  private cutTails(slot?:string){
    const closing:Promise<void>[]=[];
    for(const tail of this.tails){
      if(slot&&tail.voice.slot!==slot)continue;
      tail.fade?.abort();
      if(tail.closed)closing.push(tail.closed);
    }
    return Promise.all(closing);
  }
  private close(r:Run,fade=0):Promise<void>{
    if(r.closed)return r.closed;
    this.tails.add(r);
    r.closed=(async()=>{
      try{
        if(fade>0&&r.voice.state==='播放中'){
          const controller=new AbortController();
          r.fade=controller;
          await this.all(r,{kind:'volume',volume:0,durationMs:fade});
          try{await wait(fade,undefined,{signal:controller.signal});}
          catch(e){if(!controller.signal.aborted)throw e;}
        }
      }finally{
        try{await Promise.all(r.strips.map(s=>s.client.close()));}
        finally{r.claim?.release();this.tails.delete(r);}
      }
    })();
    return r.closed;
  }
  async stop(slot?:string,fade=0){
    const closing:Promise<void>[]=[];
    const fading=this.cutTails(slot);
    for(const map of [this.pending,this.slots])for(const [k,r] of map){
      if(slot&&slot!==k)continue;
      map.delete(k);
      closing.push(this.close(r,fade));
    }
    await Promise.all([fading,...closing]);
  }
  private async prepare(r:Run,offset:number,previous:Run|undefined){
    const book=this.deps.book(),project=deskCurrent(book),c=r.card,slot=r.voice.slot;
    const track=project.tracks.find(t=>t.id===slot);
    const selected=track?.outputs.length?track.outputs:c.outputs.length?c.outputs:book.outputs;
    const routes=Array.from(new Set(selected.length?selected:['default'])).map(id=>({id,click:false}));
    if(c.click&&!track)for(const id of c.clickOutputs.length?c.clickOutputs:routes.map(s=>s.id))routes.push({id,click:true});
    const paths=await Promise.all(routes.map(async ({id,click})=>{
      const delay=book.devices.find(d=>d.id===id)?.delay??0;
      const pcmPath=await this.deps.media.render(c,delay,click);
      const endMs=(await stat(pcmPath)).size/192;
      return {id,click,delay,pcmPath,endMs};
    }));
    if(r.closed)return;
    let midiDevice:number|null=null,offsetMs=0;
    if(c.mtc&&slot==='main'&&!this.standby){
      try{
        offsetMs=parseMtcOffset(c.offset,book.fps);
        if(offsetMs+paths[0]!.endMs>=86400000)throw new Error('时间码超过一天，请修改起始码');
        const ports=(await this.deps.ports.listPorts(false)).outputs.filter(p=>p.name===book.port);
        if(ports.length!==1)throw new Error('时间码没有发出，请选择唯一的 MIDI 接口');
        if(r.closed)return;
        if(previous?.claim){await this.all(previous,{kind:'stop-mtc'});previous.claim.release();}
        const claim=await this.deps.ports.claimFormal(book.port,'时间码');
        if(r.closed||claim.others().length){claim.release();throw new Error('MIDI 接口正在使用，请检查时间码设置');}
        r.claim=claim;midiDevice=ports[0]!.id;
      }catch(e){offsetMs=0;this.deps.error(e);}
    }
    if(r.closed)return;
    const results=await Promise.allSettled(paths.map(async (path,i)=>{
      const client=new NativePlaybackClient(this.deps.engine,()=>undefined,e=>{if(!r.closed)this.deps.error(e);});
      const strip={client,click:path.click,delay:path.delay};
      r.strips.push(strip);
      await client.start();
      if(r.closed)return;
      const frameRate=book.fps==='29.97df'?29.97:book.fps==='30'?30:book.fps==='25'?25:24;
      await this.send(strip,{kind:'prepare',audioDeviceId:path.id,pcmPath:path.pcmPath,sampleRate:48000,startMs:0,endMs:path.endMs,
        frameRate,offsetMs,volume:0,midiDevice:i===0?midiDevice:null,...(i===0&&midiDevice!==null?{midiPortName:book.port}:{})});
      const clock=await client.readClock(1,['ready','error']);
      if(clock.audioError||clock.state==='error')throw new Error('声音设备没有准备好，请重新扫描');
      if(offset>0)await this.send(strip,{kind:'seek',positionMs:offset*1000});
    }));
    if(r.closed)return;
    for(let i=results.length-1;i>=0;i--){
      const result=results[i]!;
      if(result.status==='rejected'){
        const strip=r.strips.splice(i,1)[0]!;
        await strip.client.close();
        this.deps.error(result.reason);
      }
    }
    if(!r.strips.some(s=>!s.click))throw new Error('所选输出均不可用，请检查声卡');
    await this.gain(r);
  }
  async play(c:DeskCard,slot='main',position=0,automatic=false){
    if(c.disabled)throw new Error('这张卡片已禁用，请先启用');
    const book=this.deps.book(),previous=this.slots.get(slot),duration=deskDuration(c);
    const offset=Math.max(0,Math.min(duration-0.001,position));
    const prior=this.pending.get(slot);
    const voice:Voice={slot,id:c.id,state:'准备中',position:offset,duration,peaks:[0,0],line:[],spectrum:[],mtc:0};
    const wave=this.deps.media.files.find(f=>f.id===c.file)?.wave??[];
    const overlap=c.file&&slot==='main'?deskOverlap(book,duration,deskWave(c,wave)):0;
    const r:Run={voice,card:c,strips:[],since:0,offset,overlap,ending:false};
    this.pending.set(slot,r);
    try{
      if(prior)await this.close(prior);
      await this.deps.authorize();
      if(r.closed)return;
      if(c.file)await this.prepare(r,offset,previous);
      if(r.closed)return;
      const fade=previous?.voice.state==='播放中'&&c.file&&previous.card.file?Math.min(overlap,automatic?previous.overlap:book.fade)*1000:0;
      if(previous){
        await this.cutTails(slot);
        if(r.closed)return;
        if(previous.claim&&!previous.closed&&!r.claim)await this.all(previous,{kind:'stop-mtc'});
        if(this.slots.get(slot)===previous)this.slots.delete(slot);
        void this.close(previous,fade).catch(this.deps.error);
      }
      if(r.closed)return;
      await this.envelope(r,fade);
      if(r.closed)return;
      await this.all(r,{kind:'play'});
      if(r.closed)return;
      if(r.strips.length){
        const clock=await r.strips[0]!.client.readClock(1,['playing','ended','error']);
        if(clock.state==='error')throw new Error('播放中断，请检查声卡');
      }
      if(r.closed)return;
      r.since=performance.now();voice.state='播放中';
      this.slots.set(slot,r);
    }catch(e){
      if(!r.closed){await this.close(r);throw e;}
    }finally{if(this.pending.get(slot)===r)this.pending.delete(slot);}
  }
  async control(input:DeskControl):Promise<void>{
    const {op,slot,value,id,mode}=deskControlSchema.parse(input);
    const r=this.slots.get(slot),book=this.deps.book(),project=deskCurrent(book);
    const card=project.cards.find(c=>c.id===(id??r?.card.id))??(id?undefined:r?.card);
    if(op==='lock'){this.locked=!this.locked;return;}
    if(op==='stopAll')return this.stop();
    if(op==='stop')return this.stop(slot,book.smooth?120:0);
    if(this.locked)throw new Error('操作已锁定，请先解锁');
    if(op==='mute'||op==='duck'||op==='volume'){
      if(op==='mute')this.muted=!this.muted;
      if(op==='duck')this.ducking=!this.ducking;
      if(op==='volume'){book.volume=Math.max(0,Math.min(book.limit,value??0));this.deps.changed();}
      await Promise.all([this.cutTails('main'),this.levels()]);return;
    }
    if(!card)throw new Error('请先选择素材');
    if(op==='mode'&&mode){card.after=mode;this.deps.changed();return;}
    if(op==='previous'||op==='next'){
      const next=deskNext(project.cards,card,op==='next'?1:-1);
      if(!next)throw new Error('已经到分组边界，请选择其他素材');
      return this.play(next,slot);
    }
    if(op==='restart'||op==='play'){
      if(op==='play'&&r?.card.id===card.id&&r.voice.state==='播放中'){
        if(book.again==='忽略')return;
        if(book.again==='暂停')return this.control({op:'pause',slot});
      }
      return this.play(card,slot,value);
    }
    if(op==='pause'||op==='seek')await this.cutTails(slot);
    if(!r||r.closed)return;
    if(op==='pause'&&r.voice.state==='播放中'){
      if(book.smooth){await this.all(r,{kind:'volume',volume:0,durationMs:100});await wait(100);}
      if(r.closed)return;
      await this.all(r,{kind:'pause'});
      r.voice.state='已暂停';
    }
    if(op==='seek'){
      const pos=Math.max(0,Math.min(r.voice.duration-0.001,value??0));
      await this.all(r,{kind:'seek',positionMs:pos*1000});
      r.voice.position=pos;r.ending=false;
    }
    if((op==='resume'&&r.voice.state==='已暂停')||(op==='seek'&&r.voice.state==='播放中')){
      await this.envelope(r,book.smooth?100:0);
      if(r.closed)return;
      await this.all(r,{kind:'play'});
      r.voice.state='播放中';r.offset=r.voice.position;r.since=performance.now();
    }
  }
  tick(){
    for(const [slot,r] of this.slots){
      const v=r.voice;
      if(v.state!=='播放中'||r.closed)continue;
      const clock=r.strips[0]?.client.clock;
      if(r.card.file){
        if(!clock||clock.audioError||clock.state==='error'){
          this.deps.error(new Error('无法确认声卡位置，请检查输出设备'));
          void this.stop(slot).catch(this.deps.error);continue;
        }
        v.position=Math.min(clock.positionMs/1000,v.duration);v.peaks=clock.analysis.peaks;
        v.line=clock.analysis.waveLine??[];
        v.spectrum=Array.from({length:64},(_,i)=>Math.max(...clock.analysis.spectrum.slice(i*16,i*16+16)));
        if(clock.midiError&&v.mtc!==-1){v.mtc=-1;this.deps.error(new Error('时间码中断，请检查 MIDI 接口'));}
        else if(!clock.midiError)v.mtc=clock.midiSent;
      }else v.position=Math.min(v.duration,r.offset+(performance.now()-r.since)/1000);
      const ended=clock?clock.state==='ended':v.position>=v.duration;
      if(ended){v.state='已结束';void this.close(r).catch(this.deps.error);}
      if(r.ending||this.pending.has(slot)||this.standby)continue;
      const project=deskCurrent(this.deps.book()),card=project.cards.find(c=>c.id===r.card.id)??r.card;
      const next=slot==='main'?deskNext(project.cards,card):project.tracks.find(t=>t.id===slot)?.loop?card:undefined;
      if(!next||(!ended&&(!next.file||v.duration-v.position>r.overlap)))continue;
      r.ending=true;
      void this.play(next,slot,0,true).catch(this.deps.error);
    }
  }
}
