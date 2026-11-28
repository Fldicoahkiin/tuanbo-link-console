import { create } from 'zustand';
import { isShowWait, toUserErrorMessage, type ConsoleCueReference } from '@tb/core/link';
import type { Ma2CueDeleteResult, Ma2EffectLibrary, Ma2ReadProgress } from '@tb/schema';
import { useDocumentStore } from './document-store';
import { ma2MaterialConnection } from './ma2-material-read-store';
import { currentShowGate, useShowStateStore } from './show-state-store';

export type EmptyCue = ConsoleCueReference & { name: string; key: string };
const keyFor = (sequence: number, cue: string) => `${sequence}/${Number(cue)}`;
function candidates(sequences: Ma2EffectLibrary['sequences']): EmptyCue[] {
  return sequences.flatMap(seq => seq.cues.map(cue => ({ kind: 'single', sequence: seq.sequence,
    cue: cue.number, key: keyFor(seq.sequence, cue.number), name: cue.name || seq.name || '未命名' })));
}

type View = { key: string; busy: boolean; rows: EmptyCue[]; selection: Set<string>; message: string; error: string };
const initial = (key: string): View => ({ key, busy: false, rows: [], selection: new Set(), message: '', error: '' });
export const useEmptyCueScan = create<View>(() => initial(''));

function identity(document: ReturnType<typeof useDocumentStore.getState>) {
  const cache = document.project?.ma2MaterialLibrary;
  const { show, generation, version } = cache?.library?.directory ?? {};
  return { documentId: document.documentId, source: cache?.source, show, generation, version };
}
export function emptyCueScanKey(document: ReturnType<typeof useDocumentStore.getState>): string {
  return JSON.stringify(identity(document));
}

type Session = {
  key: string; source: ReturnType<typeof identity>; remaining: Set<number> | null; checked: Set<number>; failures: Map<number, string>;
  request: { id: string; reading: boolean; stopped: boolean } | null; resume: boolean; reviewing: boolean;
};
let session: Session | null = null;
// Wait for the previous IPC read to actually return, including after changing documents.
let drained = Promise.resolve();
const publish = useEmptyCueScan.setState;

function stop(active: Session): void {
  const scan = active.request;
  if (!scan || scan.stopped) return;
  scan.stopped = true;
  if (scan.reading) void window.tbLink.cancelMa2Read(scan.id).catch((cause: unknown) => {
    if (active === session) { active.resume = false; publish({ error: toUserErrorMessage(cause) }); }
  });
}

function progress(active: Session, update: Ma2ReadProgress): void {
  if (update.checkpoint && !active.remaining) active.remaining = new Set(update.checkpoint.directory.entries.map(entry => entry.target));
  const fresh = (update.sequences ?? []).filter(seq => !active.checked.has(seq.sequence));
  for (const seq of fresh) { active.checked.add(seq.sequence); active.remaining?.delete(seq.sequence); }
  if (update.libraryError) {
    active.remaining?.delete(update.libraryError.sequence);
    active.failures.set(update.libraryError.sequence, update.libraryError.message);
  }
  const found = candidates(fresh);
  publish(view => ({ message: update.detail, rows: found.length ? view.rows.concat(found) : view.rows }));
}

function start(active: Session): void {
  if (active !== session || active.request) return;
  const { source, show, generation, version } = active.source;
  if (!show || !generation || !version) { publish({ message: '请先连接并读取控台素材。' }); return; }
  const scan = { id: crypto.randomUUID(), stopped: false, reading: false };
  active.request = scan; active.resume = false;
  publish({ busy: true, error: '', message: '正在检查控台' });
  const current = (): boolean => active === session && !scan.stopped;
  drained = drained.then(async () => {
    try {
      if (!current()) return;
      const connection = await ma2MaterialConnection(true);
      if (!current()) return;
      if (!connection.network || source !== `${connection.network.host}:${connection.network.port}`) throw new Error('请连接读取这些素材时使用的控台');
      scan.reading = true;
      const result = await window.tbLink.readMa2EffectLibrary({ ...connection, details: 'empty-cues', progressId: scan.id,
        expectedSource: { show, generation, version }, targets: active.remaining ? [...active.remaining] : undefined
      }, update => { if (current()) progress(active, update); });
      if (!current()) return;
      const returned = new Set(result.sequences.map(seq => seq.sequence));
      for (const seq of returned) active.checked.add(seq);
      for (const failure of result.errors) active.failures.set(failure.sequence, failure.message);
      const found = candidates(result.sequences);
      publish(view => ({ rows: [...view.rows.filter(row => !returned.has(row.sequence)), ...found],
        message: `已检查 ${active.checked.size} 个序列`, error: [...active.failures].map(([seq, text]) => `序列 ${seq} · ${text}`).join('；') }));
    } catch (cause) {
      if (session !== active || (scan.stopped && /取消|中止/.test(toUserErrorMessage(cause)))) return;
      if (isShowWait(cause)) { if (!scan.stopped) active.resume = true; publish({ message: toUserErrorMessage(cause) }); }
      else { active.resume = false; publish({ message: '检查未完成', error: toUserErrorMessage(cause) }); }
    } finally {
      active.request = null;
      if (session === active) { publish({ busy: false }); }
    }
  });
}

function resumeIfReady(): void {
  if (session?.resume && !session.request && !session.reviewing && currentShowGate('ma2.sync.read').kind === 'allow') start(session);
}

useShowStateStore.subscribe(resumeIfReady);
useDocumentStore.subscribe(document => {
  if (!session || emptyCueScanKey(document) === session.key) return;
  stop(session); session = null; publish(initial(''));
});

/** An active scan and its results belong to the open project and Show, independently of navigation. */
export function openEmptyCueScan(refresh = false): void {
  const document = useDocumentStore.getState();
  const key = emptyCueScanKey(document);
  if (session?.key === key && (!refresh || session.request || session.reviewing)) return;
  session = { key, source: identity(document), request: null, resume: false, reviewing: false,
    checked: new Set(), remaining: null, failures: new Map() };
  publish(initial(key));
  start(session);
}

export function cancelEmptyCueScan(): void {
  if (!session) return;
  session.resume = false; stop(session);
  publish({ message: '已取消检测，已查出的空 Cue 仍可选择。' });
}

export function reviewEmptyCues(): void {
  if (!session) return;
  session.reviewing = true;
  if (!session.request || session.request.stopped) return;
  session.resume = true; stop(session);
  publish({ message: '已暂停检测，关闭删除清单后继续检查剩余序列。' });
}

export function closeEmptyCueReview(key: string): void {
  const active = session;
  if (active?.key !== key || !active.reviewing) return;
  active.reviewing = false;
  // The operator can close the review before cancellation finishes.
  void drained.then(() => { if (session === active) resumeIfReady(); });
}

export function removeConfirmedEmptyCues(scope: string, deleted: Ma2CueDeleteResult['deleted']): void {
  if (session?.key !== scope) return;
  const removed = new Set(deleted.map(ref => keyFor(ref.sequence, ref.cue)));
  publish(view => ({ rows: view.rows.filter(row => !removed.has(row.key)),
    selection: new Set([...view.selection].filter(key => !removed.has(key))), message: `控台已确认删除 ${removed.size} 个 Cue` }));
}
