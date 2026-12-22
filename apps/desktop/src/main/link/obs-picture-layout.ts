import type { OBSWebSocket } from 'obs-websocket-js';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { PictureDetail, PictureParticles, PictureTexture, PictureSplit } from '@tb/core/link';

import { choreographyKinds, isCardEffect, type ChoreographyFrame } from '@tb/schema';

export const CARD_FILTER_KIND = 'tblink_floating_cards';
export function isCardFrame(frame: ChoreographyFrame) {
  return isCardEffect(choreographyKinds[frame.mode]!);
}
export const DANCE_FILTER_KIND = 'tblink_choreography';
export const SHUTTER_FILTER_KIND = 'tblink_slow_shutter';
export const PARTICLE_FILTER_KIND = 'tblink_particles';
const parts = [
  { name: '联动台·分屏取景', kind: 'crop_filter' },
  { name: '联动台·分屏缩放', kind: 'scale_filter' },
  { name: '联动台·分屏平铺', kind: 'scroll_filter' },
  { name: '联动台·画面纹理', kind: 'mask_filter_v2' },
  { name: '联动台·细节取样', kind: 'scale_filter' },
  { name: '联动台·细节还原', kind: 'scale_filter' },
  { name: '联动台·动作残影', kind: 'tblink_motion_trail' },
  { name: '联动台·慢门', kind: SHUTTER_FILTER_KIND },
  { name: '联动台·粒子', kind: PARTICLE_FILTER_KIND },
  ...[1,2,3,4].flatMap(slot => [
    { name: '联动台·舞台效果' + slot, kind: DANCE_FILTER_KIND },
    { name: '联动台·悬浮卡片' + slot, kind: CARD_FILTER_KIND }
  ])
] as const;
export function layoutFilterKind(name: string) {
  if (parts.some(p => (p.kind === DANCE_FILTER_KIND || p.kind === CARD_FILTER_KIND) && p.name === name)) return 'dance';
  if (name === parts[8].name) return 'particles';
  if (name === parts[7].name) return 'shutter';
  if (name === parts[6].name) return 'trail';
  if (name === parts[4].name || name === parts[5].name) return 'detail';
  if (name === parts[3].name) return 'texture';
  return parts.some(part => part.name === name) ? 'split' : undefined;
}
export type PictureLayout = { choreography?: ChoreographyFrame[] | undefined; split?: PictureSplit; texture?: PictureTexture; particles?: PictureParticles; detail?: PictureDetail };

type StoredFilter = {
  filterName: string; filterKind: string; filterIndex: number;
  filterSettings: Record<string, unknown>; filterEnabled: boolean;
};
export type LayoutState = readonly StoredFilter[];
type Requests = Parameters<OBSWebSocket['callBatch']>[0];

// OBS uses each filter's output as the next filter's input. Keep the sampling step before repeat,
// even if the other layout was used first or the user reordered filters between connections.
export function planLayout(sourceName: string, current: LayoutState, { split, texture, detail, particles, choreography }: PictureLayout, directory?: string, colorIndex?: number) {
  const requests: Requests = [];
  const after = current.map(filter => ({ ...filter }));
  if (texture && !directory) throw new Error('找不到画面纹理目录，请检查安装文件');
  const surface = texture && directory ? {
    image_path: join(directory, texture.file), type: texture.multiply ? 'blend_mul_filter.effect' : 'blend_add_filter.effect',
    opacity: texture.opacity, color: 0xffffff, stretch: true
  } : undefined;
  if (choreography && choreography.length > 4) throw new Error('同一画面最多同时使用四层舞台效果，请错开或移除一层');
  const desired = [split && !split.grid ? split.tile : undefined, split?.grid ? split.tile : undefined, split?.repeat, surface,
    detail?.down, detail?.up, detail?.trails, detail?.shutter, particles,
    ...(choreography ?? []).flatMap(frame => {
      const settings: Record<string, number> = {};
      for (const [key,value] of Object.entries(frame)) if (value !== undefined) settings[key] = value;
      return isCardFrame(frame) ? [undefined, settings] : [settings, undefined];
    })];
  for (const [index, { name: filterName, kind: filterKind }] of parts.entries()) {
    const filterSettings = desired[index];
    const found = after.find(f => f.filterName === filterName);
    const target = { sourceName, filterName };
    if (found && found.filterKind !== filterKind) {
      if (filterSettings) throw new Error('清理名称冲突后再试。请在 OBS 里给已有的“' + filterName + '”滤镜改名');
      continue;
    }
    if (!filterSettings) {
      if (found?.filterEnabled) {
        requests.push({ requestType: 'SetSourceFilterEnabled', requestData: { ...target, filterEnabled: false } });
        found.filterEnabled = false;
      }
      continue;
    }
    if (surface && filterSettings === surface && (!found?.filterEnabled || found.filterSettings.image_path !== surface.image_path)
      && !existsSync(surface.image_path)) throw new Error('缺少画面纹理文件，请检查安装文件');
    if (!found) {
      requests.push({ requestType: 'CreateSourceFilter', requestData: { ...target, filterKind, filterSettings } });
      after.push({ filterName, filterKind, filterEnabled: true, filterIndex: 1 + Math.max(colorIndex ?? -1, ...after.map(f => f.filterIndex)), filterSettings });
      continue;
    }
    if (Object.entries(filterSettings).some(([key, value]) => found.filterSettings[key] !== value)) {
      requests.push({ requestType: 'SetSourceFilterSettings', requestData: { ...target, filterSettings, overlay: true } });
      found.filterSettings = filterSettings;
    }
    if (!found.filterEnabled) {
      requests.push({ requestType: 'SetSourceFilterEnabled', requestData: { ...target, filterEnabled: true } });
      found.filterEnabled = true;
    }
  }
  // Work backwards. Apply the texture over the whole grid and keep color correction last,
  // including when the color filter already existed at the start of this clip.
  const indexOf = (part: typeof parts[number]) => after.find(filter => filter.filterName === part.name)!.filterIndex;
  const before = (first: typeof parts[number], filterIndex: number) => {
    const filter = after.find(f => f.filterName === first.name)!;
    if (filter.filterIndex < filterIndex) return;
    requests.push({ requestType: 'SetSourceFilterIndex', requestData: { sourceName, filterName: first.name, filterIndex } });
    if (colorIndex !== undefined && colorIndex >= filterIndex && colorIndex < filter.filterIndex) colorIndex++;
    for (const other of after) if (other.filterIndex >= filterIndex && other.filterIndex < filter.filterIndex) other.filterIndex++;
    filter.filterIndex = filterIndex;
  };
  const order = [0, 1, 2, 4, 5, 6, 7, 3, 8, ...parts.slice(9).map((_, i) => 9 + i)].filter(i => desired[i] !== undefined);
  let next = colorIndex;
  for (const i of order.reverse()) {
    const part = parts[i]!;
    if (next !== undefined) before(part, next);
    next = indexOf(part);
  }
  return { requests, after, colorIndex };
}
