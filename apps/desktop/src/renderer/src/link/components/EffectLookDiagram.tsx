import { useEffect, useMemo, useRef } from 'react';
import type { EffectRecipe } from '@tb/schema';
import { isLinePhrase } from '@tb/core/link';
import { drawBitmap, lightColor, previewLevel, unit } from './effect-preview-optics';

/** Pick a visible moment in the actual cycle, including hits that first fire on beat four. */
function stillTime(recipe:EffectRecipe,count:number) {
  if (isLinePhrase(recipe)) return 0;
  const dim=recipe.lines.find(line=>line.attribute==='DIM');
  if(!dim)return 0.32/(recipe.lines[0]?.rate??1);
  let best=-1,phase=0;
  for(let frame=0;frame<48;frame++){
    const time=(frame+0.5)/(48*dim.rate);
    const values=Array.from({length:count},(_,index)=>previewLevel(dim,index,time,count)/100);
    const contrast=Math.max(...values)-Math.min(...values);
    const score=contrast+Math.max(...values)*0.6+values.reduce((sum,v)=>sum+v,0)/count*0.15;
    if(score>best){best=score;phase=time;}
  }
  return phase;
}
/** Peak and average light across the row show where the hits and rests fall in one cycle. */
function performanceStrip(recipe:EffectRecipe,count:number) {
  const dim=recipe.lines.find(line=>line.attribute==='DIM');
  if(!recipe.performance)return null;
  const frames=Array.from({length:96},(_,frame)=>{
    const time=(frame+0.5)/96;
    const levels=Array.from({length:count},(_,lamp)=>dim?unit(previewLevel(dim,lamp,time,count)/100):1);
    const peak=Math.max(...levels), mean=levels.reduce((sum,v)=>sum+v,0)/count;
    return {time,levels,contrast:peak-Math.min(...levels)+0.3*mean,energy:0.6*peak+0.4*mean};
  });
  const quarters=Array.from({length:4},(_,quarter)=>{
    const group=frames.slice(quarter*24,(quarter+1)*24);
    const frame=dim?group.reduce((best,next)=>next.contrast>best.contrast?next:best):group[12]!;
    return frame.levels.map((brightness,lamp)=>{
      const values=new Map(recipe.lines.map(line=>[line.attribute,previewLevel(line,lamp,frame.time,count)]));
      return lightColor(values)(0.1+0.9*brightness);
    });
  });
  return {quarters,energy:frames.map(frame=>frame.energy)};
}

export function EffectLookDiagram({recipe,count,freeze,animate=false,hover=false,bpm=120,single=false,trigger,ended=false}:{
  recipe:EffectRecipe;count:number;freeze?:number | undefined;animate?:boolean;hover?:boolean;bpm?:number;
  single?:boolean;trigger?:string|undefined;ended?:boolean
}) {
  const canvas=useRef<HTMLCanvasElement>(null);
  const still=useMemo(()=>stillTime(recipe,count),[recipe,count]);
  const strip=useMemo(()=>performanceStrip(recipe,count),[recipe,count]);
  useEffect(()=>{
    const el=canvas.current;
    const ctx=el?.getContext('2d');
    if(!el || !ctx) return;
    const motion=window.matchMedia('(prefers-reduced-motion: reduce)');
    const card=hover?el.closest('button'):null;
    let timer:number|undefined, started=performance.now(), complete=single && ended;
    const bitmap=recipe.lines.some(line=>line.attribute.startsWith('V_') || line.attribute==='COLORHSB1');
    const cycleBeats=recipe.beats*(recipe.lines.some(line=>line.autoWidth)?count/2:1);
    const phrase=isLinePhrase(recipe);
    function draw() {
      if(!ctx || !el) return;
      const box=el.getBoundingClientRect(), w=Math.max(1,box.width), height=Math.max(1,box.height), h=Math.max(1,height-(strip?14:0));
      const density=Math.min(2,window.devicePixelRatio);
      if(el.width!==Math.round(w*density) || el.height!==Math.round(height*density)){el.width=Math.round(w*density);el.height=Math.round(height*density);}
      ctx.setTransform(density,0,0,density,0,0);ctx.clearRect(0,0,w,height);
      const elapsed=(performance.now()-started)/60000*bpm/cycleBeats;
      if(single && trigger && elapsed>=1){complete=true;window.clearInterval(timer);timer=undefined;}
      const time=freeze??(timer===undefined?still:elapsed);
      const pitch=w/(count+3);
      for(let i=0;i<(bitmap?1:count);i++) {
        const values=new Map(recipe.lines.map(l=>[l.attribute,previewLevel(l,i,time,count)]));
        if(bitmap){if(!complete)drawBitmap(ctx,values,w,h);continue;}
        const shutter=values.get('SHUTTER');
        const d=unit((values.get('DIM')??100)/100)*(shutter===undefined?1:unit(shutter/42));
        const color=lightColor(values);
        const x=phrase ? w*(0.5+0.4*((i+0.5-count/2)/Math.max(count-1,1))) : (i+2)*pitch, y=h*0.12;
        const frost=unit((values.get('FROST')??0)/100);
        const radius=Math.max(0.5,Math.min(2*pitch,pitch*(0.24+unit((values.get('ZOOM')??24)/100)+0.65*frost)*(1-unit((values.get('IRIS')??0)/100)*0.65)));
        const pan=(values.get('PAN')??0)/100;
        // Equal pan offsets must keep the whole row parallel in the front view.
        const end=phrase ? x+2*w*pan : pan>=0 ? x+Math.tanh(pan*2)*(w-radius-x) : x+Math.tanh(pan*2)*(x-radius);
        const bottom=h*((phrase?0.88:0.65)+0.23*Math.tanh((values.get('TILT')??0)/32));
        ctx.fillStyle=color(0.30);ctx.fillRect(x-1.5,y-2,3,2);
        if(d<=0 || complete)continue;
        const light=ctx.createLinearGradient(x,y,end,bottom);
        light.addColorStop(0,color(d*(0.9-0.22*frost)));
        light.addColorStop(1,color(d*0.32));
        ctx.fillStyle=light;
        ctx.beginPath();ctx.moveTo(x-0.7,y);ctx.lineTo(x+0.7,y);ctx.lineTo(end+radius,bottom);ctx.lineTo(end-radius,bottom);ctx.fill();
        ctx.fillStyle=color(d*(0.95-0.25*frost));
        ctx.beginPath();ctx.ellipse(end,bottom,radius,Math.max(0.8,radius*0.28),0,0,Math.PI*2);ctx.fill();
      }
      if(strip){
        const left=pitch, length=w-2*left, slice=length/strip.energy.length;
        const quarterWidth=length/4, lampWidth=(quarterWidth-4)/count;
        for(const [quarter,colors] of strip.quarters.entries()){
          for(const [i,color] of colors.entries()){
            ctx.fillStyle=color;
            ctx.fillRect(left+quarter*quarterWidth+i*lampWidth,height-12,Math.max(0.5,lampWidth-0.3),4);
          }
        }
        for(const [index,brightness] of strip.energy.entries()){
          ctx.fillStyle='rgba(146,197,245,'+(0.1+0.85*brightness)+')';
          ctx.fillRect(left+index*slice,height-4,slice+0.25,2);
        }
        ctx.fillStyle='rgba(146,197,245,0.55)';
        const beatStep=Math.max(1,Math.ceil(recipe.beats/16));
        for(let beat=0;beat<recipe.beats;beat+=beatStep)ctx.fillRect(left+beat*length/recipe.beats,height-2,1,2);
        if(timer!==undefined){
          ctx.fillStyle='rgba(220,235,250,0.9)';
          ctx.fillRect(left+(time%1)*length,height-5,1,4);
        }
      }
    }
    const resize=new ResizeObserver(draw);resize.observe(el);draw();
    function updateMotion() {
      const running=freeze===undefined && (!single || (trigger && !complete)) && !motion.matches && !document.hidden && (animate || card?.matches(':hover, :focus-visible'));
      if(running && timer===undefined){if(!single)started=performance.now();timer=window.setInterval(draw,50);}
      if(!running && timer!==undefined){window.clearInterval(timer);timer=undefined;draw();}
    }
    const triggers=['pointerenter','pointerleave','focus','blur'];
    for(const event of triggers)card?.addEventListener(event,updateMotion);
    document.addEventListener('visibilitychange',updateMotion);
    motion.addEventListener('change',updateMotion);
    updateMotion();
    return ()=>{
      resize.disconnect();window.clearInterval(timer);
      for(const event of triggers)card?.removeEventListener(event,updateMotion);
      document.removeEventListener('visibilitychange',updateMotion);
      motion.removeEventListener('change',updateMotion);
    };
  },[recipe,count,freeze,still,strip,animate,hover,bpm,single,trigger,ended]);
  return <canvas ref={canvas} className="fx-diagram" aria-hidden="true"/>;
}
