import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { StageIdentify, StageStopResult } from '@tb/schema';

const showChanged = 'onPC 已切换 Show，原 Show 的认灯状态无法核对。';

export function useStageIdentification(setLive: (live: boolean) => void, setMessage: Dispatch<SetStateAction<string>>) {
  const generation = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const stopping = useRef<Promise<StageStopResult> | null>(null);
  const [stopPending, setStopPending] = useState(false);
  const forget = useCallback(() => {
    window.clearTimeout(timer.current);
    return ++generation.current;
  }, []);
  useEffect(() => () => { forget(); }, [forget]);

  const stopIdentification = useCallback(async (leave: boolean) => {
    const current = forget();
    if (!stopping.current) {
      setStopPending(true);
      stopping.current = window.tbLink.stopStageIdentification().finally(() => {
        stopping.current = null;
        setStopPending(false);
      });
    }
    const result = await stopping.current;
    if (leave) setLive(false);
    if (generation.current === current)
      setMessage(result === 'showChanged' ? showChanged : result === 'idle' ? '当前没有认灯输出' : '认灯已停止');
  }, [forget, setLive, setMessage]);

  async function start(input: StageIdentify) {
    if (stopping.current) throw new Error('正在停止上一次认灯');
    const current = forget();
    const receipt = await window.tbLink.identifyStageRow(input);
    if (generation.current !== current) return;
    const started = input.walk ? '已启动 ' + input.ids.length + ' 台走灯。' : '已启动短亮。';
    setMessage(started);
    // A timer only schedules a read. Only the owning onPC session can confirm release.
    async function check(last: boolean) {
      if (current !== generation.current) return;
      let message: string;
      try {
        const status = await window.tbLink.readStageIdentification(receipt.id);
        if (current !== generation.current) return;
        if (status === 'active' && !last) {
          timer.current = window.setTimeout(() => void check(true), 3000);
          return;
        }
        message = status === 'released' ? 'onPC 已确认本次认灯结束。' : status === 'showChanged' ? showChanged
          : status === 'active' ? 'onPC 仍保留本次认灯，请点「停止认灯」。' : '本次认灯已切换，无法核对之前的输出。';
      } catch (error) {
        if (current !== generation.current) return;
        message = '无法核对认灯是否结束，请检查 onPC。' + (error instanceof Error ? error.message : String(error));
      }
      setMessage(previous => previous === started ? message : previous);
    }
    timer.current = window.setTimeout(() => void check(false), receipt.checkAfterMs + 200);
  }
  return { start, stopIdentification, stopPending };
}
