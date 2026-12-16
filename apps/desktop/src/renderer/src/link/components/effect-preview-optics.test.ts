import { expect, it } from 'vitest';
import { effectLineSchema } from '@tb/schema';
import { lightColor, previewLevel } from './effect-preview-optics';
import { selectedEffectCatalog, selectedLightEffects, phraseOptions } from '@tb/core/link';

it.each([4,6,8,10,12,16])('%i 束的八拍线条在重拍镜像开合，斜排平行换边，收尾平滑回到第一拍',count=>{
  const patterns=selectedEffectCatalog['TP 轴']!.八拍线条!;
  for(const recipe of patterns){
    const [pan,dim]=recipe.lines;
    const value=(index:number,beat:number)=>previewLevel(pan!,index,beat/8,count);
    for(let i=0;i<count;i++){
      expect(value(i,8)).toBeCloseTo(value(i,0));
      expect(value(i,7.99999)).toBeCloseTo(value(i,0));
      for(const b of [0,1,2,3,4,5,6,7]){
        if(recipe.name==='斜排对答')expect(value(i,b)).toBeCloseTo(value(0,b));
        else expect(value(i,b)).toBeCloseTo(-value(count-1-i,b));
      }
    }
    if(recipe.name==='交叉开扇'){
      expect(value(0,0)).toBeGreaterThan(0);
      expect(value(0,4)).toBeLessThan(value(count/2-1,4));
      expect(value(count/2-1,4)).toBeLessThan(0);
    }else if(recipe.name==='双扇合拢'){
      expect(value(0,0)).toBeLessThan(0);
      expect(value(0,4)).toBeGreaterThan(0);
    }else{
      for(const b of [0,2,4,6])expect(value(0,b)).toBeCloseTo(b%4?8:-8,10);
      expect([0,2,4,6].map(b=>previewLevel(dim!,0,b/8,count))).toEqual([100,24,100,24]);
    }
    const flash=phraseOptions(recipe.key)!.flash;
    expect([3,3.5,7,7.5].map(b=>previewLevel(flash,0,b/8,count))).toEqual([36,100,36,100]);
  }
});

it('红蓝穿场从两端出发，第三拍在中间叠紫，第五拍各到对侧',()=>{
  const recipe=selectedLightEffects.find(r=>r.key==='Col_Crossing')!;
  const rgb=(index:number,beat:number)=>recipe.lines.map(l=>previewLevel(l,index,(beat+0.1)/5,5));
  expect([rgb(0,0),rgb(4,0),rgb(2,2),rgb(0,4),rgb(4,4)])
    .toEqual([[100,0,0],[0,0,100],[100,0,100],[0,0,100],[100,0,0]]);
});

it('交叉散开的两翼先对摆至交叉位置，再分别退开，交叉定格则会停住',()=>{
  const crossings=['Pos_CrossRelease','Pos_LatchCross'].map(key=>selectedLightEffects.find(r=>r.key===key)!);
  const pair=(recipe:typeof crossings[number],t:number)=>[0,7].map(i=>previewLevel(recipe.lines[0]!,i,t,8));
  expect([0,0.5,1].map(t=>pair(crossings[0]!,t))).toEqual([[-26,26],[26,-26],[-26,26]]);
  expect(pair(crossings[1]!,0.22)).toEqual(pair(crossings[1]!,0.48));
  expect(pair(crossings[0]!,0.22)).not.toEqual(pair(crossings[0]!,0.48));
});

function litZones(key:string,count:number,beats:number[]) {
  const recipe=selectedLightEffects.find(item=>item.key===key)!;
  const dim=recipe.lines[0]!;
  return beats.map(beat=>Array.from({length:count},(_,i)=>i+1)
    .filter(lamp=>previewLevel(dim,lamp-1,(beat+0.01)/recipe.beats,count)>50));
}

it('穿心换边的两股分别走单号和双号，交会后继续穿到对侧',()=>{
  expect(litZones('Chorus_CrossLanes',8,[0,1,2,3])).toEqual([[1,8],[3,6],[4,5],[2,7]]);
});

it('合围长音和黑幕收口在中间收住，前者逐层点亮，后者从全亮往里熄',()=>{
  expect(litZones('Chorus_GatherHold',8,[0,0.5,1,1.5,3.25,3.75]))
    .toEqual([[1,8],[2,7],[2,3,6,7],[3,4,5,6],[4,5],[]]);
  expect(litZones('Hit_ShutterCollapse',8,[0,0.5,1.5,2.5,3.5]))
    .toEqual([[1,2,3,4,5,6,7,8],[2,3,4,5,6,7],[3,4,5,6],[4,5],[]]);
});

it('错拍过线左右交替穿过，最后一拍整排留黑',()=>{
  expect(litZones('Hit_BrokenCross',6,[0,0.5,1,1.5,2,2.5,3,3.75]))
    .toEqual([[1],[6],[3],[4],[5],[2],[],[]]);
});

it('逐层齐收逐拍叠亮，第四拍后半拍同时熄灭；一击两尾同时亮、分开收',()=>{
  expect(litZones('Chase_StackCut',4,[0,1,2,3,3.5])).toEqual([[1],[1,2],[1,2,3],[1,2,3,4],[]]);
  expect(litZones('Dim_PairSustain',4,[0,0.5,2.5,3])).toEqual([[1,2,3,4],[1,3],[1,3],[]]);
});

it('风箱折面的两侧和中央交换束宽，留人开幕的中心亮度和指向贯穿整圈',()=>{
  const lens=selectedLightEffects.find(r=>r.key==='Shape_EdgeBellows')!.lines[0]!;
  const stage=selectedLightEffects.find(r=>r.key==='Stage_CentreFrame')!;
  for(const t of [0,0.25,0.5,0.75]){
    const centre=previewLevel(lens,3,t,8),edge=previewLevel(lens,0,t,8);
    expect(centre+edge).toBeCloseTo(88);
    expect(stage.lines.map(l=>previewLevel(l,3,t,8))).toEqual([0,76]);
  }
  expect([0,0.5].map(t=>previewLevel(lens,0,t,8))).toEqual([10,78]);
});

it('三岸切分的卡片在第一、第四、第七个八分音符依次点亮左、右、中',()=>{
  const dim=selectedLightEffects.find(recipe=>recipe.key==='Chorus_ClaveBanks')!.lines[0]!;
  const lit=(eighth:number)=>[0,4,8].map(index=>previewLevel(dim,index,(eighth+0.05)/8,12)>50);
  expect(lit(0)).toEqual([true,false,false]);
  expect(lit(3)).toEqual([false,false,true]);
  expect(lit(6)).toEqual([false,true,false]);
});

it('同步彩虹的三路相位轮换，主色可见',()=>{
  const lines=[1,2,3].map(n=>effectLineSchema.parse({attribute:'COLORRGB'+n,form:'Phase '+n,low:100,high:0,span:0}));
  const frames=[0,1/3,2/3].map(time=>lines.map(line=>Math.round(previewLevel(line,0,time,12))));
  expect(new Set(frames.map(rgb=>rgb.join(','))).size).toBe(3);
  for(const rgb of frames){expect(Math.max(...rgb)).toBe(100);expect(Math.min(...rgb)).toBe(0);}
});

it.each(['COLOR1','COLOR2','COLOR3','CTO','COLORHSB1','COLORRGB5'])('%s 单独变化时，灯束颜色跟着变化',attribute=>{
  const color=(value:number)=>lightColor(new Map([[attribute,value]]))(1);
  expect(color(0)).not.toBe(color(40));
});
