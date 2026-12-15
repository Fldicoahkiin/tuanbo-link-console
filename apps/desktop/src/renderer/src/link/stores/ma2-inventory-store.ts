import { create } from 'zustand';
import { z } from 'zod';
import { ma2CatalogSchema, type Ma2Catalog } from '@tb/schema';
import { toUserErrorMessage } from '@tb/core/link';
import { reportCoordinatorError } from '../runtime/runtime-action-log';
import type { InventoryRow, TimelineMark, TimelineMarks } from '../view-models/ma2-timeline-inventory';
import { useDocumentStore } from './document-store';
import { ma2MaterialConnection } from './ma2-material-read-store';
import { useMa2ReadStore } from './ma2-read-store';

const marksSchema = z.record(z.string(), z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/), mark: z.enum(['常用', '待确认', '暂不用'])
}).strict());
type Inventory = {
  documentId: number | null; catalog: Ma2Catalog | null; source: string;
  endpoint?: string;
  marks: TimelineMarks; storageKey: string; error: string; message: string;
  activeId: string | null; cancelling: boolean;
};
const empty: Inventory = { documentId: null, catalog: null, source: '', marks: {}, storageKey: '', error: '', message: '', activeId: null, cancelling: false };
export const useMa2Inventory = create<Inventory>(() => empty);
const publish = useMa2Inventory.setState;

function reportFailure(message: string, cause: unknown) {
  const error = message + '。' + toUserErrorMessage(cause);
  publish({ error });
  const key = useMa2Inventory.getState().storageKey;
  reportCoordinatorError(error, detail => { if (useMa2Inventory.getState().storageKey === key) publish({ error: detail }); });
}

/** Inspect one live native timeline without entering the project's import or editing paths. */
export async function readNativeTimeline(target: number, directory: Ma2Catalog['directory'], signal: AbortSignal, progress: (text: string) => void) {
  if (useMa2ReadStore.getState().busy) throw new Error('请等控台读取完成后再查看');
  const { show, generation, version } = directory;
  const progressId = crypto.randomUUID();
  const { documentId } = useDocumentStore.getState();
  useMa2ReadStore.setState({ documentId, busy: true, activeId: progressId, progress: null, message: '正在读取整条时间线' });
  const stop = () => {
    void window.tbLink.cancelMa2Read(progressId).catch((cause: unknown) => reportFailure('停止读取时间线失败', cause));
  };
  try {
    const connection = await ma2MaterialConnection(true);
    signal.throwIfAborted();
    signal.addEventListener('abort', stop);
    const result = ma2CatalogSchema.parse(await window.tbLink.readMa2Catalog({
      ...connection, progressId, inventory: target, expectedSource: { show, generation, version }
    }, update => { if (!signal.aborted) progress(update.detail); }));
    signal.throwIfAborted();
    if (useDocumentStore.getState().documentId !== documentId) throw new Error('工程已切换，请重新查看');
    if (result.incomplete || result.sourceUnverified) throw new Error(result.incomplete || '控台目录没有确认，请重新扫描');
    const entry = result.entries[0];
    if (result.entries.length !== 1 || entry?.target !== target || !entry.nativeTimeline || entry.nativeTimeline.index !== target - 1) {
      throw new Error(entry?.error || '没有读到所选时间线，请重新扫描');
    }
    return entry;
  } finally {
    signal.removeEventListener('abort', stop);
    useMa2ReadStore.setState({ busy: false, activeId: null, progress: null, message: '' });
  }
}
export function markTimelines(rows: InventoryRow[], mark: TimelineMark | null): boolean {
  const state = useMa2Inventory.getState();
  if (!state.storageKey || state.activeId || state.documentId !== useDocumentStore.getState().documentId) return false;
  const marks = { ...state.marks };
  for (const row of rows) {
    if (!row.fingerprint) return false;
    if (mark) marks[row.target] = { fingerprint: row.fingerprint, mark };
    else delete marks[row.target];
  }
  try {
    localStorage.setItem(state.storageKey, JSON.stringify(marks));
    publish({ marks, error: '', message: mark ? `已将 ${rows.length} 条标为“${mark}”` : `已清除 ${rows.length} 条标记` });
    return true;
  } catch (cause) { reportFailure('标记没有保存，请检查本机存储空间', cause); return false; }
}


export async function cancelInventory(): Promise<void> {
  const { activeId, cancelling } = useMa2Inventory.getState();
  if (!activeId || cancelling) return;
  publish({ cancelling: true, message: '正在停止扫描' });
  try { await window.tbLink.cancelMa2Read(activeId); }
  catch (cause) {
    if (useMa2Inventory.getState().activeId === activeId) {
      publish({ cancelling: false });
      reportFailure('停止扫描失败', cause);
    }
  }
}

export async function scanInventory(): Promise<void> {
  const { project, documentId } = useDocumentStore.getState();
  if (!project || useMa2ReadStore.getState().busy) return;
  const progressId = crypto.randomUUID();
  const current = () => documentId === useDocumentStore.getState().documentId;
  useMa2ReadStore.setState({ documentId, busy: true, activeId: progressId, progress: null, message: '正在扫描时间线' });
  publish({ ...empty, documentId, activeId: progressId, message: '正在读取控台目录' });
  const unsubscribe = useDocumentStore.subscribe(() => { if (!current()) void cancelInventory(); });
  try {
    const connection = await ma2MaterialConnection(true);
    if (!current() || useMa2Inventory.getState().cancelling) return;
    const catalog = ma2CatalogSchema.parse(await window.tbLink.readMa2Catalog({ ...connection, inventory: true, progressId }, progress => {
      if (!current() || useMa2Inventory.getState().cancelling) return;
      publish({ message: `${progress.detail} · ${progress.completed}/${progress.total}` });
    }));
    if (!current() || useMa2Inventory.getState().cancelling) return;
    const source = connection.network ? connection.network.host : '本机 onPC';
    publish({ catalog, source, endpoint: connection.network ? `${source}:${connection.network.port}` : source, message: '' });
    if (catalog.incomplete || catalog.sourceUnverified) return;
    const storageKey = 'tblink.ma2.timeline-marks.v1.' + JSON.stringify([project.projectId, catalog.directory.show]);
    try {
      const stored = localStorage.getItem(storageKey);
      publish({ storageKey, marks: stored === null ? {} : marksSchema.parse(JSON.parse(stored)) });
    } catch (cause) { reportFailure('无法读取本机标记，已暂停整理', cause); }
  } catch (cause) {
    if (current() && !useMa2Inventory.getState().cancelling) {
      publish({ message: '' });
      reportFailure('扫描没有完成', cause);
    }
  } finally {
    unsubscribe();
    const stopped = useMa2Inventory.getState().cancelling;
    publish({ activeId: null, cancelling: false, ...(stopped ? { message: '已停止扫描' } : {}) });
    useMa2ReadStore.setState({ busy: false, activeId: null, progress: null, message: '' });
  }
}
