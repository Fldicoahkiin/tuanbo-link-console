import { describe, expect, it, vi } from 'vitest';
import type { VjGeometryDrag, VjRegion } from '@tb/schema';
import { VjGeometrySender } from './vj-geometry-drag';

const destination = { regionId: 'region', connection: 1,
  monitor: { monitorIndex: 1, monitorName: 'LED', monitorWidth: 1920, monitorHeight: 1080, monitorPositionX: 1920, monitorPositionY: 0 } };
const position = (left: number) => ({ kind: 'destination' as const, value: { left, right: left + 40, top: 0, bottom: 50 } });

describe('VJ 大屏拖动发送', () => {
  it('慢响应时只发最新位置，松手优先发最终值', async () => {
    vi.useFakeTimers();
    try {
      let unblock: (() => void) | undefined;
      const phases: string[] = [];
      const values: number[] = [];
      const send = vi.fn(async (request: VjGeometryDrag): Promise<VjRegion[] | null> => {
        phases.push(request.phase);
        if (request.phase !== 'cancel' && request.geometry.kind === 'destination') values.push(request.geometry.value.left);
        if (request.phase === 'begin') await new Promise<void>(resolve => { unblock = resolve; });
        return request.phase === 'finish' ? [] : null;
      });
      const settled = vi.fn();
      const drag = new VjGeometrySender(destination, 'destination', send, settled);
      drag.preview(position(1));
      await vi.advanceTimersByTimeAsync(1);
      drag.preview(position(5));
      drag.preview(position(15));
      expect(phases).toEqual(['begin']);
      unblock?.();
      await vi.advanceTimersByTimeAsync(50);
      expect(values).toEqual([1, 15]);
      drag.preview(position(21));
      drag.finish(position(22));
      await vi.runAllTimersAsync();
      expect(phases).toEqual(['begin', 'move', 'finish']);
      expect(values).toEqual([1, 15, 22]);
      expect(settled).toHaveBeenCalledExactlyOnceWith([]);
    } finally { vi.useRealTimers(); }
  });
});
