import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { windowsPowerShellExecutable } from './windows-powershell';
import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, parse, resolve } from 'node:path';
import type { Ma2PluginInstall } from '@tb/schema';
import { ma2LuaString, runMa2GuardedLua } from './ma2-lua-command';
import install from './ma2-midi-install.lua?raw';
import { readMa2ShowSource, type Ma2ShowSource } from './ma2-show-probe';
import type { Ma2NetworkManager } from './ma2-network-manager';
import { ma2AdlerSums, ma2LzwDecoder, packMa2Bytes } from './ma2-transfer-codec';

type Files = [string, string][];
type Ports = {
  guard: () => void;
  manager: Pick<Ma2NetworkManager, 'withMidiInstaller'>;
  selectDrive: () => Promise<string | null>;
  localDirectory: () => Promise<string>;
  confirm: (message: string) => Promise<boolean>;
};

function bundle(files: Files) {
  const source = new Map(files);
  const id = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 12);
  return ['tblink_midi_setup', 'tblink_midi'].map((stem, i) => {
    const lua = source.get(stem + '.lua'), xml = source.get(stem + '.xml');
    const name = i ? 'TBLINK MIDI' : 'TBLINK MIDI Setup';
    if (!lua || !xml?.includes('execute_on_load="0"') || !xml.includes('name="' + name + '"') ||
        !xml.includes('luafile="' + stem + '.lua"')) throw new Error('安装文件不完整，请重新安装联动台');
    const base = stem + '_' + id, label = name + ' ' + id;
    return { base, label, files: [
      { name: base + '.lua', body: lua },
      { name: base + '.xml', body: xml.replace(stem + '.lua', base + '.lua').replace(name, label) }
    ] };
  });
}

export async function singleUsbDrive(): Promise<string | null> {
  const script = `$ErrorActionPreference='Stop'
    Get-Disk | Where-Object { $_.BusType -eq 'USB' -and !$_.IsBoot -and !$_.IsSystem -and !$_.IsReadOnly } |
      Get-Partition | Where-Object { $_.DriveLetter -match '^[A-Za-z]$' } |
      Get-Volume | Where-Object { $_.DriveType -eq 'Removable' } | ForEach-Object { $_.DriveLetter }`;
  const { stdout } = await promisify(execFile)(await windowsPowerShellExecutable(),
    ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 5000 });
  const letter = stdout.trim();
  return /^[a-z]$/i.test(letter) ? letter + ':\\' : null;
}

export function usbMidiBundle(files: Files) {
  const [setup, main] = bundle(files);
  const lua = [
    'local setup=(function()', setup!.files[0]!.body, 'end)()',
    'local run=(function()', main!.files[0]!.body, 'end)()',
    'local started=false',
    'return function()',
    '  if started then run();started=false;return end',
    "  assert(not TBLINK_MIDI_RX,'Stop the other MIDI plugin first')",
    '  if setup(true) then run();started=true end',
    'end', ''
  ].join('\n');
  const id = createHash('sha256').update(lua).update(main!.files[1]!.body).digest('hex').slice(0, 12);
  const base = 'tblink_midi_usb_' + id;
  const xml = main!.files[1]!.body.replace(main!.base, base).replace(main!.label, 'TBLINK MIDI USB ' + id);
  return { base, files: [{ name: base + '.lua', body: lua }, { name: base + '.xml', body: xml }] };
}

async function folder(parent: string, child: string): Promise<string> {
  const dir = join(parent, child);
  await mkdir(dir, { recursive: true });
  const info = await lstat(dir);
  if (info.isSymbolicLink() || !info.isDirectory()) throw new Error('插件目录异常，请检查 ' + dir);
  return dir;
}

export async function writeMidiFiles(files: Files, directory: string, guard: () => void, usb = false): Promise<string> {
  const parts = usb ? [usbMidiBundle(files)] : bundle(files);
  guard();
  const dir = await folder(directory, 'plugins');
  const missing = [];
  for (const file of parts.flatMap(p => p.files)) {
    const path = join(dir, file.name);
    const info = await lstat(path).catch((error: unknown) => {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return null;
      throw error;
    });
    if (!info) missing.push(file);
    else if (!info.isFile() || !(await readFile(path)).equals(Buffer.from(file.body))) {
      throw new Error('同名文件内容不同，已停止写入，请检查 ' + path);
    }
  }
  for (const file of missing) {
    guard();
    const path = join(dir, file.name);
    await writeFile(path, file.body, { flag: 'wx' });
    if (!(await readFile(path)).equals(Buffer.from(file.body))) throw new Error('文件写入后核对不一致，请检查 ' + path);
  }
  return '已核对 ' + dir + ' 中的插件文件。请在 Show 副本的 Plugin 池导入 ' + parts.map(p => p.base + '.xml').join(' 和 ') + '。';
}

export function midiInstallScript(files: Files, source: Ma2ShowSource): string {
  const parts = bundle(files);
  const script = [
    'local show,version,generation=' + [source.show, source.version, source.generation].map(ma2LuaString).join(','),
    'local parts={' + parts.map(p => "{base='" + p.base + "',label='" + p.label + "'}").join(',') + '}',
    // MA2 3.3.4 may suspend long byte loops. Resume only the bounded decode
    // work. File access, Show checks and imports stay outside this coroutine.
    'local files={}',
    'local decode=coroutine.create(function()',
    "local lookup={};for i=0,255 do lookup[string.format('%02x',i)]=string.char(i) end",
    "local function decodeBytes(v) return (v:gsub('..',lookup)) end"
  ];
  for (const { name, body } of parts.flatMap(p => p.files)) {
    const bytes = Buffer.from(body), payload = packMa2Bytes(bytes, 2048);
    const [a, b] = ma2AdlerSums(bytes);
    script.push('do', ma2LzwDecoder, "local data=decodeBytes('" + payload.toString('hex') + "')",
      payload === bytes ? 'for j=1,#data do a=(a+data:byte(j))%65521;z=(z+a)%65521 end' : 'data=expand(data)',
      `assert(#data==${bytes.length} and a==${a} and z==${b},'Transmission error')`,
      `files[#files+1]={name='${name}',body=data} end`);
  }
  script.push('end)', "repeat local ok,reason=coroutine.resume(decode);assert(ok,reason) until coroutine.status(decode)=='dead'");
  return [...script, install].join('\n');
}

export async function installMidiPlugin(target: Ma2PluginInstall, files: Files, ports: Ports): Promise<string | null> {
  ports.guard();
  if (target.kind === 'onpc') return writeMidiFiles(files, await ports.localDirectory(), ports.guard);
  if (target.kind === 'usb') {
    const selected = await ports.selectDrive();
    if (!selected) return null;
    const root = parse(resolve(selected)).root;
    if (!/^[a-z]:[\\/]$/i.test(root) || resolve(selected) !== root || root.toLowerCase() === (process.env.SystemDrive + '\\').toLowerCase()) {
      throw new Error('请选择 U 盘最外层的盘符');
    }
    ports.guard();
    return writeMidiFiles(files, await folder(root, 'gma2'), ports.guard, true);
  }
  return ports.manager.withMidiInstaller(target.network, target.connection, async (line, current) => {
    const check = (): void => { current(); ports.guard(); };
    const source = await readMa2ShowSource(line);
    check();
    if (!source.show.trim() || !source.version.trim() || /[\u0000-\u001f]/.test(source.show)) throw new Error('无法核对当前 Show，请先打开已保存的副本');
    if (!await ports.confirm(`${target.network.host} · MA2 ${source.version}\n当前 Show 为「${source.show}」`)) return null;
    check();
    try {
      const reply = await runMa2GuardedLua({ command: (cmd, match, before, priority) =>
        line.command(cmd, match, wait => { check(); before?.(wait); }, priority) }, midiInstallScript(files, source), check);
      check();
      const ids = /^([1-9]\d?|100),([1-9]\d?|100)$/.exec(reply);
      if (!ids || ids[1] === ids[2]) throw new Error('没有读到两个插件位置');
      return `已在「${source.show}」核对插件位置。MIDI Remote 为空时运行 ${ids[1]} 号 Setup 并确认，再启动 ${ids[2]} 号 TBLINK MIDI，核对连接后保存副本。`;
    } catch (error) {
      throw new Error('安装未确认，可能已写入部分内容。请检查副本的 Plugin 池和插件目录。' + (error instanceof Error ? error.message : String(error)));
    }
  });
}
