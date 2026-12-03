import { z } from 'zod';
import { ITEMS_CHANGE_LIMITS, linkProjectSchema, rundownItemSchema, validateLinkProjectRelations, type LinkProject, type NativeProgramItemsChange, type RundownItem } from '@tb/schema';

/**
 * A version of the window's project as an increment on the one before it (0.5.9 S9, design 02 §3.3, §3.7). The window
 * finds what changed by reference: the document store keeps every branch an edit did not touch (shareProjectStructure),
 * so a song that is the same object is the same song. The program puts the increment on the version it has, and the
 * result is what the whole document would have given: each changed song through `rundownItemSchema`, the rest of the
 * project through the project's own fields, then `validateLinkProjectRelations` over the whole project (ids, cues and
 * clips against the media and the other songs), as `parseLinkProject` does for a whole document.
 */

type ProjectShell = Omit<LinkProject, 'rundown'>;
/** The project's own fields, parsed as the whole project parses them; the relations are checked on the whole project. */
const projectShellSchema = z.object(linkProjectSchema.shape).omit({ rundown: true });


/** What changed from `before` to `after`; null when it does not fit an increment (ITEMS_CHANGE_LIMITS: many songs
 * changed, or one very large song): the whole document goes then. */
export function projectItemsChange(before: LinkProject, after: LinkProject): NativeProgramItemsChange | null {
  const previous = new Map(before.rundown.map(item => [item.id, item]));
  const changed = after.rundown.filter(item => previous.get(item.id) !== item);
  const kept = new Set(after.rundown.map(item => item.id));
  const removed = before.rundown.filter(item => !kept.has(item.id)).map(item => item.id);
  if (changed.length > ITEMS_CHANGE_LIMITS.songs || removed.length > ITEMS_CHANGE_LIMITS.songs) return null;
  // The program keeps its own order with the removed songs left out unless told another (applyProjectItemsChange).
  const remaining = before.rundown.filter(item => kept.has(item.id));
  const sameOrder = remaining.length === after.rundown.length && after.rundown.every((item, index) => remaining[index]!.id === item.id);
  if (!sameOrder && after.rundown.length > ITEMS_CHANGE_LIMITS.order) return null;
  const shellChanged = shellKeys(before, after).some(key => before[key] !== after[key]);
  const items: string[] = [];
  const patches: ItemPatch[] = [];
  for (const item of changed) {
    const base = previous.get(item.id);
    if (base && timelineFields.some(field => item[field].length >= 512 || base[field].length >= 512)) {
      const patch = itemPatch(base, item);
      if (patch) { patches.push(patch); continue; }
    }
    items.push(JSON.stringify(item));
  }
  const shell = shellChanged ? JSON.stringify(shellOf(after)) : undefined;
  if (items.some(item => item.length > ITEMS_CHANGE_LIMITS.songLength) || (shell?.length ?? 0) > ITEMS_CHANGE_LIMITS.shellLength) return null;
  return {
    kind: 'items', items, removed, ...(patches.length ? { patches } : {}),
    ...(sameOrder ? {} : { order: after.rundown.map(item => item.id) }),
    ...(shell === undefined ? {} : { shell })
  };
}

/** `base` with `change` on it, checked as a whole document is. Throws when the change does not fit `base`. */
export function applyProjectItemsChange(base: LinkProject, change: NativeProgramItemsChange): LinkProject {
  const songs = new Map(base.rundown.map(item => [item.id, item]));
  const changed = new Set<string>();
  for (const text of change.items) {
    const item: RundownItem = rundownItemSchema.parse(JSON.parse(text));
    if (changed.has(item.id)) throw new Error(`这一版里同一首歌出现了两次：${item.id}`);
    changed.add(item.id); songs.set(item.id, item);
  }
  for (const patch of change.patches ?? []) {
    const old = songs.get(patch.id);
    if (!old || changed.has(patch.id)) throw new Error('这一版的时间线修改和原节目对不上');
    changed.add(patch.id);
    songs.set(patch.id, applyItemPatch(old, patch));
  }
  for (const id of change.removed) {
    if (changed.has(id) || !songs.delete(id)) throw new Error(`这一版要删掉的歌节目这边没有：${id}`);
  }
  const order = change.order ?? base.rundown.map(item => item.id).filter(id => songs.has(id));
  if (order.length !== songs.size || new Set(order).size !== order.length || order.some(id => !songs.has(id))) {
    throw new Error('这一版的歌曲顺序和歌曲对不上');
  }
  const shell: ProjectShell = change.shell === undefined ? shellOf(base) : projectShellSchema.parse(JSON.parse(change.shell));
  const project: LinkProject = { ...shell, rundown: order.map(id => songs.get(id)!) };
  validateLinkProjectRelations(project);
  return project;
}

type ItemPatch = NonNullable<NativeProgramItemsChange['patches']>[number];
const timelineFields = ['cues', 'referenceMediaClips', 'visualLayers'] as const;
const headerSchema = rundownItemSchema.omit({ cues: true, referenceMediaClips: true, visualLayers: true });

function itemHeader({ cues, referenceMediaClips, visualLayers, ...header }: RundownItem) {
  void cues; void referenceMediaClips; void visualLayers;
  return header;
}

function itemPatch(base: RundownItem, item: RundownItem): ItemPatch | null {
  const before = itemHeader(base), after = itemHeader(item);
  const keys = Object.keys(headerSchema.shape) as (keyof typeof after)[];
  const header = keys.some(key => before[key] !== after[key]) ? JSON.stringify(after) : undefined;
  if (header && header.length > ITEMS_CHANGE_LIMITS.songLength) return null;
  const ranges: ItemPatch['ranges'] = [];
  for (const field of timelineFields) {
    const a = base[field], b = item[field];
    if (a === b) continue;
    let start = 0, oldEnd = a.length, newEnd = b.length;
    while (start < oldEnd && start < newEnd && a[start] === b[start]) start++;
    while (oldEnd > start && newEnd > start && a[oldEnd - 1] === b[newEnd - 1]) { oldEnd--; newEnd--; }
    if (newEnd === start && oldEnd === start) continue;
    if (newEnd - start > 4096) return null;
    const records = JSON.stringify(b.slice(start, newEnd));
    if (records.length > ITEMS_CHANGE_LIMITS.songLength) return null;
    ranges.push({ field, start, remove: oldEnd - start, records });
  }
  return { id: item.id, ...(header === undefined ? {} : { header }), ranges };
}

function replaceRange<T>(rows: T[], start: number, remove: number, added: T[]): T[] {
  if (start + remove > rows.length) throw new Error('修改的片段范围超过原时间线');
  return rows.slice(0, start).concat(added, rows.slice(start + remove));
}

function applyItemPatch(old: RundownItem, patch: ItemPatch): RundownItem {
  const header = patch.header === undefined ? itemHeader(old) : headerSchema.parse(JSON.parse(patch.header));
  if (header.id !== old.id) throw new Error('修改属于另一首节目');
  const item = { ...header, cues: old.cues, visualLayers: old.visualLayers, referenceMediaClips: old.referenceMediaClips };
  const seen = new Set<string>();
  for (const { field, start, remove, records } of patch.ranges) {
    if (seen.has(field)) throw new Error('同一条时间线收到了重复的修改');
    seen.add(field);
    const added: unknown = JSON.parse(records);
    switch (field) {
      case 'cues': item.cues = replaceRange(item.cues, start, remove, rundownItemSchema.shape.cues.parse(added)); break;
      case 'visualLayers': item.visualLayers = replaceRange(item.visualLayers, start, remove, rundownItemSchema.shape.visualLayers.parse(added)); break;
      case 'referenceMediaClips': item.referenceMediaClips = replaceRange(item.referenceMediaClips, start, remove, rundownItemSchema.shape.referenceMediaClips.parse(added)); break;
    }
  }
  return item;
}

function shellOf(project: LinkProject): ProjectShell {
  const { rundown, ...shell } = project;
  void rundown;
  return shell;
}
function shellKeys(before: LinkProject, after: LinkProject): (keyof ProjectShell)[] {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  keys.delete('rundown');
  return [...keys].filter((key): key is keyof ProjectShell => key in projectShellSchema.shape);
}
