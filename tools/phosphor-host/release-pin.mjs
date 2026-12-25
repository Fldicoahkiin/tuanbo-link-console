import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runtimeTree } from '../../scripts/runtime-tree.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const manifest = join(here, 'release-pin.json');

// A valid checksum for an old runtime is not enough. Bind the release to the
// current editor patch, build recipe and translations, even on CI without VJ assets.
export async function editorInputs(directory, patch) {
  const digest = createHash('sha256');
  for (const file of [patch, 'build-editor.ps1', 'localize-editor.mjs', 'zh-CN-extra.json', 'luma.glsl']) {
    const text = await readFile(join(directory, file), 'utf8');
    digest.update(file + '\0' + text.replaceAll('\r\n', '\n') + '\0');
  }
  return digest.digest('hex');
}

export async function verifyEditorInputs(directory, provenance) {
  const current = await editorInputs(here, provenance.patch);
  if (current !== provenance.inputsSha256 || current !== await editorInputs(directory, provenance.patch)) {
    throw new Error('Phosphor 编辑器和当前工程使用的补丁或构建文件不一致，请重新构建并更新固定资产。');
  }
}

async function editorTree(directory, provenance) {
  await verifyEditorInputs(directory, provenance);
  const required = ['Phosphor.exe', 'ffmpeg.exe', 'avcodec-63.dll', 'avformat-63.dll', 'LICENSE',
    'build-editor.ps1', 'localize-editor.mjs', 'zh-CN-extra.json', 'luma.glsl', 'gl-transitions/luma.glsl', provenance.patch, 'phosphor-v' + provenance.version + '-source.zip'];
  for (const file of required) {
    const info = await stat(join(directory, file));
    if (!info.isFile() || !info.size) throw new Error('Phosphor 文件无效 ' + file);
  }
  return runtimeTree(directory);
}

export async function verifyPhosphorRelease(directory) {
  const { outputs, provenance } = JSON.parse(await readFile(manifest, 'utf8'));
  const tree = await editorTree(directory, provenance);
  if (tree.sha256 !== outputs.sha256 || tree.files !== outputs.files || tree.bytes !== outputs.bytes) {
    throw new Error('Phosphor 与 release-pin.json 不一致 ' + directory + ' ' + JSON.stringify(tree));
  }
  return tree;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, flag] = process.argv.slice(2);
  if (!directory || (flag && flag !== '--write')) throw new Error('node tools/phosphor-host/release-pin.mjs <目录> [--write]');
  if (flag === '--write') {
    const { provenance } = JSON.parse(await readFile(manifest, 'utf8'));
    provenance.inputsSha256 = await editorInputs(here, provenance.patch);
    const outputs = await editorTree(resolve(directory), provenance);
    await writeFile(manifest, JSON.stringify({ version: 1, outputs, provenance }, null, 2) + '\n');
  }
  console.log(await verifyPhosphorRelease(resolve(directory)));
}
