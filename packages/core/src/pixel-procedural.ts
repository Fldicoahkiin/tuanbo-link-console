import type { PixelPaint, ProceduralEffect } from '@tb/schema';

const tau = 2 * Math.PI;
const fraction = (n: number) => n - Math.floor(n);
const unit = (n: number) => Math.max(0, Math.min(1, n));
function hash(x: number, y: number): number {
  const n = Math.imul(x + 1, 374761393) + Math.imul(y + 1, 668265263);
  return (Math.imul(n ^ (n >>> 13), 1274126177) >>> 0) / 4294967296;
}
function noise(x: number, y: number): number {
  const ix = Math.floor(x), iy = Math.floor(y);
  let dx = x - ix, dy = y - iy;
  dx *= dx * (3 - 2 * dx); dy *= dy * (3 - 2 * dy);
  const a = hash(ix, iy), b = hash(ix, iy + 1);
  return (a + dx * (hash(ix + 1, iy) - a)) * (1 - dy) + (b + dx * (hash(ix + 1, iy + 1) - b)) * dy;
}

export function proceduralValue(effect: ProceduralEffect, x: number, y: number, phase: number, repeat: number, figure?: PixelPaint['figure']): number {
  const t = phase * tau, u = x * repeat, v = y * repeat;
  switch (effect) {
    case 'levelSimulator': return unit(1 - (0.65 * (1 + Math.sin(5*t + 2*Math.sin(t))) / 2 + 0.35 * noise(3+2*Math.cos(t),2+Math.sin(t))));
    case 'fillDrops': {
      const row = Math.floor(v*6), col = Math.floor(u*8);
      const distance = Math.hypot(fraction(u*8)-0.5,fraction(v*6)-0.5);
      return distance < unit(phase*2-hash(col,row))*0.72 ? 0 : 1;
    }
    case 'colorCycle': return fraction(phase * repeat);
    case 'clouds': return 0.65 * noise(u * 4 + Math.cos(t), v * 3 + Math.sin(t)) + 0.35 * noise(u * 9 - Math.sin(t), v * 8);
    case 'flames': return unit((1 - y) * 1.4 + 1.4 * noise(u * 9 + Math.sin(t), v * 5 + Math.cos(t)) - 0.7);
    case 'noise': return hash(Math.floor(u * 120), Math.floor(v * 120) + Math.floor(phase * 24));
    case 'water': return (2 + Math.sin(tau * (u * 3 + phase) + 2 * Math.sin(tau * v)) + Math.cos(tau * (v * 5 - phase) + Math.sin(tau * u))) / 4;
    case 'fluid': return (1 + Math.sin(u * 10 + 3 * Math.sin(v * 5 + t + Math.sin(u * 5 - t)))) / 2;
    case 'cells': {
      const cx = Math.floor(u * 5), cy = Math.floor(v * 5);
      let d = 2;
      for (let j = cy - 1; j <= cy + 1; j++) for (let i = cx - 1; i <= cx + 1; i++) {
        const dx = u * 5 - i - 0.5 - 0.4 * Math.sin(t + tau * hash(i, j));
        const dy = v * 5 - j - 0.5 - 0.4 * Math.cos(t + tau * hash(j, i));
        d = Math.min(d, dx * dx + dy * dy);
      }
      return unit(d);
    }
    case 'metaballs': case 'swarm': {
      let field = 0;
      const n = effect === 'swarm' ? 7 : 3;
      for (let i = 0; i < n; i++) {
        const dx = fraction(u) - 0.5 - 0.38 * Math.sin(t * (1 + i % 3) + i * 2.4);
        const dy = fraction(v) - 0.5 - 0.38 * Math.cos(t * (1 + i % 2) + i * 1.7);
        field += (effect === 'swarm' ? 0.001 : 0.014) / (0.001 + dx * dx + dy * dy);
      }
      return unit(1 - field);
    }
    case 'drops': case 'explosions': {
      const cellX = Math.floor(u * 3), cellY = Math.floor(v * 3);
      const age = fraction(phase + hash(cellX, cellY));
      const dx = fraction(u * 3) - 0.5, dy = fraction(v * 3) - 0.5;
      const d = Math.hypot(dx, dy);
      const ring = unit(1 - Math.abs(d - age * 0.7) * 14) * (1 - age);
      return 1 - ring * (effect === 'drops' ? 1 : Math.cos(6 * Math.atan2(dy, dx)) ** 2);
    }
    case 'starfield': {
      const dx = u - repeat / 2, dy = v - repeat / 2, a = Math.atan2(dy, dx);
      return 1 - unit(1 - 12 * fraction(Math.hypot(dx, dy) * 3 - phase + hash(Math.floor(a * 34), 0))) * Math.cos(a * 90) ** 12;
    }
    case 'bounce': return unit((Math.hypot(fraction(u) - (0.5 + 0.38 * Math.sin(t)), fraction(v) - (0.85 - 0.7 * Math.abs(Math.sin(t)))) - 0.08) * 16);
    case 'bars': return y < 0.15 + 0.7 * Math.abs(Math.sin(t + Math.floor(u * 10) * 0.64)) ? 1 : 0;
    case 'snakeFill': { const row = Math.floor(v * 12); return ((row + (row % 2 ? 1 - fraction(u) : fraction(u))) / (12 * repeat) <= phase) ? 0 : 1; }
    case 'randomFill': return hash(Math.floor(u * 24), Math.floor(v * 24)) < phase ? 0 : 1;
    case 'tubes': return (1 + Math.cos(tau * u * 5 + Math.sin(tau * v + t) * 2 - t)) / 2;
    case 'splitShapes': return unit((Math.abs(Math.abs(fraction(u) - 0.5) - 0.32 * Math.abs(Math.sin(t))) + Math.abs(fraction(v) - 0.5) - 0.16) * 12);
    case 'rotateShape': { const dx = fraction(u) - 0.5, dy = fraction(v) - 0.5; return unit((Math.max(Math.abs(dx * Math.cos(t) - dy * Math.sin(t)), Math.abs(dx * Math.sin(t) + dy * Math.cos(t))) - 0.25) * 16); }
    case 'simpleShape': case 'shapeField': {
      const tiled = effect === 'shapeField';
      const dx = Math.abs((tiled ? fraction(u * 3 + phase) : x) - (figure?.cx ?? 0.5)) * 2 / (figure?.width ?? 0.6);
      const dy = ((tiled ? fraction(v * 3) : y) - (figure?.cy ?? 0.5)) * 2 / (figure?.height ?? 0.6);
      let d: number;
      switch (figure?.shape ?? 'rectangle') {
        case 'ellipse': d = Math.hypot(dx,dy); break;
        case 'diamond': d = dx + Math.abs(dy); break;
        case 'triangle': d = Math.max(2 * dx - dy,dy); break;
        case 'rectangle': d = Math.max(dx,Math.abs(dy)); break;
      }
      return d <= 1 && (!figure?.outline || d >= 0.78) ? 0 : 1;
    }
    case 'graph': return unit(Math.abs(fraction(v) - (0.5 + 0.35 * Math.sin(tau * u * 2 - t))) * 16);
  }
}

const ramps = new WeakMap<NonNullable<PixelPaint['palette']>, Uint8Array>();
export function paintRamp(stops: NonNullable<PixelPaint['palette']>): Uint8Array {
  const cached = ramps.get(stops);
  if (cached) return cached;
  const ramp = new Uint8Array(256 * 4);
  let j = 0;
  for (let i = 0; i < 256; i++) {
    const at = i / 255;
    while (j + 1 < stops.length && stops[j + 1]!.position <= at) j++;
    const a = stops[j]!, b = stops[j + 1] ?? a;
    const f = a.fade && b.position > a.position ? unit((at - a.position) / (b.position - a.position)) : 0;
    const first = parseInt(a.color.slice(1), 16), second = parseInt(b.color.slice(1), 16);
    ramp[i * 4 + 3] = Math.round(255 * ((a.coverage ?? 1) * (1 - f) + (b.coverage ?? 1) * f));
    for (let c = 0; c < 3; c++) {
      const shift = 16 - c * 8;
      ramp[i * 4 + c] = Math.round((first >>> shift & 255) * (1 - f) + (second >>> shift & 255) * f);
    }
  }
  ramps.set(stops, ramp); return ramp;
}

const codes = Object.fromEntries(Array.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', (ch, index) =>
  [ch, '.- -... -.-. -.. . ..-. --. .... .. .--- -.- .-.. -- -. --- .--. --.- .-. ... - ..- ...- .-- -..- -.-- --.. ----- .---- ..--- ...-- ....- ..... -.... --... ---.. ----.'.split(' ')[index]!]));

function signalBeats(text: string) {
  const marks: { start: number; length: number }[] = [];
  let end = 0;
  for (const [wordIndex, word] of text.toUpperCase().trim().split(/ +/).entries()) {
    if (wordIndex > 0) end += 2;
    for (const ch of word) for (const pulse of codes[ch] ?? '') {
      const length = pulse === '-' ? 2 : 1;
      marks.push({ start: end, length });
      end += length + 1;
    }
  }
  return { marks, end: end + 2 };
}
const signals = new Map<string, ReturnType<typeof signalBeats>>();

export function morseFrame(paint: PixelPaint, elapsed: number) {
  const text = paint.signal?.text ?? 'MADRIX';
  let sequence = signals.get(text);
  if (!sequence) {
    sequence = signalBeats(text);
    if (signals.size >= 64) signals.delete(signals.keys().next().value!);
    signals.set(text, sequence);
  }
  const beats = Math.max(0, elapsed) / paint.periodMs;
  const cycle = Math.floor(beats / sequence.end);
  const time = (paint.reverse ? sequence.end - beats % sequence.end : beats) % sequence.end;
  const mark = sequence.marks.find(m => time >= m.start && time < m.start + m.length);
  let gain = 0;
  if (mark && (paint.signal?.loop !== false || cycle === 0)) {
    const phase = (time - mark.start) / mark.length;
    const rise = paint.signal?.fadeIn ?? 0.5, fall = paint.signal?.fadeOut ?? 0.5;
    gain = Math.min(1, rise ? phase / rise : 1, fall ? (1 - phase) / fall : 1);
  }
  const palette = paint.palette;
  return { gain, position: palette ? palette[cycle % palette.length]!.position : 0 };
}

export function triggerFrame(paint: PixelPaint, elapsed: number) {
  const sequence = paint.triggers;
  if (!sequence?.hits.length) {
    return paint.entryHitMs !== undefined && elapsed >= paint.entryHitMs
      ? {x:0.05,color:0,age:(elapsed-paint.entryHitMs)/paint.periodMs} : undefined;
  }
  if (elapsed < 0) return undefined;
  const time = elapsed % sequence.lengthMs;
  let low = 0, high = sequence.hits.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (sequence.hits[mid]!.atMs <= time) low = mid + 1; else high = mid;
  }
  const hit = sequence.hits[low - 1];
  if (!hit) return undefined;
  return { x: (hit.pad + 0.5) / 10, color: hit.pad / 9, age: (time - hit.atMs) / paint.periodMs };
}
type Hit = NonNullable<ReturnType<typeof triggerFrame>>;
export function triggerIntensity(effect: PixelPaint['effect'], x: number, y: number, hit: Hit): number {
  if (effect === 'triggerColor') return 1;
  if (hit.age >= 1) return 0;
  const age = hit.age, dx = x - hit.x, dy = y - 0.5, radius = Math.hypot(dx,dy);
  const fade = 1 - age;
  switch (effect) {
    case 'triggerFlash': return fade;
    case 'triggerDrop': return fade * unit(1 - Math.abs(radius - age * 0.65) * 18);
    case 'triggerWater': return fade * (0.5 + 0.5 * Math.cos((radius * 3 - age) * tau)) ** 5;
    case 'triggerTube': return fade * (0.5 + 0.5 * Math.cos((dx * 5 + dy - age) * tau)) ** 3;
    case 'triggerShape': return Math.max(Math.abs(dx),Math.abs(dy)) <= 0.2 * fade ? fade : 0;
    case 'triggerSplit': return fade * unit(1 - (Math.abs(Math.abs(dx) - age * 0.45) + Math.abs(dy)) * 8);
    case 'triggerBlast': return fade * unit(1 - Math.abs(radius - age * 0.6) * 12) * Math.cos(8 * Math.atan2(dy,dx)) ** 2;
    case 'triggerFluid': return fade * (1-proceduralValue('fluid',x-hit.x+0.5,y,age,1));
    default: return 0;
  }
}
