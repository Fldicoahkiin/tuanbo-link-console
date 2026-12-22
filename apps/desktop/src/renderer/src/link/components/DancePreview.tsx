import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { danceFrames, danceLayers, rhythmProgress } from '@tb/core/link';
import type { ChoreographyEffect, ChoreographyFrame, PictureTuning } from '@tb/schema';
import { danceSource } from '../../../../../../../tools/obs/media-source/dance-shader';

const parameters = ["mode","phase","seconds","power","pivotX","pivotY","aspect","radius","rotation","tint","guard","emitters","valid","saved",
  "cornerX0","cornerY0","cornerX1","cornerY1","cornerX2","cornerY2","cornerX3","cornerY3"] as const;
const width = 320, height = 384;
function surface() {
  const canvas = document.createElement('canvas');
  canvas.width=width;
  canvas.height=height;
  const ctx=canvas.getContext('2d');
  if(!ctx) throw new Error('无法创建画布');
  return ctx;
}
function shader() {
  const canvas = document.createElement('canvas');
  canvas.width=width;
  canvas.height=height;
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false});
  if(!gl) throw new Error('无法使用显卡预览');
  const program=gl.createProgram();
  if(!program) throw new Error('无法创建预览');
  const attach=(type:number,code:string)=>{
    const part=gl.createShader(type);
    if(!part) throw new Error('无法创建预览');
    gl.shaderSource(part,code);
    gl.compileShader(part);
    if(!gl.getShaderParameter(part,gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(part) ?? '画面编译失败');
    gl.attachShader(program,part);
    gl.deleteShader(part);
  };
  attach(gl.VERTEX_SHADER,`#version 300 es
    out vec2 coord;
    void main(){vec2 q=vec2((gl_VertexID<<1)&2,gl_VertexID&2);coord=vec2(q.x,1.0-q.y);gl_Position=vec4(q*2.0-1.0,0.0,1.0);}`);
  attach(gl.FRAGMENT_SHADER,`#version 300 es
    precision highp float;
    in vec2 coord;
    out vec4 pixel;
    uniform float ${parameters.join(',')};
    uniform sampler2D image,matte,history;
    vec4 readImage(vec2 p){return texture(image,p);}
    vec4 readMask(vec2 p){return texture(matte,p);}
    vec4 readOld(vec2 p){return texture(history,p);}
    ${danceSource}
    void main(){pixel=dance(coord);}`);
  gl.linkProgram(program);
  if(!gl.getProgramParameter(program,gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) ?? '画面初始化失败');
  gl.useProgram(program);
  const locations=parameters.map(k=>gl.getUniformLocation(program,k));
  ['image','matte','history'].forEach((k,i)=>{
    gl.uniform1i(gl.getUniformLocation(program,k),i);
    gl.activeTexture(gl.TEXTURE0+i);
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE);
    // The unused mask and history samplers still need complete textures.
    if (i) gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,1,1,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
  });
  return (input: HTMLCanvasElement, mask: HTMLCanvasElement, old: HTMLCanvasElement, frame: ChoreographyFrame) => {
    if (gl.isContextLost()) throw new Error('显卡预览已中断');
    [input,mask,old].forEach((src,i)=>{
      if(i && frame.mode>=8 && frame.mode!==26)return;
      gl.activeTexture(gl.TEXTURE0+i);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,src);
    });
    if(canvas.width!==input.width || canvas.height!==input.height) {
      canvas.width=input.width; canvas.height=input.height;
      gl.viewport(0,0,input.width,input.height);
    }
    const values: Record<typeof parameters[number],number> = {mode:frame.mode,phase:frame.phase/10000,
      seconds:frame.elapsed*frame.speed/100000,power:frame.power/100,pivotX:frame.x/100,pivotY:frame.y/100,
      aspect:input.width/input.height,radius:frame.size/100,rotation:frame.angle*Math.PI/180,tint:frame.hue/360,
      guard:frame.protect/100,emitters:frame.count,valid:1,saved:1,
      cornerX0:(frame.cornerX0??0)/1000,
      cornerY0:(frame.cornerY0??0)/1000,
      cornerX1:(frame.cornerX1??0)/1000,
      cornerY1:(frame.cornerY1??0)/1000,
      cornerX2:(frame.cornerX2??0)/1000,
      cornerY2:(frame.cornerY2??0)/1000,
      cornerX3:(frame.cornerX3??0)/1000,
      cornerY3:(frame.cornerY3??0)/1000};
    locations.forEach((loc,i)=>gl.uniform1f(loc,values[parameters[i]!]));
    gl.drawArrays(gl.TRIANGLES,0,3);
    return canvas;
  };
}
let draw: ReturnType<typeof shader> | undefined;

// A stopped image and a playing material both use the existing stage decoder.
// Real people and held video frames are only evaluated inside OBS.
export function DanceMaterial({frames, image, video, report}: {
  frames: ChoreographyFrame[]; image: RefObject<HTMLImageElement | null>; video: RefObject<HTMLVideoElement | null>;
  report: (message: string | null)=>void;
}) {
  const target=useRef<HTMLCanvasElement>(null);
  const failed=useRef(false);
  useEffect(()=>{
    const src=video.current??image.current;
    const dst=target.current;
    if(!src || !dst || failed.current)return;
    const paint=()=>{
      const w=src instanceof HTMLVideoElement?src.videoWidth:src.naturalWidth;
      const h=src instanceof HTMLVideoElement?src.videoHeight:src.naturalHeight;
      if(!w || !h || (src instanceof HTMLVideoElement && src.readyState<2))return;
      try {
        const scale=Math.min(1,640/Math.max(w,h));
        const cw=Math.max(1,Math.round(w*scale)),ch=Math.max(1,Math.round(h*scale));
        if (dst.width!==cw || dst.height!==ch) { dst.width=cw; dst.height=ch; }
        const ctx=dst.getContext('2d');
        if(!ctx) throw new Error('无法创建预览');
        ctx.clearRect(0,0,dst.width,dst.height);
        ctx.drawImage(src,0,0,dst.width,dst.height);
        if(frames.length>4)throw new Error('同一画面最多同时使用四层舞台效果');
        for(const frame of frames) {
          if(frame.mode<8 || frame.mode===26)continue;
          draw??=shader();
          ctx.drawImage(draw(dst,dst,dst,frame),0,0);
        }
      } catch (error) {
        failed.current=true;
        dst.hidden=true;
        report('舞台效果预览失败，请在 OBS 查看。'+String(error));
      }
    };
    paint();
    src.addEventListener('load',paint);
    src.addEventListener('loadeddata',paint);
    src.addEventListener('seeked',paint);
    return ()=>{
      src.removeEventListener('load',paint);
      src.removeEventListener('loadeddata',paint);
      src.removeEventListener('seeked',paint);
    };
  },[frames,image,video,report]);
  return <canvas ref={target} className="dance-material" aria-hidden="true" />;
}

// This original silhouette supplies a known mask and moving wrist points in
// the shelf demo. It does not run recognition on a camera or open a device.
function performer(ctx: CanvasRenderingContext2D, t:number, mask=false) {
  const s=Math.sin(t), c=Math.cos(t), sway=32*s, lean=-.21*c;
  ctx.save();
  ctx.translate(width/2+sway,196+6*Math.sin(2*t));
  const ink=mask?'#ff0000':'#110e24';
  const edge=mask?ink:'#8a658e';
  const fill=(path:string,color=ink)=>{
    ctx.fillStyle=mask?ink:color;
    ctx.fill(new Path2D(path));
  };
  const segment=(x:number,y:number,xx:number,yy:number,r:number,end:number,body:string)=>{
    ctx.save();ctx.translate(x,y);
    ctx.rotate(Math.atan2(yy-y,xx-x));
    const d=Math.hypot(xx-x,yy-y);
    ctx.beginPath();ctx.moveTo(0,-r);
    ctx.bezierCurveTo(d*.36,-r*1.21,d*.71,-end,d,-end);
    ctx.arc(d,0,end,-Math.PI/2,Math.PI/2);
    ctx.bezierCurveTo(d*.72,end,d*.32,r*1.16,0,r);
    ctx.arc(0,0,r,Math.PI/2,-Math.PI/2);
    ctx.fillStyle=mask?ink:body;ctx.fill();
    ctx.restore();
  };
  const hands: [number,number][]=[];
  for(const side of [-1,1]) {
    const foot=side*62-sway, ankle=148-6*Math.sin(2*t);
    const knee=foot*.52+16*c;
    const suit=side<0?'#261936':ink;
    segment(side*12,17,knee,83,13,7,suit);
    segment(knee,83,foot,ankle,7.6,4.5,suit);
    segment(foot,ankle,foot+side*15,ankle+6,5,3,ink);
    ctx.save();ctx.rotate(lean);ctx.translate(side*19,-52);
    const a=side*(.9+1.23*Math.sin(t+side))-.12;
    const b=a+side*(.74+.5*Math.cos(2*t));
    const x=side*47*Math.cos(a),y=47*Math.sin(a)*side;
    const xx=x+side*44*Math.cos(b),yy=y+side*44*Math.sin(b);
    segment(0,0,x,y,7,4.5,ink);
    segment(x,y,xx,yy,5,3,ink);
    segment(xx,yy,xx+side*11*Math.cos(b+.36),yy+side*11*Math.sin(b+.36),3.8,1.9,ink);
    hands.push([xx,yy]);
    ctx.restore();
  }
  ctx.save();ctx.rotate(lean);
  ctx.translate(0,-4);
  fill('M -7 -76 L -7 -60 Q -12 -55 -22 -54 C -26 -28 -6 -22 -17 -2 Q -30 13 -22 28 L 24 27 Q 25 11 16 -1 C 9 -18 29 -35 21 -53 Q 9 -55 6 -61 L 6 -74 Z');
  fill('M -20 -51 Q 1 -24 19 -51 L 16 -25 Q 5 -16 -13 -22 Z','#65355f');
  fill('M -14 -11 Q 1 -3 14 -11 L 15 -8 Q 0 0 -15 -7 Z','#efbd91');
  ctx.translate(0,-80);ctx.rotate(.23*s);
  fill('M -14 -7 C -15 -25 15 -24 16 -4 L 16 1 L 20 5 L 16 6 Q 15 17 9 17 Q -13 16 -14 -7');
  fill('M 15 -4 Q 4 -6 2 3 C -18 6 -8 19 -22 27 C -18 9 -34 -15 -10 -21 Q 12 -26 15 -4','#211632');
  ctx.rotate(-.57*c);
  fill('M -14 -14 C -58 -23 -25 33 -63 38 C -19 40 -31 0 -10 -3');
  ctx.restore();
  ctx.save();ctx.rotate(lean);
  fill('M -20 1 Q 0 11 20 0 L 29 25 Q 0 36 -31 28 Z');
  fill('M -19 1 L -39 38 L -27 33 L -16 10 Z',edge);
  hands.forEach(([x,y],i)=>{
    ctx.fillStyle=mask?'#ffff00':'#eca97a';
    ctx.beginPath();ctx.arc(x+(i===0?-19:19),y-52,mask?8:3,0,Math.PI*2);ctx.fill();
  });
  ctx.restore();
  ctx.restore();
}
function stage(ctx:CanvasRenderingContext2D,t:number) {
  ctx.fillStyle='#100e23';ctx.fillRect(0,0,width,height);
  const glow=ctx.createRadialGradient(155,197,3,155,197,224);
  glow.addColorStop(0,'#edb997');glow.addColorStop(.5,'#984774');glow.addColorStop(1,'#110e28');
  ctx.fillStyle=glow;ctx.fillRect(0,0,width,329);
  for(let i=0;i<6;i++) {
    const x=24+54*i;
    const spread=ctx.createLinearGradient(x,30,x,340);
    spread.addColorStop(0,i%2?'#88baffaa':'#ffddb3ac');spread.addColorStop(1,'#a6ccff04');
    ctx.fillStyle=spread;
    ctx.beginPath();ctx.moveTo(x,27);ctx.lineTo(x-72+Math.sin(t)*62,341);ctx.lineTo(x+55+Math.sin(t)*62,341);ctx.fill();
    ctx.fillStyle='#fff5d9';ctx.beginPath();ctx.arc(x,27,4,0,Math.PI*2);ctx.fill();
  }
  ctx.fillStyle='#ffead4';ctx.fillRect(0,328,width,2);
  for(let i=0;i<22;i++){
    ctx.fillStyle=i%2?'#6f3559':'#d88687';
    ctx.fillRect(i*15,332,8,20+9*Math.sin(i));
  }
  ctx.fillStyle='#231732';ctx.fillRect(0,345,width,39);
  ctx.fillStyle='#100c1c';ctx.beginPath();ctx.ellipse(160,350,87,4,0,0,2*Math.PI);ctx.fill();
  performer(ctx,t);
}

type Props = {children?:ReactNode; clipIds?: readonly string[]; kind: ChoreographyEffect; tuning?: PictureTuning | undefined; duration:number;
  original?:boolean; material?:boolean; cursor?:number|undefined; onPoint?:((x:number,y:number)=>void)|undefined};
export function DancePreview(props:Props) {
  const ref=useRef<HTMLCanvasElement>(null);
  const [error,setError]=useState('');
  const live=useRef(props);
  useEffect(()=>{live.current=props;});
  const {kind,material,original} = props;
  useEffect(()=>{
    const ctx=ref.current?.getContext('2d');
    if(!ctx)return;
    setError('');
    const input=surface(),mask=surface(),old=surface();
    ctx.canvas.width=width;
    ctx.canvas.height=height;
    let frame=0,last=0;
    const start=performance.now();
    const render=(now:number)=>{
      frame=requestAnimationFrame(render);
      if(now-last<41 || document.hidden || !ctx.canvas.getClientRects().length)return;
      last=now;
      try {
        const {tuning,duration,cursor}=live.current;
        const cycle=Math.max(300,duration);
        const phase=cursor??((now-start)%cycle)/cycle;
        const time=phase*Math.PI*2;
        if(material) {
          const ids=live.current.clipIds;
          const owner=Array.from(document.querySelectorAll<HTMLElement>('.stage-media-layer[data-picture-clip]'))
            .find(layer=>ids?.includes(layer.dataset.pictureClip ?? '') && layer.getClientRects().length);
          const src=owner?.querySelector<HTMLImageElement|HTMLVideoElement>('.stage-media-source :is(img,video)');
          // OBS already rendered this layer. Never apply the effect a second time.
          if (!src) {
            const liveCanvas=document.querySelector<HTMLCanvasElement>('.stage-canvas .obs-live-canvas canvas');
            if (liveCanvas?.getClientRects().length && liveCanvas.width && liveCanvas.height) {
              const zoom=Math.min(width/liveCanvas.width,height/liveCanvas.height);
              const cw=Math.max(1,Math.round(liveCanvas.width*zoom)),ch=Math.max(1,Math.round(liveCanvas.height*zoom));
              if(ctx.canvas.width!==cw || ctx.canvas.height!==ch) { ctx.canvas.width=cw; ctx.canvas.height=ch; }
              ctx.drawImage(liveCanvas,0,0,cw,ch);
              return;
            }
          }
          if(!src) throw new Error('请先打开图片或视频的素材预览');
          const w=src instanceof HTMLVideoElement?src.videoWidth:src.naturalWidth;
          const h=src instanceof HTMLVideoElement?src.videoHeight:src.naturalHeight;
          if(!w || !h || (src instanceof HTMLVideoElement && src.readyState<2))return;
          // Keep the same full frame and projection as the OBS filter.
          const zoom=Math.min(width/w,height/h);
          const cw=Math.max(1,Math.round(w*zoom)),ch=Math.max(1,Math.round(h*zoom));
          if(input.canvas.width!==cw || input.canvas.height!==ch) {
            ctx.canvas.width=input.canvas.width=cw;
            ctx.canvas.height=input.canvas.height=ch;
          }
          input.clearRect(0,0,cw,ch);
          input.drawImage(src,0,0,cw,ch);
        } else stage(input,time);
        if(!original) {
          const layers=tuning?.layers??danceLayers(kind);
          const frames=danceFrames('demo',layers,cursor ?? rhythmProgress(phase,tuning?.rhythm),duration,(tuning?.strength??100)/100);
          for(const f of frames) {
            if(material && f.mode<8) throw new Error('人物识别效果请在 OBS 查看');
            if(f.mode<8) {
              mask.clearRect(0,0,width,height);
              performer(mask,time,true);
              old.clearRect(0,0,width,height);
              performer(old,f.mode===0?time-.6:0);
            } else if(f.mode===26) {
              if(material) throw new Error('请在 OBS 播放视频查看定格');
              stage(old,0);
            }
            draw??=shader();
            input.drawImage(draw(input.canvas,mask.canvas,old.canvas,f),0,0);
          }
        }
        ctx.clearRect(0,0,ctx.canvas.width,ctx.canvas.height);
        ctx.drawImage(input.canvas,0,0);
      } catch (e) {
        cancelAnimationFrame(frame);
        setError(e instanceof Error?e.message:String(e));
      }
    };
    frame=requestAnimationFrame(render);
    return ()=>cancelAnimationFrame(frame);
  },[kind,material,original]);
  return <div className="dance-preview">
    <div className="dance-frame" hidden={!!error}>
    <canvas aria-label="特效动态示例" ref={ref} width={width} height={height} title={props.onPoint?'点击设置中心位置':'循环示例'}
      onClick={e=>{const b=e.currentTarget.getBoundingClientRect();props.onPoint?.(Math.round(100*(e.clientX-b.left)/b.width),Math.round(100*(e.clientY-b.top)/b.height));}} />
    {props.children}
    </div>
    {error && <small role="status">{error}</small>}
  </div>;
}
