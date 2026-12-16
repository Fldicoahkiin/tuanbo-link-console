import type { LinkMediaAsset, LinkMediaFolder } from '@tb/schema';

export type MediaFilter = 'all' | 'folder' | LinkMediaAsset['kind'];
export type MediaSort = 'name' | 'type' | 'status';
export type MediaAvailability = Record<string, { fileAvailable: boolean }> | null;
export type MediaRow =
  | { kind: 'folder'; folder: LinkMediaFolder; depth: number }
  | { kind: 'asset'; asset: LinkMediaAsset; depth: number };

const nameCollator = new Intl.Collator('zh-CN');
const searchNames = new WeakMap<LinkMediaAsset | LinkMediaFolder, string>();
function searchableName(item: LinkMediaAsset | LinkMediaFolder): string {
  const cached = searchNames.get(item);
  if (cached !== undefined) return cached;
  const normalized = item.name.toLocaleLowerCase('zh-CN');
  searchNames.set(item, normalized);
  return normalized;
}

/** Sort each folder once. Searches walk each folder once, retaining ancestors
 * of matches. The explicit stack also handles very deep imported trees. */
export function indexResources(assets: LinkMediaAsset[], folders: LinkMediaFolder[], sort: MediaSort, availability: MediaAvailability) {
  const folderByParent = new Map<string | null, LinkMediaFolder[]>();
  const assetByFolder = new Map<string | null, LinkMediaAsset[]>();
  for (const folder of folders) {
    const children = folderByParent.get(folder.parentId) ?? [];
    children.push(folder);
    folderByParent.set(folder.parentId, children);
  }
  for (const asset of assets) {
    const children = assetByFolder.get(asset.folderId) ?? [];
    children.push(asset);
    assetByFolder.set(asset.folderId, children);
  }
  for (const group of folderByParent.values()) group.sort((a, b) => nameCollator.compare(a.name, b.name));
  for (const group of assetByFolder.values()) group.sort((a, b) => compareAssets(a, b, sort, availability));

  return (search: string, filter: MediaFilter, expanded: ReadonlySet<string>): MediaRow[] => {
    const query = search.trim().toLocaleLowerCase('zh-CN');
    const rows: MediaRow[] = [];
    type Frame = { id: string | null; depth: number; next: number; row: number };
    const stack: Frame[] = [{ id: null, depth: 0, next: 0, row: -1 }];
    while (stack.length) {
      const frame = stack[stack.length - 1]!;
      const folder = folderByParent.get(frame.id)?.[frame.next++];
      if (folder) {
        rows.push({ kind: 'folder', folder, depth: frame.depth });
        if (query || expanded.has(folder.id)) stack.push({ id: folder.id, depth: frame.depth + 1, next: 0, row: rows.length - 1 });
        continue;
      }
      if (filter !== 'folder') for (const asset of assetByFolder.get(frame.id) ?? []) {
        if (filter !== 'all' && filter !== asset.kind) continue;
        if (query && !searchableName(asset).includes(query)) continue;
        rows.push({ kind: 'asset', asset, depth: frame.depth });
      }
      if (query && frame.row >= 0 && rows.length === frame.row + 1) {
        const row = rows[frame.row]!;
        if (row.kind === 'folder' && !searchableName(row.folder).includes(query)) rows.pop();
      }
      stack.pop();
    }
    return rows;
  };
}

function compareAssets(
  left: LinkMediaAsset,
  right: LinkMediaAsset,
  sort: MediaSort,
  availability: MediaAvailability
): number {
  if (sort === 'type') return nameCollator.compare(`${left.kind}:${left.name}`, `${right.kind}:${right.name}`);
  if (sort === 'status') {
    const leftStatus = availability?.[left.id]?.fileAvailable === false ? 1 : 0;
    const rightStatus = availability?.[right.id]?.fileAvailable === false ? 1 : 0;
    if (leftStatus !== rightStatus) return leftStatus - rightStatus;
  }
  return nameCollator.compare(left.name, right.name);
}
