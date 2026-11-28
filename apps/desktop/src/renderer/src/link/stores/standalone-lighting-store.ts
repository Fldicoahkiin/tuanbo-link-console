import { create } from 'zustand';
import { z } from 'zod';
import { createLightingDocument, lightingDocumentSchema, type LightingDocument } from '@tb/schema';

const draftSchema = z.object({ path: z.string().nullable(), document: lightingDocumentSchema, dirty: z.boolean() });
type Draft = z.infer<typeof draftSchema>;
type State = Draft & {
  saved: LightingDocument | null;
  past: LightingDocument[];
  future: LightingDocument[];
  ready: boolean;
  issue: string;
  generation: number;
};
const initial = createLightingDocument();
export const useStandaloneLighting = create<State>(() => ({
  document: initial, path: null, saved: initial, dirty: false, past: [], future: [],
  ready: false, issue: '', generation: 0
}));
const state = useStandaloneLighting.getState;
let database: IDBDatabase | undefined;
let loading: Promise<void> | undefined;
const describe = (error: unknown) => error instanceof Error ? error.message : String(error);

export function loadLightingDraft(): Promise<void> {
  return loading ??= new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('tblink-independent-lighting', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onerror = () => reject(request.error ?? new Error('无法打开本机草稿'));
    request.onsuccess = () => {
      database = request.result;
      const read = database.transaction('drafts').objectStore('drafts').get('current');
      read.onerror = () => reject(read.error ?? new Error('无法读取本机草稿'));
      read.onsuccess = () => {
        try {
          if (read.result !== undefined) {
            const draft = draftSchema.parse(read.result);
            useStandaloneLighting.setState({ ...draft, saved: draft.dirty ? null : draft.document });
          }
          resolve();
        } catch (error) { reject(error instanceof Error ? error : new Error(String(error))); }
      };
    };
  }).catch((error: unknown) => {
    useStandaloneLighting.setState({ issue: '读取灯光草稿失败，请从文件打开。' + describe(error) });
  }).finally(() => useStandaloneLighting.setState({ ready: true }));
}

function remember(): void {
  if (!database) return;
  const { document, path, dirty } = state();
  const failed = (error: unknown) => useStandaloneLighting.setState({ issue: '灯光草稿未写入本机，请保存到文件。' + describe(error) });
  try {
    const transaction = database.transaction('drafts', 'readwrite');
    transaction.objectStore('drafts').put({ document, path, dirty }, 'current');
    transaction.onabort = () => failed(transaction.error);
    transaction.oncomplete = () => useStandaloneLighting.setState({ issue: '' });
  } catch (error) { failed(error); }
}

export function replaceLightingFile(document: LightingDocument, path: string | null): void {
  useStandaloneLighting.setState({ document, path, saved: document, dirty: false, past: [], future: [], generation: state().generation + 1 });
  remember();
}
export function markLightingSaved(document: LightingDocument, path: string, generation: number): void {
  if (state().generation !== generation) return;
  useStandaloneLighting.setState({ path, saved: document, dirty: state().document !== document });
  remember();
}
export function editStandaloneLighting(value: LightingDocument): void {
  const document = lightingDocumentSchema.parse(value);
  const current = state();
  useStandaloneLighting.setState({ document, dirty: true, past: [...current.past.slice(-99), current.document], future: [] });
  remember();
}
export function lightingHistory(direction: 'undo' | 'redo'): void {
  const { document, past, future, saved } = state();
  const previous = direction === 'undo' ? past.at(-1) : future.at(-1);
  if (!previous) return;
  useStandaloneLighting.setState({ document: previous, dirty: previous !== saved,
    past: direction === 'undo' ? past.slice(0, -1) : [...past, document],
    future: direction === 'redo' ? future.slice(0, -1) : [...future, document] });
  remember();
}
