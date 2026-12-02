import { expect, it, vi } from 'vitest';
import { ma2PlaybackCommand, playMa2Cue } from './ma2-pool-playback';
import type { Ma2QueueWait } from './ma2-command-queue';

const wait: Ma2QueueWait = { waitedMs: 12, runningKind: 'plugin:run', sentBefore: 0 };

it('停止缺失目标仍发送精确 Off 并等待关联回执，不被存在性检查阻止', async () => {
  const guard = vi.fn();
  const command = vi.fn((line: string, match: (response: string) => string | null, beforeSend?: (queued: Ma2QueueWait) => void) => {
    beforeSend?.(wait);
    expect(line).toContain("gma.cmd('Off Sequence 19')");
    expect(line).not.toContain('getobj.handle');
    const marker = /TBLINK_PLAY_[a-f0-9]{32}/.exec(line)?.[0];
    return Promise.resolve(match(`${marker}:SENT\r\n`)!);
  });
  await expect(playMa2Cue({ command }, { target: 'sequence', sequence: 19, action: 'off' }, guard, 'stop')).resolves.toEqual(wait);
  expect(guard).toHaveBeenCalledOnce();
  await expect(playMa2Cue({ command: () => Promise.reject(new Error('连接中断')) },
    { target: 'sequence', sequence: 19, action: 'off' }, guard, 'stop')).rejects.toThrow('连接中断');
  await expect(playMa2Cue({ command: () => Promise.resolve('UNKNOWN') },
    { target: 'sequence', sequence: 19, action: 'off' }, guard, 'stop')).rejects.toThrow('没有确认');
});

it('序列池直接调用序列和小数 Cue，不制造执行器地址', () => {
  expect(ma2PlaybackCommand({ target: 'sequence', sequence: 36, action: 'go' })).toEqual({ command: 'Go Sequence 36', object: 'Sequence 36' });
  expect(ma2PlaybackCommand({ target: 'sequence', sequence: 36, action: 'off' })).toEqual({ command: 'Off Sequence 36', object: 'Sequence 36' });
  expect(() => ma2PlaybackCommand({ target: 'sequence', sequence: 36, action: 'goto' })).toThrow();
  expect(ma2PlaybackCommand({ target: 'sequence', sequence: 168, cue: '1.250', action: 'goto' })).toEqual({ command: 'Goto Cue 1.250 Sequence 168', object: 'Sequence 168 Cue 1.250' });
  expect(ma2PlaybackCommand({ target: 'executor', executor: '2.101', cue: '8', action: 'goto' }).command).toBe('Goto Cue 8 Executor 2.101');
  expect(() => ma2PlaybackCommand({ target: 'sequence', sequence: 168, cue: "1');Off All", action: 'goto' })).toThrow();
});

it('发送前验证会话，只接受关联回执，对象不存在明确失败', async () => {
  const beforeSend = vi.fn();
  const command = vi.fn((line: string, match: (response: string) => string | null, guard?: (queued: Ma2QueueWait) => void) => {
    guard?.(wait);
    expect(line).toContain("gma.show.getobj.handle('Sequence 168 Cue 1.250')");
    const marker = /TBLINK_PLAY_[a-f0-9]{32}/.exec(line)?.[0];
    expect(match(line)).toBeNull();
    return Promise.resolve(match(`${marker}:SENT\r\n`)!);
  });
  const action = { target: 'sequence' as const, sequence: 168, cue: '1.250', action: 'goto' as const };
  await playMa2Cue({ command }, action, beforeSend);
  expect(beforeSend).toHaveBeenCalledOnce();
  await expect(playMa2Cue({ command }, action, () => { throw new Error('已取消'); })).rejects.toThrow('已取消');
  await expect(playMa2Cue({ command: () => Promise.resolve('MISSING') }, action, beforeSend)).rejects.toThrow('控台上已经没有');
});

it('执行器缺失时指向当前节目核对，刷新素材只更新序列和 Cue', async () => {
  const command = vi.fn(() => Promise.resolve('MISSING'));
  await expect(playMa2Cue({ command }, { target: 'executor', executor: '1000.102', action: 'goto', cue: '2' }, vi.fn()))
    .rejects.toThrow(/执行器 1000\.102.*同步当前节目/);
  expect(command).toHaveBeenCalledTimes(1);
});

it('独占试听立即释放，不修改正式播放或 Cue 自身的渐变时间', async () => {
  const lines: string[] = [];
  const command = vi.fn((line: string, match: (response: string) => string | null, beforeSend?: (queued: Ma2QueueWait) => void) => {
    beforeSend?.(wait); lines.push(line);
    const marker = /TBLINK_PLAY_[a-f0-9]{32}/.exec(line)?.[0];
    return Promise.resolve(match(`${marker}:SENT\r\n`)!);
  });
  await playMa2Cue({ command }, {target:'sequence',sequence:19,action:'off'}, ()=>undefined, 'stop', {immediateOff:true});
  await playMa2Cue({ command }, {target:'executor',executor:'1.101',action:'off'}, ()=>undefined, 'stop', {immediateOff:true});
  await playMa2Cue({ command }, {target:'sequence',sequence:19,cue:'2',action:'goto'}, ()=>undefined, 'playback', {immediateOff:true});
  expect(lines[0]).toContain("Off Sequence 19 Fade 0");
  expect(lines[1]).toContain("Off Executor 1.101 Fade 0");
  expect(lines[2]).not.toContain('Fade 0');
});
