import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

let script = '';
let styles = '';
test.beforeAll(async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import React, { useState } from 'react';
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import './src/renderer/src/link/ma2-sequence-preview.css';
      import './src/renderer/src/link/components/lighting-page.css';
      import { createRoot } from 'react-dom/client';
      import { createEmptyLinkProject, createLightingDocument, lightingTrackSchema, parseLinkProject } from '@tb/schema';
      import { emptyInternalPlayerState, reconcileMa2ReadState, setItemPlaybackCommand } from '@tb/core/link';
      import { useDocumentStore } from './src/renderer/src/link/stores/document-store';
      import { useEditorTransport } from './src/renderer/src/link/components/useEditorTransport';
      import { useLightingDocument } from './src/renderer/src/link/components/useCueWorkspaceSetup';
      import { LightingLanes } from './src/renderer/src/link/components/LightingTimeline';
      import { Ma2SequencePreview } from './src/renderer/src/link/components/Ma2SequencePreview';
      import { Ma2CachedBrowser } from './src/renderer/src/link/components/Ma2CachedBrowser';
      import { useSelectedProgram } from './src/renderer/src/link/useSelectedProgram';
      import { Ma2PendingChanges } from './src/renderer/src/link/components/Ma2PendingChanges';
      import { ma2SongSyncSettings } from './src/renderer/src/link/runtime/ma2-song-sync';
      import { useMa2RealtimePreference } from './src/renderer/src/link/runtime/ma2-realtime-preference';
      import { linkDesktopViewModel } from './src/renderer/src/link/view-models/link-desktop-view-model';
      import { useMa2ModeStore } from './src/renderer/src/link/stores/ma2-mode-store';
      import { useMa2NetworkStatusStore } from './src/renderer/src/link/stores/ma2-network-status-store';
      import { useMa2ReadStore } from './src/renderer/src/link/stores/ma2-read-store';
      import { useMa2SyncStore } from './src/renderer/src/link/stores/ma2-sync-store';
      const project = parseLinkProject({ ...createEmptyLinkProject('只有音乐和灯光'), playbackSource: 'internal',
        rundown: [{ id: 'song', title: '歌曲', referenceAudio: { assetId: 'audio', relativePath: 'song.wav', sha256: 'a'.repeat(64), durationMs: 10000 } }] });
      const lighting = createLightingDocument();
      lighting.tracks = [lightingTrackSchema.parse({ id: 'track', kind: 'ma2', name: '序列 7', color: '#ba8fff', group: '', muted: false, solo: false, locked: false, channel: 1, portProfileId: '', controller: 7, noteNames: {},
        clips: [{ id: 'clip', name: '控台灯光', start: 0, duration: 5000, timeLock: 'time', muted: false,
        events: [{ id: 'cue', kind: 'ma2', at: 1000, sequence: 7, cue: '1', executor: '1.101', label: '控台第一步', action: 'goto' }] }] })];
      const preview = { target: 7, name: '控台歌曲', readAt: '2026-11-14T00:00:00.000Z', document: lighting, sourceXml: '<MA><Timecode index="7"/></MA>', timeOriginMs: 60000,
        mappings: [{ eventId: 'cue', trackId: 'track', clipId: 'clip', path: 'Timecode:7/Track:0/SubTrack:0/Event:0', sequence: 7, cueIndex: 1, executor: '1.101' }], warnings: [], unconverted: [] };
      const catalog = { directory: { show: 'show', generation: '1', version: '3.3.4', entries: [{ target: 7, name: '控台歌曲' }] }, readAt: preview.readAt,
        entries: [{ target: 7, name: '控台歌曲', eventCount: 1, frameFormat: '30 FPS', slot: 'TC Slot 2', offset: '1800', events: [{ path: '0', time: '30', action: 'Goto', executor: '1.101', cue: '1', name: null }], error: null, warnings: [], preview }] };
      project.schemaVersion = 2; project.ma2ReadState = reconcileMa2ReadState(project, '192.0.2.1:30000', catalog);
      project.rundown.push({ ...project.rundown[0], id: 'second', title: '第二首歌' });
      useDocumentStore.setState({ project, path: 'C:/show/project.tblink' });
      localStorage.setItem('tblink.ma2-connection-method.v1', 'network');
      useMa2ModeStore.setState({ method: 'network' });
      useMa2NetworkStatusStore.setState({ status: { state: 'connected' } });
      useMa2RealtimePreference.setState({ enabled: false, once: null });
      window.timelineSyncState = (state) => {
        useMa2RealtimePreference.setState({ enabled: false, once: null, onceItemId: null });
        useMa2SyncStore.setState({ songs: { song: { sessionId: 'test', itemId: 'song', documentId: 0, name: '歌曲', settings: ma2SongSyncSettings(useDocumentStore.getState().project, 'song'), state, checkedAt: state === 'verified' ? Date.now() : undefined, writing: state === 'syncing', localEditedAt: state === 'pending' ? Date.now() : undefined, message: state === 'blocked' ? '控台读取失败' : state } } });
      };
      window.patchSyncSong = patch => useMa2SyncStore.setState(({ songs }) => ({ songs: { ...songs, song: { ...songs.song, ...patch } } }));
      window.syncSummaryFixture = (mode) => {
        const next = structuredClone(useDocumentStore.getState().project);
        const draft = createLightingDocument();
        draft.tracks = structuredClone(lighting.tracks);
        draft.tracks[0].clips[0].events = Array.from({ length: 18 }, (_, index) => ({ id: 'draft-' + index, kind: 'empty-cue', at: index * 100, label: 'Cue ' + index }));
        if (mode === 'planned') { draft.timelineDestination = { name: '新建空时间线', sequence: 9200, timecode: 9200, executor: '1000.108' }; draft.tracks[0].clips[0].events = []; }
        if (mode === 'showless') draft.consoleSong = { endpoint: '192.0.2.1:30000', show: 'Show', sequence: 9200, name: '第二首歌', executor: '1000.108', layout: null, baselineXml: '<MA/>', points: [] };
        next.rundown[1].lighting = draft;
        useDocumentStore.setState({ project: next });
        window.timelineSyncState('verified');
        useMa2SyncStore.setState({ session: { status: 'ready', message: '已连接' } });
        if (mode === 'showless') useMa2SyncStore.setState(state => ({ songs: { ...state.songs, second: { ...state.songs.song, itemId: 'second', name: '第二首歌', state: 'pending', message: '等待创建 Timecode' } } }));
      };
      linkDesktopViewModel.readProjectArchiveSettings = () => Promise.resolve({ enabled: false });
      linkDesktopViewModel.projectArchiveSettings = () => Promise.reject(new Error('存档目录不可用'));
      window.timelineDirectory = () => {
        const next = structuredClone(useDocumentStore.getState().project);
        next.ma2ReadState.catalog.songOffsets = [{ target: 248, offset: '450' }, { target: 247, offset: '450' }];
        next.ma2ReadState.catalog.directory.entries.push(...Array.from({ length: 149 }, (_, index) => ({ target: index + 100, name: '其他时间线 ' + index })));
        useDocumentStore.setState({ project: next });
      };
      window.consoleTimeline = preview;
      window.tbLink = { getMa2NetworkStatus: async () => ({ state: 'disconnected' }) };
      window.syncSettings = () => ma2SongSyncSettings(useDocumentStore.getState().project, 'song');
      const login = { state: 'connected', settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test', autoConnect: false }, passwordSaved: false, version: '3.3.4.3', error: null };
      window.pageReads = [];
      let mount;
      window.mountConsole = () => {
        const next = structuredClone(useDocumentStore.getState().project);
        next.ma2MaterialLibrary = { version: 1, source: next.ma2ReadState.source, library: {
          directory: catalog.directory, readAt: catalog.readAt, sequences: [], errors: []
        } };
        useDocumentStore.setState({ project: next });
        const status = { ...login, awaitingRead: true };
        useMa2NetworkStatusStore.setState({ status });
        window.tbLink.getMa2NetworkStatus = async () => status;
        window.tbLink.onMa2AuditionState = () => () => {};
        window.tbLink.controlMa2Audition = async () => ({ version: 1, revision: 0, phase: 'idle', targets: [] });
        window.tbLink.releaseMa2Live = async () => {};
        window.tbLink.chooseMa2ExecutorChannel = async () => {};
        window.tbLink.listMa2ExecutorPages = async () => { window.pageReads.push('目录'); throw new Error('执行器目录读取失败'); };
        window.tbLink.readMa2ExecutorChannel = async () => { window.pageReads.push('通道'); throw new Error('按键通道读取失败'); };
        window.tbLink.readMa2Catalog = async request => {
          if (!request.inventory || request.projectPath) throw new Error('错误的读取方式');
          return { ...catalog, readAt: new Date().toISOString(), entries: [] };
        };
        window.readyForPages = () => {
          window.tbLink.getMa2NetworkStatus = async () => login;
          useMa2NetworkStatusStore.setState({ status: login });
        };
        mount(true);
      };
      const calls = [];
      window.playerMessages = [];
      const call = (kind, position) => { calls.push({ kind, position }); return Promise.resolve(); };
      const player = { state: { ...emptyInternalPlayerState }, view: { readClock: () => ({ positionMs: 0 }), subscribeClock: () => () => {} },
        controller: { play: (id, position) => call('play', position), pause: () => call('pause'), resume: () => call('resume'), stop: () => call('stop') } };
      let failPreview;
      const coordinator = { previewEditor: () => new Promise((resolve, reject) => { failPreview = reject; }), cancelEditorPreview: () => {} };
      function Harness() {
        const [error, setError] = useState('');
        const [browserOpen, setBrowserOpen] = useState(false);
        const [material, showMaterial] = useState(false);
        mount = showMaterial;
        const requestedBrowser = useMa2ReadStore(state => state.browserOpen);
        const [selected] = useSelectedProgram(setError);
        const item = useDocumentStore(state => state.project.rundown.find(item => item.id === selected) ?? state.project.rundown[0]);
        const lights = useLightingDocument(item);
        const [state, setState] = useState(player.state);
        window.setPlayback = (status, notice, error = null) => setState({ ...player.state, itemId: 'song', status, notice, error });
        const transport = useEditorTransport({ ...player, state }, 'song', true, (message, tone) => {
          window.playerMessages.push({ message, tone });
          if (tone === 'error') setError(message);
        }, coordinator);
        if (material) return <div style={{height:'480px'}}><Ma2SequencePreview document={lighting} onUse={() => {}} onClose={() => {}}
          onBrowseLayout={() => {}} timelineOpen={browserOpen} onBrowseTimelines={() => setBrowserOpen(true)} onCloseTimelines={() => setBrowserOpen(false)} /></div>;
        return <><button onClick={() => transport.setPlayheadMs(2500)}>定位</button>
          <button onClick={() => transport.setPlaying(true)}>播放</button><button onClick={() => transport.setPlaying(false)}>暂停</button>
          <button onClick={transport.stop}>停止</button><button onClick={() => failPreview(new Error('OBS 没有连接'))}>画面失败</button>
          <div role="alert" data-playback={state.status}>{error}</div>
          <button onClick={() => useDocumentStore.getState().execute(setItemPlaybackCommand('song', { volume: 100, startMs: 0, endMs: 0, mtcOffsetMs: 60000, shortcut: '' }))}>修改起始码</button>
          <button onClick={() => useDocumentStore.getState().undo()}>撤销</button>
          <button onClick={() => setBrowserOpen(true)}>控台时间线</button>
          <output aria-label="当前歌曲">{item.title}</output>
          {browserOpen || requestedBrowser ? <div className="ma2-sequence-preview" style={{display:"flex",flexDirection:"column",height:"52vh",width:"83vw"}}><Ma2CachedBrowser playhead={transport.playhead} disabled={false} notify={setError} onClose={() => setBrowserOpen(false)} /></div> : null}
          <Ma2PendingChanges notify={setError} playback="已停止" mode="mtc" modeLocked={false} midiTrigger={{ state: "ready", value: "已连接", detail: "" }} lighting={lights} selectedEvent={undefined} />
          <LightingLanes document={lights} selectedClipId={null} onSelect={() => {}} onChange={() => {}} pixelsPerSecond={100} scrollLeft={0} viewportWidth={1000}
            playhead={transport.playhead} onSeek={transport.setPlayheadMs} timeAtClientX={x => x * 10} /></>;
      }
      window.transportCalls = () => calls;
      createRoot(document.getElementById('root')).render(<Harness />);
    ` },
    bundle: true, write: false, outfile: 'editor-test.js', platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/editor-test') },
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  script = result.outputFiles.find(file => file.path.endsWith('.js'))!.text;
  styles = result.outputFiles.find(file => file.path.endsWith('.css'))!.text;
});

test('首次改起始码配对：灯光时间线立即显示控台 Cue，撤销同时移除', async ({ page }) => {
  const cue = page.getByRole('button', { name: '灯光点 控台第一步', exact: true });
  await expect(cue).toHaveCount(0);
  await page.getByRole('button', { name: '修改起始码', exact: true }).click();
  await expect(cue).toBeVisible();
  await expect(cue).toHaveAttribute('title', /1\.000 秒/);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(cue).toHaveCount(0);
});

test('控台同步旁选择新歌位置：保存后所有同步入口使用同一页与起始编号', async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: '同步设置', exact: true }).click();
  await page.getByRole('button', { name: '写入位置', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '控台写入位置' });
  await dialog.getByLabel('默认创建按钮页').fill('2000');
  await dialog.getByLabel('起始序列编号').fill('8000');
  await dialog.getByRole('button', { name: '保存默认', exact: true }).click();
  await expect(dialog.getByRole('status')).toContainText('按钮第 2000 页');
  expect(await page.evaluate('window.syncSettings()')).toMatchObject({ executorPage: 2000, nextSequence: 8000 });
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await page.getByRole('button', { name: '同步设置', exact: true }).click();
  await page.getByRole('button', { name: '写入位置', exact: true }).click();
  await expect(dialog.getByLabel('默认创建按钮页')).toHaveValue('2000');
  await expect(dialog.getByLabel('起始序列编号')).toHaveValue('8000');
  await page.screenshot({ path: testInfo.outputPath('lighting-destination.png') });
});

test('同步当前节目时说明缺少的控台素材', async ({ page }) => {
  await page.getByRole('button', { name: '修改起始码', exact: true }).click();
  await page.getByRole('button', { name: '同步', exact: true }).click();
  const details = page.getByRole('dialog', { name: '同步状态详情' });
  await expect(details).toContainText('请先读取控台素材，再同步到控台');
  await expect(details).toContainText('已关闭存档，写入前不再备份。');
  await expect(details).not.toContainText('存档设置读取失败');
});

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => { throw error; });
  await page.route('http://127.0.0.1/editor-test', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.goto('http://127.0.0.1/editor-test');
  await page.addStyleTag({ content: styles });
  await page.addScriptTag({ content: script });
});

test('播放中编辑、暂停和重新定位不重复提示，同一设备故障只报一次，恢复后再次失败仍提示', async ({ page }) => {
  const alert = page.getByRole('alert');
  for (const status of ['playing', 'paused', 'preparing', 'playing']) {
    await page.evaluate(`window.setPlayback('${status}', ${status === 'preparing' ? 'null' : "'时间范围重叠'"})`);
    await expect(alert).toHaveAttribute('data-playback', status);
    if (status === 'playing') await page.getByRole('button', { name: '修改起始码', exact: true }).click();
  }
  const warning = { message: '时间范围重叠', tone: 'info' };
  const error = { message: '输出断线', tone: 'error' };
  expect(await page.evaluate('window.playerMessages')).toEqual([warning]);
  await page.evaluate("window.setPlayback('playing', '时间范围重叠', '输出断线')");
  await expect(alert).toHaveText('输出断线');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  expect(await page.evaluate('window.playerMessages')).toEqual([warning, error]);
  await page.evaluate("window.setPlayback('paused', '时间范围重叠')");
  await expect(alert).toHaveAttribute('data-playback', 'paused');
  await page.evaluate("window.setPlayback('playing', '时间范围重叠', '输出断线')");
  await expect.poll(() => page.evaluate('window.playerMessages')).toEqual([warning, error, error]);
});

test('编辑器仍在准备定位画面时立即从所选位置起播，迟到的画面失败不重复起播', async ({ page }) => {
  await page.getByRole('button', { name: '定位', exact: true }).click();
  await page.getByRole('button', { name: '播放', exact: true }).click();
  await expect.poll(() => page.evaluate('window.transportCalls()')).toEqual([{ kind: 'play', position: 2500 }]);
  await page.getByRole('button', { name: '画面失败', exact: true }).click();
  await expect(page.getByRole('alert')).toBeEmpty();
  expect(await page.evaluate('window.transportCalls()')).toEqual([{ kind: 'play', position: 2500 }]);
});

for (const action of ['暂停', '停止']) test(`定位期间按${action}：OBS 迟到的结果不能启动歌曲`, async ({ page }) => {
  await page.getByRole('button', { name: '定位', exact: true }).click();
  await page.getByRole('button', { name: action, exact: true }).click();
  await page.getByRole('button', { name: '画面失败', exact: true }).click();
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
  expect(await page.evaluate('window.transportCalls()')).toEqual(action === '停止' ? [{ kind: 'stop' }] : []);
});

test('仅登录时不预读执行器，时间线可以独立扫描，执行器错误只留在对应视图', async ({ page }) => {
  await page.evaluate('window.mountConsole()');
  const pool = page.getByLabel('MA2 序列预览');
  await pool.getByRole('button', { name: '控台页面', exact: true }).click();
  await expect(pool.getByText(/控台已登录。点右上角/)).toBeVisible();
  await pool.getByRole('button', { name: '控台时间线', exact: true }).click();
  await pool.getByText('总时间轴', { exact: true }).click();
  await pool.getByText('扫描全部', { exact: true }).click();
  await expect(pool.getByText('重新扫描', { exact: true })).toBeVisible();
  expect(await page.evaluate('window.pageReads')).toEqual([]);
  await expect(pool.getByRole('alert')).toHaveCount(0);
  await page.evaluate('window.readyForPages()');
  await pool.getByRole('button', { name: '单步', exact: true }).click();
  await expect(pool.getByRole('alert')).toContainText('执行器目录读取失败');
  await pool.getByRole('button', { name: '控台时间线', exact: true }).click();
  await expect(pool.getByRole('alert')).toHaveCount(0);
});

test('时间线视图的选中按钮在悬停时仍能看清文字', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  for (const name of ['时间线列表', '总时间轴', '扫描与整理']) {
    const tab = page.getByRole('button', { name, exact: true });
    await tab.click();
    await tab.hover();
    await expect(tab).toHaveAttribute('aria-pressed', 'true');
    await tab.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)).then(() => undefined));
    const colors = await tab.evaluate(el => [getComputedStyle(el).color, getComputedStyle(el).backgroundColor]);
    expect(colors[0]).not.toBe(colors[1]);
  }
});

test('整理控台时间线只读扫描，按工程引用筛选，批量标记后能恢复', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    const entries = Array.from({ length: 70 }, (_, i) => ({ target: i + 1, name: i === 69 ? '选曲' : '开场舞 ' + (i + 1),
      ...(i === 69 ? { internal: true as const } : {}) }));
    window.tbLink.getMa2NetworkStatus = () => Promise.resolve({ state: 'connected' as const, settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test', autoConnect: false }, passwordSaved: false, version: '3.3.4.3', error: null });
    window.tbLink.readMa2Catalog = request => {
      if (!request.inventory || request.projectPath || request.targets) throw new Error('扫描调用了工程读取');
      return Promise.resolve({ readAt: new Date().toISOString(), directory: { show: '演出', version: '3.3.4', generation: '1', entries },
        entries: entries.map(({ target, name }) => ({ target, name, offset: String(target * 1800), frameFormat: '30 FPS', slot: 'TC Slot 2', eventCount: target % 3, events: [], warnings: [], error: null,
          inventory: { tracks: 1, fingerprint: 'f'.repeat(64), sequences: [100 + target], actions: ['Goto'], executors: ['1.101'] } })) });
    };
  });
  await page.getByRole('button', { name: '修改起始码', exact: true }).click();
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  await page.getByRole('button', { name: '扫描与整理', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const panel = page.getByLabel('控台时间线与歌曲').getByRole('region', { name: '扫描与整理控台时间线' });
  await panel.getByRole('button', { name: '扫描全部', exact: true }).click();
  await expect(panel.getByRole('row')).toHaveCount(71);
  await expect(panel.getByLabel('选择时间线 70')).toBeDisabled();
  // #1 shares the clock, #7 is already bound, #70 is the selector.
  await panel.getByLabel('筛选时间线').selectOption('本工程未引用');
  for (const n of [1, 7, 70]) await expect(panel.getByLabel(`选择时间线 ${n}`, { exact: true })).toHaveCount(0);
  await expect(panel.getByRole('row')).toHaveCount(68);
  await panel.getByLabel('全选可标记的结果').check();
  await panel.getByText('标为暂不用').click();
  await expect(panel.getByRole('status')).toContainText('67 条');
  await panel.getByText('重新扫描').click();
  await panel.getByLabel('筛选时间线').selectOption('暂不用');
  await expect(panel.getByRole('row')).toHaveCount(68);
  await panel.getByText('开场舞 2', { exact: true }).click();
  await expect(panel).toContainText('执行器 1.101');
  await expect(panel).toContainText('直接引用序列 102');
  expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight)).toBe(true);
  expect(await panel.locator('td').first().evaluate(cell => getComputedStyle(cell).color)).not.toBe('rgb(0, 0, 0)');
  await page.screenshot({ path: info.outputPath('inventory.png') });
  await panel.getByLabel('选择时间线 2', { exact: true }).check();
  await panel.getByText('清除标记').click();
  await expect(panel.getByRole('row')).toHaveCount(67);
  await panel.getByText('时间线列表', { exact: true }).click();
  await expect(page.getByRole('listbox', { name: '控台所有时间线' }).getByRole('option')).toHaveCount(1);
});

test('控台时间线标题旁直接查看 71 条共用的总时间轴，同码在不同行上下对齐', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  await page.getByRole('button', { name: '总时间轴', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const panel = page.getByLabel('控台时间线与歌曲').getByRole('region', { name: '全部时间线总览' });
  await expect(panel).toContainText('工程上次读取');
  await expect(panel.locator('.ma2-show-row')).toHaveCount(1);
  await page.evaluate(() => {
    let moved = false;
    window.tbLink.ma2TimecodeRanges = () => {
      const row = { target: 21, name: 'max', offset: '34200', length: '3240', last: '3000', slot: 'TC Slot 2', frame: '30 FPS' };
      return Promise.resolve({ show: '模拟演出', generation: '1', entries: [row, { ...row, target: 37, name: 'dayishujia' }] });
    };
    window.tbLink.editMa2Timeline = input => {
      if (input.target !== 21 || !input.keepName || input.expectedOffset !== 34200 || input.expectedSource.show !== '模拟演出') throw new Error('没有保留原时间线');
      moved = true;
      return Promise.resolve({ name: 'max', startMs: input.startMs, backupFile: 'backup' });
    };
    const names = ['Timecode 50', 'Timecode 74', 'Timecode 76', 'k', 'hzy v05', 'jump x', 'mag bad', 'max', 'dayishujia', 'pai', 'pai star', 'dream'];
    const entries = Array.from({ length: 71 }, (_, i) => ({ target: [50,74,76,160,15,17,20,21,37,23,24,14][i] ?? 200 + i, name: names[i] ?? '节目 ' + (i + 1) }));
    window.tbLink.getMa2NetworkStatus = () => Promise.resolve({ state: 'connected' as const, settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test', autoConnect: false }, passwordSaved: false, version: '3.3.4.3', error: null });
    window.tbLink.readMa2Catalog = request => {
      if (request.inventory !== true) throw new Error('总时间轴不应逐个请求');
      return Promise.resolve({ readAt: new Date().toISOString(), directory: { show: '模拟演出', version: '3.3.4', generation: '1', entries },
        entries: entries.map(({ target, name }, i) => {
          const offset = moved && target === 21 ? '72000' : String(([0,0,0,0,7,11,17,19,19,23,25,28][i] ?? i * 3) * 1800);
          const count = i === 0 ? 0 : 10 + i;
          return { target, name, offset, length: i === 0 ? '0' : '3240', frameFormat: '30 FPS', slot: 'TC Slot 2', eventCount: count, events: [], warnings: [], error: null,
            nativeTimeline: { index: target - 1, attributes: { offset, lenght: '3240' }, tracks: [
              { index: 0, attributes: {}, executorAddress: ['30','1','1',String(101+i)], executorName: name, subtracks: [
                { index: 0, attributes: {}, events: Array.from({ length: count }, (_, j) => ({ path: 'event' + j, attributes: { command: 'Goto', time: String(Math.floor(3000 * j / count)) }, cueName: '灯光 ' + (j + 1), cueAddress: [] })) }
              ] }
            ] } };
        }) });
    };
  });
  await panel.getByRole('button', { name: '扫描全部', exact: true }).click();
  await expect(panel.locator('.ma2-show-row')).toHaveCount(71);
  expect(await panel.locator('.ma2-show-map').evaluate(map => map.scrollHeight <= map.clientHeight)).toBe(true);
  const position = (target: number) => panel.locator(`[data-timecode="${target}"] .ma2-show-span`).evaluate(el => el.getBoundingClientRect().left);
  expect(await position(21)).toBe(await position(37));
  await panel.getByRole('button', { name: /^#21 max/ }).click();
  await expect(panel.locator('[data-timecode="21"] .ma2-native-lane')).toHaveCount(1);
  await panel.getByLabel('总时间轴缩放').selectOption('8');
  await panel.getByText('只看这条的事件').click();
  await expect(panel.locator('.ma2-show-events button')).toHaveCount(17);
  await expect(panel.locator('[data-timecode="21"] .ma2-show-span')).toBeInViewport();
  await expect(panel.locator('[data-timecode="37"] .ma2-show-span')).toBeInViewport();
  await expect(page.getByRole('button', { name: '播放', exact: true })).toBeEnabled();
  expect(await panel.evaluate(el => el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth)).toBe(true);
  await panel.screenshot({ path: info.outputPath('show-timeline.png') });
  await panel.getByRole('button', { name: '修改 MTC 起始码' }).click();
  const edit = page.getByRole('dialog', { name: '调整 MTC 起始码' });
  await expect(edit.getByRole('status')).toContainText('重叠');
  await expect(edit.getByRole('button', { name: '保存修改' })).toBeDisabled();
  await edit.getByRole('button', { name: /填入空闲起点/ }).click();
  await expect(edit.getByRole('button', { name: '保存修改' })).toBeEnabled();
  await edit.getByLabel('新的 MTC 起始码').fill('00:40:00');
  await edit.getByRole('button', { name: '保存修改' }).click();
  await expect(edit).toHaveCount(0);
  await expect(panel.locator('[data-timecode="21"] .ma2-show-row')).toContainText('00:40:00');
  await panel.getByText('展开全部轨道').click();
  await expect(panel.locator('.ma2-native-lane')).toHaveCount(71);
  await panel.getByLabel('搜索总时间轴').fill('dayishujia');
  await expect(panel.locator('.ma2-show-row')).toHaveCount(1);
  await expect(panel.locator('.ma2-show-events')).toContainText('00:19:00:00');
  await panel.getByText('扫描与整理', { exact: true }).click();
  await expect(page.getByRole('table', { name: '控台扫描结果' }).getByRole('row')).toHaveCount(72);
  await page.getByText('总时间轴', { exact: true }).click();
  await expect(panel.locator('.ma2-show-row')).toHaveCount(71);
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('总时间轴整理和删除先预览，确认后核对单条改动', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    const source = { show: '模拟演出', version: '3.3.4.3', generation: '1' };
    const rows = [21, 37].map(target => ({ target, name: '灯光' + target, offset: '34200', length: '3240', last: '3000', slot: 'TC Slot 2', frame: '30 FPS' }));
    window.tbLink.getMa2NetworkStatus = () => Promise.resolve({ state: 'connected' as const, settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test', autoConnect: false }, passwordSaved: false, version: source.version, error: null });
    window.tbLink.ma2TimecodeRanges = () => Promise.resolve({ ...source, entries: structuredClone(rows) });
    window.tbLink.readMa2Catalog = () => Promise.resolve({ readAt: new Date().toISOString(),
      directory: { ...source, entries: rows.map(({ target, name }) => ({ target, name })) },
      entries: rows.map(({ target, name, offset }) => ({ target, name, offset, length: '3240', frameFormat: '30 FPS', slot: 'TC Slot 2',
        eventCount: 1, events: [], warnings: [], error: null,
        inventory: { fingerprint: 'a'.repeat(64), tracks: 1, executors: [], actions: [], sequences: [] },
        nativeTimeline: { index: target - 1, attributes: { offset, lenght: '3240' }, tracks: [
          { index: 0, attributes: {}, executorAddress: ['30','1','1','101'], executorName: name, subtracks: [
            { index: 0, attributes: {}, events: [{ path: 'event1', attributes: { command: 'Goto', time: '3000' }, cueName: '灯光', cueAddress: [] }] }
          ] }
        ] } })) });
    window.tbLink.editMa2Timeline = input => {
      if (input.target !== 37 || !input.keepName || input.startMs !== 1249000) throw new Error('改动了其他时间线');
      rows[1]!.offset = '37470';
      return Promise.resolve({ name: rows[1]!.name, startMs: input.startMs, backupFile: 'backup' });
    };
    window.tbLink.deleteMa2Timeline = input => {
      if (input.target !== 37 || input.fingerprint !== 'a'.repeat(64)) throw new Error('删除对象不一致');
      rows.pop();
      return Promise.resolve({ backupFile: 'tblink_backup_' + 'b'.repeat(32) });
    };
  });
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  await page.getByRole('button', { name: '总时间轴', exact: true }).click();
  const panel = page.getByRole('region', { name: '全部时间线总览' });
  await panel.getByRole('button', { name: '扫描全部' }).click();
  await expect(panel.locator('.ma2-show-row')).toHaveCount(2);
  await panel.getByRole('button', { name: '一键整理重叠' }).click();
  await expect(page.getByRole('dialog')).toContainText('#37');
  await page.getByRole('button', { name: '确认整理 1 条' }).click();
  await expect(panel.locator('[data-timecode="37"] .ma2-show-row')).toContainText('00:20:49');
  await panel.getByRole('button', { name: /^#37 灯光37/ }).click();
  await panel.getByRole('button', { name: '删除时间线' }).click();
  await expect(page.getByRole('dialog')).toContainText('保留歌曲');
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(panel.locator('.ma2-show-row')).toHaveCount(2);
  await panel.getByRole('button', { name: '删除时间线' }).click();
  await page.getByRole('button', { name: '备份并删除' }).click();
  await expect(panel.locator('.ma2-show-row')).toHaveCount(1);
  await expect(panel).toContainText('tblink_backup_');
});

test('完整时间线保留未转换的事件、同时发生的动作和空轨，查看不导入节目', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    window.tbLink.getMa2NetworkStatus = () => Promise.resolve({ state: 'connected' as const, settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test', autoConnect: false }, passwordSaved: false, version: '3.3.4.3', error: null });
    window.tbLink.readMa2Catalog = request => {
      if (request.inventory !== 7 || request.expectedSource?.show !== 'show') throw new Error('时间线来源错误');
      const events = Array.from({ length: 105 }, (_, i) => ({ path: 'point' + i, attributes: { time: String(i * 30), command: i === 104 ? 'Flash' : 'Goto', pressed: String(i !== 104) }, cueName: '舞台 ' + i, cueAddress: [] }));
      return Promise.resolve({ readAt: new Date().toISOString(), directory: { show: 'show', generation: '1', version: '3.3.4', entries: [{ target: 7, name: '开场' }] },
        entries: [{ target: 7, name: '开场', offset: '1800', frameFormat: '30 FPS', slot: 'TC Slot 2', eventCount: 107, events: [], warnings: [], error: null,
          sourceXml: '<Timecode name="开场" />', nativeTimeline: { index: 6, attributes: { offset: '1800', lenght: '3000' }, tracks: [
            { index: 0, attributes: { muted: 'true' }, executorAddress: ['30','1','2','101'], executorName: '面光', subtracks: [
              { index: 0, attributes: {}, events },
              { index: 1, attributes: { fader_command: 'Master' }, events: ['0.25','0.755'].map((level, i) => ({ path: 'level' + i, attributes: { time: String(i * 2850), fader_level: level }, cueName: null, cueAddress: [] })) }
            ] }, { index: 1, attributes: {}, executorAddress: [], executorName: '空轨', subtracks: [] }
          ] } }] });
    };
  });
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  await page.getByRole('option', { name: /Timecode 7/ }).click();
  await page.getByText('查看完整时间线').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const panel = page.getByLabel('控台时间线与歌曲').getByRole('region', { name: '完整时间线' });
  await expect(panel).toContainText('2 轨 · 107 个事件');
  await expect(panel).toContainText('空轨');
  await expect(panel).toContainText('静音');
  await panel.getByLabel('时间轴读数').selectOption('absolute');
  await expect(panel.locator('.ma2-native-ruler')).toContainText('00:02:44:00');
  const fader = panel.getByRole('button', { name: /^轨道 1\.2/ });
  await fader.click({ position: { x: await fader.evaluate(node => node.clientWidth * 0.9), y: 10 } });
  await expect(panel.locator('.ma2-native-fields')).toContainText('推杆 0.755');
  await panel.getByLabel('搜索事件').fill('Flash');
  await panel.getByRole('button', { name: /Flash · 松开/ }).click();
  await expect(panel.locator('.ma2-native-fields')).toContainText('舞台 104');
  await panel.getByLabel('搜索事件').clear();
  await panel.getByLabel('时间轴缩放').selectOption('8');
  await expect(panel.locator('.ma2-native-lane').first()).toContainText('舞台 0');
  await panel.getByLabel('时间轴缩放').selectOption('1');
  await panel.getByText('下一页', { exact: true }).click();
  await expect(panel.getByRole('button', { name: /Flash · 松开/ })).toBeVisible();
  await panel.getByText('上一页', { exact: true }).click();
  await panel.getByRole('button', { name: /舞台 1$/ }).click();
  await panel.screenshot({ path: info.outputPath('complete-timeline.png') });
  await panel.getByText('查看控台原文').click();
  await expect(panel.locator('pre')).toContainText('<Timecode name="开场" />');
  await panel.getByText('返回时间线列表').click();
  await expect(page.getByRole('option', { name: /Timecode 7/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: '灯光点 控台第一步', exact: true })).toHaveCount(0);
});

test('时间线列表默认选中当前匹配；新建空时间线立即显示并可进入编辑', async ({ page }, info) => {
  await page.setViewportSize({ width: 1260, height: 800 });
  await page.addStyleTag({ content: 'body { margin: 0; background: #08080a; color: #e8e9ec; font-family: "Microsoft YaHei", sans-serif; } .ma2-cached-browser { box-sizing: border-box; height: auto; min-height: 400px; }' });
  await page.getByRole('button', { name: '修改起始码', exact: true }).click();
  await page.evaluate('window.timelineDirectory()');
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  const browser = page.getByRole('region', { name: '控台时间线与歌曲', exact: true });
  await expect(browser.getByRole('status', { name: '时间线状态', exact: true })).toContainText('已匹配当前节目');
  await expect(browser.getByRole('option')).toHaveCount(150);
  const options = browser.getByRole('option');
  await expect(options.nth(0)).toHaveText(/247.*00:00:15:00/);
  await expect(options.nth(1)).toHaveText(/248.*00:00:15:00/);
  await expect(options.nth(2)).toHaveText(/00:01:00:00/);
  await expect(options.last()).toHaveAttribute('title', /起始码未读取/);
  await page.getByRole('button', { name: '定位', exact: true }).click();
  await expect(browser.locator('.ma2-timeline-summary')).toContainText('00:01:02:15');
  await expect(page.getByRole('button', { name: '灯光点 控台第一步', exact: true })).toBeVisible();
  await expect(browser.getByRole('option', { name: 'Timecode 7 · 控台歌曲', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(browser.getByRole('button', { name: '重新读取 Cue', exact: true })).toBeEnabled();
  await expect(browser.getByRole('button', { name: /读入|追加|替换/ })).toHaveCount(0);
  await options.first().click();
  const linked = browser.getByRole('option', { name: 'Timecode 7 · 控台歌曲', exact: true });
  await expect(linked).toHaveAttribute('aria-current', 'true');
  await expect(linked).toHaveAttribute('aria-selected', 'false');
  await expect(browser.locator('.ma2-timeline-summary')).toContainText('#7 · 控台歌曲');
  await browser.getByRole('button', { name: '返回当前节目', exact: true }).click();
  await expect(linked).toHaveAttribute('aria-selected', 'true');
  await expect(options).toHaveCount(150);
  await page.screenshot({ path: info.outputPath('timeline-auto-match.png') });
  await browser.getByRole('button', { name: '编辑 Cue', exact: true }).click();
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  await browser.getByRole('button', { name: '新建时间线', exact: true }).click();
  await page.getByRole('dialog', { name: '新建时间线', exact: true }).getByLabel('时间线名称', { exact: true }).fill('新编排');
  await page.getByRole('dialog', { name: '新建时间线', exact: true }).getByLabel('MTC 起始码', { exact: true }).fill('00:03:00');
  await page.getByRole('dialog', { name: '新建时间线', exact: true }).getByLabel('Timecode 编号', { exact: true }).fill('9100');
  await page.getByRole('dialog', { name: '新建时间线', exact: true }).getByLabel('多步 Cue 序列编号', { exact: true }).fill('9200');
  await page.getByRole('dialog', { name: '新建时间线', exact: true }).getByLabel('执行器位置（页.格）', { exact: true }).fill('1000.108');
  await page.screenshot({ path: info.outputPath('timeline-new.png'), fullPage: true });
  await page.setViewportSize({ width: 760, height: 800 });
  expect(await browser.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.getByRole('dialog', { name: '新建时间线', exact: true }).getByRole('button', { name: '新建时间线', exact: true }).click();
  await expect(browser.getByRole('heading', { name: '新编排', exact: true })).toBeVisible();
  await expect(browser.getByRole('option', { name: 'Timecode 9100 · 新编排', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(browser).toContainText('等待控台创建');
  await expect(browser.getByRole('button', { name: '同步当前时间线', exact: true })).toBeEnabled();
  await expect(browser).toContainText('Timecode 9100');
  await expect(browser).toContainText('序列池 #9200 · 执行器 1000.108');
  await expect(browser).toContainText('00:03:00');
  await browser.getByRole('button', { name: '取消关联', exact: true }).click();
  await page.getByRole('button', { name: '确认取消关联' }).click();
  await expect(browser.locator('.ma2-summary-linked')).toContainText('尚未关联');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(browser.locator('.ma2-summary-linked')).toContainText('#9100');
});


test('列表手动关联：对齐起始码并显示 Cue，保持本页且可撤销', async ({ page }, info) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addStyleTag({ content: 'body { margin: 0; background: #08080a; color: #e8e9ec; font-family: "Microsoft YaHei", sans-serif; } .ma2-cached-browser { box-sizing: border-box; height: auto; }' });
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  const browser = page.getByRole('region', { name: '控台时间线与歌曲', exact: true });
  await expect(browser.getByRole('option')).toHaveCount(1);
  await browser.getByRole('option', { name: 'Timecode 7 · 控台歌曲', exact: true }).click();
  await expect(browser.locator('.ma2-detail-values')).toContainText('MTC 起始码00:01:00:00');
  await browser.getByRole('button', { name: '用于当前节目', exact: true }).click();
  await expect(browser.getByRole('status', { name: '时间线状态', exact: true })).toContainText('已匹配当前节目');
  await expect(browser.getByRole('option', { name: 'Timecode 7 · 控台歌曲', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(browser.getByRole('button', { name: '重新读取 Cue', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '灯光点 控台第一步', exact: true })).toBeVisible();
  const status = browser.getByRole('status', { name: '时间线状态', exact: true });
  await expect(status).toContainText('已匹配当前节目');
  await expect(status).toContainText('尚未核对');
  await page.evaluate('window.timelineSyncState("verified")');
  await expect(status).toContainText('已同步');
  await page.screenshot({ path: info.outputPath('timeline-manual-sync.png'), fullPage: true });
  await browser.getByRole('button', { name: '取消关联', exact: true }).click();
  await page.getByRole('button', { name: '确认取消关联' }).click();
  await expect(browser.locator('.ma2-summary-linked')).toContainText('尚未关联');
  await expect(browser.getByRole('button', { name: '用于当前节目' })).toBeVisible();
  await expect(page.getByRole('button', { name: '灯光点 控台第一步', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(browser.locator('.ma2-summary-linked')).toContainText('#7');
  await expect(page.getByRole('button', { name: '灯光点 控台第一步', exact: true })).toBeVisible();
  for (const [state, label] of [['pending', '有待同步的修改'], ['syncing', '正在写入控台'], ['blocked', '同步需要处理'], ['paused', '同步已暂停']]) {
    await page.evaluate(value => (window as unknown as { timelineSyncState: (state: string) => void }).timelineSyncState(value!), state);
    await expect(status).toContainText('已匹配当前节目');
    await expect(status).toContainText(label!);
  }
  await page.setViewportSize({ width: 640, height: 720 });
  expect(await browser.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(browser).toContainText('当前节目尚未关联时间线');
  await expect(browser.getByRole('option')).toHaveCount(1);
  await expect(page.getByRole('button', { name: '灯光点 控台第一步', exact: true })).toHaveCount(0);
});


test('手动匹配现读控台，不再只用旧缓存的 Cue', async ({ page }) => {
  await page.evaluate(() => {
    const host = window as unknown as { consoleTimeline: Record<string, unknown>; tbLink: Record<string, unknown> };
    host.tbLink.getMa2NetworkStatus = () => Promise.resolve({ state: 'connected', settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test' } });
    host.tbLink.previewMa2 = () => {
      const read = structuredClone(host.consoleTimeline) as unknown as { document: { tracks: { clips: { events: { at: number; label: string }[] }[] }[] } };
      read.document.tracks[0]!.clips[0]!.events[0]!.at = 2500;
      read.document.tracks[0]!.clips[0]!.events[0]!.label = '刚从控台读取的 Cue';
      return Promise.resolve(read);
    };
  });
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  const browser = page.getByRole('region', { name: '控台时间线与歌曲', exact: true });
  await browser.getByRole('option', { name: 'Timecode 7 · 控台歌曲', exact: true }).click();
  await browser.getByRole('button', { name: '用于当前节目', exact: true }).click();
  await expect(page.getByRole('button', { name: '灯光点 刚从控台读取的 Cue', exact: true })).toHaveAttribute('title', /2\.500 秒/);
  await expect(page.getByRole('button', { name: '灯光点 控台第一步', exact: true })).toHaveCount(0);
  await expect(page.getByRole('alert').first()).toContainText('载入 1 个 Cue（刚从控台读取）');
});


test('输入 MTC 时检查整段时长，空档相邻可保存，逐字输入只读一次控台', async ({ page }) => {
  await page.evaluate(() => {
    const host = window as unknown as { consoleTimeline: Record<string, unknown>; tbLink: Record<string, unknown>; rangeReads: number };
    host.rangeReads = 0;
    host.tbLink.getMa2NetworkStatus = () => Promise.resolve({ settings: { host: '192.0.2.1', username: 'test' }, state: 'connected', version: '3.3.4', error: null, passwordSaved: true });
    const row = { target: 7, name: '控台歌曲', offset: '1800', length: '300', slot: 'TC Slot 2', frame: '30 FPS', last: '30' };
    host.tbLink.ma2TimecodeRanges = () => {
      host.rangeReads++;
      return Promise.resolve({ show: 'show', generation: '1', entries: [row, { ...row, target: 9999, offset: '3600' }] });
    };
    host.tbLink.editMa2Timeline = () => Promise.resolve({ name: row.name, startMs: 131000, backupFile: 'backup' });
    host.tbLink.previewMa2 = () => Promise.resolve({ ...host.consoleTimeline, timeOriginMs: 131000, timing: { frameFormat: '30 FPS', unit: 'frames-30', offsetNative: '3930', absoluteEventTimesMs: [132000] } });
  });
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  const browser = page.getByRole('region', { name: '控台时间线与歌曲' });
  await browser.getByRole('option', { name: 'Timecode 7 · 控台歌曲' }).click();
  await browser.getByRole('button', { name: '修改名称 / MTC' }).click();
  const edit = page.getByRole('dialog', { name: '修改时间线' });
  const mtc = edit.getByLabel('MTC 起始码', { exact: true });
  await mtc.fill('00:01:51');
  await expect(edit.getByRole('status')).toContainText('9999');
  await expect(edit.getByRole('button', { name: '保存修改' })).toBeDisabled();
  await mtc.fill('000211');
  await expect(edit.getByRole('status')).toContainText('可用，整段时间都空闲');
  await edit.getByRole('button', { name: '保存修改' }).click();
  await expect(edit).toHaveCount(0);
  await expect(browser.getByRole('option', { name: 'Timecode 7 · 控台歌曲' })).toContainText('00:02:11');
  expect(await page.evaluate(() => (window as unknown as { rangeReads: number }).rangeReads)).toBe(1);
});

test('新建时间线右键修改名称和 MTC，Cue 编辑仍进入原编辑器', async ({ page }) => {
  await page.evaluate(() => {
    const bridge = (window as unknown as { tbLink: Record<string, unknown> }).tbLink;
    bridge.getMa2NetworkStatus = () => Promise.resolve({ settings: { host: '192.0.2.1', username: 'test' }, state: 'connected', version: '3.3.4', error: null, passwordSaved: true });
    bridge.ma2TimecodeRanges = () => Promise.resolve({ show: 'show', generation: '1', entries: [
      { target: 7, name: '控台歌曲', offset: '1800', length: '300', slot: 'TC Slot 2', frame: '30 FPS', last: '30' }
    ] });
  });
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  const browser = page.getByRole('region', { name: '控台时间线与歌曲', exact: true });
  await browser.getByRole('button', { name: '新建时间线', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '新建时间线', exact: true });
  await dialog.getByLabel('时间线名称', { exact: true }).fill('新编排');
  await dialog.getByLabel('MTC 起始码', { exact: true }).fill('00:03:00');
  await dialog.getByRole('button', { name: '新建时间线', exact: true }).click();
  await browser.getByRole('option', { name: /新编排/ }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: '修改名称 / MTC', exact: true }).click();
  const edit = page.getByRole('dialog', { name: '修改时间线', exact: true });
  await edit.getByLabel('时间线名称', { exact: true }).fill('修改后的灯光');
  await edit.getByLabel('MTC 起始码', { exact: true }).fill('00:04:00');
  await edit.getByRole('button', { name: '保存修改', exact: true }).click();
  await expect(browser.getByRole('option', { name: /修改后的灯光/ })).toContainText('00:04:00');
  await browser.getByRole('button', { name: '编辑 Cue', exact: true }).click();
  await expect(browser).toHaveCount(0);
});


test('侧栏刷新只展开当前节目的结果，其他节目的草稿不出现在本次刷新里', async ({ page }) => {
  await page.getByRole('button', { name: '修改起始码', exact: true }).click();
  await page.evaluate('window.syncSummaryFixture("unlinked")');
  await page.getByRole('button', { name: '同步', exact: true }).click();
  const details = page.getByRole('dialog', { name: '同步状态详情', exact: true });
  await expect(details.getByRole('heading', { name: '同步 · 歌曲', exact: true })).toBeVisible();
  await expect(details).not.toContainText('第二首歌');
});

test('当前节目已同步时，其他未关联草稿显示待关联，不再假报待同步', async ({ page }, info) => {
  await page.getByRole('button', { name: '修改起始码', exact: true }).click();
  await page.evaluate('window.syncSummaryFixture("unlinked")');
  const side = page.getByRole('region', { name: '灯光同步操作' });
  await expect(side.locator('.lighting-sync-result')).toHaveText('已同步');
  await page.getByRole('button', { name: '控台时间线', exact: true }).click();
  await expect(page.getByRole('status', { name: '时间线状态', exact: true })).toContainText('已同步');
  await side.getByRole('button', { name: '同步', exact: true }).click();
  const details = page.getByRole('dialog', { name: '同步状态详情', exact: true });
  await details.getByRole('button', { name: '查看全工程', exact: true }).click();
  await expect(details).toContainText('歌曲：正在重新检查控台');
  await expect(details).toContainText('第二首歌 · 18 个 Cue · 尚未关联时间线');
  await expect(details).not.toContainText('按钮第 1000 页的空格');
  await page.screenshot({ path: info.outputPath('sync-summary-unlinked.png') });
  await details.getByRole('button', { name: '为「第二首歌」选择时间线', exact: true }).click();
  await expect(page.getByRole('status', { name: '时间线状态', exact: true })).toHaveCount(0);
  await expect(page.getByLabel('当前歌曲', { exact: true })).toHaveText('第二首歌');
  await expect(page.getByRole('region', { name: '控台时间线与歌曲', exact: true })).toBeVisible();
});

for (const mode of ['planned', 'showless']) test(`真实等待创建的节目仍计入待同步且只计一次：${mode}`, async ({ page }) => {
  await page.getByRole('button', { name: '修改起始码', exact: true }).click();
  await page.evaluate(value => (window as unknown as { syncSummaryFixture: (value: string) => void }).syncSummaryFixture(value), mode);
  await expect(page.getByRole('region', { name: '灯光同步操作' }).locator('.lighting-sync-result')).toHaveText('已同步');
  await page.getByRole('button', { name: '同步', exact: true }).click();
  await page.getByRole('button', { name: '查看全工程', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '同步状态详情' })).toContainText('已确认 0/2 首');
  await page.evaluate('window.timelineSyncState("verified")');
  await expect(page.getByRole('dialog', { name: '同步状态详情' })).toContainText('已确认 1/2 首');
});

test('左下角显示控台核对、写入、失败和读回后的状态', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.getByRole('button', { name: '修改起始码', exact: true }).click();
  await page.evaluate('window.syncSummaryFixture("unlinked")');
  const side = page.getByRole('region', { name: '灯光同步操作' });
  const badge = side.getByRole('button', { name: '同步', exact: true });
  const patch = (change: Record<string, unknown>) => page.evaluate(value => (window as unknown as { patchSyncSong: (value: Record<string, unknown>) => void }).patchSyncSong(value), change);
  for (const completed of [1, 2, 3]) {
    await patch({ checking: true, requestId: 'read', progress: { completed, total: 4, detail: '正在核对时间线' } });
    await expect(side.locator('.lighting-sync-result')).toHaveText('正在核对控台');
  }
  await patch({ state: 'syncing', writing: true, message: '正在写入时间线' });
  await expect(side.locator('.lighting-sync-result')).toHaveText('正在写入控台');
  await patch({ state: 'blocked', writing: false, checking: false, requestId: null, message: '控台时间线已被删除' });
  await expect(side.locator('.lighting-sync-result')).toHaveText('同步需要处理');
  await badge.click();
  const details = page.getByRole('dialog', { name: '同步状态详情' });
  await expect(details.getByRole('alert')).toContainText('歌曲：控台时间线已被删除');
  await expect(details.getByRole('button', { name: '用控台上的', exact: true })).toBeVisible();
  await patch({ state: 'verified', progress: null, message: 'Timecode 7 和控台一致' });
  await expect(side.locator('.lighting-sync-result')).toHaveText('已同步');
  await expect(details).toContainText('当前节目 · 歌曲：Timecode 7 和控台一致');
  await expect(details.getByRole('alert')).toHaveCount(0);
  await patch({ needsSourceCheck: true });
  await expect(side.locator('.lighting-sync-result')).toHaveText('尚未核对');
  await expect(details.getByRole('status')).toHaveText('尚未核对');
  await expect(details).not.toContainText('1 首歌都和控台一致');
});
