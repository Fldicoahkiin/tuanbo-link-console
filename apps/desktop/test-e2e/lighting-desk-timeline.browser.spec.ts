import { expect, test } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

test('编辑器、灯光工作台和 VJ 共用软件控台场景，点击定位，播放时只读', async ({ page }) => {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import './src/renderer/src/styles/layers.css';
      import { createRoot } from 'react-dom/client';
      import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
      import { demoDesk, deskEditCommand, resolveTimelineState } from '@tb/core/link';
      import { useDocumentStore } from './src/renderer/src/link/stores/document-store';
      import { EditorPlayhead } from './src/renderer/src/link/components/editor-playhead';
      import { contentEditRules } from './src/renderer/src/link/components/ContentTracks';
      import './src/renderer/src/styles/tokens.css';
      import './src/renderer/src/link/ui/ui.css';
      import './src/renderer/src/link/link.css';
      import './src/renderer/src/link/lighting.css';
      import './src/renderer/src/link/timeline-editing.css';
      import './src/renderer/src/link/lighting-workbench.css';
      import './src/renderer/src/link/interface.css';
      import { ReferenceTimeline } from './src/renderer/src/link/components/ReferenceTimeline';

      const empty=parseLinkProject({...createEmptyLinkProject('时间线'),playbackSource:'internal',rundown:[{id:'a',title:'编排'}]});
      useDocumentStore.getState().setProject(empty,'desk.tblink');
      const rig=demoDesk();
      useDocumentStore.getState().execute(deskEditCommand(rig,{ id:'a', track:{ bpm:120, delay:200,
        cues:[{at:1000,slot:0,fade:300,auto:false},{at:3000,slot:1,fade:0,auto:false}] } }));
      const {project}=useDocumentStore.getState(), item=project.rundown[0];
      const timeline=resolveTimelineState(project,item,0);
      const root=createRoot(document.getElementById('timeline'));
      const playhead=new EditorPlayhead();
      const report=ms=>{playhead.set(ms);document.getElementById('status').textContent=String(ms);};
      const show=(mode,playing=false)=>root.render(<div className={mode==='lighting'?'lighting-workbench':''} style={{height:520,display:'grid',gridTemplateRows:'0 0 1fr'}}>
        <ReferenceTimeline key={mode} workspaceMode={mode} lightingWorkspace={mode==='lighting'} phosphor={mode==='stage'}
          projectPath={null} assets={[]} clips={[]} cues={[]} layers={item.visualLayers} timelineState={timeline} geometry={timeline}
          airtime={new Map()} onAirtime={null} pending={new Set()} pendingMark={{}} editRules={contentEditRules(project,item.id)}
          playhead={playhead} playheadMs={0} frameRate={project.timebase.frameRate}
          referenceAudio={null} musicItem={item} playing={playing} durationMs={10000} externalTransport={true}
          group={{selected:new Set()}} selectedClipId={null} selectedCueId={null}
          onPlayheadChange={report} onPlaybackError={report} onPlayingChange={()=>{}} />
      </div>);
      show('visual');
      document.getElementById('lighting').onclick=()=>show('lighting');
      document.getElementById('running').onclick=()=>show('lighting',true);
      document.getElementById('stage').onclick=()=>show('stage');
    ` },
    bundle: true, write: false, outfile: 'desk-view.js', platform: 'browser', jsx: 'automatic',
    define: { 'import.meta.hot': 'undefined', 'import.meta.url': JSON.stringify('http://127.0.0.1/view') },
    alias: { '@tb/schema': resolve('../../packages/schema/src/index.ts'), '@tb/core/link': resolve('../../packages/core/src/link-public.ts') }
  });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message + ' ' + error.stack?.slice(0, 260)));
  await page.route('http://127.0.0.1/view', route => route.fulfill({ contentType: 'text/html', body: `<meta charset="UTF-8">
    <button id="lighting">切灯光</button><button id="running">播放中</button><button id="stage">切大屏</button>
    <output id="status"></output><main id="timeline"></main>
    <script>window.tbLink={getAutomaticMusicStatus:async()=>({jobs:[]}),onAutomaticMusicJob:()=>()=>{}}</script>` }));
  await page.goto('http://127.0.0.1/view');
  await page.addStyleTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.css'))!.text });
  await page.addScriptTag({ content: bundle.outputFiles.find(f => f.path.endsWith('.js'))!.text });
  const points = page.locator('.desk-cue-lane button');
  await expect(points).toHaveCount(2, { timeout: 3000 }).catch(e => { throw new Error(String(e) + errors.join()); });
  await expect(points.first()).toHaveAttribute('title', /1\.200 秒.*200 ms.*300 ms/);
  const checkPosition = async () => {
    const coordinates = await points.evaluateAll(buttons => buttons.map(button => {
      const lane = button.parentElement!.getBoundingClientRect();
      const box = button.getBoundingClientRect();
      return { x: box.left - lane.left, top: box.top - lane.top, height: box.height, laneHeight: lane.height };
    }));
    const [one, two] = coordinates;
    expect(one!.x).toBeGreaterThan(0);
    expect(two!.x / one!.x).toBeCloseTo(3200 / 1200, 2);
    expect(one!.height).toBeGreaterThan(0);
    expect(one!.top + one!.height).toBeLessThanOrEqual(one!.laneHeight);
  };
  await checkPosition();
  await points.first().click();
  await expect(page.locator('#status')).toHaveText('1200');
  await page.locator('#lighting').click();
  await expect(points.last()).toBeVisible();
  await checkPosition();
  await points.last().click();
  await expect(page.locator('#status')).toHaveText('3200');
  await page.locator('#running').click();
  await expect(points.first()).toBeDisabled();
  await page.locator('#stage').click();
  await expect(points).toHaveCount(2);
  await expect(points.first()).toBeEnabled();
  await expect(page.locator('.desk-cue-lane')).not.toHaveAttribute('tabindex', '0');
  await checkPosition();
  await points.first().click();
  await expect(page.locator('#status')).toHaveText('1200');
  expect(errors).toEqual([]);
});
