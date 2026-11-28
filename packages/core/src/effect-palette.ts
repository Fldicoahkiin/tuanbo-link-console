import type { EffectLine } from '@tb/schema';

// Colour values adapted from smartoo-dev/grandma2-preset-banks, MIT, a95ebd1.
export const effectPalette: ReadonlyArray<{name:string;rgb:readonly number[]}> = [
  {name:'白',rgb:[255,255,255]},
  {name:'暖白',rgb:[255,190,130]},
  {name:'冷白',rgb:[200,220,255]},
  {name:'红',rgb:[255,0,0]},
  {name:'深红',rgb:[190,0,20]},
  {name:'橙',rgb:[255,85,0]},
  {name:'琥珀',rgb:[255,140,0]},
  {name:'金',rgb:[255,200,40]},
  {name:'黄',rgb:[255,255,0]},
  {name:'青柠',rgb:[170,255,0]},
  {name:'绿',rgb:[0,255,0]},
  {name:'翡翠',rgb:[0,255,110]},
  {name:'蓝绿',rgb:[0,255,190]},
  {name:'青',rgb:[0,255,255]},
  {name:'天蓝',rgb:[0,170,255]},
  {name:'蓝',rgb:[0,60,255]},
  {name:'深蓝',rgb:[0,0,255]},
  {name:'刚果蓝',rgb:[40,0,120]},
  {name:'靛蓝',rgb:[75,0,255]},
  {name:'紫',rgb:[140,0,255]},
  {name:'品红',rgb:[255,0,255]},
  {name:'粉',rgb:[255,80,180]},
  {name:'玫瑰',rgb:[255,140,170]},
  {name:'薰衣草',rgb:[200,160,255]},
  {name:'淡稻黄',rgb:[255,235,190]},
  {name:'淡桃',rgb:[255,215,185]},
  {name:'淡玫瑰',rgb:[255,205,210]},
  {name:'淡粉',rgb:[255,195,225]},
  {name:'淡丁香',rgb:[225,200,255]},
  {name:'淡薰衣草',rgb:[205,210,255]},
  {name:'淡天蓝',rgb:[195,225,255]},
  {name:'淡水蓝',rgb:[195,245,245]},
  {name:'淡薄荷',rgb:[200,245,215]},
  {name:'春绿',rgb:[220,250,195]},
  {name:'奶油',rgb:[255,245,220]},
  {name:'冰白',rgb:[230,240,255]}
];
export function setEffectColor(lines:EffectLine[],end:'low'|'high',rgb:readonly number[]) {
  const first=lines.find(line=>line.attribute==='COLORRGB1');
  if(!first)return lines;
  return lines.map(line=>{
    const n=['COLORRGB1','COLORRGB2','COLORRGB3'].indexOf(line.attribute);
    if(n<0)return line;
    const value=rgb[n]!/255*100;
    return {...first,attribute:line.attribute,mode:'absolute' as const,low:line.low,high:line.high,
      lowEnd:line.lowEnd,highEnd:line.highEnd,[end]:value,[end==='low'?'lowEnd':'highEnd']:value};
  });
}
