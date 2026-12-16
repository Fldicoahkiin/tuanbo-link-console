import { test, expect, _electron as electron } from '@playwright/test';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import { closeDiscarding } from './save-questions';
import { join } from 'node:path';
import { createEmptyLinkProject, createLightingUserLibrary, parseLinkProject } from '@tb/schema';

const presetTestMain = join(process.env.TBLINK_E2E_OUT_DIR ?? join(process.cwd(), 'out'), 'main/index.cjs');

test('侧栏不显示 AI 编灯，在灯光工作台可打开预设效果', async ({}, info) => {
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, presetTestMain] });
  try {
    const page = await app.firstWindow();
    const nav = page.getByRole('navigation', { name: '主要工作区' });
    await expect(nav.getByRole('button', { name: 'AI 编灯', exact: true })).toHaveCount(0);
    await nav.getByRole('button', { name: '灯光工作台', exact: true }).click();
    await page.getByRole('button', { name: '单独编灯', exact: true }).click();
    const menu = page.getByRole('navigation', { name: '灯光素材主菜单' });
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('button', { name: 'AI 编灯', exact: true })).toHaveCount(0);
    await menu.getByRole('button', { name: '预设效果', exact: true }).click();
    const workspace = page.getByRole('region', { name: '预设效果工作区' });
    const stop = workspace.getByRole('button', { name: '停止全部控台 Cue' });
    await expect(workspace.getByRole('button').first()).toHaveAccessibleName('停止全部控台 Cue');
    await app.evaluate(({ ipcMain })=>{
      ipcMain.removeHandler('link:ma2-audition-control');
      ipcMain.handle('link:ma2-audition-control', (_event, input:{action:string})=>{
        Reflect.set(globalThis,'lastAuditionAction',input.action);
        return {version:1, revision:1, generation:1, phase:'idle', targets:[]};
      });
    });
    await stop.click();
    await expect.poll(()=>app.evaluate(()=>Reflect.get(globalThis,'lastAuditionAction') as unknown)).toBe('stop-console');
    const bulb = workspace.getByRole('button', { name: '效果提示，有待处理的问题' });
    await expect(bulb).toHaveAttribute('aria-expanded', 'false');
    await bulb.click();
    const help = page.getByRole('dialog', { name: '效果提示' });
    await expect(help.getByRole('button', { name: '连接控台' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(help).toHaveCount(0);
    await workspace.getByRole('button',{name:'跑灯',exact:true}).click();
    const actions=workspace.getByRole('group',{name:'灯光动作'});
    await actions.getByRole('button',{name:'交替',exact:true}).click();
    const chase=workspace.getByRole('button',{name:'隔灯折返',exact:true});
    await chase.hover();
    const canvas=chase.locator('canvas');
    const frame=()=>canvas.evaluate(node=>(node as HTMLCanvasElement).toDataURL());
    const initial=await frame();
    await expect.poll(frame).not.toBe(initial);
    await actions.getByRole('button',{name:'全部',exact:true}).click();
    await expect(workspace.getByRole('button',{name:'光束灯',exact:true})).toHaveCount(0);
    const categories=workspace.getByRole('navigation',{name:'效果分类'});
    await expect(categories.getByRole('button')).toHaveText(['跑灯','TP 轴','走色','碎闪','明暗','光束','MA2 原厂']);
    const patterns: Record<string,string[]> = {副歌:[],炸点:[]};
    await page.emulateMedia({ reducedMotion: 'reduce' });
    // Compare the same still frame at the same size in both views.
    const previewSize = await page.addStyleTag({ content: '.fx-card[aria-pressed=true] canvas, .fx-stage canvas.fx-diagram { width: 150px; height: 48px; }' });
    for(const name of await categories.getByRole('button').allTextContents()){
      if(name==='MA2 原厂')continue;
      await categories.getByRole('button',{name,exact:true}).click();
      const tiles=workspace.locator('.fx-card canvas');
      expect(await tiles.count()).toBeGreaterThan(0);
      await expect.poll(()=>workspace.evaluate(root=>{
        const card=root.querySelector<HTMLCanvasElement>('.fx-card[aria-pressed=true] canvas');
        const detail=root.querySelector<HTMLCanvasElement>('.fx-stage canvas');
        return !!card && !!detail && card.toDataURL()===detail.toDataURL();
      })).toBe(true);
      // Sample the stage itself, excluding the fixtures at the top and the beat marks below.
      await expect.poll(()=>tiles.evaluateAll(nodes=>nodes.filter(node=>{
        const canvas=node as HTMLCanvasElement;
        const pixels=canvas.getContext('2d')!.getImageData(0,Math.floor(canvas.height*0.25),canvas.width,Math.ceil(canvas.height*0.5)).data;
        return !pixels.some((v,i)=>i%4===3 && v>20);
      }).map(node=>node.closest('button')?.getAttribute('aria-label')))).toEqual([]);
      for(const [tag,images] of Object.entries(patterns)){
        const cards=workspace.locator('.fx-card').filter({has:page.locator('.fx-card-title small').filter({hasText:tag})});
        images.push(...await cards.locator('canvas').evaluateAll(nodes=>nodes.map(el=>(el as HTMLCanvasElement).toDataURL())));
      }
    }
    await previewSize.evaluate(style=>{ style.parentNode?.removeChild(style); });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    for(const images of Object.values(patterns)){
      expect(images).toHaveLength(35);
      expect(new Set(images).size).toBe(35);
    }
    const beats=workspace.getByRole('combobox',{name:'预设拍数'});
    await categories.getByRole('button',{name:'TP 轴',exact:true}).click();
    await actions.getByRole('button',{name:'八拍线条',exact:true}).click();
    await expect(workspace.locator('.fx-card strong')).toHaveText(['交叉开扇','斜排对答','双扇合拢']);
    await expect(workspace.locator('.fx-frames canvas')).toHaveCount(8);
    await workspace.getByRole('combobox',{name:'示意灯数'}).selectOption('6');
    const freeze=workspace.getByRole('button',{name:'第 5 拍',exact:true});
    await freeze.click();
    await expect(freeze).toHaveAttribute('aria-pressed','true');
    const still=()=>workspace.locator('.fx-stage canvas').evaluate(node=>(node as HTMLCanvasElement).toDataURL());
    const fan=await still();
    await workspace.getByRole('button',{name:'第 1 拍',exact:true}).click();
    await expect.poll(still).not.toBe(fan);
    await workspace.getByRole('combobox',{name:'亮度节奏'}).selectOption('flash');
    await workspace.getByRole('combobox',{name:'颜色变化'}).selectOption('color');
    await expect(workspace.locator('.fx-advanced > summary')).toContainText('5 行效果');
    await workspace.getByRole('combobox',{name:'亮度节奏'}).selectOption('keep');
    await expect(workspace.locator('.fx-advanced > summary')).toContainText('4 行效果');
    await workspace.getByRole('combobox',{name:'示意灯数'}).selectOption('0');
    await actions.getByRole('button',{name:'交叉',exact:true}).click();
    const hold=workspace.getByRole('switch',{name:'无调光时沿用亮度'});
    await expect(hold).not.toBeChecked();
    await hold.check();
    await expect(hold).toBeChecked();
    await beats.selectOption('6');
    await expect(workspace.locator('.fx-card strong')).toHaveText(['交叉定格','左过右追','一抬两剪']);
    await expect(workspace.locator('.fx-card .fx-pattern').first()).toContainText('6 拍');
    await expect(workspace.locator('.fx-inspector h2')).toHaveText('交叉定格');
    await categories.getByRole('button',{name:'碎闪',exact:true}).click();
    await expect(beats).toHaveValue('');
    const once=workspace.getByRole('button',{name:'只跑一次',exact:true});
    await expect(once).toHaveAttribute('aria-pressed','true');
    await workspace.getByRole('button',{name:'循环',exact:true}).click();
    await expect(once).toHaveAttribute('aria-pressed','false');
    await categories.getByRole('button',{name:'明暗',exact:true}).click();
    await expect(once).toHaveAttribute('aria-pressed','false');
    await actions.getByRole('button',{name:'呼吸',exact:true}).click();
    await expect(once).toHaveCount(0);
    const save = workspace.locator('.fx-toolbar-actions').getByRole('button', { name: '保存为 Cue' });
    await expect(save).toBeVisible();
    await expect(workspace.getByRole('button', { name: /^停止(试听|效果)$/ })).toHaveCount(0);
    await save.click();
    await expect(page.getByRole('dialog', { name: '保存 Cue 到执行器' })).toBeVisible();
    await page.keyboard.press('Escape');
  } finally { await closeDiscarding(app); }
});

test('控台 Cue 可拖进预设菜单，收藏可拖到时间线，再拖回分类', async ({}, info) => {
  const file = info.outputPath('预设拖放.tblink');
  const audioFolder = info.outputPath('assets', 'reference-audio');
  await mkdir(audioFolder, { recursive: true });
  if (!ffmpeg) throw new Error('测试缺少 ffmpeg');
  const audio = join(audioFolder, 'song.wav');
  execFileSync(ffmpeg, ['-loglevel','error','-f','lavfi','-i','anullsrc=r=8000:cl=mono','-t','60','-y',audio], { windowsHide: true });
  const sha256 = createHash('sha256').update(await readFile(audio)).digest('hex');
  const project = parseLinkProject({ ...createEmptyLinkProject('预设拖放'), schemaVersion: 2, playbackSource: 'internal',
    rundown: [{ id: 'song', title: '开场', referenceAudio: { assetId: 'song-audio', relativePath: 'assets/reference-audio/song.wav', sha256, durationMs: 60000 } }],
    ma2MaterialLibrary: { version: 2, source: 'desk', userLibrary: createLightingUserLibrary(), library: {
      directory: { show: '测试', generation: '1', version: '3.7.0.5', entries: [{ target: 37, name: '银线' }] },
      readAt: new Date().toISOString(), fixtureUsage: [], errors: [], sequences: [{ sequence: 37, name: '银线', cues: [{ index: 1, name: '银线', number: '1.000' }] }],
    } } });
  await writeFile(file, JSON.stringify(project));
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, presetTestMain] });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] }); }, file);
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    await page.getByRole('button', { name: '灯光工作台', exact: true }).click();
    const menu = page.getByRole('navigation', { name: '灯光素材主菜单' });
    const presets = menu.getByRole('button', { name: '预设效果', exact: true });
    await expect(menu.locator('button').nth(1)).toHaveText('编辑器画面');
    await expect(menu.locator('button').nth(2)).toHaveText('预设效果');
    for (const [width,height] of [[1280,720],[1540,960]] as const) {
      await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0]!.setSize(size[0],size[1]),[width,height] as const);
      let firstBox;
      for (const name of ['控台素材','控台时间线','预设效果','素材库']) {
        const navigation = name === '控台时间线' ? page.getByRole('group', { name: '素材分类' }) : menu;
        await navigation.getByRole('button',{name,exact:true}).click();
        const button=page.getByRole('button',{name:'停止全部控台 Cue'});
        await expect(button).toBeVisible();
        const box=await button.boundingBox();
        expect(box).toBeTruthy();
        if (firstBox) expect(box).toEqual(firstBox);
        else firstBox=box;
      }
    }
    await menu.getByRole('button',{name:'控台素材',exact:true}).click();
    await page.getByRole('button', { name: '单步', exact: true }).click();
    await page.locator('.console-cue-cell').filter({ hasText: '银线' }).dragTo(presets);
    const cue = page.getByRole('region', { name: '工程预设 Cue' }).getByRole('button', { name: '银线' });
    await expect(cue).toBeVisible();
    await cue.scrollIntoViewIfNeeded();
    const start = await cue.boundingBox();
    const timeline = await page.locator('.timeline-content').boundingBox();
    if (!start || !timeline) throw new Error('未显示工程 Cue 或时间线');
    const x = start.x + start.width / 2, y = start.y + start.height / 2;
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+10,y,{steps:4});
    await page.mouse.move(timeline.x+160,timeline.y+48,{steps:12});
    await page.mouse.move(timeline.x+162,timeline.y+48);
    await page.mouse.up();
    const point = page.getByRole('button', { name: '音频 Cue 1', exact: true });
    await expect(point).toBeVisible();
    const oldPosition = await point.getAttribute('style');
    const box = await point.boundingBox();
    const folder = menu.locator('[data-cue-folder="section:effect"]');
    const target = await folder.boundingBox();
    if (!box || !target) throw new Error('工作台未显示灯光点或分类');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(point).toHaveAttribute('style', oldPosition!);
    await folder.click();
    await expect(page.locator('.cue-pool-grid[aria-label="分类 Cue"]').getByText('银线')).toBeVisible();
  } finally { await closeDiscarding(app); }
});

test('首页编辑栏常驻且分区对齐，编辑器可从分隔线两侧拖动', async ({}, info) => {
  const audioFolder = info.outputPath('assets', 'reference-audio');
  await mkdir(audioFolder, { recursive: true });
  const audio = join(audioFolder, 'show.wav');
  if (!ffmpeg) throw new Error('测试缺少 ffmpeg');
  execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=8000', '-t', '38', '-y', audio], { windowsHide: true });
  const sha256 = createHash('sha256').update(await readFile(audio)).digest('hex');
  const project = parseLinkProject({ ...createEmptyLinkProject('布局检查'), playbackSource: 'internal',
    rundown: Array.from({ length: 5 }, (_, i) => ({ id: `song-${i}`, title: `节目 ${i + 1}`,
      referenceAudio: { assetId: 'music', relativePath: 'assets/reference-audio/show.wav', durationMs: 38000, sha256 } })) });
  const file = info.outputPath('layout.tblink');
  await writeFile(file, JSON.stringify(project));
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, presetTestMain] });
  try {
    const page = await app.firstWindow();
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] }); }, file);
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    const nav = page.getByRole('navigation', { name: '主要工作区' });
    for (const [width, height] of [[1920, 1032], [1280, 720]] as const) {
      await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(...size), [width, height] as const);
      await nav.getByRole('button', { name: '节目单', exact: true }).click();
      const grid = page.locator('.home-grid');
      await grid.click({ position: { x: 2, y: 2 } });
      await expect(page.locator('.home-inspector')).toBeVisible();
      await page.getByRole('button', { name: '列表视图', exact: true }).click();
      await expect.poll(async () => (await grid.locator('.home-card').first().boundingBox())!.height).toBe(width >= 1920 ? 40 : 60);
      await expect(grid.locator('.home-card').last()).toBeInViewport({ ratio: 1 });
      await page.getByRole('button', { name: '编辑节目属性：节目 2', exact: true }).click();
      await expect(page.getByLabel('节目名称', { exact: true })).toHaveValue('节目 2');
      for (const spectrum of [false, true]) {
        if ((await page.locator('.home-spectrum').count() > 0) !== spectrum)
          await page.getByRole('button', { name: spectrum ? '显示频谱' : '收起频谱', exact: true }).click();
        await expect.poll(() => page.evaluate(() => {
          const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
          const home = box('.home-page'), library = box('.home-library'), clock = box('.home-clock'), sidebar = box('.app-sidebar');
          const adjacent = document.querySelector('.home-spectrum')?.getBoundingClientRect() ?? clock;
          return Math.max(...[home.left - sidebar.right, home.top - sidebar.top, innerWidth - home.right, innerHeight - home.bottom,
            adjacent.left - box('.home-player').right, adjacent === clock ? 0 : clock.left - adjacent.right,
            library.top - box('.home-monitor').bottom, library.top - box('.sidebar-context').top, clock.left - box('.home-inspector').left,
            box('.p1-pane-title').bottom - box('.home-programs-toolbar').bottom,
            box('.home-inspector-heading').bottom - box('.home-programs-toolbar').bottom].map(Math.abs));
        })).toBeLessThan(1);
      }
      const lineY = () => page.locator('.sidebar-context').evaluate(el => el.getBoundingClientRect().top);
      const homeLine = await lineY();
      await page.screenshot({ path: info.outputPath(`home-${width}.png`) });
      for (const label of ['灯光工作台', '设置', '编辑器']) {
        const tab = nav.getByRole('button', { name: label, exact: true });
        await tab.click();
        await expect(tab).toHaveAttribute('aria-current', 'page');
        await expect.poll(lineY).toBe(homeLine);
      }
      for (const [kind, panel, axis] of [['vertical', '.cue-inspector', 'width'], ['horizontal', '.reference-timeline', 'height']] as const) {
        const button = page.locator(`.workspace-splitter.${kind}`);
        const bounds = (await button.boundingBox())!;
        const x = bounds.x + (axis === 'width' ? 1 : bounds.width / 2);
        const y = bounds.y + (axis === 'height' ? 1 : bounds.height / 2);
        const before = (await page.locator(panel).boundingBox())![axis];
        await page.mouse.move(x, y); await page.mouse.down();
        await page.mouse.move(x - (axis === 'width' ? 24 : 0), y - (axis === 'height' ? 24 : 0), { steps: 3 });
        await page.mouse.up();
        await expect.poll(async () => (await page.locator(panel).boundingBox())![axis]).toBeCloseTo(before + 24, 0);
      }
      await page.screenshot({ path: info.outputPath(`editor-${width}.png`) });
    }
  } finally { await closeDiscarding(app); }
});

test('全工作区外观、最小窗口和键盘入口', async ({}, info) => {
  const project = parseLinkProject({ ...createEmptyLinkProject('秋日舞台 · 联动排练'), playbackSource: 'internal',
    rundown: ['开场 · 灯光渐入', '第一幕 · 追光', '双人舞 · 城市夜色', '返场 · 一起出发'].map((title, index) => ({ id: `program-${index}`, title, cues: [] })) });
  const file = info.outputPath('interface.tblink');
  await writeFile(file, JSON.stringify(project));
  const app = await electron.launch({ args: [`--user-data-dir=${info.outputPath('profile')}`, join(process.cwd(), 'out/main/index.cjs')] });
  try {
    const page = await app.firstWindow();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.getByRole('button', { name: '新建工程', exact: true }).waitFor();
    await page.screenshot({ path: info.outputPath('welcome.png') });
    const create = page.getByRole('button', { name: '新建工程', exact: true });
    await create.click();
    const dialog = page.getByRole('dialog', { name: '新建联动工程', exact: true });
    await expect(page.getByLabel('工程名称', { exact: true })).toBeFocused();
    for (let index = 0; index < 5; index++) {
      await page.keyboard.press('Tab');
      expect(await dialog.evaluate(element => element.contains(document.activeElement))).toBe(true);
    }
    await page.screenshot({ path: info.outputPath('project-dialog.png') });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(create).toBeFocused();
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] }); }, file);
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    await expect(page.locator('.home-card')).toHaveCount(4);
    const nav = page.getByRole('navigation', { name: '主要工作区' });
    await nav.getByRole('button', { name: '节目单', exact: true }).click();
    await page.getByRole('button', { name: '新建播放列表', exact: true }).click();
    await expect(page.getByRole('dialog', { name: '新建播放列表', exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: '新建播放列表', exact: true })).toBeFocused();
    for (const theme of ['dark', 'light']) {
      await page.evaluate(value => { localStorage.setItem('tblink.appearance.v1', value); window.dispatchEvent(new Event('tblink-appearance-change')); }, theme);
      const contrasts = await page.evaluate(() => {
        const probe = document.createElement('span');
        document.body.append(probe);
        const resolve = (token: string): number[] => {
          probe.style.color = `var(${token})`;
          const values = getComputedStyle(probe).color.match(/[\d.]+/g)?.map(Number);
          if (!values || values.length < 3) throw new Error(`颜色无法解析：${token}`);
          return values;
        };
        const luminance = (channels: number[]): number => channels.slice(0, 3).reduce((sum, channel, index) => {
          const value = channel / 255;
          return sum + (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4) * [.2126, .7152, .0722][index]!;
        }, 0);
        const pairs = ['--surface', '--surface-raised', '--surface-hover', '--page-background', '--sidebar-background'].flatMap(background =>
          ['--text-primary', '--text-secondary', '--text-tertiary'].map(foreground => {
            const bg = resolve(background); const fg = resolve(foreground); const alpha = fg[3] ?? 1;
            const a = luminance(bg); const b = luminance(fg.slice(0, 3).map((value, index) => value * alpha + bg[index]! * (1 - alpha)));
            return { foreground, background, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05) };
          }));
        const action = luminance(resolve('--accent-fill')); const label = luminance(resolve('--on-accent'));
        pairs.push({ foreground: '--on-accent', background: '--accent-fill', ratio: (Math.max(action, label) + .05) / (Math.min(action, label) + .05) });
        probe.remove();
        return pairs;
      });
      await writeFile(info.outputPath(`${theme}-contrast.json`), JSON.stringify(contrasts, null, 2));
      for (const pair of contrasts) expect(pair.ratio, `${theme} ${pair.foreground} on ${pair.background}`).toBeGreaterThanOrEqual(4.5);
      for (const [width, height] of [[1920, 1080], [1540, 960], [1180, 720]]) {
        await app.evaluate(({ BrowserWindow }, size) => { const window = BrowserWindow.getAllWindows()[0]; window?.setSize(size[0]!, size[1]!); }, [width!, height!]);
        for (const name of ['节目单', '编辑器', '灯光工作台', '设置']) {
          await nav.getByRole('button', { name, exact: true }).click();
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
          const workspace = await page.locator('.app-workspace').boundingBox();
          expect(workspace!.height).toBeGreaterThan(500);
          expect(workspace!.y + workspace!.height).toBeLessThanOrEqual(height! + 1);
          if (name === '节目单') {
            const library = await page.locator('.home-library').boundingBox();
            expect(library!.height).toBeGreaterThan(200);
            expect(library!.y + library!.height).toBeLessThanOrEqual(height!);
          }
          await page.screenshot({ path: info.outputPath(`${theme}-${width}-${name}.png`) });
          expect(await page.locator('.app-shell').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
        }
      }
    }
    await nav.getByRole('button', { name: '节目单', exact: true }).click();
    await expect(page.locator('.home-inspector')).toBeVisible();
    await expect(page.locator('.home-grid')).toHaveAttribute('data-view', 'cards');
    await page.getByRole('button', { name: '卡片视图', exact: true }).click();
    await expect(page.locator('.home-grid')).toHaveAttribute('data-view', 'cards');
    await page.getByRole('button', { name: '列表视图', exact: true }).click();
    const cards = await page.locator('.home-grid').boundingBox();
    const properties = await page.locator('.home-inspector').boundingBox();
    if (!cards || !properties) throw new Error('节目列表和属性面板必须同时可见');
    expect(cards.x + cards.width <= properties.x + 1 || properties.x + properties.width <= cards.x + 1
      || cards.y + cards.height <= properties.y + 1 || properties.y + properties.height <= cards.y + 1,
    '属性面板不能覆盖节目列表的点击区域').toBe(true);
    await page.getByRole('button', { name: '编辑节目属性：开场 · 灯光渐入', exact: true }).click();
    await expect(page.getByLabel('节目名称', { exact: true })).toHaveValue('开场 · 灯光渐入');
    await page.locator('.home-grid').click({ position: { x: 2, y: 2 } });
    await expect(page.locator('.home-inspector')).toBeVisible();
    await page.getByLabel('搜索节目', { exact: true }).fill('不存在的节目');
    await expect(page.getByText('没有找到匹配的节目', { exact: true })).toBeVisible();
    await page.getByLabel('搜索节目', { exact: true }).fill('');
    await nav.getByRole('button', { name: '编辑器', exact: true }).click();
    const inspector = page.locator('.cue-inspector');
    const inspectorBefore = (await inspector.boundingBox())!.width;
    const resizeInspector = page.getByRole('button', { name: '调整属性面板宽度', exact: true });
    await resizeInspector.focus(); await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await inspector.boundingBox())!.width).toBeLessThan(inspectorBefore);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(async () => (await inspector.boundingBox())!.width).toBe(inspectorBefore);
    await nav.getByRole('button', { name: '设置', exact: true }).click();
    const groups = page.getByRole('navigation', { name: '设置子菜单' });
    for (const group of ['设备连接', '当前工程', '播放', '画面', '外观与更新', '帮助与反馈']) {
      await groups.getByRole('button', { name: group, exact: true }).click();
      const sections = page.getByRole('navigation', { name: '设置子子菜单' }).getByRole('button');
      for (let index = 0; index < await sections.count(); index++) {
        await sections.nth(index).click();
        await expect(page.locator('.settings-page:visible')).toBeVisible();
        await page.screenshot({ path: info.outputPath(`settings-${group}-${index}.png`) });
      }
    }
    await groups.getByRole('button', { name: '播放', exact: true }).click();
    await page.getByRole('navigation', { name: '设置子子菜单' }).getByRole('button', { name: '播放习惯', exact: true }).click();
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(2));
    await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(590);
    await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const zoomImage = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0]!.webContents.capturePage()).toPNG().toString('base64'));
    await writeFile(info.outputPath('settings-200-percent.png'), Buffer.from(zoomImage, 'base64'));
    expect(await page.locator('.settings-page:visible').evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.setZoomFactor(1));
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.keyboard.press('Tab');
    await nav.getByRole('button', { name: '节目单', exact: true }).focus();
    expect(await nav.getByRole('button', { name: '节目单', exact: true }).evaluate(element => getComputedStyle(element).outlineStyle)).toBe('solid');
    expect(await nav.getByRole('button', { name: '节目单', exact: true }).evaluate(element => getComputedStyle(element).transitionDuration)).toBe('0s');
    expect(errors).toEqual([]);
  } catch (error) {
    const page = await app.firstWindow();
    await writeFile(info.outputPath('failure-ui.txt'), await page.locator('body').innerText());
    await page.screenshot({ path: info.outputPath('failure-ui.png') });
    throw error;
  } finally { const page = await app.firstWindow(); if (!page.isClosed()) await page.evaluate(() => window.tbLink.setDocumentState({ version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null })); await app.close(); }
});
