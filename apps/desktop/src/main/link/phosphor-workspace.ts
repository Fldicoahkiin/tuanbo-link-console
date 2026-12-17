import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFile, writeFile } from 'node:fs/promises';
import { statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join } from 'node:path';
import type { VjEditorBounds } from '@tb/schema';
import type { PhosphorDropBridge } from './phosphor-drop';
import { prepareQlcStyle, qlcLocalExecutable } from './qlc-install';

/** The helper retains the process handle across page changes. */
export class NativeEditorWorkspace {
  private child: ChildProcessWithoutNullStreams | null = null;
  private tail: Promise<void> = Promise.resolve();
  private shuttingDown = false;
  private next: ((error?: Error) => void) | null = null;
  constructor(private helper: string, private settings: string, private closed: (message: string) => void,
    private product: 'Phosphor' | 'MADRIX 5' | 'QLC+' = 'Phosphor', private drops?: PhosphorDropBridge) {}

  async select(path: string): Promise<void> {
    if (this.child) throw new Error(`请先从 ${this.product} 文件菜单退出，再更换安装位置。`);
    this.validate(path);
    await writeFile(this.settings, JSON.stringify(path), 'utf8');
  }

  private validate(path: unknown): string {
    if (this.product !== 'Phosphor') {
      const filename = this.product === 'QLC+' ? 'qlcplus5.exe' : 'MADRIX.exe';
      if (typeof path !== 'string' || !isAbsolute(path) || basename(path).toLowerCase() !== filename.toLowerCase() ||
          !statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error(`请选择已安装的 ${this.product} 主程序 ${filename}。`);
      return path;
    }
    if (typeof path !== 'string' || !isAbsolute(path) || basename(path).toLowerCase() !== 'phosphor.exe' ||
        !statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error('请选择已解压的 Phosphor.exe。');
    if (statSync(join(dirname(path), 'Show/show.json'), { throwIfNoEntry: false }))
      throw new Error('请选择 Phosphor 编辑器。演出播放器可能会在打开时直接上屏。');
    return path;
  }

  private qlcInstall(): string {
    const portable = process.env.LOCALAPPDATA && qlcLocalExecutable(process.env.LOCALAPPDATA);
    const official = 'C:\\QLC+5\\qlcplus5.exe';
    return statSync(official, { throwIfNoEntry: false })?.isFile() ? official : portable || official;
  }

  position(parent: string, bounds: VjEditorBounds | null, prepare = false): Promise<void> {
    const work = this.tail.then(async () => {
      if (!bounds && !this.child && !prepare) return;
      if (!this.child) {
        const saved = statSync(this.settings, { throwIfNoEntry: false });
        const bundled = join(dirname(this.helper), 'Phosphor', 'Phosphor.exe');
        if (!saved && this.product === 'Phosphor' && !statSync(bundled, { throwIfNoEntry: false })?.isFile())
          throw new Error('首次使用，请选择支持联动台时间线拖放的 Phosphor.exe。');
        const path = saved ? JSON.parse(await readFile(this.settings, 'utf8')) as unknown
          : this.product === 'Phosphor' ? bundled : this.product === 'QLC+' ? this.qlcInstall() : join(process.env.ProgramFiles ?? 'C:\\Program Files', 'MADRIX5', 'MADRIX.exe');
        let exe = this.validate(path);
        if (this.product === 'Phosphor' && !statSync(join(dirname(exe), 'timeline-v0.5.43.patch'), { throwIfNoEntry: false })?.isFile()) {
          if (!statSync(bundled, { throwIfNoEntry: false })?.isFile())
            throw new Error('这个 Phosphor 版本只支持窗口内拖动。请选择联动台拖放版 Phosphor.exe。');
          exe = this.validate(bundled);
        }
        if (this.product === 'QLC+' && process.env.USERPROFILE) await prepareQlcStyle(process.env.USERPROFILE);
        await this.open(parent, exe);
      }
      await this.exchange(() => this.child!.stdin.write(bounds ? [bounds.x, bounds.y, bounds.width, bounds.height].join(' ') + '\n' : 'hide\n'));
    });
    this.tail = work.catch(() => undefined); // The IPC caller receives the error. A later explicit action can still run.
    return work;
  }

  private exchange(send: () => void): Promise<void> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.child?.stdin.end();
        this.next?.(new Error(`${this.product} 工作区没有响应。`));
      }, 35_000);
      this.next = error => {
        clearTimeout(timer);
        this.next = null;
        if (error) reject(error); else resolve();
      };
      send();
    });
  }

  private async open(parent: string, exe: string): Promise<void> {
    await this.drops?.listen();
    const child = spawn(this.helper, [parent, exe, this.product], { windowsHide: true, stdio: 'pipe',
      env: this.drops ? { ...process.env, TBLINK_VJ_DROP_PIPE: this.drops.path } : process.env });
    this.child = child;
    let detail = '';
    child.stderr.setEncoding('utf8').on('data', (line: string) => { detail = (detail + line).slice(-2000); });
    const replies = createInterface({ input: child.stdout });
    replies.on('line', line => {
      if (line === 'ready' || line === 'ok') this.next?.();
      else if (line.startsWith('error ')) this.next?.(new Error(line.slice(6)));
    });
    const ended = (message: string) => {
      if (this.child !== child) return;
      this.child = null;
      this.drops?.close();
      this.next?.(new Error(message));
      if (!this.shuttingDown) this.closed(message);
    };
    child.on('error', error => ended(error.message));
    child.stdin.on('error', error => ended(error.message));
    // MADRIX may keep inherited pipes open after the helper has detached and exited.
    // Workspace lifetime follows the helper process, independently of those pipes.
    child.once('exit', code => ended(detail.trim() || (code === 0 ? `${this.product} 已关闭。` : `${this.product} 工作区意外关闭。`)));
    return this.exchange(() => undefined);
  }

  async close(): Promise<void> {
    await this.tail;
    const child = this.child;
    if (!child) return;
    this.shuttingDown = true;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${this.product} 尚未释放窗口。`)), 5000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
        child.stdin.end('close\n');
      });
    } finally { this.shuttingDown = false; }
  }
}
