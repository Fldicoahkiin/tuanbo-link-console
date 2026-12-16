import { compileVectorMacro, pixelScriptSchema, pixelFilterSchema } from '@tb/schema';
import { drawVectors } from './pixel-vectors';
import type { PixelCue, PixelPaint, PixelTrack } from '@tb/schema';

type Script = NonNullable<PixelCue['script']>;
const namedColors = new Map(Object.entries({ BLACK: 0, WHITE: 0xffffff, RED: 0xff0000, GREEN: 0x00ff00, BLUE: 0x0000ff,
  YELLOW: 0xffff00, CYAN: 0x00ffff, MAGENTA: 0xff00ff }));

function cleanScript(source: string) {
  return source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\r\n]*/g, ' ')
    .replace(/^\s*@(?:scriptname|author|version|description)\s*=\s*"[^"\r\n]*"\s*;/gm, '').trim();
}

type Motion = NonNullable<PixelPaint['centerMotion']>;

/** Accept the position macros whose entire program is a periodic SetCenter on X/Y. */
export function compilePixelMotion(source: string): Motion | undefined {
  if (source.length > 32768) throw new Error('宏文本超过 32 KB');
  const compact = cleanScript(source).replace(/\s+/g, '');
  if (!compact.includes('SetCenter(')) return undefined;
  const program = /^float([\w,]+);voidInitEffect\(\)\{([^{}]*)\}voidPreRenderEffect\(\)\{([^{}]*)\}voidPostRenderEffect\(\)\{\}(?:voidMatrixSizeChanged\(\)\{InitEffect\(\);\})?$/.exec(compact);
  if (program) {
    const axis = /SetCenter\((\w+),(\w+),(\w+)\);$/.exec(program[3]!);
    const clock = /^(\w+)=(\(GetFrameId\(\)\/GetFrameCount\(\)\)|\(\(GetFrameCount\(\)-GetFrameId\(\)\)\/GetFrameCount\(\)\))\*2(?:\.0)?\*PI;/.exec(program[3]!);
    if (axis && clock) {
      const [x,y,z] = axis.slice(1), phase = clock[1]!;
      const variables = new Set(program[1]!.split(','));
      const init = program[2]!.split(';').filter(Boolean);
      const body = program[3]!.slice(clock[0].length,-axis[0].length).split(';').filter(Boolean);
      const horizontal = body.includes(x+'=(0.5+(sin('+phase+')/2.0))*100.0');
      const vertical = body.includes(y+'=(0.5+(cos('+phase+')/2.0))*100.0');
      const reverse = clock[2]!.includes('-');
      if ([x!,y!,z!,phase].every(id => variables.has(id)) && new Set([x,y,z,phase]).size === 4 &&
          init.includes(z+'=GetCenterZ()') && (horizontal || init.includes(x+'=GetCenterX()')) &&
          (vertical || init.includes(y+'=GetCenterY()')) && init.length === 3-Number(horizontal)-Number(vertical) &&
          body.length === Number(horizontal)+Number(vertical)) {
        if (horizontal && vertical) return reverse ? 'clockwise' : 'counterclockwise';
        if (!reverse && horizontal) return 'horizontal';
        if (!reverse && vertical) return 'vertical';
      }
    }
  }
  throw new Error('此位置宏含备选坐标、外部输入或未支持的运算');
}


function compileVertexReveal(code: string): Script | undefined {
  const vertices = /string\s+(\w+)\s*=\s*"(v\s+[^"]+)";/.exec(code);
  if (!vertices) return;
  // Only lower the forward/reverse traversal of the declared vertex list. Other OBJ renderers need their own operations.
  const compact = code.replace(vertices[0],'').replace(/\s+/g,'');
  const globals = /^string(\w+)\[\]\[\];int(\w+)=0;int(\w+)=(\d+);/.exec(compact);
  const locals = /voidInitEffect\(\)\{string(\w+)\[\];/.exec(compact);
  const iterator = /for\(int(\w+)=0;/.exec(compact);
  const threshold = /if\(\w+\+\+>(\d+)\)/.exec(compact);
  const pen = /SetPixel3D\((\w+),/.exec(compact);
  if (!globals || !locals || !iterator || !threshold || !pen || Number(globals[4]) <= Number(threshold[1])) return;
  const [,pointsName,index,timer] = globals, rows = locals[1], i = iterator[1];
  const plot = 'SetPixel3D('+pen[1]+','+[0,1,2].map(axis=>pointsName+'['+i+']['+axis+']').join(',')+');';
  const init = 'voidInitEffect(){string'+rows+'[];tokenize('+vertices[1]+',"v",'+rows+');'+
    'for(int'+i+'=0;'+i+'<'+rows+'.length;'+i+'++){strip('+rows+'['+i+']);tokenize('+rows+'['+i+'],"",'+pointsName+'['+i+']);}}';
  const advance = 'if('+timer+'++>'+threshold[1]+'){'+timer+'=0;if('+index+'++>'+pointsName+'.length-1)'+index+'=-'+index+';}';
  const forward = 'for(int'+i+'=0;'+i+'<'+index+';'+i+'++)'+plot;
  const reverse = 'for(int'+i+'='+pointsName+'.length-1;'+i+'>'+pointsName+'.length+'+index+';'+i+'--)'+plot;
  if (compact !== globals[0]+'voidMatrixSizeChanged(){InitEffect();}'+init+'voidRenderEffect(){Clear();'+advance+
      'if('+index+'>0){'+forward+'}else{'+reverse+'}}') return;
  const color = namedColors.get(pen[1]!);
  const points = vertices[2]!.trim().split(/[\r\n]+/).map(line => {
    const [v,...xyz] = line.trim().split(/\s+/);
    if (v!=='v' || xyz.length!==3 || !xyz.every(s=>Number.isFinite(Number(s)))) throw new Error('OBJ 顶点必须含有三个坐标');
    return xyz.map(s=>Math.trunc(Number(s)));
  });
  return pixelScriptSchema.parse([{op:'clear',color:0},{op:'vertexReveal',points,color,stepMs:(Number(threshold[1])+2)*20}]);
}
type Transpose = Extract<Script[number], {op: 'squareTranspose'}>;
function compileSquareTranspose(code: string): Transpose | undefined {
  const table = new Map<string, Transpose['copies'][number]>([
    ['y,x','diagonal'], ['w-1-x,h-1-y','opposite'], ['h-1-y,w-1-x','antiDiagonal'], ['x,y','source']
  ]);
  const copies: Transpose['copies'] = [];
  const normalized = code.replace(/\s+/g,'').replace(/AddPixelTransposeEntry\(x,y,([^();]+)\);/g, (full: string, coordinates: string) => {
    const copy = table.get(coordinates);
    if (!copy) return full;
    copies.push(copy);
    return '#';
  }).replace(/WriteText\("[^"]*"\);|WriteText\("[^"]*"\+\(string\)w\+"[^"]*"\+\(string\)h\);/g,'');
  const setup = 'intInit=0;intw=0;inth=0;voidInitEffect(){w=GetMatrixWidth();h=GetMatrixHeight();Init=0;if(w==h){' +
    'floatstepXwidth=0.0;floatstepX=(float)h/(float)w;constintY=h/2+h%2;intidx=0;CreatePixelTransposeTable(w*h,w);' +
    'for(inty=0;y<Y;y++){constintStart=(int)stepXwidth;constintEnd=(int)((float)w-stepXwidth);' +
    'for(intx=Start;x<End;x++){colorp=GetPixel(x,y);';
  const render = '}stepXwidth+=stepX;}Init=1;}else{}}voidPreRenderEffect(){}' +
    'voidPostRenderEffect(){if(Init==1)ExecutePixelTranspose(NOCLEAR);}voidMatrixSizeChanged(){ReleasePixelTransposeTable();InitEffect();}';
  if (copies.length && copies.length <= 4 && normalized === setup + '#'.repeat(copies.length) + render) return { op:'squareTranspose', copies };
}

/** Compile the supported straight-line drawing commands once, before saving a material. */
export function compilePixelScript(source: string): Script {
  if (source.length > 32768) throw new Error('宏文本超过 32 KB');
  const code = cleanScript(source);
  const transpose = code.includes('ExecutePixelTranspose') && compileSquareTranspose(code);
  if (transpose) return [transpose];
  if (/\bvoid\s+RenderEffect\s*\(/.test(code) && /\bDrawVector(?:Line|Shape)\s*\(/.test(code) && !/\b(?:SetBpm|ChangeBrightness|ShiftPixelMatrix)\s*\(/.test(code)) {
    compileVectorMacro(source);
    return [{op:'vectors',source}];
  }
  const vertices = compileVertexReveal(code);
  if (vertices) return vertices;
  const drawing = code.replace(/\bvoid\s+(?:InitEffect|PreRenderEffect|MatrixSizeChanged)\s*\(\s*\)\s*\{\s*\}/g, '')
    .replace(/\bvoid\s+MatrixSizeChanged\s*\(\s*\)\s*\{\s*InitEffect\s*\(\s*\)\s*;\s*\}/g, '').trim();
  const body = /^void\s+(?:PostRenderEffect|RenderEffect)\s*\(\s*\)\s*\{([\s\S]*)\}$/.exec(drawing);
  if (!body) {
    const calls = [...new Set(Array.from(drawing.matchAll(/\b([A-Z]\w+)\s*\(/g), match => match[1]!))].filter(name =>
      !['InitEffect','PreRenderEffect','PostRenderEffect','RenderEffect','MatrixSizeChanged'].includes(name));
    throw new Error(calls.length ? '待支持的脚本逻辑涉及 ' + calls.slice(0,6).join('、') : '需要一个 RenderEffect 或 PostRenderEffect 函数');
  }
  const grid = body[1]!.replace(/\s+/g, '');
  const chess = /^for\(int(\w+)=0;\1<GetMatrixHeight\(\);\1\+\+\)\{for\(int(\w+)=0;\2<GetMatrixWidth\(\);\2\+\+\)\{if\(\(\2\+\1\)%2==([01])\)SetPixelGrayscale\(\2,\1\);\}\}$/.exec(grid);
  if (chess) return [{ op: 'grayPattern', parity: chess[3] === '1' ? 1 : 0 }];
  const statements = body[1]!.trim().split(';');
  if (statements.pop()?.trim()) throw new Error('每条指令需要以分号结束');
  const colors = new Map(namedColors), result: Script = [];
  function color(name: string | undefined): number {
    const value = colors.get(name ?? '');
    if (value === undefined) throw new Error('没有定义颜色 ' + name);
    return value;
  }
  function integer(value: string | undefined, max: number): number {
    if (!value || !/^(?:\d+|0x[0-9a-f]+)$/i.test(value) || Number(value) > max) throw new Error('需要 0 至 ' + max + ' 的整数');
    return Number(value);
  }
  for (const [index, raw] of statements.entries()) {
    const line = raw.trim();
    try {
      const declaration = /^(?:const\s+)?color\s+(\w+)\s*=\s*\{([^{}]+)\}$/.exec(line);
      if (declaration) {
        const channels = declaration[2]!.split(',').map(v => integer(v.trim(), 255));
        if (channels.length > 3) throw new Error('此处支持 RGB 三个分量');
        colors.set(declaration[1]!, (channels[0]! << 16) | ((channels[1] ?? 0) << 8) | (channels[2] ?? 0)); continue;
      }
      const call = /^(\w+)\s*\(([^()]*)\)$/.exec(line);
      if (!call) throw new Error('无法识别这条语句');
      const args = call[2]!.trim() ? call[2]!.split(',').map(s => s.trim()) : [];
      const name = call[1];
      if (name === 'LampVectors' && args.length === 1) {
        const bytes=Uint8Array.from(atob(args[0]!), c=>c.charCodeAt(0));
        result.push(pixelScriptSchema.parse([{op:'vectors',source:new TextDecoder('utf-8',{fatal:true}).decode(bytes)}])[0]!);
      } else if (name === 'LampSquareTranspose') {
        result.push(pixelScriptSchema.parse([{op:'squareTranspose',copies:args}])[0]!);
      } else if (name === 'LampVertices' && args.length === 3) {
        const points = args[2]!.split('|').map(row => row.split(':').map(Number));
        result.push(pixelScriptSchema.parse([{op:'vertexReveal',color:color(args[0]),stepMs:Number(args[1]),points}])[0]!);
      } else if (name === 'LampFilter' && args.length === 1) result.push({op:'filter',kind:pixelFilterSchema.parse(args[0])});
      else if (name === 'LampChessGray' && args.length === 1 && ['0','1'].includes(args[0]!)) result.push({op:'grayPattern',parity:args[0] === '1' ? 1 : 0});
      else if (name === 'Clear' && args.length <= 1) result.push({ op: 'clear', color: args.length ? color(args[0]) : 0 });
      else if (name === 'ClearColor' && args.length === 1) result.push({ op: 'clear', color: color(args[0]) });
      else if (name === 'ChangeBrightness' && args.length === 1) result.push({ op: 'brightness', color: color(args[0]) });
      else if (name === 'Dim' && args.length === 1 && /^(?:\d+(?:\.\d*)?|\.\d+)$/.test(args[0]!) && Number(args[0]) <= 1) result.push({ op: 'dim', gain: Number(args[0]) });
      else if (name === 'Grayscale' && !args.length) result.push({ op: 'grayscale' });
      else if (name === 'ColorReplace' && args.length === 2) result.push({ op: 'replace', from: color(args[0]), to: color(args[1]) });
      else if ((name === 'SetPixel' && args.length === 3) || (name === 'SetPixel3D' && args.length === 4)) result.push({
        op: 'pixel', color: color(args[0]), x: integer(args[1], 511), y: integer(args[2], 511),
        ...(args.length === 4 ? { z: integer(args[3], 63) } : {})
      });
      else throw new Error('尚不支持此指令或参数个数有误：' + name);
    } catch (error) { throw new Error('第 ' + (index + 1) + ' 条语句：' + (error instanceof Error ? error.message : String(error))); }
  }
  if (!result.length || result.length > 256 || result.filter(step => step.op !== 'pixel').length > 8) throw new Error('请使用 1–256 条绘图指令；整屏处理最多 8 次');
  return result;
}

export function formatPixelScript(ops: Script): string {
  if (ops.length===1 && ops[0]?.op==='vectors') return ops[0].source;
  const definitions = new Map<number, string>();
  function name(color: number): string {
    let entry = definitions.get(color);
    if (!entry) { entry = 'rgb' + color.toString(16).padStart(6, '0'); definitions.set(color, entry); }
    return entry;
  }
  const lines = ops.map(op => {
    switch (op.op) {
      case 'vectors': return 'LampVectors('+btoa(String.fromCharCode(...new TextEncoder().encode(op.source)))+');';
      case 'squareTranspose': return 'LampSquareTranspose(' + op.copies.join(',') + ');';
      case 'vertexReveal': return 'LampVertices(' + name(op.color) + ',' + op.stepMs + ',' + op.points.map(p=>p.join(':')).join('|') + ');';
      case 'filter': return 'LampFilter(' + op.kind + ');';
      case 'clear': return 'Clear(' + name(op.color) + ');';
      case 'brightness': return 'ChangeBrightness(' + name(op.color) + ');';
      case 'dim': return 'Dim(' + op.gain + ');';
      case 'grayPattern': return ops.length > 1 ? 'LampChessGray(' + op.parity + ');' : 'for(int y=0;y<GetMatrixHeight();y++){for(int x=0;x<GetMatrixWidth();x++){if((x+y)%2==' + op.parity + ') SetPixelGrayscale(x,y);}}';
      case 'grayscale': return 'Grayscale();';
      case 'replace': return 'ColorReplace(' + name(op.from) + ', ' + name(op.to) + ');';
      case 'pixel': return (op.z === undefined ? 'SetPixel(' : 'SetPixel3D(') + [name(op.color), op.x, op.y, ...(op.z === undefined ? [] : [op.z])].join(', ') + ');';
    }
  });
  const declarations = Array.from(definitions, ([rgb, variable]) => 'color ' + variable + ' = {' + [rgb >>> 16, rgb >>> 8 & 255, rgb & 255].join(', ') + '};');
  return ['void PostRenderEffect()', '{', ...[...declarations, ...lines].map(s => '  ' + s), '}'].join('\n');
}

type Filter = Extract<Script[number], {op:'filter'}>['kind'];
const kaleidoMaps = new WeakMap<PixelTrack, Map<number, Uint32Array>>();
const snapshots = new WeakMap<Uint8ClampedArray,Uint8ClampedArray>();
function kaleidoscope(track: PixelTrack, segments: number) {
  let cache = kaleidoMaps.get(track);
  if (!cache) { cache = new Map(); kaleidoMaps.set(track, cache); }
  const previous = cache.get(segments);
  if (previous) return previous;
  const map = new Uint32Array(track.width * track.height);
  const step = 2 * Math.PI / segments, cx = (track.width-1)/2, cy = (track.height-1)/2;
  for (let y = 0; y < track.height; y++) for (let x = 0; x < track.width; x++) {
    const dx = (x-cx)/track.width, dy = (y-cy)/track.height, radius = Math.hypot(dx,dy);
    const theta = (Math.atan2(dy,dx)+2*Math.PI) % step, angle = Math.min(theta,step-theta);
    const sx = Math.max(0,Math.min(track.width-1,Math.round(cx + radius*Math.cos(angle)*track.width)));
    const sy = Math.max(0,Math.min(track.height-1,Math.round(cy + radius*Math.sin(angle)*track.height)));
    map[y*track.width+x] = (sy*track.width+sx)*4;
  }
  cache.set(segments,map);
  return map;
}
const kernels: Record<string,readonly number[]> = {
  blur:[1,1,1,1,1,1,1,1,1], gaussian:[1,2,1,2,4,2,1,2,1], sharpen:[0,-1,0,-1,5,-1,0,-1,0],
  edges:[-1,-1,-1,-1,8,-1,-1,-1,-1], edgeGlow:[-1,-1,-1,-1,9,-1,-1,-1,-1],
  emboss:[-2,-1,0,-1,1,1,0,1,2], embossLight:[-2,-1,0,-1,2,1,0,1,2]
};
function applyFilter(kind: Filter, track: PixelTrack, pixels: Uint8ClampedArray) {
  if (kind === 'brighten') {
    for (let i=0;i<pixels.length;i++) if (i%4!==3) pixels[i] = pixels[i]! * 1.25;
    return;
  }
  let src = snapshots.get(pixels);
  if (!src) { src = new Uint8ClampedArray(pixels.length); snapshots.set(pixels,src); }
  src.set(pixels);
  if (kind.startsWith('kaleido')) {
    const map = kaleidoscope(track,Number(kind.slice(7)));
    for (let i=0;i<map.length;i++) {
      const at = map[i]!;
      for (let c=0;c<3;c++) pixels[i*4+c] = src[at+c]!;
    }
    return;
  }
  const weights = kernels[kind]!, divisor = kind === 'blur' ? 9 : kind === 'gaussian' ? 16 : 1;
  const bias = kind === 'emboss' || kind === 'embossLight' ? 128 : 0;
  for (let y=0;y<track.height;y++) for (let x=0;x<track.width;x++) {
    let red=0, green=0, blue=0;
    for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
      const sx=Math.max(0,Math.min(track.width-1,x+dx)), sy=Math.max(0,Math.min(track.height-1,y+dy));
      const at=(sy*track.width+sx)*4, weight=weights[(dy+1)*3+dx+1]!;
      red+=src[at]!*weight; green+=src[at+1]!*weight; blue+=src[at+2]!*weight;
    }
    const at=(y*track.width+x)*4;
    pixels[at]=bias+red/divisor; pixels[at+1]=bias+green/divisor; pixels[at+2]=bias+blue/divisor;
  }
}

const transposeMaps = new WeakMap<Transpose, Map<number, Int32Array>>();
function transposeSquare(op: Transpose, track: PixelTrack, pixels: Uint8ClampedArray): void {
  const n = track.width;
  if (n !== track.height) return;
  let sizes = transposeMaps.get(op);
  if (!sizes) { sizes = new Map(); transposeMaps.set(op,sizes); }
  let map = sizes.get(n);
  if (!map) {
    map = new Int32Array(n*n).fill(-1);
    for (let y=0; y<Math.ceil(n/2); y++) for (let x=y; x<n-y; x++) {
      const targets = { source:y*n+x, diagonal:x*n+y, opposite:(n-1-y)*n+n-1-x, antiDiagonal:(n-1-x)*n+n-1-y };
      for (const copy of op.copies) map[targets[copy]] = y*n+x;
    }
    sizes.set(n,map);
  }
  let src = snapshots.get(pixels);
  if (!src) { src=new Uint8ClampedArray(pixels.length); snapshots.set(pixels,src); }
  src.set(pixels);
  for (let i=0;i<map.length;i++) {
    const from = map[i]!;
    if (from >= 0) for (let c=0;c<4;c++) pixels[i*4+c] = src[from*4+c]!;
  }
}

export function applyPixelScript(ops: Script, track: PixelTrack, slice: number, pixels: Uint8ClampedArray, elapsed = 0, peaks: readonly number[] = []): void {
  function write(at: number, rgb: number): void {
    pixels[at] = rgb >>> 16; pixels[at + 1] = rgb >>> 8 & 255; pixels[at + 2] = rgb & 255;
  }
  for (const op of ops) {
    if (op.op === 'vectors') { drawVectors(compileVectorMacro(op.source)(new Date(),peaks),track,pixels,slice); continue; }
    if (op.op === 'squareTranspose') { transposeSquare(op, track, pixels); continue; }
    if (op.op === 'vertexReveal') {
      const n = op.points.length, step = (1 + Math.floor(Math.max(0,elapsed) / op.stepMs)) % (2*n+2);
      const count = step <= n ? step : step - (2*n+2);
      const first = count < 0 ? Math.max(0,n+count+1) : 0, end = count < 0 ? n : count;
      for (let k=first;k<end;k++) {
        const [x,y,z]=op.points[k]!;
        if (z===slice && x>=0 && y>=0 && x<track.width && y<track.height) write(4*(y*track.width+x),op.color);
      }
      continue;
    }
    if (op.op === 'filter') { applyFilter(op.kind, track, pixels); continue; }
    if (op.op === 'pixel') {
      if ((op.z ?? 0) === slice && op.x < track.width && op.y < track.height) write(4 * (op.y * track.width + op.x), op.color);
      continue;
    }
    for (let i = 0; i < pixels.length; i += 4) {
      if (op.op === 'clear') write(i, op.color);
      else if (op.op === 'dim' || op.op === 'brightness') {
        for (let c = 0; c < 3; c++) pixels[i + c] = op.op === 'dim' ? pixels[i + c]! * op.gain : pixels[i + c]! + (op.color >>> (16 - c * 8) & 255);
      } else if (op.op === 'replace') {
        if (((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!) === op.from) write(i, op.to);
      } else {
        if (op.op === 'grayPattern' && ((i / 4 % track.width + Math.floor(i / 4 / track.width)) % 2 !== op.parity)) continue;
        const gray = Math.round(0.2126 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.0722 * pixels[i + 2]!);
        pixels[i] = pixels[i + 1] = pixels[i + 2] = gray;
      }
    }
  }
}
