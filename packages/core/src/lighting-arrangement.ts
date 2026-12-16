import { deskLookSchema } from '@tb/schema';
import type { DeskTrack, DmxScene, LightingDesk, LightingDocument, LightingEvent } from '@tb/schema';
import { deskCueTime, deskDefault, deskSceneBrightness } from './desk';
import { deskEffects } from './desk-effects';
import { arrangementHash, arrangeDeskPoints, deskArrange, type arrangementSource } from './desk-score';
import { LightingTempoMap, lightingEventTime } from './lighting-edit';
import { removeLightingEffects } from './lighting-effect-group';
import { placeTimedConsoleCues } from './lighting-cue-placement';
import { lightingTrackEnabled } from './lighting-track-state';
import type { SongPhrase } from './song-light-phrases';

type Source = ReturnType<typeof arrangementSource>;
export type ArrangementWindow = { start: number; end: number; duration: number; frameMs: number };
export type ArrangementRow = { at: number; name: string; reason: string; slot?: number; fade?: number };
type Summary = { rows: ArrangementRow[]; kept: number; replaced: number; warnings: string[] };
export type DeskArrangement = Summary & { kind: 'desk'; rig: LightingDesk; track: DeskTrack; added: DmxScene[] };
export type ConsoleArrangement = Summary & { kind: 'ma2'; document: LightingDocument };
type MaterialCue = { number: string; name: string };
export type ArrangementSequence = { sequence: number; name: string; cues: MaterialCue[] };

const designs = {
  open: ['开场呼吸', '呼吸', 1, 0.58, 0.38, 0.5],
  call: ['左起追光', '逐灯亮', 0, 0.8, 0.68, 1],
  reply: ['右起回应', '逐灯亮', 0, 0.78, 0.65, 1],
  bridge: ['中心收拢', '中心汇合', 0, 0.48, 0.5, 0.5],
  cross: ['左右交替', '左右交替', 0, 0.82, 0.6, 1],
  peak: ['两翼展开', '两翼对开', 0, 0.95, 0.55, 1],
  close: ['收光', '', 0, 0, 0, 1]
} as const;
const colors = { blue: '#51caff', amber: '#ffb458', red: '#ff5269' };

/** The phase order follows real positions, never the patch or selection order. Only dimmer and colour looks. */
function stageScene(rig: LightingDesk, phrase: SongPhrase) {
  const [name, form, variant, brightness, depth, speed] = designs[phrase.scene];
  const ordered = [...rig.fixtures].sort((a, b) => a.x - b.x || a.y - b.y || a.z - b.z || a.id.localeCompare(b.id, 'en'));
  if (phrase.scene === 'reply') ordered.reverse();
  const effect = form ? deskEffects.find(f => f.form === form && f.variant === variant)!.id : 0;
  const look = { ...deskDefault, color: colors[phrase.palette], brightness, depth, speed, effect };
  const layers = [{ ...look, fixtures: ordered.map(f => f.id) }];
  // Front and rear rows breathe in opposite directions. Equal-depth rigs stay a single sweep.
  if (phrase.scene === 'open' && ordered.length > 1) {
    const ys = ordered.map(f => f.y);
    const mid = (Math.max(...ys) + Math.min(...ys)) / 2;
    const front = ordered.filter(f => f.y <= mid), back = ordered.filter(f => f.y > mid);
    if (front.length && back.length) {
      layers[0]!.fixtures = front.map(f => f.id);
      layers.push({ ...look, fixtures: back.reverse().map(f => f.id) });
    }
  }
  return { name: '编排 · ' + name, layers };
}

export function planDeskArrangement(rig: LightingDesk, source: Source, window: ArrangementWindow, mode: 'stage' | 'saved'): DeskArrangement {
  if (!rig.fixtures.length) throw new Error('请先在软件控台配灯，或导入 MA2 舞台。');
  const { music, phrases } = source;
  const from = Math.max(0, window.start - music.delay), to = window.end - music.delay;
  const scenes = [...rig.scenes], added: DmxScene[] = [], warnings: string[] = [];
  const generated = new Map<string, number>();
  // Preserve layer and fixture order, irrespective of property order after a project round trip.
  const signature = (scene: Pick<DmxScene, 'layers'>) => JSON.stringify(scene.layers, Object.keys(deskLookSchema.shape));
  const known = new Map(scenes.filter(s => s.slot < 24).map(s => [signature(s), s.slot]));
  const choose = (index: number) => {
    const phrase = phrases[index]!;
    const key = phrase.scene + '-' + phrase.palette;
    const saved = generated.get(key);
    if (saved !== undefined) return saved;
    const scene = stageScene(rig, phrase);
    const existing = known.get(signature(scene));
    if (existing !== undefined) { generated.set(key, existing); return existing; }
    const slot = Array.from({ length: 24 }, (_, i) => i).find(i => !scenes.some(s => s.slot === i));
    if (slot === undefined) throw new Error('单场景区空位不足，请改用已有场景或先腾出空位。原有场景不会被覆盖。');
    const next = { ...scene, slot };
    known.set(signature(next), slot);
    added.push(next);
    scenes.push(next);
    generated.set(key, slot);
    return slot;
  };
  if (mode === 'saved') {
    const levels = scenes.filter(s => s.slot < 24).map(deskSceneBrightness);
    if (!levels.some(b => b > 0)) throw new Error('没有可亮灯的单场景，请按灯位生成或先记录亮灯场景。');
    if (!levels.includes(0) && music.analysis.some(p => p.start >= from && p.start < to && p.energy < 0.08))
      warnings.push('没有全暗场景，音乐留白将使用亮度最低的场景。');
  }
  const track = mode === 'stage' ? arrangeDeskPoints(music, from, to, window.frameMs, choose)
    : deskArrange(rig, music, from, to, undefined, window.frameMs);
  const inWindow = (at: number) => at >= from && at < to;
  const reasons = new Map(music.analysis.map(p => [p.start, p.mood]));
  const rows = track.cues.filter(c => c.auto && inWindow(c.at)).map(c => ({
    at: deskCueTime(track, c), slot: c.slot, name: scenes.find(s => s.slot === c.slot)!.name,
    fade: c.fade, reason: reasons.get(c.at) ?? ''
  }));
  return { kind: 'desk', rig: added.length ? { ...rig, scenes } : rig, track, rows, added, warnings,
    kept: music.cues.filter(c => !c.auto && inWindow(c.at)).length,
    replaced: music.cues.filter(c => c.auto && inWindow(c.at)).length };
}

const darkName = /收光|黑场|全暗|熄灯|black\s*out|^dark$/i;
const roles = {
  open: /开场|前奏|起灯|\b(intro|opening)\b/i,
  call: /主歌|追光|\b(verse|chase)\b/i,
  reply: /回应|应答|\breply\b/i,
  bridge: /过渡|间奏|回落|\bbridge\b/i,
  cross: /交替|交叉|\bcross\b/i,
  peak: /高潮|副歌|爆发|\b(chorus|drop|peak)\b/i
};
function materialFor(sequence: ArrangementSequence, phrases: SongPhrase[]) {
  const dark = sequence.cues.find(c => darkName.test(c.name));
  const lit = sequence.cues.filter(c => !darkName.test(c.name));
  if (!lit.length) throw new Error('这组素材没有亮灯 Cue，请换一组。');
  const chosen = new Map<number, MaterialCue>();
  let previous: MaterialCue | undefined;
  return phrases.map((p, i) => {
    if (p.scene === 'close') { previous = undefined; return dark; }
    const reprise = p.relatedAtMs !== undefined ? chosen.get(p.relatedAtMs) : undefined;
    const role = i ? roles[p.scene] : roles.open;
    const matched = lit.filter(c => role.test(c.name));
    const quiet = p.scene === 'bridge' || p.scene === 'open' ? lit.filter(c => !roles.peak.test(c.name)) : [];
    const candidates = matched.length ? matched : quiet.length ? quiet : lit;
    const index = Math.min(candidates.length - 1, Math.floor(p.intensity * candidates.length / 101));
    const cue = reprise ?? (candidates[index] === previous ? candidates[(index + 1) % candidates.length]! : candidates[index]!);
    chosen.set(p.atMs, cue);
    previous = cue;
    return cue;
  });
}

// Replace only this planner's unmodified points. A time, material or label edit makes a point manual.
function prefix(at: number, sequence: number, cue: string, name: string, tracking: boolean | undefined) {
  return 'arranged-' + arrangementHash(JSON.stringify([at, sequence, Number(cue), name, tracking])) + '-';
}
function untouched(event: LightingEvent, at: number) {
  if (event.kind !== 'ma2' || !event.songGenerated || event.action !== 'goto' || event.effectGroupId || event.beatAnchor !== undefined ||
      event.valueEdits || event.attributes || event.preparation || event.librarySource || event.sourceIngredients || event.runMode) return false;
  return !!event.sequence && !!event.cue && event.id.startsWith(prefix(at, event.sequence, event.cue, event.label, event.includeTracking));
}

export function planConsoleArrangement(document: LightingDocument, source: Source, window: ArrangementWindow,
  sequence: ArrangementSequence, tracking: boolean | undefined, overrides?: ReadonlyMap<number, string>): ConsoleArrangement {
  const { start, end, duration, frameMs } = window;
  const tempo = new LightingTempoMap(document.tempos), occupied = new Set<number>(), replace: string[] = [];
  let kept = 0;
  const frame = (ms: number) => Math.round(ms / frameMs);
  const choices = materialFor(sequence, source.phrases);
  const skipped = new Set(source.phrases.flatMap((phrase, index) => choices[index] ? [] : [frame(phrase.atMs)]));
  for (const track of document.tracks) for (const clip of track.clips) for (const event of clip.events) {
    if (event.kind !== 'ma2' && event.kind !== 'empty-cue') continue;
    const at = lightingEventTime(clip, event, tempo);
    const inside = at >= start && at < end;
    if (inside && !skipped.has(frame(at)) && !track.locked && !clip.muted && lightingTrackEnabled(document, track) && untouched(event, at)) {
      replace.push(event.id);
    } else {
      if (inside) kept++;
      occupied.add(frame(at));
    }
  }
  const rows: ArrangementRow[] = [], warnings: string[] = [];
  const steps: Parameters<typeof placeTimedConsoleCues>[1][number][] = [];
  let missingDark = false;
  for (const [index, phrase] of source.phrases.entries()) {
    const at = Math.round(phrase.atMs);
    if (at < start || at >= end) continue;
    const manual = overrides?.get(at);
    const material = manual === undefined ? choices[index] : sequence.cues.find(c => c.number === manual);
    if (manual !== undefined && !material) throw new Error('已选的 Cue 不在当前序列中，请重新选择。');
    if (!material) { missingDark = true; continue; }
    if (occupied.has(frame(at))) continue;
    const { name, number: cue } = material;
    const generated = manual === undefined ? { eventId: prefix(at, sequence.sequence, cue, name, tracking) + crypto.randomUUID(), songGenerated: true as const } : {};
    steps.push({ ...generated, delayMs: at, sequence: sequence.sequence, name, cue, executor: '', includeTracking: tracking });
    const label = 'Cue ' + cue;
    rows.push({ at, name: name === label || name === 'Cue ' + Number(cue) ? label : label + ' · ' + name, reason: phrase.reason });
    occupied.add(frame(at));
  }
  if (!steps.length) throw new Error('范围内没有可放置的乐句。已有 Cue 会保留，请调整范围或选择其他素材。');
  if (missingDark) warnings.push('所选序列没有标明收光的 Cue，音乐留白处保留原有点，请核对是否需要手动收光。');
  const base = replace.length ? removeLightingEffects(document, replace) : document;
  return { kind: 'ma2', document: placeTimedConsoleCues(base, steps, 0, duration), rows, kept, replaced: replace.length, warnings };
}
