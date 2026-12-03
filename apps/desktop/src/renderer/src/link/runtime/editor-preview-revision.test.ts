import { expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
import { EditorPreviewRevision } from './editor-preview-revision';

it('P1 工程的本地试听只给改过的画面送一版，视频静音、音效轨不交给 OBS', () => {
  const sha256 = 'a'.repeat(64), startTimecode = { hours: 0, minutes: 0, seconds: 0, frames: 0 };
  const doc = parseLinkProject({ ...createEmptyLinkProject('试听'), playbackSource: 'p1',
    mediaAssets: ['video', 'audio'].map(kind => ({ id: kind, kind, name: kind, relativePath: 'assets/' + kind, sha256, byteLength: 99,
      durationMs: 5000, ...(kind === 'video' ? { width: 960, height: 540 } : {}) })),
    rundown: [{ id: 'song', title: '演出', cues: [], referenceMediaClips: ['video', 'audio'].map(id => ({
      id: 'clip-' + id, assetId: id, label: id, durationMs: 2000, startTimecode, embeddedAudioEnabled: true
    })) }] });
  const follow = new EditorPreviewRevision({ project: doc, revision: 7 }, 'song');
  const song = doc.rundown[0]!;
  const moved = { ...doc, rundown: [{ ...song, referenceMediaClips: song.referenceMediaClips.map(clip => ({
    ...clip, startTimecode: { ...startTimecode, seconds: 12 }
  })) }] };
  const snapshot = follow.changed(moved, 8);
  expect(snapshot?.assets.map(asset => asset.kind)).toEqual(['video']);
  expect(snapshot?.item.referenceMediaClips).toMatchObject([{ assetId: 'video', embeddedAudioEnabled: false, startTimecode: { seconds: 12 } }]);
  expect(follow.changed(moved, 8)).toBeUndefined();
  expect(follow.changed({ ...moved, name: '标题' }, 9)).toBeUndefined();
  const audioEdit = { ...moved, rundown: [{ ...song, referenceAudio: { assetId: 'new', relativePath: 'music.wav', sha256, durationMs: 10000 } }] };
  expect(follow.changed(audioEdit, 10)).toBeUndefined();
});
