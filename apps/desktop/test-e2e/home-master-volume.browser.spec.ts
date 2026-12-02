import { expect, test } from '@playwright/test';
import { build } from 'esbuild';

let script: string;
test.beforeAll(async () => {
  const result = await build({ stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
    import React from 'react';
    import { createRoot } from 'react-dom/client';
    import { ProjectPlayerTransport } from './src/renderer/src/link/components/ProjectPlayerControls';
    import { PlaybackPreferences } from './src/renderer/src/link/components/PlaybackPreferences';
    import { PlayerViewStore } from './src/renderer/src/link/stores/player-view-store';
    import { useIntegrationStore } from './src/renderer/src/link/stores/integration-store';
    import { useDocumentStore } from './src/renderer/src/link/stores/document-store';
    import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
    const saved = localStorage.getItem('profile');
    useIntegrationStore.setState({ initialized: true, securityAvailable: true, profile: saved && JSON.parse(saved) });
    const project = parseLinkProject({ ...createEmptyLinkProject('测试'), playbackSource: 'internal',
      rundown: ['甲', '乙'].map(id => ({ id, title: id, playback: { volume: 70, startMs: 0, endMs: 0, mtcOffsetMs: 0, shortcut: '' }, referenceAudio: { assetId: id, relativePath: id + '.wav', sha256: 'a'.repeat(64), durationMs: 2000 } })) });
    useDocumentStore.getState().setProject(project, 'test.tblink');
    const view = new PlayerViewStore();
    const notify = message => { document.querySelector('#notice').textContent = message; };
    function Fixture() {
      const [id, setId] = React.useState('甲');
      return <><ProjectPlayerTransport controller={null} view={view} engine="" outdated={false} state={{ ...view.readControl(), itemId: id, status: 'playing' }} notify={notify}/>
        <button onClick={() => setId('乙')}>选择乙</button>
        <PlaybackPreferences disabled={true} settingsBusy={false} notify={notify}/></>;
    }
    createRoot(document.querySelector('main')).render(<Fixture/>);
  ` }, bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic' });
  script = result.outputFiles[0]!.text;
});

test('首页总音量与播放习惯双向相通，切歌和重开后沿用，保存失败恢复原值', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.route('https://volume.test/', route => route.fulfill({ contentType: 'text/html', body: '<main></main><p id="notice"></p>' }));
  await page.addInitScript(() => {
    Object.defineProperty(window, 'tbLink', { value: {
      saveIntegrationProfile: ({ profile }: { profile: { internalPlayer: { masterVolume: number } } }) => {
        if (profile.internalPlayer.masterVolume === 99) return Promise.reject(new Error('保存失败'));
        localStorage.setItem('profile', JSON.stringify(profile));
        return Promise.resolve();
      }
    } });
  });
  await page.goto('https://volume.test/');
  await page.addScriptTag({ content: script });
  const home = page.getByRole('slider', { name: '播放总音量' });
  const settings = page.getByRole('spinbutton', { name: '播放总音量（%）' });
  await expect(home).toHaveValue('100');
  await home.press('Home');
  await expect(settings).toHaveValue('0');
  await page.getByText('选择乙').click();
  await expect(page.getByRole('slider', { name: '「乙」的音量' })).toHaveValue('70');
  await expect(home).toHaveValue('0');
  await settings.fill('46');
  await settings.press('Enter');
  await expect(home).toHaveValue('46');
  const box = (await home.boundingBox())!;
  await home.click({ position: { x: box.width * 0.7, y: box.height / 2 } });
  await expect.poll(async () => Number(await settings.inputValue())).toBeGreaterThan(55);
  const saved = await settings.inputValue();
  await page.reload();
  await page.addScriptTag({ content: script });
  await expect(home).toHaveValue(saved);
  await home.press('End');
  await expect(settings).toHaveValue('100');
  await home.press('ArrowLeft');
  await expect(page.locator('#notice')).toContainText('保存失败');
  await expect(home).toHaveValue('100');
});
