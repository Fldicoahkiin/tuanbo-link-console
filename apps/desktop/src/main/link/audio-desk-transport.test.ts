import { expect,it,vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mkdtemp,writeFile } from 'node:fs/promises';
import { deskCardSchema } from '@tb/schema';
import { newDeskBook } from '@tb/core/link';
import { DeskMedia } from './audio-desk-media';
import { DeskTransport } from './audio-desk-transport';
import { MidiPortBroker } from './midi-port-broker';

const closed=vi.hoisted(()=>vi.fn());
const commands=vi.hoisted(()=>[] as Array<{kind:string}>);
vi.mock('./native-playback-client',()=>({
  NativePlaybackClient:class {
    start(){return Promise.resolve();}
    command(command:{kind:string}){commands.push(command);return Promise.resolve();}
    readClock(){return Promise.resolve({state:'playing'});}
    close(){closed();return Promise.resolve();}
  }
}));

it.each(['pause','stop','mute','duck','stopAll'] as const)('切歌后 %s 同时打断旧歌淡出，不重复关闭引擎',async op=>{
  closed.mockClear();
  commands.length=0;
  const book=newDeskBook();
  book.fade=30;book.smooth=false;
  const media=new DeskMedia(await mkdtemp(join(tmpdir(),'desk-tail-')),'','');
  const file=randomUUID();
  await writeFile(media.path(file),Buffer.alloc(192));
  const card=deskCardSchema.parse({id:file,file,group:'first',duration:90,name:'过渡'});
  const error=vi.fn();
  const player=new DeskTransport({book:()=>book,media,engine:'',ports:new MidiPortBroker({
    authorize:()=>Promise.resolve(),list:()=>Promise.resolve({midiInputs:[],midiOutputs:[]}),
    createInput:()=>{throw new Error('未使用 MIDI');},createOutput:()=>{throw new Error('未使用 MIDI');},
    emit:vi.fn(),log:vi.fn()
  }),authorize:()=>Promise.resolve(),error,changed:vi.fn()});
  await player.play(card);
  await player.play({...card,id:'next'});
  expect(closed).not.toHaveBeenCalled();
  await player.control({op});
  expect(closed).toHaveBeenCalledTimes(op==='stop'||op==='stopAll'?2:1);
  await player.stop();
  expect(closed).toHaveBeenCalledTimes(2);
  expect(player.active).toBe(false);
  expect(error).not.toHaveBeenCalled();
});

it('多轨播放先并行准备，再在同一批命令中起播',async()=>{
  commands.length=0;
  const book=newDeskBook(),project=book.projects[0]!;
  const media=new DeskMedia(await mkdtemp(join(tmpdir(),'desk-many-')),'','');
  const cards=[];
  for(const name of ['甲','乙']){
    const id=randomUUID();await writeFile(media.path(id),Buffer.alloc(192));
    media.files.push({id,name,size:192,wave:[],bpm:0,missing:false});
    const card=deskCardSchema.parse({id,file:id,group:'first',duration:0.001,name});
    project.cards.push(card);cards.push(card);
    project.tracks.push({id:randomUUID(),name,bank:'mix',card:id,volume:100,mute:false,loop:false,outputs:[],hotkey:''});
  }
  const player=new DeskTransport({book:()=>book,media,engine:'',ports:new MidiPortBroker({
    authorize:()=>Promise.resolve(),list:()=>Promise.resolve({midiInputs:[],midiOutputs:[]}),
    createInput:()=>{throw new Error('未使用 MIDI');},createOutput:()=>{throw new Error('未使用 MIDI');},emit:vi.fn(),log:vi.fn()
  }),authorize:()=>Promise.resolve(),error:vi.fn(),changed:vi.fn()});
  await player.control({op:'playAll',id:'mix'});
  const firstPlay=commands.findIndex(command=>command.kind==='play');
  const lastPrepare=commands.map(command=>command.kind).lastIndexOf('prepare');
  expect(commands.filter(command=>command.kind==='play')).toHaveLength(2);
  expect(firstPlay).toBeGreaterThan(lastPrepare);
  expect(player.voices.map(voice=>voice.id).sort()).toEqual(cards.map(card=>card.id).sort());
  await player.stop();
});
