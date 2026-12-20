import { VjResourcePanel, type VjWorkspace } from './VjResourcePanel';
import { mediaAccept } from '@tb/core/link';
import type { ObsSourceKind } from '@tb/schema';
import { useDocumentStore } from '../stores/document-store';
import { useRuntimeStore } from '../stores/runtime-store';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { useIntegrationStore } from '../stores/integration-store';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, IconButton } from '../ui';
import { AssetSearch } from './AssetSearch';
import { EffectLibrary, TransitionLibrary, type PictureTools } from './PictureLibrary';
import './editor-palette.css';
import { ObsSourceDialog } from './ObsSourceDialog';
import { useMemo, useRef, useState } from 'react';
import type { LinkMediaAsset, LinkMediaFolder, LinkMediaKind } from '@tb/schema';
import type { LinkObsInventory, LinkObsSnapshot } from '@tb/core/link';
import {
  FolderOpen, GalleryHorizontalEnd, Sparkles,
  FolderPlus, LayoutGrid, List,
  Import,
  MonitorPlay,
  RefreshCw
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

const sections = [
  { key: 'local', title: '素材', label: '本地素材', icon: FolderOpen },
  { key: 'transition', title: '转场', label: '转场', icon: GalleryHorizontalEnd },
  { key: 'effect', title: '特效', label: '特效', icon: Sparkles },
  { key: 'obs', title: '机位', label: 'OBS 场景', icon: MonitorPlay }
] as const;
const filters = [['all', '全部'], ['video', '视频'], ['audio', '音频'], ['image', '图片'], ['folder', '文件夹']] as const;

const noFolders: LinkMediaFolder[] = [];
const noAssets: LinkMediaAsset[] = [];
const noScenes: ObsResource[] = [];

export type ResourceSection = 'local' | 'obs';
type Props = ({ section: ResourceSection } | { section: 'vj'; hasProgram: boolean; vjWorkspace: VjWorkspace; midiTrigger: React.ReactNode;
  onAddVjMaterial: (assetId: string, count: number, stillDurationMs?: number) => void }) & {
  onOpenObsMixer?: () => void;
  onSection: ((section: ResourceSection) => void) | undefined;
  folders: LinkMediaFolder[];
  assets: LinkMediaAsset[];
  assetAvailability: Record<string, { fileAvailable: boolean }> | null;
  projectPath: string | null;
  inventory: LinkObsInventory | null;
  obsStatus: LinkObsSnapshot['status'];
  selectedAssetId: string | null;
  selectedObsResourceId: string | null;
  pictureTools: PictureTools;
  onImport: (files: File[], folderId: string | null, mode?: 'vj-library') => void;
  onAddFolder: (name: string, parentId: string | null) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onMoveFolder: (folderId: string, parentId: string | null) => void;
  onRemoveFolder: (folderId: string) => void;
  replaceCount?: number;
  onSelectAsset: (assetId: string, keepClips?: boolean) => void;
  onAddAssetToTimeline: (assetId: string, mode?: 'cursor' | 'append' | 'picture' | 'replace') => void;
  onRenameAsset: (assetId: string, name: string) => void;
  onMoveAsset: (assetId: string, folderId: string | null) => void;
  onRemoveAsset: (assetId: string) => void;
  onRefreshObs: () => void;
  onAddObsResource: (resource: ObsResource) => boolean;
  onSelectObsResource: (resource: ObsResource) => void;
};

type ContextState = { x: number; y: number; target: MediaContextTarget } | null;

type Section = typeof sections[number]['key'];

function EditorTools({ section, show }: { section: Section; show: (next: Section) => void }) {
  return (
    <nav className="editor-tools" aria-label="编辑器素材菜单">
      {sections.map(({ key, icon, title, label }) => <Button key={key} variant="ghost" icon={icon} title={label} aria-label={label}
        aria-pressed={section === key} onClick={() => show(key)}>{title}</Button>)}
    </nav>
  );
}

function usePublishMaterials(obsStatus: Props['obsStatus']) {
  const [publishing, setPublishing] = useState(false);
  const [publishError, setPublishError] = useState('');
  const publish = async (): Promise<void> => {
    if (publishing) return;
    const document = useDocumentStore.getState();
    setPublishError('');
    if (useRuntimeStore.getState().state !== 'idle') { setPublishError('请先停止播放，再同步素材到 OBS。'); return; }
    if (!document.path || !document.project || obsStatus !== 'connected') { setPublishError('请保存工程并连接 OBS，再同步素材到 OBS。'); return; }
    setPublishing(true);
    await synchronizeMaterials(document.path, document.project, setPublishError);
    setPublishing(false);
  };
  return { publish, publishError };
}

export function ResourceLibrary(props: Props): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const importFolderId = useRef<string | null>(null);
  const [sourceKind, setSourceKind] = useState<ObsSourceKind | null>(null);
  const { publish, publishError } = usePublishMaterials(props.obsStatus);
  const [query, setQuery] = useState('');
  const vj = props.section === 'vj';
  const [panel, setSection] = useState<Section>(vj ? 'local' : props.section);
  const assets = useMemo(() => vj ? props.assets.filter(asset => asset.kind !== 'audio') : props.assets, [props.assets, vj]);
  const section = vj ? 'local' : panel === 'local' || panel === 'obs' ? props.section : panel;
  const [filter, setFilter] = useState<MediaFilter>('all');
  const [grid, setGrid] = useState(false);
  const [sort, setSort] = useState<MediaSort>('name');
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [expandedFolderIds, setExpandedFolderIds] = useState<Set<string>>(() => new Set(props.folders.map((folder) => folder.id)));
  const [renameTarget, setRenameTarget] = useState<MediaRenameTarget>(null);
  const [newFolderParentId, setNewFolderParentId] = useState<string | null | undefined>(undefined);
  const [context, setContext] = useState<ContextState>(null);
  const [fileDropActive, setFileDropActive] = useState(false);
  const obsVisuals = useMemo(() => buildObsVisualResources(props.inventory), [props.inventory]);
  const visibleObsVisuals = useMemo(() => {
    if (props.obsStatus !== 'connected' || section !== 'obs') return noScenes;
    const search = query.trim().toLocaleLowerCase('zh-CN');
    return search ? obsVisuals.filter(resource => resource.name.toLocaleLowerCase('zh-CN').includes(search)) : obsVisuals;
  }, [obsVisuals, props.obsStatus, query, section]);

  const requestImport = (kind: LinkMediaKind | 'all', folderId: string | null): void => {
    importFolderId.current = folderId;
    if (inputRef.current) inputRef.current.accept = vj ? [mediaAccept('video'), mediaAccept('image')].join(',') : mediaAccept(kind);
    inputRef.current?.click();
    setContext(null);
  };
  const runAndClose = (action: () => void): void => {
    setContext(null);
    action();
  };

  const show = (next: typeof section) => { if (next === 'local' || next === 'obs') props.onSection?.(next); setSection(next); setContext(null); setQuery(''); setRenameTarget(null); setNewFolderParentId(undefined); };
  const local = section === 'local';
  const browser = <>
    {!vj && <EditorTools section={section} show={show} />}
    <input ref={inputRef} hidden multiple type="file" onChange={(event) => {
      const files = Array.from(event.currentTarget.files ?? []);
      event.currentTarget.value = '';
      if (files.length) props.onImport(files, importFolderId.current, vj ? 'vj-library' : undefined);
    }} />
    {section === 'transition' ? <TransitionLibrary tools={props.pictureTools} connected={props.obsStatus === 'connected'}
      transitions={props.inventory?.transitions ?? []} refresh={props.onRefreshObs} /> :
      section === 'effect' ? <EffectLibrary tools={props.pictureTools} /> :
    <aside aria-label={vj ? 'VJ 素材库' : local ? '本地素材库' : 'OBS 场景列表'}
    className={`resource-library panel ${fileDropActive ? 'is-file-drop-active' : ''}`}
    onDragEnter={(event) => {
      if (event.dataTransfer.types.includes('Files')) setFileDropActive(true);
    }}
    onDragOver={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    }}
    onDragLeave={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFileDropActive(false);
    }}
    onDrop={(event) => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      setFileDropActive(false);
      const files = Array.from(event.dataTransfer.files);
      if (files.length > 0) props.onImport(files, selectedFolderId, vj ? 'vj-library' : undefined);
    }}
  >
    {vj ? <div className="vj-video-toolbar"><AssetSearch label="搜索素材" placeholder="搜索素材" query={query} setQuery={setQuery} />
      <Button variant="secondary" size="sm" onClick={() => requestImport('all', null)}>导入素材</Button></div> : <div className="asset-tools">
      {section === 'local' && <div className="asset-types" role="group" aria-label="素材类型">
        {filters.map(([value, label]) => <Button key={value} variant="ghost" size="sm" aria-pressed={filter === value}
          onClick={() => setFilter(value)}>{label}</Button>)}
      </div>}
      {section === 'obs' && props.onOpenObsMixer && <Button variant="secondary" size="sm" icon={MonitorPlay}
        title="编辑 OBS 混合画面和投影" onClick={props.onOpenObsMixer}>OBS 混合</Button>}
      <div className="asset-actions">
        {local && <Button variant="primary" size="sm" icon={Import} onClick={() => requestImport(filter === 'folder' ? 'all' : filter, selectedFolderId)}>导入</Button>}
        <AssetSearch label="搜索素材" placeholder={local ? '搜索' : '搜索机位'} query={query} setQuery={setQuery} />
        {local && <IconButton size="sm" label={grid ? '切换到列表' : '切换到缩略图'} icon={grid ? List : LayoutGrid} onClick={() => setGrid(value => !value)} />}
        {local ? <IconButton size="sm" label="新建文件夹" icon={FolderPlus} onClick={() => setNewFolderParentId(selectedFolderId)} />
          : <IconButton size="sm" label="刷新场景" icon={RefreshCw} disabled={props.obsStatus !== 'connected'} onClick={props.onRefreshObs} />}
      </div>
    </div>}
    {local && selectedFolderId ? <div className="resource-folder-location"><span>导入到：{props.folders.find((folder) => folder.id === selectedFolderId)?.name}</span><button onClick={() => setSelectedFolderId(null)}>返回根目录</button></div> : null}
    {newFolderParentId !== undefined ? <NewFolderEditor
      parentName={props.folders.find((folder) => folder.id === newFolderParentId)?.name ?? '资源库根目录'}
      onCancel={() => setNewFolderParentId(undefined)}
      onCommit={(name) => {
        props.onAddFolder(name, newFolderParentId);
        if (newFolderParentId) setExpandedFolderIds((current) => new Set(current).add(newFolderParentId));
        setNewFolderParentId(undefined);
      }}
    /> : null}
    {fileDropActive ? <div className="resource-drop-overlay"><Import /><strong>释放以导入素材</strong><span>{selectedFolderId ? '导入当前文件夹' : '导入资源库根目录'}</span></div> : null}
    <MediaResourceTable
      key={section}
      rowHeight={section === 'obs' ? 32 : grid ? 104 : 56}
      folders={local ? props.folders : noFolders}
      pictureOnly={vj} assets={local ? assets : noAssets}
      view={local && grid ? 'grid' : 'list'}
      emptyMessage={query ? '没有找到匹配的素材，试试其他名称' : section === 'obs' ? props.obsStatus === 'connected' ? 'OBS 中暂无场景' : '连接 OBS 后，可在这里选择场景' : filter === 'audio' ? '点导入或拖入音频文件' : filter === 'folder' ? '点新建文件夹来整理素材' : '点导入，或把素材拖到这里'}
      availability={props.assetAvailability}
      projectPath={props.projectPath}
      query={query}
      filter={local ? filter : 'all'}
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
      onAddAssetToTimeline={id => props.onAddAssetToTimeline(id, vj ? 'picture' : 'cursor')}
      onRenameAsset={(assetId, name) => { props.onRenameAsset(assetId, name); setRenameTarget(null); }}
      onRenameFolder={(folderId, name) => { props.onRenameFolder(folderId, name); setRenameTarget(null); }}
      onCancelRename={() => setRenameTarget(null)}
      onContextMenu={(target, x, y) => setContext({ target, x, y })}
      onSelectObsResource={props.onSelectObsResource}
      onAddObsResource={props.onAddObsResource}
    />
    {publishError ? <p role="alert" className="device-error">{publishError}</p> : null}
    {context ? <ResourceContextMenu
      {...context}
      sort={sort}
      activeFolderId={selectedFolderId}
      folders={props.folders}
      canCreateObsSource={props.obsStatus === 'connected' && (props.inventory?.scenes.length ?? 0) > 0} availableObsInputKinds={props.inventory?.availableInputKinds} onCreateObsSource={(kind) => runAndClose(() => setSourceKind(kind))}
      onImport={requestImport}
      onCreateFolder={(parentId) => runAndClose(() => setNewFolderParentId(parentId))}
      missing={context.target.kind === 'asset' && props.assetAvailability?.[context.target.asset.id]?.fileAvailable === false}
      replaceCount={props.replaceCount ?? 0}
      onAddVj={id => runAndClose(() => props.onAddAssetToTimeline(id, 'picture'))}
      onInsert={(assetId, mode) => runAndClose(() => props.onAddAssetToTimeline(assetId, mode))}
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
    </aside>}
  </>;
  return <div className="editor-resource-sidebar">{props.section === 'vj' ?
      <VjResourcePanel inventory={props.inventory} obsStatus={props.obsStatus} scenes={obsVisuals} onRefresh={props.onRefreshObs}
        matrix={{ assets: props.assets, projectPath: props.projectPath, preview: props.onSelectAsset, missing: id => props.assetAvailability?.[id]?.fileAvailable === false }}
        workspace={props.vjWorkspace} asset={props.assets.find(asset => asset.id === props.selectedAssetId) ?? null}
        assetMissing={Boolean(props.selectedAssetId && props.assetAvailability?.[props.selectedAssetId]?.fileAvailable === false)}
        addMaterial={props.onAddVjMaterial} onAddScene={props.onAddObsResource} hasProgram={props.hasProgram} midiTrigger={props.midiTrigger}>{browser}</VjResourcePanel> : browser}
  </div>;
}

function NewFolderEditor(props: { parentName: string; onCommit: (name: string) => void; onCancel: () => void }): JSX.Element {
  const [name, setName] = useState('新建文件夹');
  return <form className="new-folder-editor" onSubmit={(event) => { event.preventDefault(); props.onCommit(name); }}>
    <FolderPlus /><span><small>位置：{props.parentName}</small><input autoFocus value={name} onChange={(event) => setName(event.currentTarget.value)} /></span>
    <button type="submit">确定</button><button type="button" onClick={props.onCancel}>取消</button>
  </form>;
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
