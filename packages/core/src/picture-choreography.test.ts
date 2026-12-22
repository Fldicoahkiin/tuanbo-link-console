import { expect,it } from 'vitest';
import { pictureTuningSchema } from '@tb/schema';
import { danceLayer, danceLayers, dancePoint, danceSpan, danceFrames, rhythmProgress, recommendedBeats, peakFraction } from './picture-choreography';

it('卡片模式与 OBS 对应，主画面推近和卡片强度分别记录', () => {
  const layers = (['floatingCards','flipCards','beatCards','risingCards'] as const).map(kind => danceLayer(kind));
  const frames = danceFrames('cards',layers,.25,4000,.8);
  expect(frames.map(f => f.mode)).toEqual([34,35,36,37]);
  expect(frames[0]).toMatchObject({protect:65, x:50, y:32, power:80, phase:2500, elapsed:1000});
  expect(frames.slice(1).map(f => f.protect)).toEqual([30,30,30]);
  expect(layers.map(l => recommendedBeats(l.kind))).toEqual([8,8,4,8]);
  expect(peakFraction('beatCards')).toBe(.25);
});

it('节拍映射保留变速和半拍，爆发可以落在播放头处', () => {
  const marks=[0,400,900,1500,2000].map(atMs=>({atMs}));
  expect(danceSpan([],0,4)).toBeUndefined();
  expect(danceSpan(marks,402,0.5)).toMatchObject({start:400,duration:250});
  const span=danceSpan(marks,405,4,.25)!;
  expect(span.rhythm.map(b=>b.at)).toEqual([0,.2,.45,.75,1]);
  const flash=danceSpan(marks,900,1,.28)!;
  expect(rhythmProgress((900-flash.start)/flash.duration,flash.rhythm)).toBeCloseTo(.28);
  expect(flash.start+rhythmProgress(.28,flash.rhythm,true)*flash.duration).toBeCloseTo(900);
  expect(rhythmProgress(.2,span.rhythm)).toBe(.25);
  expect(rhythmProgress(.6,span.rhythm)).toBe(.625);
  expect(danceSpan(marks,0,2,.25)?.start).toBe(-200);
});

it('关键帧只作用于所属效果层，移动或拆分后仍按局部进度插值', () => {
  const layers=danceLayers('drumDrop');
  const burst=layers[1]!;
  burst.keys=[{...dancePoint(burst,0),at:50,x:100,power:18}];
  const tuning=pictureTuningSchema.parse({layers});
  expect(danceFrames('a',tuning.layers!,0,2000,1)).toHaveLength(1);
  const part=danceFrames('a',tuning.layers!,.4375,2000,.5);
  expect(part[1]).toMatchObject({mode:24,x:75,phase:2500,power:25,elapsed:375});
  expect(dancePoint(burst,100).x).toBe(100);
  expect(pictureTuningSchema.safeParse({layers:[{...burst,keys:[...burst.keys,...burst.keys]}]}).success).toBe(false);
  expect(pictureTuningSchema.safeParse({layers:[danceLayer('laserFan',80,10)]}).success).toBe(false);
  expect(pictureTuningSchema.safeParse({rhythm:[0,.5,.4,1]}).success).toBe(false);
});
