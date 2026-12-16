import { expect, it } from 'vitest';
import { createEmptyLinkProject, groupPixel, parseLinkProject, pixelStageSchema, serializeLinkProject, type PixelGroup } from '@tb/schema';
import { resolvePixelStage, setPixelStageCommand } from './pixel-stage';

const bar: PixelGroup = { id: 'left', name: '左墙', x: 0, y: 0, width: 2, height: 2, layout: 'snakeRows',
  reverse: false, port: 1, universe: 2, channel: 510, channels: 'GRB' };
const stage = { width: 4, height: 2, groups: [bar] };
it('配灯保存一次后新歌取同一布局，旧歌保留独立配灯，撤销恢复原工程', () => {
  const original = parseLinkProject({ ...createEmptyLinkProject('演出'), schemaVersion: 7, rundown: [
    { id: 'a', title: 'A' }, { id: 'b', title: 'B', pixelTrack: { width: 1, height: 1, points: [[0,0,0]], cues: [] } }] });
  const cmd = setPixelStageCommand('a', stage);
  const next = cmd.execute(original);
  expect(next.schemaVersion).toBe(12);
  const saved = parseLinkProject(JSON.parse(serializeLinkProject(next)));
  expect(saved.pixelStage).toEqual(stage);
  const effective = resolvePixelStage(saved.rundown[0]!.pixelTrack!, saved.pixelStage);
  expect(effective.points).toEqual([[0,0,0],[1,0,0],[1,1,0],[0,1,0]]);
  expect(resolvePixelStage(saved.rundown[1]!.pixelTrack!, saved.pixelStage)).toBe(saved.rundown[1]!.pixelTrack);
  expect(groupPixel(bar, 1)).toEqual({ x: 1, y: 0, universe: 3, channel: 1 });
  expect(cmd.undo(original)).toBe(original);
});
it('舞台保存拒绝位置重复、域内地址冲突和越界，跨接收器允许域号相同', () => {
  const other = { ...bar, id: 'other', x: 2 };
  expect(pixelStageSchema.safeParse({ ...stage, groups: [bar, other] }).success).toBe(false);
  expect(pixelStageSchema.safeParse({ ...stage, groups: [bar, { ...other, port: 2 }] }).success).toBe(true);
  expect(pixelStageSchema.safeParse({ ...stage, groups: [bar, { ...other, x: 0, port: 2 }] }).success).toBe(false);
  expect(pixelStageSchema.safeParse({ ...stage, groups: [{ ...bar, channel: 512 }] }).success).toBe(false);
});
