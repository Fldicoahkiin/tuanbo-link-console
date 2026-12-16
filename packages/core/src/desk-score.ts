import type { DeskTrack, LightingDesk, LinkWaveform, RundownItem, DeskPlan, DeskCue } from '@tb/schema';
import { songDurationMs } from './audio-edit';
import { songBeats } from './song-beats';
import { listen, songLightPlan, type SongPhrase } from './song-light-phrases';
import { clampDesk } from './desk-effects';
import { deskSceneBrightness } from './desk';

function musicBeats(item: RundownItem) {
  const beats = songBeats(item);
  if (!item.referenceAudio || beats.state !== 'ready' || !beats.bpm) throw new Error('请先识别节拍并确认歌曲速度');
  return { ...beats, bpm: beats.bpm, audio: item.referenceAudio };
}

export function arrangementSource(item: RundownItem, track: DeskTrack, wave: LinkWaveform) {
  const beats = musicBeats(item);
  const phrases = songLightPlan(beats, wave);
  if (!phrases.length) throw new Error('没有可用的乐句，请在「音乐识别」中检查强拍与波形。');
  return { phrases, music: analyze(beats, track, wave, phrases) };
}

export function deskMusic(item: RundownItem, track: DeskTrack, wave: LinkWaveform) {
  return analyze(musicBeats(item), track, wave);
}

export function arrangementHash(signature: string) {
  let hash = 2166136261;
  for (let i = 0; i < signature.length; i++) hash = Math.imul(hash ^ signature.charCodeAt(i), 16777619);
  return hash.toString(16);
}

function analyze(beats: ReturnType<typeof musicBeats>, track: DeskTrack, wave: LinkWaveform, phrases?: SongPhrase[]) {
  // Audio edits and manually moved beats can share the recognition task ID.
  const signature = JSON.stringify([
    beats.taskId,
    beats.bpm,
    beats.pieces,
    beats.beats.map((b) => [b.atMs, b.strong]),
    beats.segments,
    beats.audio,
    wave.sampleCount,
    wave.sampleRate,
    !!wave.spectrum
  ]);
  const source = beats.audio.sha256 + '-' + arrangementHash(signature);
  if (track.source === source && track.analysis?.length && (!phrases ||
      (track.analysis.length === phrases.length && track.analysis.every((part, i) => part.start === Math.round(phrases[i]!.atMs)))))
    return { ...track, analysis: track.analysis };
  const plan = phrases ?? songLightPlan(beats, wave);
  const analysis: NonNullable<DeskTrack['analysis']> = plan.map((part, i) => {
    const start = Math.round(part.atMs),
      end = Math.round(plan[i + 1]?.atMs ?? songDurationMs(beats.audio));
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
export function deskArrange(desk: LightingDesk, track: DeskTrack, from: number, to: number, plan?: DeskPlan, frameMs = 1): DeskTrack {
  const scenes = desk.scenes
    .filter((s) => s.slot < 24)
    .map(scene => ({ slot: scene.slot, brightness: deskSceneBrightness(scene) }))
    .sort((a, b) => a.brightness - b.brightness || a.slot - b.slot);
  if (!scenes.length) throw new Error('请先在单场景区保存一个场景');
  const visible = scenes.filter(s => s.brightness > 0);
  const choices = new Map(plan?.map((p) => [p.index, p.slot]));
  if (
    plan &&
    (choices.size !== track.analysis?.length ||
      choices.size !== plan.length ||
      plan.some((p) => p.index >= choices.size || !scenes.some((s) => s.slot === p.slot)))
  )
    throw new Error('模型返回的段落或场景对不上，保留原编排');
  return arrangeDeskPoints(track, from, to, frameMs, (i, { energy, attack, bass }) => {
    const intensity = clampDesk(0.5 * energy + 0.3 * attack + 0.2 * bass);
    const n = Math.min(visible.length - 1, Math.floor(intensity * visible.length));
    const scene = energy < 0.08 || !visible.length ? scenes[0]! : visible[Math.min(visible.length - 1, n + (i % 2))]!;
    return choices.get(i) ?? scene.slot;
  });
}

export function arrangeDeskPoints(track: DeskTrack, from: number, to: number, frameMs: number,
  choose: (index: number, part: NonNullable<DeskTrack['analysis']>[number]) => number): DeskTrack {
  const selected = (at: number) => at >= from && at < to;
  const cues = track.cues.filter(c => !c.auto || !selected(c.at));
  const frame = (at: number) => Math.round(at / frameMs);
  const occupied = new Set(cues.map(c => frame(c.at)));
  let changes = 0;
  track.analysis?.forEach((part, i) => {
    const { start: at, attack } = part;
    if (!selected(at) || occupied.has(frame(at))) return;
    const slot = choose(i, part);
    occupied.add(frame(at));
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
