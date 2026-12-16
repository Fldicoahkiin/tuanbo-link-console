import { mkdtemp,readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect,it,vi } from 'vitest';
import { newDeskBook } from '@tb/core/link';
import { DeskNetwork } from './audio-desk-network';
import { DeskMedia } from './audio-desk-media';
import { DeskTransport } from './audio-desk-transport';
import { MidiPortBroker } from './midi-port-broker';
import { deskCardSchema } from '@tb/schema';

it('手机端仅接受扫码口令和密码，不开放系统操作或主机路径，关闭后二维码失效',async()=>{
  const media=new DeskMedia(await mkdtemp(join(tmpdir(),'phone-')),'','');
  const book=newDeskBook(),control=vi.fn(()=>Promise.resolve()),error=vi.fn();
  const player={voices:[],muted:false,ducking:false,locked:false,standby:false,levels:control,play:control,control,stop:control};
  const net=new DeskNetwork({book:()=>book,address:'127.0.0.1',player,control,error,media});
  try{
    await net.mobile(true,'舞台');
    const url=new URL(net.link);
    const headers={authorization:'Bearer '+url.hash.slice(1),'x-desk-pin':encodeURIComponent('舞台')};
    expect((await fetch(url.origin+'/state')).status).toBe(401);
    expect((await fetch(url.origin+'/state',{headers:{...headers,'x-desk-pin':'wrong'}})).status).toBe(401);
    const state=await fetch(url.origin+'/state',{headers});
    expect(state.ok).toBe(true);
    expect(await state.text()).not.toContain(media.root);
    const send=(op:string)=>fetch(url.origin+'/control',{method:'POST',headers,body:JSON.stringify({op})});
    expect((await send('stop')).ok).toBe(true);
    expect((await send('lock')).status).toBe(400);
    expect(control).toHaveBeenCalledTimes(1);
    const response=await fetch(url.origin+'/upload',{method:'POST',headers:{...headers,'x-desk-name':'test.wav'},body:'data'});
    expect(response.ok).toBe(true);
    expect(await readFile(net.uploads[0]!.path,'utf8')).toBe('data');
    await net.mobile(true,'');
    expect((await fetch(url.origin+'/state',{headers})).status).toBe(401);
  }finally{await net.mobile(false,'');}
});

it('准备中停止后即使授权完成也不会重新起播，锁定时仍可全部停止',async()=>{
  const book=newDeskBook();
  const c=deskCardSchema.parse({id:'text',group:'first',file:null,duration:1,name:'提示'});
  book.projects[0]!.cards.push(c);
  let release:()=>void=()=>{throw new Error('没有请求授权');};
  const ready=new Promise<void>(resolve=>{release=()=>{resolve();};});
  const player=new DeskTransport({book:()=>book,media:new DeskMedia('','',''),engine:'',ports:new MidiPortBroker({
    authorize:()=>Promise.resolve(),list:()=>Promise.resolve({midiInputs:[],midiOutputs:[]}),
    createInput:()=>{throw new Error('文字提示不应打开端口');},createOutput:()=>{throw new Error('文字提示不应输出时间码');},
    emit:vi.fn(),log:vi.fn()
  }),authorize:()=>ready,error:vi.fn(),changed:vi.fn()});
  const playing=player.play(c);
  await player.control({op:'stopAll'});
  release();await playing;
  expect(player.voices).toEqual([]);
  await player.play(c);
  expect(player.voices[0]?.state).toBe('播放中');
  await player.control({op:'lock'});
  await player.control({op:'stopAll'});
  expect(player.active).toBe(false);
});
