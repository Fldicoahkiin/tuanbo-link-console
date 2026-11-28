import { musicLookSchema, type MusicLook, type StageFixture, type StageInventory } from '@tb/schema';
import { fixturePath, apronMarks, markChannels, stripClearsCamera, type RowLamp } from './music-stage-shapes';

type Role = 'beam' | 'snake' | 'pixel' | 'floor' | 'face' | 'bed';
type Lamp = RowLamp & { id: number; role: Role; rowIndex:number };
type RGB = readonly [number, number, number];
const palettes: readonly (readonly [RGB, RGB])[] = [
  [[10, 70, 100], [28, 16, 88]], [[100, 46, 7], [94, 17, 28]], [[18, 90, 80], [12, 35, 100]],
  [[70, 20, 100], [100, 28, 50]], [[92, 96, 100], [100, 62, 15]],
];
export const musicLooks = musicLookSchema.options;
const forms: Record<MusicLook, readonly string[]> = {
  平行光幕: ['齐移','窄斜幕','齐展','反向双层','宽斜幕'],
  扇面开合: ['束心开扇','窄扇','展翼','反向双扇','满扇'],
  剪刀交叉: ['双 X','邻列剪刀','宽交叉','错层剪刀','深交叉'],
  菱形框架: ['窄菱框','内框','中框','叠框','宽菱框'],
  纵深光廊: ['双框推进','近层先行','层间回声','反向推拉','前后交替'],
  圆环绕行: ['同向圆','镜像椭圆','宽椭圆','双层反转','外环'],
  双轴八字: ['正八字','镜像八字','宽八字','双层反转','外翼八字'],
  成排光浪: ['两翼向内','中心向外','顶地接力','奇偶接力','单向贯穿'],
};
const accents = ['窄幅','标准','错层','宽幅'] as const;
const snakeStudies = new Map([[402,'响尾蛇·双排推幕'],[702,'响尾蛇·两翼汇流'],[706,'响尾蛇·镜像跑珠'],[710,'响尾蛇·顶地对答']]);
export function musicCue(look: MusicLook, cue: number) {
  if (!Number.isInteger(cue) || cue < 1 || cue > 100) throw new Error('Cue 编号应为 1 至 100。');
  const group = Math.floor((cue - 1) / 20), form = Math.floor((cue - 1) % 20 / 4), accent = (cue - 1) % 4;
  const sample = cue === 1 ? ({ 平行光幕:'四束平移', 剪刀交叉:'四束双 X', 双轴八字:'单束八字', 成排光浪:'白光双扇' } as Partial<Record<MusicLook,string>>)[look] : undefined;
  const number = musicLooks.indexOf(look) * 100 + cue;
  return { cue, group, form, accent, number,
    name: sample ?? snakeStudies.get(number) ?? forms[look][form] + '·' + accents[accent] };
}
function fixtureRole(f: StageFixture): Role {
  const name = f.type + ' ' + f.name;
  if (/rattlesnake|响尾蛇|811-A407/i.test(name)) return 'snake';
  if (/pixel|1060|dotline|像素/i.test(name)) return 'pixel';
  if (/TB5|地排/i.test(name)) return 'floor';
  if (/660c|CCT|面光|柔光/i.test(name)) return 'face';
  if (/spot|beam|光束|800W/i.test(name)) return 'beam';
  return 'bed';
}
export function musicRig(inventory: StageInventory) {
  // Rows share phase by their actual left/right columns. Each instrument is visited once, even in overlapping Groups.
  const rows: { role: Role; y: number; z: number; fixtures: StageFixture[] }[] = [];
  const lamps: Lamp[] = [];
  for (const f of [...inventory.fixtures].sort((a, b) => (a.position?.y ?? 0) - (b.position?.y ?? 0) || a.id - b.id)) {
    // On this rig the three front profiles and overhead profile belong to the operator.
    if (f.id >= 98 && f.id <= 101) continue;
    if (!f.dimmerInstances?.length || !f.patches.some(p => Number(p) > 0) || (f.position && f.position.z < 0)) continue;
    const role = fixtureRole(f);
    if (!f.position || role === 'bed' || role === 'face') {
      lamps.push({ id: f.id, role: role === 'face' ? 'face' : 'bed', rowIndex:-1, ring: 0, x: 0, pair: 0, column: 0, columns: 0, partnerDelta: 0, low: false });
      continue;
    }
    const { y, z } = f.position;
    let row = rows.find(r => r.role === role && Math.abs(r.y - y) <= 0.3 && Math.abs(r.z - z) <= 0.3);
    if (!row) { row = { role, y, z, fixtures: [] }; rows.push(row); }
    row.fixtures.push(f);
  }
  for (const [rowIndex,row] of rows.entries()) {
    const columns: StageFixture[][] = [];
    for (const f of row.fixtures.sort((a, b) => a.position!.x - b.position!.x)) {
      const last = columns.at(-1);
      if (last && f.position!.x - last[0]!.position!.x <= 0.05) last.push(f);
      else columns.push([f]);
    }
    columns.forEach((col, i) => {
      const x = columns.length === 1 ? 0 : (2 * i - (columns.length - 1)) / (columns.length - 1);
      const mate = columns[i % 2 ? i - 1 : i + 1];
      const partnerDelta = mate ? mate[0]!.position!.x - col[0]!.position!.x : 0;
      for (const f of col) lamps.push({ id: f.id, role: row.role, rowIndex, column: i, columns: columns.length, partnerDelta, x, ring: Math.abs(x), pair: Math.floor(Math.abs(i - (columns.length - 1) / 2)), low: row.z < 2 });
    });
  }
  return lamps;
}
type CueShape = ReturnType<typeof musicCue>;
const wave = (t: number) => (1 - Math.cos(Math.PI * 2 * t)) / 2;
export function musicApronPresets(inventory: StageInventory) {
  const ids = new Set(musicRig(inventory).map(lamp => lamp.id));
  return apronMarks.map(mark => ({ name: mark.name, channels: inventory.fixtures
    .filter(fixture => ids.has(fixture.id)).flatMap(fixture => markChannels(fixture, mark.x)) }));
}

function level(look: MusicLook, cue: CueShape, lamp: Lamp, phase: number, featured: Set<number>) {
  const beam = lamp.role === 'beam';
  const doubleDeck = look === '菱形框架' || look === '纵深光廊';
  const waveLook = look === '成排光浪';
  if (cue.group === 0 && !featured.has(lamp.id)) return 0;
  if (cue.group === 1 && lamp.low && !doubleDeck) return 0;
  if (cue.group === 2 && !lamp.low && !doubleDeck) return 0;
  if (cue.group === 3 && (look === '剪刀交叉' ? Math.floor(lamp.column / 2) : lamp.pair) % 2 !== Number(lamp.low)) return 0;
  if (look === '剪刀交叉' && !lamp.partnerDelta) return 0;
  const strength = cue.group === 0 ? 76 : beam ? 82 : lamp.role === 'floor' ? 45 : 18;
  if (waveLook) {
    const rowPhase = [lamp.ring, -lamp.ring, 0, (lamp.column % 2) * 0.5, lamp.x / 2][cue.form]!;
    const travel = [0.54, 0.40, 0.66, 0.82][cue.accent]!;
    const deckPhase = lamp.low ? (cue.form === 2 ? 0.5 : 0.38) : 0;
    const peak = beam ? 100 : lamp.role === 'snake' && cue.group === 0 ? 80 : lamp.role === 'floor' ? 32 : 24;
    return Math.round(peak * wave(phase + rowPhase * travel - deckPhase));
  }
  const deckWeight = doubleDeck && ((cue.group === 1 && lamp.low) || (cue.group === 2 && !lamp.low)) ? 0.40 : 1;
  return Math.round((strength + cue.accent * 2) * deckWeight);
}

function featuredLamps(lamps: Lamp[], look: MusicLook) {
  const beams = lamps.filter(l => l.role === 'beam');
  const sort = (a: Lamp, b: Lamp) => a.column - b.column;
  const top = beams.filter(l => !l.low).sort(sort), bottom = beams.filter(l => l.low).sort(sort);
  const row = top.length ? top : bottom;
  if (look === '成排光浪') return new Set((beams.length ? beams : lamps.filter(l => l.role === 'snake' || l.role === 'pixel')).map(l => l.id));
  if (look === '双轴八字' || look === '圆环绕行') return new Set(row.slice(Math.floor(row.length / 2), Math.floor(row.length / 2) + 1).map(l => l.id));
  // Use complete physically adjacent pairs, including for the two-X sample.
  const start = Math.max(0, 2 * Math.round((row.length - 4) / 4));
  const four = row.slice(start, start + 4);
  if (look === '菱形框架') {
    // One shaft on either side of the centre above and below draws one outline.
    const innerPair = (deck: Lamp[]) => [deck.filter(l => l.x < 0).at(-1), deck.find(l => l.x > 0)]
      .flatMap(l => l ? [l.id] : []);
    return new Set([...innerPair(row), ...innerPair(bottom)]);
  }
  if (look === '扇面开合' || look === '纵深光廊') {
    const bands = (deck: Lamp[], fractions: number[]) =>
      fractions.flatMap(f => deck.length ? [deck[Math.round(f * (deck.length - 1))]!.id] : []);
    return new Set(look === '扇面开合' ? bands(row,[0,0.25,0.5,0.75,1])
      : [...bands(row,[0,0.32,0.68,1]), ...bands(bottom,[0.22,0.78])]);
  }
  return new Set(four.map(l => l.id));
}

export function compileMusicLook(inventory: StageInventory, look: MusicLook, bpm: number, number: number) {
  const lamps = musicRig(inventory), cue = musicCue(look, number), count = 24;
  const fixtures = new Map(inventory.fixtures.map(f => [f.id,f]));
  const positions = new Map(inventory.presets.map(p => [p.name, p.channels ?? []]));
  const paths = lamps.map(l => fixturePath(fixtures.get(l.id)!, l, look, cue, count, positions, inventory.frontCamera));
  const certified = lamps.filter((_,j)=>paths[j]);
  const study = snakeStudies.has(cue.number);
  // The top line sits inside the wider floor line. Leave both end columns dark on a long top row.
  const featured = study ? new Set(certified.filter(l=>l.role==='snake' &&
    (l.low || l.columns < 5 || l.ring < 1)).map(l=>l.id)) : featuredLamps(certified, look);
  const frames = Array.from({length:count},(_,i)=>lamps.map((l,j)=>paths[j] ? level(look,cue,l,i/count,featured) : 0));
  if (!frames.some(frame=>frame.some(v=>v>0))) throw new Error('这份 Show 缺少能朝台口完成这个造型的灯组。');
  const lit = new Set(lamps.filter((_,j)=>frames.some(f=>f[j]!>0)).map(l=>l.id));
  const rgb = certified.filter(l => lit.has(l.id) && fixtures.get(l.id)?.rgbInstances?.length);
  const fixedNearLens = certified.filter(l=>l.role==='snake' && fixtures.get(l.id)?.stripPixels &&
    !stripClearsCamera(fixtures.get(l.id)!,inventory.frontCamera));
  const strips = lamps.flatMap((lamp,j) => {
    const f = fixtures.get(lamp.id)!;
    if (lamp.role !== 'snake' || !lit.has(lamp.id) || !f.stripPixels?.length) return [];
    const pixels = f.stripPixels;
    const peak = Math.max(...frames.map(frame => frame[j]!));
    // Reverse the local pixel order when the bar is mounted end-for-end.
    const radians = Math.PI / 180;
    const reversed = Math.cos(f.rotation!.y*radians)*Math.cos(f.rotation!.z*radians) < 0;
    // Keep both layers of the two whole-row studies on matching optics.
    const bead = cue.number === 706;
    const bodyOnly = (study && !bead) || fixedNearLens.some(l=>l.low===lamp.low && l.pair===lamp.pair);
    const bodyPhase = look === '成排光浪' && cue.form === 2 ? 0 : lamp.ring * 0.78;
    const bodyPeak = Math.min(100,peak * 1.25);
    const body = frames.map((_,k) => {
      if (cue.number === 402) return bodyPeak;
      return bodyOnly ? Math.round(bodyPeak * wave(k/count + bodyPhase - (lamp.low ? 0.5 : 0))) : 100;
    });
    // Several adjacent washes overlap. Balance that band against a single articulated emitter.
    const cellPeak = peak * (bead ? 0.28 : 0.48);
    const cells = pixels.map((instance,index) => {
      const i = reversed ? pixels.length-1-index : index;
      const within = (i+0.5)/pixels.length;
      const across = (lamp.column+within)/lamp.columns*2-1;
      const deck = lamp.low ? 0.5 : 0;
      const mirrored = across < 0 ? 1-within : within;
      // Leave dark space between shafts. Only the running bead uses all cells.
      const on = !bodyOnly && (bead || (i >= 4 && i <= 7));
      const offset = bead ? mirrored * 0.86 : (look === '成排光浪' && cue.form === 2 ? 0 : Math.abs(across)*0.78);
      const phase = (cue.form === 1 ? -offset : offset) - deck;
      const values = frames.map((_,k) => on ? Math.round(cellPeak * wave(k/count + phase)) : 0);
      return { instance, values };
    });
    return [{ id:lamp.id, body, bodyOnly, cells }];
  });
  const palette = palettes[(cue.form + cue.accent) % palettes.length]!;
  const colors = [rgb.map(l => ({ id:l.id, rgb:cue.group === 0 ? [100,100,100] as const : palette[l.low ? 1 : 0] }))];
  const channels = paths.flatMap(path => path ?? []).filter(ch=>lit.has(ch.id));
  const motion = frames.map((_,i)=>channels.map(({id,instance,attribute,values})=>({id,instance,attribute,value:values[i]!})));
  const cycles = look === '成排光浪' ? [2,4,6,8] : [8,8,12,16];
  return {ids:lamps.map(l=>l.id), colors, motion, strips, bpm, cycleBeats:cycles[cue.accent]!,intervalMs:Math.round(60000/bpm),frames};
}
export type MusicLightingScore = ReturnType<typeof compileMusicLook> & {
  form?: import('./stage-effect-forms').StageEffectForm;
  answerIds?:Set<number>;
  colorBeats?:number;
  masterDimmers?: { id:number; instance:number }[];
  dimmerBeats?: Record<number,number>;
  headDimmers?: Map<number,Map<number,number[]>>;
};
