import { useState } from 'react';
import { MonitorPlay } from 'lucide-react';
import { includesPixelDesk } from '@tb/core/link';
import { Button } from '../ui';
import type { PixelDeskView } from './PixelDeskSelector';
import type { StageTab } from './StageWorkspace';
import type { EditorPlayhead } from './editor-playhead';
import type { createWorkspaceActions } from './workspace-actions';

export function useWorkspacePanels(requested: 'visual' | 'lighting' | 'stage' | 'pixel', view: PixelDeskView) {
  const [stageTab, changeStageTab] = useState<StageTab>('desk');
  const [inProgram, edit] = useState(false);
  const stageEditor = requested === 'stage' && inProgram;
  const workspace = stageEditor ? 'visual' : requested;
  const pixelOpen = includesPixelDesk && workspace === 'pixel';
  const stageActions = (place: ReturnType<typeof createWorkspaceActions>['addAssetClip'], playhead: EditorPlayhead) => ({
    editProgram: () => edit(true),
    addPicture: (assetId: string) => {
      if (place(assetId, playhead.read(), null, true)) edit(true);
    }
  });
  return { workspace, stageTab, changeStageTab, stageActions, pixelOpen, lampDesk: pixelOpen && view !== 'edit',
    dedicatedStage: workspace === 'stage', lightingWorkspace: workspace === 'lighting',
    backToStage: stageEditor && <Button className="stage-return" variant="secondary" icon={MonitorPlay} size="sm"
      onClick={() => edit(false)}>返回 VJ 大屏编排</Button> };
}
