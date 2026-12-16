import { includesPixelDesk } from '@tb/core/link';
import { lazy, Suspense } from 'react';
import { createPortal } from 'react-dom';
import { type PixelDeskView, PixelDeskSelector } from './components/PixelDeskSelector';
import { Button } from './ui';
import { SettingsDocumentContext } from './components/SettingsDocumentContext';
import { useAudioDeskMode } from './components/AudioDesk';
import { AppTopbar } from './components/AppTopbar';
import { TitlebarSaveHost } from './components/TitlebarSave';
import { SettingsSaves, useSettingsExit } from './useSettingsExit';
import { toUserErrorMessage } from '@tb/core/link';
import { useMa2ReadStore } from './stores/ma2-read-store';
import { useDocumentShortcuts } from './useDocumentShortcuts';
import { useMidiPortMonitor } from './useMidiPortMonitor';
import { initializeStartupDevices } from './startup-obs-connection';
import { subscribeObsSceneSync } from './obs-scene-sync';
import { TitlebarStatus } from './components/TitlebarStatus';
import { RendererErrorBoundary } from './components/RendererErrorBoundary';
import { ProjectDialog } from './components/ProjectDialog';
import { startTransition, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AudioLines,
  LampCeiling,
  MonitorPlay,
  Grid3X3,
  Lightbulb,
  ListMusic,
  Settings,
  SlidersHorizontal,
  X
} from 'lucide-react';
import type { SettingsCategory, SettingsLocation } from './components/settings-navigation';
import { useSettingsLocation } from './useSettingsLocation';
import { SettingsNavigation, UpdateDot } from './components/SettingsNavigation';
import { usePendingUpdate } from './view-models/update-availability';
import { StandaloneLightingWorkspace } from './components/StandaloneLightingWorkspace';
import type { ResourceSection } from './components/ResourceLibrary';
import { CueWorkspace } from './components/CueWorkspace';
import { IntegrationWorkspace } from './components/IntegrationWorkspace';
import { useAppearanceTheme } from './components/AppearanceControl';
import { useDisplayPreferences } from './stores/display-preferences-store';
import { ProjectWorkspace } from './components/ProjectWorkspace';
import { LinkRuntimeCoordinator } from './runtime/link-runtime-coordinator';
import { selectCanRedo, selectCanUndo, useDocumentStore, useHistoryWait } from './stores/document-store';
import { useShowGate } from './stores/show-state-store';
import { useIntegrationStore } from './stores/integration-store';
import { useRuntimeStore } from './stores/runtime-store';
import { linkDesktopViewModel } from './view-models/link-desktop-view-model';
import { useProjectPersistence } from './useProjectPersistence';
import { useRecoveryCopyWriter } from './recovery-copy-writer';
import { confirmReplaceDocument, showOpenedProject, useDocumentCommands, useDocumentStateReport } from './project-document';
import { useP1AutoFollow } from './useP1AutoFollow';
import { Ma2TimelineProperties } from './components/Ma2TimelineProperties';
import { P1OrphanNotice } from './components/P1OrphanNotice';
import { p1FollowClient, setMainErrorsShown } from './stores/p1-follow-store';
import { useInternalPlayer } from './useInternalPlayer';
import { useMa2Sync } from './runtime/use-ma2-sync';
import { useConsoleFollow } from './runtime/use-console-follow';
import { useStatusSources } from './runtime/use-status-sources';
import { useShowStateMirror } from './runtime/use-show-state-mirror';
import { useMa2SyncStore } from './stores/ma2-sync-store';
import { useMediaAudioPreparation } from './runtime/use-media-audio-preparation';
import { useLicenseReminders } from './useLicenseReminders';
import { TaskSidebarProgress } from './components/TaskSidebarProgress';
import { type MtcConflict, useAppNotices } from './useAppNotices';
import { showMainProcessErrors } from './notice-text';
import { useKeyOverlay, useKeyRouter, usePageScope } from './keys/useKeyCommands';

const LightingDesk = lazy(() => import('./components/LightingDesk'));

type Page = 'desk' | 'project' | 'cues' | 'lighting' | 'stage' | 'pixel';
type NavigationItem = { id: Page; label: string; caption: string; icon: typeof ListMusic };

const NAVIGATION: NavigationItem[] = [
  { id: 'project', label: '节目单', caption: '安排节目与素材', icon: ListMusic },
  { id: 'cues', label: '编辑器', caption: '编排画面与动作', icon: SlidersHorizontal },
  { id: 'lighting', label: '灯光工作台', caption: '音频分段与灯光编排', icon: Lightbulb },
  { id: 'stage', label: 'VJ', caption: '编排画面与大屏输出', icon: MonitorPlay },
  ...(includesPixelDesk ? [{ id: 'pixel' as const, label: '灯箱', caption: '编排节目灯效', icon: Grid3X3 }] : []),
  { id: 'desk', label: '软件控台', caption: '配灯、场景和舞台预演', icon: LampCeiling }
];

export function LinkApp(): JSX.Element {
  useAppearanceTheme();
  const [syncHost, setSyncHost] = useState<HTMLDivElement | null>(null); const [connectHost, setConnectHost] = useState<HTMLDivElement | null>(null); const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null);
  const [saveHost, setSaveHost] = useState<HTMLDivElement | null>(null);
  const [editorSidebarHost, setEditorSidebarHost] = useState<HTMLDivElement | null>(null);
  const [playlistHost, setPlaylistHost] = useState<HTMLDivElement | null>(null);
  const [page, setPage] = useState<Page>(() => window.location.hash === '#lighting-effects' ? 'lighting' : 'project');
  const [coordinator, setCoordinator] = useState<LinkRuntimeCoordinator | null>(null);
  const { notices, setNotices, notify } = useAppNotices();
  const { active: audioActive, open: openAudio, render: renderAudio, navigate } = useAudioDeskMode(notify);
  const [repair, setRepair] = useState<MtcConflict | null>(null);
  const [licenseNotices, dismissLicenseNotice] = useLicenseReminders();
  const { newProjectOpen, setNewProjectOpen, newProjectName, setNewProjectName } = useNewProjectDialog();
  const [newProjectError, setNewProjectError] = useState<string | null>(null);
  const [pixelView, setPixelView] = useState<PixelDeskView>('mix');
  const [resourceSection, setResourceSection] = useState<ResourceSection>('local');
  const [settingsCategory, setSettingsCategory] = useState<SettingsCategory>('obs');
  const [settingsOpen, setSettingsOpen] = useState(false); const [settingsLocation, setSettingsLocation] = useState<SettingsLocation | null>(null);
  const settingsLocator = useSettingsLocation(settingsLocation, settingsOpen, settingsCategory);
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const openLighting = useMa2ReadStore(state => state.openWorkspace);
  const coordinatorDocumentIdRef = useRef<number | null>(null);
  const project = useDocumentStore((state) => state.project);
  const projectPath = useDocumentStore((state) => state.path);
  const documentId = useDocumentStore((state) => state.documentId);
  const documentError = useDocumentStore((state) => state.error);
  const obs = useIntegrationStore((state) => state.obs);
  const processes = useIntegrationStore((state) => state.processes);
  const integrationInitialized = useIntegrationStore((state) => state.initialized);
  const runtimeState = useRuntimeStore((state) => state.state);
  const [playbackProject, setPlaybackProject] = useState(project);
  const [independentDocument, setIndependentDocument] = useState<number | null>(() => window.location.hash === '#lighting-effects' && !project?.rundown.length ? documentId : null);
  const standaloneOpen = page === 'lighting' && !connectionsOpen && independentDocument === documentId;
  const openIndependent = () => { setIndependentDocument(documentId); setPage('lighting'); };
  const internalPlayer = useInternalPlayer(coordinator, integrationInitialized, playbackProject, !standaloneOpen && !audioActive);
  // P1 follow locks editing while it runs. 联动台播放 does not (0.5.9 S8a): a held song plays on as it started, the edits it
  // cannot take wait in the document store (showGate song.audio.edit, song.remove), and the order, another project and
  // save-as wait for 停止 where they are offered.
  const editingLocked = project?.playbackSource !== 'internal' && (internalPlayer.state.status === 'preparing' || ['preflight', 'armed', 'running', 'timecodeLost', 'paused', 'error', 'stopping'].includes(runtimeState));
  const previewPlaying = useMa2SyncStore(state => state.previewPlaying);
  const playbackLocked = editingLocked || previewPlaying || ['preparing', 'playing', 'paused'].includes(internalPlayer.state.status);
  const locks = useDocumentLocks(editingLocked || previewPlaying, playbackLocked);
  useEffect(() => { if (!playbackLocked) setPlaybackProject(project); }, [playbackLocked, project]);
  // The window's one key listener (keys/key-router.ts). While the connection and settings page is open, the window's
  // playback keys wait and Escape there only closes the page (0.5.9; useKeyOverlay below).
  useKeyRouter();
  usePageScope(page === 'desk' ? 'lighting' : page === 'stage' || page === 'pixel' ? 'cues' : page);

  const midiMonitor = useDesktopIntegrationEvents(notify); useEffect(() => { try { useDisplayPreferences.getState().load(); } catch (error) { notify(`显示设置读取失败：${String(error)}`, 'error'); } }, [notify]);
  useMa2Sync(notify);
  useConsoleFollow(internalPlayer, internalPlayer.pictureProject); useStatusSources(page === 'lighting' || page === 'desk'); useShowStateMirror(notify);
  useProjectPersistence(notify); useRecoveryCopyWriter(); useMediaAudioPreparation(playbackLocked, notify);

  useDocumentStateReport(notify);

  // Only 联动台播放's: the main process knows of its own P1 follow (0.5.9 P4).
  useRuntimeCloseProtection(project?.playbackSource !== 'internal' ? 'idle' : internalPlayer.state.status === 'preparing' ? 'preflight' : runtimeState, notify);

  useDocumentErrorNotification(documentError, notify);
  useUpdateAvailableNotice(notify);

  useEffect(() => {
    if (editingLocked && project?.playbackSource !== 'internal' && (page === 'cues' || page === 'pixel')) setPage('project');
  }, [editingLocked, page, project?.playbackSource]);

  useEffect(() => {
    if (!playbackProject) {
      coordinatorDocumentIdRef.current = null;
      setCoordinator(null);
      useRuntimeStore.getState().reset();
      return;
    }
    const currentItemId = coordinatorDocumentIdRef.current === documentId
      ? useRuntimeStore.getState().currentItemId
      : null;
    coordinatorDocumentIdRef.current = documentId;
    const next = new LinkRuntimeCoordinator(playbackProject, projectPath);
    // The song chosen stays chosen while it is still in the project (under P1 the follow writes it while it follows one).
    if (!currentItemId || !playbackProject.rundown.some((item) => item.id === currentItemId && item.enabled)) useRuntimeStore.getState().setState({ currentItemId: null, currentCueId: null, nextCueId: null });
    setCoordinator(next);
    return () => next.dispose();
  }, [documentId, playbackProject, projectPath]);

  // The main process follows P1 (0.5.9 P4): this page shows its state, a follow that outlived a reload included.
  useEffect(() => p1FollowClient().connect(), []);
  useP1AutoFollow(playbackProject, projectPath, integrationInitialized, notify);

  const createProject = async (): Promise<void> => {
    setNewProjectError(null);
    try {
      const replaced = await confirmReplaceDocument('new');
      if (!replaced) return;
      const next = await linkDesktopViewModel.createProject(newProjectName);
      useDocumentStore.getState().setProject(next, null);
      await replaced();
      setNewProjectOpen(false); setPage('project');
    } catch (error) {
      setNewProjectError(`无法创建工程：${error instanceof Error ? error.message : String(error)}。请检查保存位置后重试。`);
      notify(error instanceof Error ? error.message : String(error), 'error');
    }
  };

  const beginCreateProject = (): void => {
    setNewProjectError(null);
    setNewProjectOpen(true);
  };

  const openProject = async (): Promise<void> => {
    try {
      const result = await linkDesktopViewModel.pickOpenProject();
      if (!result) return;
      const replaced = await confirmReplaceDocument('open');
      if (!replaced) return;
      const detail = await showOpenedProject(result);
      await replaced();
      notify(`已打开：${result.project.name}${detail ? `；${detail}` : ''}`);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error), 'error');
    }
  };

  const { save: saveProject, saveAs: saveProjectAs, revert: revertProject } = useDocumentCommands(notify);


  const controlWindow = (action: 'minimize' | 'toggleMaximize' | 'close'): void => {
    void linkDesktopViewModel.controlWindow(action).catch((error: unknown) => {
      notify(error instanceof Error ? error.message : String(error), 'error');
    });
  };

  const openSettings = useCallback(() => navigate(() => { setConnectionsOpen(true); setSettingsOpen(true); }), [navigate]);

  const { forms, saving, leaveSettings } = useSettingsExit(() => {
    setSettingsLocation(null); setSettingsOpen(false); setConnectionsOpen(false);
  }, section => { setSettingsLocation(null); setSettingsCategory(section); });
  const closeSettings = useCallback((): void => void leaveSettings(), [leaveSettings]);
  // Escape closes the settings page, or the connection page. On a
  // drop-down list of the settings page it is left to the list.
  const connectionsPanel = useRef<HTMLElement>(null);
  useLayoutEffect(() => { if (connectionsPanel.current) connectionsPanel.current.inert = saving; }, [saving]);
  const closePage = (): void => { if (!settingsOpen) setConnectionsOpen(false); else if (!(document.activeElement instanceof HTMLSelectElement)) closeSettings(); };
  useKeyOverlay(connectionsOpen, { close: closePage, panel: connectionsPanel, blocks: true });

  useEffect(() => {
    if (!openLighting) return;
    useMa2ReadStore.setState({ openWorkspace: false });
    navigate(() => void leaveSettings(() => { setIndependentDocument(null); setPage('lighting'); }));
  }, [openLighting, leaveSettings, navigate]);
  useDocumentShortcuts(locks.historyLocked, locks.saveAsLocked, saveProject, saveProjectAs, !standaloneOpen && !audioActive);
  const documentActions = {
    ...locks.history,
    historyDisabled: false,
    // Saving keeps the path, so it stays available while playing; Save As and revert do not.
    disabled: !project,
    onUndo: () => useDocumentStore.getState().undo(),
    onRedo: () => useDocumentStore.getState().redo(), onSave: () => void saveProject()
  };
  const fileCommands = { replaceDisabled: locks.replaceLocked || !project, openDisabled: locks.replaceLocked, onSaveAs: () => void saveProjectAs(), onRevert: () => void revertProject() };
  const pageContent = <>{includesPixelDesk && page === 'pixel' && !connectionsOpen && toolbarHost && createPortal(<PixelDeskSelector value={pixelView} change={setPixelView} />, toolbarHost)}<div className="workspace-page" hidden={page !== 'project' || connectionsOpen}>
    {renderAudio(editorSidebarHost, toolbarHost)}<div className="project-programs" hidden={audioActive}><ProjectWorkspace toolbarHost={page === 'project' && !connectionsOpen && !audioActive ? toolbarHost : null} playlistHost={playlistHost} onOpenLighting={openIndependent} onCreate={beginCreateProject} onOpen={() => void openProject()} onImportSongs={() => { setSettingsCategory('songs'); setSettingsLocation({ category: 'songs' }); openSettings(); }} player={internalPlayer} editingLocked={editingLocked} coordinator={coordinator} notify={notify} onOpenCueEditor={() => setPage('cues')} documentActions={documentActions} fileCommands={fileCommands} /></div></div>{standaloneOpen ? <StandaloneLightingWorkspace sidebar={editorSidebarHost} toolbar={toolbarHost} notify={notify}
      /> : page !== 'project' && !connectionsOpen ? <CueWorkspace softwareDesk={page === 'desk' ? <Suspense fallback="正在打开软件控台"><LightingDesk key={documentId} editingLocked={editingLocked} player={internalPlayer} sidebar={editorSidebarHost} create={beginCreateProject} open={() => void openProject()} write={() => void saveProject()} notify={notify} /></Suspense> : null} pixelView={pixelView} resourceMenu={{ section: resourceSection, select: setResourceSection, openPixel: () => { setPixelView('edit'); setPage('pixel'); }, openOutput: () => { setSettingsCategory('pixel'); setSettingsLocation({ category: 'pixel' }); openSettings(); } }} onIndependent={openIndependent} onOpenProject={() => void openProject()} onShowProject={() => setPage('project')} syncHost={syncHost} key={page === 'pixel' ? 'cues' : page === 'desk' ? 'lighting' : page} workspace={page === 'cues' ? 'visual' : page === 'desk' ? 'lighting' : page} player={internalPlayer} playbackProject={internalPlayer.pictureProject} sidebarHost={editorSidebarHost} toolbarHost={page === 'desk' ? null : toolbarHost} coordinator={coordinator} notify={notify} documentActions={documentActions} /> : null}
  </>;

  return <RendererErrorBoundary><SettingsSaves.Provider value={forms}><TitlebarSaveHost.Provider value={saveHost}>
    <div className="app-shell" data-workspace={connectionsOpen ? 'settings' : page} data-native-lamp={!connectionsOpen && page === 'pixel' && (pixelView === 'qlc' || pixelView === 'original')}>
      <a className="skip-link" href="#workspace-content">跳到工作区</a>
      <AppTopbar documentContext={connectionsOpen && <SettingsDocumentContext notify={notify} editingLocked={editingLocked} openDisabled={locks.replaceLocked} onOpen={() => void leaveSettings(() => void openProject())} />} saveHostRef={setSaveHost} status={<TitlebarStatus player={internalPlayer} onSettings={(category, focus) => { setSettingsCategory(category); setSettingsLocation({ category, ...(focus ? { focus } : {}) }); openSettings(); }} />} connectHostRef={setConnectHost} toolbarHostRef={setToolbarHost} onWindowAction={controlWindow} />
      <AppSidebar editorHostRef={setEditorSidebarHost} syncHostRef={setSyncHost} playlistHostRef={setPlaylistHost} settingsCategory={settingsCategory} onSettingsCategoryChange={category => { setSettingsLocation(null); setSettingsCategory(category); }}
        page={page} audioActive={audioActive} onAudio={() => void leaveSettings(() => openAudio(() => setPage('project')))} internal={project?.playbackSource === 'internal'} editingLocked={editingLocked}
        obsState={obs.status} p1State={processes.p1.status} runtimeState={runtimeState} settingsOpen={connectionsOpen} onPageChange={next => navigate(() => void leaveSettings(() => startTransition(() => { if (next === 'lighting') setIndependentDocument(null); setPage(next); })))} onSettings={openSettings}
        notify={notify}
      />
      <section className={`app-workspace${connectionsOpen ? ' settings-workspace' : ''}`}>
        <main className="app-main" id="workspace-content" tabIndex={-1} aria-label={connectionsOpen ? '设置' : NAVIGATION.find(item => item.id === page)?.label}>
          <div className="content-scroll">{pageContent}<section ref={connectionsPanel} hidden={!connectionsOpen} className="connections-dialog" role="dialog" aria-modal="false" aria-label={settingsOpen ? '设置' : '连接与设备'}><div className="connections-content" ref={settingsLocator.ref}><IntegrationWorkspace quickConnectHost={connectHost} midiMonitor={midiMonitor} category={settingsCategory} onCategoryChange={category => { setSettingsLocation(null); setSettingsCategory(category); }} coordinator={coordinator} notify={notify} settingsOpen={connectionsOpen && settingsOpen} onSettingsOpen={openSettings} onCreate={() => void leaveSettings(beginCreateProject)} onOpen={() => void leaveSettings(() => void openProject())} /></div></section>
      {repair && project && repair.documentId === documentId ? <Ma2TimelineProperties key={repair.targets.join('-')} project={project} targets={repair.targets}
        onClose={() => setRepair(null)} onSaved={(message, warning) => {
          setNotices(old => old.filter(notice => !notice.conflict || notice.conflict.documentId !== documentId || !notice.conflict.targets.every(number => repair.targets.includes(number))));
          setRepair(null); notify(message); if (warning) notify(warning, 'error');
        }} /> : null}
      <div className="toast-stack" role="region" aria-label="通知"><div role="status" aria-live="polite">{licenseNotices.map((message, index) => <div className="toast info" key={`license-${index}`}><span>{message}</span><button aria-label="关闭授权提醒" onClick={() => dismissLicenseNotice(index)}><X aria-hidden="true" /></button></div>)}{notices.filter(notice => notice.tone === 'info').map((notice) => <div className="toast info" key={notice.id}><span>{notice.message}</span><button aria-label="关闭通知" onClick={() => setNotices((current) => current.filter((item) => item.id !== notice.id))}><X aria-hidden="true" /></button></div>)}</div><P1OrphanNotice notify={notify} /><div role="alert">{notices.filter(notice => notice.tone === 'error' && (!notice.conflict || notice.conflict.documentId === documentId)).map((notice) => <div className="toast error" key={notice.id}><div className="toast-error-copy"><span>{notice.message}</span>{notice.conflict ? <Button variant="secondary" size="sm" onClick={() => setRepair(notice.conflict ?? null)}>修改 MTC</Button> : null}</div><button aria-label="关闭错误通知" onClick={() => setNotices((current) => current.filter((item) => item.id !== notice.id))}><X aria-hidden="true" /></button></div>)}</div></div></div>
        </main>
      </section>

      {newProjectOpen ? <ProjectDialog name={newProjectName} error={newProjectError} onNameChange={setNewProjectName} onClose={() => setNewProjectOpen(false)} onCreate={() => void createProject()} /> : null}
    </div>
  </TitlebarSaveHost.Provider></SettingsSaves.Provider></RendererErrorBoundary>;
}

function AppSidebar({ editorHostRef, syncHostRef, settingsCategory, onSettingsCategoryChange, playlistHostRef, page, audioActive, onAudio, internal, editingLocked, settingsOpen, onPageChange, onSettings, notify }: {
  editorHostRef: (element: HTMLDivElement | null) => void;
  /** The lighting workbench puts its console sync controls here, under its own menu. */
  syncHostRef: (element: HTMLDivElement | null) => void;
  settingsCategory: SettingsCategory;
  onSettingsCategoryChange: (category: SettingsCategory) => void;
  playlistHostRef: (element: HTMLDivElement | null) => void;
  page: Page;
  audioActive: boolean;
  onAudio: () => void;
  internal: boolean;
  editingLocked: boolean;
  obsState: string;
  p1State: string;
  runtimeState: string;
  settingsOpen: boolean;
  onPageChange: (page: Page) => void;
  onSettings: () => void;
  notify: (message: string, tone?: 'info' | 'error') => void;
}): JSX.Element {
  const pendingUpdate = usePendingUpdate();
  return <aside className="app-sidebar">
    <nav className="main-nav workspace-navigation" aria-label="主要工作区">{NAVIGATION.map((item) => {
      const Icon = item.icon;
      const disabled = editingLocked && !internal && (item.id === 'cues' || item.id === 'pixel');
      const active = !settingsOpen && !audioActive && page === item.id;
      return <button key={item.id} title={`${item.label} · ${disabled ? '已锁定' : item.caption}`} disabled={disabled} aria-current={active ? 'page' : undefined} className={active ? 'active' : ''} onClick={() => onPageChange(item.id)}><Icon aria-hidden="true" /><span><strong>{item.label}</strong></span></button>;
    })}<button type="button" aria-pressed={audioActive} className={audioActive ? 'active' : ''} onClick={onAudio} title="独立播放 · 演出音频和录音"><AudioLines aria-hidden="true"/><span><strong>独立播放</strong></span></button><button className={settingsOpen ? 'active' : ''} aria-current={settingsOpen ? 'page' : undefined} onClick={onSettings}><Settings aria-hidden="true" /><span><strong>设置</strong></span>{pendingUpdate ? <UpdateDot version={pendingUpdate} /> : null}</button></nav>
    <div className="sidebar-context">
      <div className="sidebar-playlists" hidden={settingsOpen || audioActive || page !== 'project'} ref={playlistHostRef} />
      <div className="sidebar-editor" hidden={settingsOpen || (page === 'project' && !audioActive)} ref={editorHostRef} />
      <div className="sidebar-sync" hidden={settingsOpen || page !== 'lighting'} ref={syncHostRef} />
      {settingsOpen ? <SettingsNavigation selected={settingsCategory} onSelect={onSettingsCategoryChange} /> : null}
      <TaskSidebarProgress notify={notify}/>
    </div>
  </aside>;
}

function useRuntimeCloseProtection(
  runtimeState: ReturnType<typeof useRuntimeStore.getState>['state'],
  notify: (message: string, tone?: 'info' | 'error') => void
): void {
  useEffect(() => {
    void linkDesktopViewModel.setRuntimeActive(runtimeState !== 'idle')
      .catch((error: unknown) => notify(`更新防误关窗口设置失败：${error instanceof Error ? error.message : String(error)}`, 'error'));
  }, [notify, runtimeState]);
}

function useDesktopIntegrationEvents(notify: (message: string, tone?: 'info' | 'error', key?: string, written?: boolean) => void): ReturnType<typeof useMidiPortMonitor> {
  const midiMonitor = useMidiPortMonitor(notify);
  useEffect(() => {
    let cancelled = false;
    const reportLogFailure = (error: unknown): void => {
      if (!cancelled) notify(`设备状态日志写入失败：${error instanceof Error ? error.message : String(error)}`, 'error');
    };
    const unsubscribeInventory = subscribeObsSceneSync(notify);
    // The main process logs OBS connection changes.
    const unsubscribeObs = linkDesktopViewModel.onObsStatus((snapshot) => { useIntegrationStore.getState().setObs(snapshot); });
    const unsubscribeProcess = linkDesktopViewModel.onProcessStatus((snapshot) => {
      useIntegrationStore.getState().setProcess(snapshot);
      const project = useDocumentStore.getState().project;
      void linkDesktopViewModel.recordLog({
        level: snapshot.status === 'error' ? 'error' : 'info',
        category: 'device',
        message: `${snapshot.id} 进程：${snapshot.status}`,
        ...(project ? { projectId: project.projectId } : {}),
        device: snapshot.id,
        details: {
          status: snapshot.status,
          pid: snapshot.pid,
          processName: snapshot.processName,
          executablePath: snapshot.executablePath,
          startTime: snapshot.startTime,
          fileVersion: snapshot.fileVersion,
          owned: snapshot.owned,
          error: snapshot.error
        }
      }).catch(reportLogFailure);
    });
    // Written for the operator in main (main-process-errors.ts): shown as it is. Subscribed before the state below loads:
    // the program opens only after that (useInternalPlayer waits for it), and main takes the open as the sign that red
    // text reaches this window.
    const unsubscribeMainErrors = showMainProcessErrors(listener => linkDesktopViewModel.onMainProcessError(listener), notify);
    // A P1 follow starts only once its red text reaches this page (p1-follow-client.ts).
    setMainErrorsShown(true);
    void loadDesktopIntegrationState(() => cancelled, notify);
    return () => {
      cancelled = true;
      unsubscribeInventory();
      unsubscribeObs();
      unsubscribeProcess();
      unsubscribeMainErrors(); setMainErrorsShown(false);
    };
  }, [notify]);
  return midiMonitor;
}

async function loadDesktopIntegrationState(
  isCancelled: () => boolean,
  notify: (message: string, tone?: 'info' | 'error') => void
): Promise<void> {
  useIntegrationStore.getState().setInitialized(false); useIntegrationStore.getState().setError(null);
  try {
    const [appInfo, profile, securityAvailable, obsSnapshot] = await Promise.all([
      linkDesktopViewModel.getAppInfo(),
      linkDesktopViewModel.loadIntegrationProfile(),
      linkDesktopViewModel.getSecurityAvailability(),
      linkDesktopViewModel.getObsSnapshot()
    ]);
    if (isCancelled()) return;
    useIntegrationStore.getState().setAppInfo(appInfo);
    useIntegrationStore.getState().setProfile(profile);
    useIntegrationStore.getState().setSecurityAvailable(securityAvailable);
    useIntegrationStore.getState().setObs(obsSnapshot);
    useIntegrationStore.getState().setInitialized(true);
    initializeStartupDevices(profile, securityAvailable, useIntegrationStore.getState().obs, isCancelled);
  } catch (error) {
    if (!isCancelled()) {
      const message = `桌面集成初始化失败：${toUserErrorMessage(error)}`;
      useIntegrationStore.getState().setError(message); notify(message, 'error');
      void linkDesktopViewModel.recordLog({ level: 'error', category: 'device', message }).catch(console.error);
    }
  } finally {
    if (!isCancelled()) useIntegrationStore.getState().setInitialized(true);
  }
}

/** The main process checks once after startup; each new version is announced once per session. */
function useUpdateAvailableNotice(notify: (message: string, tone?: 'info' | 'error', key?: string) => void): void {
  useEffect(() => {
    const announced = new Set<string>();
    return window.tbLink.onUpdateStatus(status => {
      if (status.phase !== 'available' || !status.availableVersion || announced.has(status.availableVersion)) return;
      announced.add(status.availableVersion);
      notify(`有新版本 ${status.availableVersion}，可在「设置 › 外观与更新 › 软件更新」中查看`, 'info', 'update-available');
    });
  }, [notify]);
}

/**
 * What the document commands wait for (0.5.9 S8a). Undo and redo wait only while P1 follow runs or the editor previews
 * (`historyLocked`: only lighting steps then); in 联动台播放 a step the song on stage cannot take waits with its reason
 * (useHistoryWait), the rest runs. Another project, revert and save-as wait for 停止 (showGate document.replace,
 * document.saveAs).
 */
function useDocumentLocks(historyLocked: boolean, playbackLocked: boolean) {
  const canUndo = useDocumentStore(selectCanUndo), canRedo = useDocumentStore(selectCanRedo);
  const lightingUndo = useDocumentStore(state => state.past.at(-1)?.command.scope === 'lighting');
  const lightingRedo = useDocumentStore(state => state.future.at(-1)?.command.scope === 'lighting');
  const undoWait = useHistoryWait('undo'), redoWait = useHistoryWait('redo');
  const replaceGate = useShowGate('document.replace'), saveAsGate = useShowGate('document.saveAs');
  return {
    historyLocked, saveAsLocked: playbackLocked || saveAsGate.kind === 'wait',
    replaceLocked: playbackLocked || replaceGate.kind === 'wait' || saveAsGate.kind === 'wait',
    history: { canUndo: canUndo && (!historyLocked || lightingUndo) && undoWait === null, canRedo: canRedo && (!historyLocked || lightingRedo) && redoWait === null, undoWait, redoWait }
  };
}

function useDocumentErrorNotification(
  documentError: string | null,
  notify: (message: string, tone?: 'info' | 'error') => void
): void {
  useEffect(() => {
    if (!documentError) return;
    notify(documentError, 'error');
    useDocumentStore.getState().clearError();
  }, [documentError, notify]);
}

function useNewProjectDialog() {
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('新建团播工程');
  return { newProjectOpen, setNewProjectOpen, newProjectName, setNewProjectName };
}
