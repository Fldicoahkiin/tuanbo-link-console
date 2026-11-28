import { describe, expect, it } from 'vitest';
import type { StageInventory } from '@tb/schema';
import { stagePoseEdits, verifyStage } from './ma2-stage-geometry';

const position = { x: 1, y: 2, z: 0.35 };
const lamp = { id: 38, name: 'Beam', type: '380', instances: 1, patches: ['1'], position, rotation: { x: 0, y: 0, z: 0 } };
const before: StageInventory = { fixtures: [lamp], candidates: [], presets: [], warnings: [] };
const target = { id: lamp.id, position, rotation: { x: 540, y: 0, z: 330 }, source: 'show' as const };

describe('onPC 安装朝向', () => {
  it('一个毫米的位置差必须发送 Move3D，读回旧位置时不能通过', () => {
    const original = { ...before, fixtures: [{ ...lamp, position: { x: 3, y: 0, z: 0 } }] };
    const moved = { ...target, position: { x: 3.001, y: 0, z: 0 }, rotation: null };
    expect(stagePoseEdits(original, [moved])[0]).toContain('Move3D At 3.001 0 0');
    expect(() => verifyStage(original, original, new Map([[38, moved]]))).toThrow('灯号 38');
    const actual = { ...original, fixtures: [{ ...lamp, position: { ...moved.position, x: 3.0009999 } }] };
    expect(() => verifyStage(actual, original, new Map([[38, moved]]))).not.toThrow();
    expect(stagePoseEdits(actual, [moved])).toEqual([]);
  });
  it('输入超过半圈时发送 onPC 能接受的等效角度，回读后不重复发送', () => {
    const [commands] = stagePoseEdits(before, [target]);
    expect(commands).toContain('Rotate3D At 180 0 -30');
    expect(commands).not.toContain('Move3D');
    const native = { ...before, fixtures: [{ ...lamp, rotation: { x: -180, y: 0, z: -30 } }] };
    expect(() => verifyStage(native, before, new Map([[38, target]]))).not.toThrow();
    expect(stagePoseEdits(native, [target])).toEqual([]);
  });
  it('不将错误的朝向标成成功，返回对应灯号和实际读数', () => {
    expect(() => verifyStage(before, before, new Map([[38, target]]))).toThrow('灯号 38 的安装朝向未核对通过。预期 X/Y/Z 540 / 0 / 330°，onPC 中为 0 / 0 / 0°');
  });
});
