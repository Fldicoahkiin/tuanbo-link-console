import { expect, test, type Locator, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

let script: string, styles: string;
test.beforeAll(async () => {
  const result = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { createEmptyLinkProject, createLightingDocument, lightingTrackSchema, parseLinkProject } from '@tb/schema';
      import { editClipPicturesCommand, placeClipBundleCommand, placeContentCommand, setLightingCommand, TimelineStateIndex } from '@tb/core/link';
      import { useDocumentStore } from './src/renderer/src/link/stores/document-store';
      import { usePictureSelection } from './src/renderer/src/link/components/usePictureSelection';
      import { pictureRowActions } from './src/renderer/src/link/components/picture-tracks';
      import { useAudioEditor } from './src/renderer/src/link/components/useAudioEditor';
      import { EditorPlayhead } from './src/renderer/src/link/components/editor-playhead';
      import { contentEditRules } from './src/renderer/src/link/components/ContentTracks';
      import { keyRouter } from './src/renderer/src/link/keys/key-router';
      import { ReferenceTimeline } from './src/renderer/src/link/components/ReferenceTimeline';
      import './src/renderer/src/styles/layers.css';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/lighting.css';
      import './src/renderer/src/link/timeline-editing.css';
      import './src/renderer/src/link/interface.css';
      keyRouter.setPage('cues');
      keyRouter.install(window);
      const tc = seconds => ({ hours:0, minutes:0, seconds, frames:0 });
      const base = parseLinkProject({ ...createEmptyLinkProject('节目'), playbackSource:'internal',
        mediaAssets:[{id:'a',name:'画面',kind:'image',relativePath:'a.png',width:120,height:120,byteLength:1234,sha256:'a'.repeat(64)}],
        rundown:[{id:'s',title:'测试',visualLayers:[{id:'c',name:'机位'},{id:'v',name:'素材'},{id:'k',name:'已锁',locked:true}],
          referenceAudio:{assetId:'music',relativePath:'music.wav',durationMs:10000,sha256:'b'.repeat(64)},
          cues:[1,4,1].map((start,i)=>({id:'c'+i,name:'机位'+i,layerId:i===2?'k':'c',timecode:tc(start),durationMs:2000,
            actions:[{id:'a'+i,label:'切换',kind:'obs.setProgramScene',sceneName:'机位'+i}]})),
          referenceMediaClips:[{id:'m',label:'图片',assetId:'a',layerId:'v',startTimecode:tc(1),durationMs:4000}]}] });
      const light = createLightingDocument();
      light.markers.push({id:'p',name:'记号',startMs:2000,endMs:null});
      light.tracks = [lightingTrackSchema.parse({ id:'l', kind:'ma2', name:'灯光', color:'#ba8fff', group:'', muted:false,
        solo:false, locked:false, channel:1, portProfileId:'', controller:7, noteNames:{},
        clips:[{id:'lc', name:'灯光', start:0, duration:5000, timeLock:'time', muted:false,
          events:[{id:'light', kind:'ma2', at:1800, sequence:7, cue:'1', executor:'1.101', label:'灯光点', action:'goto'}]}] })];
      const project = setLightingCommand('s',light).execute(base);
      useDocumentStore.getState().setProject(project,null);
      const head = new EditorPlayhead();
      const fail = message => { throw Error(message); };
      function Timeline(){
        const {project,execute,undo}=useDocumentStore();
        const item=project.rundown[0], timeline=new TimelineStateIndex(project,item);
        const [playing,play]=useState(false);
        const audio=useAudioEditor(item,'show.tblink',playing,fail);
        const [lights,selectLight]=useState(null);
        const p=usePictureSelection(project,false,item,audio.setSelectedId,selectLight);
        const group={selected:p.selected,select:p.selectClips,editPicture:(ids,edit)=>execute(editClipPicturesCommand('s',ids,edit)),
          place:(bundle,at,op)=>{const placed=placeClipBundleCommand('s',bundle,at,op);execute(placed.command);return placed.ids;}};
        const reset=()=>{p.selectClips([]);audio.select(null);};
        const panel=pictureRowActions(p.rows,p.selectedBlocks??p.selectedBlock,p.selectBlock,group,fail,timeline,'30',fail);
        const addCut=()=>{
          execute(placeContentCommand('s',{clip:{...item.referenceMediaClips[0],id:'m2',startTimecode:tc(5)}},{track:'v'}));
          group.editPicture(['m2'],{transition:'cutZoom',durationMs:600});
        };
        const addFar=()=>execute(placeContentCommand('s',{cue:{...item.cues[0], id:'c3', name:'远端', timecode:tc(34),
          actions:[{...item.cues[0].actions[0],id:'far',sceneName:'远端'}]}},{track:'c'}));
        const [wide,expand]=useState(false);
        return <><button onClick={undo}>撤销</button><button onClick={()=>group.editPicture(['m'],{effect:'haze',atMs:1000})}>加特效</button>
          <button onClick={addCut}>加转场</button><button onClick={()=>{addFar();expand(true)}}>加远端机位</button>
          <button onClick={()=>play(true)}>模拟播放</button>
          <div style={{height:530,width:wide?540:'auto',display:'grid',gridTemplateRows:'0 0 1fr'}}><ReferenceTimeline workspaceMode="visual" externalTransport
          projectPath={null} assets={project.mediaAssets} clips={item.referenceMediaClips} cues={item.cues} layers={item.visualLayers}
          timelineState={timeline.at(0)} geometry={timeline.geometry} playhead={head} frameRate="30" durationMs={wide?60000:10000}
          airtime={new Map()} onAirtime={null} pending={new Set()} editRules={contentEditRules(project,item.id)}
          musicItem={item} playing={playing} onPlayingChange={()=>{}} onPlaybackError={fail} onHint={fail}
          audioEditor={audio} onSelectAudio={id=>audio.select(id)} referenceAudio={null}
          lighting={{document:item.lighting,selectedClipId:lights,onSelect:(_,id)=>selectLight(id),onChange:doc=>execute(setLightingCommand('s',doc))}}
          group={group} pictureRows={panel} onTrackCommand={execute}
          selectedClipId={p.selectedClipId} selectedCueId={p.selectedCueId} onSelectClip={p.setSelectedClipId} onSelectCue={p.setSelectedCueId}
          onPlayheadChange={ms=>head.set(ms)} onDeselect={reset} /></div></>;
      }
      createRoot(document.getElementById('root')).render(<Timeline/>);
    ` },
    bundle: true, write: false, outfile: 'editor-selection.js', platform: 'browser', jsx: 'automatic',
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/view') },
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  script = result.outputFiles.find(f => f.path.endsWith('.js'))!.text;
  styles = result.outputFiles.find(f => f.path.endsWith('.css'))!.text;
});

test.beforeEach(async ({ page }) => {
  page.on('pageerror', error => { throw error; });
  await page.route('http://127.0.0.1/view', route => route.fulfill({ contentType:'text/html', body:`<meta charset="UTF-8"><main id="root"></main>
    <script>window.tbLink={getAutomaticMusicStatus:async()=>({jobs:[]}),onAutomaticMusicJob:()=>()=>{}}</script>` }));
  await page.goto('http://127.0.0.1/view');
  await page.addStyleTag({ content: styles });
  await page.addScriptTag({ content: script });
  await expect(page.locator('.timeline-cue')).toHaveCount(3);
});

async function draw(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!, b = (await to.boundingBox())!;
  await page.mouse.move(a.x + 3, a.y + 8);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * .85, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
}

test('没有特效也能从机位行框选，右键保留整组，忽略锁定机位，一次撤销', async ({page}) => {
  const cues = page.locator('.timeline-cue');
  await draw(page, page.locator('[data-visual-layer-id="c"]'), cues.nth(1));
  await expect(page.locator('.timeline-cue[aria-pressed=true]')).toHaveCount(2);
  await cues.nth(1).click({ button:'right' });
  await page.getByRole('menuitem',{ name:/删除选中/ }).click();
  await expect(cues).toHaveCount(1);
  await page.getByText('撤销',{exact:true}).click();
  await expect(cues).toHaveCount(3);
});

test('从底部反向框选机位、素材、特效和音轨，单次删除与撤销，标记右键独立操作', async ({page}) => {
  await page.getByText('加特效').click();
  const effect = page.locator('.picture-block');
  await effect.click({button:'right'});
  await expect(page.getByRole('menuitem',{name:/删除特效/})).toBeVisible();
  await page.keyboard.press('Escape');
  await draw(page, page.locator('.timeline-new-layer-drop'), page.locator('.audio-timeline-segment'));
  await expect(page.locator('.timeline-cue[aria-pressed=true]')).toHaveCount(2);
  await expect(page.locator('.timeline-clip[aria-pressed=true],.picture-block[aria-pressed=true],.audio-timeline-segment[aria-pressed=true],.lighting-timeline-point[aria-pressed=true]')).toHaveCount(4);
  await page.keyboard.press('Delete');
  await expect(page.locator('.timeline-cue')).toHaveCount(1);
  await expect(page.locator('.timeline-clip,.picture-block,.audio-timeline-segment,.lighting-timeline-point')).toHaveCount(0);
  await page.getByText('撤销',{exact:true}).click();
  await expect(page.locator('.timeline-clip,.picture-block,.audio-timeline-segment,.lighting-timeline-point')).toHaveCount(4);
  await page.locator('.timeline-marker').click({button:'right'});
  await page.getByRole('menuitem',{name:'删除标记'}).click();
  await expect(page.locator('.timeline-marker')).toHaveCount(0);
});

test('框选含音频后开始播放时禁用整组删除，按 Delete 不弹错也不删其他轨道', async ({page}) => {
  await draw(page, page.locator('.timeline-new-layer-drop'), page.locator('.audio-timeline-segment'));
  await expect(page.locator('.audio-timeline-segment[aria-pressed=true]')).toHaveCount(1);
  await page.getByText('模拟播放').click();
  await page.locator('.reference-timeline').focus();
  const button = page.getByRole('button', {name:'删除所选片段'});
  await expect(button).toBeDisabled();
  await expect(button).toHaveAttribute('title', /停止播放/);
  await page.keyboard.press('Delete');
  await expect(page.locator('.timeline-cue')).toHaveCount(3);
  await page.locator('.timeline-clip').click({button:'right'});
  const item = page.getByRole('menuitem', {name:/删除选中/});
  await expect(item).toBeDisabled();
  await expect(item).toHaveAttribute('title', /停止播放/);
});

test('机位和素材混选右键复制，Ctrl 切换标记，转场能单独右键移除', async ({page}) => {
  const cues = page.locator('.timeline-cue');
  const clip = page.locator('.timeline-clip');
  await draw(page, page.locator('[data-visual-layer-id="c"]'), clip.first());
  await expect(page.locator('.timeline-cue[aria-pressed=true],.timeline-clip[aria-pressed=true]')).toHaveCount(3);
  await page.locator('.timeline-marker').click({modifiers:['Control']});
  await expect(page.locator('.timeline-marker[aria-pressed=true]')).toHaveCount(1);
  await page.locator('.timeline-marker').click({modifiers:['Control']});
  await clip.first().click({button:'right'});
  await page.getByRole('menuitem',{ name:/在后方创建整组副本/ }).click();
  await expect(cues).toHaveCount(5);
  await expect(clip).toHaveCount(2);
  await page.getByText('撤销',{exact:true}).click();
  await page.getByText('加转场').click();
  await page.locator('.clip-cut').click({button:'right'});
  await page.getByRole('menuitem',{name:'移除转场'}).click();
  await expect(page.locator('.clip-cut')).toHaveCount(0);
  await expect(clip).toHaveCount(2);
});

test('贴近横向视口边缘自动滚动，早先选中的机位滚出视口仍留在选区', async ({page}) => {
  await page.getByText('加远端机位').click();
  const view = page.locator('.timeline-viewport');
  const a = (await page.locator('[data-visual-layer-id="c"]').boundingBox())!;
  const bounds = (await view.boundingBox())!;
  await page.mouse.move(a.x+3, a.y+12);
  await page.mouse.down();
  await page.mouse.move(bounds.x+bounds.width-8, a.y+12, {steps:5});
  await expect.poll(() => view.evaluate(element => element.scrollLeft)).toBeGreaterThan(820);
  await page.mouse.up();
  await page.locator('[data-id="c3"]').click({button:'right'});
  await page.getByRole('menuitem',{name:/删除选中的 3 项内容/}).click();
  await view.evaluate(element => { element.scrollLeft=0; });
  await expect(page.locator('.timeline-cue')).toHaveCount(1);
});
