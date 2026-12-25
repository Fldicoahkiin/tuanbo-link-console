// After `electron-vite build --mode release`: the bundle must not carry the local test access that packaging refuses
// (apps/desktop/scripts/require-release-build.mjs). Verify Desktop runs this on every master push, so a leak shows up
// minutes after the change instead of half an hour into a release build.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { developmentAccessIn } from './release-config.mjs';

const bundles = ['apps/desktop/out/main/index.cjs', 'apps/desktop/out/preload/index.cjs'];
const found = bundles.flatMap(path => developmentAccessIn(readFileSync(path)).map(marker => `${path} 含有 ${marker}`));
if (found.length > 0) throw new Error(`正式模式构建带了本机开发测试通道，打包会被拒绝：${found.join('；')}`);
console.log(`正式模式构建不含本机开发测试通道：${bundles.join('、')}`);

// The installer exports generated files from embedded Lua. The filenames alone can survive a missing template.
const main = readFileSync(bundles[0], 'utf8');
for (const [file, marker] of [
  ['tblink_midi_setup.xml', 'local notes={-- TBLINK_NOTES'],
  ['tblink_midi.xml', 'midi_globals.TBLINK_MIDI_RX=receive_note']
]) {
  if (!main.includes(file) || !main.includes(marker)) throw new Error('正式模式构建缺少 MA2 双向 MIDI 插件文件，请检查 ' + file + ' 和对应的 Lua');
}
console.log('正式模式构建已包含 MA2 双向 MIDI 主插件和安装向导');

const preload = readFileSync(bundles[1], 'utf8');
for (const [method, channel] of [['pickProjectDocument', 'link:pick-open-project'], ['exportProjectPackage', 'link:export-project-package']]) {
  if (!preload.includes(method) || !preload.includes(channel) || !main.includes(channel)) {
    throw new Error('正式版缺少工程包功能，请核对 ' + method + ' 和 ' + channel);
  }
}
console.log('已核对正式版工程包导入和导出通道');
for (const channel of ['link:vj-launch', 'link:phosphor-position', 'link:phosphor-panel', 'link:phosphor-drop-accept']) {
  if (!main.includes(channel) || !preload.includes(channel)) throw new Error('缺少 VJ 通道 ' + channel);
}
const renderer = readdirSync('apps/desktop/out/renderer/assets');
if (['link:pixel-wall-control', 'link:pixel-relay-start', 'link:pixel-output-check'].some(channel => main.includes(channel))
    || existsSync('apps/desktop/out/main/pixel-output-worker.cjs')
    || renderer.some(name => /^(PixelMixDesk|PixelTrackEditor)-/.test(name))) {
  throw new Error('正式版意外启用了灯箱工作区或输出');
}
console.log('已核对 VJ 和 Phosphor 通道，灯箱工作区和输出未启用');
