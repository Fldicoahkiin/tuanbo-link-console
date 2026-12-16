import { expect, it } from 'vitest';
import type { DeskTrack } from '@tb/schema';
import { deskPoint } from '@tb/core/link';
import { deskCueWindow } from './DeskCueLane';
import { timelineLayout } from './timeline-layout';

const track: DeskTrack = { delay: 200, bpm: 120, cues: Array.from({ length: 10000 }, (_, i) => ({
  at: i * 1000, slot: i % 3, fade: 10, auto: false
})) };
it('一万个 Cue 只取当前窗口和跨过左边缘的场景，时间位置与播放一致', () => {
  const points = deskCueWindow({ track, view: { left: 150, width: 200 }, scale: 100, duration: 10000000 });
  expect(points.map(p => Math.round(p.left))).toEqual([120, 220, 320]);
  for (const p of points) {
    expect(deskPoint(track, p.ms).cue).toBe(p.cue);
    expect(deskPoint(track, p.ms - 1).cue).not.toBe(p.cue);
  }
  expect(deskCueWindow({ track, view: { left: 0, width: 500 }, scale: 100, duration: 1200 })).toHaveLength(1);
});
it.each([false, true])('附加软件控台轨道不改变原有画面、灯光和音频位置，灯光工作台 %s', lightingWorkspace => {
  const common = { layers: [], lightingWorkspace, referenceAudio: null, pixelRow: true };
  const before = timelineLayout(common, 800, 100, 20);
  const after = timelineLayout({ ...common, deskRow: true }, 800, 100, 20);
  expect(before.visualTracks).toEqual(after.visualTracks);
  expect(before.audioTop).toEqual(after.audioTop);
  expect(after.headingStyle.gridTemplateRows).toBe(after.contentStyle.gridTemplateRows);
  expect(String(after.contentStyle.gridTemplateRows)).toContain('50px 50px');
});
