import type { MusicLook, RundownItem, SongLightChoice, StageInventory } from '@tb/schema';
import { compileMusicLook, musicRig } from './music-lighting';
import { songBeats, songBeatsAtDensity, type PlacedSongBeats } from './song-beats';

type Song = Pick<RundownItem, 'music' | 'referenceAudio' | 'title'>;
type Design = { name: string; shape: MusicLook; variant: number; gain: number; fadeBeats: number; cycle: number };
const designs = {
  open: { name: '两翼起幅', shape: '平行光幕', variant: 81, gain: 0.48, fadeBeats: 1.5, cycle: 8 },
  call: { name: '两翼推浪', shape: '成排光浪', variant: 81, gain: 0.9, fadeBeats: 0.3, cycle: 2 },
  reply: { name: '地排回声', shape: '成排光浪', variant: 86, gain: 0.82, fadeBeats: 0.5, cycle: 2 },
  bridge: { name: '纵深留白', shape: '纵深光廊', variant: 81, gain: 0.55, fadeBeats: 1.5, cycle: 8 },
  cross: { name: '双束交剪', shape: '剪刀交叉', variant: 89, gain: 0.95, fadeBeats: 0.25, cycle: 4 },
  peak: { name: '满台开扇', shape: '扇面开合', variant: 93, gain: 1, fadeBeats: 0.2, cycle: 4 },
  close: { name: '收束渐暗', shape: '平行光幕', variant: 81, gain: 0, fadeBeats: 2, cycle: 8 },
} satisfies Record<string, Design>;
type Scene = keyof typeof designs;
export type SongLightStep = { atMs: number; name: string; scene: Scene; palette: SongLightChoice['palette']; intensity: number; texture: number; bpm: number; fadeMs: number };

export { songLightPlan } from './song-light-phrases';
export { songBeamDirection } from './music-stage-shapes';

const contrast = {
  open: ['open','bridge','reply'], call: ['call','cross','peak'], reply: ['reply','call','cross'],
  bridge: ['bridge','open','reply'], cross: ['cross','peak','call'], peak: ['peak','cross','reply'], close:['close'],
} satisfies Record<Scene, Scene[]>;
// Keep one colour family across a song; open and withdraw rows to mark the phrase.
const palettes = {
  red:[[100,1,2],[100,17,7]], amber:[[100,42,3],[100,74,22]], blue:[[3,36,100],[6,77,100]],
} as const;
export function songLightAlternatives(scene: Scene) {
  return contrast[scene].map((id, i) => ({ option:i as SongLightChoice['option'], name:designs[id].name }));
}

export function songLightStep(music: PlacedSongBeats, choice: SongLightChoice): SongLightStep {
  const scene = contrast[choice.scene][choice.option];
  if (!scene) throw new Error('这个乐句的灯光选择已失效。');
  const section = music.segments.find(s=>s.startMs<=choice.atMs && choice.atMs<s.endMs);
  const base = section?.bpm ?? music.bpm;
  if (!base) throw new Error('请先确认歌曲 BPM。');
  const bpm = section?.endBpm && section.bpm ? base + (section.endBpm-base) *
    (choice.atMs-section.startMs)/(section.endMs-section.startMs) : base;
  const piece = music.pieces.find(p=>choice.atMs>=p.startMs && choice.atMs<p.startMs+p.durationMs);
  const next = songBeatsAtDensity(music.beats,'sparse').find(b=>b.atMs>choice.atMs);
  const available = Math.min(next?.atMs ?? Infinity, piece ? piece.startMs+piece.durationMs : choice.atMs)-choice.atMs;
  const fadeMs = Math.round(scene==='close' ? Math.max(0,available-80) : Math.min(available*0.75,designs[scene].fadeBeats*60000/bpm));
  return { atMs:choice.atMs,scene,name:designs[scene].name,bpm,fadeMs,palette:choice.palette,intensity:choice.intensity,texture:choice.texture };
}

export type SongLamp = { id: number; dim: number[]; pan?: number[]; tilt?: number[]; rgb?: readonly [number,number,number]; white: boolean; openShutters?: StageInventory['fixtures'][number]['openShutters'] };
export type SongLightCue = SongLightStep & { cycleSeconds: number; lamps: SongLamp[] };

export function songLightCompiler(inventory: StageInventory) {
  if (!inventory.frontCamera) throw new Error('请先读取 MA 3D 的 Front 机位。');
  const fixtures = new Map(inventory.fixtures.map(f => [f.id, f]));
  const lamps = musicRig(inventory).filter(l => {
    const f = fixtures.get(l.id)!;
    return (l.role === 'beam' || l.role === 'snake') && l.columns > 1 && f.position && f.rotation &&
      f.dimmerInstances?.includes(1) && f.motionAxes?.some(a => (a.instance ?? 1) === 1 && a.attribute === 'TILT');
  });
  if (!lamps.length) throw new Error('当前舞台缺少已配接、可核对位置和朝向的成排灯具。');
  const rig = { ...inventory, fixtures: lamps.map(l => fixtures.get(l.id)!) };
  const cache = new Map<number, ReturnType<typeof compileMusicLook>>();
  return (step: SongLightStep, phraseBeat = 0): SongLightCue => {
    const design = designs[step.scene];
    if (step.scene === 'close') return {...step,cycleSeconds:1,lamps:lamps.map(l=>({id:l.id, dim:[0],white:false}))};
    // The sound sets the motion width and rate inside the chosen figure.
    const variant = design.variant - (design.variant-1)%4 + Math.min(3,Math.floor(step.intensity/26));
    const key = Object.keys(designs).indexOf(step.scene)*100+variant;
    let score = cache.get(key);
    if (!score) {
      score = compileMusicLook(rig, design.shape, step.bpm, variant);
      cache.set(key, score);
    }
    const states = lamps.map(l => {
      const f = fixtures.get(l.id)!, column = score.ids.indexOf(l.id);
      const axes = score.motion[0]!.map((ch, i) => ({ch,i})).filter(({ch}) => ch.id === l.id && (ch.instance ?? 1) === 1);
      const motion: Pick<SongLamp,'tilt'|'pan'> = {};
      for (const {ch,i} of axes) {
        const offset = Math.floor(score.motion.length * (phraseBeat % 4) / 4);
        const values = score.motion.map((_, index) => score.motion[(index + offset) % score.motion.length]![i]!.value);
        motion[ch.attribute==='PAN'?'pan':'tilt'] = step.scene==='bridge' ? [values[0]!] : values;
      }
      const head = f.rgbInstances?.find(h => h.instance === 1);
      const width = step.scene === 'open' ? (l.ring >= 0.48 ? 1 : 0)
        : step.scene === 'bridge' ? (l.ring < 0.48 ? 0 : 1)
        : step.scene === 'reply' ? (l.low ? 1 : 0.32) : 1;
      const accent = phraseBeat === 0 ? 1 : 0.72 + 0.28 * Math.cos(Math.PI * (phraseBeat / 2 - l.x));
      const dim = score.frames.map(frame => Math.round(frame[column]! * design.gain * width * accent * (0.55+0.45*step.intensity/100)));
      const [from,to] = palettes[step.palette];
      const blend = (l.low ? 0.68 : 0.12) + 0.20*l.ring + (step.texture/100-0.5)*0.2;
      const mix = (i: 0|1|2) => Math.round(from[i]*(1-blend)+to[i]*blend);
      const rgb = [mix(0),mix(1),mix(2)] as const;
      return {id: l.id, dim, ...motion, ...(head && {rgb}), white: head?.white ?? false, ...(f.openShutters && {openShutters:f.openShutters})};
    });
    if (design.gain && !states.some(l => l.dim.some(v => v > 0))) throw new Error(step.name + '缺少能完成造型的灯组。');
    return {...step, cycleSeconds: design.cycle * (step.intensity<45 ? 2 : 1) * 60 / step.bpm, lamps: states};
  };
}

export function compileSongLights(song: Song, inventory: StageInventory, choices: readonly SongLightChoice[]): SongLightCue[] {
  const music = songBeats(song);
  if (music.state !== 'ready' || !music.bpm) throw new Error('请先在当前歌曲识别节拍和 BPM。');
  const yellow = new Set(songBeatsAtDensity(music.beats,'sparse').map(b=>b.atMs));
  if (!choices.length || choices.some((c,i)=>!yellow.has(c.atMs) || (i>0 && choices[i-1]!.atMs>=c.atMs)))
    throw new Error('编排中的强拍已改变，请重新预览。');
  const compile = songLightCompiler(inventory);
  let phraseIndex = -1, phraseBeat = 0;
  return [...yellow].sort((a,b)=>a-b).map(atMs => {
    if (choices[phraseIndex + 1]?.atMs === atMs) {
      phraseIndex++;
      phraseBeat = 0;
    }
    const choice = choices[phraseIndex];
    // A marked pickup before the first sounding phrase stays dark.
    const step = songLightStep(music, choice ? { ...choice, atMs } : { ...choices[0]!, atMs, scene:'close', option:0 });
    return compile(step, phraseBeat++);
  });
}
