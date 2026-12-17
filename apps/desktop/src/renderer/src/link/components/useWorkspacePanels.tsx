import { useState } from 'react';
import { includesPixelDesk } from '@tb/core/link';
import type { PixelDeskView } from './PixelDeskSelector';
import type { StageTab } from './StageWorkspace';

export function useWorkspacePanels(workspace: 'visual' | 'lighting' | 'stage' | 'pixel', view: PixelDeskView) {
  const [editorTab, changeStageTab] = useState<StageTab>('phosphor');
  const stageTab = workspace === 'visual' ? editorTab : 'phosphor';
  const obsMixer = workspace === 'visual' && stageTab !== 'phosphor';
  const pixelOpen = includesPixelDesk && workspace === 'pixel';
  return { obsMixer, stageTab, changeStageTab, pixelOpen, lampDesk: pixelOpen && view !== 'edit',
    dedicatedStage: workspace === 'stage' || obsMixer, lightingWorkspace: workspace === 'lighting' };
}
