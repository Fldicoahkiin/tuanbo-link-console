import { useEffect,useRef } from 'react';
import { deskTime } from '@tb/core/link';
import type { DeskLive } from '@tb/schema';

export const meters=['示波器','频谱','左右电平','频谱瀑布','环形频谱','立体柱','矩阵','声波球','轨道','极坐标玫瑰','山脊','LED','脉冲','点阵','粒子','已播时间','总时长','剩余时间','系统时间'] as const;
type Voice=DeskLive['voices'][number];
function paint(ctx:CanvasRenderingContext2D,kind:string,v:Voice|undefined,color:string){
  const {width:w,height:h}=ctx.canvas;
  const bin=v?.spectrum??[],line=v?.line??[],t=v?.position??0;
  const n=64,dx=w/n,amp=(i:number)=>(bin[i]??0)/255;
  ctx.fillStyle=color;ctx.strokeStyle=color;ctx.globalAlpha=1;ctx.lineWidth=2;
  if(kind==='频谱瀑布'||kind==='山脊'){
    ctx.drawImage(ctx.canvas,0,0,w,h-5,0,5,w,h-5);
    ctx.clearRect(0,0,w,5);
  }else ctx.clearRect(0,0,w,h);
  if(kind==='左右电平'){
    for(let i=0;i<2;i++){
      const peak=v?.peaks[i]??0,db=20*Math.log10(Math.max(0.001,peak));
      ctx.fillRect(0,h*(0.1+0.5*i),w*(db+60)/60,h*0.16);
      ctx.font='18px monospace';ctx.fillText((i?'R ':'L ')+db.toFixed(1)+' dB',2,h*(0.44+0.5*i));
    }
    return;
  }
  ctx.beginPath();
  for(let i=0;i<n;i++){
    const a=amp(i),x=i*dx,y=a*h,angle=i*Math.PI*2/n;
    switch(kind){
      case '示波器':ctx.lineTo(x,h*(1-(line[i]??128)/255));break;
      case '脉冲':ctx.lineTo(x,h/2+Math.sin(angle*7)*y/2);break;
      case '山脊':ctx.lineTo(x,36-a*34);break;
      case '频谱瀑布':ctx.globalAlpha=a;ctx.fillRect(x,0,dx+1,5);break;
      case '立体柱':ctx.globalAlpha=0.35;ctx.fillRect(x+3,h-y-3,dx,y);ctx.globalAlpha=1;ctx.fillRect(x,h-y,dx-1,y);break;
      case 'LED':case '点阵':case '矩阵':
        for(let j=0;j<16;j++){
          ctx.globalAlpha=j<a*16?1:0.1;
          const top=h-(j+1)*h/16;
          if(kind==='点阵'){ctx.beginPath();ctx.arc(x+dx/2,top+2,2,0,Math.PI*2);ctx.fill();}
          else ctx.fillRect(x,top,dx-1,h/16-(kind==='LED'?3:1));
        }
        break;
      case '粒子':{
        const height=(i*37+t*(35+90*a))%h;
        ctx.globalAlpha=0.3+a*0.7;ctx.beginPath();ctx.arc(x,h-height,1+a*5,0,Math.PI*2);ctx.fill();break;
      }
      case '环形频谱':case '极坐标玫瑰':case '轨道':case '声波球':{
        const r=h*(0.25+0.23*a),theta=angle+(kind==='轨道'?t:0);
        const rose=kind==='极坐标玫瑰'?Math.cos(angle*5+t):1;
        const px=(distance:number)=>w/2+Math.cos(theta)*distance*rose;
        const py=(distance:number)=>h/2+Math.sin(theta)*distance*rose;
        if(kind==='环形频谱')ctx.moveTo(px(h*0.23),py(h*0.23));
        if(kind==='轨道'){ctx.beginPath();ctx.arc(px(r),py(r),1+a*4,0,Math.PI*2);ctx.fill();}
        else ctx.lineTo(px(r),py(r));
        break;
      }
      default:ctx.fillRect(x,h-y,dx-1,y);
    }
  }
  if(['示波器','脉冲','山脊','环形频谱','极坐标玫瑰','声波球'].includes(kind))ctx.stroke();
}
export function DeskMeter({kind,voice,color}:{kind:string;voice:Voice|undefined;color:string}){
  const canvas=useRef<HTMLCanvasElement>(null);
  useEffect(()=>{
    const ctx=canvas.current?.getContext('2d');
    if(ctx)paint(ctx,kind,voice,color);
  },[kind,voice,color]);
  const pos=voice?.position??0,duration=voice?.duration??0;
  const clocks:Record<string,string>={'系统时间':new Date().toLocaleTimeString(),'已播时间':deskTime(pos),'总时长':deskTime(duration),'剩余时间':deskTime(duration-pos)};
  return clocks[kind]?<time title={kind}>{clocks[kind]}</time>:<canvas width={384} height={144} ref={canvas} aria-label={kind} title={kind}/>;
}
