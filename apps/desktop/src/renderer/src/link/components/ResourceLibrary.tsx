import type { LinkMediaAsset, LinkMediaFolder, LinkMediaKind, MtcFrameRate, ObsSourceKind, RundownItem } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { useIntegrationStore } from '../stores/integration-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import type { EditorPlayhead } from './editor-playhead';
import { Button } from '../ui';
import { createPortal } from 'react-dom';
import { ObsSourceDialog } from './ObsSourceDialog';
import { lazy, Suspense, useMemo, useRef, useState } from 'react';
import type { LinkObsInventory, LinkObsSnapshot } from '@tb/core/link';
import {
  FolderPlus, FolderOpen, Grid2X2, MonitorPlay, ArrowLeft,
  Import,
  RefreshCw,
  Search
} from 'lucide-react';
import {
  MediaResourceTable,
  type MediaContextTarget,
  type MediaFilter,
  type MediaRenameTarget,
  type MediaSort
} from './MediaResourceTable';
import { ResourceContextMenu } from './ResourceContextMenu';
import { buildObsVisualResources, type ObsResource } from './resource-library-model';

export { MEDIA_DRAG_TYPE, OBS_DRAG_TYPE } from './resource-library-model';
export type { ObsResource } from './resource-library-model';

const PixelTrackEditor = lazy(async () => ({ default: (await import('./PixelTrackEditor')).PixelTrackEditor }));
const MadrixCueEditor = lazy(async () => ({ default: (await import('./MadrixCueEditor')).MadrixCueEditor }));

type Props = {
  host: HTMLDivElement | null;
  open: boolean;
  onOpen: (open: boolean) => void;
  item: RundownItem | null;
  playhead: EditorPlayhead;
  frameRate: MtcFrameRate;
  mtcPosition: () => number;
  folders: LinkMediaFolder[];
  assets: LinkMediaAsset[];
  assetAvailability: Record<string, { fileAvailable: boolean }> | null;
  projectPath: string | null;
  inventory: LinkObsInventory | null;
  obsStatus: LinkObsSnapshot['status'];
  selectedAssetId: string | null;
  selectedObsResourceId: string | null;
  onImport: (files: File[], folderId: string | null, pictureOnly?: boolean) => void;
  onAddFolder: (name: string, parentId: string | null) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onMoveFolder: (folderId: string, parentId: string | null) => void;
  onRemoveFolder: (folderId: string) => void;
  onSelectAsset: (assetId: string) => void;
  onAddAssetToTimeline: (assetId: string, pictureOnly?: boolean) => void;
  onRenameAsset: (assetId: string, name: string) => void;
  onMoveAsset: (assetId: string, folderId: string | null) => void;
  onRemoveAsset: (assetId: string) => void;
  onRefreshObs: () => void;
  onAddObsResource: (resource: ObsResource) => boolean;
  onSelectObsResource: (resource: ObsResource) => void;
};

type ContextState = { x: number; y: number; target: MediaContextTarget } | null;

function pickMedia(input: HTMLInputElement | null, kind: LinkMediaKind | 'all' | 'vj'): void {
  if (!input) return;
  input.accept = acceptForKind(kind === 'vj' ? 'video' : kind);
  input.multiple = kind !== 'vj';
  input.click();
}

export function ResourceLibrary(props: Props): JSX.Element {
  const [madrixOpen, setMadrixOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const importVj = useRef(false);
  const importFolderId = useRef<string | null>(null);
  const [sourceKind, setSourceKind] = useState<ObsSourceKind | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState('');
  const [query, setQuery] = useState('');
  const [section, setSection] = useState<'local' | 'obs' | 'pixel'>('local');
  const [filter, setFilter] = useState<MediaFilter>('all');
  const [sort, setSort] = useState<MediaSort>('name');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(() => new Set(props.folders.map((folder) => folder.id)));
  const [renameTarget, setRenameTarget] = useState<MediaRenameTarget>(null);
  const [newFolderParentId, setNewFolderParentId] = useState<string | null | undefined>(undefined);
  const [context, setContext] = useState<ContextState>(null);
  const [fileDropActive, setFileDropActive] = useState(false);
  const obsVisuals = useMemo(() => buildObsVisualResources(props.inventory), [props.inventory]);
  const visibleObsVisuals = props.obsStatus === 'connected' && section === 'obs'
    ? obsVisuals.filter((resource) => resource.name.toLocaleLowerCase('zh-CN').includes(query.trim().toLocaleLowerCase('zh-CN')))
    : [];

  const requestImport = (kind: LinkMediaKind | 'all' | 'vj', folderId: string | null): void => {
    importFolderId.current = folderId;
    importVj.current = kind === 'vj';
    pickMedia(inputRef.current, kind);
    setContext(null);
  };
  const runAndClose = (action: () => void): void => {
    setContext(null);
    action();
  };
  const publish = async (): Promise<void> => {
    if (publishing) return;
    const document = useDocumentStore.getState();
    setPublishError('');
    if (useRuntimeStore.getState().state !== 'idle') { setPublishError('请先停止播放，再同步素材到 OBS。'); return; }
    if (!document.path || !document.project || props.obsStatus !== 'connected') { setPublishError('请保存工程并连接 OBS，再同步素材到 OBS。'); return; }
    setPublishing(true);
    await synchronizeMaterials(document.path, document.project, setPublishError);
    setPublishing(false);
  };

  const navRef = useRef<HTMLDivElement>(null);
  const show = (next: typeof section) => { setSection(next); setContext(null); props.onOpen(true); };
  return <><div ref={navRef} className="lighting-workbench-nav effect-library-actions"><nav className="lighting-material-navigation" aria-label="编辑器素材菜单">
    <Button icon={FolderOpen} data-section="local" aria-pressed={props.open && section === 'local'} onClick={() => show('local')}>本地素材</Button>
    <Button icon={MonitorPlay} data-section="obs" aria-pressed={props.open && section === 'obs'} onClick={() => show('obs')}>OBS 场景</Button>
    <Button icon={Grid2X2} data-section="pixel" aria-pressed={props.open && section === 'pixel'} onClick={() => show('pixel')}>灯箱</Button>
  </nav></div>{props.open && props.host && createPortal(<aside
    aria-label={{ local: '本地素材库', obs: 'OBS 场景列表', pixel: '灯箱编排面板' }[section]}
    className={`resource-library panel ${fileDropActive ? 'is-file-drop-active' : ''}`}
    onDragEnter={(event) => {
      if (section !== 'pixel' && event.dataTransfer.types.includes('Files')) setFileDropActive(true);
    }}
    onDragOver={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      if (section === 'pixel' && event.target instanceof HTMLInputElement && event.target.type === 'file') return;
      event.preventDefault();
      event.dataTransfer.dropEffect = section === 'pixel' ? 'none' : 'copy';
    }}
    onDragLeave={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFileDropActive(false);
    }}
    onDrop={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      if (section === 'pixel' && event.target instanceof HTMLInputElement && event.target.type === 'file') return;
      event.preventDefault();
      setFileDropActive(false);
      if (section === 'pixel') return;
      const files = Array.from(event.dataTransfer.files);
      if (files.length > 0) props.onImport(files, selectedFolderId);
    }}
  >
    <div className="editor-resource-tools"><Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => { navRef.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]')?.focus(); props.onOpen(false); }}>返回属性</Button></div>
    {madrixOpen ? <Suspense fallback={<p>正在打开灯效列表…</p>}><MadrixCueEditor rate={props.frameRate} position={props.mtcPosition} onClose={() => setMadrixOpen(false)} /></Suspense> : null}
    {section === 'pixel' ? props.item ? <Suspense fallback={<p>正在打开灯箱…</p>}><PixelTrackEditor key={props.item.id} item={props.item} playhead={props.playhead} onFile={() => setMadrixOpen(true)} /></Suspense> : <p>选择节目后即可编排灯箱。</p> : <>
    <div className="resource-toolbar">
      <div className="resource-filterbar">
      {section === 'local' ? <select aria-label="素材类型" value={filter} onChange={(event) => setFilter(event.currentTarget.value as MediaFilter)}>
        <option value="all">全部</option>
        <option value="folder">文件夹</option><option value="video">视频</option><option value="audio">音频</option><option value="image">图片</option>
      </select> : null}
      <div className="resource-search"><Search /><input aria-label="搜索素材" value={query} onChange={(event) => setQuery(event.currentTarget.value)} placeholder={section === 'local' ? '搜索素材名称' : '搜索 OBS 场景'} onKeyDown={(event) => { if (event.key === 'Escape') setQuery(''); }} />{section === 'obs' ? <button type="button" className="resource-search-refresh" title="刷新场景" aria-label="刷新场景" disabled={props.obsStatus !== 'connected'} onClick={props.onRefreshObs}><RefreshCw /></button> : null}</div>
      </div>
    </div>
    {section === 'local' && selectedFolderId ? <div className="resource-folder-location"><span>导入到：{props.folders.find((folder) => folder.id === selectedFolderId)?.name}</span><button onClick={() => setSelectedFolderId(null)}>返回根目录</button></div> : null}
    {newFolderParentId !== undefined ? <NewFolderEditor
      parentName={props.folders.find((folder) => folder.id === newFolderParentId)?.name ?? '资源库根目录'}
      onCancel={() => setNewFolderParentId(undefined)}
      onCommit={(name) => {
        props.onAddFolder(name, newFolderParentId);
        if (newFolderParentId) setExpandedFolderIds((current) => new Set(current).add(newFolderParentId));
        setNewFolderParentId(undefined);
      }}
    /> : null}
    <input
      ref={inputRef}
      hidden
      multiple
      type="file"
      onChange={(event) => {
        const files = Array.from(event.currentTarget.files ?? []);
        if (files.length > 0) props.onImport(files, importFolderId.current, importVj.current);
        event.currentTarget.value = '';
      }}
    />
    {fileDropActive ? <div className="resource-drop-overlay"><Import /><strong>释放以导入素材</strong><span>{selectedFolderId ? '导入当前文件夹' : '导入资源库根目录'}</span></div> : null}
    <MediaResourceTable
      folders={section === 'local' ? props.folders : []}
      assets={section === 'local' ? props.assets : []}
      view="list"
      emptyMessage={query ? '没有找到匹配的素材，试试其他名称' : section === 'obs' ? props.obsStatus === 'connected' ? 'OBS 中暂无场景' : '连接 OBS 后，可在这里选择场景' : '导入视频、音频或图片，也可以拖放文件到这里'}
      availability={props.assetAvailability}
      projectPath={props.projectPath}
      query={query}
      filter={filter}
      sort={sort}
      expandedFolderIds={expandedFolderIds}
      selectedAssetId={props.selectedAssetId}
      selectedFolderId={selectedFolderId}
      renameTarget={renameTarget}
      obsVisuals={visibleObsVisuals}
      selectedObsResourceId={props.selectedObsResourceId}
      onToggleFolder={(folderId) => setExpandedFolderIds((current) => toggleSetValue(current, folderId))}
      onSelectFolder={setSelectedFolderId}
      onSelectAsset={props.onSelectAsset}
      onAddAssetToTimeline={props.onAddAssetToTimeline}
      onRenameAsset={(assetId, name) => { props.onRenameAsset(assetId, name); setRenameTarget(null); }}
      onRenameFolder={(folderId, name) => { props.onRenameFolder(folderId, name); setRenameTarget(null); }}
      onCancelRename={() => setRenameTarget(null)}
      onContextMenu={(target, x, y) => setContext({ target, x, y })}
      onSelectObsResource={props.onSelectObsResource}
      onAddObsResource={props.onAddObsResource}
    />
    </>}
    {publishError ? <p role="alert" className="device-error">{publishError}</p> : null}
    {context ? <ResourceContextMenu
      {...context}
      sort={sort}
      activeFolderId={selectedFolderId}
      folders={props.folders}
      onCreateObsSource={(kind) => runAndClose(() => { if (kind === 'media' || kind === 'image') requestImport(kind === 'image' ? 'image' : 'all', selectedFolderId); else setSourceKind(kind); })}
      onImport={requestImport}
      onCreateFolder={(parentId) => runAndClose(() => setNewFolderParentId(parentId))}
      onAddVj={(assetId) => runAndClose(() => props.onAddAssetToTimeline(assetId, true))}
      onPreviewAsset={(assetId) => runAndClose(() => props.onSelectAsset(assetId))}
      onPublishAsset={() => runAndClose(() => { void publish(); })}
      onRename={(target) => runAndClose(() => setRenameTarget({ kind: target.kind, id: target.kind === 'asset' ? target.asset.id : target.folder.id }))}
      onMoveAsset={(assetId, folderId) => runAndClose(() => props.onMoveAsset(assetId, folderId))}
      onMoveFolder={(folderId, parentId) => runAndClose(() => props.onMoveFolder(folderId, parentId))}
      onRemove={(target) => runAndClose(() => target.kind === 'asset' ? props.onRemoveAsset(target.asset.id) : props.onRemoveFolder(target.folder.id))}
      onSort={(next) => runAndClose(() => setSort(next))}
      onExpandAll={() => runAndClose(() => setExpandedFolderIds(new Set(props.folders.map((folder) => folder.id))))}
      onCollapseAll={() => runAndClose(() => setExpandedFolderIds(new Set()))}
      onSyncObs={() => runAndClose(() => { if (props.obsStatus === 'connected') props.onRefreshObs(); })}
      onClose={() => setContext(null)}
    /> : null}
    {sourceKind ? <ObsSourceDialog kind={sourceKind} scenes={props.inventory?.scenes ?? []} onClose={() => setSourceKind(null)} /> : null}
  </aside>, props.host)}</>;
}

function NewFolderEditor(props: { parentName: string; onCommit: (name: string) => void; onCancel: () => void }): JSX.Element {
  const [name, setName] = useState('新建文件夹');
  return <form className="new-folder-editor" onSubmit={(event) => { event.preventDefault(); props.onCommit(name); }}>
    <FolderPlus /><span><small>位置：{props.parentName}</small><input autoFocus value={name} onChange={(event) => setName(event.currentTarget.value)} /></span>
    <button type="submit">确定</button><button type="button" onClick={props.onCancel}>取消</button>
  </form>;
}

function acceptForKind(kind: LinkMediaKind | 'all'): string {
  if (kind === 'all') return 'audio/*,video/*,image/*,.wav,.mp3,.flac,.m4a,.aac,.ogg,.mp4,.mov,.mkv,.avi,.webm,.png,.jpg,.jpeg,.webp,.gif,.bmp';
  if (kind === 'video') return 'video/*,.mp4,.mov,.mkv,.avi,.webm';
  if (kind === 'audio') return 'audio/*,.wav,.mp3,.flac,.m4a,.aac,.ogg';
  return 'image/*,.png,.jpg,.jpeg,.webp,.gif,.bmp';
}

function toggleSetValue<T>(current: Set<T>, value: T): Set<T> {
  const next = new Set(current);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

async function synchronizeMaterials(path: string, project: NonNullable<ReturnType<typeof useDocumentStore.getState>['project']>, onError: (message: string) => void): Promise<void> {
  try {
    await desktop.prepareObsMediaScenes(path, project, useDisplayPreferences.getState().preciseSeeking);
    useIntegrationStore.getState().setInventory(await desktop.readObsInventory());
  } catch (error) {
    const message = `素材同步失败：${String(error)}`; onError(message);
    try { await desktop.recordLog({ level: 'error', category: 'device', device: 'obs', result: 'failed', message }); }
    catch (logError) { onError(`${message}（日志也没有写成功：${String(logError)}）`); }
  }
}
