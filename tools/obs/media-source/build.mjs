import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { cp, mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { obsCompiler, run } from '../native-preview/compiler.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const work = join(root, 'build');
const archives = join(work, 'archives');
const bundle = join(work, 'sources');
const upstream = join(bundle, 'upstream');
const lock = JSON.parse(await readFile(join(root, 'source-lock.json'), 'utf8'));
const libraries = ['avcodec', 'avformat', 'avutil', 'avdevice', 'swscale'];
const decoder = 'shared/media-playback/media-playback';
await mkdir(archives, { recursive: true });
const compiler = await obsCompiler();

async function extract(name, release) {
  const path = join(archives, name + '.zip');
  const extracted = join(work, release.sha256);
  if (existsSync(join(extracted, '.complete'))) return extracted;
  const sha256 = async file => createHash('sha256').update(await readFile(file)).digest('hex');
  if (!existsSync(path) || await sha256(path) !== release.sha256) {
    const partial = path + '.part';
    run('curl.exe', ['--fail', '--location', '--silent', '--show-error', '--connect-timeout', '20',
      '--speed-limit', '1024', '--speed-time', '30', '--max-time', '1200', '--retry', '3',
      '--retry-all-errors', '--retry-max-time', '1800', '--output', partial, release.url]);
    const actual = await sha256(partial);
    if (actual !== release.sha256) throw new Error(name + ' SHA-256 不匹配：' + actual);
    await rename(partial, path);
  }
  await mkdir(extracted, { recursive: true });
  const paths = name === 'obs' ? ['libobs', 'shared/media-playback', 'plugins/obs-ffmpeg', 'deps/w32-pthreads', 'COPYING', 'AUTHORS'].map(entry => 'obs-studio-' + release.revision + '/' + entry) : ['include', 'lib', 'licenses/FFmpeg'];
  run('tar.exe', ['-xf', path, '-C', extracted, ...paths]);
  await writeFile(join(extracted, '.complete'), release.sha256);
  return extracted;
}

async function copyIncludes(from, to) {
  await cp(from, to, {
    recursive: true,
    filter: async p => (await stat(p)).isDirectory() || extname(p) === '.h',
  });
}

async function collectUpstream() {
  const bundled = resolve(root, '../../../upstream');
  if (existsSync(join(bundled, 'obs/COPYING'))) {
    await cp(bundled, upstream, { recursive: true });
    return;
  }
  const obsArchive = await extract('obs', lock.obs);
  const obs = join(obsArchive, 'obs-studio-' + lock.obs.revision);
  const deps = await extract('deps', lock.deps);
  const src = join(upstream, 'obs');
  for (const dir of ['libobs', 'deps/w32-pthreads', 'plugins/obs-ffmpeg', decoder]) {
    await copyIncludes(join(obs, dir), join(src, dir));
  }
  for (const file of [decoder + '/decode.c', decoder + '/media.c', decoder + '/cache.c', decoder + '/media-playback.c',
    'plugins/obs-ffmpeg/obs-ffmpeg-source.c', 'COPYING', 'AUTHORS',
    'deps/w32-pthreads/COPYING', 'deps/w32-pthreads/COPYING.LIB', 'deps/w32-pthreads/CONTRIBUTORS']) {
    await cp(join(obs, file), join(src, file));
  }
  const sdk = join(upstream, 'deps');
  await mkdir(join(sdk, 'lib'), { recursive: true });
  for (const name of libraries) {
    await cp(join(deps, 'include', 'lib' + name), join(sdk, 'include', 'lib' + name), { recursive: true });
    await cp(join(deps, 'lib', name + '.lib'), join(sdk, 'lib', name + '.lib'));
  }
  await cp(join(deps, 'licenses/FFmpeg'), join(sdk, 'licenses/FFmpeg'), { recursive: true });
}
await collectUpstream();

// Keep the corresponding source tree pristine. Every compilation patches a
// separate copy, so media.c, decode.c and cache.c share the same struct layout.
const source = join(work, 'patched');
await cp(join(upstream, 'obs'), source, { recursive: true });
for (const file of [decoder + '/media.c', decoder + '/media.h', decoder + '/decode.c', decoder + '/decode.h',
  decoder + '/media-playback.c', decoder + '/media-playback.h', 'plugins/obs-ffmpeg/obs-ffmpeg-source.c']) {
  const target = join(source, file);
  await writeFile(target, (await readFile(target, 'utf8')).replaceAll('\r\n', '\n'));
}
run('git', ['-C', source, 'init', '--quiet']);
run('git', ['-C', source, '-c', 'core.autocrlf=false', 'apply', '--whitespace=nowarn', join(root, 'exact-seek.patch')]);
const imports = ['obs', 'w32-pthreads'].map(name => {
  const lib = join(work, name + '.lib');
  run(compiler, ['dlltool', '-m', 'i386:x86-64', '-d', join(root, name + '.def'), '-l', lib]);
  return lib;
});
const deps = join(upstream, 'deps');
const flags = ['cc', '-target', 'x86_64-windows-gnu', '-shared', '-O2', '-s', '-ffile-prefix-map=' + work + '=.'];
run(compiler, [...flags, join(root, 'loader.c'), '-o', join(root, 'tblink-media-source.dll')]);
// Embed the same shader in the portable module and its reproducible source archive.
const shader = await readFile(join(root, 'particles.effect'), 'utf8');
await writeFile(join(work, 'particles.h'), shader.split(/\r?\n/).map(line => JSON.stringify(line + '\n')).join('\n'));
const vision = join(upstream, 'vision');
await mkdir(vision, { recursive: true });
await Promise.all(Object.entries(lock.vision).map(async ([file, [url, expected]]) => {
  const target = join(work, file);
  const bundled = resolve(root, '../../../upstream/vision', file);
  if (existsSync(bundled)) await cp(bundled, target);
  const ok = async () => existsSync(target) && createHash('sha256').update(await readFile(target)).digest('hex') === expected;
  if (!await ok()) {
    run('curl.exe', ['--fail', '-LsS', '--connect-timeout', '20', '--max-time', '1200', '--retry', '3', url, '-o', target]);
    if (!await ok()) throw new Error(file + ' SHA-256 不匹配');
  }
  await cp(target, join(vision, file));
}));
run('tar.exe', ['-xf', join(work, 'ort.zip'), '-C', work, 'build/native/include/onnxruntime_c_api.h',
  'LICENSE', 'ThirdPartyNotices.txt', 'runtimes/win-x64/native/onnxruntime.dll']);
for (const name of ['LICENSE', 'ThirdPartyNotices.txt']) await cp(join(work, name), join(vision, name));
await cp(join(work, 'runtimes/win-x64/native/onnxruntime.dll'), join(root, 'tblink-vision.tbdll'));
const rc = join(work, 'vision.rc');
await writeFile(rc, ['person_detection', 'pose_estimation'].map((model, i) =>
  (101+i) + ' RCDATA "' + model + '_mediapipe_2023mar.onnx' + '"').join('\n') + '\n');
const resources = join(work, 'vision.res');
run(compiler, ['rc', '/I', work, '/fo', resources, rc]);
const portable = (await readFile(join(root, 'dance-shader.ts'), 'utf8')).trim();
const prefix = 'export const danceSource = `';
if (!portable.startsWith(prefix) || !portable.endsWith('`;')) throw new Error('舞台效果缺少共享着色器');
const program = portable.slice(prefix.length, -2)
  .replace(/\bvec([234])\b/g, 'float$1').replaceAll('mix(', 'lerp(').replaceAll('fract(', 'frac(')
  .replaceAll('atan(', 'atan2(');
const sourceShader = (await readFile(join(root, 'dance.effect'), 'utf8')).replace('// DANCE', program);
await writeFile(join(work, 'dance.h'), sourceShader.split(/\r?\n/).map(line => JSON.stringify(line + '\n')).join('\n'));
await writeFile(join(work, 'dance.effect'), sourceShader);
const include = [root, work, join(work, 'build/native/include'), join(source, 'libobs'), join(source, 'deps/w32-pthreads'), join(source, 'shared/media-playback'), join(source, decoder), join(deps, 'include')];
run(compiler, [...flags, '-DPTW32_STATIC_LIB', '-include', join(root, 'compiler-atomics.h'), ...include.flatMap(dir => ['-I', dir]),
  join(root, 'module.c'), join(root, 'motion-trail.c'), join(root, 'particles.c'), join(root, 'dance.c'), join(root, 'vision.c'), resources, ...['media.c', 'decode.c', 'cache.c', 'media-playback.c'].map(file => join(source, decoder, file)),
  join(source, 'plugins/obs-ffmpeg/obs-ffmpeg-source.c'), ...imports, ...libraries.map(name => join(deps, 'lib', name + '.lib')),
  '-o', join(root, 'tblink-media-ffmpeg62.tbdll')]);

const recipes = join(bundle, 'tools/obs/media-source');
await mkdir(recipes, { recursive: true });
const recipeFiles = ['build.mjs', 'source-lock.json', 'loader.c', 'module.c', 'motion-trail.c', 'particles.c', 'particles.effect', 'dance.c', 'dance-shader.ts', 'dance.effect', 'vision.c', 'vision.h', 'obsconfig.h', 'compiler-atomics.h',
  'obs.def', 'w32-pthreads.def', 'exact-seek.patch', 'README.md', 'COPYING'];
for (const file of recipeFiles) {
  await cp(join(root, file), join(recipes, file));
}
const toolchain = join(bundle, 'tools/obs/native-preview');
await mkdir(toolchain, { recursive: true });
for (const file of ['compiler.mjs', 'compiler-release.json']) await cp(resolve(root, '../native-preview', file), join(toolchain, file));
const archive = join(root, 'tblink-media-source-sources.zip');
run('tar.exe', ['-acf', archive, '-C', bundle, 'upstream',
  ...recipeFiles.map(file => 'tools/obs/media-source/' + file),
  'tools/obs/native-preview/compiler.mjs', 'tools/obs/native-preview/compiler-release.json']);
console.log(basename(archive));
