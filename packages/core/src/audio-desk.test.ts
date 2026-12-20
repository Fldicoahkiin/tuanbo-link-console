import { describe,expect,it } from 'vitest';
import { deskCardSchema,deskRequestSchema,type DeskTask } from '@tb/schema';
import { deskDue,deskDuration,deskNext,deskOverlap,deskSearch,deskTempo,deskTrimSilence,deskWave,newDeskBook } from './audio-desk';

const song=deskCardSchema.parse({id:'a',name:'开场舞曲',group:'g',duration:10,file:null});
describe('独立播放',()=>{
  it('界面和手机都不能把路径、超额音量或任意命令写进卡片',()=>{
    for(const patch of [{file:'C:/audio.wav'},{volume:301},{speed:0},{port:'loopMIDI'}]){
      expect(deskCardSchema.safeParse({...song,...patch}).success).toBe(false);
    }
    expect(deskRequestSchema.safeParse({kind:'control',control:{op:'load',path:'file'}}).success).toBe(false);
  });
  it('按名称、拼音、首字母和备注查找',()=>{
    for(const query of ['开场','kaichang','kcwq','备用'])expect(deskSearch({...song,note:'备用'},query)).toBe(true);
  });
  it('接播跳过禁用卡片，指定素材可以跨组，停播不会误接',()=>{
    const b={...song,id:'b',disabled:true},c={...song,id:'c',group:'encore'},d={...song,id:'d'};
    const list=[song,b,c,d];
    expect(deskNext(list,song)).toBeUndefined();
    expect(deskNext(list,{...song,after:'next'})).toBe(d);
    expect(deskNext(list,{...song,after:'target',target:'c'})).toBe(c);
    expect(deskNext(list,{...song,after:'target',target:'b'})).toBeUndefined();
    expect(deskNext(list,d,-1)).toBe(song);
    expect(deskNext(list,{...song,after:'loop'})?.id).toBe('a');
  });
  it('保留片段拼接、倒放和变速共用同一时长',()=>{
    const c={...song,reverse:true,speed:2,parts:[{start:0,end:2,keep:true},{start:2,end:8,keep:false},{start:8,end:10,keep:true}]};
    expect(deskDuration(c)).toBe(2);
    expect(deskWave(c,[0,1,2,3,4,5,6,7,8,9])).toEqual([9,8,1,0]);
    expect(()=>deskDuration({...c,parts:[...c.parts,{start:9,end:10,keep:true}]})).toThrow('重叠');
  });
  it('首尾静音裁切只改变播放片段，不改素材原始时长',()=>{
    const trimmed=deskTrimSilence({...song,file:'file'},1.25,8.5);
    expect(trimmed.duration).toBe(10);
    expect(trimmed.parts).toEqual([{start:1.25,end:8.5,keep:true}]);
    expect(deskDuration(trimmed)).toBe(7.25);
  });
  it('短音频过渡有上限，智能过渡选择尾部能量低谷',()=>{
    const b=newDeskBook();
    expect(deskOverlap(b,1,[])).toBe(0.5);
    expect(deskOverlap({...b,transition:'智能过渡'},10,[1,1,1,1,1,1,0,1,1,1])).toBe(4);
  });
  it('每月 31 日跳过小月，每年 2 月 29 日跳过平年，次数和禁用生效',()=>{
    const t:DeskTask={id:'t',card:song,at:new Date(2028,0,31,17).getTime(),repeat:'每月',limit:2,done:0,force:false,skip:false,enabled:true};
    expect(deskDue(t,t.at+1)).toBe(new Date(2028,2,31,17).getTime());
    const leap={...t,at:new Date(2028,1,29,17).getTime(),repeat:'每年' as const};
    expect(deskDue(leap,leap.at+1)).toBe(new Date(2032,1,29,17).getTime());
    expect(deskDue({...t,enabled:false},0)).toBeNull();
    expect(deskDue({...t,done:2},0)).toBeNull();
    expect(deskDue({...t,repeat:'每分钟'},t.at+1)).toBe(t.at+60000);
  });
  it('检测等间隔的 120 BPM 节拍',()=>{
    expect(deskTempo(Array.from({length:3000},(_,i)=>i%50===0?1:0),30)).toBeCloseTo(120,0);
  });
});
