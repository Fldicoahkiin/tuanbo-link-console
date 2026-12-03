import { describe, expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, pixelTrackSchema, serializeLinkProject, type PixelTrack } from '@tb/schema';
import { pixelCueAt, renderPixelFrame, setPixelTrackCommand } from './pixel-track';

const track: PixelTrack = { width: 4, height: 2, cues: [{ id: 'one', name: '追光', startMs: 100, durationMs: 1200,
  color: '#ff0000', secondColor: '#0011ff', periodMs: 400, effect: 'chase' }] };
function frame(ms: number) {
  const pixels = new Uint8ClampedArray(32);
  renderPixelFrame(track, pixelCueAt(track, ms), ms, pixels);
  return [...pixels];
}

describe('节目灯箱', () => {
  it('定位和重放按歌曲位置得到同一帧，边界以外熄灭', () => {
    expect(frame(100)).toEqual(frame(500));
    expect(frame(200)).not.toEqual(frame(100));
    expect(frame(99)).toEqual(frame(1300));
    expect(frame(100).slice(0, 4)).toEqual([255, 0, 0, 255]);
    expect(frame(100).slice(0, 16)).toEqual(frame(100).slice(16));
  });
  it('保存、重开和撤销，普通工程保持原格式', () => {
    const project = parseLinkProject({ ...createEmptyLinkProject('演出'), rundown: [{ id: 'song', title: '歌' }] });
    const edit = setPixelTrackCommand('song', track);
    const saved = edit.execute(project);
    expect(saved.schemaVersion).toBe(5);
    expect(parseLinkProject(JSON.parse(serializeLinkProject(saved))).rundown[0]!.pixelTrack).toEqual(track);
    expect(() => parseLinkProject({ ...saved, schemaVersion: 4 })).toThrow();
    expect(edit.undo(project)).toBe(project);
    expect(project.schemaVersion).toBe(1);
    expect(() => pixelTrackSchema.parse({ ...track, cues: [...track.cues, ...track.cues] })).toThrow();
  });
});
