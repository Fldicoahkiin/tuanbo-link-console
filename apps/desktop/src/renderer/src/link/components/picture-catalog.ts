import {
  Activity, Aperture, ArrowDown, ArrowDownToLine, ArrowLeft, ArrowRight, ArrowRightLeft, ArrowUp, Axis3D,
  Blend, ChevronsDownUp, ChevronsLeftRight, ChevronsRightLeft, ChevronsUp, Columns2, Columns3, Contrast, Eclipse,
  Film, Flower2, GalleryHorizontalEnd, GalleryVerticalEnd, Grid2X2, Grid3X3, HeartPulse, Maximize, Maximize2,
  Minimize, Moon, MoonStar, MoveHorizontal, MoveVertical, Orbit, Rainbow, RotateCcw, RotateCw,
  Rows2, Rows3, Scan, ScanLine, Snowflake, Sparkles, Sun, SunMedium, Sunset,
  Tv, Vibrate, Waves, Zap, ZoomIn, ZoomOut, type LucideIcon
} from 'lucide-react';
import type { ClipEffect } from '@tb/core/link';
import { isClipTransition } from '@tb/schema';

const legacy = {
  close: '特写', inset: '画中画', mirror: '左右镜像', flip: '上下翻转', wide: '宽银幕', haze: '半透明',
  turn: '右转 90°', reset: '原始画面'
};
type Choice = Exclude<ClipEffect, keyof typeof legacy>;
export const catalog = {
  iris: ['开合', '上下开幕', ScanLine, '从中间向上下展开'],
  irisClose: ['开合', '上下关幕', ChevronsDownUp, '上下向中间合拢，最后完全收起画面'],
  curtainOpen: ['开合', '左右开幕', ChevronsLeftRight, '从中间向两侧拉开'],
  curtainClose: ['开合', '左右关幕', ChevronsRightLeft, '从左右两侧合到中线'],
  boxOpen: ['开合', '方框开幕', Maximize, '从中心的小窗口展开全画面'],
  boxClose: ['开合', '方框关幕', Minimize, '四边向中心收拢，露出下层'],
  tripleRows: ['分屏', '上下三分屏', Rows3, '取中间横条，同步排成上中下三屏'],
  tripleColumns: ['分屏', '左右三分屏', Columns3, '取中间竖条，同步排成左中右三屏'],
  doubleRows: ['分屏', '上下双屏', Rows2, '取中间横条，上下两屏同步'],
  doubleColumns: ['分屏', '左右双屏', Columns2, '取中间竖条，左右两屏同步'],
  quad: ['分屏', '四宫格', Grid2X2, '完整画面缩小，平铺成两行两列'],
  nine: ['分屏', '九宫格', Grid3X3, '完整画面缩小，平铺成三行三列'],
  mono: ['调色', '黑白', Contrast, '去掉颜色，保留明暗层次'],
  noir: ['调色', '高反差黑白', Eclipse, '黑白画面压暗阴影，突出轮廓'],
  toMono: ['调色', '渐变黑白', MoonStar, '从原色逐渐转成黑白'],
  toColor: ['调色', '黑白回彩', Rainbow, '从黑白逐渐恢复原色'],
  sepia: ['调色', '怀旧棕', Film, '低饱和暖色，像旧照片'],
  ice: ['调色', '冰蓝', Snowflake, '压低饱和度，增强冷色对比'],
  rose: ['调色', '玫瑰粉', Flower2, '柔和粉调，提亮中间色'],
  sunset: ['调色', '暖阳', Sunset, '增加橙红色和饱和度'],
  faded: ['调色', '褪色胶片', Aperture, '提亮暗部，压低对比和饱和度'],
  impact: ['冲击', '冲击推近', Zap, '瞬间推近，再回弹一次'],
  shake: ['冲击', '震屏', Vibrate, '快速震动，幅度逐渐减弱'],
  heartbeat: ['冲击', '心跳双拍', HeartPulse, '模拟心跳，连续三组双拍推近'],
  glitch: ['冲击', '故障错位', Activity, '画面不规则跳动错位，再逐渐稳定'],
  stomp: ['冲击', '重拍下震', ArrowDownToLine, '连续四次下沉回弹，适合落脚卡点'],
  snap: ['冲击', '左右甩镜', ArrowRightLeft, '连续四次左右交替甩镜，每次回到中心'],
  flash: ['光影', '闪白', Sun, '瞬间提亮，逐渐恢复原画面'],
  blackout: ['光影', '闪黑', Moon, '瞬间压暗，逐渐恢复原画面'],
  warmFlash: ['光影', '金色闪光', SunMedium, '金色强光从亮到暗，逐渐恢复原色'],
  coldFlash: ['光影', '冰蓝闪光', Sparkles, '冷蓝强光逐渐消退'],
  neon: ['光影', '霓虹变色', Orbit, '色相来回流动，逐渐恢复原色'],
  push: ['运镜', '缓慢推近', ZoomIn, '镜头平滑推近，适合接特写'],
  pull: ['运镜', '缓慢拉远', ZoomOut, '从特写慢慢退回原景'],
  orbit: ['运镜', '环绕摇镜', Orbit, '轻推镜头，绕中心平移一圈'],
  tilt: ['运镜', '节奏倾斜', Axis3D, '一左一右交替倾斜，最后回正'],
  breathe: ['运镜', '呼吸律动', Maximize2, '两次平滑推近和拉远'],
  sway: ['运镜', '左右摇镜', Waves, '镜头左右摇摆，带轻微倾斜'],
  spin: ['运镜', '旋转落定', RotateCw, '旋转并缩回原位'],
  bounce: ['运镜', '弹跳入场', ChevronsUp, '从下方弹入，回弹后落定'],
  cutFade: ['光影', '淡出淡入', Blend, '前段逐渐透明，后段逐渐显现'],
  cutMono: ['光影', '黑白切换', Contrast, '切点前褪成高反差黑白，切点后恢复原色'],
  cutWhite: ['光影', '交错闪白', Sun, '切点提亮到白色'],
  cutBlack: ['光影', '瞬间闪黑', Moon, '切点压暗到黑色'],
  cutWarm: ['光影', '暖光切换', Sunset, '金色亮光衔接两段'],
  cutCold: ['光影', '冷光切换', Snowflake, '冰蓝亮光衔接两段'],
  cutNeon: ['光影', '霓虹换色', Rainbow, '切点两侧向不同方向变色'],
  cutShutter: ['开合', '竖向拉幕', GalleryVerticalEnd, '上下关幕后从中间重新展开'],
  cutCurtain: ['开合', '横向拉幕', GalleryHorizontalEnd, '左右关幕后从中间重新展开'],
  cutBox: ['开合', '方框开合', Scan, '四边向中心收起再打开'],
  cutTV: ['开合', '电视关机', Tv, '画面褪色收成一条亮线，再从中心展开'],
  cutFoldX: ['开合', '左右压缩', ChevronsRightLeft, '缩成竖条再向左右展开'],
  cutFoldY: ['开合', '上下压缩', ChevronsDownUp, '缩成横条再向上下展开'],
  cutPunch: ['冲击', '闪光冲击', Zap, '推近到亮光中，下一段从亮光中拉远'],
  cutZoom: ['冲击', '快速推近', ZoomIn, '在切点放大，再迅速回到原景'],
  cutPull: ['冲击', '快速拉远', ZoomOut, '在切点缩小，再迅速恢复大小'],
  cutGlitch: ['冲击', '故障转场', Activity, '快速错位，叠加对比和变色'],
  cutShake: ['冲击', '震动切换', Vibrate, '带倾斜的快速左右震动'],
  cutSplit: ['冲击', '三分屏切换', Rows3, '上下三分屏推近错位，切换后恢复单屏'],
  cutWhip: ['运镜', '横向甩镜', MoveHorizontal, '推近并横甩，下一镜从对侧接入'],
  cutLift: ['运镜', '上甩转场', MoveVertical, '镜头向上甩出，下一镜从下方接入'],
  cutSpin: ['运镜', '旋转切换', RotateCw, '旋转四分之一圈切入下一段'],
  cutRoll: ['运镜', '翻转一周', RotateCcw, '两段各转半圈，合成一周'],
  cutBounce: ['运镜', '弹跳切换', ChevronsUp, '上下弹动，越过切点后回弹'],
  cutStretch: ['运镜', '横向拉伸', MoveHorizontal, '左右拉长后恢复比例'],
  cutTall: ['运镜', '纵向拉伸', MoveVertical, '上下拉长后恢复比例'],
  cutLeft: ['推屏', '向左推屏', ArrowLeft, '前段向左退出，后段从右侧进入'],
  cutRight: ['推屏', '向右推屏', ArrowRight, '前段向右退出，后段从左侧进入'],
  cutUp: ['推屏', '向上推屏', ArrowUp, '前段向上退出，后段从下方进入'],
  cutDown: ['推屏', '向下推屏', ArrowDown, '前段向下退出，后段从上方进入']
} satisfies Record<Choice, [group: string, name: string, icon: LucideIcon, help: string]>;

export function isChoice(kind: string): kind is Choice { return Object.hasOwn(catalog, kind); }
export function effectName(kind: ClipEffect) { return isChoice(kind) ? catalog[kind][1] : legacy[kind]; }

const kinds = Object.keys(catalog).filter(isChoice);
export const effects = kinds.filter(kind => !isClipTransition(kind));
export const cuts = kinds.filter(isClipTransition);
