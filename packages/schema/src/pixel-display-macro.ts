type Value = string | number;
export type PixelVector = { kind:'clear' } | {kind:'line'|'circle'; color:number; coordinates:number[]};
type Context = { vectors:PixelVector[]; vars: Map<string, Value>; clock: Date; peaks: readonly number[]; output: string };
type Expr = (ctx: Context) => Value;
type Instruction = (ctx: Context) => void;

const cache = new Map<string, (now: Date, peaks: readonly number[]) => Context>();
const colors: Record<string,number> = { BLACK:0, WHITE:0xffffff, RED:0xff0000, GREEN:0x00ff00, BLUE:0x0000ff, AQUA:0x00ffff, CYAN:0x00ffff, YELLOW:0xffff00, ORANGE:0xffa500 };
const dateParts: Record<string, (date: Date) => number> = {
  hour: d => d.getHours(), min: d => d.getMinutes(), sec: d => d.getSeconds(),
  day: d => d.getDate(), month: d => d.getMonth() + 1, year: d => d.getFullYear()
};

/** Read-only display macros. Compile every branch, including branches the current input does not take. */
function compile(source: string, mode:'text'|'vectors') {
  const key=mode+':'+source;
  const known = cache.get(key);
  if (known) return known;
  if (source.length > 8192) throw new Error('宏超过 8 KB');
  let code = source.replace(/\/\*[\s\S]*?\*\//g,' ').replace(/\/\/[^\r\n]*/g,' ')
    .replace(/^\s*@(?:scriptname|author|version|description)\s*=\s*"[^"\r\n]*"\s*;/gm,'');
  const zero = /string\s+ZeroString\s*\(\s*int\s+(\w+)\s*\)\s*\{\s*if\s*\(\s*\1\s*<\s*10\s*\)\s*return\s*"0"\s*\+\s*\(string\)\s*\1\s*;\s*return\s*\(string\)\s*\1\s*;\s*\}/;
  const pads = zero.test(code);
  code = code.replace(zero,'').replace(/\bvoid\s+(?:InitEffect|PostRenderEffect)\s*\(\s*\)\s*\{\s*\}/g,'')
    .replace(/\bvoid\s+MatrixSizeChanged\s*\(\s*\)\s*\{\s*(?:InitEffect\s*\(\s*\)\s*;)?\s*\}/g,'')
    .replace(/\bcolor\s+\w+\s*=\s*\{\s*\d+(?:\s*,\s*\d+){2,3}\s*\}\s*;/g,'');
  const entry = mode === 'text' ? 'PreRenderEffect' : 'RenderEffect';
  const body = new RegExp('^([\\s\\S]*?)\\bvoid\\s+'+entry+'\\s*\\(\\s*\\)\\s*\\{([\\s\\S]*)\\}\\s*$').exec(code);
  if (!body || !/^\s*(?:(?:string|time|date)\s+\w+\s*;\s*)*$/.test(body[1]!)) throw new Error('此宏需要其他运行事件');
  const tokens = (body[1]! + body[2]!).match(/"[^"\r\n]*"|\d+(?:\.\d+)?|[a-zA-Z_]\w*|\+=|<=|>=|==|!=|\S/g) ?? [];
  if (tokens.length > 512) throw new Error('文字宏表达式过长');
  let i = 0, outputs = 0;
  const symbols = new Set<string>();
  const fail = (): never => { throw new Error('文字宏不支持 ' + (tokens[i] ?? '该语句')); };
  function take(token: string) { if (tokens[i] !== token) fail(); i++; }
  function atom(): Expr {
    const t = tokens[i++] ?? '';
    if (/^\d/.test(t)) return () => Number(t);
    if (t.startsWith('"')) return () => t.slice(1,-1);
    if (t === '(') {
      if (['string','float','int'].includes(tokens[i]!) && tokens[i+1] === ')') {
        const type = tokens[i++]!; i++; const e = atom();
        return ctx => type === 'string' ? String(e(ctx)) : type === 'int' ? Math.trunc(Number(e(ctx))) : Number(e(ctx));
      }
      const e = expr(); take(')'); return e;
    }
    if (t === 'PI') return () => Math.PI;
    if (t === '-' || t === '+') {
      const e=atom(); return ctx => (t==='-'?-1:1)*Number(e(ctx));
    }
    if (t === 'cos' || t === 'sin') {
      take('('); const e=expr(); take(')'); return ctx => (t==='cos'?Math.cos:Math.sin)(Number(e(ctx)));
    }
    if (t === 'ZeroString' && pads) {
      take('('); const value = expr(); take(')'); return ctx => String(value(ctx)).padStart(2,'0');
    }
    if (t === 'GetTime' || t === 'GetDate') { take('('); take(')'); return () => t; }
    if (t === 'GetSoundLevel') {
      take('('); const channel = tokens[i++]; if (channel !== '0' && channel !== '1') fail(); take(')');
      return ctx => ctx.peaks[Number(channel)] ?? 0;
    }
    if (!symbols.has(t)) fail();
    if (tokens[i] === '.') {
      i++; const part = tokens[i++] ?? ''; if (!Object.hasOwn(dateParts,part)) fail();
      return ctx => dateParts[part]!(ctx.clock);
    }
    return ctx => ctx.vars.get(t) ?? 0;
  }
  const precedence: Record<string,number> = {'<':1,'>':1,'==':1,'<=':1,'>=':1,'!=':1,'+':2,'-':2,'*':3,'/':3};
  function expr(level = 1): Expr {
    let left = atom();
    while (Object.hasOwn(precedence,tokens[i] ?? '') && precedence[tokens[i]!]! >= level) {
      const op = tokens[i++]!, a = left, b = expr(precedence[op]! + 1);
      left = ctx => {
        const x = a(ctx), y = b(ctx);
        switch (op) {
          case '+': return typeof x === 'string' || typeof y === 'string' ? (String(x) + String(y)).slice(0,128) : x + y;
          case '-': return Number(x)-Number(y);
          case '*': return Number(x)*Number(y);
          case '/': return Number(x)/Number(y);
          case '<': return Number(x<y);
          case '>': return Number(x>y);
          case '>=': return Number(x>=y);
          case '<=': return Number(x<=y);
          case '!=': return Number(x!==y);
          default: return Number(x===y);
        }
      };
    }
    return left;
  }
  function statement(): Instruction {
    const t = tokens[i++]!;
    if (t === '{') {
      const ops: Instruction[] = [];
      while (i < tokens.length && tokens[i] !== '}') ops.push(statement());
      take('}'); return ctx => ops.forEach(op => op(ctx));
    }
    if (t === 'if') {
      take('('); const condition = expr(); take(')'); const yes = statement();
      const no = tokens[i] === 'else' ? (i++, statement()) : undefined;
      return ctx => { if (condition(ctx)) yes(ctx); else no?.(ctx); };
    }
    if (['time','date','string','float','int'].includes(t)) {
      const init: Instruction[] = [];
      do {
        const name = tokens[i++]!; if (!/^\w+$/.test(name)) fail(); symbols.add(name);
        if (tokens[i] === '=') { i++; const e = expr(); init.push(ctx => {ctx.vars.set(name,e(ctx));}); }
        if (tokens[i] !== ',') break; i++;
      } while (i < tokens.length);
      take(';'); return ctx => init.forEach(op => op(ctx));
    }
    if (mode === 'vectors' && t === 'Clear') {
      take('('); take(')'); take(';'); outputs++;
      return ctx=>{ctx.vectors.push({kind:'clear'});};
    }
    if (mode === 'vectors' && (t === 'DrawVectorLine' || t === 'DrawVectorShape')) {
      take('('); const color = colors[tokens[i++]!]; if (typeof color !== 'number') fail();
      const shape = t === 'DrawVectorShape';
      if (shape) { take(','); take('DRAWSHAPE_CIRCLE'); }
      const coords: Expr[] = [];
      for (let j=0;j<(shape?6:4);j++) { take(','); coords.push(expr()); }
      take(')'); take(';'); outputs++;
      return ctx=>{ctx.vectors.push({kind:shape?'circle':'line',color:color!,coordinates:coords.map(e=>Number(e(ctx)))});};
    }
    if (mode === 'text' && (t === 'SetText' || t === 'StringTableSetString')) {
      take('('); if (t === 'StringTableSetString') { take('0'); take(','); }
      const val = expr(); take(')'); take(';'); outputs++;
      return ctx => { ctx.output = String(val(ctx)).slice(0,128); };
    }
    if (!symbols.has(t)) fail();
    const append = tokens[i] === '+='; take(append ? '+=' : '='); const e = expr(); take(';');
    return ctx => {
      const v = e(ctx), prev = ctx.vars.get(t);
      const result = append ? typeof v === 'string' || typeof prev === 'string' ? String(prev ?? '') + v : (prev ?? 0) + v : v;
      ctx.vars.set(t,typeof result === 'string' ? result.slice(0,128) : result);
    };
  }
  const instructions: Instruction[] = [];
  while (i < tokens.length) instructions.push(statement());
  if (!outputs) throw new Error(mode === 'text' ? '文字宏没有写入文字' : '绘图宏没有绘制图形');
  const run = (clock: Date, peaks: readonly number[]) => {
    const ctx: Context = {clock,peaks,vars:new Map(),output:'',vectors:[]}; instructions.forEach(op => op(ctx)); return ctx;
  };
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  cache.set(key,run); return run;
}

export function compileDisplayMacro(source: string) {
  const run=compile(source,'text');
  return (clock: Date,peaks: readonly number[])=>run(clock,peaks).output;
}
export function compileVectorMacro(source: string) {
  const run=compile(source,'vectors');
  return (clock: Date,peaks: readonly number[])=>run(clock,peaks).vectors;
}
