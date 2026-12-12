import { useEffect, useState, type MutableRefObject } from 'react';
import { isShowWait } from '@tb/core/link';
import { currentMa2LayoutScope } from '../stores/ma2-layout-store';
import { prepareMa2ExecutorPages, loadMa2ExecutorDirectory, loadMa2ExecutorPage, useMa2ExecutorPageStore } from '../stores/ma2-executor-page-store';
import { ma2ConsoleWriting, useMa2SyncStore } from '../stores/ma2-sync-store';
import { currentShowWait } from '../stores/show-state-store';
import { useMa2MaterialReadStore } from '../stores/ma2-material-read-store';
import { useMa2ReadStore } from '../stores/ma2-read-store';
import { useMa2NetworkStatusStore } from '../stores/ma2-network-status-store';
import { useMa2RealtimePreference } from './ma2-realtime-preference';

/** A login alone does not open the console plugin. Only an explicit read can do that. */
export function useMa2ExecutorReadWait(): string | null {
  return useMa2NetworkStatusStore(({ status }) => status?.awaitingRead
    ? '控台已登录。点右上角的“刷新素材目录”后可读取执行器页面。' : status?.pluginWait ?? null);
}

/** Page polling yields the single console channel to writes, material reads and a moving program (showGate). */
export function pageReadsPaused(): boolean {
  const current = useMa2ExecutorPageStore.getState();
  const sync = useMa2SyncStore.getState();
  // An idle page refresh uses the foreground lane. Starting another one between
  // every two steps of a manual song read makes that read wait for whole pages.
  if (useMa2RealtimePreference.getState().once !== null && (sync.session.waitFor === 'check' || sync.session.status === 'ready')) return true;
  return useMa2ReadStore.getState().busy || current.mutating || current.scanning || ma2ConsoleWriting() || currentShowWait('ma2.executorPage.refresh') !== null || useMa2MaterialReadStore.getState().busy
    || sync.names.state === 'syncing' || Object.values(sync.songs).some(song => song.state === 'syncing');
}

/** One polling loop for a mounted page view; returns its stop function. */
export function startMa2ExecutorPagePolling(scope: string, live: boolean, setNotice: (message: string) => void, directoryNextRead: { current: number }): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let directoryFailed = false;
  const failures = new Map<number, { count: number; retryAt: number }>();
  const report = (cause: unknown): void => { if (!stopped) setNotice(cause instanceof Error ? cause.message : String(cause)); };
  const read = async (): Promise<void> => {
    let current = useMa2ExecutorPageStore.getState();
    if (stopped || current.scope !== scope) return;
    if (!pageReadsPaused() && !current.directory && Date.now() >= directoryNextRead.current) {
      directoryNextRead.current = Date.now() + 10000;
      try { await loadMa2ExecutorDirectory(true); }
      catch (cause) { directoryFailed = true; report(cause); }
      current = useMa2ExecutorPageStore.getState();
    }
    const pages = [...new Set([current.bandPages[current.activeBand], ...Object.values(current.bandPages)].filter((value): value is number => value !== null))];
    if (!pageReadsPaused() && (typeof document === 'undefined' || !document.hidden)) for (const page of pages) {
      if (stopped || currentMa2LayoutScope() !== scope) return;
      if (pageReadsPaused()) break;
      if (!live && (current.pages[page] || failures.has(page))) continue;
      if ((failures.get(page)?.retryAt ?? 0) > Date.now()) continue;
      try { await loadMa2ExecutorPage(page, true, 'surface'); failures.delete(page); }
      catch (cause) {
        if (isShowWait(cause)) break;
        const count = (failures.get(page)?.count ?? 0) + 1;
        failures.set(page, { count, retryAt: Date.now() + Math.min(30000, 2000 * 2 ** Math.min(count - 1, 4)) });
        report(cause);
      }
    }
    // Finish a deferred first read. A failed manual read waits for the next operator action.
    const unread = (!current.directory && !directoryFailed) || pages.some(page => !failures.has(page) && !useMa2ExecutorPageStore.getState().pages[page]);
    if (!stopped && (live || unread)) timer = setTimeout(() => { void read(); }, live ? 350 : 1500);
  };
  void read();
  return () => { stopped = true; if (timer) clearTimeout(timer); };
}

/** Prepare a Show's known pages one at a time. Navigation can join a pending read and always takes
 * precedence over the next speculative page. No discovery, login, or control input is issued here. */
export function startMa2ExecutorWarmup(scope: string, report: (message: string) => void): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  const available = (): boolean => {
    if (stopped || currentMa2LayoutScope() !== scope) return false;
    if (!pageReadsPaused() && !document.hidden) return true;
    timer = setTimeout(start, 1000);
    return false;
  };
  function start(): void {
    void warm().catch((cause: unknown) => {
      if (stopped || currentMa2LayoutScope() !== scope) return;
      // Playback can start after the renderer check but before the desk read goes out.
      if (isShowWait(cause)) timer = setTimeout(start, 1000);
      else report(cause instanceof Error ? cause.message : String(cause));
    });
  }
  async function warm(): Promise<void> {
    if (!available()) return;
    const directory = useMa2ExecutorPageStore.getState().directory ?? await loadMa2ExecutorDirectory(true);
    const preferred = Object.values(useMa2ExecutorPageStore.getState().bandPages);
    const pages = new Set([...preferred, ...directory.pages.map(entry => entry.page)]);
    for (const page of pages) {
      if (!available()) return;
      if (page !== null && !useMa2ExecutorPageStore.getState().pages[page]) await loadMa2ExecutorPage(page, true, 'surface');
    }
    // Once every address is ready, fill in colours and Cue details in the same order.
    for (const page of pages) {
      if (!available()) return;
      if (page === null) continue;
      const snapshot = useMa2ExecutorPageStore.getState().pages[page];
      if (snapshot?.items.some(item => item.sequence) && !snapshot.sequences.length) {
        await loadMa2ExecutorPage(page, true, 'appearance');
      }
    }
  }
  if (currentMa2LayoutScope() === scope) {
    prepareMa2ExecutorPages();
    start();
  }
  return () => { stopped = true; clearTimeout(timer); };
}

export function useMa2ExecutorWarmup(scope: string, enabled: boolean): string {
  const connected = useMa2NetworkStatusStore(({ status }) => status?.state === 'connected' && !status.error);
  const wait = useMa2ExecutorReadWait();
  const active = enabled && connected && !wait;
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    if (active) return startMa2ExecutorWarmup(scope, setError);
    return undefined;
  }, [scope, active]);
  return active ? error : '';
}

export function useMa2ExecutorPages(scope: string, pageKey: string, live: boolean, paused: boolean,
  setNotice: (message: string) => void, directoryNextRead: MutableRefObject<number>): void {
  useEffect(() => paused ? undefined : startMa2ExecutorPagePolling(scope, live, setNotice, directoryNextRead), [scope, pageKey, live, paused, setNotice, directoryNextRead]);
  useEffect(() => {
    if (paused) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async (): Promise<void> => {
      const state = useMa2ExecutorPageStore.getState();
      const pages = [...new Set(Object.values(state.bandPages))];
      try {
        for (const page of pages) {
          if (stopped || currentMa2LayoutScope() !== scope || pageReadsPaused() || document.hidden) break;
          if (page === null) continue;
          if (!useMa2ExecutorPageStore.getState().pages[page]) await loadMa2ExecutorPage(page, true, 'surface');
          if (stopped || pageReadsPaused()) break;
          await loadMa2ExecutorPage(page, true, 'appearance');
        }
        if (!stopped && live && !pageReadsPaused() && Date.now() >= directoryNextRead.current) {
          directoryNextRead.current = Date.now() + 10000;
          await loadMa2ExecutorDirectory(true);
        }
      } catch (cause) {
        if (!stopped) setNotice(cause instanceof Error ? cause.message : String(cause));
      }
      if (!stopped && live) timer = setTimeout(() => void refresh(), 10000);
    };
    void refresh();
    return () => { stopped = true; clearTimeout(timer); };
  }, [scope, pageKey, live, paused, setNotice, directoryNextRead]);
}
