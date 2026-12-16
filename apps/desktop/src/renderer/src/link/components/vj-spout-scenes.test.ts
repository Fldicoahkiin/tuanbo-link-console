import { describe, expect, it } from 'vitest';
import { spoutReceiverScenes } from './vj-spout-scenes';

describe('VJ 接收场景', () => {
  it('按来源种类找直接、分组和嵌套的接收场景，不按场景名猜测', () => {
    const scenes = ['舞台', '接收', 'Spout2 Capture'];
    const actual = spoutReceiverScenes({
      scenes, inputs: ['主画面', '摄像头'], inputKinds: { 主画面: 'spout_capture', 摄像头: 'dshow_input' },
      sceneItems: { 舞台: ['组'], 组: ['接收'], 接收: ['主画面', '组'], 'Spout2 Capture': ['摄像头'] },
      inputAudioStates: {}, filters: {}, transitions: [], sourceSizes: {}
    });
    expect([...actual]).toEqual(['舞台', '接收']);
    expect(spoutReceiverScenes(null).size).toBe(0);
  });
});
