import { expect, it } from 'vitest';
import type { StagePlan } from '@tb/schema';
import { stagePositionQueue } from './useStageLivePositions';

it('原生回读期间仅保留最新位置，首个失败清除待发位置', async () => {
  let release = () => {};
  const received: StagePlan[] = [],
    failures: unknown[] = [];
  const queue = stagePositionQueue(
    async (plan) => {
      received.push(plan);
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      if (plan.audience === 'right') throw new Error('已切换 Show');
    },
    (error) => failures.push(error),
  );
  const a: StagePlan = { version: 1, audience: 'bottom', rows: [] };
  const b: StagePlan = { ...a, audience: 'left' },
    c: StagePlan = { ...a, audience: 'top' };
  queue.offer(a);
  queue.offer(b);
  queue.offer(c);
  expect(received).toEqual([a]);
  release();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  expect(received).toEqual([a, c]);
  release();
  await queue.settle();
  queue.offer({ ...a, audience: 'right' });
  queue.offer(a);
  release();
  await queue.settle();
  expect(received).toHaveLength(3);
  expect(failures).toHaveLength(1);
  queue.offer(b);
  expect(received).toHaveLength(3);
  queue.resume();
  queue.offer(c);
  release();
  await queue.settle();
  expect(received.at(-1)).toBe(c);
});

it('关闭时清掉等待的灯位，仍等待已发送的回读，再开启只发送最新草图', async () => {
  const before: StagePlan = { version: 1, audience: 'bottom', rows: [] };
  const older: StagePlan = { ...before, audience: 'top' };
  const latest: StagePlan = { ...before, audience: 'left' };
  const received: StagePlan[] = [];
  let release = () => {};
  const queue = stagePositionQueue(async (plan) => {
    received.push(plan);
    await new Promise<void>((resolve) => { release = resolve; });
  }, (error) => { throw error; });
  const preview = queue.offer;
  preview(before);
  preview(older);
  queue.pause();
  preview(older);
  const inFlight = queue.settle();
  release();
  await inFlight;
  expect(received).toEqual([before]);
  queue.resume();
  preview(latest);
  expect(received).toEqual([before, latest]);
  queue.pause();
  release();
  await queue.settle();
  preview(older);
  expect(received).toEqual([before, latest]);
});
