import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, RotateCcw, Check, Minus, Pencil, ArrowLeft, Tags, ListFilter, ListOrdered } from 'lucide-react';
import type { LightingCategory, LightingUserLibrary } from '@tb/schema';
import { lightingCategoryNavigation } from '@tb/core/link';
import { Ma2ConsoleName } from './Ma2ConsoleName';
import { Button, Disclosure, IconButton, MenuItem, MenuSeparator, TextInput } from '../ui';
import '../lighting-cue-context-menu.css';
import { ownKeys } from '../keys/key-owner';
import { useKeyOverlay } from '../keys/useKeyCommands';

/**
 * One small menu for both console cues and classified cues. It looks like the shared menu, and also
 * holds two small forms: a new name, and the categories. Category changes stay in the menu until the
 * operator presses 确定.
 */
export function LightingCueContextMenu({x,y,title,categories,navigation,categoryIds=[],mixedCategoryIds=[],onConfirm,onRemove,onAdd,onRestore,onRename,renamesOnConsole=false,onAttributes,onEdit,onClose}:{
  onEdit?: (() => void) | undefined;
  x:number;y:number;title:string;categories:LightingCategory[];categoryIds?:string[];mixedCategoryIds?:string[];
  navigation?: LightingUserLibrary['navigation'];
  onConfirm:(changes:{add:string[];remove:string[]})=>void;onRemove:()=>void;onAdd?:(()=>void)|undefined;onRestore?:()=>void;onClose:()=>void;
  onRename?:((name:string)=>void|Promise<void>)|undefined;
  /** The new name is also written to MA2, so the menu shows how the console will display it. */
  renamesOnConsole?:boolean;
  onAttributes?: (() => void) | undefined;
}):JSX.Element {
  const root=useRef<HTMLDivElement>(null);
  const [changes,setChanges]=useState<Record<string,boolean>>({});
  const [position,setPosition]=useState({left:x,top:y});
  const [renaming,setRenaming]=useState(false);
  const [classifying,setClassifying]=useState(false);
  const [name,setName]=useState(title);
  const [renameError,setRenameError]=useState('');
  const [renameBusy,setRenameBusy]=useState(false);
  const nameInput=useRef<HTMLInputElement>(null);
  useEffect(()=>{if(renaming){nameInput.current?.focus();nameInput.current?.select();}},[renaming]);
  // Moving between the actions and the categories replaces the buttons, so focus moves with them.
  useEffect(()=>{if(!renaming)root.current?.querySelector<HTMLButtonElement>('button')?.focus({preventScroll:true});},[classifying,renaming]);
  const close=useRef(onClose);close.current=onClose;
  // Open while it is there: Escape closes it (the key router, while it is the top panel), from its fields too.
  useKeyOverlay(true, { close: () => close.current(), panel: root });
  useLayoutEffect(()=>{
    const element=root.current;if(!element)return;
    const place=():void=>{const box=element.getBoundingClientRect();const left=Math.max(8,Math.min(x,window.innerWidth-box.width-8)),top=Math.max(8,Math.min(y,window.innerHeight-box.height-8));setPosition(current=>current.left===left&&current.top===top?current:{left,top});};
    place();const observer=new ResizeObserver(place);observer.observe(element);window.addEventListener('resize',place);
    return()=>{observer.disconnect();window.removeEventListener('resize',place);};
  },[x,y]);
  useEffect(()=>{
    const previous=document.activeElement;
    const outside=(event:PointerEvent):void=>{if(event.target instanceof Node&&!root.current?.contains(event.target))close.current();};
    window.addEventListener('pointerdown',outside,true);
    return()=>{window.removeEventListener('pointerdown',outside,true);if(previous instanceof HTMLElement&&previous.isConnected)previous.focus({preventScroll:true});};
  },[]);
  const apply=(action:()=>void):void=>{action();onClose();};
  const pressed = (id: string): boolean | 'mixed' => changes[id] ?? (categoryIds.includes(id) ? true : mixedCategoryIds.includes(id) ? 'mixed' : false);
  const toggle = (id: string): void => setChanges(current => ({ ...current, [id]: !(current[id] ?? categoryIds.includes(id)) }));
  const folders = lightingCategoryNavigation({ categories, navigation });
  const common: JSX.Element[] = [];
  const more: JSX.Element[] = [];
  for (const item of folders) {
    const state = pressed(item.categoryId);
    const label = item.ancestors.length > 1 ? item.path : item.name;
    const buttons = item.display === 'common' ? common : more;
    buttons.push(<button type="button" className="cue-menu-chip" key={item.categoryId} aria-pressed={state}
      title={label} onClick={() => toggle(item.categoryId)}>{state === true ? <Check aria-hidden="true"/> : state === 'mixed' ? <Minus aria-hidden="true"/> : null}<span>{label}</span></button>);
  }
  return createPortal(<div ref={root} className="ui-menu lighting-cue-context-menu" data-view={renaming ? 'rename' : classifying ? 'classify' : 'actions'} style={position} role="dialog" aria-label="Cue 右键菜单" {...ownKeys('ArrowDown','ArrowUp','Tab','Shift+Tab')} onContextMenu={event=>event.preventDefault()} onKeyDown={event=>{
    if(event.key!=='ArrowDown'&&event.key!=='ArrowUp'&&event.key!=='Tab')return;
    if(renaming&&event.key!=='Tab')return;
    const buttons=[...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),summary')].filter(element=>element.getClientRects().length>0);const index=buttons.indexOf(document.activeElement as HTMLElement);
    event.preventDefault();buttons[(index+(event.key==='ArrowUp'||event.key==='Tab'&&event.shiftKey?-1:1)+buttons.length)%buttons.length]?.focus();
  }}>
    <div className="cue-menu-heading">{classifying && !renaming ? <IconButton size="sm" label="返回右键菜单" icon={ArrowLeft} onClick={() => setClassifying(false)}/> : null}<div className="ui-menu-title cue-menu-title" title={title}>{classifying ? '设置分类' : title}</div></div>
    {renaming?<form className="cue-menu-rename" onSubmit={event=>{event.preventDefault();if(renameBusy)return;setRenameBusy(true);void Promise.resolve().then(()=>onRename?.(name.trim())).then(onClose).catch((cause:unknown)=>setRenameError(cause instanceof Error?cause.message:String(cause))).finally(()=>setRenameBusy(false));}}>
      <TextInput ref={nameInput} aria-label="Cue 名称" value={name} maxLength={512} required disabled={renameBusy} aria-invalid={renameError ? true : undefined} onChange={event=>{setName(event.target.value);setRenameError('');}}/>
      {renamesOnConsole?<Ma2ConsoleName name={name}/>:null}
      {renameError?<p className="cue-menu-error" role="alert">{renameError}</p>:null}
      <footer><Button type="button" variant="ghost" size="sm" disabled={renameBusy} onClick={()=>{setRenaming(false);setName(title);setRenameError('');}}>取消</Button><Button type="submit" variant="primary" size="sm" loading={renameBusy} disabled={!name.trim()||name.trim()===title}>{renameBusy?'正在提交…':'确定'}</Button></footer>
    </form>:!classifying?<div className="ui-menu-items" role="menu" aria-label="Cue 操作">
      {onRestore ? <MenuItem icon={RotateCcw} onSelect={() => apply(onRestore)}>恢复素材</MenuItem> : <>
        {onEdit ? <MenuItem icon={ListOrdered} onSelect={() => apply(onEdit)}>编辑 Cue 步骤</MenuItem> : null}
        {onAttributes ? <MenuItem icon={ListFilter} onSelect={() => apply(onAttributes)}>查看灯具属性</MenuItem> : null}
        <MenuItem icon={Tags} opens onSelect={() => setClassifying(true)}>设置分类</MenuItem>
        {onRename ? <MenuItem icon={Pencil} onSelect={() => setRenaming(true)}>重命名</MenuItem> : null}
        {onAdd ? <MenuItem icon={Plus} onSelect={() => apply(onAdd)}>添加到播放头</MenuItem> : null}
        <MenuSeparator/>
        <MenuItem icon={Trash2} danger title="保留控台 Cue 和已编排歌曲" onSelect={() => apply(onRemove)}>移除素材</MenuItem>
      </>}
    </div>:<>
      <div className="cue-menu-classifications">
        {common.length ? <div className="cue-menu-destinations" aria-label="常用分类">{common}</div> : null}
        {more.length ? <Disclosure className="cue-menu-group" title="更多分类"><div className="cue-menu-destinations" aria-label="更多分类">{more}</div></Disclosure> : null}
        {!folders.length && <span>请先在灯光工作台新建分类</span>}
      </div>
      <footer><Button variant="ghost" size="sm" onClick={onClose}>取消</Button><Button variant="primary" size="sm" disabled={!Object.keys(changes).length} onClick={()=>apply(()=>onConfirm({add:Object.keys(changes).filter(id=>changes[id]),remove:Object.keys(changes).filter(id=>!changes[id])}))}>确定</Button></footer>
    </>}
  </div>,document.body);
}
