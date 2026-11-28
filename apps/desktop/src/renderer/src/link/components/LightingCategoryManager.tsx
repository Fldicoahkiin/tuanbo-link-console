import { useState } from 'react';
import { Button, Dialog, IconButton, TextInput } from '../ui';
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react';
import { editLightingCategoryCommand, updateLightingCategoryNavigationCommand, type LightingCategoryMenuItem, type LinkCommand } from '@tb/core/link';
import { useDocumentStore } from '../stores/document-store';

export function LightingCategoryManager({ items, onClose, onHidden }: { items: LightingCategoryMenuItem[]; onClose: () => void; onHidden: (item: LightingCategoryMenuItem) => void }): JSX.Element {
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const execute = (command: LinkCommand): boolean => {
    try { useDocumentStore.getState().execute(command); setError(''); return true; }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); return false; }
  };
  const title = '分类管理';
  return <Dialog title={title} closeLabel={`关闭${title}`} onClose={onClose} description="常用分类直接显示，其余显示在“更多分类”里。">
    <div className="lighting-category-manager-list">{items.map(item => {
      const siblings = items.filter(other => other.parentId === item.parentId);
      return <div className="lighting-category-manager-row" key={item.id} data-id={item.id}>
      <label className="lighting-folder-manager-name"><span title={item.path}>{item.path.slice(0, item.path.lastIndexOf(' / '))}</span><TextInput key={item.name} aria-label={`分类名称 ${item.name}`} defaultValue={item.name} maxLength={64} onBlur={event => {
        const name = event.currentTarget.value.trim(); if (name !== item.name) execute(editLightingCategoryCommand(item.categoryId, name));
      }}/></label>
      <label><input type="checkbox" aria-label={`显示 ${item.name}`} checked={item.display !== 'hidden'} onChange={event => {
        const display = event.target.checked ? 'common' : 'hidden';
        if (execute(updateLightingCategoryNavigationCommand(item.id, { display })) && display === 'hidden') onHidden(item);
      }}/>显示</label>
      <label><input type="checkbox" aria-label={`常用 ${item.name}`} disabled={item.display === 'hidden'} checked={item.display === 'common'} onChange={event => execute(updateLightingCategoryNavigationCommand(item.id, { display: event.target.checked ? 'common' : 'more' }))}/>常用</label>
      <button aria-label={`上移 ${item.name}`} disabled={item === siblings[0]} onClick={() => execute(updateLightingCategoryNavigationCommand(item.id, { move: -1 }))}><ArrowUp/></button>
      <button aria-label={`下移 ${item.name}`} disabled={item === siblings.at(-1)} onClick={() => execute(updateLightingCategoryNavigationCommand(item.id, { move: 1 }))}><ArrowDown/></button>
      <IconButton label={`删除分类 ${item.name}`} icon={Trash2} title="删除分类，保留 Cue" onClick={() => { if (execute(editLightingCategoryCommand(item.categoryId, null))) onHidden(item); }}/>
    </div>; })}</div>
    <form className="lighting-category-create" onSubmit={event => { event.preventDefault(); if (execute(editLightingCategoryCommand(crypto.randomUUID(), newName))) setNewName(''); }}>
      <TextInput aria-label="新分类名称" placeholder="素材库中的新文件夹" required maxLength={64} value={newName} onChange={event => setNewName(event.target.value)}/><Button type="submit">新建分类</Button>
    </form>
    {error ? <p role="alert">{error}</p> : null}
    <p>删除文件夹时，其中所有子文件夹的素材都会移到上一级。</p>
  </Dialog>;
}
