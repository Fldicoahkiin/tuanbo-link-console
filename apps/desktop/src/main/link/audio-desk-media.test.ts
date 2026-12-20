import { expect,it,vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp,readFile,stat,writeFile } from 'node:fs/promises';
import { strFromU8,unzipSync } from 'fflate';
import ffmpeg from 'ffmpeg-static';
import { deskCardSchema } from '@tb/schema';
import { deskProject } from '@tb/core/link';
import { DeskMedia,rawPcm } from './audio-desk-media';
import { packDesk,unpackDesk } from './audio-desk-workspace';
import { deskDocument } from './audio-desk-document';
import { needsProductLicense } from './license-access';

vi.mock('./waveform-service',()=>({decodeWaveform:()=>Promise.resolve({peaks:Array.from({length:240},()=>0.2)})}));

it('独立播放只有停止、暂停、录音收尾和退出无需重新激活',()=>{
  for(const op of ['stop','stopAll','pause','play','resume','restart','volume']){
    expect(needsProductLicense('link:audio-desk',{kind:'control',control:{op}})).toBe(!['pause','stopAll','stop'].includes(op));
  }
  expect(needsProductLicense('link:audio-desk',{kind:'record',inputs:['loopback']})).toBe(true);
});
it('节目表格可以解压，保留中文，文字不作为公式执行',()=>{
  const p=deskProject('p','演出');
  p.shows[0]!.items.push({id:'first',owner:'甲',name:'=A1 & <开场>',duration:60,audio:false,mics:[],cards:[],note:'提示'});
  const data=deskDocument(p,'show','xlsx');
  if(typeof data==='string')throw new Error('没有生成表格');
  const sheet=strFromU8(unzipSync(data)['xl/worksheets/sheet1.xml']!);
  expect(sheet).toContain('=A1 &amp; &lt;开场&gt;');
  expect(sheet).not.toContain('<f>');
  expect(sheet).toContain('01:00');
});
it('主持稿模板和分段提示导出时替换本地变量并按时间排序',()=>{
  const p=deskProject('p','演出');
  p.scripts.push({id:'script',name:'开场',template:'开场',body:'欢迎来到{项目}，日期 {日期}',prompt:'{时间}',cards:[],segments:[
    {id:'late',name:'后段',body:'B',at:8,done:false},{id:'early',name:'前段',body:'A',at:2,done:false}
  ]});
  const document=deskDocument(p,'p','script');
  const text=typeof document==='string'?document:strFromU8(document);
  expect(text).toContain('# 开场 · 开场');
  expect(text).toContain('欢迎来到演出');
  expect(text.indexOf('[00:02] 前段')).toBeLessThan(text.indexOf('[00:08] 后段'));
});
it('迁移保留原件，重开读取新路径。副本音频校验失败不入库，导入时关闭定时和设备控制',async()=>{
  const root=await mkdtemp(join(tmpdir(),'desk-copy-'));
  const media=new DeskMedia(root,'',''),p=deskProject('local','舞台');
  const id=randomUUID(),data=Buffer.alloc(4800,1);
  const card=deskCardSchema.parse({id,file:id,group:'first',duration:0.025,name:'音乐',mtc:true,systemKey:'Ctrl+P',outputs:['A']});
  p.cards.push(card);
  p.tasks.push({id,card,at:Date.now(),repeat:'每天',done:0,limit:0,enabled:true,skip:false,force:true});
  const original=media.path(id);
  await writeFile(original,data);
  media.files.push({id,name:'音乐',size:data.length,bpm:100,missing:false,wave:[]});
  await media.index();
  const progress=(msg:string)=>expect(msg.length).toBeGreaterThan(0);
  await media.migrate(root,progress);
  const reopened=new DeskMedia(root,'','');
  await reopened.init();
  expect(reopened.root).toBe(media.root);
  expect(reopened.path(id)).not.toBe(original);
  expect(await readFile(original)).toEqual(data);
  const copy=await packDesk(reopened,p,root,progress);
  const result=await unpackDesk(reopened,copy,progress);
  expect(result.id).not.toBe(p.id);
  expect(result.cards[0]).toMatchObject({mtc:false,systemKey:'',outputs:[]});
  expect(result.tasks[0]?.enabled).toBe(false);
  expect(result.cards[0]?.file).toBe(result.tasks[0]?.card.file);
  expect(result.cards[0]?.file).not.toBe(id);
  expect(card.mtc).toBe(true);
  expect(await readFile(reopened.path(result.cards[0]!.file!))).toEqual(data);
  await writeFile(join(copy,id+'.pcm'),Buffer.alloc(data.length));
  await expect(unpackDesk(reopened,copy,progress)).rejects.toThrow('音频与备份时不同');
  expect(reopened.files).toHaveLength(2);
});

it('用两段合成的浮点录音校验混音增益、时长和峰值，静音的一路不参与输出',async()=>{
  if(!ffmpeg)throw new Error('未安装 FFmpeg');
  const root=await mkdtemp(join(tmpdir(),'desk-mix-')),media=new DeskMedia(root,ffmpeg,'');
  const left=join(root,'甲.raw'),right=join(root,'乙.raw');
  const raw=['-f','f32le','-ar','48000','-ac','2'];
  await media.convert(['-f','lavfi','-i','sine=f=440:d=1',...raw,left]);
  await media.convert(['-f','lavfi','-i','sine=f=550:d=2',...raw,right]);
  const mix=await media.mixRecording([{path:left,gain:0.6},{path:right,gain:0}]);
  const out=join(root,'mix.raw');
  await media.convert(['-i',mix,...raw,out]);
  const bytes=await readFile(out);
  expect(bytes.length).toBe(2*48000*8);
  const samples=new Float32Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/4);
  const peak=samples.reduce((high,v)=>Math.max(high,Math.abs(v)),0);
  expect(peak).toBeGreaterThan(0.9);
  expect(peak).toBeLessThan(1);
  expect(samples.slice(48000*2).every(n=>n===0)).toBe(true);
},15000);

it('真实 FFmpeg 渲染多段、变速、延迟、节拍器，并导出四种格式',async()=>{
  if(!ffmpeg)throw new Error('请安装 FFmpeg');
  const root=await mkdtemp(join(tmpdir(),'desk-'));
  const media=new DeskMedia(root,ffmpeg,'');
  const file=randomUUID(),path=media.path(file);
  await media.convert(['-f','lavfi','-i','sine=f=400:d=3',...rawPcm,path]);
  const c=deskCardSchema.parse({id:file,file,name:'测试',group:'first',duration:3,channel:'left',speed:2,
    parts:[{start:0,end:1,keep:true},{start:2,end:3,keep:true}],reverse:true,fadeIn:0.1,fadeOut:0.2});
  const pcm=await readFile(await media.render(c,100));
  expect(pcm.length).toBe(211200);
  expect(pcm.subarray(0,19200).every(v=>v===0)).toBe(true);
  expect(pcm.readInt16LE(99998)).toBe(0);
  const beat=await media.render(c,0,true);
  expect((await stat(beat)).size).toBe(192000);
  for(const format of ['wav','mp3','ogg','flac']){
    const dest=join(root,'音频.'+format);
    await media.output(c,dest,true,true);
    expect((await stat(dest)).size).toBeGreaterThan(500);
  }
  expect((await stat(path)).size).toBe(576000);
},15000);

it('分析首尾静音和响度，结果可复用于自动平衡',async()=>{
  const root=await mkdtemp(join(tmpdir(),'desk-analysis-')),media=new DeskMedia(root,'','');
  const id=randomUUID(),bytes=Buffer.alloc(2*192000);
  for(let frame=24000;frame<72000;frame++){
    const sample=Math.round(Math.sin(frame/12)*12000),offset=frame*4;
    bytes.writeInt16LE(sample,offset);bytes.writeInt16LE(sample,offset+2);
  }
  await writeFile(media.path(id),bytes);
  media.files.push({id,name:'分析',size:bytes.length,wave:[],bpm:0,missing:false});
  const bounds=await media.silenceBounds(id);
  expect(bounds.start).toBeCloseTo(0.5,1);
  expect(bounds.end).toBeCloseTo(1.5,1);
  expect(await media.loudnessDb(id)).toBeGreaterThan(-20);
  const card=deskCardSchema.parse({id:'card',file:id,group:'first',name:'分析',duration:2});
  expect(await media.trimSilence(card)).toMatchObject({parts:[{start:0.5,end:1.5,keep:true}]});
});

it('导入视频时保留可同步的低分辨率预览',async()=>{
  if(!ffmpeg)throw new Error('请安装 FFmpeg');
  const root=await mkdtemp(join(tmpdir(),'desk-video-')),media=new DeskMedia(root,ffmpeg,'');
  const source=join(root,'演示.mp4');
  await media.convert(['-f','lavfi','-i','color=c=blue:s=160x120:d=1','-f','lavfi','-i','sine=f=440:d=1','-shortest','-c:v','libx264','-c:a','aac',source]);
  await media.add(source,'first');
  const file=media.files[0]!;
  expect(file.preview).toContain('.preview.mp4');
  expect((await stat(join(root,file.preview!))).size).toBeGreaterThan(0);
  expect(media.resultFiles()[0]?.preview).toMatch(/^file:/);
},15000);
