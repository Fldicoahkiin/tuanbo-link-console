import { createLightingDocument, type LightingDocument, type RundownItem, type SongLightMaterial } from '@tb/schema';
import { songDurationMs } from './audio-edit';
import { lightingEventTime, LightingTempoMap } from './lighting-edit';
import { placeTimedConsoleCues } from './lighting-cue-placement';
import { songBeats } from './song-beats';

const generatedPrefix = 'song-light:';
const legacyNames = new Set(['冷光引子','两翼问答','交叉推进','中心留白','满台开扇','回声收束','收光']);

/** Older scores used one unmarked event per beat. Recognise the complete original run only. */
function previousSongEvents(song: RundownItem, doc: LightingDocument, duration: number) {
  const ids = new Set<string>();
  const music = songBeats(song);
  const end = Math.max(0, duration - 80);
  const oldTimes = music.state === 'ready' ? [...new Set([...music.pieces.flatMap(p => [p.startMs,p.startMs+p.durationMs]),
    ...music.beats.map(b => b.atMs), ...music.segments.map(s => s.startMs)].filter(ms => ms < end).concat(end))].sort((a,b)=>a-b) : [];
  for (const track of doc.tracks) for (const clip of track.clips) {
    for (const event of clip.events) {
      if (event.kind !== 'ma2' || !(event.songGenerated || event.id.startsWith(generatedPrefix))) continue;
      if (event.effectGroupId || (event.sourceIngredients?.length ?? 0) > 1)
        throw new Error('生成的灯光点已与其他素材组合，请先拆开组合再重新编灯。');
      ids.add(event.id);
    }
    if (clip.start !== 0 || clip.timeLock !== 'time' || !oldTimes.length) continue;
    const groups = new Map<number, {id:string; at:number; cue:number; label:string}[]>();
    for (const event of clip.events) {
      if (event.kind !== 'ma2' || event.action !== 'goto' || !legacyNames.has(event.label) || event.effectGroupId || event.valueEdits || event.attributes) continue;
      const source = event.sourceIngredients ? event.sourceIngredients.length === 1 && event.sourceIngredients[0] : event;
      if (!source || !source.sequence || source.valueEdits || source.attributes) continue;
      const seq = groups.get(source.sequence) ?? [];
      seq.push({id:event.id,at:event.at,cue:Number(source.cue),label:event.label});
      groups.set(source.sequence,seq);
    }
    for (const entries of groups.values()) {
      entries.sort((a,b)=>a.at-b.at);
      if (entries.length===oldTimes.length && entries[0]?.label==='冷光引子' && entries.at(-1)?.label==='收光' &&
        entries.every((e,i)=>e.cue===i+1 && e.at===oldTimes[i])) for (const entry of entries) ids.add(entry.id);
    }
  }
  return ids;
}

export function replaceSongLightMaterial(song: RundownItem, material: SongLightMaterial) {
  if (!song.referenceAudio) throw new Error('请先选择有音乐的节目。');
  const duration = songDurationMs(song.referenceAudio), doc = song.lighting ?? createLightingDocument();
  const previous = previousSongEvents(song, doc, duration);
  const tempo = new LightingTempoMap(doc.tempos);
  const ordered = doc.tracks.flatMap(track => track.clips.flatMap(clip => clip.events
    .filter(event => previous.has(event.id))
    .map(event => ({event, atMs: lightingEventTime(clip,event,tempo)})))).sort((a,b) => a.atMs-b.atMs);
  const unchanged = ordered.length === material.cues.length && ordered.every(({event,atMs},i) => {
    if (event.kind !== 'ma2' || !event.songGenerated) return false;
    const origin = event.sourceIngredients?.[0] ?? event;
    const cue = material.cues[i]!;
    return atMs === cue.atMs && origin.sequence === material.sequence && Number(origin.cue) === Number(cue.cue)
      && event.label === cue.name && !origin.valueEdits && !origin.attributes;
  });
  if (unchanged) return doc;
  const tracks = doc.tracks.map(track => {
    if (!track.clips.some(c=>c.events.some(e=>previous.has(e.id)))) return track;
    if (track.locked) throw new Error('上一版编灯所在的轨道已锁定，请先解锁。');
    const clips = track.clips.map(c=>({...c,events:c.events.filter(e=>!previous.has(e.id))}));
    if (clips.every(c=>!c.events.length) && track.cueStamp?.mode==='fixed')
      return {...track,clips:[],cueStamp:{...track.cueStamp,sequence:material.sequence,cue:'1',executor:''}};
    return {...track,clips};
  });
  const steps = material.cues.map((cue,i) => ({eventId:ordered[i]?.event.id ?? crypto.randomUUID(),songGenerated:true as const,cue:cue.cue,name:cue.name,
    delayMs:cue.atMs,sequence:material.sequence,executor:''}));
  return placeTimedConsoleCues({...doc,tracks},steps,0,duration);
}
