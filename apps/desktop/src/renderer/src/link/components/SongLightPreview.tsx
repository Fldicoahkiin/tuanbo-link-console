import { useEffect, useRef } from 'react';
import { songBeamDirection, type SongLightCue } from '@tb/core/link';
import type { StageInventory } from '@tb/schema';

/** All cards use the same projection, scale and fixture origins from the matched model. */
export function SongLightPreview({ cue, inventory }: { cue: SongLightCue; inventory: StageInventory }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas=ref.current, ctx=canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const fixtures=new Map(inventory.fixtures.map(f=>[f.id,f]));
    const heads=cue.lamps.flatMap(lamp=>{
      const fixture=fixtures.get(lamp.id);
      if (!fixture?.position) return [];
      const rays=lamp.dim.map((_,i)=>songBeamDirection(fixture,lamp.pan?.[i],lamp.tilt?.[i]));
      const rgb=lamp.rgb?.map(v=>Math.round(v*2.55)).join(' ') ?? '225 229 232';
      return [{lamp,p:fixture.position,rays,rgb}];
    });
    if (!heads.length) return;
    const minX=Math.min(...heads.map(h=>h.p.x)), maxX=Math.max(...heads.map(h=>h.p.x));
    const center=(minX+maxX)/2, depth=Math.min(...heads.map(h=>h.p.y));
    const top=Math.max(2,...heads.map(h=>h.p.z)), reach=Math.max(3,top*1.25);
    const css=getComputedStyle(canvas);
    const line=css.getPropertyValue('--color-canvas-line');
    const started=performance.now();
    let tick=0, last=-100;
    const draw=(time:number) => {
      if (time-last>=40) {
        last=time;
        const w=canvas.width,h=canvas.height, scale=Math.min(w/(maxX-minX+reach*0.65+1),h/(top+2.5));
        const project=(x:number,y:number,z:number)=>[w/2+(x-center)*scale,h*0.83-(z+0.16*(y-depth))*scale] as const;
        ctx.clearRect(0,0,w,h);
        ctx.strokeStyle=line; ctx.globalAlpha=0.48; ctx.lineWidth=1;
        ctx.beginPath(); ctx.moveTo(...project(minX-0.5,depth,0)); ctx.lineTo(...project(maxX+0.5,depth,0)); ctx.stroke(); ctx.globalAlpha=1;
        const phase=((time-started)/(1000*cue.cycleSeconds))%1;
        for (const {p,lamp,rays,rgb} of heads) {
          const [x,y]=project(p.x,p.y,p.z), k=phase*rays.length, i=Math.floor(k), next=(i+1)%rays.length;
          const a=rays[i], b=rays[next];
          const weight=k-i, level=((1-weight)*lamp.dim[i]!+weight*lamp.dim[next]!)/100;
          if (a && b && level>0.005) {
            const dx=a.x+(b.x-a.x)*weight, dy=a.y+(b.y-a.y)*weight, dz=a.z+(b.z-a.z)*weight;
            const length=dz<0 && p.z>0.1 ? Math.min(reach,p.z/-dz) : reach;
            const end=project(p.x+dx*length,p.y+dy*length,p.z+dz*length);
            ctx.strokeStyle='rgb('+rgb+')';
            ctx.beginPath(); ctx.moveTo(x,y); ctx.lineTo(...end);
            ctx.lineWidth=5; ctx.globalAlpha=level*0.21; ctx.stroke();
            ctx.lineWidth=1.8; ctx.globalAlpha=Math.sqrt(level); ctx.stroke();
          }
          ctx.globalAlpha=1; ctx.fillStyle=line; ctx.fillRect(x-1.3,y-1.3,2.6,2.6);
        }
        canvas.dataset.ready='true';
      }
      tick=requestAnimationFrame(draw);
    };
    tick=requestAnimationFrame(draw);
    return ()=>cancelAnimationFrame(tick);
  },[cue,inventory]);
  return <canvas ref={ref} width={320} height={130} aria-label={cue.name+'灯位与运动示意'} />;
}
