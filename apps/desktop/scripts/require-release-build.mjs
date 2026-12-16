import { readFile, readdir } from 'node:fs/promises'
import { join, matchesGlob } from 'node:path'
import { developmentAccessIn } from '../../../scripts/release-config.mjs'

// electron-builder merges adjacent file patterns into one FileSet. Scan all output if
// the configuration has additional platform rules, remapped paths or no allowlist.
function outputIncluded(packager) {
  const files = packager.config.files
  if (!Array.isArray(files) || packager.platformSpecificBuildOptions?.files) return () => true
  const patterns = []
  for (const item of files) {
    if (typeof item === 'string') patterns.push(item)
    else if (item?.from == null && item?.to == null && Array.isArray(item?.filter)) patterns.push(...item.filter)
    else return () => true
  }
  const include = patterns.filter(pattern => !pattern.startsWith('!'))
  return file => !include.length || include.some(pattern => matchesGlob(join('out', file), pattern))
}

/** electron-builder beforePack. Only an `electron-vite build --mode release` bundle may become a package: a development
 * build keeps the local test entry (TBLINK_LOCAL_TEST_ACCESS, .local-test-access) that unpackaged e2e runs rely on. */
export default async function requireReleaseBuild(context) {
  const main = join(context.packager.projectDir, 'out/main/index.cjs')
  const found = developmentAccessIn(await readFile(main))
  if (found.length > 0) {
    throw new Error(`拒绝打包开发构建：${main} 含有 ${found.join('、')}。请用 pnpm dist 或 pnpm dist:dir，它们先执行 electron-vite build --mode release`)
  }
  const version = context.packager.appInfo.version
  // The shared stage stop/read channels also serve the manual preset editor.
  const feature = version === '0.5.19'
    ? /AI 编灯|ai-lighting|link:ma2-stage-|link:lighting-model-|prepare-lighting-model\.ps1|lighting-model-assets\.json|stage-layouts/
    : /["']AI 编灯["']|song-light-workspace|song-light-controls|link:ma2-(?:create-song-lights|song-light-stage|stage-plan-lighting)|link:ma3d-preview-frame|link:lighting-model-|prepare-lighting-model\.ps1|lighting-model-assets\.json/
  const output = join(context.packager.projectDir, 'out')
  const resources = [context.packager.config.extraResources, context.packager.platformSpecificBuildOptions?.extraResources]
  if (feature.test(JSON.stringify(resources))) throw new Error(`${version} 的打包资源中含有 AI 编灯组件`)
  const included = outputIncluded(context.packager)
  for (const file of await readdir(output, { recursive: true })) {
    if (!included(file)) continue
    if (/\.(?:[cm]?js|html|css)$/.test(file) && feature.test(await readFile(join(output, file), 'utf8'))) {
      throw new Error(`${version} 的 ${file} 中含有 AI 编灯组件`)
    }
  }
}
