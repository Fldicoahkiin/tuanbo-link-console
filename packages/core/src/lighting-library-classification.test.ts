import { copyLightingFolders, deleteLightingFoldersCommand, moveLightingFoldersCommand, pasteLightingFoldersCommand, lightingCategoryNavigation } from './lighting-category-navigation';
import { expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject, serializeLinkProject } from '@tb/schema';
import { fileTimelineCuesCommand, presetEffectsCategoryId, fileLibraryCuesCommand, classifyConsoleCuesCommand, hideConsoleCuesCommand, renameConsoleCueCommand, renameLightingLibraryEntryCommand } from './lighting-library-classification';
import { editLightingCategoryCommand } from './ma2-cue-attributes';
import { projectLightingLibrary } from './lighting-library';
import { saveMa2MaterialLibraryCommand } from './ma2-program-import';

const source={endpoint:'192.0.2.1:30000',show:'验收 Show'};
const refs=[{sequence:2,cue:'1.100',kind:'single' as const},{sequence:2,cue:'7.250',kind:'single' as const}];
function fixture(){return saveMa2MaterialLibraryCommand(source.endpoint,{
  directory:{show:source.show,generation:'one',version:'3.7.0.5',entries:[]},readAt:new Date().toISOString(),fixtureUsage:[],errors:[],
  sequences:[{sequence:2,name:'原序列',cues:[{index:0,number:'1.100',name:'控台原名暖白'},{index:1,number:'7.250',name:'重击'}]}]
}).execute(createEmptyLinkProject('右键分类'));}
it('预设菜单首次接收多个 Cue，一步撤销，时间线组合保留延迟、属性和小数编号', () => {
  const base = fixture();
  const grouped = classifyConsoleCuesCommand(refs, presetEffectsCategoryId, source).execute(base);
  expect(projectLightingLibrary(grouped).entries.every(e => e.categoryIds.includes(presetEffectsCategoryId))).toBe(true);
  const command = fileTimelineCuesCommand([{ name: '暖白接重击', members: refs.map((ref,i) => ({
    name: '灯光', sequence: ref.sequence, cue: String(Number(ref.cue)), delayMs: i * 560, executor: '', includeTracking: true, attributes: ['DIM'],
  })) }], presetEffectsCategoryId, source);
  const saved = command.execute(grouped);
  const restored = parseLinkProject(JSON.parse(serializeLinkProject(saved)));
  expect(projectLightingLibrary(restored).entries.at(-1)).toMatchObject({ name: '暖白接重击', kind: 'combination',
    members: [{ cue: '1.100', delayMs: 0, includeTracking: true }, { cue: '7.250', delayMs: 560, attributes: ['DIM'] }] });
  expect(command.undo(grouped)).toBe(grouped);
  expect(restored.rundown).toEqual(base.rundown);
});
it('右键批量归类保留原名和小数编号；多分类不复制，整笔撤销并能保存重开',()=>{
  const base=fixture();const command=classifyConsoleCuesCommand([...refs,refs[0]!],'section:effect',source);
  const changed=command.execute(base);expect(changed.ma2MaterialLibrary?.library).toEqual(base.ma2MaterialLibrary?.library);
  expect(projectLightingLibrary(changed).entries.map(entry=>[entry.name,entry.track.cueStamp])).toEqual([
    ['控台原名暖白',{mode:'fixed',sequence:2,cue:'1.100',executor:''}],['重击',{mode:'fixed',sequence:2,cue:'7.250',executor:''}]
  ]);
  const twice=classifyConsoleCuesCommand(refs,'mine',source).execute(editLightingCategoryCommand('mine','自选').execute(changed));
  const restored=parseLinkProject(JSON.parse(serializeLinkProject(twice)));
  expect(projectLightingLibrary(restored).entries).toHaveLength(2);
  expect(projectLightingLibrary(restored).entries[0]?.categoryIds).toEqual(['section:effect','mine']);
  expect(command.undo(base)).toBe(base);expect(base.ma2MaterialLibrary?.userLibrary).toBeUndefined();
});
it('删除只隐藏软件素材，原始控台目录、已分类条目保留；来源隔离且可恢复',()=>{
  const base=classifyConsoleCuesCommand(refs,'section:effect',source).execute(fixture());
  const command=hideConsoleCuesCommand(refs,source,true);const removed=command.execute(base);
  expect(removed.ma2MaterialLibrary?.library).toEqual(base.ma2MaterialLibrary?.library);
  expect(projectLightingLibrary(removed).entries).toEqual(projectLightingLibrary(base).entries);
  const reopened=parseLinkProject(JSON.parse(serializeLinkProject(removed)));
  expect(projectLightingLibrary(reopened).hiddenConsoleCues).toHaveLength(2);
  expect(projectLightingLibrary(hideConsoleCuesCommand(refs,source,false).execute(reopened)).hiddenConsoleCues).toEqual([]);
  expect(command.undo(base)).toBe(base);
  expect(()=>classifyConsoleCuesCommand(refs,'section:effect',{...source,show:'其他 Show'}).execute(base)).toThrow('目录已变化');
  expect(()=>classifyConsoleCuesCommand([{...refs[0]!,cue:'不存在'}],'section:effect',source).execute(base)).toThrow('读到的控台内容里已经没有');
  expect(()=>classifyConsoleCuesCommand(refs,'不存在',source).execute(base)).toThrow('分类已移除');
});
it('重命名未分类 Cue 后归类、重读及保存保留名称，原名和执行版本不变',()=>{
  const base=fixture(), command=renameConsoleCueCommand(refs[0]!, '  暖白面光  ',source);
  const renamed=command.execute(base);
  const entry=projectLightingLibrary(renamed).entries[0]!;
  expect(entry).toMatchObject({name:'暖白面光',originalName:'控台原名暖白',categoryIds:[],revision:1});
  expect(renamed.ma2MaterialLibrary?.library).toEqual(base.ma2MaterialLibrary?.library);
  expect(renamed.rundown).toEqual(base.rundown);
  const classified=classifyConsoleCuesCommand([refs[0]!],'section:effect',source).execute(renamed);
  expect(projectLightingLibrary(classified).entries).toHaveLength(1);
  const changed=renameLightingLibraryEntryCommand(entry.id,'轮廓暖白').execute(classified);
  const restored=parseLinkProject(JSON.parse(serializeLinkProject(changed)));
  expect(projectLightingLibrary(restored).entries[0]).toMatchObject({name:'轮廓暖白',originalName:'控台原名暖白',categoryIds:['section:effect'],revision:1,track:{name:'轮廓暖白',cueStamp:{sequence:2,cue:'1.100',executor:''}}});
  expect(command.undo(base)).toBe(base);
  expect(()=>renameConsoleCueCommand(refs[0]!,' ',source).execute(base)).toThrow();
  expect(()=>renameConsoleCueCommand(refs[0]!,'新名',{...source,show:'不同 Show'}).execute(base)).toThrow('目录已变化');
});

it('批量拖动只移走来源分类，复制和重复投放不复制 Cue；中途素材变化整笔不执行', () => {
  let base = classifyConsoleCuesCommand(refs, 'section:effect', source).execute(fixture());
  base = editLightingCategoryCommand('a', '开场').execute(base);
  base = editLightingCategoryCommand('b', '追光').execute(base);
  const ids = projectLightingLibrary(base).entries.map(entry => entry.id);
  const copied = fileLibraryCuesCommand(ids, 'a', null).execute(base);
  const move = fileLibraryCuesCommand(ids, 'b', 'section:effect');
  const moved = move.execute(copied);
  expect(projectLightingLibrary(moved).entries.map(entry => entry.categoryIds)).toEqual([['a','b'], ['a','b']]);
  expect(fileLibraryCuesCommand(ids, 'b', null).execute(moved)).toBe(moved);
  expect(move.undo(copied)).toBe(copied);
  expect(() => move.execute(moved)).toThrow('分类已改变');
  expect(() => fileLibraryCuesCommand([...ids, 'missing'], 'a', null).execute(base)).toThrow('移除');
  expect(() => fileLibraryCuesCommand(ids, 'missing', null).execute(base)).toThrow('已删除');
});

it('文件夹批量复制、移动、删除包括下级，只处理一次并保留 Cue 引用', () => {
  const root = 'section:effect';
  let project = editLightingCategoryCommand('a', '开场').execute(fixture());
  project = editLightingCategoryCommand('child', '低亮', 'a').execute(project);
  project = editLightingCategoryCommand('b', '结尾').execute(project);
  project = classifyConsoleCuesCommand(refs, 'child', source).execute(project);
  const copy = copyLightingFolders(projectLightingLibrary(project), ['a', 'child', 'b']);
  const paste = pasteLightingFoldersCommand(copy, root);
  const changed = paste.execute(project);
  const library = projectLightingLibrary(changed);
  const items = lightingCategoryNavigation(library);
  const child = items.find(item => item.path === '素材库 / 开场 副本 / 低亮')!;
  expect(items.map(item => item.name)).toContain('结尾 副本');
  expect(library.entries).toHaveLength(refs.length);
  expect(library.entries.every(entry => entry.categoryIds.includes('child') && entry.categoryIds.includes(child.categoryId))).toBe(true);
  expect(paste.undo(project)).toBe(project);
  const again = pasteLightingFoldersCommand(copy, root).execute(changed);
  expect(lightingCategoryNavigation(projectLightingLibrary(again)).map(item => item.name)).toContain('开场 副本 2');
  const remove = deleteLightingFoldersCommand(['a', 'child', 'b']);
  const after = projectLightingLibrary(remove.execute(changed));
  expect(after.entries.every(entry => entry.categoryIds.includes(root) && entry.categoryIds.includes(child.categoryId))).toBe(true);
  expect(after.categories.some(item => item.id === 'child')).toBe(false);
  expect(remove.undo(changed)).toBe(changed);
  const target = items.find(item => item.name === '结尾 副本')!;
  const moved = moveLightingFoldersCommand(['a', 'child', 'b'], { targetId: target.categoryId, placement: 'inside' }).execute(changed);
  expect(lightingCategoryNavigation(projectLightingLibrary(moved)).map(item => item.path)).toContain('素材库 / 结尾 副本 / 开场 / 低亮');
  expect(() => deleteLightingFoldersCommand(['a', root]).execute(changed)).toThrow('固定');
  expect(() => pasteLightingFoldersCommand(copy, 'child').execute(changed)).toThrow();
  expect(() => moveLightingFoldersCommand(['a','b'], { targetId: 'child', placement: 'inside' }).execute(changed)).toThrow();
});
