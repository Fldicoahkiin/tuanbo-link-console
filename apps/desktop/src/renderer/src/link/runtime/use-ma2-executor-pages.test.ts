import { beforeEach, expect, it, vi } from 'vitest';
import { pageReadsPaused, startMa2ExecutorPagePolling, startMa2ExecutorWarmup } from './use-ma2-executor-pages';
import { SHOW_WAIT_CLOCK_MOVING } from '@tb/core/link';
import { loadMa2ExecutorPage, useMa2ExecutorPageStore } from '../stores/ma2-executor-page-store';
import { useMa2ReadStore } from '../stores/ma2-read-store';
import { useMa2SyncStore } from '../stores/ma2-sync-store';
import { useShowStateStore } from '../stores/show-state-store';
import { useMa2MaterialReadStore } from '../stores/ma2-material-read-store';
import { useMa2RealtimePreference } from './ma2-realtime-preference';

vi.hoisted(() => { vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined }); });
vi.mock('../view-models/link-desktop-view-model', () => ({ linkDesktopViewModel: { recordLog: vi.fn(() => Promise.resolve()) } }));
vi.mock('../stores/ma2-executor-page-store', async importOriginal => ({ ...await importOriginal<typeof import('../stores/ma2-executor-page-store')>(), loadMa2ExecutorPage: vi.fn(() => Promise.resolve()), loadMa2ExecutorDirectory: vi.fn(() => Promise.resolve()) }));
vi.mock('../stores/ma2-layout-store', async importOriginal => ({ ...await importOriginal<typeof import('../stores/ma2-layout-store')>(), currentMa2LayoutScope: () => 'scope-a' }));
beforeEach(() => {
  useMa2SyncStore.setState({ songs: {}, names: { state: 'idle', message: '' }, previewPlaying: false });
  useShowStateStore.setState({ show: { phase: 'idle', program: null } });
  useMa2MaterialReadStore.setState({ busy: false });
});
it('读素材、时间线播放和预览播放期间暂停执行器页面轮询；暂停和 P1 等下一首时照常刷新（第 3 题）', () => {
  expect(pageReadsPaused()).toBe(false);
  useMa2MaterialReadStore.setState({ busy: true }); expect(pageReadsPaused()).toBe(true);
  useMa2MaterialReadStore.setState({ busy: false });
  useShowStateStore.setState({ show: { phase: 'running', source: 'internal', itemId: 'song', program: null } }); expect(pageReadsPaused()).toBe(true);
  useShowStateStore.setState({ show: { phase: 'running', source: 'preview', itemId: null, program: null } }); expect(pageReadsPaused()).toBe(true);
  useShowStateStore.setState({ show: { phase: 'held', source: 'internal', itemId: 'song', reason: 'paused', program: null } }); expect(pageReadsPaused()).toBe(false);
  useShowStateStore.setState({ show: { phase: 'held', source: 'p1', itemId: null, reason: 'p1-waiting', program: null } }); expect(pageReadsPaused()).toBe(false);
  useShowStateStore.setState({ show: { phase: 'idle', program: null } }); expect(pageReadsPaused()).toBe(false);
});
it('从点击同步起让出页面轮询，完成后即恢复', () => {
  const session = useMa2SyncStore.getState().session;
  try {
    useMa2RealtimePreference.setState({ once: Date.now() });
    useMa2SyncStore.setState({ session: { status: 'waiting', waitFor: 'check', message: '正在重新检查控台' } });
    expect(pageReadsPaused()).toBe(true);
    useMa2SyncStore.setState({ session: { status: 'ready', message: '' } });
    expect(pageReadsPaused()).toBe(true);
    useMa2RealtimePreference.setState({ once: null });
    expect(pageReadsPaused()).toBe(false);
  } finally {
    useMa2RealtimePreference.setState({ once: null });
    useMa2SyncStore.setState({ session });
  }
});
it('读素材期间跳过的页面在暂停结束后自动补读，不会一直停在读取中', async () => {
  vi.useFakeTimers();
  try {
    useMa2ExecutorPageStore.setState({ scope: 'scope-a', bandPages: { upper: 1000, fader: null, lower: null }, pages: {} });
    useMa2MaterialReadStore.setState({ busy: true });
    const stop = startMa2ExecutorPagePolling('scope-a', false, () => undefined, { current: Number.POSITIVE_INFINITY });
    await vi.advanceTimersByTimeAsync(0);
    expect(loadMa2ExecutorPage).not.toHaveBeenCalled();
    useMa2MaterialReadStore.setState({ busy: false });
    await vi.advanceTimersByTimeAsync(1600);
    expect(loadMa2ExecutorPage).toHaveBeenCalledWith(1000, true, 'surface');
    stop();
  } finally { vi.useRealTimers(); }
});

it('关闭页面跟随后，首次读取失败会显示原因并结束请求', async () => {
  vi.useFakeTimers();
  vi.mocked(loadMa2ExecutorPage).mockClear().mockRejectedValueOnce(new Error('页面读取失败'));
  const notice = vi.fn();
  useMa2ExecutorPageStore.setState({ scope: 'scope-a', bandPages: { upper: 1, fader: null, lower: null }, pages: {} });
  const stop = startMa2ExecutorPagePolling('scope-a', false, notice, { current: Number.POSITIVE_INFINITY });
  try {
    await vi.advanceTimersByTimeAsync(30000);
    expect(notice).toHaveBeenCalledExactlyOnceWith('页面读取失败');
    expect(loadMa2ExecutorPage).toHaveBeenCalledTimes(1);
  } finally { stop(); vi.useRealTimers(); }
});

it('预读已经开始才播放时，等停下再读，真实错误仍然提示', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('document', { hidden: false });
  const report = vi.fn();
  const directory = { show: 'Show', generation: '1', version: '3.9', pages: [{ page: 1000, name: '歌曲' }], faderPage: 1000, buttonPage: 1000 };
  useMa2ExecutorPageStore.setState({ scope: 'scope-a', directory, pages: {}, bandPages: { upper: 1000, lower: null, fader: null } });
  vi.mocked(loadMa2ExecutorPage).mockClear().mockImplementationOnce(() => {
    useShowStateStore.setState({ show: { phase: 'running', source: 'internal', itemId: 'song', program: null } });
    return Promise.reject(new Error(SHOW_WAIT_CLOCK_MOVING));
  }).mockRejectedValueOnce(new Error('控台连接中断'));
  const stop = startMa2ExecutorWarmup('scope-a', report);
  try {
    await vi.advanceTimersByTimeAsync(2000);
    expect(report).not.toHaveBeenCalled();
    expect(loadMa2ExecutorPage).toHaveBeenCalledTimes(1);
    useShowStateStore.setState({ show: { phase: 'idle', program: null } });
    await vi.advanceTimersByTimeAsync(3000);
    expect(loadMa2ExecutorPage).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledExactlyOnceWith('控台连接中断');
  } finally { stop(); vi.unstubAllGlobals(); vi.useRealTimers(); }
});

it('扫描时间线和读取单条详情时，执行器后台读取让出控台', () => {
  useMa2ReadStore.setState({ busy: true });
  try { expect(pageReadsPaused()).toBe(true); }
  finally { useMa2ReadStore.setState({ busy: false }); }
  expect(pageReadsPaused()).toBe(false);
});
