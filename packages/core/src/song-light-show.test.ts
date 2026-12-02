import { expect, it } from 'vitest';
import type { LinkWaveform } from '@tb/schema';
import { createLightingDocument, rundownItemSchema, type StageInventory } from '@tb/schema';
import { placeConsoleCue } from './lighting-cue-placement';
import { acceptMusicStructure } from './music-structure';
import { songBeats } from './song-beats';
import { compileSongLights, songLightPlan } from './song-light-show';
import { replaceSongLightMaterial } from './song-light-placement';

const audio = {assetId:'audio',relativePath:'assets/reference-audio/song.wav',sha256:'a'.repeat(64),durationMs:24000};
const music = acceptMusicStructure({},audio,{sourceSha256:audio.sha256,durationMs:24000,bpm:120,items:[
  ...Array.from({length:48},(_,i)=>({id:'beat:'+i,kind:'beat' as const,name:'拍点',startMs:i*500,endMs:null})),
  ...Array.from({length:12},(_,i)=>({id:'down:'+i,kind:'downbeat' as const,name:'强拍',startMs:i*2000,endMs:null}))
]},'task');
const song = rundownItemSchema.parse({id:'a',title:'测试',referenceAudio:audio,music});
const rig: StageInventory = {candidates:[],presets:[],warnings:[],frontCamera:{x:0,y:-10,z:3},fixtures:
  [-3,-2,-1,1,2,3].map((x,i)=>({id:i+1,type:'BL_Spot295',name:'光束',instances:1,patches:[String(i+1)],
    position:{x,y:2,z:4.4},rotation:{x:0,y:0,z:-90},dimmerInstances:[1],
    motionAxes:[{attribute:'PAN',low:-270,high:270,unitsPerDegree:1},{attribute:'TILT',low:-130,high:130,unitsPerDegree:1}]}))};

function audioBars(levels: number[]) {
  const samples=Int16Array.from(levels.flatMap(v=>Array.from({length:200},(_,i)=>i%2 ? v : -v)));
  return {sampleRate:1000,sampleCount:24000,levels:[{samplesPerBucket:20,wave:samples,rhythm:null}],spectrum:null};
}
function ready() {
  const b=songBeats(song);
  if (b.state!=='ready') throw Error('测试歌曲未就绪');
  return b;
}
it('每个黄点都写 Cue，同一句沿用造型并推进灯位或亮度，停顿时收光',()=>{
  const beats=ready(), flat=audioBars(Array<number>(12).fill(12000));
  expect(songLightPlan(beats,flat).map(p=>p.atMs)).toEqual([0]);
  const changing=audioBars([12000,12000,0,0,4000,4000,26000,26000,26000,26000,0,0]);
  const plan=songLightPlan(beats,changing), cues=compileSongLights(song,rig,plan);
  expect(plan.map(c=>c.atMs)).toEqual([0,4000,8000,12000,20000]);
  expect(cues.map(c=>c.atMs)).toEqual(beats.beats.filter(b=>b.strong).map(b=>b.atMs));
  expect(cues[1]!.scene).toBe(cues[0]!.scene);
  expect(cues[1]!.lamps).not.toEqual(cues[0]!.lamps);
  expect(cues.filter(c=>c.scene==='close').every(c=>c.lamps.every(l=>l.dim.every(v=>v===0)))).toBe(true);
  expect(songLightPlan(beats,audioBars(Array<number>(12).fill(0)))).toEqual([]);
  expect(songLightPlan({...beats,beats:beats.beats.filter(b=>!b.strong)},flat)).toEqual([]);
  expect(()=>compileSongLights(song,rig,[{...plan[0]!,atMs:850}])).toThrow('强拍');
});
it('总音量一样时，按分拍的音色轮廓认出早先的乐句，回归沿用前面的画面',()=>{
  const beats=ready(), wave: LinkWaveform=audioBars(Array<number>(12).fill(12000));
  const bands=24, frames=96;
  // Each bar occupies eight frames. The middle phrase moves the attacks half a cycle.
  const data=Uint8Array.from({length:bands*frames},(_,index)=>{
    const frame=Math.floor(index/bands), band=index%bands, bar=Math.floor(frame/8);
    const accent=(frame+(bar>=4 && bar<8 ? 4 : 0))%8<4;
    return (band<10)===accent ? 210 : 40;
  });
  wave.spectrum={data,bands,frames,hopSamples:250,windowSamples:250,minHz:40,maxHz:16000,floorDb:-80,rangeDb:80};
  const segments=[0,8000,16000].map((startMs,i)=>({...beats.segments[0]!,sourceId:String(i),startMs,endMs:startMs+8000,reason:'structure' as const}));
  const distinctions=songLightPlan({...beats,segments},wave);
  expect(distinctions.map(c=>c.atMs)).toEqual([0,8000,16000]);
  expect(distinctions.at(-1)?.reason).toContain('再现');
  expect(distinctions.at(-1)?.scene).toBe(distinctions[0]?.scene);
});

it('同一句的候选改变真实灯位运动，整首保持同一色系',()=>{
  const plan=songLightPlan(ready(),audioBars(Array<number>(12).fill(12000)));
  const withRgb={...rig,fixtures:rig.fixtures.map(f=>({...f,rgbInstances:[{instance:1,white:false}]}))};
  const alternatives=([0,1,2] as const).map(option=>compileSongLights(song,withRgb,[{...plan[0]!,option}])[0]!);
  expect(new Set(alternatives.map(c=>JSON.stringify(c.lamps.map(l=>l.tilt)))) .size).toBe(3);
  expect(new Set(alternatives.map(c=>c.palette)).size).toBe(1);
});
it('重新生成保留手工 Cue，只替换上次编排；重复生成不会增加点位',()=>{
  const base=placeConsoleCue(createLightingDocument(),{sequence:222,cue:'1',executor:'',name:'现场手工'},750,24000);
  const material={show:'排练',sequence:333,lampCount:6,cues:[{atMs:2000,cue:'1',name:'两翼推浪'},{atMs:12000,cue:'2',name:'收束渐暗'}]};
  const first=replaceSongLightMaterial({...song,lighting:base},material);
  expect(replaceSongLightMaterial({...song,lighting:first},material)).toBe(first);
  const next=replaceSongLightMaterial({...song,lighting:first},{...material,sequence:334});
  const ids=next.tracks.flatMap(t=>t.clips.flatMap(c=>c.events.map(e=>e.id)));
  expect(ids).toEqual(first.tracks.flatMap(t=>t.clips.flatMap(c=>c.events.map(e=>e.id))));
  expect(ids).toHaveLength(3);
  expect(ids).toContain(base.tracks[0]!.clips[0]!.events[0]!.id);
});
