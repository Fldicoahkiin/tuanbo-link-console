import type { PixelTrack, PixelVector } from '@tb/schema';

export function drawVectors(commands: PixelVector[], track: PixelTrack, pixels: Uint8ClampedArray, slice: number): void {
  const {width,height}=track, depth=track.depth ?? 1;
  function dot(x: number,y: number,color: number) {
    x=Math.round(x); y=Math.round(y);
    if (x<0 || x>=width || y<0 || y>=height) return;
    const offset=4*(y*width+x);
    pixels[offset]=color>>>16; pixels[offset+1]=color>>>8&255; pixels[offset+2]=color&255; pixels[offset+3]=255;
  }
  for (const command of commands) {
    if (command.kind==='clear') { pixels.fill(0); continue; }
    const c=command.coordinates;
    if (!c.every(Number.isFinite)) continue;
    const x=c[0]!*(width-1), y=c[1]!*(height-1);
    if (command.kind==='line') {
      if (slice!==0) continue;
      const dx=c[2]!*(width-1)-x, dy=c[3]!*(height-1)-y;
      // Clip before rasterization. Work stays bounded by the fixture matrix.
      let first=0,last=1;
      for (const [p,q] of [[-dx,x],[dx,width-1-x],[-dy,y],[dy,height-1-y]] as const) {
        if (!p && q<0) {last=-1;break;}
        if (p<0) first=Math.max(first,q/p);
        if (p>0) last=Math.min(last,q/p);
      }
      if (first>last) continue;
      const steps=Math.min(Math.max(width,height), Math.ceil(Math.max(Math.abs(dx),Math.abs(dy))*(last-first)));
      for (let i=0;i<=steps;i++) {
        const t=first+(last-first)*i/(steps||1);
        dot(x+t*dx,y+t*dy,command.color);
      }
    } else {
      if (slice<Math.round(c[2]!*(depth-1)) || slice>Math.round((c[2]!+c[5]!)*(depth-1))) continue;
      const rx=Math.abs(c[3]!)*(width-1)/2, ry=Math.abs(c[4]!)*(height-1)/2, cx=x+rx, cy=y+ry;
      for (let col=0; col<width; col++) {
        const d=rx?(col-cx)/rx:col===Math.round(cx)?0:2;
        if (Math.abs(d)>1) continue;
        const v=ry*Math.sqrt(1-d*d);
        dot(col,cy-v,command.color); dot(col,cy+v,command.color);
      }
      for (let row=0; row<height; row++) {
        const d=ry?(row-cy)/ry:row===Math.round(cy)?0:2;
        if (Math.abs(d)>1) continue;
        const u=rx*Math.sqrt(1-d*d);
        dot(cx-u,row,command.color); dot(cx+u,row,command.color);
      }
    }
  }
}

