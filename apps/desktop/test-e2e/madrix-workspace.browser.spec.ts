import { expect, test, type Page } from '@playwright/test';
import { build } from 'esbuild';
import { resolve } from 'node:path';

async function openDesk(page: Page, stale = false): Promise<void> {
  const bundle = await build({
    stdin: { resolveDir: process.cwd(), loader: 'tsx', contents: `
      import { useState } from 'react';
      import { createRoot } from 'react-dom/client';
      import { MadrixEditor, QlcEditor } from './src/renderer/src/link/components/PhosphorEditor';
      import { linkDesktopViewModel as desktop } from './src/renderer/src/link/view-models/link-desktop-view-model';
      let installed = false;
      const events = window.madrixEvents = [];
      Object.assign(desktop, {
        controlWindow: async action => { events.push(action); },
        positionMadrix: async bounds => {
          if (bounds && !installed) throw new Error('请选择已安装的 MADRIX 5 主程序 MADRIX.exe。');
          events.push(bounds ? '显示' : '隐藏');
        },
        onMadrixClosed: () => () => {},
        downloadMadrix: async () => { events.push('官网下载'); },
        chooseMadrix: async () => { installed = true; return true; }
      });
      function Desk() {
        const [open, setOpen] = useState(true);
        if (${stale}) return <QlcEditor />;
        return <><button onClick={() => setOpen(!open)}>{open ? '节目灯箱轨' : '返回 MADRIX 5'}</button>
          {open && <MadrixEditor />}</>;
      }
      createRoot(document.getElementById('root')).render(<Desk />);
    ` }, bundle: true, write: false, platform: 'browser', jsx: 'automatic', outfile: 'madrix.js',
    alias: { '@tb/core/link': resolve('../../packages/core/src/link-public.ts'), '@tb/schema': resolve('../../packages/schema/src/index.ts') },
    define: { 'import.meta.url': JSON.stringify('http://127.0.0.1/madrix') }
  });
  await page.route('http://127.0.0.1/madrix', route => route.fulfill({ contentType: 'text/html',
    body: '<meta charset="utf-8"><style>.phosphor-editor{height:500px}</style><div id="root"></div>' }));
  await page.goto('http://127.0.0.1/madrix');
  await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.js'))!.text });
}

test('旧联动台缺少 QLC+ 接口时引导正常退出', async ({ page }) => {
  await openDesk(page, true);
  await expect(page.getByRole('alert')).toContainText('联动台需要重启');
  await expect(page.getByRole('button', { name: '重新打开' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /安装 QLC/ })).toHaveCount(0);
  await page.getByRole('button', { name: '退出联动台' }).click();
  await expect.poll(() => page.evaluate('window.madrixEvents.at(-1)')).toBe('close');
});

test('灯箱打开原版，缺少安装时可下载或选择，切页隐藏再恢复', async ({ page }) => {
  await openDesk(page);
  await expect(page.getByRole('alert')).toContainText('MADRIX.exe');
  await page.getByRole('button', { name: '下载官方最新版' }).click();
  await expect.poll(() => page.evaluate('window.madrixEvents.includes("官网下载")')).toBe(true);
  await page.getByRole('button', { name: '选择 MADRIX.exe' }).click();
  const editor = page.getByLabel('MADRIX 5 编辑器');
  await expect(editor).toHaveAttribute('data-ready', 'true');
  await page.getByRole('button', { name: '节目灯箱轨' }).click();
  await expect.poll(() => page.evaluate('window.madrixEvents.at(-1)')).toBe('隐藏');
  await page.getByRole('button', { name: '返回 MADRIX 5' }).click();
  await expect(editor).toHaveAttribute('data-ready', 'true');
});
