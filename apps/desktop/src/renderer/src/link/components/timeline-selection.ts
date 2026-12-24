import {
  deskCueTime, deskEditCommand, editClipPicturesCommand, LightingTempoMap, lightingEventTime,
  removeContentCommand, removeLightingEffects, replaceActionCommand, resolveTimelineClipSpan, setLightingCommand,
  timecodeToMilliseconds, type ContentRef, type LinkCommand
} from '@tb/core/link';
import type { ReferenceTimelineProps } from './ReferenceTimeline';
import { audioBoxKey } from './timeline-marquee';
import { sceneTransition } from './scene-transition';

export function timelineSelectionKeys(props: ReferenceTimelineProps) {
  const { pictureRows, audioEditor, lighting } = props;
  if (pictureRows?.hasBlockFocus) return new Set([...pictureRows.selectedKeys].map(id => 'block:' + id));
  if (audioEditor?.selected && audioEditor.activeTrackId) return new Set([audioBoxKey(audioEditor.activeTrackId, audioEditor.selected.id)]);
  if (lighting?.selectedEventId) return new Set((lighting.selectedEventIds ?? [lighting.selectedEventId]).map(id => 'light:' + id));
  if (props.selectedCueId) return new Set(['cue:' + props.selectedCueId]);
  return new Set([...props.group.selected].map(id => 'clip:' + id));
}

/** Only collect full objects when committing a selection or opening a menu, never on pointermove. */
export function selectedTimelineParts(props: ReferenceTimelineProps, keys: ReadonlySet<string>) {
  const { pictureRows, frameRate, layers, audioEditor, lighting, musicItem } = props;
  const locked = new Set(layers.filter(layer => layer.locked).map(layer => layer.id));
  const editable = (part: { layerId?: string | undefined }) => !part.layerId || !locked.has(part.layerId);
  const clips = props.clips.filter(clip => keys.has('clip:' + clip.id) && editable(clip));
  const cues = props.cues.filter(cue => keys.has('cue:' + cue.id) && editable(cue));
  const blocks = pictureRows ? [...pictureRows.inline, ...pictureRows.rows.flatMap(row => row.blocks)]
    .filter(block => keys.has('block:' + block.key) && !block.locked) : [];
  const audio = audioEditor?.tracks.flatMap(track => musicItem?.editorTracks?.locked.includes('a:' + track.id) ? []
    : track.segments.filter(segment => keys.has(audioBoxKey(track.id, segment.id))).map(segment => ({ track, segment }))) ?? [];
  const markers = lighting?.document.markers.filter(marker => keys.has('marker:' + marker.id)) ?? [];
  const lights = lighting?.document.tracks.flatMap(track => track.locked ? [] : track.clips.flatMap(clip =>
    clip.events.filter(event => keys.has('light:' + event.id)).map(event => ({ track, clip, event })))) ?? [];
  const track = musicItem?.deskTrack;
  const desk = track?.cues.filter(cue => keys.has('desk:' + cue.at)) ?? [];
  const count = clips.length + cues.length + blocks.length + audio.length + markers.length + lights.length + desk.length;
  const bounds = () => {
    const ranges = clips.map(clip => resolveTimelineClipSpan(clip, frameRate));
    const starts = ranges.map(range => range.startMs), ends = ranges.map(range => range.endMs);
    function add(start: number, duration: number) { starts.push(start); ends.push(start + duration); }
    for (const cue of cues) add(timecodeToMilliseconds(cue.timecode, frameRate), cue.durationMs ?? 0);
    for (const block of blocks) add(block.start, block.duration);
    for (const { segment } of audio) add(segment.startMs, segment.durationMs);
    for (const marker of markers) add(marker.startMs, (marker.endMs ?? marker.startMs) - marker.startMs);
    if (lighting && lights.length) {
      const map = new LightingTempoMap(lighting.document.tempos);
      for (const { clip, event } of lights) add(lightingEventTime(clip, event, map), 0);
    }
    if (track) for (const cue of desk) add(deskCueTime(track, cue), 0);
    return { start: starts.reduce((a, b) => Math.min(a, b), Infinity), end: ends.reduce((a, b) => Math.max(a, b), 0) };
  };
  return { clips, cues, blocks, audio, lights, markers, desk, count, bounds };
}

export type SelectedParts = ReturnType<typeof selectedTimelineParts>;

/** The store receives one command. No intermediate selection can be broadcast or enter history. */
export function removeSelectionCommand(itemId: string, parts: SelectedParts, audio?: LinkCommand): LinkCommand {
  const commands: LinkCommand[] = [];
  const removeEffects = parts.blocks.flatMap(block => block.kind === 'effect'
    ? block.clipIds.map(clipId => ({ clipId, effectId: block.id })) : []);
  if (removeEffects.length) commands.push(editClipPicturesCommand(itemId, removeEffects.map(entry => entry.clipId), { removeEffects }));
  const cuts = parts.blocks.filter(block => 'before' in block);
  if (cuts.length) commands.push(editClipPicturesCommand(itemId, cuts.map(block => block.parent.id), { transition: null, durationMs: 0 }));
  for (const block of parts.blocks) {
    if ('scene' in block) commands.push(replaceActionCommand(itemId, block.parent.id, sceneTransition(block.scene, '')));
  }
  const content: ContentRef[] = [...parts.clips.map(clip => ({ kind: 'clip' as const, id: clip.id })),
    ...parts.cues.map(cue => ({ kind: 'cue' as const, id: cue.id }))];
  if (content.length) commands.push(removeContentCommand(itemId, content));
  const points = parts.lights.map(({ event }) => event.id);
  const markers = new Set(parts.markers.map(marker => marker.id));
  const places = new Set(parts.desk.map(cue => cue.at));
  if (audio) commands.push(audio);
  return {
    id: crypto.randomUUID(), label: '删除选中的 ' + parts.count + ' 项内容',
    ...(!commands.length && { scope: 'lighting' as const }),
    execute(project) {
      const song = project.rundown.find(item => item.id === itemId);
      if (!song || (!!parts.audio.length !== !!audio)) throw new Error('节目已经变化，请重新选择');
      let next = project;
      if (points.length || markers.size) {
        if (!song.lighting) throw new Error('灯光内容已经变化，请重新选择');
        const doc = removeLightingEffects(song.lighting, points);
        next = setLightingCommand(itemId, { ...doc, markers: doc.markers.filter(marker => !markers.has(marker.id)) }).execute(next);
      }
      if (places.size) {
        if (!project.desk || !song.deskTrack) throw new Error('软件控台场景已经变化，请重新选择');
        const track = { ...song.deskTrack, cues: song.deskTrack.cues.filter(cue => !places.has(cue.at)) };
        next = deskEditCommand(project.desk, { id: itemId, track }).execute(next);
      }
      return commands.reduce((value, command) => command.execute(value), next);
    },
    undo: before => before
  };
}
