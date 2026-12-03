import type { PixelCue, PixelTrack } from '@tb/schema';

type Script = NonNullable<PixelCue['script']>;
const namedColors = new Map(Object.entries({ BLACK: 0, WHITE: 0xffffff, RED: 0xff0000, GREEN: 0x00ff00, BLUE: 0x0000ff,
  YELLOW: 0xffff00, CYAN: 0x00ffff, MAGENTA: 0xff00ff }));

/** Compile the supported straight-line drawing commands once, before saving a material. */
export function compilePixelScript(source: string): Script {
  if (source.length > 32768) throw new Error('宏文本超过 32 KB');
  const code = source.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\r\n]*/g, ' ')
    .replace(/^\s*@(?:scriptname|author|version|description)\s*=\s*"[^"\r\n]*"\s*;/gm, '').trim();
  const body = /^void\s+(?:PostRenderEffect|RenderEffect)\s*\(\s*\)\s*\{([\s\S]*)\}$/.exec(code);
  if (!body) throw new Error('需要一个 RenderEffect 或 PostRenderEffect 函数');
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
      if (name === 'Clear' && args.length <= 1) result.push({ op: 'clear', color: args.length ? color(args[0]) : 0 });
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
  const definitions = new Map<number, string>();
  function name(color: number): string {
    let entry = definitions.get(color);
    if (!entry) { entry = 'rgb' + color.toString(16).padStart(6, '0'); definitions.set(color, entry); }
    return entry;
  }
  const lines = ops.map(op => {
    switch (op.op) {
      case 'clear': return 'Clear(' + name(op.color) + ');';
      case 'grayscale': return 'Grayscale();';
      case 'replace': return 'ColorReplace(' + name(op.from) + ', ' + name(op.to) + ');';
      case 'pixel': return (op.z === undefined ? 'SetPixel(' : 'SetPixel3D(') + [name(op.color), op.x, op.y, ...(op.z === undefined ? [] : [op.z])].join(', ') + ');';
    }
  });
  const declarations = Array.from(definitions, ([rgb, variable]) => 'color ' + variable + ' = {' + [rgb >>> 16, rgb >>> 8 & 255, rgb & 255].join(', ') + '};');
  return ['void PostRenderEffect()', '{', ...[...declarations, ...lines].map(s => '  ' + s), '}'].join('\n');
}

export function applyPixelScript(ops: Script, track: PixelTrack, slice: number, pixels: Uint8ClampedArray): void {
  function write(at: number, rgb: number): void {
    pixels[at] = rgb >>> 16; pixels[at + 1] = rgb >>> 8 & 255; pixels[at + 2] = rgb & 255;
  }
  for (const op of ops) {
    if (op.op === 'pixel') {
      if ((op.z ?? 0) === slice && op.x < track.width && op.y < track.height) write(4 * (op.y * track.width + op.x), op.color);
      continue;
    }
    for (let i = 0; i < pixels.length; i += 4) {
      if (op.op === 'clear') write(i, op.color);
      else if (op.op === 'replace') {
        if (((pixels[i]! << 16) | (pixels[i + 1]! << 8) | pixels[i + 2]!) === op.from) write(i, op.to);
      } else {
        const gray = Math.round(0.2126 * pixels[i]! + 0.7152 * pixels[i + 1]! + 0.0722 * pixels[i + 2]!);
        pixels[i] = pixels[i + 1] = pixels[i + 2] = gray;
      }
    }
  }
}
