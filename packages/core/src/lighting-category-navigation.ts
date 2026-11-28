import { defaultEffectCategoryId, type LightingUserLibrary } from '@tb/schema';
import { presetEffectsCategoryId } from './lighting-library-classification';
import type { LinkCommand } from './link-command';
import { projectLightingLibrary, setLightingLibraryCommand } from './lighting-library';

type Display = NonNullable<LightingUserLibrary['navigation']>[number]['display'];
export type LightingCategoryMenuItem = {
  id: string; name: string; display: Display; categoryId: string;
  parentId: string | null; ancestors: string[]; path: string; visible: boolean;
};
type CategoryMenu = Pick<LightingUserLibrary, 'categories' | 'navigation'>;

/** Each sibling list follows the saved order. Attribute tags and the preset shelf have separate browsers. */
export function lightingCategoryNavigation(library: CategoryMenu): LightingCategoryMenuItem[] {
  const saved = new Map(library.navigation?.map((item, index) => [item.id, { ...item, index }]));
  const children = new Map<string | null, LightingCategoryMenuItem[]>();
  for (const category of library.categories) {
    if (category.id === presetEffectsCategoryId || category.id.startsWith('attribute:')) continue;
    const root = category.id === defaultEffectCategoryId;
    const parentId = root ? null : category.parentId ?? defaultEffectCategoryId;
    const id = `category:${category.id}`;
    const item: LightingCategoryMenuItem = { id, categoryId: category.id, name: category.name, parentId,
      display: root ? 'common' : saved.get(id)?.display ?? 'common', ancestors: [], path: category.name, visible: true };
    const siblings = children.get(parentId);
    if (siblings) siblings.push(item);
    else children.set(parentId, [item]);
  }
  const ordered: LightingCategoryMenuItem[] = [];
  const visit = (parent: LightingCategoryMenuItem | null): void => {
    const siblings = children.get(parent?.categoryId ?? null) ?? [];
    siblings.sort((a, b) => (saved.get(a.id)?.index ?? Infinity) - (saved.get(b.id)?.index ?? Infinity));
    for (const item of siblings) {
      item.ancestors = parent ? [...parent.ancestors, parent.categoryId] : [];
      item.path = parent ? `${parent.path} / ${item.name}` : item.name;
      item.visible = (parent?.visible ?? true) && item.display !== 'hidden';
      ordered.push(item);
      visit(item);
    }
  };
  visit(null);
  return ordered;
}

export type LightingFolderPlacement = 'inside' | 'before' | 'after';
type FolderDrop = { targetId: string; placement: LightingFolderPlacement };

/** Used for both the hover indication and the final drop against the latest document. */
export function lightingFolderDestination(items: LightingCategoryMenuItem[], sourceId: string, drop: FolderDrop):
  { parent: LightingCategoryMenuItem; unchanged: boolean } | { error: string } {
  const source = items.find(item => item.categoryId === sourceId);
  const target = items.find(item => item.categoryId === drop.targetId);
  if (!source || !target) return { error: '文件夹已删除，请重新拖动' };
  if (!source.parentId) return { error: '素材库是固定文件夹' };
  if (source === target) return { error: '请选择其他文件夹' };
  const parent = drop.placement === 'inside' ? target : items.find(item => item.categoryId === target.parentId);
  if (!parent) return { error: '文件夹只能放在素材库内' };
  if (parent === source || parent.ancestors.includes(sourceId)) return { error: '文件夹不能移到自己的子文件夹里' };
  if (parent.categoryId !== source.parentId && items.some(item => item.parentId === parent.categoryId && item.name === source.name)) {
    return { error: '目标位置已有同名文件夹，请先重命名' };
  }
  let unchanged = false;
  if (source.parentId === parent.categoryId) {
    const siblings = items.filter(item => item.parentId === parent.categoryId);
    unchanged = drop.placement === 'inside' || siblings[siblings.indexOf(target) + (drop.placement === 'before' ? -1 : 1)] === source;
  }
  return { parent, unchanged };
}

export function moveLightingFolderCommand(sourceId: string, drop: FolderDrop): LinkCommand {
  return { id: crypto.randomUUID(), label: '移动素材文件夹', scope: 'lighting', execute(project) {
    const library = projectLightingLibrary(project);
    const items = lightingCategoryNavigation(library);
    const destination = lightingFolderDestination(items, sourceId, drop);
    if ('error' in destination) throw new Error(destination.error);
    const parentId = destination.parent.categoryId;
    const source = items.find(item => item.categoryId === sourceId)!;
    const reparent = source.parentId !== parentId;
    if (destination.unchanged) return project;

    const siblings = items.filter(item => item.parentId === parentId && item !== source);
    const at = drop.placement === 'inside' ? siblings.length
      : siblings.findIndex(item => item.categoryId === drop.targetId) + (drop.placement === 'after' ? 1 : 0);
    siblings.splice(at, 0, source);
    // Only sibling order matters in navigation. Descendants and Cue memberships keep their stable IDs.
    const navigation = [...items.filter(item => item !== source && item.parentId !== parentId), ...siblings]
      .map(({ id, display }) => ({ id, display }));
    const categories = reparent ? library.categories.map(category => category.id === sourceId
      ? { ...category, parentId: parentId === defaultEffectCategoryId ? undefined : parentId }
      : category) : library.categories;
    return setLightingLibraryCommand({ ...library, categories, navigation,
      version: parentId === defaultEffectCategoryId ? library.version : 3 }).execute(project);
  }, undo: before => before };
}

/** Parent and child can both be selected. Each subtree participates exactly once. */
function folderRoots(items: LightingCategoryMenuItem[], ids: readonly string[]): LightingCategoryMenuItem[] {
  const selected = new Set(ids);
  const matches = items.filter(item => selected.has(item.categoryId));
  if (!selected.size || matches.length !== selected.size) throw new Error('文件夹已删除，请重新选择');
  if (matches.some(item => !item.parentId)) throw new Error('素材库是固定文件夹');
  return matches.filter(item => !item.ancestors.some(id => selected.has(id)));
}

export function deleteLightingFoldersCommand(ids: readonly string[]): LinkCommand {
  return { id: crypto.randomUUID(), label: '删除素材文件夹', scope: 'lighting', execute(project) {
    const library = projectLightingLibrary(project);
    const items = lightingCategoryNavigation(library);
    const roots = new Map(folderRoots(items, ids).map(item => [item.categoryId, item.parentId!]));
    const parents = new Map<string, string>();
    for (const item of items) {
      const removedRoot = [item.categoryId, ...item.ancestors].find(id => roots.has(id));
      if (removedRoot) parents.set(item.categoryId, roots.get(removedRoot)!);
    }
    return setLightingLibraryCommand({ ...library,
      categories: library.categories.filter(item => !parents.has(item.id)),
      navigation: (library.navigation ?? []).filter(item => !parents.has(item.id.slice('category:'.length))),
      entries: library.entries.map(entry => entry.categoryIds.some(id => parents.has(id))
        ? { ...entry, categoryIds: [...new Set([...entry.categoryIds.filter(id => !parents.has(id)), ...entry.categoryIds.flatMap(id => parents.get(id) ?? [])])] } : entry)
    }).execute(project);
  }, undo: before => before };
}

type FolderCopy = { folders: LightingCategoryMenuItem[]; memberships: { entryId: string; folders: string[] }[] };

export function copyLightingFolders(library: LightingUserLibrary, ids: readonly string[]): FolderCopy {
  const items = lightingCategoryNavigation(library);
  const roots = new Set(folderRoots(items, ids).map(item => item.categoryId));
  const folders = items.filter(item => roots.has(item.categoryId) || item.ancestors.some(id => roots.has(id)));
  const copied = new Set(folders.map(item => item.categoryId));
  const memberships = library.entries.flatMap(entry => {
    const folders = entry.categoryIds.filter(id => copied.has(id));
    return folders.length ? [{ entryId: entry.id, folders }] : [];
  });
  return { folders, memberships };
}

export function pasteLightingFoldersCommand(copy: FolderCopy, targetId: string): LinkCommand {
  const ids = new Map(copy.folders.map(item => [item.categoryId, crypto.randomUUID()]));
  return { id: crypto.randomUUID(), label: '粘贴素材文件夹', scope: 'lighting', execute(project) {
    const library = projectLightingLibrary(project);
    const items = lightingCategoryNavigation(library);
    if (!items.some(item => item.categoryId === targetId)) throw new Error('目标文件夹已删除');
    if (ids.has(targetId)) throw new Error('请选择所复制文件夹以外的位置');
    const occupied = new Set(items.filter(item => item.parentId === targetId).map(item => item.name));
    const categories = copy.folders.map(item => {
      const nestedParent = ids.get(item.parentId!);
      const parentId = nestedParent ?? targetId;
      let name = item.name;
      if (!nestedParent) {
        for (let count = 1; occupied.has(name); count++) {
          const suffix = count === 1 ? ' 副本' : ` 副本 ${count}`;
          name = item.name.slice(0, 64 - suffix.length).trimEnd() + suffix;
        }
        occupied.add(name);
      }
      return { id: ids.get(item.categoryId)!, name, custom: true, section: 'effect' as const,
        ...(parentId !== defaultEffectCategoryId && { parentId }) };
    });
    const available = new Set(library.entries.map(entry => entry.id));
    if (copy.memberships.some(entry => !available.has(entry.entryId))) throw new Error('复制的素材已移除，请重新复制文件夹');
    const memberships = new Map(copy.memberships.map(entry => [entry.entryId, entry.folders.map(id => ids.get(id)!)]));
    return setLightingLibraryCommand({ ...library, version: 3, categories: [...library.categories, ...categories],
      navigation: [...items.map(({ id, display }) => ({ id, display })), ...copy.folders.map(item => ({
        id: `category:${ids.get(item.categoryId)!}`, display: item.display
      }))],
      entries: library.entries.map(entry => memberships.has(entry.id)
        ? { ...entry, categoryIds: [...entry.categoryIds, ...memberships.get(entry.id)!] } : entry)
    }).execute(project);
  }, undo: before => before };
}

export function lightingFoldersDestination(items: LightingCategoryMenuItem[], ids: readonly string[], drop: FolderDrop): ReturnType<typeof lightingFolderDestination> {
  try {
    const roots = folderRoots(items, ids);
    const names = new Set<string>();
    let dest: ReturnType<typeof lightingFolderDestination> = { error: '请选择文件夹' };
    let unchanged = true;
    for (const root of roots) {
      dest = lightingFolderDestination(items, root.categoryId, drop);
      if ('error' in dest) return dest;
      if (names.has(root.name)) return { error: '所选文件夹有重名，请先重命名' };
      names.add(root.name);
      unchanged &&= dest.unchanged;
    }
    return 'error' in dest ? dest : { ...dest, unchanged };
  } catch (cause) { return { error: cause instanceof Error ? cause.message : String(cause) }; }
}

export function moveLightingFoldersCommand(ids: readonly string[], drop: FolderDrop): LinkCommand {
  return { id: crypto.randomUUID(), label: '移动素材文件夹', scope: 'lighting', execute(project) {
    const items = lightingCategoryNavigation(projectLightingLibrary(project));
    const destination = lightingFoldersDestination(items, ids, drop);
    if ('error' in destination) throw new Error(destination.error);
    if (destination.unchanged) return project;
    const roots = folderRoots(items, ids);
    if (drop.placement === 'after') roots.reverse();
    return roots.reduce((next, item) => moveLightingFolderCommand(item.categoryId, drop).execute(next), project);
  }, undo: before => before };
}

export function updateLightingCategoryNavigationCommand(id: string, change: { display: Display } | { move: -1 | 1 } | { at: string }): LinkCommand {
  return { id: crypto.randomUUID(), label: '调整灯光分类菜单', scope: 'lighting', execute(project) {
    const library = projectLightingLibrary(project);
    const items = lightingCategoryNavigation(library);
    const index = items.findIndex(item => item.id === id);
    if (index < 0) throw new Error('分类已不存在');
    const item = items[index]!;
    if (!item.parentId) throw new Error('素材库是固定文件夹');
    const siblings = items.filter(folder => folder.parentId === item.parentId);
    if ('display' in change) items[index] = { ...items[index]!, display: change.display };
    else if ('at' in change) {
      if (change.at === id) return project;
      const target = items.findIndex(item => item.id === change.at);
      if (target < 0) throw new Error('目标分类已删除');
      if (items[target]?.parentId !== item.parentId) throw new Error('只能调整同一文件夹内的顺序');
      const [moving] = items.splice(index, 1);
      items.splice(target, 0, moving!);
    } else {
      const neighbor = siblings[siblings.indexOf(item) + change.move];
      if (!neighbor) return project;
      const target = items.indexOf(neighbor);
      [items[index], items[target]] = [neighbor, item];
    }
    return setLightingLibraryCommand({ ...library, navigation: items.map(({ id, display }) => ({ id, display })) }).execute(project);
  }, undo: before => before };
}
