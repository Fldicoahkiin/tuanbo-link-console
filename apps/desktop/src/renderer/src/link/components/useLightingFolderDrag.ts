import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { classifyConsoleCuesCommand, fileLibraryCuesCommand, type ConsoleCueReference, type ConsoleLibrarySource } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';

import { PRESET_DRAG, takePresetDrag, preparePresetCue } from './preset-material-drag';

export type FolderMaterial =
  | { kind: 'library'; ids: string[]; origin: string | null }
  | { kind: 'console'; refs: ConsoleCueReference[]; source: ConsoleLibrarySource };

export function useLightingFolderDrag(onFiled: (id: string) => void, notify: (message: string, tone?: 'info' | 'error') => void) {
  const active = useRef<{ documentId: number; material: FolderMaterial } | null>(null);
  const timeout = useRef<number | undefined>(undefined);
  const hovering = useRef<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [copying, setCopying] = useState(false);
  const documentId = useDocumentStore(state => state.documentId);
  const clearHover = useCallback((): void => {
    window.clearTimeout(timeout.current);
    hovering.current = null;
    setTarget(null);
  }, []);
  const finish = useCallback((): void => {
    active.current = null;
    clearHover();
    setPreview(null);
  }, [clearHover]);
  useEffect(() => {
    finish();
    window.addEventListener('dragend', finish);
    window.addEventListener('drop', finish);
    window.addEventListener('blur', finish);
    return () => {
      window.clearTimeout(timeout.current);
      window.removeEventListener('dragend', finish);
      window.removeEventListener('drop', finish);
      window.removeEventListener('blur', finish);
    };
  }, [documentId, finish]);
  const begin = (material: FolderMaterial): void => {
    finish();
    active.current = { documentId, material };
  };
  function over(event: DragEvent, folder: string, open: boolean): void {
    const material = active.current?.material;
    const preset = event.dataTransfer.types.includes(PRESET_DRAG);
    if (!material && !preset) return;
    event.preventDefault();
    event.stopPropagation();
    const copy = !material || material.kind === 'console' || !material.origin || event.ctrlKey || event.metaKey;
    event.dataTransfer.dropEffect = copy ? 'copy' : 'move';
    setCopying(copy);
    if (hovering.current === folder) return;
    clearHover();
    hovering.current = folder;
    setTarget(folder);
    if (open) timeout.current = window.setTimeout(() => setPreview(folder), 450);
  }
  async function drop(event: DragEvent, folder: string): Promise<void> {
    if (event.dataTransfer.types.includes(PRESET_DRAG)) {
      event.preventDefault();
      event.stopPropagation();
      finish();
      try {
        const draft = takePresetDrag(event.dataTransfer);
        const { reference, source } = await preparePresetCue(draft);
        useDocumentStore.getState().executeForDocument(draft.documentId, classifyConsoleCuesCommand([
          { kind: 'single', sequence: reference.sequence, cue: reference.cue, displayName: draft.name },
        ], folder, source));
        onFiled(folder);
      } catch (cause) { notify(cause instanceof Error ? cause.message : String(cause), 'error'); }
      return;
    }
    const drag = active.current;
    if (!drag) return;
    event.preventDefault();
    event.stopPropagation();
    finish();
    try {
      const state = useDocumentStore.getState();
      if (state.documentId !== drag.documentId || !state.project) throw new Error('工程已切换，请重新选择素材');
      const material = drag.material;
      const origin = material.kind === 'library' && !event.ctrlKey && !event.metaKey ? material.origin : null;
      if (origin === folder) return;
      const command = material.kind === 'console'
        ? classifyConsoleCuesCommand(material.refs, folder, material.source)
        : fileLibraryCuesCommand(material.ids, folder, origin);
      state.execute(command);
      onFiled(folder);
    } catch (cause) { notify(cause instanceof Error ? cause.message : String(cause), 'error'); }
  }
  const handlers = (folder: string, open = true) => ({
    onDragOver: (event: DragEvent) => over(event, folder, open),
    onDragLeave: (event: DragEvent) => {
      if (hovering.current === folder && !(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) clearHover();
    },
    onDrop: (event: DragEvent) => { void drop(event, folder); }
  });
  return { begin, handlers, preview, target, copying, isActive: () => !!active.current };
}
export type LightingFolderDrag = ReturnType<typeof useLightingFolderDrag>;
