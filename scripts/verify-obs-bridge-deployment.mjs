import { cp, mkdir, mkdtemp, readFile, writeFile, readdir, realpath } from 'node:fs/promises';
import { resolve, join, basename, dirname } from 'node:path';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { createHash, randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';

// Always use a fresh profile. Older OBS versions also discover the system plugin directory.
if (process.platform !== 'win32') throw new Error('Requires native Windows');
const root = process.cwd();
const sourceObs = process.argv[2];
const sourceDll = process.argv[3];
const useInstalledPlugin = process.argv.includes('--installed-plugin');
const checkVideo = process.argv.includes('--verify-video');
const checkCuts = checkVideo || process.argv.includes('--verify-cuts');
const previewMode = process.argv.find(arg => arg.startsWith('--preview='))?.slice('--preview='.length) ?? 'swap';
if (!['single', 'swap', 'fixed'].includes(previewMode)) throw new Error('Expected --preview=single, swap or fixed');
const password = randomUUID();
if (!sourceObs || !sourceDll) throw new Error('Usage: node scripts/verify-obs-bridge-deployment.mjs <OBS directory> <packaged DLL> [--installed-plugin] [--verify-cuts|--verify-video [--preview=single|swap|fixed]]');
const require = createRequire(join(root, 'apps/desktop/package.json'));
const viteRequire = createRequire(require.resolve('electron-vite/package.json'));
const { build } = viteRequire('esbuild');
const OBSWebSocket = require('obs-websocket-js').default;
const run = promisify(execFile);
const ps = async (script) => run('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from("$ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false);" + script, 'utf16le').toString('base64')], { windowsHide: true });
const quote = (value) => `'${value.replaceAll("'", "''")}'`;
await mkdir(join(root, 'artifacts'), { recursive: true });
const directory = await mkdtemp(join(tmpdir(), 'tblink-obs-release-'));
const obsDirectory = join(directory, 'obs');
const videoPath = join(directory, 'clock.mp4');
if (checkVideo) {
  await run(require('ffmpeg-static'), ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=30:duration=12',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '30', '-an', '-n', videoPath], { windowsHide: true });
}
console.log(`Isolated deployment: ${directory}`);
const sourceFolders = await readdir(resolve(sourceObs));
const obsFolders = ['bin', 'data', ...['obs-plugins', 'core'].filter(name => sourceFolders.includes(name))];
for (const name of obsFolders) {
  await cp(join(resolve(sourceObs), name), join(obsDirectory, name), {
    recursive: true,
    filter: (path) => basename(path).toLowerCase() !== 'tblink-realtime-preview.dll'
  });
}
const config = join(obsDirectory, 'config/obs-studio');
await mkdir(join(config, 'basic/profiles/Bridge'), { recursive: true });
await mkdir(join(config, 'basic/scenes'), { recursive: true });
await mkdir(join(config, 'plugin_config/obs-websocket'), { recursive: true });
const port = 19000 + Math.floor(Math.random() * 10000);
const global = `[General]\nFirstRun=false\nLastVersion=537001986\nEnableAutoUpdates=false\n\n[Basic]\nProfile=Bridge\nProfileDir=Bridge\nSceneCollection=Bridge\nSceneCollectionFile=Bridge\n\n[OBSWebSocket]\nFirstLoad=false\nServerEnabled=true\nServerPort=${port}\nAuthRequired=true\nServerPassword=${password}\n`;
await writeFile(join(config, 'global.ini'), global);
await writeFile(join(config, 'user.ini'), `${global}\n[BasicWindow]\nPreviewProgramMode=${checkCuts && previewMode !== 'single'}\nSwapScenesMode=${previewMode === 'swap'}\nPreviewEnabled=true\nSysTrayEnabled=false\n`);
await writeFile(join(config, 'basic/profiles/Bridge/basic.ini'), '[General]\nName=Bridge\n[Video]\nBaseCX=640\nBaseCY=360\nOutputCX=640\nOutputCY=360\nFPSType=0\nFPSCommon=30\n[Output]\nMode=Simple\n');
const cameras = checkCuts ? ['Camera A', 'Camera B', 'Camera C', 'Camera D'] : [];
const sceneNames = ['Bridge', ...cameras];
await writeFile(join(config, 'basic/scenes/Bridge.json'), JSON.stringify({
  name: 'Bridge', current_scene: 'Bridge', current_program_scene: 'Bridge', version: 2,
  sources: sceneNames.map(name => ({ name, id: 'scene', settings: { items: [] } })),
  scene_order: sceneNames.map(name => ({ name }))
}));
await writeFile(join(config, 'plugin_config/obs-websocket/config.json'), JSON.stringify({ alerts_enabled: false, auth_required: true, first_load: false, server_enabled: true, server_password: password, server_port: port }));
await build({ stdin: { contents: `export { ObsNativeSeek } from './apps/desktop/src/main/link/obs-native-seek';
export { particleEffectKinds, DEFAULT_REFERENCE_CANVAS_TRANSFORM } from './packages/schema/src/index';
export { materialSceneNames, MANAGED_OBS_SCENE_NAME } from './packages/core/src/managed-media-timeline'; export { installObsPlugins } from './apps/desktop/src/main/link/obs-live-install'; export { ObsLivePreview } from './apps/desktop/src/main/link/obs-live-preview';
export { ObsWebSocketAdapter } from './apps/desktop/src/main/link/obs-websocket-adapter'; export { confirmObsWindow, waitForObsEndpoint } from './apps/desktop/src/main/link/obs-startup';
export { portablePluginEnvironment } from './apps/desktop/src/main/link/obs-portable-plugins'; export { obsPluginFiles } from './apps/desktop/src/main/link/obs-plugin-files'; export { findLocalObsPid } from './apps/desktop/src/main/link/obs-editor-preview';`, resolveDir: root }, tsconfig: join(root, 'tsconfig.base.json'), bundle: true, platform: 'node', format: 'cjs', loader: { '.lua': 'text' }, outfile: join(directory, 'deployment.cjs') });
const { particleEffectKinds, DEFAULT_REFERENCE_CANVAS_TRANSFORM, ObsNativeSeek, materialSceneNames, MANAGED_OBS_SCENE_NAME, portablePluginEnvironment, obsPluginFiles, installObsPlugins, ObsLivePreview, ObsWebSocketAdapter, confirmObsWindow, waitForObsEndpoint, findLocalObsPid } = require(join(directory, 'deployment.cjs'));
const originalProgramData = process.env.ProgramData;
process.env.ProgramData = join(directory, 'program-data');
const packaged = dirname(resolve(sourceDll));
const inputs = obsPluginFiles.map(({ name, directory: folder }) => ({ name, source: existsSync(join(packaged, name)) ? join(packaged, name) : resolve(packaged, '..', folder, name) }));
await installObsPlugins(inputs);
if (originalProgramData === undefined) delete process.env.ProgramData;
else process.env.ProgramData = originalProgramData;
const programData = useInstalledPlugin ? originalProgramData : join(directory, 'program-data');
const pluginRoot = join(programData, 'obs-studio/plugins');
for (const { module, name } of obsPluginFiles) {
  const input = inputs.find(file => file.name === name);
  if (!(await readFile(join(pluginRoot, module, 'bin/64bit', name))).equals(await readFile(input.source))) {
    throw new Error('Installed component differs from the supplied build: ' + name);
  }
}
const executable = join(obsDirectory, 'bin/64bit/obs64.exe');
// OBS 33 calls the bin/64bit layout "legacy". Both paths must point to the same deployment.
const pluginEnv = obsFolders.includes('core') ? 'OBS_LEGACY_PLUGINS' : 'OBS_PLUGINS';
const pluginPaths = portablePluginEnvironment(directory, programData, obsFolders.includes('core'));
const launch = await ps(`$env:${pluginEnv}_PATH=${quote(pluginPaths[pluginEnv + '_PATH'])}; $env:${pluginEnv}_DATA_PATH=${quote(pluginPaths[pluginEnv + '_DATA_PATH'])}; $p=Start-Process -FilePath ${quote(executable)} -WorkingDirectory ${quote(join(obsDirectory, 'bin/64bit'))} -ArgumentList @('--portable','--multi','--disable-updater','--disable-missing-files-check') -WindowStyle Hidden -PassThru; @{pid=$p.Id;started=$p.StartTime.ToUniversalTime().ToString('o')}|ConvertTo-Json -Compress`);
const identity = JSON.parse(launch.stdout.replace(/^\uFEFF/, ''));
const client = new ObsLivePreview(() => Promise.resolve(identity.pid));
const socket = new OBSWebSocket();
const adapter = new ObsWebSocketAdapter(directory, socket, undefined, undefined, undefined, undefined,
  (address, timeout) => confirmObsWindow(address, join(root, 'tools/process-identity/bin/tblink-process-identity.exe'), timeout));
let connected = false;
try {
  const address = `ws://127.0.0.1:${port}`;
  await waitForObsEndpoint(address, identity.pid, 30000, url => findLocalObsPid(url, join(root, 'tools/process-identity/bin/tblink-process-identity.exe')));
  const status = await adapter.connect(address, password, 30000);
  connected = true;
  if (!(await adapter.readInventory()).scenes.includes('Bridge')) throw new Error('Isolated scene inventory missing');
  const exact = (await socket.call('GetInputKindList')).inputKinds.includes('tblink_media_source');
  const expected = Number(status.obsVersion.split('.')[0]) >= 32 && existsSync(join(obsDirectory, 'bin/64bit/avcodec-62.dll'));
  if (exact !== expected) throw new Error('Unexpected exact-video source availability: ' + exact);
  if (checkVideo) assert(exact, 'Video clock probe requires the exact-video source');
  const cuts = checkCuts ? await verifyCuts(adapter.mediaScenes) : undefined;
  const frames = [];
  for (let i = 0; i < 3; i++) {
    // An idle canvas can skip several seconds before it asks for its next frame.
    if (i === 1) await new Promise((resolve) => setTimeout(resolve, 3500));
    const frame = await client.next(`ws://127.0.0.1:${port}`);
    if (frame.width !== 640 || frame.height !== 360 || frame.rgba.byteLength !== 640 * 360 * 4) throw new Error('Unexpected frame dimensions');
    if (i === 1 && frame.sequence <= frames[0].sequence + 1) throw new Error('Preview did not resume with a fresh frame on the same connection');
    frames.push({ width: frame.width, height: frame.height, sequence: frame.sequence, bytes: frame.rgba.byteLength });
  }
  const modules = await ps(`(Get-Process -Id ${identity.pid} -ErrorAction Stop).Modules | Where-Object {$_.ModuleName -like 'tblink-*'} | ForEach-Object {$_.FileName}`);
  const loadedFiles = await Promise.all(modules.stdout.trim().split(/\r?\n/).map(path => realpath(path)));
  for (const { module, name } of obsPluginFiles) {
    const installed = join(pluginRoot, module, 'bin/64bit', name);
    const present = loadedFiles.some(path => path.toLowerCase() === installed.toLowerCase());
    if (present !== (!name.endsWith('.tbdll') || exact)) throw new Error('Unexpected loaded component: ' + installed);
  }
  const loaded = loadedFiles.find(path => basename(path) === 'tblink-realtime-preview.dll');
  const report = { passed: true, cuts, obsVersion: status.obsVersion, exactVideo: exact, webSocketVersion: status.webSocketVersion, executable, plugin: loaded, packagedSha256: createHash('sha256').update(await readFile(resolve(sourceDll))).digest('hex'), frames, scope: useInstalledPlugin ? 'Fresh portable OBS/config with verified system-installed DLL.' : 'Fresh portable OBS/config with isolated packaged DLL.' };
  await writeFile(join(directory, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error('Deployment verification failed:', error);
  throw error;
} finally {
  client.close();
  if (!connected) { await socket.connect(`ws://127.0.0.1:${port}`, password); connected = true; }
  try {
    assertIdle(await query('GetStreamStatus'), await query('GetRecordStatus'));
  } finally {
    await socket.disconnect();
  }
  const close = await ps(`$p=Get-Process -Id ${identity.pid} -ErrorAction Stop; if(-not $p.MainModule.FileName.Equals(${quote(executable)},[StringComparison]::OrdinalIgnoreCase) -or $p.StartTime.ToUniversalTime().ToString('o') -ne ${quote(identity.started)}){throw 'Process identity changed'};
Add-Type -TypeDefinition 'using System;using System.Text;using System.Runtime.InteropServices;public class CloseBridgeTest { public delegate bool E(IntPtr h,IntPtr p); [DllImport("user32.dll")] static extern bool EnumWindows(E e,IntPtr p); [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p); [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n); [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l); public static bool Close(uint pid){ bool sent=false;EnumWindows((h,p)=>{uint id;GetWindowThreadProcessId(h,out id);var s=new StringBuilder(512);GetWindowText(h,s,512);if(id==pid && s.ToString().StartsWith("OBS ")){sent=PostMessage(h,16,IntPtr.Zero,IntPtr.Zero);return false;}return true;},IntPtr.Zero);return sent;}}';
if(-not [CloseBridgeTest]::Close(${identity.pid})){throw 'OBS refused normal close'}; if(-not $p.WaitForExit(15000)){throw 'OBS did not exit; process retained'}`);
  if (close.stderr) console.log(close.stderr);
}

function assertIdle(stream, record) {
  if (stream.outputActive || record.outputActive) throw new Error('Isolated OBS output is active; refusing to close');
}

// Direct readbacks belong to this probe only. Bound them separately so an
// unresponsive OBS cannot stall the verifier before its normal cleanup.
async function query(type, data) {
  let timer;
  try {
    return await Promise.race([
      socket.call(type, data),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(type + ' timed out')), 2000); })
    ]);
  } finally {
    clearTimeout(timer);
  }
}

// In the isolated collection Bridge is black and the only picture is a
// known bright image. Measure the first visible return in the raw OBS feed,
// independently of the UI thread and the WebSocket reply. Never time a
// screenshot request or substitute a cached frame for a missing transition.
async function firstReturnFrame(start) {
  while (performance.now() - start < 2000) {
    const { rgba } = await client.next('ws://127.0.0.1:' + port);
    const elapsedMs = performance.now() - start;
    let rgb = 0;
    for (let i = 0; i < rgba.length; i += 128) rgb += rgba[i] + rgba[i + 1] + rgba[i + 2];
    if (rgb > 5000) return elapsedMs;
  }
  throw new Error('No visible return from Bridge');
}

async function enterBridge() {
  // Let the preceding studio transition finish even on fast machines.
  // The isolated Bridge scene represents an operator takeover.
  await delay(500);
  await query('SetCurrentProgramScene', { sceneName: 'Bridge' });
  await delay(500);
  const [blank] = await Promise.all([client.next('ws://127.0.0.1:' + port), delay(150)]);
  assert(!blank.rgba.some((channel, offset) => offset % 4 !== 3 && channel !== 0), 'Bridge did not reach black');
  assert.equal((await query('GetCurrentProgramScene')).currentProgramSceneName, 'Bridge');
}

async function verifyCuts(scenes) {
  const output = MANAGED_OBS_SCENE_NAME;
  const image = await readFile(join(root, 'apps/desktop/build/icon.png'));
  const sha256 = createHash('sha256').update(image).digest('hex');
  const assets = Array.from({ length: 256 }, (_, i) => ({
    id: 'image-' + i, name: 'image-' + i + '.png', folderId: null, relativePath: 'assets/' + i + '.png',
    kind: 'image', sha256, byteLength: image.length
  }));
  const pathFor = asset => join(directory, asset.name);
  for (const asset of assets) await writeFile(pathFor(asset), image);
  for (let i = 0; i < assets.length; i += 4) {
    const group = await Promise.allSettled(assets.slice(i, i + 4).map(async (asset, offset) => {
      await delay(offset * 6);
      await scenes.prepare('probe', asset, pathFor(asset));
    }));
    for (const result of group) if (result.status === 'rejected') throw result.reason;
  }
  await scenes.prepareOutputLayout();
  const check = async expected => {
    const items = await query('GetSceneItemList', { sceneName: output });
    const actual = items.sceneItems.filter(row => row.sceneItemEnabled)
      .sort((a, b) => b.sceneItemIndex - a.sceneItemIndex).map(row => row.sourceName);
    assert.deepEqual(actual, expected);
    assert.equal((await query('GetCurrentProgramScene')).currentProgramSceneName, output);
  };
  const acks = [];
  let returnMs, firstVisibleMs;
  for (let i = 0; i < 128; i++) {
    const asset = assets[(i * 29) % assets.length];
    const names = materialSceneNames('probe', asset);
    if (i === 84) {
      await enterBridge();
    }
    const start = performance.now();
    const frame = i === 84
      ? firstReturnFrame(start).then(ms => ({ ms }), error => ({ error }))
      : null;
    const event = {
      ...names, id: 'start-' + i, phase: 'start', frameNumber: i, itemId: 'song', clipId: 'clip-' + i,
      layerId: 'layer', layerIndex: 0, layerCount: 1, assetId: asset.id, assetName: asset.name,
      assetKind: asset.kind, relativePath: asset.relativePath, sourceOffsetMs: 0, embeddedAudioEnabled: false
    };
    await scenes.execute(event, pathFor(asset));
    const elapsed = performance.now() - start;
    acks.push(elapsed);
    if (frame) {
      returnMs = elapsed;
      const sample = await frame;
      if ('error' in sample) throw sample.error;
      firstVisibleMs = sample.ms;
    }
    await check([names.sourceName]);
    if (checkVideo && i === 127) await verifyParticles(event.sourceName, async transform => {
      assert.equal(await scenes.relook(transform ? { ...event, transform } : event), null);
    });
  }
  const video = checkVideo ? await verifyVideo(scenes, check) : undefined;
  const composition = '团播联动台·叠加·校验';
  await scenes.prepareComposition(composition, cameras);
  for (let i = 0; i < 48; i++) {
    const layers = [cameras[i % 4], cameras[(i + 2) % 4]];
    await scenes.compose(composition, layers);
    await check(layers);
  }
  if (checkVideo) {
    const sceneName = cameras[0];
    await query('CreateInput', { sceneName, inputName: 'Blue', inputKind: 'color_source_v3',
      inputSettings: { color: 0xff57230b, width: 640, height: 360 }, sceneItemEnabled: true });
    await scenes.prepareCameraLooks([sceneName]);
    const show = transform => scenes.compose(composition, [sceneName], transform ? { sceneName, transform } : undefined);
    await show();
    await delay(150);
    await verifyParticles(output, show);
    // Sample the real output across a crop, a cut and the return to the original camera.
    const original = await snapshot(output);
    const frameCrop = { kind: 'frame4x3', amount: 1, focus: 50 };
    for (const framing of [{ dimensions: { width: 7, height: 5 } }, { manualCrop: { top: 0.3, left: 0.1, bottom: 0.1, right: 0 } }]) {
      await show({ ...DEFAULT_REFERENCE_CANVAS_TRANSFORM, frameCrop: { ...frameCrop, ...framing } });
      await delay(150);
      assert.notEqual(original, await snapshot(output), 'Camera framing had no effect');
      await scenes.compose(composition, [cameras[1]]);
      await check([cameras[1]]);
      await show();
      await delay(150);
      assert.equal(original, await snapshot(output), 'Camera crop remained after a cut');
    }
    assert.deepEqual((await query('GetSourceFilterList', { sourceName: sceneName })).filters, []);
  }
  acks.sort((a, b) => a - b);
  return { sources: assets.length, verified: acks.length, composites: 48, video, previewMode, returnMs, firstVisibleMs,
    ackMedianMs: (acks[63] + acks[64]) / 2, ackP95Ms: acks[121], ackMaxMs: acks.at(-1) };
}

// A source kind can be listed even if a broken shader draws nothing. A still
// isolates particle motion and allows exact comparison after disabling it.
async function snapshot(sourceName) {
  const { imageData } = await query('GetSourceScreenshot', {
    sourceName, imageFormat: 'png', imageWidth: 320, imageHeight: 320
  });
  assert(imageData?.startsWith('data:image/png;base64,'));
  return imageData;
}

async function verifyParticles(sourceName, apply) {
  const frame = () => snapshot(sourceName);
  await adapter.checkShutter();
  assert.equal(adapter.getSnapshot().particles, 'ready');
  const original = await frame();
  for (const particles of particleEffectKinds) {
    const transform = { ...DEFAULT_REFERENCE_CANVAS_TRANSFORM, particles };
    await apply(transform);
    await delay(100);
    const first = await frame();
    assert(first !== original, particles + ' is invisible');
    await delay(100);
    assert(first !== await frame(), particles + ' is static');
  }
  await apply();
  await delay(100);
  assert(original === await frame(), 'Source changed after particle filter was disabled');
}

// Exercise the real priming, switch and cleanup path. Sample the decoder while
// the batch is still outstanding, so a delayed first PLAY cannot pass just by
// catching up at the end. The portable profile uses a 30 fps synthetic clip.
async function verifyVideo(scenes, check) {
  const input = await readFile(videoPath);
  const asset = { id: 'clock', name: 'clock.mp4', kind: 'video', durationMs: 12000, folderId: null, relativePath: 'assets/clock.mp4',
    sha256: createHash('sha256').update(input).digest('hex'), byteLength: input.length, width: 720, height: 1280 };
  const address = 'ws://127.0.0.1:' + port;
  const native = new ObsNativeSeek(async () => identity.pid);
  await native.prepare(address);
  const event = { ...materialSceneNames('probe', asset), id: 'clock-in', phase: 'start', frameNumber: 0, itemId: 'song',
    clipId: 'clock', layerId: 'layer', layerIndex: 0, layerCount: 1, assetId: asset.id, assetName: asset.name,
    assetKind: 'video', relativePath: asset.relativePath, sourceOffsetMs: 0, embeddedAudioEnabled: false };
  const inputName = event.sourceName;
  await scenes.prepare('probe', asset, videoPath);
  await scenes.prime(event, videoPath, restart => native.prime(address, inputName, restart, 'video'));
  await scenes.prepareOutputLayout();
  await enterBridge();
  const start = performance.now();
  const elapsed = () => performance.now() - start;
  const samples = [];
  async function observe() {
    while (elapsed() < 1600) {
      await delay(70);
      const sent = elapsed();
      const { mediaCursor, mediaState } = await query('GetMediaInputStatus', { inputName });
      const received = elapsed();
      assert.equal(mediaState, 'OBS_MEDIA_STATE_PLAYING');
      assert(Number.isFinite(mediaCursor));
      const errorMs = Math.max(0, sent - mediaCursor, mediaCursor - received);
      assert(errorMs <= 100, 'Decoder off by ' + errorMs + ' ms at ' + sent + ' ms');
      samples.push({ sent, received, mediaCursor, errorMs });
    }
    assert(samples.length >= 10, 'Too few decoder samples');
  }
  try {
    const [play, frame, cursor] = await Promise.allSettled([
      scenes.execute(event, videoPath).then(elapsed), firstReturnFrame(start), observe()
    ]);
    for (const result of [play, frame, cursor]) if (result.status === 'rejected') throw result.reason;
    await check([inputName]);
    assert.equal((await query('GetInputMute', { inputName })).inputMuted, true);
    return { returnMs: play.value, firstVisibleMs: frame.value, samples: samples.length,
      beforeReturn: samples.filter(sample => sample.received < play.value).length, first: samples[0],
      maxErrorMs: Math.max(...samples.map(sample => sample.errorMs)) };
  } finally {
    if (scenes.isActive(inputName)) await scenes.execute({ ...event, phase: 'stop' }, videoPath);
  }
}
