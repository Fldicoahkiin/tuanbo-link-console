import { useState, useEffect, useMemo, useCallback } from 'react';
import type { ContentRef } from '@tb/core/link';
import type { LinkProject } from '@tb/schema';
import { pictureRows, type Block } from './picture-tracks';

export function usePictureSelection(project: LinkProject | null, lightingWorkspace: boolean, item: LinkProject['rundown'][number] | null, clearAudio: (id: null) => void, clearLighting: (id: null) => void) {
  const [part, setPart] = useState<(ContentRef & { ids?: ReadonlySet<string>; block?: string; keys?: readonly string[] }) | null>(null);
  const selectBlock = useCallback((entry: Pick<Block, 'parent' | 'key'>, keys?: readonly string[]) => {
    setPart({ ...entry.parent, block: entry.key, ...(keys && { keys }) }); clearAudio(null); clearLighting(null);
  }, [clearAudio, clearLighting]);
  const selectClips = useCallback((ids: readonly string[]) => {
    setPart(ids.length ? { kind: 'clip', id: ids[0]!, ids: new Set(ids) } : null);
    clearAudio(null);
    clearLighting(null);
  }, [clearAudio, clearLighting]);
  const selected = useMemo(() => part?.ids ?? new Set(part?.kind === 'clip' ? [part.id] : []), [part]);
  const select = useCallback((kind: ContentRef['kind'], id: string | null) => {
    if (id === null) {
      setPart(current => current?.kind === kind ? null : current);
      return;
    }
    setPart(current => current?.kind === kind && current.id === id && !current.ids && !current.block ? current : { kind, id });
    clearAudio(null);
    clearLighting(null);
  }, [clearAudio, clearLighting]);
  const setSelectedClipId = useCallback((id: string | null) => select('clip', id), [select]);
  const setSelectedCueId = useCallback((id: string | null) => select('cue', id), [select]);
  const selectedClipId = part?.kind === 'clip' ? part.id : null;
  const selectedCueId = part?.kind === 'cue' ? part.id : null;
  useEffect(() => {
    if (selectedCueId && !item?.cues.some(candidate => candidate.id === selectedCueId)) setSelectedCueId(null);
    if (!selectedClipId) return;
    if (selected.size === 1) {
      if (!item?.referenceMediaClips.some(candidate => candidate.id === selectedClipId)) setSelectedClipId(null);
      return;
    }
    const present = new Set(item?.referenceMediaClips.map(candidate => candidate.id));
    const remaining = [...selected].filter(id => present.has(id));
    if (remaining.length !== selected.size) selectClips(remaining);
  }, [item, selectedClipId, selectedCueId, selected, selectClips, setSelectedClipId, setSelectedCueId]);

  const rows = useMemo(() => lightingWorkspace ? [] : pictureRows(item, project?.timebase.frameRate ?? '30',
    new Set(project?.mediaAssets.filter(asset => asset.kind === 'audio').map(asset => asset.id))), [item, lightingWorkspace, project?.timebase.frameRate, project?.mediaAssets]);
  return { rows, selectedBlock: part?.block, selectedBlocks: part?.keys, selectBlock, selected, selectClips, selectedClipId, selectedCueId, setSelectedClipId, setSelectedCueId };
}
