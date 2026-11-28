import { presetEffectsCategoryId, lightingLibraryEntrySchema, type LightingLibraryEntry, type LinkProject } from '@tb/schema';
import type { LinkCommand } from './link-command';
import { projectLightingLibrary, setLightingLibraryCommand } from './lighting-library';
import { queueMa2Rename } from './ma2-rename';

export { presetEffectsCategoryId };
function filingLibrary(project: LinkProject, destinations: string[]) {
  const library = projectLightingLibrary(project);
  if (!destinations.includes(presetEffectsCategoryId) || library.categories.some(c => c.id === presetEffectsCategoryId)) return library;
  return { ...library, categories: [...library.categories, { id: presetEffectsCategoryId, name: '预设效果', section: 'effect' as const, custom: true }] };
}
export type ConsoleCueReference = { sequence:number; cue:string; kind:'single'|'sequence' };
export type ConsoleLibrarySource = { endpoint:string; show:string };
export function consoleCueKey(ref:ConsoleCueReference):string { return `${ref.kind}:${ref.sequence}:${ref.cue}`; }

function checkSource(project:LinkProject, source:ConsoleLibrarySource):void {
  const pool=project.ma2MaterialLibrary;
  if (!pool?.library || pool.source!==source.endpoint || pool.library.directory.show!==source.show) throw new Error('控台目录已变化，请重新选择 Cue');
}

/** Classification only stores references. It never sends a console action or changes song events. */
export function classifyConsoleCuesCommand(refs:(ConsoleCueReference & { displayName?: string })[], categoryId:string, source:ConsoleLibrarySource):LinkCommand {
  return updateConsoleCueCategoriesCommand(refs,{add:[categoryId],remove:[]},source);
}
export type CategoryChanges={add:string[];remove:string[]};
type TimelineCueMaterial = { name: string; members: NonNullable<LightingLibraryEntry['members']> };
export function fileTimelineCuesCommand(cues: TimelineCueMaterial[], destination: string, source: ConsoleLibrarySource): LinkCommand {
  const ids = cues.map(() => crypto.randomUUID());
  return { id: crypto.randomUUID(), scope: 'lighting', label: '收藏时间线 Cue', execute(project) {
    checkSource(project, source);
    const pool = project.ma2MaterialLibrary!.library!;
    if (pool.sourceUnverified) throw new Error('请先读取控台素材后再收藏。');
    const library = filingLibrary(project, [destination]);
    if (!library.categories.some(c => c.id === destination)) throw new Error('目标分类已删除。');
    const entries = cues.map(({ name, members }, index) => {
      const verified = members.map(member => {
        const cue = pool.sequences.find(s => s.sequence === member.sequence)?.cues.find(c => Number(c.number) === Number(member.cue));
        if (!cue) throw new Error('控台素材里找不到 Sequence ' + member.sequence + ' 的 Cue ' + member.cue);
        return { ...member, cue: cue.number };
      });
      const first = verified[0];
      if (!first) throw new Error('这个灯光点还没有可收藏的 Cue。');
      const id = ids[index]!;
      return lightingLibraryEntrySchema.parse({
        id, name, originalName: name, revision: 1, favorite: false, categoryIds: [destination],
        kind: verified.length > 1 ? 'combination' : 'single', source: { ...source, verified: true },
        ...(verified.length > 1 && { members: verified }),
        track: { id, name, kind: 'ma2', color: '#68c9ed', group: '', muted: false, solo: false, locked: false,
          channel: 1, controller: 7, portProfileId: '', noteNames: {}, clips: [], cueStamp: { mode: 'fixed',
            sequence: first.sequence, cue: first.cue, executor: first.executor, valueEdits: first.valueEdits,
            attributes: first.attributes, includeTracking: first.includeTracking } },
      });
    });
    return setLightingLibraryCommand({ ...library, entries: [...library.entries, ...entries] }).execute(project);
  }, undo: before => before };
}
export function fileLibraryCuesCommand(ids: string[], destination: string, origin: string | null): LinkCommand {
  return { id: crypto.randomUUID(), label: origin ? '移动分类素材' : '复制到分类', scope: 'lighting', execute(project) {
    const library = filingLibrary(project, [destination]);
    if (!library.categories.some(category => category.id === destination && !category.id.startsWith('attribute:'))) throw new Error('目标分类已删除');
    const pending = new Set(ids);
    let changed = false;
    const entries = library.entries.map(entry => {
      if (!pending.delete(entry.id)) return entry;
      if (origin && !entry.categoryIds.includes(origin)) throw new Error('素材的分类已改变，请重新拖动');
      if (destination === origin || (!origin && entry.categoryIds.includes(destination))) return entry;
      changed = true;
      return { ...entry, categoryIds: [...new Set([...entry.categoryIds.filter(id => id !== origin), destination])] };
    });
    if (pending.size) throw new Error('部分素材已移除，请重新选择');
    return changed ? setLightingLibraryCommand({ ...library, entries }).execute(project) : project;
  }, undo: before => before };
}

export function renameConsoleCueCommand(ref:ConsoleCueReference, name:string, source:ConsoleLibrarySource):LinkCommand {
  const id=crypto.randomUUID();
  return {id:crypto.randomUUID(),label:'重命名 Cue',scope:'lighting',execute(project){
    checkSource(project,source);
    const library=projectLightingLibrary(project);
    const sequence=project.ma2MaterialLibrary!.library!.sequences.find(value=>value.sequence===ref.sequence);
    const cue=sequence?.cues.find(value=>value.number===ref.cue);
    if(!sequence||!cue)throw new Error('读到的控台内容里已经没有这个 Cue');
    if(project.ma2MaterialLibrary!.library!.sourceUnverified)throw new Error('还没读取控台素材，请先读取控台');
    const old=library.entries.find(entry=>entry.source.endpoint===source.endpoint&&entry.source.show===source.show&&entry.kind===ref.kind&&entry.track.cueStamp?.mode==='fixed'&&entry.track.cueStamp.executor===''&&entry.track.cueStamp.sequence===ref.sequence&&entry.track.cueStamp.cue===ref.cue);
    const entry=lightingLibraryEntrySchema.parse(old?{...old,name,track:{...old.track,name:name.trim()}}:{
      id,name,originalName:(ref.kind==='sequence'?sequence.name:cue.name)??'',revision:1,kind:ref.kind,categoryIds:[],favorite:false,
      source:{...source,verified:!project.ma2MaterialLibrary!.library!.sourceUnverified},
      track:{id,name:name.trim(),kind:'ma2',color:'#68c9ed',group:'',muted:false,solo:false,locked:false,channel:1,portProfileId:'',controller:7,noteNames:{},clips:[],cueStamp:{mode:'fixed',sequence:ref.sequence,cue:ref.cue,executor:''}}
    });
    const queued = queueMa2Rename(library, { ...ref, ...source, confirmedName: (ref.kind === 'sequence' ? sequence.name : cue.name) ?? '', name });
    return setLightingLibraryCommand({...queued,entries:old?library.entries.map(value=>value.id===old.id?entry:value):[...library.entries,entry]}).execute(project);
  },undo:before=>before};
}

export function renameLightingLibraryEntryCommand(id:string,name:string):LinkCommand {
  return {id:crypto.randomUUID(),label:'重命名 Cue',scope:'lighting',execute(project){
    const library=projectLightingLibrary(project),old=library.entries.find(entry=>entry.id===id);
    if(!old)throw new Error('素材已不存在');
    const entry=lightingLibraryEntrySchema.parse({...old,name,track:{...old.track,name:name.trim()}});
    let queued = library;
    if (old.kind !== 'combination') {
      const ref = old.track.cueStamp;
      if (ref?.mode !== 'fixed' || !old.source.verified) throw new Error('素材没有确认过的控台引用，请先读取控台');
      checkSource(project, old.source);
      const sequence = project.ma2MaterialLibrary!.library!.sequences.find(value => value.sequence === ref.sequence);
      const cue = sequence?.cues.find(value => Number(value.number) === Number(ref.cue));
      if (!sequence || old.kind === 'single' && !cue) throw new Error('读到的控台内容里已经没有这个 Cue');
      queued = queueMa2Rename(library, { endpoint: old.source.endpoint, show: old.source.show, sequence: ref.sequence, cue: ref.cue, kind: old.kind, confirmedName: (old.kind === 'sequence' ? sequence.name : cue?.name) ?? '', name });
    }
    return setLightingLibraryCommand({...queued,entries:library.entries.map(value=>value.id===id?entry:value)}).execute(project);
  },undo:before=>before};
}
export function updateConsoleCueCategoriesCommand(refs:(ConsoleCueReference & { displayName?: string })[], changes:CategoryChanges, source:ConsoleLibrarySource):LinkCommand {
  const inputs=new Map(refs.map(ref=>[consoleCueKey(ref),{ref,id:crypto.randomUUID()}]));
  return {id:crypto.randomUUID(),label:'归类控台 Cue',scope:'lighting',execute(project){
    checkSource(project,source);
    const library=filingLibrary(project, changes.add);
    if([...changes.add,...changes.remove].some(id=>!library.categories.some(category=>category.id===id)))throw new Error('分类已移除，请重新选择');
    const entries=[...library.entries];
    const sequences=new Map(project.ma2MaterialLibrary!.library!.sequences.map(sequence=>[sequence.sequence,sequence]));
    const existing=new Map(entries.flatMap((entry,index)=>{
      const ref=entry.track.cueStamp;
      return entry.source.endpoint===source.endpoint && entry.source.show===source.show && ref?.mode==='fixed' && ref.executor==='' && entry.kind!=='combination' ? [[consoleCueKey({...ref,kind:entry.kind}),index] as const] : [];
    }));
    for(const [key,{ref,id}] of inputs){
      const sequence=sequences.get(ref.sequence);const cue=sequence?.cues.find(value=>value.number===ref.cue);
      if(!sequence || !cue)throw new Error(`读到的控台内容里已经没有序列 ${ref.sequence} / Cue ${ref.cue}`);
      const index=existing.get(key);const old=index===undefined?undefined:entries[index];
      if(old){entries[index!]={...old,categoryIds:[...new Set([...old.categoryIds.filter(id=>!changes.remove.includes(id)),...changes.add])]};continue;}
      if(!changes.add.length)continue;
      const originalName=(ref.kind==='sequence'?sequence.name:cue.name)??'';
      const name=ref.displayName || originalName||sequence.name||`Cue ${cue.number}`;
      const entry=lightingLibraryEntrySchema.parse({id,name,originalName,revision:1,kind:ref.kind,categoryIds:[...new Set(changes.add)],favorite:false,
        source:{...source,verified:!project.ma2MaterialLibrary!.library!.sourceUnverified},
        track:{id,name,kind:'ma2',color:'#68c9ed',group:'',muted:false,solo:false,locked:false,channel:1,portProfileId:'',controller:7,noteNames:{},clips:[],cueStamp:{mode:'fixed',sequence:ref.sequence,cue:ref.cue,executor:''}}
      });
      existing.set(key,entries.length);entries.push(entry);
    }
    return setLightingLibraryCommand({...library,entries}).execute(project);
  },undo:before=>before};
}

export function hideConsoleCuesCommand(refs:ConsoleCueReference[], source:ConsoleLibrarySource, hidden:boolean):LinkCommand {
  const keys=new Set(refs.map(consoleCueKey));
  return {id:crypto.randomUUID(),label:hidden?'移除控台素材':'恢复控台素材',scope:'lighting',execute(project){
    checkSource(project,source);const library=projectLightingLibrary(project);
    const kept=(library.hiddenConsoleCues??[]).filter(ref=>ref.endpoint!==source.endpoint || ref.show!==source.show || !keys.has(consoleCueKey(ref)));
    const added=hidden?[...new Map(refs.map(ref=>[consoleCueKey(ref),{...source,...ref}])).values()]:[];
    return setLightingLibraryCommand({...library,hiddenConsoleCues:[...kept,...added]}).execute(project);
  },undo:before=>before};
}
