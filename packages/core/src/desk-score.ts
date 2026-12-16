import type { DeskTrack, LightingDesk, LinkWaveform, RundownItem, DeskPlan, DeskCue } from '@tb/schema';
import { songDurationMs } from './audio-edit';
import { songBeats } from './song-beats';
import { listen, songLightPlan } from './song-light-phrases';
import { clampDesk } from './desk-effects';

export function deskMusic(item: RundownItem, track: DeskTrack, wave: LinkWaveform) {
  const beats = songBeats(item);
  if (!item.referenceAudio || beats.state !== 'ready' || !beats.bpm) throw new Error('请先识别节拍并确认歌曲速度');
  // Audio edits and manually moved beats can share the recognition task ID.
  const signature = JSON.stringify([
    beats.taskId,
    beats.bpm,
    beats.pieces,
    beats.beats.map((b) => [b.atMs, b.strong]),
    beats.segments,
    item.referenceAudio,
    wave.sampleCount,
    wave.sampleRate,
    !!wave.spectrum
  ]);
  let hash = 2166136261;
  for (let i = 0; i < signature.length; i++) hash = Math.imul(hash ^ signature.charCodeAt(i), 16777619);
  const source = item.referenceAudio.sha256 + '-' + hash.toString(16);
  if (track.source === source && track.analysis?.length) return { ...track, analysis: track.analysis };
  const plan = songLightPlan(beats, wave);
  const analysis: NonNullable<DeskTrack['analysis']> = plan.map((part, i) => {
    const start = Math.round(part.atMs),
      end = Math.round(plan[i + 1]?.atMs ?? songDurationMs(item.referenceAudio!));
    const sound = listen(wave, start, end);
    return {
      start,
      end,
      mood: part.reason,
      energy: part.scene === 'close' ? 0 : clampDesk(1 + sound.loud / 54),
      treble: clampDesk(sound.treble),
      contour: sound.shape.map((value) => Math.max(-127, Math.min(127, Math.round(value)))),
      bass: clampDesk(1 + sound.bass / 36),
      attack: clampDesk(sound.attack * 5)
    };
  });
  if (!analysis.length) throw new Error('这段音乐没有可用的强拍，请检查波形与节拍');
  return { ...track, bpm: beats.bpm, source, analysis };
}
export function deskArrange(desk: LightingDesk, track: DeskTrack, from: number, to: number, plan?: DeskPlan): DeskTrack {
  const scenes = desk.scenes
    .filter((s) => s.slot < 24)
    .sort((a, b) => a.layers[0]!.brightness - b.layers[0]!.brightness || a.slot - b.slot);
  if (!scenes.length) throw new Error('请先在单场景区保存一个场景');
  const visible = scenes.filter((s) => s.layers.some((l) => l.brightness > 0));
  const choices = new Map(plan?.map((p) => [p.index, p.slot]));
  if (
    plan &&
    (choices.size !== track.analysis?.length ||
      choices.size !== plan.length ||
      plan.some((p) => p.index >= choices.size || !scenes.some((s) => s.slot === p.slot)))
  )
    throw new Error('模型返回的段落或场景对不上，保留原编排');
  const selected = (at: number) => at >= from && at < to;
  const cues = track.cues.filter((c) => !c.auto || !selected(c.at));
  const manual = new Set(cues.map((c) => c.at));
  let changes = 0;
  track.analysis?.forEach(({ start: at, energy, attack, bass }, i) => {
    if (!selected(at) || manual.has(at)) return;
    const intensity = clampDesk(0.5 * energy + 0.3 * attack + 0.2 * bass);
    const n = Math.min(visible.length - 1, Math.floor(intensity * visible.length));
    const scene = energy < 0.08 || !visible.length ? scenes[0]! : visible[Math.min(visible.length - 1, n + (i % 2))]!;
    const slot = choices.get(i) ?? scene.slot;
    cues.push({ at, slot, auto: true, fade: Math.round((60000 / track.bpm) * (1.4 - attack * 1.25)) });
    changes++;
  });
  if (!changes) throw new Error('选区内没有可重排的乐句，手动灯光点会保留');
  return { ...track, cues: cues.sort((a, b) => a.at - b.at) };
}
export function editDeskCue(track: DeskTrack, old: number | null, cue: DeskCue | null): DeskTrack {
  const cues = track.cues.filter((c) => c.at !== old);
  if (cue) {
    if (cues.some((c) => c.at === cue.at)) throw new Error('这个时间已经有灯光点了');
    cues.push({ ...cue, auto: false });
  }
  return { ...track, cues: cues.sort((a, b) => a.at - b.at) };
}
