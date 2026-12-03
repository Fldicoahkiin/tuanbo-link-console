import { describe, expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, pixelTrackSchema, type PixelCue, type PixelTrack } from '@tb/schema';
import { compilePixelScript, formatPixelScript } from './pixel-script';
import { editPixelCue, pixelUniverseCount, renderPixelFrame, setPixelTrackCommand } from './pixel-track';

const cue: PixelCue = { id: 'matrix', name: '灯箱', effect: 'solid', color: '#ffffff', secondColor: '#000000', periodMs: 1000, startMs: 0, durationMs: 1000 };
const track: PixelTrack = { width: 1, height: 2, depth: 2, cues: [cue] };
function frame(material: PixelCue, ms: number, z = 0, sound = 0): number[] {
  const data = new Uint8ClampedArray(8); renderPixelFrame(track, material, ms, data, undefined, z, sound); return [...data];
}
describe('立体灯箱节目', () => {
  it('校验逐点接线和层号，按实际像素计算 RGBW 占域', () => {
    for (const patch of [{ points: [[0,0,2]] }, { points: [[0,0,1],[0,0,1]] }, { sliceOrder: [2,2] }, { width: 512, height: 512, depth: 2 }]) {
      expect(pixelTrackSchema.safeParse({ ...track, ...patch }).success).toBe(false);
    }
    expect(pixelUniverseCount({ width: 65, height: 1, depth: 2 }, 4)).toBe(2);
    expect(pixelUniverseCount({ width: 65, height: 1, depth: 2, points: [[0,0,1]] }, 4)).toBe(1);
  });
  it('三维灯色、音频光柱、宏渐变在素材分割后保持原相位', () => {
    expect(frame({ ...cue, effect: 'depthChase' },0,0)[0]).toBe(255);
    expect(frame({ ...cue, effect: 'depthChase' },0,1)[0]).toBe(128);
    const material: PixelCue = { ...cue, macro: { loop: true, steps: [
      { durationMs: 100, color: '#ff0000', gain: 1, fade: true }, { durationMs: 100, color: '#0000ff', gain: 1, fade: false }] },
      sound: { band: 'level', mode: 'bar', sensitivity: 1, floor: 0 } };
    const split = editPixelCue({ ...track, cues: [material] }, material, { kind: 'split', rightId: 'next', atMs: 230 });
    expect(frame(material, 250, 0, 0.5)).toEqual([0,0,0,255,128,0,128,255]);
    expect(frame(split.cues[1]!, 250, 0, 0.5)).toEqual(frame(material, 250, 0, 0.5));
  });
  it('编译绘图宏、往返保存、分层取色并拒绝有未实现指令的整个脚本', () => {
    const script = compilePixelScript('void PostRenderEffect() { Clear(BLUE); SetPixel3D(RED,0,1,1); }');
    expect(compilePixelScript(formatPixelScript(script))).toEqual(script);
    expect(() => compilePixelScript('void RenderEffect(){Clear(); Unknown();}')).toThrow('第 2 条');
    expect(frame({ ...cue, script }, 0, 1).slice(4)).toEqual([255,0,0,255]);
    expect(frame({ ...cue, script }, 0, 0).slice(4)).toEqual([0,0,255,255]);
    const project = parseLinkProject({ ...createEmptyLinkProject('演示'), rundown: [{ id: 'id', title: '节目' }] });
    const updated = setPixelTrackCommand('id', { ...track, cues: [{ ...cue, script }] }).execute(project);
    expect(updated.schemaVersion).toBe(7);
    expect(parseLinkProject(JSON.parse(JSON.stringify(updated))).rundown[0]!.pixelTrack).toEqual({ ...track, cues: [{ ...cue, script }] });
  });
});
