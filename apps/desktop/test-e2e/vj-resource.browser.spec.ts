import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test('VJ 在窄侧栏挑视频、拖放静音片段，与实时场景和输出分开操作', async ({ page }) => {
  const bundle = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import { useState } from 'react';
    import { createRoot } from 'react-dom/client';
    import { createEmptyLinkProject, DEFAULT_VJ_MIX, parseLinkProject } from '@tb/schema';
    import { TimelineStateIndex } from '@tb/core/link';
    import { ResourceLibrary } from './src/renderer/src/link/components/ResourceLibrary';
    import { VjMidiTrigger } from './src/renderer/src/link/components/VjMidiTrigger';
    import { useVjMixer } from './src/renderer/src/link/components/VjMixer';
    import { VjPreviewStage, VjOutputStage } from './src/renderer/src/link/components/VjStage';
    import { ContentTracks, contentEditRules } from './src/renderer/src/link/components/ContentTracks';
    import { EditorPlayhead } from './src/renderer/src/link/components/editor-playhead';
    import { TimelineScroll } from './src/renderer/src/link/components/timeline-scroll';
    import { createWorkspaceActions } from './src/renderer/src/link/components/workspace-actions';
    import { useDocumentStore } from './src/renderer/src/link/stores/document-store';
    import { useIntegrationStore } from './src/renderer/src/link/stores/integration-store';
    import { linkDesktopViewModel as desktop } from './src/renderer/src/link/view-models/link-desktop-view-model';
    import './src/renderer/src/styles/layers.css';
    import './src/renderer/src/styles/tokens.css';
    import './src/renderer/src/link/ui/ui.css';
    import './src/renderer/src/link/link.css';
    import './src/renderer/src/link/interface.css';
    const asset = (id, name, kind) => ({ id, name, kind, folderId: 'set', sha256: 'a'.repeat(64),
      relativePath: 'assets/' + name, byteLength: 12, ...(kind !== 'image' ? {durationMs:1000} : {}), ...(kind !== 'audio' ? {width:640,height:360} : {}) });
    const initial = parseLinkProject({ ...createEmptyLinkProject('VJ'), mediaFolders: [{id:'set', name:'收藏', parentId:null}],
      mediaAssets: [asset('film', 'Live.mp4', 'video'), asset('music', 'Live.wav', 'audio'), asset('still', 'Live.png', 'image')],
      rundown:[{id:'song',title:'节目',visualLayers:[{id:'main',name:'主轨'}], cues:[{id:'cam',name:'Camera',layerId:'main',
        timecode:{hours:0,minutes:0,seconds:0,frames:0},durationMs:1000,actions:[{id:'cut',label:'切机位',kind:'obs.setProgramScene',sceneName:'Camera'}]}]}] });
    useDocumentStore.getState().setProject(initial, null);
    useIntegrationStore.setState({profile:{midiPortProfiles:[{id:'vj-output',direction:'output',portName:'VJ Bus'}]}});
    const inventory = { scenes:['Camera','VJ Live','团播联动台输出'], inputs:['Receiver'], inputKinds:{Receiver:'spout_capture'},videoSettings:{baseWidth:1080,baseHeight:1920},
      sceneItems:{'VJ Live':['Group'],Group:['Receiver']}, filters:{},inputAudioStates:{},transitions:[],sourceSizes:{} };
    const monitor = {monitorName:'LED',monitorIndex:1,monitorWidth:1920,monitorHeight:1080,monitorPositionX:1920,monitorPositionY:0};
    const calls = window.vjCalls = [], noop = () => {};
    window.vjItem = () => useDocumentStore.getState().project.rundown[0];
    window.vjConfiguration = () => useDocumentStore.getState().project.vj;
    desktop.getObsSourceScreenshot = async () => { throw new Error('VJ uses the shared program monitor'); };
    const sampleFrame = document.createElement('canvas').toDataURL();
    let mixerState = { A:null, B:null, mix:DEFAULT_VJ_MIX, outputs:[] };
    desktop.readVjEngine = async () => mixerState;
    desktop.onVjEngineState = listener => { window.publishVjState = listener; return noop; };
    desktop.readVjFrame = async target => { if (target !== null) calls.push(['frame',target]); return sampleFrame; };
    desktop.resolveMediaAssetUrl = async () => sampleFrame;
    desktop.ensureMediaThumbnailUrl = async () => sampleFrame;
    desktop.launchVjClip = async payload => { calls.push(['launch',payload]); mixerState = {...mixerState,[payload.deck]:payload.label}; return mixerState; };
    desktop.launchVjGroup = async group => { calls.push(['group',group]); mixerState = {...mixerState,mix:group.mix}; return mixerState; };
    desktop.setVjMix = async mix => { calls.push(['mix',mix]); mixerState = {...mixerState,mix}; return mixerState; };
    desktop.mapVjOutput = async output => {
      calls.push(['mapping',output]);
      mixerState = {...mixerState,outputs:[...mixerState.outputs.filter(screen=>screen.index!==output.monitor.monitorIndex),
        {...mixerState.outputs.find(screen=>screen.index===output.monitor.monitorIndex),index:output.monitor.monitorIndex,label:output.monitor.monitorName,slice:output.slice,mesh:output.mesh ?? undefined,regions:output.regions}]};
    };
    let dragTarget;
    desktop.dragVjGeometry = async request => {
      calls.push(['drag',request]);
      if(request.phase==='begin') dragTarget=request;
      if(request.phase!=='finish') return null;
      const index=dragTarget.monitor.monitorIndex;
      const screen=mixerState.outputs.find(output=>output.index===index);
      const {kind,value}=request.geometry;
      const regions=screen.regions.map(region=>region.id===dragTarget.regionId
        ? {...region,[kind]:kind==='look'?{flipX:false,flipY:false,opacity:1,...region.look,...value}:kind==='slice'?{...region.slice,...value}:value}:region);
      mixerState={...mixerState,outputs:mixerState.outputs.map(output=>output===screen?{...screen,regions}:output)};
      window.publishVjState?.(mixerState);
      return regions;
    };
    desktop.setVjTestPattern = async output => {
      calls.push(['pattern',output]); mixerState = {...mixerState,outputs:mixerState.outputs.map(screen=>
        screen.index===output.monitor.monitorIndex?{...screen,test:output.enabled,identifying:output.identify==='show',confirmed:screen.confirmed||output.identify==='confirm'}:screen)};
    };
    desktop.readObsProjectorDisplays = async () => ({connection:5,monitors:[monitor,{...monitor, monitorIndex:2,monitorName:'LED 2',monitorPositionX:3840}]});
    desktop.openObsProjector = async input => { calls.push(['projector',input]); };
    const playhead = new EditorPlayhead(4000), scroll = new TimelineScroll();
    function Harness() {
      const mixer = useVjMixer('connected');
      const [selectedAssetId, setSelectedAssetId] = useState(null);
      const [inspectorHost, setInspectorHost] = useState(null);
      const project = useDocumentStore(state => state.project), item = project.rundown[0], doc = useDocumentStore.getState();
      const actions = createWorkspaceActions({project, item, projectPath:null, documentId:doc.documentId, execute:doc.execute, playheadMs:4000, cue:null,
        notify:(message,tone) => calls.push(['notice',message,tone]), setSelectedCueId:noop, setSelectedClipId:noop, setSelectedAssetId:noop, setSelectedObsResource:noop});
      return <><aside id="dock"><ResourceLibrary section="vj" onSection={noop} hasProgram
        vjWorkspace={{inspectorHost,mixer, cues:item.cues, frameRate:project.timebase.frameRate, onSelectCue:noop, onTool:noop, schedule:actions.addVjCue}}
        midiTrigger={<VjMidiTrigger onAdd={actions.addMidiCue} onSend={async a => {calls.push(['midi',a]);}} />}
        folders={project.mediaFolders} assets={project.mediaAssets} inventory={inventory} obsStatus="connected" assetAvailability={null} projectPath="C:/project.tblink"
        selectedAssetId={selectedAssetId} selectedObsResourceId={null} onSelectAsset={setSelectedAssetId} onSelectObsResource={noop} onAddObsResource={actions.addObsResource}
        onImport={(files,folder,mode) => calls.push(['import',mode,files.map(f=>f.name)])} onRefreshObs={() => calls.push(['refresh'])}
        onAddVjMaterial={actions.addVjMaterial} onAddAssetToTimeline={(id,quiet)=>actions.addAssetClip(id,4000,undefined,quiet)} /></aside>
        <main id="workbench"><div id="panels"><VjPreviewStage asset={project.mediaAssets.find(a=>a.id===selectedAssetId)??null} assets={project.mediaAssets} mixer={mixer} projectPath="C:/project.tblink" lowPower={false}/>
          <div id="program-picture"/><VjOutputStage mixer={mixer} lowPower={false} mappingPreview/><aside className="vj-inspector-host" id="inspector" ref={setInspectorHost}/></div>
          <div id="tracks"><ContentTracks group={{ selected: new Set(), select: noop }} layers={item.visualLayers} clips={item.referenceMediaClips} cues={item.cues}
          assets={new Map(project.mediaAssets.map(asset=>[asset.id,asset]))} frameRate={project.timebase.frameRate} durationMs={20000}
          playhead={playhead} timelineState={new TimelineStateIndex(project,item).at(0)} airtime={new Map()} onAirtime={null}
          pending={new Set()} pendingMark={{text:'',title:''}} selectedClipId={null} selectedCueId={null} beatSnapPoints={[]} markerSnapPoints={[]} playing={false}
          rules={contentEditRules(project,'song')} viewport={{viewportRef:{current:document.querySelector('#tracks')}, pixelsPerSecond:20, scroll,
            view:{left:0,top:0,width:1000,height:500},timeAtClientX:()=>8000,scrollLeftTo:noop,maxScrollLeft:()=>0}}
          tracks={{start:0,lightingIndex:100,lightingHeight:0,coveredTop:0}} snap={{enabled:false,thresholdMs:0}} lanePointer={{}} focusTimeline={noop}
          onDropAsset={actions.addAssetClip} onDropObsResource={actions.addObsResource} /></div></main></>;
    }
    createRoot(document.getElementById('root')).render(<Harness />);
  ` }, bundle: true, write: false, outfile: 'vj-resource.js', platform: 'browser', jsx: 'automatic',
  alias: { '@tb/core/link': resolve('../../packages/core/src/link-public.ts'), '@tb/schema': resolve('../../packages/schema/src/index.ts') },
  define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/vj') } });
  page.on('pageerror', error => { throw error; });
  await page.setViewportSize({width: 1280, height: 720});
  await page.route('http://127.0.0.1/vj', route => route.fulfill({contentType:'text/html',body:'<meta charset="utf-8"><div id="root"></div>'}));
  await page.goto('http://127.0.0.1/vj');
  await page.addStyleTag({content:bundle.outputFiles.find(f => f.path.endsWith('.css'))!.text});
  await page.addStyleTag({content:'#root{display:grid;grid-template-columns:212px 1fr;height:100vh} #dock{overflow:hidden;display:flex} #panels{display:grid;grid-template-columns:minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) 260px;height:285px} #panels>*{overflow:auto} #tracks{padding:40px} #tracks .timeline-lane,#tracks .timeline-new-layer-drop{position:relative;min-height:60px;display:block}'});
  await page.addScriptTag({content:bundle.outputFiles.find(f => f.path.endsWith('.js'))!.text});
  const button = (name: string) => page.getByRole('button', {name, exact:true});
  const checkPanelWidth = async (): Promise<void> => {
    const overflow = await page.locator('.vj-resource-panel, .vj-tool-content').evaluateAll(panels =>
      Math.max(...panels.map(panel => panel.scrollWidth - panel.clientWidth)));
    expect(overflow).toBeLessThanOrEqual(1);
  };
  await expect(page.getByRole('navigation', {name: '编辑器素材菜单'})).toHaveCount(0);
  for (const section of ['素材','触发矩阵','直播场景','MIDI 触发','LED 输出','混合与效果']) await expect(button(section)).toBeInViewport();
  await checkPanelWidth();
  const library = page.getByLabel('VJ 素材库');
  await expect(library.getByText('Live.wav')).toHaveCount(0);
  const row = library.locator('.asset-row').filter({hasText:'Live.mp4'});
  await expect(row).toBeInViewport();
  const fileChooser = page.waitForEvent('filechooser');
  await button('导入素材').click();
  await (await fileChooser).setFiles(['one.mp4','two.png'].map(name => ({name,mimeType:name.endsWith('.png') ? 'image/png' : 'video/mp4',buffer:Buffer.from('test')})));
  expect(await page.evaluate('window.vjCalls')).toContainEqual(['import','vj-library',['one.mp4','two.png']]);
  await row.dragTo(page.locator('[data-visual-layer-id="main"]'));
  await row.dragTo(page.locator('[data-new-visual-layer]'));
  await expect.poll(() => page.evaluate('window.vjItem().referenceMediaClips.map(c=>[c.layerId==="main",c.embeddedAudioEnabled])'))
    .toEqual([[true,false],[false,false]]);
  expect(await page.evaluate('Boolean(window.vjItem().referenceAudio)')).toBe(false);
  await library.getByRole('button', { name: '添加素材 Live.png 到时间线' }).click();
  expect(await page.evaluate('window.vjItem().referenceMediaClips.find(c=>c.assetId==="still").durationMs')).toBe(5000);
  await library.getByText('Live.png', { exact: true }).click();
  await page.getByLabel('停留时长（秒）').fill('2.5');
  await button('添加到直播时间线').click();
  expect(await page.evaluate('window.vjItem().referenceMediaClips.filter(c=>c.assetId==="still").map(c=>c.durationMs)')).toEqual([5000, 2500]);
  await button('直播场景').click();
  await checkPanelWidth();
  const scene = page.getByLabel('接收 VJ 的 OBS 场景');
  await expect(scene.locator('optgroup[label="含 Spout2 Capture"] option')).toHaveText('VJ Live');
  await expect(button('在播放头添加场景')).toBeDisabled();
  await scene.selectOption('VJ Live');
  await expect(page.getByText('更新快照')).toHaveCount(0);
  await page.getByText('拖入时间线', { exact: true }).dragTo(page.locator('[data-new-visual-layer]'));
  await expect.poll(() => page.evaluate('window.vjItem().cues.find(c=>c.actions[0]?.sceneName==="VJ Live")?.timecode.seconds')).toBe(8);
  await button('在播放头添加场景').click();
  expect(await page.evaluate('window.vjItem().cues.at(-1).actions[0].sceneName')).toBe('VJ Live');
  await button('MIDI 触发').click();
  await checkPanelWidth();
  await expect(page.getByRole('region', {name:'跟歌触发 Resolume'})).toBeInViewport();
  await page.getByLabel('片段名称（选填）').fill('主歌');
  await page.getByLabel('音符', {exact:true}).fill('64');
  await button('发送学习音符').click();
  expect(await page.evaluate('window.vjCalls.find(c=>c[0]==="midi")[1]')).toMatchObject({kind:'midi.noteOn',note:64,portProfileId:'vj-output'});
  await button('在播放头添加触发点').click();
  expect(await page.evaluate('window.vjItem().cues.find(c=>c.actions[0]?.kind==="midi.noteOn").timecode.seconds')).toBe(4);
  await button('素材').click();
  await library.getByText('Live.png', { exact: true }).click();
  await expect(page.getByRole('region', { name: 'VJ 素材预览' }).getByRole('img', { name: 'Live.png' })).toBeVisible();
  await button('触发 B').click();
  await expect(page.getByText('请到 OBS 投影设置中确认显示器')).toBeVisible();
  expect(await page.evaluate('window.vjCalls.find(c=>c[0]==="launch")[1]')).toMatchObject({deck:'B', kind:'image'});
  await button('触发矩阵').click();
  await page.getByRole('group', { name:'现场触发矩阵' }).getByRole('button', { name:'Live.png', exact:true }).click();
  await button('在播放头加 A').click();
  expect(await page.evaluate('window.vjItem().cues.find(c=>c.actions[0]?.kind==="vj.launch")')).toMatchObject({
    timecode: { seconds:4 }, actions:[{ kind:'vj.launch', deck:'A', loop:true, assetId:'still', take:true }]
  });
  await button('Live.png · 播放到 A').click();
  await expect.poll(() => page.evaluate('window.vjCalls.filter(c=>c[0]==="launch").at(-1)?.[1]')).toMatchObject({ deck:'A', take:true });
  await button('混合与效果').click();
  await page.getByText('图层 B', { exact: true }).click();
  await page.locator('details[open]').getByLabel('混合模式').selectOption('screen');
  await expect.poll(() => page.evaluate('window.vjCalls.find(c=>c[0]==="mix")?.[1].B.blend')).toBe('screen');
  const chain = page.getByRole('region', { name:'图层 B 效果链' });
  await chain.getByRole('button', { name:'调色', exact:true }).click();
  await chain.getByRole('button', { name:'锐化', exact:true }).click();
  await expect.poll(() => page.evaluate('window.vjCalls.filter(c=>c[0]==="mix").at(-1)?.[1].B.effects.map(e=>e.kind)')).toEqual(['color','sharpen']);
  await button('LED 输出').click();
  await checkPanelWidth();
  const mapDisplay = page.getByLabel('OBS 投影显示器');
  await mapDisplay.selectOption('1');
  await page.getByText('分区或校正', {exact:true}).click();
  await page.getByLabel('右边界（%）').fill('50');
  await button('输出到此屏').click();
  await mapDisplay.selectOption('2');
  await page.getByLabel('左边界（%）').fill('50');
  await page.getByRole('switch', { name:'网格校正' }).check();
  await page.getByLabel('横向（%）').fill('65');
  await button('输出到此屏').click();
  expect(await page.evaluate('window.vjCalls.filter(c=>c[0]==="mapping").map(c=>[c[1].monitor.monitorIndex,c[1].slice.left,c[1].slice.right])')).toEqual([[1,0,50],[2,50,100]]);
  await page.getByLabel('大屏监看来源').selectOption('2');
  await expect(page.getByRole('img', { name: 'OBS 投影画面' })).toBeVisible();
  expect(await page.evaluate('window.vjCalls.filter(c=>c[0]==="mapping").at(-1)[1].mesh[4]')).toEqual({x:65,y:50});
  expect(await page.evaluate('window.vjCalls.filter(c=>c[0]==="frame").at(-1)[1]')).toBe(2);
  await button('添加区域').click();
  await page.getByLabel('区域画面来源').selectOption('asset');
  await page.getByLabel('区域素材', {exact:true}).selectOption('still');
  const canvas = page.getByRole('region', {name:'VJ 素材预览'}).getByRole('img', { name: '拖动画布调整素材位置与缩放' });
  await expect(canvas.locator('image')).toBeAttached();
  await canvas.locator('.vj-look-bounds').dragTo(canvas.locator('.vj-look-handle').first());
  await expect(page.getByLabel('横向位置（%）')).not.toHaveValue('0');
  await page.getByLabel('横向位置（%）').fill('18');
  await page.getByLabel('纵向位置（%）').fill('-12.5');
  await page.getByLabel('纵向缩放（%）').fill('125');
  await page.getByRole('switch', {name:'水平镜像'}).check();
  await page.getByRole('switch', {name:'垂直镜像'}).check();
  await page.getByText('多边形遮罩', {exact:true}).click();
  await page.getByRole('switch', {name:'启用遮罩'}).check();
  await button('应用映射').click();
  await expect.poll(() => page.evaluate('window.vjConfiguration().screens.find(s=>s.index===2).regions[1].mask.length')).toBe(4);
  await expect(page.getByRole('img', { name: 'OBS 区域输出' })).toBeVisible();
  await expect.poll(() => page.evaluate('window.vjCalls.filter(c=>c[0]==="frame").at(-1)[1]')).toMatchObject({monitorIndex:2,regionId:expect.any(String)});
  expect(await page.evaluate('window.vjConfiguration().screens.find(s=>s.index===2).regions[1]')).toMatchObject({
    source:{kind:'asset',assetId:'still'}, look:{x:18,y:-12.5,scaleY:125,flipX:true,flipY:true}
  });
  const mappings = () => page.evaluate<number>('window.vjCalls.filter(c=>c[0]==="mapping").length');
  const duringDrag = () => page.evaluate<number>('window.vjCalls.filter(c=>c[0]==="drag" && ["begin","move"].includes(c[1].phase)).length');
  const finishes = () => page.evaluate<number>('window.vjCalls.filter(c=>c[0]==="drag" && c[1].phase==="finish").length');
  await button('在右侧摆位').click();
  const output = page.getByRole('img', {name:'拖动大屏区域'});
  const box = output.locator('.vj-region-outline[data-selected=true] .vj-region-box');
  await expect(box).toBeVisible();
  const previousCount = await mappings();
  const area = (await box.boundingBox())!;
  const previousX = await box.getAttribute('x');
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width * 0.78, area.y + area.height / 2, {steps:5});
  await expect(box).not.toHaveAttribute('x', previousX!);
  await expect.poll(duringDrag).toBeGreaterThan(0);
  expect(await finishes()).toBe(0);
  expect(await mappings()).toBe(previousCount);
  await page.mouse.up();
  await expect.poll(finishes).toBe(1);
  await expect.poll(() => page.evaluate<number>('window.vjConfiguration().screens.find(s=>s.index===2).regions[1].destination.left')).toBeGreaterThan(25);
  await library.locator('.asset-row').filter({hasText:'Live.mp4'}).dragTo(box);
  await expect.poll(() => page.evaluate('window.vjConfiguration().screens.find(s=>s.index===2).regions[1].source.assetId')).toBe('film');
  await expect(box).toBeVisible();
  await button('取景框').click();
  const crop = page.getByRole('img', {name:'拖动取景框'});
  const rightEdge = crop.locator('.vj-region-handle[data-x="1"][data-y="0"]');
  const edge = (await rightEdge.boundingBox())!;
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2);
  await page.mouse.down();
  await page.mouse.move(edge.x - 22, edge.y + edge.height / 2, {steps:4});
  await page.mouse.up();
  await expect.poll(() => page.evaluate<number>('window.vjConfiguration().screens.find(s=>s.index===2).regions[1].slice.right')).toBeLessThan(100);
  await button('移动与缩放').click();
  const rotation = canvas.locator('.vj-rotation-handle');
  await rotation.scrollIntoViewIfNeeded();
  await expect(button('应用映射')).toBeEnabled();
  const handle = (await rotation.boundingBox())!;
  expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.getAttribute('class'), {
    x: handle.x + handle.width / 2, y: handle.y + handle.height / 2
  })).toBe('vj-rotation-handle');
  const beforeRotation = await rotation.getAttribute('cx');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  const rotationMoves = await duringDrag();
  await page.mouse.move(handle.x + 24, handle.y + 20, {steps:4});
  await expect(rotation).not.toHaveAttribute('cx', beforeRotation!);
  await expect.poll(duringDrag).toBeGreaterThan(rotationMoves);
  expect(await page.evaluate<number>('window.vjConfiguration().screens.find(s=>s.index===2).regions[1].look.rotation')).toBe(0);
  await page.mouse.up();
  await expect.poll(() => page.evaluate<number>('window.vjConfiguration().screens.find(s=>s.index===2).regions[1].look.rotation')).not.toBe(0);
  await button('显示校正测试图').click();
  await expect(button('关闭校正测试图')).toBeVisible();
  await button('关闭校正测试图').click();
  await button('显示屏幕编号').click();
  await button('就是这块屏').click();
  await page.getByLabel('OBS 投影来源').selectOption('scene');
  const display = page.getByLabel('LED 显示器');
  await expect(display).toHaveValue('');
  await expect(button('投影到所选显示器')).toBeDisabled();
  await display.selectOption('1');
  await expect(button('投影到所选显示器')).toBeDisabled();
  await page.getByRole('combobox', {name:'OBS 投影场景'}).selectOption({label:'VJ Live'});
  await button('投影到所选显示器').click();
  expect(await page.evaluate('window.vjCalls.filter(c=>c[0]==="projector").map(c=>[c[1].sceneName,c[1].monitor.monitorIndex])')).toEqual([['VJ Live',1]]);
  await button('刷新显示器').click();
  await expect(display).toHaveValue('');
  await button('混合与效果').click();
  await button('添加图层').click();
  await expect(page.getByText('图层 C', {exact:true})).toBeVisible();
  await button('整组换场').click();
  await button('新建换场').click();
  await page.getByLabel('换场名称').fill('副歌整组');
  await page.getByLabel('图层 A', {exact:true}).selectOption({label:'Live.png'});
  await page.getByLabel('图层 C', {exact:true}).selectOption({label:'Live.png'});
  await page.getByText('换场屏幕与区域', {exact:true}).click();
  await page.getByLabel('换场屏幕').selectOption('2');
  await page.getByLabel('换场区域').selectOption({label:'区域 2'});
  await expect(page.getByRole('switch', {name:'水平镜像'})).toBeChecked();
  await page.getByLabel('区域画面来源').selectOption('layer');
  await page.getByLabel('区域图层').selectOption('C');
  await button('保存换场').click();
  await button('整组上屏').click();
  await expect.poll(() => page.evaluate('window.vjCalls.find(c=>c[0]==="group")?.[1].clips.map(clip=>clip.deck)')).toEqual(['A','C']);
  expect(await page.evaluate('window.vjCalls.find(c=>c[0]==="group")[1].screens.find(s=>s.index===2).regions[1]')).toMatchObject({
    source:{kind:'layer',deck:'C'}, look:{x:18,flipX:true}
  });
  await button('加到播放头').click();
  expect(await page.evaluate('window.vjItem().cues.some(c=>c.actions[0].kind==="vj.group")')).toBe(true);
  await button('混合与效果').click();
  await button('恢复保存配置').click();
  await expect.poll(() => page.evaluate('window.vjCalls.filter(c=>c[0]==="mapping").at(-1)[1].regions.length')).toBe(2);
});
