import { expect,test,_electron as electron } from '@playwright/test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir,writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import ffmpeg from 'ffmpeg-static';
import { createDefaultIntegrationProfile } from '../src/renderer/src/link/view-models/local-integration-profile';
import { closeDiscarding } from './save-questions';

test('独立播放使用独立资料目录，读取音频、裁剪、显示卡片并停止',async({},info)=>{
  if(!ffmpeg)throw new Error('请先安装音频组件');
  const profile=info.outputPath('profile');
  await mkdir(join(profile,'link-integrations'),{recursive:true});
  const settings=createDefaultIntegrationProfile();
  settings.obs.autoConnectOnLaunch=false;
  await writeFile(join(profile,'link-integrations/profile.json'),JSON.stringify(settings));
  const path=info.outputPath('开场音乐.wav');
  await promisify(execFile)(ffmpeg,['-loglevel','error','-f','lavfi','-i','sine=f=440:d=8','-af','volume=0.001',path],{windowsHide:true});
  const app=await electron.launch({args:['--user-data-dir='+profile,join(process.cwd(),process.env.DESK_CHECK_OUT??'out','main/index.cjs')]});
  const page=await app.firstWindow();
  try{
    const errors:string[]=[];
    page.on('pageerror',e=>errors.push(e.message));
    await app.evaluate(({BrowserWindow,dialog},file)=>{
      const win=BrowserWindow.getAllWindows()[0]!;
      win.unmaximize();win.setContentSize(1280,720);
      dialog.showOpenDialog=()=>Promise.resolve({canceled:false,filePaths:[file]});
    },path);
    const open=page.getByRole('button',{name:'独立播放',exact:true});
    await open.click();
    const desk=page.getByRole('region',{name:'独立播放',exact:true});
    const navigation=page.getByRole('navigation',{name:'主要工作区'});
    await expect(desk).toBeVisible();
    await expect(page.getByRole('dialog',{name:'独立播放'})).toHaveCount(0);
    await expect(navigation).toBeVisible();
    await expect(navigation.getByRole('button', { name: 'VJ', exact: true })).toBeInViewport();
    await expect(navigation.getByRole('button', { name: '灯箱', exact: true })).toHaveCount(0);
    await expect(page.locator('.titlebar')).toBeVisible();
    await expect(navigation.getByRole('button',{name:'设置',exact:true})).toBeInViewport();
    expect(await navigation.evaluate(n=>n.scrollHeight<=n.clientHeight)).toBe(true);
    await expect(page.locator('.app-sidebar .desk-sidebar')).toBeVisible();
    const btn=(name:string)=>desk.getByRole('button',{name,exact:true});
    await btn('导入').click();
    const card=desk.locator('.desk-tile').first();
    await expect(card).toContainText('开场音乐');
    await btn('裁剪').click();
    await desk.getByLabel('倒放').check();
    await btn('属性').click();
    await desk.getByLabel('素材音量 %').fill('0');
    await btn('播放').click();
    await expect(desk.locator('.desk-transport')).toContainText('播放中');
    await btn('多轨').click();
    await btn('添加所选音轨').click();
    await desk.getByLabel('分组音量 %').fill('0');
    await btn('全部播放').click();
    await expect(desk.locator('.desk-tool')).toContainText('播放中');
    await desk.locator('.desk-transport').getByRole('button',{name:'暂停'}).click();
    await expect(desk.locator('.desk-tool')).toContainText('播放中');
    await btn('属性').click();
    await expect(desk.locator('.desk-transport')).toContainText('已暂停');
    await page.screenshot({path:info.outputPath('desk.png')});
    await page.keyboard.press('Shift+Escape');
    await expect(desk.locator('.desk-transport')).toContainText('已停止');
    await btn('多轨').click();
    await expect(desk.locator('.desk-tool')).toContainText('已停止');
    await btn('文字提示').click();
    await btn('播放').click();
    await expect(desk.locator('.desk-prompt')).toContainText('等待主持人');
    await navigation.getByRole('button',{name:'节目单',exact:true}).click();
    await expect(btn('停止并离开')).toBeVisible();
    await btn('取消').click();
    await page.locator('.desk-titlebar').getByRole('button',{name:'全部停止'}).click();
    for(const name of ['多轨','录音','节目单','定时','主持稿','手机','热备','设备','导出','设置','快捷键','帮助']){
      await btn(name).click();
      await expect(desk.locator('.desk-tool')).toHaveAttribute('aria-label',name);
    }
    await navigation.getByRole('button',{name:'节目单',exact:true}).click();
    await expect(desk).toHaveCount(0);
    await open.click();
    await expect(desk.locator('.desk-tile')).toHaveCount(2);
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0]!.setContentSize(1180,720));
    await expect.poll(()=>page.evaluate(()=>window.innerWidth)).toBe(1180);
    expect(await navigation.evaluate(n=>n.scrollHeight<=n.clientHeight)).toBe(true);
    expect(await desk.evaluate(n=>n.scrollWidth<=n.clientWidth)).toBe(true);
    await expect(navigation.getByRole('button',{name:'设置',exact:true})).toBeInViewport();
    await expect(page.locator('.desk-titlebar')).toBeInViewport();
    await navigation.getByRole('button',{name:'设置',exact:true}).click();
    await expect(desk).toHaveCount(0);
    await expect(navigation.getByRole('button',{name:'设置',exact:true})).toHaveAttribute('aria-current','page');
    await open.click();
    await expect(desk.locator('.desk-tile')).toHaveCount(2);
    expect(errors).toEqual([]);
  }catch(e){
    await page.screenshot({path:info.outputPath('problem.png')});throw e;
  }finally{
    if(await page.locator('.audio-desk').count())await page.evaluate(()=>window.tbLink.audioDesk({kind:'exit'}));
    await closeDiscarding(app);
  }
});
