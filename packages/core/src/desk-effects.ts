import type { DeskLook, DeskProfile, DeskAttribute } from '@tb/schema';

export const clampDesk = (v: number) => Math.max(0, Math.min(1, v));
const groups = [
  ['运动', '画圆', '八字', '李萨如', '方形', '扇形', '扫台'],
  ['亮度', '呼吸', '锯齿', '脉冲', '心跳双拍', '三连击'],
  ['颜色', '双色', '火焰', '冰蓝', '彩虹', '日落'],
  ['队形', '左右交替', '两翼对开', '中心汇合', '奇偶追逐', '逐灯亮'],
  ['光束', '扩束', '棱镜', '收束'],
  ['图案', '图案轮', '切割幕', '旋转窗'],
  ['组合', '星河', '风暴', '水波', '螺旋']
] as const;
const variants = ['齐步', '追逐', '逆行', '交错', '半拍', '双速', '镜像', '波浪', '对开'];
export const deskEffects = groups
  .flatMap(([group, ...forms]) =>
    forms.flatMap((form) =>
      variants
        .slice(0, ['画圆', '八字', '李萨如', '心跳双拍', '火焰', '冰蓝', '左右交替', '星河', '螺旋'].includes(form) ? 9 : 8)
        .map((suffix, variant) => ({ group, form, variant, name: form + ' · ' + suffix }))
    )
  )
  .map((item, i) => ({ ...item, id: i + 1 }));

export function deskSupports(profile: DeskProfile, id: number) {
  const fx = deskEffects[id - 1];
  if (!fx) return true;
  const has = (...attributes: DeskAttribute[]) => profile.channels.some((c) => attributes.includes(c.attribute));
  switch (fx.group) {
    case '运动':
      return has('pan', 'tilt');
    case '颜色':
      return has('red', 'green', 'blue');
    case '光束':
      return fx.form === '棱镜' ? has('prism') : has('zoom');
    case '图案':
      return fx.form === '图案轮' ? has('gobo') : has('bladeTop', 'bladeLeft', 'rotation');
    default:
      return has('dimmer', 'red', 'green', 'blue', 'white');
  }
}
const tau = Math.PI * 2;
const fract = (t: number) => t - Math.floor(t);
export function deskValues(look: DeskLook, beat: number, index: number, count: number) {
  const { pan, tilt, brightness, strobe, zoom, prism, gobo, rotation, color, depth } = look;
  const rgb = parseInt(color.slice(1), 16);
  const v = {
    pan,
    tilt,
    brightness,
    strobe,
    zoom,
    prism,
    gobo,
    rotation,
    bladeTop: look.blades[0],
    bladeRight: look.blades[1],
    bladeBottom: look.blades[2],
    bladeLeft: look.blades[3],
    red: (rgb >> 16) / 255,
    green: ((rgb >> 8) & 255) / 255,
    blue: (rgb & 255) / 255
  };
  const fx = deskEffects[look.effect - 1];
  if (!fx) return v;
  const x = index / Math.max(1, count - 1),
    gap = Math.abs(x - 0.5) * 2,
    pair = index % 2;
  const shift = [
    0,
    index / count,
    -index / count,
    pair * 0.5,
    index / count,
    index / count,
    gap * 0.7,
    Math.sin(x * Math.PI) * 0.6,
    1 - gap
  ][fx.variant]!;
  const rate = fx.variant === 4 ? 0.5 : fx.variant === 5 ? 2 : 1;
  const phase = fract((beat * look.speed * rate) / 4 - shift * look.spread);
  const a = phase * tau,
    s = Math.sin(a),
    c = Math.cos(a),
    wave = 0.5 - 0.5 * c;
  const dim = (amount: number) => {
    v.brightness *= 1 - depth + depth * clampDesk(amount);
  };
  const move = (dx: number, dy: number) => {
    v.pan = clampDesk(pan + dx * depth * 0.13);
    v.tilt = clampDesk(tilt + dy * depth * 0.19);
  };
  const tint = (r: number, g: number, b: number) => {
    v.red += depth * (clampDesk(r) - v.red);
    v.green += depth * (clampDesk(g) - v.green);
    v.blue += depth * (clampDesk(b) - v.blue);
  };
  const pulse = (p: number, w: number) => Math.max(0, 1 - Math.abs(phase - p) / w);
  switch (fx.form) {
    case '画圆':
      move(c, s);
      break;
    case '八字':
      move(s, Math.sin(2 * a));
      break;
    case '李萨如':
      move(Math.cos(3 * a), Math.sin(2 * a));
      break;
    case '方形':
      move(Math.max(-1, Math.min(1, s * 1.42)), Math.max(-1, Math.min(1, c * 1.42)));
      break;
    case '扇形':
      move((2 * x - 1) * wave, s * 0.4);
      break;
    case '扫台':
      move(s, 0);
      break;
    case '呼吸':
      dim(wave);
      break;
    case '锯齿':
      dim(1 - phase);
      break;
    case '脉冲':
      dim(phase < 0.3 ? 1 : 0);
      break;
    case '心跳双拍':
      dim(pulse(0.12, 0.12) + 0.76 * pulse(0.37, 0.1));
      break;
    case '三连击':
      dim(pulse(0.1, 0.09) + pulse(0.32, 0.09) + pulse(0.54, 0.09));
      break;
    case '双色':
      tint(v.blue, v.red, v.green);
      v.red += (1 - wave) * ((rgb >> 16) / 255 - v.red);
      v.green += (1 - wave) * (((rgb >> 8) & 255) / 255 - v.green);
      v.blue += (1 - wave) * ((rgb & 255) / 255 - v.blue);
      break;
    case '火焰':
      tint(1, 0.23 + 0.14 * s + 0.1 * Math.sin(5 * a + index), 0.03);
      dim(0.73 + 0.27 * Math.cos(7 * a + index));
      break;
    case '冰蓝':
      tint(0.5 * wave, 0.58 + 0.42 * wave, 1);
      break;
    case '彩虹':
      tint(0.5 + 0.5 * c, 0.5 + 0.5 * Math.cos(a - tau / 3), 0.5 + 0.5 * Math.cos(a + tau / 3));
      break;
    case '日落':
      tint(1, 0.15 + 0.56 * wave, 0.48 * (1 - wave));
      break;
    case '左右交替':
      dim(x < 0.5 === phase < 0.5 ? 1 : 0);
      break;
    case '两翼对开':
      dim(1 - Math.abs(phase - gap) * 3);
      break;
    case '中心汇合':
      dim(1 - Math.abs(1 - phase - gap) * 3);
      break;
    case '奇偶追逐':
      dim((s * (pair ? 1 : -1) + 1) / 2);
      break;
    case '逐灯亮':
      dim(1 - fract(phase - index / count) * 4);
      break;
    case '扩束':
      v.zoom = zoom + (1 - zoom) * depth * wave;
      break;
    case '棱镜':
      v.prism = phase < 0.5 ? depth : 0;
      break;
    case '收束':
      v.zoom *= 1 - depth * phase;
      break;
    case '图案轮':
      v.gobo = (Math.floor(phase * 8) / 7) * depth;
      break;
    case '切割幕':
      v.bladeLeft = v.bladeRight = wave * 0.5 * depth;
      break;
    case '旋转窗':
      v.rotation = phase;
      v.bladeLeft = v.bladeTop = v.bladeRight = v.bladeBottom = 0.32 * depth;
      break;
    case '星河':
      dim(Math.pow(Math.abs(Math.cos(a + index * 2.7)), 8));
      tint(0.45, 0.6, 1);
      break;
    case '风暴':
      move(s, c);
      dim(Math.pow(wave, 4));
      tint(0.88, 0.92, 1);
      break;
    case '水波':
      move(0.6 * s, 0.6 * c);
      dim(0.45 + 0.55 * wave);
      tint(0.06, 0.4 + 0.45 * wave, 1);
      break;
    case '螺旋':
      move(phase * c, phase * s);
      v.zoom = zoom * (1 - depth * phase);
      break;
  }
  return v;
}
export type DeskValues = ReturnType<typeof deskValues>;
