import { createObsProgramSnapshot, liveRevisionEffect } from '@tb/core/link';
import type { LinkProject, ObsProgramSnapshot } from '@tb/schema';

type Document = { project: LinkProject; revision: number };

/** The audio element plays the song. Local audition asks OBS only for its pictures. */
function previewSnapshot({ project, revision }: Document, itemId: string): ObsProgramSnapshot {
  const snapshot = createObsProgramSnapshot(project, itemId, revision);
  snapshot.assets = snapshot.assets.filter(asset => asset.kind !== 'audio');
  const visual = new Set(snapshot.assets.map(asset => asset.id));
  snapshot.item.referenceMediaClips = snapshot.item.referenceMediaClips.filter(clip => visual.has(clip.assetId))
    .map(clip => ({ ...clip, embeddedAudioEnabled: false }));
  return snapshot;
}

export class EditorPreviewRevision {
  private previous: Document;
  private picture: LinkProject;
  readonly initial: ObsProgramSnapshot;

  constructor(private readonly started: Document, private readonly itemId: string) {
    this.previous = started;
    this.picture = started.project;
    this.initial = previewSnapshot(started, itemId);
  }

  changed(project: LinkProject, revision: number): ObsProgramSnapshot | undefined {
    if (revision <= this.previous.revision) return;
    const before = this.previous;
    this.previous = { project, revision };
    if (!liveRevisionEffect(before.project, project, { itemId: this.itemId, started: this.started.project, picture: this.picture }).picture) return;
    this.picture = project;
    return previewSnapshot(this.previous, this.itemId);
  }
}
