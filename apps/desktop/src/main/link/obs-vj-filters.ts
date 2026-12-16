import type { OBSWebSocket } from 'obs-websocket-js';
import { OBS_PICTURE_FILTER_KIND } from '@tb/core/link';
import { FULL_VJ_MESH, type VjChainEffect, type VjMesh, type VjRegion } from '@tb/schema';

type Batch = Parameters<OBSWebSocket['callBatch']>[0];
type Filter = { filterName?: unknown; filterKind?: unknown; filterEnabled?: unknown; filterSettings?: unknown; filterIndex?: unknown };
const effectPrefix = '团播联动台·VJ 效果·';
export const VJ_MASTER_FILTER = '团播联动台·VJ 调色';
export const VJ_MESH_FILTER = '团播联动台·VJ 网格';
export const VJ_MESH_KIND = 'tblink_vj_mesh';
export const VJ_REGION_KIND = 'tblink_vj_region';
const effectKinds = { color: OBS_PICTURE_FILTER_KIND, sharpen: 'sharpness_filter_v2', chroma: 'chroma_key_filter_v2', luma: 'luma_key_filter_v2' } as const;
const managedKinds = new Set<string>(Object.values(effectKinds));
const managedName = (effect: VjChainEffect): string => effectPrefix + effect.id;

type FilterSettings = Record<string, number | string>;
function effectSettings(effect: VjChainEffect): FilterSettings {
  switch (effect.kind) {
    case 'color': return { opacity: 1, brightness: effect.brightness, saturation: effect.saturation, contrast: effect.contrast, hue_shift: effect.hue };
    case 'sharpen': return { sharpness: effect.amount };
    case 'chroma': return { key_color_type: effect.color, similarity: effect.similarity, smoothness: effect.smoothness, spill: effect.spill };
    case 'luma': return { luma_min: effect.min, luma_max: effect.max, luma_min_smooth: effect.minSmooth, luma_max_smooth: effect.maxSmooth };
  }
}

export function vjEffectRequests(sourceName: string, filters: Filter[], effects: readonly VjChainEffect[]): Batch {
  const result: Batch = [];
  const names = effects.map(managedName);
  const obsolete = filters.filter(entry => typeof entry.filterName === 'string' && entry.filterName.startsWith(effectPrefix)
    && typeof entry.filterKind === 'string' && managedKinds.has(entry.filterKind) && !names.includes(entry.filterName));
  for (const filter of obsolete) result.push({ requestType: 'RemoveSourceFilter', requestData: { sourceName, filterName: String(filter.filterName) } });
  for (const effect of effects) {
    const filterName = managedName(effect);
    const filterKind = effectKinds[effect.kind];
    const filterSettings = effectSettings(effect);
    const existing = filters.find(filter => filter.filterName === filterName);
    if (existing && existing.filterKind !== filterKind) throw new Error('OBS 中有同名的 VJ 效果，请检查该来源');
    if (!existing) result.push({ requestType: 'CreateSourceFilter', requestData: { sourceName, filterName, filterKind, filterSettings } });
    else if (!sameSettings(existing.filterSettings, filterSettings)) result.push({
      requestType: 'SetSourceFilterSettings', requestData: { sourceName, filterName, filterSettings, overlay: true }
    });
    if ((existing?.filterEnabled ?? true) !== effect.enabled) result.push({
      requestType: 'SetSourceFilterEnabled', requestData: { sourceName, filterName, filterEnabled: effect.enabled }
    });
  }
  // libobs evaluates the last index first. Keep the master fade at index zero.
  const order = [VJ_MASTER_FILTER, ...names.reverse()];
  if ((effects.length || obsolete.length) && order.some((name, index) => !filters.some(filter => filter.filterName === name && filter.filterIndex === index))) {
    order.forEach((filterName, filterIndex) => result.push({
      requestType: 'SetSourceFilterIndex', requestData: { sourceName, filterName, filterIndex }
    }));
  }
  return result;
}

function sameSettings(current: unknown, next: FilterSettings): boolean {
  return typeof current === 'object' && current !== null &&
    Object.entries(next).every(([key, value]) => (current as Record<string, unknown>)[key] === value);
}

export function vjMeshRequests(sourceName: string, filters: Filter[], mesh: VjMesh | null): Batch {
  return mappingRequests(sourceName, filters, VJ_MESH_FILTER, VJ_MESH_KIND, mesh && meshSettings(mesh));
}

export function vjRegionRequests(sourceName: string, filters: Filter[], region: VjRegion, test: boolean): Batch {
  const settings = meshSettings(region.mesh ?? FULL_VJ_MESH);
  const mask = region.mask;
  settings.mask_on = mask ? 1 : 0;
  settings.test_on = test ? 1 : 0;
  if (mask) for (let i = 0; i < 8; i++) {
    const point = mask[i] ?? mask[0]!;
    settings[`mx${i}`] = point.x / 100;
    settings[`my${i}`] = point.y / 100;
  }
  return mappingRequests(sourceName, filters, '团播联动台·VJ 区域', VJ_REGION_KIND, region.mesh || mask || test ? settings : null);
}

export function vjPatternRequests(sourceName: string, filters: Filter[], enabled: boolean): Batch {
  return mappingRequests(sourceName, filters, '团播联动台·VJ 校正测试图', VJ_REGION_KIND, enabled ? { test_on: 1 } : null);
}

function meshSettings(mesh: VjMesh): Record<string, number> {
  const settings: Record<string, number> = {};
  mesh.forEach(({ x, y }, index) => { settings[`x${index}`] = x / 100; settings[`y${index}`] = y / 100; });
  return settings;
}

function mappingRequests(sourceName: string, filters: Filter[], filterName: string, filterKind: string, filterSettings: FilterSettings | null): Batch {
  const existing = filters.find(filter => filter.filterName === filterName);
  const target = { sourceName, filterName };
  if (existing && existing.filterKind !== filterKind) throw new Error('OBS 中有同名的 VJ 滤镜，请检查该来源');
  if (!filterSettings) return existing ? [{ requestType: 'RemoveSourceFilter', requestData: target }] : [];
  const requests: Batch = [existing ? {
    requestType: 'SetSourceFilterSettings', requestData: { ...target, filterSettings, overlay: true }
  } : {
    requestType: 'CreateSourceFilter', requestData: { ...target, filterSettings, filterKind }
  }];
  if (existing?.filterEnabled === false) requests.push({ requestType: 'SetSourceFilterEnabled', requestData: { ...target, filterEnabled: true } });
  return requests;
}
