import type { EffectLine } from '@tb/schema';

type Levels = ReadonlyMap<string, number>;
export const unit = (value:number) => Math.min(1, Math.max(0, value));

/** Wheel colours are illustrative. The actual gels depend on the fixture patched in MA2. */
export function lightColor(values:Levels) {
  const white = values.get('COLORRGB5') ?? 0;
  if (['COLORRGB1','COLORRGB2','COLORRGB3','COLORRGB5'].some(key=>values.has(key))) {
    const rgb = ['COLORRGB1','COLORRGB2','COLORRGB3'].map(key=>Math.round(255*unit(((values.get(key)??0)+white)/100)));
    return (alpha:number)=>`rgba(${rgb.join(',')},${alpha})`;
  }
  const wheel = ['COLOR1','COLOR2','COLOR3'].find(key=>values.has(key));
  if (wheel || values.has('COLORHSB1')) {
    const slot = wheel ? Math.floor(unit(values.get(wheel)!/100)*15) : 0;
    const hue = wheel ? (slot-1)*47 : values.get('COLORHSB1')!;
    if (!wheel || slot>0) return (alpha:number)=>`hsla(${hue},88%,62%,${alpha})`;
  }
  const warmth = unit((values.get('CTO')??0)/100);
  if (values.has('CTO')) return (alpha:number)=>`rgba(255,${Math.round(247-102*warmth)},${Math.round(235-176*warmth)},${alpha})`;
  return (alpha:number)=>`rgba(146,197,245,${alpha})`;
}

/** An asymmetric pixel motif makes translation, rotation and scale readable in a small tile. */
export function drawBitmap(ctx:CanvasRenderingContext2D, values:Levels, width:number, height:number) {
  const step=Math.min(width/20,height/9);
  const ox=(values.get('V_OP_X')??0)/100, oy=(values.get('V_OP_Y')??0)/100;
  const scale=(axis:string)=>Math.max(0.08,Math.min(2,(values.get(axis)??100)/100));
  ctx.save();
  ctx.translate(width*(0.5+0.24*ox),height*(0.5-0.22*oy));
  ctx.rotate((values.get('V_OR_Z')??0)*Math.PI/180);
  ctx.scale(scale('V_OS_X'),scale('V_OS_Y'));
  const color=lightColor(values);
  for(let row=-1;row<=1;row++) for(let col=-2;col<=2;col++) {
    if (row!==0 && col!==2-Math.abs(row)) continue;
    ctx.fillStyle=color(col===2?1:0.7);
    ctx.fillRect((col-0.4)*step,(row-0.4)*step,0.8*step,0.8*step);
  }
  ctx.restore();
}

// Each entry is one eighth of the native two-axis path, sampled in cycle order.
const paths={
  Wave:[[0.27,0.32,0.50,0.70,0.74,0.67,0.5,0.32],[0.54,0.75,0.57,0.75,0.54,0.34,0.52,0.33]],
  Cross:[[0.5,0.72,0.72,0.72,0.5,0.38,0.26,0.26],[0.33,0.67,0.50,0.33,0.67,0.50,0.33,0.67]],
};
export function previewLevel(line:EffectLine, index:number, time:number, count:number) {
  const block=Math.max(1,line.blocks), slots=Math.ceil(count/block), slot=Math.floor(index/block);
  const wings=Math.max(1,Math.min(slots,line.wings)), wing=Math.floor(slot*wings/slots);
  const start=Math.ceil(wing*slots/wings), length=Math.ceil((wing+1)*slots/wings)-start;
  const i=wing%2 ? length-1-(slot-start) : slot-start, group=line.groups?Math.min(line.groups,length):length;
  const position=i%group;
  let step=position;
  if(line.order==='outside-in' || line.order==='inside-out'){
    const edge=position<Math.ceil(group/2)?2*position:2*(group-1-position)+1;
    step=line.order==='outside-in'?edge:group-1-edge;
  }else if(line.order==='odd-return'){
    step=position%2===0?Math.floor(position/2):group-1-Math.floor(position/2);
  }
  const fraction=line.phaseMap ? line.phaseMap[Math.floor(step*line.phaseMap.length/group)]! : step/group;
  const phase=time*line.rate*(line.reverse?-1:1)+(line.phase+line.span*fraction)/360;
  const t=phase-Math.floor(phase), a=t*2*Math.PI;
  let v=(1+Math.sin(a))/2;
  if(line.form==='Cos' || (line.graph===1 && line.form==='Circle')) v=(1+Math.cos(a))/2;
  if(line.form==='Wave' || line.form==='Cross'){
    const points=paths[line.form][line.graph%2]!;
    const sample=t*points.length, k=Math.floor(sample);
    v=points[k]!+(points[(k+1)%points.length]!-points[k]!)*(sample-k);
  }
  if(['Phase 1','Phase 2','Phase 3'].includes(line.form)){
    const shifted=t-(Number(line.form.at(-1))-1)/3;
    const phaseTime=shifted-Math.floor(shifted);
    v=unit(Math.min(6*phaseTime-1,5-6*phaseTime));
  }
  if(line.form==='Stomp' || line.form==='Flat Low')v=0;
  if(line.form==='Flat High')v=1;
  const pos=(i%group)/Math.max(1,group-1);
  const width=line.width+((line.widthEnd??line.width)-line.width)*pos;
  if(['Pwm','Chase'].includes(line.form)){
    const pulse=line.autoWidth?Math.min(0.5,Math.max(0.01,1/group)):width/100;
    const u=pulse>0?t/pulse:1;
    v=u>=1?0:Math.min(1,line.attack?u*100/line.attack:1,line.decay?(1-u)*100/line.decay:1);
  }
  if(line.form==='Ramp Plus') v=t;
  if(line.form==='Ramp Minus') v=1-t;
  if(['Ramp','Ramp 50'].includes(line.form)) v=1-Math.abs(2*t-1);
  if(line.form==='Bump') v=Math.pow(Math.max(0,Math.sin(a)),3);
  if(line.form==='Flyout') v=line.graph===1?t:unit(Math.min((t-0.2)/0.1,(1-t)/0.05));
  if(line.form==='Random'){
    const seed=line.attribute.charCodeAt(line.attribute.length-1);
    v=(Math.sin(i*34+seed*17+Math.floor(phase*4)*73)+1)/2;
  }
  const lo=line.low+((line.lowEnd??line.low)-line.low)*pos, hi=line.high+((line.highEnd??line.high)-line.high)*pos;
  return lo+(hi-lo)*(line.mirrorAxis && wing%2 ? 1-v : v);
}
