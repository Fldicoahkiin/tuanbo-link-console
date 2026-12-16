import type { OBSRequestTypes } from 'obs-websocket-js';
import { obsSourceKinds, type ObsSourceKind } from '@tb/schema';

/** Requests used by the desktop's control, scene editing, playback and output protection. */
export const obsFeatureRequests = {
  '场景和转场': ['GetSceneList', 'CreateScene', 'GetCurrentProgramScene', 'SetCurrentProgramScene', 'GetSceneTransitionList',
    'GetCurrentSceneTransition', 'SetCurrentSceneTransition', 'SetCurrentSceneTransitionDuration', 'GetSceneSceneTransitionOverride', 'SetSceneSceneTransitionOverride'],
  '场景项编辑': ['GetPersistentData', 'SetPersistentData', 'GetSceneItemList', 'GetGroupSceneItemList', 'CreateSceneItem', 'GetSceneItemId', 'GetSceneItemEnabled', 'SetSceneItemEnabled',
    'GetSceneItemLocked', 'SetSceneItemLocked', 'SetSceneItemIndex', 'GetSceneItemTransform', 'SetSceneItemTransform'],
  '来源和滤镜': ['GetInputKindList', 'GetInputList', 'GetInputSettings', 'SetInputSettings', 'GetInputPropertiesListPropertyItems', 'CreateInput', 'RemoveInput',
    'GetSourceFilterList', 'CreateSourceFilter', 'RemoveSourceFilter', 'SetSourceFilterSettings', 'SetSourceFilterEnabled', 'SetSourceFilterIndex'],
  '音频和媒体播放': ['GetSpecialInputs', 'GetSourceActive', 'GetInputMute', 'SetInputMute', 'GetInputVolume', 'SetInputVolume', 'SetInputAudioMonitorType',
    'GetInputAudioTracks', 'GetMediaInputStatus', 'SetMediaInputCursor', 'TriggerMediaInputAction'],
  '画面检查': ['GetVideoSettings', 'GetMonitorList', 'GetSourceScreenshot', 'SaveSourceScreenshot', 'GetStreamStatus', 'GetRecordStatus']
} satisfies Record<string, (keyof OBSRequestTypes)[]>;

const upgradeObs = '请确认已启用与当前 OBS 配套的 WebSocket 5.x 插件。';

// The basic scene inventory is shared by all projects. Check the rest at the
// operation that uses it, including input creation and audio routing.
const inventoryRequests = new Set<keyof OBSRequestTypes>([
  'GetSceneList', 'GetCurrentProgramScene', 'GetSceneTransitionList', 'GetSceneItemList',
  'GetInputKindList', 'GetInputList', 'GetSourceFilterList', 'GetVideoSettings'
]);

export function checkObsRequests(version: string, available: readonly string[]): void {
  const provided = new Set(available);
  const missing = Object.entries(obsFeatureRequests).filter(([, requests]) => requests.some(request => inventoryRequests.has(request) && !provided.has(request)));
  if (missing.length) throw new Error(`OBS ${version} 的控制接口缺少「${missing.map(([feature]) => feature).join('、')}」所需功能。${upgradeObs}`);
}

export function obsSourceKindId(kind: ObsSourceKind, available: readonly string[]): string | undefined {
  const preferred = obsSourceKinds[kind].inputKind;
  if (available.includes(preferred)) return preferred;
  // OBS's GDI+ text source keeps the same font and text settings across revisions.
  if (kind === 'text') return available.find(id => /^text_gdiplus(?:_v\d+)?$/.test(id));
  return undefined;
}

export function obsConnectFailure(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  if (/server sent (?:no|an invalid) subprotocol/i.test(detail) || (error instanceof Error && 'code' in error && error.code === 4010)) {
    return `这个地址的服务不支持联动台使用的 WebSocket 协议。请先确认端口。${upgradeObs}`;
  }
  if (detail.startsWith('OBS WebSocket 连接超时')) return detail + '。请确认连接的是 OBS 的 WebSocket 5.x 端口，并查看 OBS 窗口是否有启动提示。';
  return detail;
}
