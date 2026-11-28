import { useEffect, useMemo, useState } from 'react';
import type { StagePlan } from '@tb/schema';
import { writableStageRows } from '@tb/core/link';

// Keep only the latest mouse position while onPC is verifying the preceding one.
export function stagePositionQueue(send: (plan: StagePlan) => Promise<void>, failed: (error: unknown) => void) {
  let pending: StagePlan | null = null;
  let running: Promise<void> | null = null;
  let accepting = true;
  const pause = () => {
    accepting = false;
    pending = null;
  };
  const drain = async () => {
    try {
      while (pending) {
        const next = pending;
        pending = null;
        await send(next);
      }
    } catch (error) {
      pause();
      failed(error);
    } finally {
      running = null;
    }
  };
  return {
    offer: (plan: StagePlan) => {
      if (!accepting) return;
      pending = plan;
      running ??= drain();
    },
    settle: () => running ?? Promise.resolve(),
    pause,
    resume: () => { accepting = true; },
  };
}

export function useStageLivePositions(token: string) {
  const [mode, setMode] = useState<'on' | 'off' | 'failed'>('on');
  const [readback, setReadback] = useState({ pending: false, text: '等待修改米制灯位' });
  const queue = useMemo(() => {
    let hasMetricPreview = false;
    return stagePositionQueue(
      async (plan) => {
        const metric = writableStageRows(plan).length > 0;
        if (!metric && !hasMetricPreview) {
          setReadback({ pending: false, text: '仅保存草图 · 尚无米制灯位' });
          return;
        }
        // A failed verification may still have moved a fixture. Allow an explicit undo to restore it.
        if (metric) hasMetricPreview = true;
        setReadback({ pending: true, text: '正在同步到 onPC…' });
        const result = await window.tbLink.saveStagePlan({ token, plan, live: true, write: false });
        if (!result.liveReadback) throw new Error('onPC 没有返回灯位核对结果');
        hasMetricPreview = metric;
        setReadback({ pending: false, text: metric ? 'onPC 已核对 · ' + result.liveReadback.fixtures + ' 台' : 'onPC 已恢复原有灯位' });
      },
      (error) => {
        setMode('failed');
        setReadback({ pending: false, text: '实时同步中断。' + (error instanceof Error ? error.message : String(error)) });
      },
    );
  }, [token]);
  useEffect(() => {
    queue.resume();
    return queue.pause;
  }, [queue]);
  return {
    enabled: mode === 'on',
    status: mode === 'off'
      ? (readback.pending ? '实时同步已关闭 · 正在核对最后一次发送' : '实时同步已关闭')
      : readback.text,
    settle: queue.settle,
    preview: queue.offer,
    toggle: (value: boolean, plan: StagePlan | null) => {
      setMode(value ? 'on' : 'off');
      if (value) {
        queue.resume();
        if (plan) queue.offer(plan);
      } else {
        queue.pause();
      }
    },
  };
}
