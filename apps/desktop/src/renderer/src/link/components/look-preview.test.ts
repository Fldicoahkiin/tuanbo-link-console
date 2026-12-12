import { expect, it, vi } from 'vitest';
import type { ManagedMediaEvent } from '@tb/core/link';
import { LookPreview } from './look-preview';

it('OBS 忙时只留下最后一次调整，离开后不发送旧值', async () => {
  let done = () => {};
  const seen: number[] = [];
  const fail = vi.fn();
  const preview = new LookPreview(event => new Promise<void>(resolve => {
    seen.push(event.frameNumber);
    done = resolve;
  }), fail);
  const move = (frameNumber: number) => preview.push({ frameNumber } as ManagedMediaEvent);
  for (let index = 0; index < 500; index++) move(index);
  expect(seen).toEqual([0]);
  done();
  await new Promise(resolve => setImmediate(resolve));
  expect(seen).toEqual([0, 499]);
  move(500);
  preview.close();
  done();
  await new Promise(resolve => setImmediate(resolve));
  expect(seen).toEqual([0, 499]);
  expect(fail).not.toHaveBeenCalled();
});
