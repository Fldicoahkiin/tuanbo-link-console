import { randomUUID,createHash } from 'node:crypto';
import { spawn,execFile } from 'node:child_process';
import { createReadStream,createWriteStream,existsSync,constants } from 'node:fs';
import { z } from 'zod';
import { readdir,stat,rename,readFile,writeFile,mkdir,unlink,mkdtemp,copyFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { join,extname,basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { deskCardSchema,nativePlaybackDevicesSchema,deskResultSchema,type DeskCard,type DeskResult } from '@tb/schema';
import { deskDuration,deskParts,deskTempo,deskTrimSilence } from '@tb/core/link';
import { decodeWaveform } from './waveform-service';
import { audioSourceInputArgs,audioSourceTimeFilter } from './audio-source-time';

export const deskFormats='mp3 wav flac ogg oga opus aac m4a wma aif aiff ape alac ac3 amr caf mka mp4 mov mkv avi webm wmv flv m4v mpg mpeg ts'.split(' ');
const deskVideoFormats=new Set('mp4 mov mkv avi webm wmv flv m4v mpg mpeg ts'.split(' '));
export const deskError=(e:unknown):string=>e instanceof Error?e.message:String(e);
export const rawPcm=['-f','s16le','-ar','48000','-ac','2'];
export async function deskFiles(paths:string[]):Promise<string[]> {
  const result:string[]=[];
  async function visit(path:string,depth:number):Promise<void>{
    if(depth>12||result.length>=1000)throw new Error('目录太深或素材超过 1000 个，请分批导入');
    const info=await stat(path);
    if(info.isDirectory()){
      for(const entry of await readdir(path,{withFileTypes:true})) if(!entry.isSymbolicLink())await visit(join(path,entry.name),depth+1);
    }else if(info.isFile()&&deskFormats.includes(extname(path).slice(1).toLowerCase()))result.push(path);
  }
  for(const p of paths)await visit(p,0);
  if(!result.length)throw new Error('没有找到音视频，请选择其他文件');
  return result;
}

export function deskFilters(c:DeskCard,click:'only'|'mix'|'off',delay=0,exporting=false):string {
  const parts=deskParts(c), duration=deskDuration(c);
  const channels={stereo:'anull',left:'pan=stereo|c0=c0|c1=0*c1',right:'pan=stereo|c0=0*c0|c1=c1',mono:'pan=stereo|c0=0.5*c0+0.5*c1|c1=0.5*c0+0.5*c1'};
  const steps=[...c.reverse?['areverse']:[],'atempo='+c.speed,channels[c.channel],
    'afade=t=in:d='+Math.min(c.fadeIn,duration),'afade=t=out:st='+Math.max(0,duration-c.fadeOut)+':d='+Math.min(c.fadeOut,duration),
    'volume='+(exporting?c.volume/100:1),'apad=whole_dur='+duration,'atrim=duration='+duration];
  if(!c.fadeIn)steps.splice(steps.findIndex(s=>s.startsWith('afade=t=in')),1);
  if(!c.fadeOut)steps.splice(steps.findIndex(s=>s.startsWith('afade=t=out')),1);
  const inputs=parts.map((_,i)=>'[s'+i+']').join('');
  const cuts=parts.map((p,i)=>'[s'+i+']atrim=start='+p.start+':end='+p.end+',asetpts=PTS-STARTPTS[p'+i+']').join(';');
  const labels=parts.map((_,i)=>'[p'+i+']').join('');
  const music='[0:a]asplit='+parts.length+inputs+';'+cuts+';'+labels+'concat=n='+parts.length+':v=0:a=1,'+steps.join(',');
  const offset='adelay='+delay+':all=1[out]';
  if(click==='off')return music+','+offset;
  const period=60/c.bpm/c.speed,anchor=c.beat/c.speed;
  const frequency={电子:1100,木鱼:640,蜂鸣:880,方波:420,鼓边:1580,牛铃:730}[c.tone];
  const t='(t-'+anchor+')',cycle='mod('+t+','+period+')';
  const pitch='sin(2*PI*'+frequency+'*'+cycle+'*if(lt(mod('+t+','+(period*c.beats)+'),'+period+'),1.5,1))';
  const note="aevalsrc='if(lt(t,"+anchor+"),0,exp(-95*"+cycle+")*"+(c.tone==='方波'?'sgn('+pitch+')':pitch)+")':s=48000:d="+duration+
    ',pan=stereo|c0=c0|c1=c0,volume='+(c.clickVolume/100);
  return (click==='only'?note:music+'[music];'+note+'[beat];[music][beat]amix=inputs=2:normalize=0')+','+offset;
}

type Media=NonNullable<DeskResult['files']>[number];
export class DeskMedia {
  files:Media[]=[];
  private pending=new Map<string,Promise<string>>();
  private silence=new Map<string,Promise<{start:number;end:number}>>();
  private loudness=new Map<string,Promise<number>>();
  private directory:string;
  constructor(private home:string,private exe:string,private engine:string){this.directory=home;}
  get root(){return this.directory;}
  resultFiles():Media[]{
    return this.files.map(file=>file.preview?{...file,preview:file.preview.startsWith('file:')?file.preview:pathToFileURL(join(this.root,file.preview)).href}:file);
  }
  async init(){
    await mkdir(this.home,{recursive:true});
    const setting=join(this.home,'workspace.json');
    if(existsSync(setting))this.directory=z.string().min(1).parse(JSON.parse(await readFile(setting,'utf8')));
    const index=join(this.home,'files.json');
    if(existsSync(index))this.files=deskResultSchema.shape.files.parse(JSON.parse(await readFile(index,'utf8')))??[];
    for(const f of this.files)f.missing=!existsSync(this.path(f.id));
  }
  path(id:string){return join(this.root,id+'.pcm');}
  silenceBounds(id:string):Promise<{start:number;end:number}> {
    const cached=this.silence.get(id);
    if(cached)return cached;
    const file=this.files.find(item=>item.id===id);
    if(!file||file.missing)throw new Error('找不到音频，请重新关联文件');
    const job=this.readSilenceBounds(id,file.size/192000).finally(()=>this.silence.delete(id));
    this.silence.set(id,job);
    return job;
  }
  async trimSilence(card:DeskCard):Promise<DeskCard> {
    if(!card.file||card.parts.length)return card;
    const bounds=await this.silenceBounds(card.file);
    return deskTrimSilence(card,bounds.start,bounds.end);
  }
  loudnessDb(id:string):Promise<number> {
    const cached=this.loudness.get(id);
    if(cached)return cached;
    const file=this.files.find(item=>item.id===id);
    if(!file||file.missing)throw new Error('找不到音频，请重新关联文件');
    const job=this.readLoudness(id).finally(()=>this.loudness.delete(id));
    this.loudness.set(id,job);
    return job;
  }
  private async readLoudness(id:string):Promise<number> {
    let pending=Buffer.alloc(0),sum=0,count=0;
    for await(const chunk of createReadStream(this.path(id))){
      pending=Buffer.concat([pending,Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk)]);
      const usable=pending.length-pending.length%4;
      for(let i=0;i<usable;i+=2){
        const sample=pending.readInt16LE(i)/32768;
        sum+=sample*sample;count++;
      }
      pending=pending.subarray(usable);
    }
    if(!count)return -60;
    return Math.max(-60,Math.min(6,20*Math.log10(Math.sqrt(sum/count))));
  }
  private async readSilenceBounds(id:string,duration:number):Promise<{start:number;end:number}> {
    const windowBytes=3840;
    const threshold=0.003;
    let pending=Buffer.alloc(0),offset=0,first=-1,last=-1;
    for await(const chunk of createReadStream(this.path(id))){
      pending=Buffer.concat([pending,Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk)]);
      while(pending.length>=windowBytes){
        const window=pending.subarray(0,windowBytes);
        pending=pending.subarray(windowBytes);
        let sum=0,count=0;
        for(let i=0;i+3<window.length;i+=4){
          const left=window.readInt16LE(i)/32768,right=window.readInt16LE(i+2)/32768;
          sum+=left*left+right*right;count+=2;
        }
        const rms=Math.sqrt(sum/Math.max(1,count));
        if(rms>threshold){
          if(first<0)first=offset;
          last=offset+0.02;
        }
        offset+=0.02;
      }
    }
    if(first<0)return {start:0,end:duration};
    const round=(value:number)=>Math.round(value*1000)/1000;
    return {start:round(Math.max(0,first)),end:round(Math.min(duration,Math.max(first+0.02,last)))};
  }
  async migrate(parent:string,progress:(message:string)=>void){
    const dest=await mkdtemp(join(parent,'独立播放-'));
    let count=0;
    for(const f of this.files){
      progress('复制音频 '+(++count)+' / '+this.files.length+' · '+f.name);
      const path=join(dest,f.id+'.pcm');
      await copyFile(this.path(f.id),path,constants.COPYFILE_EXCL);
      if((await stat(path)).size!==f.size)throw new Error('音频不完整，已保留原工作空间 · '+f.name);
      if(f.preview){
        const preview=join(dest,f.preview);
        await copyFile(join(this.root,f.preview),preview,constants.COPYFILE_EXCL);
      }
    }
    const temp=join(this.home,randomUUID()+'.json');
    await writeFile(temp,JSON.stringify(dest),{flag:'wx'});
    await rename(temp,join(this.home,'workspace.json'));
    this.directory=dest;
    for(const f of this.files)f.missing=false;
  }
  async convert(args:string[]){
    if(!this.exe)throw new Error('请先修复音频解码组件');
    await promisify(execFile)(this.exe,['-nostdin','-hide_banner','-loglevel','error','-n',...args],{windowsHide:true,maxBuffer:512000});
  }
  async add(path:string,group:string,name=basename(path,extname(path))):Promise<DeskCard>{
    const id=randomUUID(),pcm=this.path(id);
    await this.convert(['-protocol_whitelist','file,pipe','-format_whitelist','mp3,wav,flac,ogg,aac,asf,aiff,ape,ac3,amr,caf,matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,avi,flv,mpeg,mpegts',...audioSourceInputArgs(0),'-i',path,'-map','0:a:0','-vn','-af',audioSourceTimeFilter(48000),...rawPcm,pcm]);
    const size=(await stat(pcm)).size,duration=size/192000;
    if(!size||duration>86399)throw new Error('音频为空或超过 24 小时，请更换文件');
    const peaks=(await decodeWaveform(path,Math.round(duration*1000))).peaks;
    const wave:number[]=[],stride=Math.max(1,Math.ceil(peaks.length/2400));
    for(let i=0;i<peaks.length;i+=stride)wave.push(Math.round(Math.max(...peaks.slice(i,i+stride))*255)/255);
    const bpmSamples=peaks.slice(0,Math.min(15000,peaks.length));
    const beats=bpmSamples.filter((_,i)=>i%5===0);
    const bpm=deskTempo(beats,duration*bpmSamples.length/peaks.length);
    const sourceExtension=extname(path).slice(1).toLowerCase();
    let preview:string|undefined;
    if(deskVideoFormats.has(sourceExtension)){
      const previewName=id+'.preview.mp4',previewPath=join(this.root,previewName);
      try{
        await this.convert(['-i',path,'-map','0:v:0','-an','-vf','scale=640:-2','-c:v','libx264','-preset','ultrafast','-crf','30','-movflags','+faststart',previewPath]);
        preview=previewName;
      }catch{preview=undefined;}
    }
    const card=deskCardSchema.parse({id,group,name,file:id,duration,bpm:bpm||120,icon:deskVideoFormats.has(sourceExtension)?'视频':'音乐'});
    this.files.push({id,name,size,wave,bpm,missing:false,...(preview?{preview}: {})});
    await this.index();
    return card;
  }
  async index(){
    const temp=join(this.home,randomUUID()+'.json');
    await writeFile(temp,JSON.stringify(this.files));
    await rename(temp,join(this.home,'files.json'));
  }
  render(c:DeskCard,delay:number,click=false):Promise<string>{
    if(!c.file||!existsSync(this.path(c.file)))throw new Error('找不到音频，请重新关联文件');
    if(!delay&&!click&&!c.parts.length&&c.channel==='stereo'&&!c.reverse&&c.speed===1&&!c.fadeIn&&!c.fadeOut)return Promise.resolve(this.path(c.file));
    const filter=deskFilters(c,click?'only':'off',delay);
    const dest=join(this.root,'render-'+createHash('sha256').update(c.file+filter).digest('hex')+'.pcm');
    if(existsSync(dest))return Promise.resolve(dest);
    const old=this.pending.get(dest);
    if(old)return old;
    const temp=dest+'.'+randomUUID()+'.part';
    const job=this.convert([...rawPcm,'-i',this.path(c.file),'-filter_complex',filter,'-map','[out]',...rawPcm,temp])
      .then(async()=>{await rename(temp,dest);return dest;}).finally(()=>this.pending.delete(dest));
    this.pending.set(dest,job);
    return job;
  }
  async output(c:DeskCard,path:string,small:boolean,click:boolean){
    if(!c.file)throw new Error('文字提示没有音频');
    const ext=extname(path);
    const codec=ext==='.mp3'?['-b:a',small?'128k':'320k']:ext==='.ogg'?['-c:a','libvorbis','-q:a',small?'3':'6']:[];
    await this.convert([...rawPcm,'-i',this.path(c.file),'-filter_complex',deskFilters(c,click?'mix':'off',0,true),'-map','[out]','-ar','44100',...codec,path]);
  }
  async microphones(){
    const {stdout}=await promisify(execFile)(this.engine,['--microphones'],{windowsHide:true});
    return nativePlaybackDevicesSchema.parse(JSON.parse(stdout)).audio;
  }
  private sources:{stop:()=>void;mute:()=>void;done:Promise<void>;path:string;gain:number}[]=[];
  monitoring=false;
  stopMonitor(){
    if(!this.monitoring)return;
    this.monitoring=false;
    for(const source of this.sources)source.mute();
  }
  inputPeaks:Record<string,number>={};
  started=0;
  async record(inputs:string[],levels:Record<string,number>,failed:(error:unknown)=>void,monitor='',allowed=()=>true){
    if(this.sources.length)throw new Error('已在录音，请先停止');
    const available=await this.microphones();
    if(!inputs.every(id=>id==='loopback'||available.some(m=>m.id===id)))throw new Error('麦克风已断开，请重新扫描');
    if(!allowed())throw new Error('录音准备已取消');
    this.monitoring=Boolean(monitor);
    try{
      await Promise.all([...new Set(inputs)].map(async id=>{
        const path=join(this.root,randomUUID()+'.raw');
        const gain=(levels[id]??100)/100;
        const listen=Boolean(monitor)&&id!=='loopback';
        const volume=Math.min(1,gain)*0.25/Math.sqrt(inputs.length);
        const child=spawn(this.engine,['--record',id,...listen?[monitor,String(volume)]:[]],{windowsHide:true});
        let errors='',stopping=false;
        child.stdin.on('error',failed);
        child.stdout.on('data',(b:Buffer)=>{
          let peak=0;
          for(let i=0;i+4<=b.length;i+=4)peak=Math.max(peak,Math.abs(b.readFloatLE(i)));
          this.inputPeaks[id]=Math.min(1,peak*gain);
        });
        const ready=new Promise<void>((resolve,reject)=>{
          child.stderr.on('data',(b:Buffer)=>{
            errors+=b.toString();
            if(errors.includes('READY'))resolve();
            if(errors.includes('MONITOR_LOST')){
              this.stopMonitor();
              failed(new Error('耳机监听已中断，录音仍在继续，请检查耳机连接'));
            }
          });
          child.once('error',reject);
          child.once('close',()=>reject(new Error('录音没有启动，请检查设备 '+errors)));
        });
        const done=Promise.all([pipeline(child.stdout,createWriteStream(path,{flags:'wx'})),new Promise<void>((resolve,reject)=>{
          child.once('error',reject);
          child.once('close',code=>code===0&&stopping?resolve():reject(new Error('录音中断，请检查设备 '+errors)));
        })]).then(()=>undefined);
        this.sources.push({path,gain,stop:()=>{stopping=true;child.stdin.end();},
          mute:()=>{if(listen&&child.stdin.writable)child.stdin.write('M');},done});
        void done.catch(failed);
        await ready;
      }));
      if(!allowed())throw new Error('录音准备已取消');
      this.started=Date.now();
    }catch(error){this.cancel();throw error;}
  }
  cancel(){this.monitoring=false;for(const s of this.sources)s.stop();this.sources=[];this.started=0;this.inputPeaks={};}
  async finish(group:string){
    const sources=this.sources;
    if(!sources.length)throw new Error('没有正在录制的音频');
    this.cancel();
    await Promise.all(sources.map(s=>s.done));
    const path=await this.mixRecording(sources);
    const card=await this.add(path,group,'录音 '+new Date().toLocaleString('zh-CN'));
    for(const s of sources)await unlink(s.path);
    await unlink(path);
    return card;
  }
  async mixRecording(sources:{path:string;gain:number}[]){
    const path=join(this.root,randomUUID()+'.wav');
    const mix=sources.map((s,i)=>'['+i+':a]volume='+s.gain+'[in'+i+']').join(';')+';'+
      sources.map((_,i)=>'[in'+i+']').join('')+'amix=inputs='+sources.length+':duration=longest:normalize=0';
    const inputs=sources.flatMap(s=>['-f','f32le','-ar','48000','-ac','2','-i',s.path]);
    const analysis=await promisify(execFile)(this.exe,['-nostdin','-hide_banner',...inputs,'-filter_complex',mix+',volumedetect','-f','null','-'],{windowsHide:true});
    const peak=/max_volume: (-?[\d.]+) dB/.exec(analysis.stderr);
    if(!peak)throw new Error('无法测量录音音量，请检查设备');
    // volumedetect measures clipped s16. Limit the mix first when full scale is reached.
    const normalize=Number(peak[1])<0?',volume='+Math.min(36,-Number(peak[1])-0.5)+'dB':',alimiter=limit=0.94:level=0:latency=1';
    await this.convert([...inputs,'-filter_complex',mix+normalize,'-c:a','pcm_f32le',path]);
    return path;
  }
}
