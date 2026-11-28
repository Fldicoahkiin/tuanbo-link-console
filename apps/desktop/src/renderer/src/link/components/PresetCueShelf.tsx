import { presetEffectsCategoryId } from '@tb/core/link';
import type { LightingLibraryEntry } from '@tb/schema';
import { Button } from '../ui';
import { EFFECT_DRAG } from './lighting-material-drag';
import type { FolderMaterial, LightingFolderDrag } from './useLightingFolderDrag';

export function PresetCueShelf({ entries, onDragMaterial, onAudition, drop }: {
  entries: LightingLibraryEntry[];
  onDragMaterial: (value: FolderMaterial) => void;
  onAudition: (entry: LightingLibraryEntry) => void;
  drop: ReturnType<LightingFolderDrag['handlers']>;
}) {
  const cues = entries.filter(entry => entry.categoryIds.includes(presetEffectsCategoryId));
  if (!cues.length) return null;
  return <section className="fx-shelf" aria-label="工程预设 Cue" {...drop}>
    <strong>工程 Cue</strong>
    {cues.map(cue => <Button key={cue.id} variant="secondary" size="sm" draggable
      title="单击试听，拖到时间线上放置 Cue"
      onClick={() => onAudition(cue)}
      onDragStart={event => {
        event.dataTransfer.effectAllowed = 'copyMove';
        event.dataTransfer.setData(EFFECT_DRAG, cue.id);
        onDragMaterial({ kind: 'library', ids: [cue.id], origin: presetEffectsCategoryId });
      }}>{cue.name}</Button>)}
  </section>;
}
