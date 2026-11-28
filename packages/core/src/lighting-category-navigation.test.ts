import { expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, serializeLinkProject } from '@tb/schema';
import { editLightingCategoryCommand, mergeMa2AttributesCommand } from './ma2-cue-attributes';
import { lightingCategoryNavigation, moveLightingFolderCommand, updateLightingCategoryNavigationCommand } from './lighting-category-navigation';
import { projectLightingLibrary } from './lighting-library';
import { saveMa2MaterialLibraryCommand } from './ma2-program-import';

it('preserves hidden/common state and custom ordering across classification, save, reopen and undo', () => {
  const result = { directory: { show: 'test', generation: 'g', version: '3.7.0.5', entries: [] }, sequences: [], fixtureUsage: [], errors: [], readAt: new Date().toISOString() };
  let project = saveMa2MaterialLibraryCommand('local', result).execute(createEmptyLinkProject('test'));
  project = mergeMa2AttributesCommand('local', result, [], true).execute(project);
  let items = lightingCategoryNavigation(projectLightingLibrary(project));
  expect(items.find(item => item.id === 'category:attribute:video')).toBeUndefined();
  project = editLightingCategoryCommand('mine', '常用自定义').execute(project);
  project = updateLightingCategoryNavigationCommand('category:mine', { display: 'common' }).execute(project);
  project = editLightingCategoryCommand('hidden', '备用').execute(project);
  project = updateLightingCategoryNavigationCommand('category:hidden', { display: 'hidden' }).execute(project);
  const move = updateLightingCategoryNavigationCommand('category:mine', { move: -1 });
  const before = project;
  project = move.execute(project);
  expect(move.undo(before)).toBe(before);
  project = mergeMa2AttributesCommand('local', result, [], true).execute(project);
  const reopened = parseLinkProject(JSON.parse(serializeLinkProject(project)));
  items = lightingCategoryNavigation(projectLightingLibrary(reopened));
  expect(items.map(item => item.categoryId)).toEqual(['section:effect', 'mine', 'hidden']);
  expect(items.find(item => item.id === 'category:hidden')?.display).toBe('hidden');
  expect(items.some(item => item.id.includes('attribute:'))).toBe(false);
  expect(items.find(item => item.id === 'category:mine')?.display).toBe('common');
  expect(reopened.ma2MaterialLibrary?.library).toEqual(before.ma2MaterialLibrary?.library);
});

it('retains a renamed category position and removes only its menu reference on deletion', () => {
  let project = editLightingCategoryCommand('mine', '自选').execute(createEmptyLinkProject('test'));
  project = updateLightingCategoryNavigationCommand('category:mine', { move: -1 }).execute(project);
  project = editLightingCategoryCommand('mine', '我常用的').execute(project);
  expect(lightingCategoryNavigation(projectLightingLibrary(project))[1]?.name).toBe('我常用的');
  project = editLightingCategoryCommand('mine', null).execute(project);
  expect(projectLightingLibrary(project).navigation?.some(item => item.id === 'category:mine')).toBe(false);
  expect(() => updateLightingCategoryNavigationCommand('category:mine', { move: 1 }).execute(project)).toThrow('分类已不存在');
});

it('素材库固定，旧工程删除或改名的根目录也能恢复', () => {
  const project = createEmptyLinkProject('现场');
  for (const name of ['改名', null]) expect(() => editLightingCategoryCommand('section:effect', name).execute(project)).toThrow('固定');
  expect(() => updateLightingCategoryNavigationCommand('category:section:effect', { display: 'hidden' }).execute(project)).toThrow('固定');
  project.ma2MaterialLibrary = { version: 2, source: 'test', userLibrary: { version: 1, entries: [],
    categories: [{ id: 'old', name: '原文件夹', section: 'effect', custom: true }] } };
  expect(lightingCategoryNavigation(projectLightingLibrary(project)).map(folder => folder.path)).toEqual(['素材库', '素材库 / 原文件夹']);
});

it('按父目录重名检查、排序；嵌套保存重开、删除和撤销', () => {
  let project = editLightingCategoryCommand('a', '开场').execute(createEmptyLinkProject('现场'));
  project = editLightingCategoryCommand('b', '追光').execute(project);
  project = editLightingCategoryCommand('c', '追光', 'a').execute(project);
  expect(() => editLightingCategoryCommand('d', '追光', 'a').execute(project)).toThrow('同名');
  expect(() => editLightingCategoryCommand('d', '夜场', 'missing').execute(project)).toThrow('已删除');
  project = updateLightingCategoryNavigationCommand('category:b', { at: 'category:a' }).execute(project);
  const reopened = parseLinkProject(JSON.parse(serializeLinkProject(project)));
  const folders = (value: typeof project) => lightingCategoryNavigation(projectLightingLibrary(value)).map(item => item.path);
  expect(folders(reopened)).toEqual(['素材库', '素材库 / 追光', '素材库 / 开场', '素材库 / 开场 / 追光']);
  expect(() => updateLightingCategoryNavigationCommand('category:b', { at: 'category:c' }).execute(project)).toThrow('同一文件夹');
  const remove = editLightingCategoryCommand('a', null);
  expect(folders(remove.execute(reopened))).toEqual(['素材库', '素材库 / 追光']);
  expect(remove.undo(reopened)).toBe(reopened);
});

it('拖动分类保留下级和素材归属，根目录用原有格式，同名和循环移动被拒绝', () => {
  const root = 'section:effect';
  let project = createEmptyLinkProject('目录移动');
  for (const [id, name] of [['show', '演出'], ['opening', '开场'], ['final', '收尾']] as const) {
    project = editLightingCategoryCommand(id, name).execute(project);
  }
  project = moveLightingFolderCommand('opening', { targetId: 'show', placement: 'inside' }).execute(project);
  expect(projectLightingLibrary(project).version).toBe(3);
  project = editLightingCategoryCommand('slow', '慢拍', 'opening').execute(project);
  const move = moveLightingFolderCommand('opening', { targetId: 'final', placement: 'after' });
  const atRoot = move.execute(project);
  const roots = lightingCategoryNavigation(projectLightingLibrary(atRoot)).filter(item => item.parentId === root);
  expect(roots.map(item => item.categoryId)).toEqual(['show', 'final', 'opening']);
  expect(projectLightingLibrary(atRoot).categories.find(item => item.id === 'opening')?.parentId).toBeUndefined();
  expect(move.undo(project)).toBe(project);
  expect(moveLightingFolderCommand('opening', { targetId: root, placement: 'inside' }).execute(atRoot)).toBe(atRoot);
  project = editLightingCategoryCommand('dupe', '开场', 'final').execute(project);
  const rejects = (id: string, targetId: string, error: string) => {
    expect(() => moveLightingFolderCommand(id, { targetId, placement: 'inside' }).execute(project)).toThrow(error);
  };
  rejects('opening', 'final', '同名');
  rejects('show', 'slow', '子文件夹');
  rejects('show', 'show', '其他文件夹');
  rejects(root, 'show', '固定');
  rejects('opening', 'missing', '已删除');
  expect(() => moveLightingFolderCommand('show', { targetId: 'slow', placement: 'before' }).execute(project)).toThrow('子文件夹');
});
