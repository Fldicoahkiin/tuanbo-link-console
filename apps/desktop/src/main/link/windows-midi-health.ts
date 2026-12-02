import { spawn, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { join, resolve } from 'node:path';
import { z } from 'zod';

const resultSchema = z.enum(['ready', 'timeout', 'stopping', 'failed', 'missing', 'denied', 'service-denied']);
export type MidiHealth = z.infer<typeof resultSchema>;
export function midiHealthMessage(result: MidiHealth): string {
  switch (result) {
    case 'ready': return 'MIDI 系统检测通过';
    case 'missing': return '安装目录里缺少 MIDI 检测程序 tblink-midi-probe.exe。请用联动台安装包修复安装后重新检测。';
    case 'denied': return 'Windows 拒绝运行 MIDI 检测程序 tblink-midi-probe.exe。请让这台电脑的管理员检查应用控制和安全软件记录，修复安装后点“重新检测”。';
    case 'service-denied': return 'Windows 拒绝查询 MIDI 服务状态。请让这台电脑的管理员检查服务查询权限后重新检测。';
    case 'stopping': return 'Windows MIDI 服务正在停止，MIDI 连接还没释放。请正常退出用到 MIDI 的软件，等服务恢复后点“重新检测”；如果一直停不下来，请保存工作后重启电脑。工程可以照常编辑。';
    case 'timeout': return 'Windows 读取 MIDI 端口没有响应。请恢复系统 MIDI 服务后点“重新检测”。在这之前需要 MIDI 的播放用不了，工程可以照常编辑。';
    case 'failed': return 'MIDI 检测组件运行失败。请重新安装联动台后点“重新检测”；仍然失败请导出诊断包发给售后。工程可以照常编辑。';
  }
}

export function midiProbeExecutable(resourcesPath?: string): string {
  return resourcesPath ? join(resourcesPath, 'midi', 'tblink-midi-probe.exe') : resolve(__dirname, '../../../../tools/midi-probe/bin/tblink-midi-probe.exe');
}

/** Share one probe, retain failures until the operator explicitly checks again
 * (or the timecode port recovery does, while it waits for a lost port). */
export class WindowsMidiHealth {
  private pending: Promise<MidiHealth> | null = null;
  private result: MidiHealth | null = null;
  constructor(private readonly probe: (recheck: boolean) => Promise<MidiHealth>) {}

  check(recheck = false): Promise<MidiHealth> {
    if (this.pending) return this.pending;
    // A successful startup probe is not a lifetime guarantee: Windows can
    // begin stopping the service while this desktop session remains open.
    // Recheck at each new MIDI access, but never retry a known failure without
    // the operator's explicit action. Concurrent access still shares a probe.
    if (this.result !== null && this.result !== 'ready' && !recheck) return Promise.resolve(this.result);
    const request = this.probe(recheck).then((result) => {
      this.result = result;
      return result;
    }).finally(() => { this.pending = null; });
    this.pending = request;
    return request;
  }
}

/** Keep WinMM loaded between live checks. The helper owns no port and bounds each driver call itself. */
export class WindowsMidiProbe {
  private child: ChildProcessByStdio<Writable, Readable, null> | null = null;
  private reply: ((result: MidiHealth) => void) | null = null;
  private failure: MidiHealth | null = null;
  private closed = false;
  constructor(private readonly executable: string) {}

  check(recheck = false): Promise<MidiHealth> {
    if (this.closed || this.reply) return Promise.resolve('failed');
    if (this.failure && !recheck) return Promise.resolve(this.failure);
    if (this.failure && this.child) {
      const child = this.child, failure = this.failure;
      return new Promise(resolve => {
        const retry = (): void => { clearTimeout(timer); resolve(this.check(true)); };
        const timer = setTimeout(() => { child.off('close', retry); resolve(failure); }, 2500);
        child.once('close', retry);
      });
    }
    this.failure = null;
    if (!this.child) {
      try { this.start(); } catch (error) { return Promise.resolve(launchFailure(error)); }
    }
    const child = this.child!;
    return new Promise(resolve => {
      const timer = setTimeout(() => this.fail(child, 'timeout'), 2500);
      this.reply = result => { clearTimeout(timer); this.reply = null; resolve(result); };
      child.stdin.write('?\n', error => { if (error) this.fail(child, 'failed'); });
    });
  }

  close(): void {
    this.closed = true; this.child?.stdin.end(); this.child?.stdout.destroy(); this.child?.unref(); this.reply?.('failed');
  }

  private start(): void {
    const child = spawn(this.executable, ['--service'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.child = child;
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      if (this.child !== child || this.closed || this.failure) return;
      output += chunk;
      if (output.length > 64) { this.fail(child, 'failed'); return; }
      if (!output.includes('\n')) return;
      const result = resultSchema.safeParse(output.trim()); output = '';
      if (!result.success || !this.reply) this.fail(child, 'failed');
      else if (result.data !== 'ready') this.fail(child, result.data);
      else this.reply('ready');
    });
    child.on('error', error => this.fail(child, launchFailure(error)));
    child.stdout.on('error', () => this.fail(child, 'failed'));
    child.stdin.on('error', () => this.fail(child, 'failed'));
    child.on('close', () => {
      if (this.child !== child) return;
      if (!this.closed) this.fail(child, 'failed');
      this.child = null;
    });
  }

  private fail(child: NonNullable<WindowsMidiProbe['child']>, result: MidiHealth): void {
    if (this.child !== child || this.closed || this.failure) return;
    this.failure = result; child.stdin.end(); this.reply?.(result);
    if (result === 'timeout') { child.stdout.destroy(); child.unref(); }
  }
}

function launchFailure(error: unknown): MidiHealth {
  const code = error instanceof Error && 'code' in error ? error.code : null;
  if (code === 'ENOENT') return 'missing';
  return code === 'EPERM' || code === 'EACCES' ? 'denied' : 'failed';
}

export async function probeWindowsMidi(executable: string): Promise<MidiHealth> {
  const probe = new WindowsMidiProbe(executable);
  try { return await probe.check(); } finally { probe.close(); }
}
