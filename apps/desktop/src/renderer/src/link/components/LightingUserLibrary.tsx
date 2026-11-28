import { Button } from '../ui';
import { LightingCueAttributes } from './LightingCueAttributes';
import type { ConsoleCueReference } from '@tb/core/link';
import { useDeferredValue, useEffect, useMemo, useState, useRef } from 'react';
import { ArrowLeft, Plus, Search } from 'lucide-react';
import { renameLightingLibraryEntryCommand, projectLightingLibrary, setLightingLibraryCommand, setLightingLibraryViewCommand, libraryAffectedSongs, updateLibraryPlacementsCommand, libraryReferenceIssue } from '@tb/core/link';
import { lightingLibraryViewSchema, lightingLibraryEntrySchema, type LightingDocument, type LightingLibraryEntry } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { Ma2SequencePreview } from './Ma2SequencePreview';
import { LightingMaterialToolbar } from './LightingAuditionStop';
import { useAuditionSelectionReset } from '../stores/ma2-audition-store';
import { LightingCueContextMenu } from './LightingCueContextMenu';
import { requestMa2NameSync } from '../runtime/ma2-name-sync';
import { cueCardSize, CueCardLabel } from './Ma2CueCardLabel';
import { CuePoolGrid } from './CuePoolGrid';
import { EFFECT_DRAG } from './lighting-material-drag';
import '../lighting-classification.css';
import type { LightingCategoryMenuItem } from '@tb/core/link';
import type { FolderMaterial } from './useLightingFolderDrag';

export type LibraryDraft = { sequence: number; cue: string; name: string; executor: string; nativeSequence?: boolean };
export function LightingUserLibrary({ folder, menu, folderHostRef, onFolderContext, onDragMaterial, fresh, draft, onDraftClose, onBrowse, onAudition, onStamp, onCompose, document, onCueUse, composing = false }: {
  folderHostRef: (node: HTMLElement | null) => void;
  onFolderContext: (x: number, y: number) => void;
  folder: LightingCategoryMenuItem; menu: LightingCategoryMenuItem[];
  onDragMaterial: (material: FolderMaterial) => void; fresh: boolean; composing?: boolean; document: LightingDocument; onCueUse: import('./Ma2CueAttributePicker').UseConsoleCue;
  draft: LibraryDraft | null; onDraftClose: () => void; onBrowse: () => void;
  onAudition: (id: string) => void; onStamp: (id: string) => void; onCompose: (id: string) => void;
}): JSX.Element {
  const project = useDocumentStore(state => state.project);
  const library = useMemo(() => project ? projectLightingLibrary(project) : null, [project]);
  const categoryId = folder.categoryId;
  const anchor = useRef<string | null>(null);
  const [scope, setScope] = useState<string>(!fresh && library?.view?.effectCategory === categoryId ? library.view.scope : 'category'); const [query, setQuery] = useState(fresh ? '' : library?.view?.query ?? ''); const deferred = useDeferredValue(query);
  const [selected, setSelected] = useState<string[]>([]); const [editing, setEditing] = useState<LightingLibraryEntry | null>(null);
  useAuditionSelectionReset(()=>setSelected([]));
  const [updateBase, setUpdateBase] = useState<Record<string,LightingDocument>>({});
  const [updateId, setUpdateId] = useState<string | null>(null); const [updateSongs, setUpdateSongs] = useState<string[]>([]);
  const [attributes,setAttributes]=useState<{refs:ConsoleCueReference[];title:string}|null>(null);
  const [context,setContext]=useState<{x:number;y:number;ids:string[];name:string}|null>(null);
  const [opened, setOpened] = useState<string | null>(null); const [error, setError] = useState('');
  const persistView = (): void => {
    if(!project)return;
    const state=useDocumentStore.getState();if(state.project?.projectId!==project.projectId)return;
    const next=lightingLibraryViewSchema.parse({tone:'bright',people:3,zone:'front',view:'music',...library?.view,section:'effect',effectCategory:categoryId,scope,query});
    if(JSON.stringify(next)===JSON.stringify(projectLightingLibrary(state.project).view))return;
    state.execute(setLightingLibraryViewCommand(next));
  };
  const flush=useRef(persistView);
  useEffect(()=>{flush.current=persistView;});
  useEffect(()=>()=>{try{flush.current();}catch(cause){console.error('保存分类浏览位置失败',cause);}},[]);
  const categories = library?.categories ?? [];
  const index = useMemo(() => library?.entries.map(entry => ({ entry, text: `${entry.name} ${entry.originalName} ${entry.track.cueStamp?.mode === 'fixed' ? `${entry.track.cueStamp.sequence} ${entry.track.cueStamp.cue}` : ''}`.toLocaleLowerCase() })) ?? [], [library]);
  const visible = useMemo(() => index.filter(({ entry, text }) => text.includes(deferred.toLocaleLowerCase()) && (scope === 'all' || scope === 'favorites' && entry.favorite || scope === 'unclassified' && !entry.categoryIds.some(id => !id.startsWith('attribute:')) || scope === 'category' && entry.categoryIds.includes(categoryId))).map(value => value.entry), [index, deferred, scope, categoryId]);
  if (!library || !project) return <div>请先打开工程</div>;
  const commit = (entries: LightingLibraryEntry[], nextCategories = library.categories, label = '整理灯光分类'): void => {
    try { useDocumentStore.getState().execute(setLightingLibraryCommand({ ...library, categories: nextCategories, entries }, label)); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const beginUpdate = (id: string): void => { const current=useDocumentStore.getState().project; setUpdateBase(Object.fromEntries(current?.rundown.flatMap(item=>item.lighting ? [[item.id,item.lighting]] : []) ?? []));setUpdateId(id);setUpdateSongs([]); };
  const active = library.entries.find(entry => entry.id === opened);
  const performEntry = (entry: LightingLibraryEntry, action: () => void): void => { const issue = libraryReferenceIssue(project, entry); if (issue) setError(issue); else { setError(''); action(); } };
  const source = project.ma2MaterialLibrary;
  const save = (form: HTMLFormElement): void => {
    try {
      const values = new FormData(form); const name = formText(values, 'name').trim();
      const old = editing; const binding = old?.track.cueStamp;
      const sequence = Number(values.get('sequence')); const cue = formText(values, 'cue'); const executor = formText(values, 'executor').trim();
      const rebind = values.has('rebind');
      const nextSource = rebind || !old ? { endpoint: source?.library ? source.source : '', show: source?.library?.directory.show ?? '', verified: Boolean(source?.library && !source.library.sourceUnverified) } : old.source;
      const changed = old && (old.source.show !== nextSource.show || old.source.endpoint !== nextSource.endpoint || (binding?.mode !== 'fixed' || sequence !== binding.sequence || cue !== binding.cue || executor !== binding.executor));
      const entry = lightingLibraryEntrySchema.parse({ ...old, id: old?.id ?? crypto.randomUUID(), name, originalName: old?.originalName ?? draft?.name ?? name,
        revision: (old?.revision ?? 1) + (changed ? 1 : 0), kind: old?.kind ?? (draft?.nativeSequence ? 'sequence' : 'single'), favorite: old?.favorite ?? false,
        source: nextSource,
        categoryIds: [...values.getAll('category').map(String), ...(old?.categoryIds.filter(id => id.startsWith('attribute:')) ?? [])], track: { ...(old?.track ?? { id: crypto.randomUUID(), kind: 'ma2', color: '#68c9ed', group: '', muted: false, solo: false, locked: false, channel: 1, portProfileId: '', controller: 7, noteNames: {}, clips: [] }), name, cueStamp: { mode: 'fixed', sequence, cue, executor } }
      });
      if (rebind) { const issue = libraryReferenceIssue(project,entry); if (issue) throw new Error(issue); }
      useDocumentStore.getState().execute(setLightingLibraryCommand({ ...library, entries: [...library.entries.filter(value => value.id !== entry.id), entry] }, '保存分类 Cue'));
      setEditing(null); onDraftClose(); setError(''); if (changed) beginUpdate(entry.id);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };
  const selectBox = (ids: string[]): void => {
    anchor.current = ids.at(-1) ?? null;
    setSelected(ids);
  };
  const selectCue = (event: React.MouseEvent, entry: LightingLibraryEntry): void => {
    if (event.shiftKey && anchor.current) {
      const first = visible.findIndex(item => item.id === anchor.current);
      const last = visible.findIndex(item => item.id === entry.id);
      if (first >= 0) {
        const range = visible.slice(Math.min(first, last), Math.max(first, last) + 1).map(item => item.id);
        setSelected(current => event.ctrlKey || event.metaKey ? [...new Set([...current, ...range])] : range);
        return;
      }
    }
    anchor.current = entry.id;
    if (event.ctrlKey || event.metaKey) setSelected(current => current.includes(entry.id) ? current.filter(id => id !== entry.id) : [...current, entry.id]);
    else {
      setSelected([entry.id]);
      if (!event.shiftKey) performEntry(entry, () => onAudition(entry.id));
    }
  };
  return <section className="lighting-classification" data-composing={composing} data-section="category" data-has-folders={menu.some(item => item.parentId && item.visible)} aria-label="我的灯光分类" onContextMenu={event => {
    if (event.defaultPrevented || editing || draft || active || !(event.target instanceof Element) || event.target.closest('nav, button, input, select, form, [role="dialog"]')) return;
    event.preventDefault();
    onFolderContext(event.clientX, event.clientY);
  }} onBlurCapture={event=>{if(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))return;try{persistView();}catch(cause){setError(cause instanceof Error ? cause.message : String(cause));}}}>
    <LightingMaterialToolbar className="classification-searchbar" label="素材搜索">
      <label className="classification-search"><Search /><input aria-label="搜索分类 Cue" placeholder="搜索名称或编号" value={query} onChange={event => setQuery(event.target.value)} /></label>
      <select aria-label="分类搜索范围" value={scope} onChange={event => setScope(event.target.value)}><option value="category">当前分类</option><option value="all">全部分类</option><option value="favorites">收藏</option><option value="unclassified">未分类</option></select>
      <Button className="library-console-add" icon={Plus} onClick={onBrowse}>从控台添加</Button>
    </LightingMaterialToolbar>
    <aside className="library-folder-column" ref={folderHostRef}/>
    <div className="classification-filters">
      <h2>{folder.name}</h2><span>{visible.length} 个素材</span>
      {selected.length > 1 && <><span className="library-selection-count">已选 {selected.length} 项</span><Button variant="ghost" size="sm" onClick={() => setSelected([])}>取消选择</Button></>}
    </div>
    {context?<LightingCueContextMenu {...context} title={context.ids.length>1?`已选 ${context.ids.length} 个 Cue`:context.name} categories={categories} navigation={library.navigation} categoryIds={categories.filter(category=>context.ids.every(id=>library.entries.find(entry=>entry.id===id)?.categoryIds.includes(category.id))).map(category=>category.id)} mixedCategoryIds={categories.filter(category=>context.ids.some(id=>library.entries.find(entry=>entry.id===id)?.categoryIds.includes(category.id))&&!context.ids.every(id=>library.entries.find(entry=>entry.id===id)?.categoryIds.includes(category.id))).map(category=>category.id)} onClose={()=>setContext(null)} onAttributes={()=>setAttributes({title:context.name,refs:context.ids.flatMap(id=>{const entry=library.entries.find(value=>value.id===id);if(!entry)return [];const refs=entry.members??(entry.track.cueStamp?.mode==='fixed'?[entry.track.cueStamp]:[]);return refs.map(ref=>({sequence:ref.sequence,cue:ref.cue,kind:entry.kind==='sequence'?'sequence' as const:'single' as const}));})})} onRename={context.ids.length===1?async(name)=>{const state=useDocumentStore.getState();if(state.project?.projectId!==project.projectId)throw new Error('工程已切换，请重新选择 Cue');state.execute(renameLightingLibraryEntryCommand(context.ids[0]!,name));if(library.entries.find(entry=>entry.id===context.ids[0])?.kind!=='combination')await requestMa2NameSync(state.documentId);}:undefined} renamesOnConsole={context.ids.length===1&&library.entries.find(entry=>entry.id===context.ids[0])?.kind!=='combination'} onConfirm={changes=>{commit(library.entries.map(entry=>context.ids.includes(entry.id)?{...entry,categoryIds:[...new Set([...entry.categoryIds.filter(id=>!changes.remove.includes(id)),...changes.add])]}:entry));setSelected([]);}} onRemove={()=>{commit(scope==='category'?library.entries.map(entry=>context.ids.includes(entry.id)?{...entry,categoryIds:entry.categoryIds.filter(id=>id!==categoryId)}:entry):library.entries.filter(entry=>!context.ids.includes(entry.id)),library.categories,'移除分类 Cue');setSelected([]);}} onAdd={context.ids.length===1?()=>{const entry=library.entries.find(entry=>entry.id===context.ids[0]);if(entry)performEntry(entry,()=>onStamp(entry.id));}:undefined}/>:null}
    {attributes?<LightingCueAttributes {...attributes} onClose={()=>setAttributes(null)}/>:null}
    {error ? <p role="alert">{error}</p> : null}
    {updateId ? <div className="classification-update"><strong>选择需要更新的歌曲</strong>{libraryAffectedSongs(project, library.entries.find(entry => entry.id === updateId)!).map(song => <label key={song.itemId}><input type="checkbox" checked={updateSongs.includes(song.itemId)} onChange={event => setUpdateSongs(current => event.target.checked ? [...current, song.itemId] : current.filter(id => id !== song.itemId))} />{song.title} · {song.positions.length} 处 · {song.positions.map(ms => `${(ms / 1000).toFixed(3)}s`).join('、')}<small>原：{song.previous.join('；')} → 新：{song.next.join('；')}</small></label>)}<button disabled={!updateSongs.length} onClick={() => { try { const entry = library.entries.find(value => value.id === updateId)!; useDocumentStore.getState().execute(updateLibraryPlacementsCommand(entry.id, entry.revision, updateSongs, updateBase)); setUpdateId(null); } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); } }}>更新所选歌曲</button><button onClick={() => setUpdateId(null)}>保留歌曲原版本</button></div> : null}
    {editing || draft ? <form className="classification-editor" onSubmit={event => { event.preventDefault(); save(event.currentTarget); }} key={editing?.id ?? `${draft?.sequence}:${draft?.cue}`}>
      <label>名称<input name="name" required defaultValue={editing?.name ?? draft?.name ?? ''} /></label>
      <label>序列<input name="sequence" readOnly={editing?.kind === 'combination'} type="number" min="1" max="99999" required defaultValue={editing?.track.cueStamp?.mode === 'fixed' ? editing.track.cueStamp.sequence : draft?.sequence} /></label>
      <label>Cue<input name="cue" readOnly={editing?.kind === 'combination'} required defaultValue={editing?.track.cueStamp?.mode === 'fixed' ? editing.track.cueStamp.cue : draft?.cue} /></label>
      <label>执行器<input name="executor" readOnly={editing?.kind === 'combination'} placeholder="序列池可留空" defaultValue={editing?.track.cueStamp?.mode === 'fixed' ? editing.track.cueStamp.executor : draft?.executor} /></label>
      <label><input name="rebind" type="checkbox" />确认并改用当前控台的引用</label><fieldset><legend>所属分类</legend>{menu.map(item => {
        const id = item.categoryId;
        return <label key={id}><input type="checkbox" name="category" value={id} defaultChecked={editing ? editing.categoryIds.includes(id) : id === categoryId}/>{item.path}</label>;
      })}</fieldset>
      <footer>{editing ? <><button type="button" onClick={() => { beginUpdate(editing.id); setEditing(null); }}>查看歌曲更新</button><button type="button" onClick={() => { commit(library.entries.filter(value => value.id !== editing.id)); setEditing(null); }}>从素材库移除</button></> : null}<button type="button" onClick={() => { setEditing(null); onDraftClose(); }}>取消</button><button>保存分类 Cue</button></footer>
    </form> : active ? <div className="classification-detail"><button onClick={() => setOpened(null)}><ArrowLeft />返回</button><strong title={active.name}>{active.name}</strong><button onClick={() => performEntry(active, () => onAudition(active.id))}>试听</button><button onClick={() => performEntry(active, () => onStamp(active.id))}>添加到播放头</button>{active.kind==='combination' ? <button onClick={() => onCompose(active.id)}>编辑组合</button> : null}{active.kind === 'sequence' && active.track.cueStamp?.mode === 'fixed' ? <Ma2SequencePreview document={document} initialSequence={active.track.cueStamp.sequence} initialExecutor={active.track.cueStamp.executor} onClose={() => setOpened(null)} onUse={onCueUse} /> : null}<ol>{active.members?.map((member, index) => <li key={index}>{member.name} · {member.sequence} / {member.cue} · +{member.delayMs}ms</li>)}</ol></div> : <CuePoolGrid selection={{ ids: selected, change: selectBox }} {...cueCardSize} keys={visible.map(entry => entry.id)} label="分类 Cue" render={index => {
      const entry = visible[index]!;
      const binding = entry.track.cueStamp;
      const reference = entry.kind === 'combination' ? `组合 · ${entry.members?.length ?? 0} 项`
        : binding?.mode === 'fixed' ? `序列 ${binding.sequence} · Cue ${binding.cue}` : '未绑定控台 Cue';
      const issue = libraryReferenceIssue(project, entry);
      return <div className="console-cue-cell classification-cell" data-selected={selected.includes(entry.id)} onContextMenu={event=>{event.preventDefault();event.stopPropagation();const ids=selected.includes(entry.id)?selected:[entry.id];setSelected(ids);setContext({x:event.clientX,y:event.clientY,ids,name:entry.name});}}><button className="material-pool-button" draggable aria-label={entry.name} aria-description={reference} aria-pressed={selected.includes(entry.id)} title={`${entry.name} · ${reference}`} onDragStart={event => { event.dataTransfer.setData(EFFECT_DRAG, entry.id); event.dataTransfer.effectAllowed = 'copyMove';
        const selection = new Set(selected);
        const ids = selection.has(entry.id) ? visible.filter(value => selection.has(value.id)).map(value => value.id) : [entry.id];
        onDragMaterial({kind:'library', ids, origin:scope === 'category' ? categoryId : null});
      }} onClick={event => selectCue(event, entry)}><CueCardLabel name={entry.name}>{reference}</CueCardLabel>
        {issue && <span className="classification-reference-dot" aria-label="待核对" title={issue}/>}</button><button title={composing ? '加入当前 Cue' : '添加到播放头'} aria-label={`添加 ${entry.name} ${composing ? '到当前 Cue' : '到播放头'}`} onClick={() => performEntry(entry, () => onStamp(entry.id))}><Plus /></button></div>;
    }} />}
  </section>;
}

function formText(data: FormData, name: string): string { const value = data.get(name); if (typeof value !== "string") throw new Error("表单字段无效"); return value; }
