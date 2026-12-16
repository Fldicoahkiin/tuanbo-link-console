import { TitlebarSave } from './TitlebarSave';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Cable, FilePlus2, FolderOpen, ListMusic, Redo2, Undo2, WandSparkles } from 'lucide-react';
import { createLightingDocument } from '@tb/schema';
import { useKeyCommands } from '../keys/useKeyCommands';
import { useShowGate } from '../stores/show-state-store';
import { connectSavedMa2 } from '../stores/ma2-connection-store';
import { useMa2NetworkStatusStore } from '../stores/ma2-network-status-store';
import { loadLightingDraft, lightingHistory, markLightingSaved, replaceLightingFile, useStandaloneLighting } from '../stores/standalone-lighting-store';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';
import { LiveRigWorkspace, usePreparePresets } from './LiveRigWorkspace';
import { StandaloneLightingTimeline } from './StandaloneLightingTimeline';
import { Button, Dialog, IconButton } from '../ui';

export function StandaloneLightingWorkspace({ sidebar, toolbar, notify }: {
  sidebar: HTMLElement | null; toolbar: HTMLElement | null;
  notify: (text: string, tone?: 'info' | 'error') => void;
}) {
  const [presets, setPresets] = useState(() => window.location.hash === '#lighting-effects');
  const [pending, setPending] = useState<'new' | 'open' | null>(null);
  const working = useRef(false);
  const [busy, setBusy] = useState(false);
  const file = useStandaloneLighting();
  const status = useMa2NetworkStatusStore(s => s.status);
  const connectGate = useShowGate('ma2.sync.write');
  usePreparePresets(notify);
  useEffect(() => { void loadLightingDraft(); }, []);
  const run = async (action: () => Promise<void>) => {
    if (working.current || !file.ready) return;
    working.current = true;
    setBusy(true);
    try { await action(); }
    catch (error) { notify(error instanceof Error ? error.message : String(error), 'error'); }
    finally { working.current = false; setBusy(false); }
  };
  const save = async (as: boolean) => {
    const current = useStandaloneLighting.getState();
    const path = await linkDesktopViewModel.saveLightingFile(current.document, current.path, as);
    if (!path) return false;
    markLightingSaved(current.document, path, current.generation);
    return true;
  };
  const replace = async (action: 'new' | 'open') => {
    if (action === 'new') replaceLightingFile(createLightingDocument(), null);
    else {
      const opened = await linkDesktopViewModel.openLightingFile();
      if (!opened) return;
      replaceLightingFile(opened.document, opened.path);
    }
    setPresets(false);
  };
  const request = (action: 'new' | 'open') => {
    if (file.dirty) setPending(action);
    else void run(() => replace(action));
  };
  useKeyCommands('global', {
    'document.save': () => void run(async () => { await save(false); }),
    'document.saveAs': () => void run(async () => { await save(true); }),
    'document.undo': () => { if (!busy) lightingHistory('undo'); },
    'document.redo': () => { if (!busy) lightingHistory('redo'); }
  });
  const controls = <div className="titlebar-document">
    <strong className="titlebar-document-name">{file.path?.split(/[\\/]/).at(-1) ?? '未命名灯光时间线'}</strong>
    <div className="titlebar-actions" role="group" aria-label="灯光文件操作">
      <IconButton label="撤销" icon={Undo2} disabled={busy || !file.past.length} onClick={() => lightingHistory('undo')}/>
      <IconButton label="重做" icon={Redo2} disabled={busy || !file.future.length} onClick={() => lightingHistory('redo')}/>
      <IconButton label="新建灯光时间线" icon={FilePlus2} disabled={busy || !file.ready} onClick={() => request('new')}/>
      <IconButton label="打开灯光时间线" icon={FolderOpen} disabled={busy || !file.ready} onClick={() => request('open')}/>
      {file.dirty && <span className="titlebar-save-state" data-dirty="true">未保存</span>}
    </div>
    <TitlebarSave label="保存灯光时间线" dirty={file.dirty} disabled={busy || !file.ready} onSave={() => void run(async () => { await save(false); })} />
  </div>;
  const navigation = <div className="lighting-workbench-nav"><nav className="lighting-material-navigation" aria-label="灯光素材主菜单">
    <Button icon={ListMusic} aria-pressed={!presets} onClick={() => setPresets(false)}>时间线</Button>
    <Button icon={WandSparkles} aria-pressed={presets} onClick={() => setPresets(true)}>预设效果</Button>
    <Button icon={Cable} variant="ghost" disabled={busy || !file.ready || status?.state === 'connected' || connectGate.kind === 'wait'}
      title={connectGate.kind === 'wait' ? connectGate.message : undefined}
      onClick={() => void run(async () => { const next = await connectSavedMa2(); useMa2NetworkStatusStore.setState({ status: next }); })}>
      {status?.state === 'connected' ? 'MA2 已连接' : '连接 MA2'}</Button>
  </nav></div>;
  return <>{sidebar ? createPortal(navigation, sidebar) : navigation}
    {toolbar ? createPortal(controls, toolbar) : controls}
    {file.issue && <p role="alert">{file.issue}</p>}
    {presets ? <LiveRigWorkspace/> : file.ready && <StandaloneLightingTimeline key={file.generation} document={file.document}
      identity={'standalone-lighting-' + file.generation} notify={notify}/>}
    {pending && <Dialog title="保存当前灯光时间线？" description="这条时间线有未保存的修改。" onClose={() => setPending(null)}
      actions={<><Button onClick={() => setPending(null)}>取消</Button>
        <Button onClick={() => { setPending(null); void run(() => replace(pending)); }}>不保存</Button>
        <Button variant="primary" onClick={() => { setPending(null); void run(async () => { if (await save(false)) await replace(pending); }); }}>保存</Button></>}/>}
  </>;
}
