import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

let script: string, styles: string;
test.beforeAll(async () => {
  const result = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React, { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
    import { SceneOutputTimeline, TimelineStateIndex, emptyInternalPlayerState, frameNumberToTimecode } from '@tb/core/link';
    import { ContentTracks, contentEditRules } from './src/renderer/src/link/components/ContentTracks';
    import { useBladeTool } from './src/renderer/src/link/components/useBladeTool';
    import { keyRouter } from './src/renderer/src/link/keys/key-router';
    import './src/renderer/src/link/components/editor-palette.css';
    import { EffectLibrary, selectedPictureTools, TransitionLibrary } from './src/renderer/src/link/components/PictureLibrary';
    import { pictureRows, pictureRowActions } from './src/renderer/src/link/components/picture-tracks';
    import { PictureInspector, PictureLanes } from './src/renderer/src/link/components/PictureTracks';
    import { TimelineContextMenu } from './src/renderer/src/link/components/TimelineContextMenu';
    import { createWorkspaceActions } from './src/renderer/src/link/components/workspace-actions';
    import { TimelineScroll } from './src/renderer/src/link/components/timeline-scroll';
    import { useEditorTransport } from './src/renderer/src/link/components/useEditorTransport';
    import { useDocumentStore } from './src/renderer/src/link/stores/document-store';
    import { useIntegrationStore } from './src/renderer/src/link/stores/integration-store';
    import { useShowStateStore } from './src/renderer/src/link/stores/show-state-store';
    import { LinkRuntimeCoordinator } from './src/renderer/src/link/runtime/link-runtime-coordinator';
    import { linkDesktopViewModel } from './src/renderer/src/link/view-models/link-desktop-view-model';
    const project = parseLinkProject({ ...createEmptyLinkProject('点击场景'), playbackSource: 'internal', obsOutputMode: 'scenes',
      rundown: [{ id: 'song', title: '节目', referenceAudio: { assetId: 'audio', relativePath: 'song.wav', sha256: 'a'.repeat(64), durationMs: 10000 },
        visualLayers: [{ id: 'cameras', name: '机位' }], cues: [2, 5].map((seconds, index) => ({
          id: 'camera-' + index, name: '场景 ' + index, layerId: 'cameras', durationMs: 2000,
          timecode: { hours: 0, minutes: 0, seconds, frames: 0 },
          actions: [{ id: 'scene-' + index, label: '切场景', kind: 'obs.setProgramScene', sceneName: 'Camera ' + index }]
        })) }] });
    if (window.location.search === '?large') {
      const song = project.rundown[0], template = song.cues[0];
      song.visualLayers = Array.from({ length: 200 }, (_, i) => ({ ...song.visualLayers[0], id: 'layer-' + i }));
      song.cues = Array.from({ length: 20000 }, (_, i) => ({ ...template, id: 'camera-' + i, layerId: 'layer-' + (i % 200),
        durationMs: 1000, timecode: frameNumberToTimecode(i * 30, '30'),
        actions: [{ ...template.actions[0], id: 'action-' + i, sceneName: 'Camera ' + i }] }));
    }
    const cutting = location.search === '?blade';
    if (cutting || location.search === '?clips') {
      const song = project.rundown[0];
      song.visualLayers.unshift(...['top','back'].map(id => ({ id, name: id, visible: true, locked: false })));
      project.mediaAssets = ['original','replacement'].map((id,i) => ({ id, name: i ? '新画面' : '原画面', kind: 'image', folderId: null,
        relativePath: 'assets/reference-media/' + id + '.png', sha256: (i ? 'b' : 'c').repeat(64), byteLength: 1, width: 640, height: 480 }));
      song.referenceMediaClips = [0,1,2,3].map(i => ({ id: 'clip-' + i, label: '原画面', assetId: 'original', layerId: i === 3 ? 'back' : 'top',
        durationMs: 1000, startTimecode: frameNumberToTimecode(30 * (i % 3), '30') }));
      if (cutting) {
        Object.assign(project.mediaAssets[0], { kind: 'video', relativePath: 'assets/reference-media/test.mp4', durationMs: 5000 });
        keyRouter.setPage('cues');
        keyRouter.install(window);
      }
    }
    useDocumentStore.setState({ project: cutting || location.search === '?clips' ? parseLinkProject(project) : project, path: null });
    useIntegrationStore.setState(state => ({ obs: { ...state.obs, status: 'connected' } }));
    const calls = [], edits = [];
    linkDesktopViewModel.executeObsAction = async action => { calls.push({ kind: 'scene', scene: action.sceneName }); };
    linkDesktopViewModel.recordLog = async () => {};
    const coordinator = new LinkRuntimeCoordinator(project, null);
    const scroll = new TimelineScroll();
    let clock = 0;
    const listeners = new Set();
    const view = { readClock: () => ({ positionMs: clock }), subscribeClock: listener => { listeners.add(listener); return () => listeners.delete(listener); } };
    const controller = { scrub: async (id, position, continuePlaying = false) => { calls.push({ kind: 'scrub', position, continuePlaying }); clock = position; for (const listener of listeners) listener(); },
      resume: async () => { calls.push({ kind: 'resume' }); }, play: async () => { calls.push({ kind: 'play' }); }, pause: async () => {}, stop: async () => {} };
    window.pictureCalls = () => calls;
    window.pictureEdits = () => edits;
    function Harness() {
      const project = useDocumentStore(state => state.project), item = project.rundown[0];
      const [ids, choose] = useState([]), [context, menu] = useState(null), [look, setLook] = useState(null);
      window.clipCount = () => item.referenceMediaClips.length;
      const [selected, select] = useState(null), [error, report] = useState(''), [status, setStatus] = useState('stopped');
      const [locked, lock] = useState(false);
      const [internal, setInternal] = useState(true);
      const transport = useEditorTransport({ state: { ...emptyInternalPlayerState, status, itemId: status === 'stopped' ? null : 'song' }, view, controller }, 'song', internal, report, coordinator);
      window.picturePosition = () => transport.playhead.read();
      window.rulerPosition = transport.setPlayheadMs;
      const actions = createWorkspaceActions({ item, project, playheadMs: 0, execute: useDocumentStore.getState().execute, notify: report,
        setSelectedClipId: id => choose(id ? [id] : []), setSelectedCueId: select });
      const group = { ...actions.clipGroup, selected: new Set(ids), select: choose };
      const tool = useBladeTool(item.id, cutting);
      const [key, selectBlock] = useState();
      const panel = cutting && pictureRowActions(pictureRows(item, '30'), key, (block, keys) => selectBlock(keys ?? block.key), { ...group, select: next => { selectBlock(undefined); choose(next); } }, () => {},
        new TimelineStateIndex(project, item), '30', report, selected);
      return <><button onClick={() => { useDocumentStore.getState().undo(); choose([]); }}>撤销画面编辑</button>
        {context ? <TimelineContextMenu context={context} clips={item.referenceMediaClips} cues={item.cues} layers={item.visualLayers} frameRate="30" playhead={transport.playhead}
          actions={{ group }} clipboard={null} look={look} onCopyLook={setLook} onClose={() => menu(null)} /> : null}
        <button onClick={() => setStatus('paused')}>暂停状态</button><button onClick={() => setStatus('playing')}>播放状态</button><button onClick={() => lock(true)}>锁定轨道</button>
        <button onClick={() => setInternal(false)}>P1 工程</button>
        <button onClick={() => useShowStateStore.setState({ show: { phase: 'running', source: 'p1', itemId: 'song', program: null } })}>P1 正在跟随</button>
        <div role="alert">{error}</div><div className="tracks">
        <ContentTracks group={group} blade={tool.blade ? actions.splitClip : undefined} pictureRows={panel || undefined}
          layers={item.visualLayers.map(layer => ({ ...layer, locked }))} clips={item.referenceMediaClips} cues={item.cues} assets={new Map(project.mediaAssets.map(a => [a.id, a]))} frameRate="30" durationMs={10000}
          playhead={transport.playhead} timelineState={new TimelineStateIndex(project, item).at(0)} airtime={new SceneOutputTimeline(project, 'song').airtime()}
          onAirtime={null} pending={new Set()} pendingMark={{ text: '', title: '' }} selectedClipId={ids[0] ?? null} selectedCueId={selected} beatSnapPoints={[]} markerSnapPoints={[]}
          playing={transport.playing} rules={contentEditRules(project, 'song')} viewport={{ viewportRef: { current: document.querySelector('.tracks') }, pixelsPerSecond: 100, scroll,
            view: { left: 0, top: 0, width: 1000, height: 100 }, timeAtClientX: x => (x - document.querySelector('.tracks').getBoundingClientRect().left) * 10,
            scrollLeftTo: () => {}, maxScrollLeft: () => 0 }} tracks={{ start: 0, lightingIndex: 1, lightingHeight: 0, coveredTop: 0 }} snap={{ enabled: false, thresholdMs: 0 }}
          lanePointer={{}} focusTimeline={() => {}} onOpenMenu={(target, x, y) => menu({ target, x, y })} onSelectCue={select} onSelectClip={id => choose([id])} onSeek={transport.setPlayheadMs}
          onMoveClip={() => {}} onMoveCue={(...args) => edits.push(['move', ...args])} onTrim={(...args) => edits.push(['trim', ...args])} onDropFiles={(files, ...args) => edits.push(['files', files.map(f => f.name), ...args])} onDropAsset={() => {}} onDropObsResource={() => {}} />
        </div>
        {cutting && <div style={{ marginTop: 120 }}>
          <div className="reference-timeline" data-lighting-timeline="false" style={{ height: 30 }}>
            <PictureLanes panel={panel} scale={100} rate="30" view={{left:0,width:1000}} focus={()=>{}} seek={()=>{}} snapAt={ms=>ms} />
          </div>
          <div className="editor-resource-sidebar" style={{display:'flex',width:440,height:260,gap:12}}>
          <EffectLibrary tools={selectedPictureTools({locked}, group, transport.playhead, panel, () => undefined)} />
          <output aria-label="机位上的特效">{item.cues.flatMap(c=>c.effects?.map(e=>c.id+'-'+e.kind)??[]).join(',')}</output>
          <output aria-label="特效归属">{item.referenceMediaClips.filter(c=>c.effects?.some(e=>e.kind==='glitch')).map(c=>c.id).join(',')}</output>
          <TransitionLibrary tools={{ clipCount: 0 }} transitions={[]} connected={false} refresh={() => {}} />
          </div>
          {panel.selected && <PictureInspector panel={panel} block={panel.selected} />}
        </div>}</>;
    }
    createRoot(document.getElementById('root')).render(<Harness />);
  ` }, bundle: true, write: false, outfile: 'picture-test.js', platform: 'browser', format: 'iife', jsx: 'automatic',
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/picture-test') },
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') } });
  styles = result.outputFiles.find(file => file.path.endsWith('.css'))!.text;
  script = result.outputFiles.find(file => file.path.endsWith('.js'))!.text;
});

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => { throw error; });
  await page.route('http://127.0.0.1/picture-test', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  const stress = test.info().title.includes('20000');
  if (stress) {
    const client = await page.context().newCDPSession(page);
    await client.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    await page.route('http://127.0.0.1/picture-test?large', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  }
  const selection = test.info().title.includes('多选素材'), blade = test.info().title.includes('视频切点');
  if (blade) await page.route('http://127.0.0.1/picture-test?blade', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  if (selection) await page.route('http://127.0.0.1/picture-test?clips', route => route.fulfill({ contentType: 'text/html', body: '<div id="root"></div>' }));
  await page.goto('http://127.0.0.1/picture-test' + (stress ? '?large' : blade ? '?blade' : selection ? '?clips' : ''));
  await page.addStyleTag({ content: '.tracks { position:relative; width:1000px; height:100px; } .timeline-lane { position:relative; height:64px; } .timeline-clip, .timeline-cue { position:absolute; top:0; height:60px; border:0; padding:0; } [data-edge] { position:absolute; top:0; bottom:0; width:8px; } [data-edge="start"] { left:0; } [data-edge="end"] { right:0; }' });
  if (blade) {
    await page.addStyleTag({ path: resolve('src/renderer/src/styles/layers.css') });
    await page.addStyleTag({ path: resolve('src/renderer/src/link/components/clip-transitions.css') });
    await page.addStyleTag({ content: styles });
  }
  if (selection || blade) {
    await page.addStyleTag({ path: resolve('src/renderer/src/styles/tokens.css') });
    await page.addStyleTag({ path: resolve('src/renderer/src/link/ui/ui.css') });
  }
  await page.evaluate(() => performance.mark('mount-start'));
  await page.addScriptTag({ content: script });
});

test('视频切点按 B 连切，A 返回选择，锁定不分割', async ({ page }) => {
  const lane = page.locator('[data-visual-layer-id=top]');
  const clips = lane.locator('.timeline-clip.video');
  await expect(clips).toHaveCount(3);
  await page.keyboard.press('b');
  await expect(lane).toHaveAttribute('data-blade', 'true');
  await clips.first().click({ position: { x: 40, y: 22 } });
  await expect(clips).toHaveCount(4);
  expect((await clips.first().boundingBox())!.width).toBeCloseTo(40, 0);
  await clips.nth(1).click({ position: { x: 30, y: 22 } });
  await expect(clips).toHaveCount(5);
  await expect(page.getByRole('alert')).toBeEmpty();
  await page.keyboard.press('a');
  await expect(lane).toHaveAttribute('data-blade', 'false');
  await clips.last().click();
  await expect(clips).toHaveCount(5);
  await page.getByText('锁定轨道').click();
  await page.keyboard.press('b');
  await clips.last().click();
  await expect(clips).toHaveCount(5);
  await expect(page.getByRole('alert')).not.toHaveText(/切割|分割/);
});

test('视频切点上的特效从中间拖过转场，时长不变、转场不动', async ({ page }) => {
  const lane = page.locator('[data-visual-layer-id=top]');
  const cut = lane.locator('.clip-cut');
  await page.getByRole('button', { name: '快速推近' }).dragTo(lane, { targetPosition: { x: 100, y: 25 } });
  await expect(cut).toHaveCount(1);
  await page.getByRole('button', { name: '震屏', exact: true }).dragTo(lane, { targetPosition: { x: 95, y: 25 } });
  const block = page.locator('.picture-block[aria-label="震屏"]');
  await expect(block).toHaveCount(1);
  await expect(page.getByLabel('持续时间')).toHaveValue('2.05');
  await page.getByLabel('持续时间').fill('1.2');
  await page.getByLabel('持续时间').press('Enter');
  const bounds = (await block.boundingBox())!;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(bounds.x + 50, y);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 100, y, { steps: 8 });
  await expect(block).toHaveCSS('width', '120px');
  await page.mouse.up();
  await expect(page.getByLabel('开始位置')).toHaveValue('1.45');
  await expect(page.getByLabel('持续时间')).toHaveValue('1.2');
  await page.getByText('停用特效').click();
  await expect(block).toHaveAttribute('data-muted', 'true');
  await expect(block).toHaveCSS('width', '120px');
  await cut.click();
  await expect(page.getByText('移除转场', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '闪白', exact: true }).dragTo(page.locator('.picture-lane'), { targetPosition: { x: 60, y: 12 } });
  await expect(page.getByLabel('开始位置')).toHaveValue('0.6');
  await page.getByText('删除特效').click();
  await expect(page.locator('.picture-block')).toHaveCount(1);
  await expect(cut).toHaveCount(1);
});

test('视频切点两侧可点击或拖入特效，旧选择不改变落点，空白处不添加', async ({ page }) => {
  const lane = page.locator('[data-visual-layer-id=top]');
  const source = page.getByLabel('画面特效').getByRole('button', { name: '故障错位', exact: true });
  const owners = page.getByLabel('特效归属');
  await source.dragTo(lane, { targetPosition: { x: 145, y: 25 } });
  await expect(owners).toHaveText('clip-1,clip-2');
  await expect(page.getByLabel('开始位置')).toHaveValue('1.45');
  await source.dragTo(lane, { targetPosition: { x: 350, y: 25 } });
  await expect(owners).toHaveText('clip-1,clip-2');
  await lane.locator('.timeline-clip.video').last().click();
  await page.evaluate('window.rulerPosition(500)');
  await source.click();
  await expect(owners).toHaveText('clip-0,clip-1,clip-2');
  await expect(page.getByLabel('开始位置')).toHaveValue('0.5');
});

test('视频切点拖放搜索到的三分屏和黑白转场，撤销保留已加的特效', async ({ page }) => {
  const lane = page.locator('[data-visual-layer-id=top]');
  await page.getByLabel('搜索特效').fill('三分屏');
  await page.getByRole('button', { name: '上下三分屏' }).dragTo(lane, { targetPosition: { x: 50, y: 25 } });
  await expect(page.locator('.picture-block[aria-label="上下三分屏"]')).toHaveCount(1);
  await page.getByLabel('搜索转场').fill('黑白');
  await page.getByRole('button', { name: '黑白切换' }).dragTo(lane, { targetPosition: { x: 100, y: 25 } });
  await expect(lane.locator('.clip-cut')).toHaveAccessibleName(/黑白切换/);
  await page.getByText('撤销画面编辑').click();
  await expect(lane.locator('.clip-cut')).toHaveCount(0);
  await expect(page.locator('.picture-block[aria-label="上下三分屏"]')).toHaveCount(1);
});

test('视频切点拖放、替换、移动、撤销和删除转场，空白处不添加', async ({ page }) => {
  const lane = page.locator('[data-visual-layer-id=top]');
  const marker = lane.locator('.clip-cut');
  const source = page.getByRole('button', { name: '快速推近' });
  const to = (x: number) => ({ targetPosition: { x, y: 25 } });
  await source.dragTo(lane, to(400));
  await expect(marker).toHaveCount(0);
  await source.dragTo(lane, to(108));
  await expect(marker).toHaveCount(1);
  await expect(marker).toHaveAttribute('aria-pressed', 'true');
  const center = async () => {
    const box = (await marker.boundingBox())!;
    return box.x + box.width / 2 - (await lane.boundingBox())!.x;
  };
  expect(await center()).toBeCloseTo(100, 0);
  await page.getByRole('button', { name: '交错闪白' }).dragTo(lane, to(100));
  await expect(marker).toHaveAccessibleName(/交错闪白/);
  await marker.dragTo(lane, to(190));
  await expect(marker).toHaveCount(1);
  await expect(marker).toHaveAttribute('aria-pressed', 'true');
  expect(await center()).toBeCloseTo(200, 0);
  await page.getByText('撤销画面编辑').click();
  expect(await center()).toBeCloseTo(100, 0);
  await marker.click();
  await page.getByRole('button', { name: '移除转场' }).click();
  await expect(marker).toHaveCount(0);
  await expect(lane.locator('.video')).toHaveCount(3);
  await expect(page.getByRole('alert')).toBeEmpty();
});

test('文件拖入当前轨和新轨，保留文件顺序、指针时间和 Shift，不触发切机位', async ({ page }) => {
  const dataTransfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    for (const name of ['1.ts', '2.mxf', '3.tga']) data.items.add(new File(['sample'], name));
    return data;
  });
  const x = await page.locator('.tracks').evaluate(el => el.getBoundingClientRect().left + 155);
  for (const selector of ['.timeline-lane', '[data-new-visual-layer]']) {
    const lane = page.locator(selector).first();
    await lane.dispatchEvent('dragover', { dataTransfer });
    await lane.dispatchEvent('drop', { dataTransfer, clientX: x, shiftKey: true });
  }
  expect(await page.evaluate('window.pictureEdits()')).toEqual(['cameras', null].map(layer => ['files', ['1.ts', '2.mxf', '3.tga'], 1550, layer, true]));
  expect(await page.evaluate('window.pictureCalls()')).toEqual([]);
});

test('未播放、未保存：点击场景立即定位，连续点击同一位置仍能重新触发', async ({ page }) => {
  const first = page.locator('[data-id="camera-0"]');
  await first.click({ position: { x: 60, y: 25 } });
  await expect.poll(() => page.evaluate('window.pictureCalls()')).toEqual([{ kind: 'scene', scene: 'Camera 0' }]);
  expect(await page.evaluate('window.picturePosition()')).toBeCloseTo(2600, -1);
  await page.locator('[data-id="camera-1"]').click({ position: { x: 60, y: 25 } });
  await first.click({ position: { x: 60, y: 25 } });
  await first.click({ position: { x: 60, y: 25 } });
  await expect.poll(() => page.evaluate('window.pictureCalls()')).toEqual(['Camera 0', 'Camera 1', 'Camera 0', 'Camera 0'].map(scene => ({ kind: 'scene', scene })));
  expect(await page.evaluate('window.pictureEdits()')).toEqual([]);
  await expect(page.getByRole('alert')).toBeEmpty();
});

for (const mode of ['暂停', '播放']) test(`${mode}时点击场景交给同一播放器定位`, async ({ page }) => {
  await page.getByRole('button', { name: `${mode}状态` }).click();
  await page.locator('[data-id="camera-1"]').click({ position: { x: 60, y: 25 } });
  await expect.poll(() => page.evaluate('window.pictureCalls().map(call => call.kind)')).toEqual(['scrub']);
  expect(await page.evaluate('window.pictureCalls()[0].continuePlaying')).toBe(mode === '播放');
  expect(await page.evaluate('window.pictureCalls()[0].position')).toBeCloseTo(5600, -1);
  await expect(page.getByRole('alert')).toBeEmpty();
});

test('播放中拖动标尺继续播放，松手只定位一次并续播，取消拖动保持原播放', async ({ page }) => {
  await page.getByRole('button', { name: '播放状态' }).click();
  await page.evaluate("window.rulerPosition(2300, 'moving'); window.rulerPosition(5600, 'moving')");
  expect(await page.evaluate('window.picturePosition()')).toBe(5600);
  expect(await page.evaluate('window.pictureCalls()')).toEqual([]);
  await page.evaluate("window.rulerPosition(0, 'cancelled')");
  await expect.poll(() => page.evaluate('window.picturePosition()')).toBe(0);
  await page.evaluate("window.rulerPosition(3000, 'moving'); window.rulerPosition(6500, 'released'); window.rulerPosition(0, 'cancelled')");
  await expect.poll(() => page.evaluate('window.pictureCalls()')).toEqual([{ kind: 'scrub', position: 6500, continuePlaying: true }]);
});

test('移动和修剪只编辑，不误切画面；右键菜单也不触发定位', async ({ page }) => {
  const cue = page.locator('[data-id="camera-0"]');
  const box = await cue.boundingBox(); if (!box) throw new Error('没有场景片段');
  await page.mouse.move(box.x + 60, box.y + 25); await page.mouse.down();
  await page.mouse.move(box.x + 100, box.y + 25, { steps: 4 }); await page.mouse.up();
  await expect.poll(() => page.evaluate('window.pictureEdits().map(edit => edit[0])')).toEqual(['move']);
  const edge = await cue.locator('[data-edge="end"]').boundingBox(); if (!edge) throw new Error('没有修剪手柄');
  await page.mouse.move(edge.x + 3, edge.y + 25); await page.mouse.down();
  await page.mouse.move(edge.x - 30, edge.y + 25, { steps: 4 }); await page.mouse.up();
  await expect.poll(() => page.evaluate('window.pictureEdits().map(edit => edit[0])')).toEqual(['move', 'trim']);
  await cue.click({ button: 'right', position: { x: 60, y: 25 } });
  expect(await page.evaluate('window.pictureCalls()')).toEqual([]);
});

test('锁定轨道仍可定位；键盘激活定位到片段开头', async ({ page }) => {
  await page.getByRole('button', { name: '锁定轨道' }).click();
  await page.locator('[data-id="camera-1"]').click({ position: { x: 60, y: 25 } });
  await expect.poll(() => page.evaluate('window.pictureCalls()')).toEqual([{ kind: 'scene', scene: 'Camera 1' }]);
  await page.locator('[data-id="camera-0"]').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate('window.pictureCalls()')).toEqual([{ kind: 'scene', scene: 'Camera 1' }, { kind: 'scene', scene: 'Camera 0' }]);
  expect(await page.evaluate('window.picturePosition()')).toBe(2000);
  expect(await page.evaluate('window.pictureEdits()')).toEqual([]);
});

test('P1 工程未播放也能定位；开始跟随后不抢正在输出的画面', async ({ page }) => {
  await page.getByRole('button', { name: 'P1 工程', exact: true }).click();
  await page.locator('[data-id="camera-0"]').click({ position: { x: 60, y: 25 } });
  await expect.poll(() => page.evaluate('window.pictureCalls()')).toEqual([{ kind: 'scene', scene: 'Camera 0' }]);
  await page.getByRole('button', { name: 'P1 正在跟随', exact: true }).click();
  await page.locator('[data-id="camera-1"]').click({ position: { x: 60, y: 25 } });
  await expect(page.getByRole('alert')).toContainText('演出还没停止');
  expect(await page.evaluate('window.pictureCalls()')).toEqual([{ kind: 'scene', scene: 'Camera 0' }]);
});

test('200 条轨道、20000 个机位片段在四倍 CPU 降速下打开并切换', async ({ page }) => {
  const first = page.locator('[data-id="camera-0"]');
  await expect(first).toBeVisible();
  const elapsedMs = await page.evaluate(() => Math.round(performance.now() - performance.getEntriesByName('mount-start')[0]!.startTime));
  expect(await page.locator('.timeline-cue').count()).toBeLessThan(50);
  await first.click({ position: { x: 40, y: 25 } });
  await expect.poll(() => page.evaluate('window.pictureCalls()')).toEqual([{ kind: 'scene', scene: 'Camera 0' }]);
  console.log('20000 个机位片段，4 倍 CPU 降速，首次可见耗时', elapsedMs, 'ms');
});

test('多选素材不定位、不切机位，整组右键复制、撤销和 Alt 替换', async ({ page }) => {
  const clip = (id: number) => page.locator('[data-id="clip-' + id + '"]');
  const chosen = page.locator('[data-kind=clip][aria-pressed=true]');
  await clip(0).click({ modifiers: ['Control'] });
  await clip(2).click({ modifiers: ['Shift'] });
  await expect(chosen).toHaveCount(3);
  await clip(1).click({ modifiers: ['Control'] });
  await expect(chosen).toHaveCount(2);
  await clip(3).click({ modifiers: ['Control'] });
  await expect(chosen).toHaveCount(3);
  await clip(0).click({ button: 'right' });
  await page.getByText('在后方创建整组副本', { exact: true }).click();
  await expect.poll(() => page.evaluate('window.clipCount()')).toEqual(7);
  await expect(chosen).toHaveCount(3);
  await page.getByText('撤销画面编辑').click();
  await expect.poll(() => page.evaluate('window.clipCount()')).toEqual(4);
  const transfer = await page.evaluateHandle(() => {
    const data = new DataTransfer();
    data.setData('application/x-tblink-media-asset', 'replacement');
    return data;
  });
  await clip(1).dispatchEvent('drop', { dataTransfer: transfer, altKey: true });
  await expect(clip(1)).toContainText('新画面');
  await expect(clip(2)).toContainText('原画面');
  await clip(0).click({ modifiers: ['Control'] });
  await clip(0).click({ button: 'right' });
  await page.getByText('复制画面属性', { exact: true }).click();
  await clip(1).click({ modifiers: ['Control'] });
  await clip(1).click({ button: 'right' });
  await page.getByText('粘贴画面属性到选中片段', { exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('已粘贴画面属性');
  expect(await page.evaluate('window.pictureCalls()')).toEqual([]);
  expect(await page.evaluate('window.picturePosition()')).toBe(0);
});

test('视频切点的转场可在属性里直接改类型、强度、变速和启用状态', async ({ page }) => {
  const lane = page.locator('[data-visual-layer-id=top]');
  await page.getByRole('button', { name: '快速推近' }).dragTo(lane, { targetPosition: { x: 100, y: 25 } });
  const cut = lane.locator('.clip-cut');
  await expect(cut).toHaveAttribute('aria-pressed', 'true');
  await page.getByLabel('转场类型', { exact: true }).selectOption('cutMono');
  await expect(cut).toHaveAccessibleName(/黑白切换/);
  await page.getByLabel('强度数值').fill('35');
  await page.getByLabel('强度数值').press('Enter');
  await page.getByLabel('变速曲线').selectOption('smooth');
  await page.getByText('停用转场', { exact: true }).click();
  await expect(cut).toHaveAttribute('data-paused', 'true');
  await page.getByText('启用转场', { exact: true }).click();
  await expect(cut).toHaveAttribute('data-paused', 'false');
  await expect(page.getByLabel('强度数值')).toHaveValue('35');
  await expect(page.getByLabel('变速曲线')).toHaveValue('smooth');
  const slider = page.getByRole('slider', { name: '强度', exact: true });
  await slider.scrollIntoViewIfNeeded();
  const rect = (await slider.boundingBox())!;
  await page.mouse.move(rect.x + rect.width * 0.35, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width * 0.8, rect.y + rect.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(70);
  await page.getByText('撤销画面编辑').click();
  await expect(page.getByLabel('强度数值')).toHaveValue('35');
  await expect(page.getByLabel('变速曲线')).toHaveValue('smooth');
  await expect(cut).toHaveCount(1);
});

test('在视频切点下方拖到机位，选中机位再点击也加到机位', async ({ page }) => {
  const lane = page.locator('[data-visual-layer-id=cameras]');
  const source = page.getByLabel('画面特效').getByRole('button', { name: '故障错位', exact: true });
  await source.dragTo(lane, { targetPosition: { x: 250, y: 25 } });
  await expect(page.getByLabel('机位上的特效')).toHaveText('camera-0-glitch');
  await expect(page.getByLabel('开始位置')).toHaveValue('2.5');
  await expect(page.getByLabel('持续时间')).toHaveValue('1.5');
  await lane.locator('.timeline-cue').first().click({ position: { x: 50, y: 25 } });
  await page.evaluate('window.rulerPosition(2300)');
  await source.click();
  await expect(page.getByLabel('机位上的特效')).toHaveText('camera-0-glitch,camera-0-glitch');
  await expect(page.getByLabel('特效归属')).toBeEmpty();
});

test('选中旧机位后移动到下一段视频切点，点击下雪只在当前位置开始', async ({ page }) => {
  const lane = page.locator('[data-visual-layer-id=cameras]');
  await lane.locator('.timeline-cue').first().click({ position: { x: 50, y: 25 } });
  await page.evaluate('window.rulerPosition(5500)');
  await expect(page.getByLabel('添加特效的位置')).toHaveCount(0);
  await page.getByLabel('画面特效').getByRole('button', { name: '下雪', exact: true }).click();
  await expect(page.getByLabel('机位上的特效')).toHaveText('camera-1-snow');
  await expect(page.getByLabel('开始位置')).toHaveValue('5.5');
  await expect(page.getByLabel('持续时间')).toHaveValue('1.5');
  await expect(page.getByLabel('特效归属')).toBeEmpty();
});

test('视频切点多选后加特效不复制到其他已选片段的开头', async ({ page }) => {
  const clips = page.locator('[data-visual-layer-id=top] .timeline-clip.video');
  await clips.nth(0).click();
  await clips.nth(2).click({ modifiers: ['Control'] });
  await page.evaluate('window.rulerPosition(2500)');
  await page.getByLabel('画面特效').getByRole('button', { name: '故障错位', exact: true }).click();
  await expect(page.getByLabel('特效归属')).toHaveText('clip-2');
  await expect(page.getByLabel('开始位置')).toHaveValue('2.5');
  await expect(page.getByLabel('持续时间')).toHaveValue('0.5');
});

test('视频切点选择悬浮卡片可直接加到机位并调回原景', async ({ page }) => {
  const library = page.getByLabel('画面特效');
  await page.getByLabel('特效分类').selectOption('悬浮卡片');
  for (const name of ['悬浮分身', '双侧翻牌', '四角卡点', '胶片上浮']) {
    await expect(library.getByRole('button', { name, exact: true })).toBeVisible();
  }
  await page.evaluate('window.rulerPosition(5500)');
  await library.getByRole('button', { name: '悬浮分身', exact: true }).click();
  await expect(page.getByLabel('机位上的特效')).toHaveText('camera-1-floatingCards');
  const zoom = page.getByLabel('主画面推近数值');
  await zoom.fill('0');
  await zoom.press('Enter');
  await expect(zoom).toHaveValue('0');
  await expect(page.getByLabel('更换单层').locator('option')).toHaveCount(4);
});

test('视频切点悬浮卡片可逐张拖动、输入位置和复位，不影响其余三张', async ({ page }) => {
  await page.getByLabel('特效分类').selectOption('悬浮卡片');
  await page.evaluate('window.rulerPosition(5500)');
  await page.getByLabel('画面特效').getByRole('button',{name:'四角卡点', exact:true}).click();
  const handle=page.getByRole('button',{name:'移动左上卡片'});
  await expect(handle).toBeVisible();
  const x=page.getByLabel('卡片水平位置'), y=page.getByLabel('卡片垂直位置');
  await expect(x).toHaveValue('16');
  await handle.scrollIntoViewIfNeeded();
  const box=(await handle.boundingBox())!;
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width/2+24,box.y+box.height/2+32,{steps:4});
  await page.mouse.up();
  await expect(x).not.toHaveValue('16');
  await expect(y).not.toHaveValue('15');
  await x.fill('45');
  await x.press('Enter');
  const select=page.getByLabel('卡片位置',{exact:true});
  for (const [i, expected] of ['84','81','19'].entries()) {
    await select.selectOption(String(i+1));
    await expect(x).toHaveValue(expected);
  }
  await select.selectOption('0');
  await expect(x).toHaveValue('45');
  await page.getByRole('button',{name:'复位',exact:true}).click();
  await expect(x).toHaveValue('16');
  await expect(y).toHaveValue('15');
});

test('视频切点舞台预设可预览、收藏、调关键帧并保存到本机', async ({page})=>{
  const library=page.getByLabel('画面特效');
  await library.getByRole('button',{name:'动态示例'}).click();
  await page.getByLabel('搜索特效').fill('悬浮分身');
  const hit=library.getByRole('button',{name:'悬浮分身',exact:true});
  await hit.hover();
  await expect(library.getByText('悬浮分身 · 推荐 8 拍')).toBeVisible();
  await expect.poll(()=>library.locator('canvas').evaluate((el: HTMLCanvasElement)=>
    el.getContext('2d')!.getImageData(12,10,1,1).data[3])).toBe(255);
  await library.getByRole('checkbox',{name:'收藏悬浮分身'}).click();
  await page.getByLabel('特效分类').selectOption('收藏');
  await page.evaluate('window.rulerPosition(500)');
  await hit.click();
  await expect(page.getByLabel('持续时间',{exact:true})).toHaveValue('2.5');
  await expect(page.getByLabel('主画面推近数值')).toHaveValue('65');
  const size = page.getByLabel('卡片大小数值');
  await size.fill('115');
  await size.press('Enter');
  await expect(size).toHaveValue('115');
  await page.getByRole('button',{name:'加层',exact:true}).click();
  await page.getByLabel('效果层',{exact:true}).selectOption('1');
  const end = page.getByLabel('单层结束');
  await end.selectText();
  await end.pressSequentially('85');
  await end.press('Enter');
  await expect(end).toHaveValue('85');
  await page.getByRole('button',{name:'添加关键帧'}).click();
  await expect(page.getByLabel('编辑关键帧')).toHaveValue('50');
  await page.getByLabel('本机预设名').fill('副歌测试');
  await page.getByRole('button',{name:'保存预设'}).click();
  await page.getByLabel('搜索特效').fill('');
  await page.getByLabel('特效分类').selectOption('我的预设');
  await library.getByRole('button',{name:'副歌测试',exact:true}).hover();
  await expect(library.locator('.dance-sample')).toHaveText('副歌测试');
  await expect(page.getByLabel('片段属性').getByText(/编译失败|无法使用显卡|ERROR:/)).toHaveCount(0);
});
