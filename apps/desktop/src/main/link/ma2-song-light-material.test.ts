import { it, expect } from 'vitest';
import type { SongLightCue } from '@tb/core/link';
import { songLightSequence, verifySongLights } from './ma2-song-light-material';

it('持续运动写到同一个原生 Cue，速度、位置或快门缺失会被读回检查发现',()=>{
  const cue: SongLightCue = {atMs:2000,scene:'call',palette:'red',intensity:80,texture:60,name:'两翼推浪',bpm:120,fadeMs:120,cycleSeconds:1,
    lamps:[{id:52,white:false,dim:[10,50,90,50],tilt:[35,55,75,55],openShutters:[{attribute:'SHUTTER',value:100}]}]};
  const native=songLightSequence('AI',[cue],'3.3.4.3').replace('<Sequ ','<Info showfile="Rehearsal"/><Sequ ');
  const verify=(xml:string)=>verifySongLights(xml,'Rehearsal',1,'AI',[cue]);
  expect(native).toContain('<EffectRate>1</EffectRate>');
  expect(()=>verify(native)).not.toThrow();
  expect(()=>verify(native.replace('<EffectRate>1</EffectRate>','<EffectRate>0.5</EffectRate>'))).toThrow('速度');
  expect(()=>verify(native.replace('attribute_name="TILT"','attribute_name="PAN"'))).toThrow('灯具');
  expect(()=>verify(native.replace('attribute_name="SHUTTER"','attribute_name="DIM"'))).toThrow('灯具');
});
