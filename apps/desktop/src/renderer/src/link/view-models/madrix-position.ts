import type { PixelPaint } from '@tb/schema';

type Step = { from: number; field: string; increment: number; threshold: number; above: boolean; clamp: number; to: number };
type Motion = NonNullable<PixelPaint['positionPath']>;
const number = /^-?(?:\d+(?:\.\d*)?|\.\d+)$/;

/** Sample each independent movement cycle separately so seeking never replays the show from the beginning. */
export function readPositionPath(source: string): Motion {
  if (source.length > 8192) throw new Error('位置宏超过 8 KB');
  const code = source.replace(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,'').replace(/^\s*@\w+\s*=\s*"[^"\r\n]*"\s*;/gm,'')
    .replace(/\bvoid\s+(?:InitEffect|PostRenderEffect)\s*\(\s*\)\s*\{\s*\}/g,'')
    .replace(/\bvoid\s+MatrixSizeChanged\s*\(\s*\)\s*\{\s*(?:InitEffect\s*\(\s*\)\s*;)?\s*\}/g,'').trim();
  const parts = /^([\s\S]*?)void\s+PreRenderEffect\s*\(\s*\)\s*\{([\s\S]*)\}$/.exec(code);
  if (!parts) throw new Error('位置宏包含其他运行事件');
  const values = new Map<string,number>();
  function value(name: string): number {
    const n = number.test(name) ? Number(name) : values.get(name);
    if (n === undefined || !Number.isFinite(n)) throw new Error('位置宏的起点或步长无效');
    return n;
  }
  for (const declaration of parts[1]!.split(';').map(s=>s.trim()).filter(Boolean)) {
    const m = /^(?:int|float)\s+(\w+)\s*=\s*([.\w-]+)$/.exec(declaration);
    if (!m || values.has(m[1]!)) throw new Error('位置宏的变量声明无法识别');
    values.set(m[1]!,value(m[2]!));
  }
  const body = parts[2]!.replace(/\s+/g,'');
  const branch = /if\((\w+)==(\d+)\)\{(\w+)=\3([+-])([\w.]+);if\(\3(>=|<=)([\w.-]+)\)\{\3=([\w.-]+);\1=(\d+);\}\}/y;
  const groups = new Map<string,Step[]>(), owners = new Map<string,string>(), references = new Set<string>();
  let i=0;
  while (i<body.length) {
    branch.lastIndex=i;
    const m=branch.exec(body);
    if (!m) break;
    i=branch.lastIndex;
    const direction=m[1]!, from=m[2]!, field=m[3]!, sign=m[4]!, step=m[5]!;
    const op=m[6]!, limit=m[7]!, clamp=m[8]!, to=m[9]!;
    if (owners.has(field) && owners.get(field)!==direction) throw new Error('位置宏中的两段运动共用坐标');
    owners.set(field,direction);
    for (const term of [step,limit,clamp]) references.add(term);
    const actions=groups.get(direction) ?? [];
    actions.push({ from:Number(from), field, increment:(sign==='+'?1:-1)*value(step),
      threshold:value(limit), above:op==='>=', clamp:value(clamp), to:Number(to) });
    groups.set(direction,actions);
  }
  const target=/^SetPosition\(([\w.+-]+),([\w.+-]+),0(?:\.0*)?\);$/.exec(body.slice(i));
  if (!target || !groups.size || groups.size>4 || [...references].some(v=>owners.has(v)||groups.has(v))) throw new Error('位置宏的运动方式还不能导入');
  const factors = [target[1]!,target[2]!].map(axis => {
    const terms = [...axis.matchAll(/([+-]?)([\w.]+)/g)];
    if (terms.map(t=>t[0]).join('')!==axis || terms.some(t=>groups.has(t[2]!))) throw new Error('位置表达式无法识别');
    return terms.map(t=>({field:t[2]!, multiplier:t[1]==='-'?-1:1}));
  });
  function position(owner: string | undefined): [number,number] {
    const sum=(axis: number)=> factors[axis]!.reduce((v,t)=>v+(owners.get(t.field)===owner?t.multiplier*value(t.field):0),0)/100;
    return [sum(0),sum(1)];
  }
  const anchor=position(undefined);
  const cycles = [...groups].map(([owner,actions])=>{
    const keys=[owner,...new Set(actions.map(a=>a.field))], keysSeen=new Map<string,number>();
    const points: [number,number][]=[];
    for (;;) {
      const key=keys.map(value).join(',');
      const repeatFrom=keysSeen.get(key);
      if (repeatFrom!==undefined) return {repeatFrom,points};
      if (points.length>=4096) throw new Error('位置宏在 4096 帧内没有回到循环');
      keysSeen.set(key,points.length);
      for (const a of actions) {
        if (value(owner)!==a.from) continue;
        let next=value(a.field)+a.increment;
        if (a.above ? next>=a.threshold : next<=a.threshold) { next=a.clamp; values.set(owner,a.to); }
        values.set(a.field,next);
      }
      points.push(position(owner));
    }
  });
  return {anchor,cycles};
}

