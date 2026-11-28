import { expect, it } from 'vitest';
import type { StageFixture, StageInventory } from '@tb/schema';
import { stageCueBanks, stageCueLibrary } from './stage-cue-library';
import { compileStageCue } from './stage-cue-score';
import { fixturePath } from './music-stage-shapes';

function row(first:number, count:number, type:string, low:boolean): StageFixture[] {
  return Array.from({length:count},(_,i)=>{
    const snake = type==='Rattlesnake', tornado = type==='TB5';
    const heads = tornado ? [1,3,5,7,9] : [1];
    const axes = heads.flatMap(instance=>[
      ...(!snake ? [{attribute:'PAN' as const,low:tornado?-32.5:-270,high:tornado?32.5:270,unitsPerDegree:1,instance}] : []),
      {attribute:'TILT' as const,low:-115,high:115,unitsPerDegree:1,instance},
    ]);
    return {id:first+i,type,name:type,instances:tornado?11:1,patches:['1'],motionAxes:axes,
      dimmerInstances:tornado?Array.from({length:11},(_,k)=>k+1):[1],
      rgbInstances:type==='BL_Spot295'?[]:heads.map(instance=>({instance,white:false})),
      position:{x:(i-(count-1)/2)*0.35,y:low?2.7:2.4,z:low?0.3:4.4},
      rotation:tornado?{x:0,y:180,z:0}:snake?{x:low?-110:-65,y:0,z:0}:{x:low?180:0,y:0,z:-90},
    };
  });
}
const venue:StageInventory = {presets:[],warnings:[],candidates:[],frontCamera:{x:0,y:-8,z:1.9},
  fixtures:[...row(300,17,'BL_Spot295',false),...row(400,12,'BL_Spot295',true),
    ...row(25,9,'Rattlesnake',false),...row(207,12,'Rattlesnake',true),
    ...row(228,5,'TB5',true),...row(98,4,'BL_Spot295',false)]};
it('21 个新 Cue，每个采样相位光束、响尾蛇、龙卷风都参与，四台切割不写通道',()=>{
  expect(stageCueBanks.map(b=>[b.name,b.cues.length])).toEqual([['位置 Position',7],['调光 Dimmer',7],['颜色 Color',7]]);
  expect(stageCueLibrary.map(c=>c.number)).toEqual(Array.from({length:21},(_,i)=>i+1));
  const signatures = new Set<string>();
  const types = new Map(venue.fixtures.map(f=>[f.id,f.type]));
  for(const cue of stageCueLibrary) {
    const score=compileStageCue(venue,cue.number,128);
    for(const frame of score.frames) {
      const lit = score.ids.filter((_,i)=>frame[i]!>0);
      expect(new Set(lit.map(id=>types.get(id)))).toEqual(new Set(['BL_Spot295','Rattlesnake','TB5']));
    }
    expect(score.ids.some(id=>id>=98&&id<=101)).toBe(false);
    const leader = {光束:'BL_Spot295',响尾蛇:'Rattlesnake',龙卷风:'TB5'}[cue.lead];
    for (const type of ['BL_Spot295','Rattlesnake','TB5']) {
      const poses = score.motion.map(frame=>JSON.stringify(frame.filter(ch=>types.get(ch.id)===type)));
      if (type===leader) expect(new Set(poses).size,cue.name).toBeGreaterThan(4);
      else expect(new Set(poses).size,cue.name).toBe(1);
    }
    const rates = Object.values(score.dimmerBeats!);
    expect(Math.min(...rates)).toBeGreaterThanOrEqual(0.5);
    if(cue.name==='Dim Strobe') expect(rates).toContain(0.5);
    expect(score.form!.graphs).toHaveLength(4);
    for(const graph of score.form!.graphs){
      expect(graph[0]![1]).toBe(graph.at(-1)![1]);
      expect(graph.some(([x,y],i)=>i>0 && x>graph[i-1]![0] && y===graph[i-1]![1])).toBe(true);
    }
    expect(score.colors.some((frame)=>JSON.stringify(frame)!==JSON.stringify(score.colors[0]))).toBe(true);
    const slow=compileStageCue(venue,cue.number,64);
    expect(slow.frames).toEqual(score.frames);
    expect(slow.motion).toEqual(score.motion);
    expect(slow.intervalMs).toBe(Math.round(60000/64));
    signatures.add(JSON.stringify([score.frames,score.motion,score.colors]));
  }
  expect(signatures.size).toBe(21);
});

it('顶排交叉的端点在 Front 画面准确换边，镜头偏移后仍落在指定列',()=>{
  const rad=Math.PI/180;
  for(const cameraX of [-0.8,0.6]) for(const side of [-1,1]) {
    const origin={x:side*2,y:2.4,z:4.4};
    const fixture={...venue.fixtures[0]!,position:origin,rotation:{x:0,y:0,z:0}};
    const camera={x:cameraX,y:-8,z:1.5};
    const lamp={role:'beam',low:false,column:side<0?0:8,columns:9,x:side,ring:1,pair:4,partnerDelta:0};
    const path=fixturePath(fixture,lamp,'平行光幕',{group:1,form:1,accent:0,
      drawing:{mark:'叉',center:0,halfWidth:2}},24,new Map(),camera)!;
    const pan=path.find(ch=>ch.attribute==='PAN')!.values[0]!*rad;
    const tilt=path.find(ch=>ch.attribute==='TILT')!.values[0]!*rad;
    const reach=(origin.z-0.12-0.282)*Math.tan(tilt);
    const x=origin.x-Math.sin(pan)*reach, y=origin.y+Math.cos(pan)*reach;
    const projected=camera.x+(x-camera.x)*(origin.y-camera.y)/(y-camera.y);
    expect(projected).toBeCloseTo(-side*2,3);
  }
});
it('现场缺少龙卷风时明确指出缺少的灯组',()=>{
  expect(()=>compileStageCue({...venue,fixtures:venue.fixtures.filter(f=>f.type!=='TB5')},1,128)).toThrow('龙卷风');
});

it('双轴动作库覆盖七种走位。方窗使用带停留的原生曲线，八字保持 Tilt 双周期',()=>{
  expect(new Set(stageCueBanks[0]!.cues.map(c=>c.move)).size).toBe(7);
  expect(compileStageCue(venue,6,128).form!.motorHold).toBe(true);
  const score=compileStageCue(venue,4,128);
  const index=score.motion[0]!.findIndex(c=>c.attribute==='TILT' && c.id>=300 && c.id<400);
  expect(index).toBeGreaterThanOrEqual(0);
  const values=score.motion.map(frame=>frame[index]!.value);
  expect(Math.max(...values)-Math.min(...values)).toBeGreaterThan(1);
  values.forEach((v,i)=>expect(v).toBeCloseTo(values[(i+values.length/2)%values.length]!,2));
});
