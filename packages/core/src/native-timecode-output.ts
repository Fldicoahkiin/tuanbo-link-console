import type { NativePlayerStatus } from '@tb/schema';

/** The song's timecode output as already shown: the error that turned it red, the recovery already announced. */
export type TimecodeOutputMemory = { error: string | null; recoveredAt: string | null };
export const idleTimecodeOutput: TimecodeOutputMemory = { error: null, recoveredAt: null };

/**
 * What one engine status changes for the song's timecode output. A new error turns it red once.
 * When the same port came back and timecode resumed (authorised 2026-10-24), that red is cleared
 * if it is still the one shown, and the recovery is announced once.
 */
export function timecodeOutputChange(memory: TimecodeOutputMemory, status: Pick<NativePlayerStatus, 'mtcError' | 'mtcRecovered'>, fault: string | null | undefined): {
  memory: TimecodeOutputMemory; fault: string | null; clearFault: boolean; notice: string | null;
} {
  const recovered = status.mtcRecovered;
  if (recovered && recovered.recoveredAt !== memory.recoveredAt) {
    return { memory: { error: null, recoveredAt: recovered.recoveredAt }, fault: null,
      clearFault: memory.error !== null && fault === timecodeFault(memory.error),
      notice: `时间码中断 ${(recovered.durationMs / 1000).toFixed(1)} 秒后已恢复（${recovered.portName}）` };
  }
  if (status.mtcError && status.mtcError !== memory.error) {
    return { memory: { ...memory, error: status.mtcError }, fault: timecodeFault(status.mtcError), clearFault: false, notice: null };
  }
  return { memory, fault: null, clearFault: false, notice: null };
}

/** Observe only. No extra clock, port reopen or replay. Even at 24 fps a
 * quarter-frame group takes two frames, so 250 ms covers three full groups. */
const SEND_CONFIRMATION_MS = 250;
export type TimecodeProgress = { sinceMs: number; observedGap: boolean; sentPositionMs: number | null; warning: string | null };

export function timecodeProgress(last: TimecodeProgress | null, previous: NativePlayerStatus | null,
  status: NativePlayerStatus): TimecodeProgress | null {
  if (status.status !== 'playing' || !status.mtcPortName || status.mtcError || status.audioError) return null;
  const advanced = status.mtcSent > (previous?.mtcSent ?? 0);
  if (advanced || !last || !previous || previous.itemId !== status.itemId || previous.mtcPortName !== status.mtcPortName
    || previous.positionMs > status.positionMs || previous.mtcSent > status.mtcSent) {
    return { sinceMs: status.positionMs, observedGap: false, sentPositionMs: advanced ? status.offsetMs + status.positionMs : null, warning: null };
  }
  // One delayed observation can straddle a seek or a transient interruption.
  // Require two distinct advances of the audio clock without a new send.
  if (last.warning || previous.positionMs === status.positionMs) return last;
  if (!last.observedGap) return { ...last, observedGap: true };
  if (status.positionMs - last.sinceMs < SEND_CONFIRMATION_MS) return last;
  return { ...last, sentPositionMs: null,
    warning: `音乐播放到 ${(last.sinceMs / 1000).toFixed(2)} 秒后，接口「${status.mtcPortName}」没有新的发码记录。请检查 MIDI 线和控台的时间码读数` };
}

function timecodeFault(error: string): string { return `时间码没有发出，音频照常播放。原因：${error}`; }
