import type { OBSWebSocket } from 'obs-websocket-js';
import type { PictureSplit } from '@tb/core/link';

const parts = [
  { name: '联动台·分屏取景', kind: 'crop_filter' },
  { name: '联动台·分屏缩放', kind: 'scale_filter' },
  { name: '联动台·分屏平铺', kind: 'scroll_filter' }
] as const;
export function isSplitFilter(name: string) { return parts.some(part => part.name === name); }

type StoredFilter = {
  filterName: string; filterKind: string; filterIndex: number;
  filterSettings: Record<string, unknown>; filterEnabled: boolean;
};
export type SplitState = readonly StoredFilter[];
type Requests = Parameters<OBSWebSocket['callBatch']>[0];

// OBS uses each filter's output as the next filter's input. Keep the sampling step before repeat,
// even if the other layout was used first or the user reordered filters between connections.
export function planSplit(sourceName: string, current: SplitState, split?: PictureSplit) {
  const requests: Requests = [];
  const after = current.map(filter => ({ ...filter }));
  const desired = [split && !split.grid ? split.tile : undefined, split?.grid ? split.tile : undefined, split?.repeat];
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
    if (!found) {
      requests.push({ requestType: 'CreateSourceFilter', requestData: { ...target, filterKind, filterSettings } });
      after.push({ filterName, filterKind, filterEnabled: true, filterIndex: 1 + Math.max(-1, ...after.map(f => f.filterIndex)), filterSettings });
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
  if (split) {
    const tile = after.find(f => f.filterName === parts[split.grid ? 1 : 0].name)!;
    const repeat = after.find(f => f.filterName === parts[2].name)!;
    if (tile.filterIndex > repeat.filterIndex) {
      const filterIndex = repeat.filterIndex;
      requests.push({ requestType: 'SetSourceFilterIndex', requestData: { sourceName, filterName: tile.filterName, filterIndex } });
      for (const filter of after) if (filter.filterIndex >= filterIndex && filter.filterIndex < tile.filterIndex) filter.filterIndex++;
      tile.filterIndex = filterIndex;
    }
  }
  return { requests, after };
}
