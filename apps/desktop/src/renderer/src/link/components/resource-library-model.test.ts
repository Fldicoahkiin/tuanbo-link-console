import { describe, expect, it } from 'vitest';
import type { LinkObsInventory } from '@tb/core/link';
import { buildObsVisualResources, MEDIA_DRAG_TYPE, parseObsResource, readMediaDrag, setMediaDrag } from './resource-library-model';

it.each([false, true])('素材拖放沿用新轨道识别的类型，并保留只放画面的选择（%s）', pictureOnly => {
  const data = new Map<string, string>();
  const transfer = { setData: (type: string, value: string) => { data.set(type, value); }, getData: (type: string) => data.get(type) ?? '' };
  expect(readMediaDrag(transfer)).toBeNull();
  setMediaDrag(transfer, 'video', pictureOnly);
  expect(data.get(MEDIA_DRAG_TYPE)).toBe('video');
  expect(readMediaDrag(transfer)).toEqual({ assetId: 'video', pictureOnly });
});

describe('OBS 场景资源', () => {
  it('资源库只列 OBS 场景，拖放时只认场景', () => {
    const inventory: LinkObsInventory = {
      scenes: ['主场景', '团播联动台输出', '备用场景'],
      inputs: ['主摄像头'],
      inputKinds: { 主摄像头: 'dshow_input' },
      inputAudioStates: {},
      sceneItems: { 主场景: ['主摄像头'] },
      filters: {},
      transitions: [],
      sourceSizes: {}
    };
    const resources = buildObsVisualResources(inventory);
    expect(resources).toEqual([{ id: 'scene:主场景', kind: 'scene', name: '主场景' }, { id: 'scene:备用场景', kind: 'scene', name: '备用场景' }]);
    expect(parseObsResource(JSON.stringify(resources[1]))).toEqual(resources[1]);
    expect(() => parseObsResource(JSON.stringify({ kind: 'sceneItem', name: '主摄像头' }))).toThrow('拖进来的不是 OBS 场景');
  });
});
