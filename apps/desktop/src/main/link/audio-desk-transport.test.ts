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
vi.mock('./native-playback-client',()=>({
  NativePlaybackClient:class {
    start(){return Promise.resolve();}
    command(){return Promise.resolve();}
    readClock(){return Promise.resolve({state:'playing'});}
    close(){closed();return Promise.resolve();}
  }
}));

it.each(['pause','stop','mute','duck','stopAll'] as const)('切歌后 %s 同时打断旧歌淡出，不重复关闭引擎',async op=>{
  closed.mockClear();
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
