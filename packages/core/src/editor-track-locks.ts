import type { ReferenceAudio, RundownItem, RundownItemContent } from '@tb/schema';
import { audioTracks } from './audio-edit';

export function assertAudioTrackLocks(item: RundownItem, next: ReferenceAudio | null): void {
  if (!item.referenceAudio || !item.editorTracks?.locked.length) return;
  const locks = new Set(item.editorTracks.locked);
  const tracks = new Map((next ? audioTracks(next) : []).map(track => [track.id, track]));
  for (const track of audioTracks(item.referenceAudio)) {
    if (!locks.has('a:' + track.id)) continue;
    const other = tracks.get(track.id);
    if (!other || JSON.stringify({ ...track, title: '' }) !== JSON.stringify({ ...other, title: '' })) {
      throw new Error('请先解锁音轨，再修改');
    }
  }
}

function lockedBlocks(content: RundownItemContent, keys: Set<string>): Map<string, string> {
  const blocks = new Map<string, string>();
  for (const clip of [...content.referenceMediaClips, ...content.cues]) for (const effect of clip.effects ?? []) {
    const key = JSON.stringify([clip.id, effect.id]);
    if (keys.has(key)) blocks.set(key, JSON.stringify(['timecode' in clip ? clip.timecode : clip.startTimecode, effect]));
  }
  for (const cue of content.cues) for (const action of cue.actions) {
    if (action.kind !== 'obs.setProgramScene' || !action.transition) continue;
    const key = JSON.stringify([cue.id, action.id]);
    if (keys.has(key)) blocks.set(key, JSON.stringify([cue.timecode, action.transition]));
  }
  return blocks;
}

/** Inspect both ends of a move. Editing or deleting the owner must not move or erase a locked child. */
export function assertContentTrackLocks(item: RundownItem, next: RundownItemContent): void {
  const layers = new Set(item.visualLayers.filter(layer => layer.locked).map(layer => layer.id));
  if (layers.size) {
    const protectedContent = (content: RundownItemContent) => JSON.stringify([
      content.referenceMediaClips.filter(clip => clip.layerId && layers.has(clip.layerId)),
      content.cues.filter(cue => cue.layerId && layers.has(cue.layerId))
    ]);
    if (protectedContent(item) !== protectedContent(next) || next.visualLayers.filter(layer => layers.has(layer.id)).length !== layers.size) {
      throw new Error('请先解锁画面轨道，再修改片段');
    }
  }
  if (!item.editorTracks?.locked.length) return;
  const locks = new Set(item.editorTracks.locked);
  const keys = new Set(item.editorTracks.groups.flatMap(group => locks.has(group.id) ? group.blocks : []));
  if (!keys.size) return;
  const before = lockedBlocks(item, keys), after = lockedBlocks(next, keys);
  for (const [key, value] of before) {
    if (after.get(key) !== value) throw new Error('请先解锁关联的特效或转场轨道，再修改片段');
  }
}
