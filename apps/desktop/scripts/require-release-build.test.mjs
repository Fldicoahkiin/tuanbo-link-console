import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import requireReleaseBuild from './require-release-build.mjs'

async function project(main) {
  const directory = await mkdtemp(join(tmpdir(), 'tblink-pack-'))
  if (main !== undefined) {
    await mkdir(join(directory, 'out/main'), { recursive: true })
    await writeFile(join(directory, 'out/main/index.cjs'), main)
  }
  return { packager: { projectDir: directory, appInfo: { version: '0.5.19' }, config: {} } }
}

test('打包只接受 release 构建：开发构建的本机测试入口一律拒绝', async () => {
  for (const development of ['localTestAccessEnabled(app.isPackaged, process.env.TBLINK_LOCAL_TEST_ACCESS)', "existsSync(join(app.getAppPath(), '.local-test-access'))", 'message: "本机开发测试通道已启用；此状态不是正式激活授权"']) {
    await assert.rejects(requireReleaseBuild(await project(development)), /拒绝打包开发构建/)
  }
  await assert.rejects(requireReleaseBuild(await project(undefined)), /ENOENT/)
  await requireReleaseBuild(await project('const getLicenseStatus = async () => (await getLicenseService()).status();'))
})

test('安装包只收录正式的主进程、预加载和界面构建，仍检查每个正式目录', async () => {
  const { build } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'))
  assert.deepEqual(build.files.filter(file => file.startsWith('out/')), ['out/main/**', 'out/preload/**', 'out/renderer/**'])
  const context = await project('const ready = true')
  context.packager.appInfo.version = '0.5.31'
  const out = join(context.packager.projectDir, 'out')
  const addChunk = async dir => {
    await mkdir(join(out, dir), { recursive: true })
    const file = join(out, dir, 'chunk.js')
    await writeFile(file, 'const page = "AI 编灯"')
    return file
  }
  await addChunk('toolbar-e2e/renderer/assets')
  for (const files of [build.files, [{ filter: build.files }]]) {
    context.packager.config.files = files
    await requireReleaseBuild(context)
    for (const dir of ['main/chunks', 'preload', 'renderer/assets']) {
      const file = await addChunk(dir)
      await assert.rejects(requireReleaseBuild(context), /chunk\.js 中含有 AI 编灯/)
      await writeFile(file, 'const page = "软件控台"')
    }
  }
  context.packager.config.files = ['out/**']
  await assert.rejects(requireReleaseBuild(context), /toolbar-e2e/)
})

test('0.5.19 的资源、控台接口和异步页面都按稳定版范围核对', async () => {
  const context = await project('const ready = true')
  const output = join(context.packager.projectDir, 'out')
  await mkdir(join(output, 'renderer/assets'), { recursive: true })
  const chunk = join(output, 'renderer/assets/panel.js')
  await writeFile(chunk, 'const page = "ai-lighting"')
  await assert.rejects(requireReleaseBuild(context), /panel\.js 中含有 AI 编灯/)
  await writeFile(chunk, 'const page = "lighting"')
  context.packager.config.extraResources = [{ from: '../scripts', filter: ['prepare-lighting-model.ps1'] }]
  await assert.rejects(requireReleaseBuild(context), /打包资源中含有 AI 编灯/)
  context.packager.config.extraResources = []
  await requireReleaseBuild(context)
  await writeFile(join(output, 'main/index.cjs'), 'handle("link:ma2-stage-open")')
  await assert.rejects(requireReleaseBuild(context), /index\.cjs 中含有 AI 编灯/)
})

test('正式版保留手动灯光功能并拦住 AI 编灯入口、后台接口及模型资源', async () => {
  const ctx = await project('handle("link:ma2-stage-stop"); handle("link:ma2-preset-material")')
  ctx.packager.appInfo.version = '0.5.23'
  const file = join(ctx.packager.projectDir, 'out/preload.cjs')
  for (const marker of ['"AI 编灯"', 'song-light-workspace', 'link:ma2-create-song-lights', 'link:ma3d-preview-frame', 'link:lighting-model-prepare']) {
    await writeFile(file, marker)
    await assert.rejects(requireReleaseBuild(ctx), /含有 AI 编灯/)
  }
  await writeFile(file, '旧版更新日志曾提到「AI 编灯」。')
  await requireReleaseBuild(ctx)
  ctx.packager.config.extraResources = ['lighting-model-assets.json']
  await assert.rejects(requireReleaseBuild(ctx), /打包资源中含有 AI 编灯/)
})
