import { cp, mkdir, mkdtemp, readFile, writeFile, readdir, realpath } from 'node:fs/promises';
import { resolve, join, basename, dirname } from 'node:path';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';

// Always use a fresh profile. Older OBS versions also discover the system plugin directory.
if (process.platform !== 'win32') throw new Error('Requires native Windows');
const root = process.cwd();
const sourceObs = process.argv[2];
const sourceDll = process.argv[3];
const useInstalledPlugin = process.argv[4] === '--installed-plugin';
if (!sourceObs || !sourceDll) throw new Error('Usage: node scripts/verify-obs-bridge-deployment.mjs <OBS directory> <packaged DLL> [--installed-plugin]');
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
const global = `[General]\nFirstRun=false\nLastVersion=537001986\nEnableAutoUpdates=false\n\n[Basic]\nProfile=Bridge\nProfileDir=Bridge\nSceneCollection=Bridge\nSceneCollectionFile=Bridge\n\n[OBSWebSocket]\nFirstLoad=false\nServerEnabled=true\nServerPort=${port}\nAuthRequired=false\n`;
await writeFile(join(config, 'global.ini'), global);
await writeFile(join(config, 'user.ini'), `${global}\n[BasicWindow]\nPreviewEnabled=true\nSysTrayEnabled=false\n`);
await writeFile(join(config, 'basic/profiles/Bridge/basic.ini'), '[General]\nName=Bridge\n[Video]\nBaseCX=640\nBaseCY=360\nOutputCX=640\nOutputCY=360\nFPSType=0\nFPSCommon=30\n[Output]\nMode=Simple\n');
await writeFile(join(config, 'basic/scenes/Bridge.json'), JSON.stringify({ name: 'Bridge', current_scene: 'Bridge', current_program_scene: 'Bridge', sources: [{ name: 'Bridge', id: 'scene', settings: { items: [] } }], scene_order: [{ name: 'Bridge' }], version: 2 }));
await writeFile(join(config, 'plugin_config/obs-websocket/config.json'), JSON.stringify({ alerts_enabled: false, auth_required: false, first_load: false, server_enabled: true, server_password: '', server_port: port }));
await build({ stdin: { contents: `export { installObsPlugins } from './apps/desktop/src/main/link/obs-live-install'; export { ObsLivePreview } from './apps/desktop/src/main/link/obs-live-preview';
export { ObsWebSocketAdapter } from './apps/desktop/src/main/link/obs-websocket-adapter'; export { waitForObsEndpoint } from './apps/desktop/src/main/link/obs-startup';
export { portablePluginEnvironment } from './apps/desktop/src/main/link/obs-portable-plugins'; export { obsPluginFiles } from './apps/desktop/src/main/link/obs-plugin-files'; export { findLocalObsPid } from './apps/desktop/src/main/link/obs-editor-preview';`, resolveDir: root }, tsconfig: join(root, 'tsconfig.base.json'), bundle: true, platform: 'node', format: 'cjs', loader: { '.lua': 'text' }, outfile: join(directory, 'deployment.cjs') });
const { portablePluginEnvironment, obsPluginFiles, installObsPlugins, ObsLivePreview, ObsWebSocketAdapter, waitForObsEndpoint, findLocalObsPid } = require(join(directory, 'deployment.cjs'));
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
const adapter = new ObsWebSocketAdapter(directory, socket);
let connected = false;
try {
  const address = `ws://127.0.0.1:${port}`;
  await waitForObsEndpoint(address, identity.pid, 30000, url => findLocalObsPid(url, join(root, 'tools/process-identity/bin/tblink-process-identity.exe')));
  const status = await adapter.connect(address, '', 30000);
  connected = true;
  if (!(await adapter.readInventory()).scenes.includes('Bridge')) throw new Error('Isolated scene inventory missing');
  const exact = (await socket.call('GetInputKindList')).inputKinds.includes('tblink_media_source');
  const expected = Number(status.obsVersion.split('.')[0]) >= 32 && existsSync(join(obsDirectory, 'bin/64bit/avcodec-62.dll'));
  if (exact !== expected) throw new Error('Unexpected exact-video source availability: ' + exact);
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
  const report = { passed: true, obsVersion: status.obsVersion, exactVideo: exact, webSocketVersion: status.webSocketVersion, executable, plugin: loaded, packagedSha256: createHash('sha256').update(await readFile(resolve(sourceDll))).digest('hex'), frames, scope: useInstalledPlugin ? 'Fresh portable OBS/config with verified system-installed DLL.' : 'Fresh portable OBS/config with isolated packaged DLL.' };
  await writeFile(join(directory, 'result.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  console.error('Deployment verification failed:', error);
  throw error;
} finally {
  client.close();
  if (!connected) { await socket.connect(`ws://127.0.0.1:${port}`); connected = true; }
  const stream = await socket.call('GetStreamStatus');
  const record = await socket.call('GetRecordStatus');
  assertIdle(stream, record);
  await socket.disconnect();
  const close = await ps(`$p=Get-Process -Id ${identity.pid} -ErrorAction Stop; if(-not $p.MainModule.FileName.Equals(${quote(executable)},[StringComparison]::OrdinalIgnoreCase) -or $p.StartTime.ToUniversalTime().ToString('o') -ne ${quote(identity.started)}){throw 'Process identity changed'};
Add-Type -TypeDefinition 'using System;using System.Text;using System.Runtime.InteropServices;public class CloseBridgeTest { public delegate bool E(IntPtr h,IntPtr p); [DllImport("user32.dll")] static extern bool EnumWindows(E e,IntPtr p); [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out uint p); [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder s,int n); [DllImport("user32.dll")] static extern bool PostMessage(IntPtr h,uint m,IntPtr w,IntPtr l); public static bool Close(uint pid){ bool sent=false;EnumWindows((h,p)=>{uint id;GetWindowThreadProcessId(h,out id);var s=new StringBuilder(512);GetWindowText(h,s,512);if(id==pid && s.ToString().StartsWith("OBS ")){sent=PostMessage(h,16,IntPtr.Zero,IntPtr.Zero);return false;}return true;},IntPtr.Zero);return sent;}}';
if(-not [CloseBridgeTest]::Close(${identity.pid})){throw 'OBS refused normal close'}; if(-not $p.WaitForExit(15000)){throw 'OBS did not exit; process retained'}`);
  if (close.stderr) console.log(close.stderr);
}

function assertIdle(stream, record) {
  if (stream.outputActive || record.outputActive) throw new Error('Isolated OBS output is active; refusing to close');
}
