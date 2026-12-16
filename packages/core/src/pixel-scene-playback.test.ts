import { describe,it,expect } from 'vitest';
import { compileDisplayMacro, pixelCueSchema, requiredSchemaVersion, createEmptyLinkProject, parseLinkProject } from '@tb/schema';
import { applyPixelScript, compilePixelScript, formatPixelScript } from './pixel-script';
import { addPixelEntryHit, editPixelCue, needsPixelEntryHit, pixelCueAt, renderPixelFrame, pixelFrameKey } from './pixel-track';

const paint = { effect:'solid' as const, color:'#ff0000',secondColor:'#000000',periodMs:1000 };
const scene = pixelCueSchema.parse({...paint, id:'clip',name:'双轨',startMs:2000,durationMs:1000,
  layers:[{...paint,color:'#0000ff',blend:'normal',opacity:1,timing:{startMs:250,durationMs:250}}]});
const track = {width:1,height:1,cues:[scene]};
function frame(time: number) {
  const out = new Uint8ClampedArray(4); renderPixelFrame(track,pixelCueAt(track,time),time,out); return [...out].slice(0,3);
}
describe('灯箱分轨随节目位置采样',()=>{
  it('倒拖、跳播和片段结束取各自时刻的颜色',()=>{
    expect([1999,2000,2249,2250,2499,2500,3000,2250].map(frame)).toEqual([
      [0,0,0],[255,0,0],[255,0,0],[0,0,255],[0,0,255],[255,0,0],[0,0,0],[0,0,255]]);
    expect(pixelFrameKey(scene,2250)).not.toBe(pixelFrameKey(scene,2249));
  });
  it('带分轨的工程重开后保存时长和落点',()=>{
    const project=parseLinkProject({...createEmptyLinkProject('灯箱'),schemaVersion:19,rundown:[{id:'s',title:'节目',pixelTrack:track}]});
    expect(requiredSchemaVersion(project)).toBe(19);
    expect(project.rundown[0]!.pixelTrack!.cues[0]).toEqual(scene);
  });
  it('遮罩读取透明度，黑色也可以遮挡；反向遮罩挖出覆盖区域',()=>{
    for(const [blend,expected] of [['mask',[0,0,128]],['negativeMask',[127,0,0]]] as const) {
      const cue=pixelCueSchema.parse({...scene,layers:[{...paint,color:'#0000ff',coverage:[0.5,0],blend,opacity:1}]});
      const out=new Uint8ClampedArray(4); renderPixelFrame(track,cue,2000,out); expect([...out]).toEqual([...expected,255]);
    }
  });
  it('文字宏只读实际输入并验证未执行的分支',()=>{
    const now=new Date(2026,11,5,9,8,7);
    const run=compileDisplayMacro('void PreRenderEffect(){time t=GetTime(); string m; if(t.min<10)m="0"+(string)t.min;else m=(string)t.min;SetText((string)t.hour+":"+m);}');
    expect(run(now,[0,0])).toBe('9:08');
    expect(compileDisplayMacro('void PreRenderEffect(){SetText(GetSoundLevel(1)*1000); }')(now,[0.9,0.25])).toBe('250');
    expect(()=>compileDisplayMacro('void PreRenderEffect(){if(0){Unrecognized();}SetText("1");}')).toThrow();
  });
});

it('方形转置从同一帧取样并保留未映射像素，长方形直接通过',()=> {
  const op = compilePixelScript('void PostRenderEffect(){LampSquareTranspose(diagonal,antiDiagonal,opposite);}');
  expect(compilePixelScript(formatPixelScript(op))).toEqual(op);
  const pixels=Uint8ClampedArray.from({length:36},(_,i)=>Math.floor(i/4));
  applyPixelScript(op,{width:3,height:3,cues:[]},0,pixels);
  expect(Array.from(pixels.filter((_,i)=>i%4===0))).toEqual([0,1,2,1,4,1,2,1,0]);
  const same=pixels.slice();
  applyPixelScript(op,{width:9,height:1,cues:[]},0,pixels);
  expect(pixels).toEqual(same);
});

it('绘图宏从局部变量计算端点并传入当前帧的声道电平',()=>{
  const source = 'void RenderEffect(){Clear();float x=GetSoundLevel(1);DrawVectorLine(RED,0,0,x,0);DrawVectorLine(BLUE,1,1,1,1);}';
  const ops=compilePixelScript(source);
  expect(compilePixelScript(formatPixelScript(ops))).toEqual(ops);
  const pixels=new Uint8ClampedArray(3*2*4);
  applyPixelScript(ops,{width:3,height:2,cues:[]},0,pixels,0,[0,0.5]);
  expect([...pixels]).toEqual([255,0,0,255,255,0,0,255,0,0,0,0,0,0,0,0,0,0,0,0,0,0,255,255]);
});

it('片段开头的一次触发跟随源时间，跳播不重发，分轨在各自起点触发且保留已录音符',()=>{
  const tri={...paint,effect:'triggerFlash' as const,periodMs:100};
  const original=pixelCueSchema.parse({...scene,...tri,sourceOffsetMs:100,sourceDurationMs:1500,layers:[
    {...tri,blend:'normal' as const,opacity:1,timing:{startMs:200,durationMs:500}},
    {...tri,blend:'normal' as const,opacity:1,triggers:{lengthMs:500,hits:[{atMs:125,pad:8}]}}]});
  const result=pixelCueSchema.parse({...original,...addPixelEntryHit(original)});
  expect(needsPixelEntryHit(result)).toBe(false);
  expect(result.entryHitMs).toBe(100);
  expect(result.layers?.[0]?.entryHitMs).toBe(0);
  expect(result.layers?.[1]?.triggers).toEqual(original.layers![1]!.triggers);
  const cue={...result,layers:[]}, canvas={...track,cues:[cue]}, frame=new Uint8ClampedArray(4);
  renderPixelFrame(canvas,cue,2000,frame); expect(frame[0]).toBe(255);
  const split=editPixelCue(canvas,cue,{kind:'split',atMs:2500,rightId:'right'});
  renderPixelFrame(split,split.cues[1]!,2500,frame); expect(frame[0]).toBe(0);
});
