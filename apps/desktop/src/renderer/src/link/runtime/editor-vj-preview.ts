import { phosphorPictureAt, phosphorScope, vjPictureAt, vjTimelineCues } from '@tb/core/link';
import type { LinkProject } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';

// A drag can cross hundreds of frames without changing the document. Compile only once per version.
const plans = new WeakMap<LinkProject, Map<string, ReturnType<typeof vjTimelineCues>>>();
function plan(project: LinkProject, itemId: string) {
  const songs = plans.get(project) ?? new Map<string, ReturnType<typeof vjTimelineCues>>();
  const existing = songs.get(itemId);
  if (existing) return existing;
  const cues = vjTimelineCues(project, itemId);
  songs.set(itemId, cues);
  plans.set(project, songs);
  return cues;
}

/** The player can change generation on release. Only the owner of a still-held drag responds. */
export async function finishVjDrag(itemId: string): Promise<void> {
  const { project, sessionId } = useDocumentStore.getState();
  if (project) await desktop.locateVj({ sessionId, projectId: project.projectId, itemId, positionMs: 0,
    scrubbing: 'finish', scope: [], targets: [], picture: null });
}

export type PreviousVjSong = { project: LinkProject; itemId: string };

/** Release the last clip on a cut, mute, undo or song change even when the new timeline is empty. */
export async function previewVjPosition(itemId: string, position: number, current: () => boolean, scrubbing = false, previous?: PreviousVjSong): Promise<void> {
  const { project, path, sessionId } = useDocumentStore.getState();
  if (!project || !current()) return;
  const cues = plan(project, itemId);
  const before = previous && previous.project.projectId === project.projectId ? plan(previous.project, previous.itemId) : [];
  if (!cues.length && !before.length) return;
  if (previous?.itemId === itemId && JSON.stringify(before) === JSON.stringify(cues)) return;
  const context = { sessionId, projectId: project.projectId, itemId, positionMs: Math.max(0, position), scrubbing };
  if (scrubbing) return desktop.locateVj({ ...context, scope: [], targets: [], picture: null });
  const rows = phosphorScope(cues);
  const scope = rows.length ? rows : phosphorScope(before);
  const targets = phosphorPictureAt(cues, position);
  const clear = before.some(cue => cue.until !== undefined && cue.action.kind !== 'vj.phosphorColumn');
  const picture = path ? vjPictureAt(project, path, itemId, cues, position, clear) : null;
  if (current() && (scope.length || targets.length || picture)) await desktop.locateVj({ ...context, targets, scope, picture });
}
