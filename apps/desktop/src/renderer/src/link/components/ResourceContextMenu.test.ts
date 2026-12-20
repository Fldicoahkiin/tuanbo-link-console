import { describe, expect, it } from 'vitest';
import { supportedObsSourceKinds } from './ResourceContextMenu';

describe('素材库 OBS 来源菜单', () => {
  it('不提供摄像头或采集卡入口', () => {
    const kinds = supportedObsSourceKinds(['dshow_input', 'ffmpeg_source', 'image_source']);
    expect(kinds).toEqual(['media', 'image']);
    expect(kinds).not.toContain('camera');
  });

  it('按当前 OBS 实际来源类型过滤入口，并兼容不同版本的文本来源', () => {
    expect(supportedObsSourceKinds(['text_gdiplus_v2', 'wasapi_output_capture'])).toEqual(['text', 'audioOutput']);
    expect(supportedObsSourceKinds(['ffmpeg_source', 'browser_source'])).toEqual(['media', 'browser']);
  });

  it('没有 OBS 来源能力清单时不显示可能不可用的入口', () => {
    expect(supportedObsSourceKinds()).toEqual([]);
  });
});
