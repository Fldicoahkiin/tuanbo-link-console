import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, expect, _electron as electron } from '@playwright/test';
import { createEmptyLinkProject, createLightingDocument, ma2EffectLibrarySchema, parseLinkProject, type Ma2CatalogRequest } from '@tb/schema';
import { savedValue } from './save-questions';

const snapshot = process.env.TBLINK_MA2_LIBRARY_SNAPSHOT ?? join(process.cwd(), '../../artifacts/ma2-hardware-diagnostics/effect-library.json');

test('构造数据：素材读取切页后继续，手动刷新取回改名的 Cue，保存并重启不再扫描', async ({}, info) => {
  const project = createEmptyLinkProject('素材任务生命周期'); project.schemaVersion = 2;
  project.rundown.push({ id: 'song', title: '素材任务', enabled: true, notes: '', cues: [], visualLayers: [], referenceMediaClips: [], lighting: createLightingDocument() });
  const file = info.outputPath('lifecycle.tblink'); await writeFile(file, JSON.stringify(project));
  const executable = process.env.TBLINK_MA2_PACKAGED_EXE;
  const launch = () => electron.launch({ ...(executable ? { executablePath: executable } : {}), args: [`--user-data-dir=${info.outputPath('profile')}`, ...executable ? [] : [join(process.cwd(), 'out/main/index.cjs')]] });
  let app = await launch(); let page = await app.firstWindow();
  try {
    await app.evaluate(({ ipcMain, dialog }, file) => {
      dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [file] });
      process.env.TBLINK_MATERIAL_READS = '0';
      process.env.TBLINK_MATERIAL_SOURCE_READS = '0';
      ipcMain.removeHandler('link:ma2-network-status'); ipcMain.handle('link:ma2-network-status', () => ({ settings: { host: '192.0.2.1', port: 30000, monitorPort: 30001, username: 'test', autoConnect: false }, state: 'connected', version: '3.7.0.5', passwordSaved: false, error: null }));
      ipcMain.removeHandler('link:ma2-start-reading'); ipcMain.handle('link:ma2-start-reading', (_event, target: {host:string}) => {
        if (target.host !== '192.0.2.1') throw new Error('读取了其他控台');
      });
      ipcMain.removeHandler('link:ma2-prepare-playback'); ipcMain.handle('link:ma2-prepare-playback', () => false);
      ipcMain.removeHandler('link:ma2-catalog'); ipcMain.handle('link:ma2-catalog', () => ({ directory: { show: '构造素材 Show', generation: 'test', version: '3.7.0.5', entries: [] }, readAt: new Date().toISOString(), entries: [] }));
      ipcMain.removeHandler('link:ma2-effect-library'); ipcMain.handle('link:ma2-effect-library', async (event, request: Ma2CatalogRequest) => {
        const directory = { show: '构造素材 Show', generation: 'test', version: '3.7.0.5', entries: [{ target: 36, name: '原序列名' }, { target: 37, name: '第二序列' }] };
        const readAt = new Date().toISOString();
        if (request.targets?.length === 0) {
          process.env.TBLINK_MATERIAL_SOURCE_READS = String(Number(process.env.TBLINK_MATERIAL_SOURCE_READS) + 1);
          return { directory, readAt, sequences: [], fixtureUsage: [], errors: [] };
        }
        process.env.TBLINK_MATERIAL_READS = String(Number(process.env.TBLINK_MATERIAL_READS) + 1);
        const sequences = directory.entries.map(entry => ({ sequence: entry.target, name: entry.name, cues: [{ index: 1, number: '1.100', name: process.env.TBLINK_MATERIAL_READS === '1' ? '原步骤名' : '控台修改后的步骤名' }] }));
        event.sender.send('link:ma2-read-progress', { id: request.progressId, phase: 'library', completed: 0, total: 3, detail: '读取目录', checkpoint: { directory, readAt } });
        event.sender.send('link:ma2-read-progress', { id: request.progressId, phase: 'library', completed: 1, total: 3, detail: '已读取第一条', sequences: [sequences[0]] });
        await new Promise(resolve => setTimeout(resolve, 3000));
        return { directory, readAt, sequences, fixtureUsage: [], errors: [], fixtureDetails: 'unavailable' };
      });
    }, file);
    await page.evaluate(() => localStorage.setItem('tblink.ma2-connection-method.v1', 'network'));
    await page.reload();
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    await expect(page.getByText('已打开：素材任务生命周期', { exact: false })).toBeVisible();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '灯光工作台', exact: true }).click();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('navigation', { name: '设置子子菜单' }).getByRole('button', { name: 'MA2 控台', exact: true }).click();
    await page.getByRole('button', { name: '读取 Cue', exact: true }).click();
    await expect.poll(() => app.evaluate(() => process.env.TBLINK_MATERIAL_READS)).toBe('1');
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '灯光工作台', exact: true }).click();
    await page.getByRole('button', { name: '单步', exact: true }).click();
    await expect(page.getByRole('button', { name: '试听序列 36 灯光步 1.100', exact: true })).toBeVisible();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '节目单', exact: true }).click();
    await expect.poll(() => savedValue(page, async () => (JSON.parse(await readFile(file, 'utf8')) as { ma2MaterialLibrary?: { library: { sequences: unknown[]; sourceUnverified?: boolean } } }).ma2MaterialLibrary?.library.sequences.length)).toBe(2);
    expect(await app.evaluate(() => process.env.TBLINK_MATERIAL_READS)).toBe('1');
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
    await page.getByRole('button', { name: '读取 Cue', exact: true }).click();
    await expect.poll(() => app.evaluate(() => process.env.TBLINK_MATERIAL_READS)).toBe('2');
    await expect.poll(() => savedValue(page, async () => parseLinkProject(JSON.parse(await readFile(file, 'utf8'))).ma2MaterialLibrary?.library?.sequences[1]?.cues[0]?.name)).toBe('控台修改后的步骤名');
    expect(await app.evaluate(() => process.env.TBLINK_MATERIAL_READS)).toBe('2');
    await page.evaluate(() => window.tbLink.setDocumentState({ version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null })); await app.close();
    app = await launch(); page = await app.firstWindow();
    await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('link:ma2-effect-library'); ipcMain.handle('link:ma2-effect-library', () => { throw new Error('重开不能自动扫描'); }); });
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '灯光工作台', exact: true }).click();
    await expect(page.getByLabel('素材序列', { exact: true })).toHaveAttribute('data-total-cues', '2');
    await page.getByRole('button', { name: '单步', exact: true }).click();
    await expect(page.getByRole('button', { name: '试听序列 36 灯光步 1.100', exact: true })).toBeVisible();
    await page.screenshot({ path: info.outputPath('material-restored.png') });
  } catch (error) {
    if (!page.isClosed()) {
      await writeFile(info.outputPath('failure-ui.txt'), await page.locator('body').innerText());
      await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '设置', exact: true }).click();
      await page.getByRole('navigation', { name: '设置子子菜单' }).getByRole('button', { name: 'MA2 控台', exact: true }).click();
      if (!await page.getByText('控台灯光', { exact: true }).isVisible()) await page.getByText('歌曲导入与同步', { exact: true }).click();
      await writeFile(info.outputPath('failure-settings.txt'), await page.locator('body').innerText());
    }
    throw error;
  } finally {
    if (!page.isClosed()) await page.evaluate(() => window.tbLink.setDocumentState({ version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null }));
    if (app.process().exitCode === null) await app.close();
  }
});

test('基于现场快照的 584 个 Cue 在原工作区内可查看、关闭恢复并一次入库', async ({}, info) => {
  test.skip(!existsSync(snapshot), '需要此前实机读取的只读素材快照');
  const library = ma2EffectLibrarySchema.parse(JSON.parse(await readFile(snapshot, 'utf8')));
  const total = library.sequences.reduce((count, sequence) => count + sequence.cues.length, 0);
  if (total < 584) {
    const sequence = Math.max(...library.directory.entries.map(entry => entry.target)) + 1;
    const name = '补足密集素材样本';
    library.directory.entries.push({ target: sequence, name });
    library.sequences.push({ sequence, name, cues: Array.from({ length: 584 - total }, (_, n) => ({ index: n + 1, number: (n + 1).toFixed(3), name: null })) });
  }
  expect(library.sequences.flatMap(sequence => sequence.cues)).toHaveLength(584);
  const project = createEmptyLinkProject('素材界面验收');
  project.schemaVersion = 2;
  project.ma2MaterialLibrary = { version: 1, source: '2.97.214.223:30000', library };
  project.rundown.push({ id: 'material', title: '素材界面', enabled: true, notes: '', cues: [], visualLayers: [], referenceMediaClips: [], lighting: createLightingDocument() });
  const path = info.outputPath('material.tblink');
  await writeFile(path, JSON.stringify(project));
  const executable = process.env.TBLINK_MA2_PACKAGED_EXE;
  const application = await electron.launch({ ...(executable ? { executablePath: executable } : {}), args: [`--user-data-dir=${info.outputPath('profile')}`, ...executable ? [] : [join(process.cwd(), 'out/main/index.cjs')]] });
  const page = await application.firstWindow();
  if (process.env.TBLINK_MA2_TEST_HIDDEN) await application.evaluate(({ BrowserWindow }) => { for (const window of BrowserWindow.getAllWindows()) window.hide(); });
  try {
    await application.evaluate(({ dialog }, file) => { dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [file] }); }, path);
    await page.getByRole('button', { name: '打开工程', exact: true }).click();
    await expect(page.getByText('素材界面验收', { exact: true })).toBeVisible();
    await page.evaluate(() => localStorage.setItem('tblink.ma2-connection-method.v1', 'network'));
    await application.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('link:ma2-network-status');
      ipcMain.handle('link:ma2-network-status', () => ({ state: 'disconnected', settings: null, passwordSaved: false, version: null, error: null }));
    });
    await page.reload();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '灯光工作台', exact: true }).click();
    await page.screenshot({ path: info.outputPath('workbench-before-materials.png') });
    await writeFile(info.outputPath('workbench-before-materials.html'), await page.content());
    await page.getByRole('button', { name: '单步', exact: true }).click();
    const pool = page.getByLabel('素材序列', { exact: true });
    await expect(pool).toHaveAttribute('data-total-cues', '584');
    expect(await pool.locator('.console-cue-cell').count()).toBeLessThan(584);
    const first = pool.getByRole('button').first();
    await first.click({ modifiers: ['Control'] });
    await pool.getByRole('button').nth(1).click({ modifiers: ['Control'] });
    await page.getByRole('button', { name: '素材筛选', exact: true }).click();
    const filters = page.getByRole('dialog', { name: '素材筛选', exact: true });
    await filters.getByRole('button', { name: '全选结果', exact: true }).click();
    await expect(filters.getByText('已选 584 项', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: '素材筛选', exact: true }).click();
    await first.click({ button: 'right' });
    const menu = page.getByRole('dialog', { name: 'Cue 右键菜单' });
    await menu.getByRole('menuitem', { name: '设置分类', exact: true }).click();
    await menu.getByRole('button', { name: '素材库', exact: true }).click();
    await menu.getByRole('button', { name: '确定', exact: true }).click();
    await expect.poll(() => savedValue(page, async () => parseLinkProject(JSON.parse(await readFile(path, 'utf8'))).ma2MaterialLibrary?.userLibrary?.entries.length)).toBe(584);
    await page.keyboard.press('Control+z');
    await expect.poll(() => savedValue(page, async () => parseLinkProject(JSON.parse(await readFile(path, 'utf8'))).ma2MaterialLibrary?.userLibrary?.entries.length ?? 0)).toBe(0);
    await page.keyboard.press('Control+Shift+z');
    await expect.poll(() => savedValue(page, async () => parseLinkProject(JSON.parse(await readFile(path, 'utf8'))).ma2MaterialLibrary?.userLibrary?.entries.length)).toBe(584);
    expect(parseLinkProject(JSON.parse(await readFile(path, 'utf8'))).ma2MaterialLibrary?.library).toEqual(library);
    await page.screenshot({ path: info.outputPath('classified-console-materials.png') });
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '节目单', exact: true }).click();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '灯光工作台', exact: true }).click();
    await expect(pool).toHaveAttribute('data-total-cues', '584');
    await page.reload();
    await page.getByRole('navigation', { name: '主要工作区' }).getByRole('button', { name: '灯光工作台', exact: true }).click();
    await expect(pool).toHaveAttribute('data-total-cues', '584');
    await pool.getByRole('button').first().focus(); await page.keyboard.press('End');
    await expect(pool.locator('[data-cue-cell="583"] button')).toBeFocused();
    await expect(pool.locator('[data-cue-cell="583"] button')).toBeInViewport();
    expect(await pool.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: info.outputPath('material-restored-bottom.png') });
  } finally {
    if (!page.isClosed()) await page.evaluate(() => window.tbLink.setDocumentState({ version: 1, dirty: false, consoleSynced: false, name: null, projectPath: null, projectId: null }));
    if (application.process().exitCode === null) await application.close();
  }
});
