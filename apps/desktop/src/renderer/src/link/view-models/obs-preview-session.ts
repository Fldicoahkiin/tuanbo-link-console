import { toUserErrorMessage } from '@tb/core/link';
import { ObsPreviewSession } from '../../registry/obs-preview-session';
import { useIntegrationStore } from '../stores/integration-store';
import { useConnectionCheckStore } from '../stores/connection-check-store';
import { linkDesktopViewModel as desktop } from './link-desktop-view-model';

export const obsPreviewSession = new ObsPreviewSession({
  getObsLiveFrame: async (maxEdge) => {
    const { status, connection } = useIntegrationStore.getState().obs;
    const current = (): boolean => {
      const live = useIntegrationStore.getState().obs;
      return live.status === status && live.connection === connection;
    };
    try {
      const frame = await desktop.getObsLiveFrame(maxEdge);
      if (frame.width <= 0 || frame.height <= 0 || frame.rgba.byteLength !== frame.width * frame.height * 4) throw new Error('OBS 预览画面数据不完整');
      if (!current()) throw new Error('OBS 连接已切换，上一帧已取消');
      useConnectionCheckStore.getState().receivedPreview();
      return frame;
    } catch (error) {
      if (current()) useConnectionCheckStore.getState().finish('preview', 'error', toUserErrorMessage(error));
      throw error;
    }
  },
  closeObsLivePreview: () => desktop.closeObsLivePreview()
});
