import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join, win32 } from 'node:path';
import { z } from 'zod';
import { processIdentityExecutable, readProcessIdentities, readTcpOwners } from './process-identity';
import previewScript from '../../../../../tools/obs/tblink_preview.lua?raw';

type Lease = { name: string; nonce: string; touched: number };
const statusSchema = z.object({ version: z.literal(1), pid: z.number().int().positive(), error: z.string() });

/** Local OBS keeps capture sources showing; Program activation remains the runtime's job. */
export class ObsEditorPreview {
  private session = randomUUID();
  private address: string | null = null;
  private refreshOnOpen = false;
  private target: Promise<number | null> = Promise.resolve(null);
  private pending: Promise<void> = Promise.resolve();
  private leases = new Map<string, Lease>();

  constructor(private readonly directory: string, private readonly findPid = findLocalObsPid) {}

  configure(url: string): void {
    this.session = randomUUID();
    this.address = url;
    this.refreshOnOpen = false;
    this.leases.clear();
    this.target = this.findPid(url);
    // Observe immediately; a lookup failure is also reported to the next preview request.
    void this.target.catch(() => undefined);
  }

  /** The WebSocket connection already identified its local process before the canvas opened. */
  async connectedPid(address: string): Promise<number | null> {
    if (this.address !== address) throw new Error('OBS 连接已更换，请重新连接预览');
    const session = this.session;
    if (this.refreshOnOpen) {
      this.refreshOnOpen = false;
      this.target = this.findPid(address);
    }
    try {
      const pid = await this.target;
      if (session !== this.session) throw new Error('OBS 连接已更换，请重新连接预览');
      this.refreshOnOpen = pid === null;
      return pid;
    } catch (error) {
      if (session === this.session) this.refreshOnOpen = true;
      throw error;
    }
  }

  async exportScript(): Promise<string> {
    await mkdir(this.directory, { recursive: true });
    const path = join(this.directory, 'tblink_preview.lua');
    await writeFile(path, previewScript, 'utf8');
    return path;
  }

  async getStatus(): Promise<{ ready: boolean; message: string }> {
    try {
      const session = this.session;
      const pid = await this.target;
      if (pid === null) return { ready: false, message: '请连接本机的 OBS，远程 OBS 暂不支持预览。' };
      const path = join(this.directory, `${pid}.status.json`);
      const [metadata, text] = await Promise.all([stat(path), readFile(path, 'utf8')]);
      const status = statusSchema.parse(JSON.parse(text));
      if (session !== this.session || Date.now() - metadata.mtimeMs > 3_000 || status.pid !== pid) {
        return { ready: false, message: 'OBS 预览脚本没有运行，请在 OBS 的“工具 → 脚本”里加载或重新加载。' };
      }
      return status.error ? { ready: false, message: `OBS 预览脚本错误：${status.error}` } : { ready: true, message: 'OBS 预览已就绪' };
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
        return { ready: false, message: 'OBS 还没加载预览脚本。导出文件后，还要在 OBS 的“工具 → 脚本”里添加一次。' };
      }
      return { ready: false, message: `无法确认 OBS 预览状态：${error instanceof Error ? error.message : String(error)}` };
    }
  }

  async touch(name: string): Promise<void> {
    const session = this.session;
    const pid = await this.target;
    if (pid === null || session !== this.session) return;
    const now = performance.now();
    for (const [key, lease] of this.leases) if (now - lease.touched > 2_000) this.leases.delete(key);
    if (!this.leases.has(name) && this.leases.size >= 128) throw new Error('编辑预览最多同时显示 128 个来源');
    this.leases.set(name, { name, nonce: randomUUID(), touched: now });
    const contents = JSON.stringify({ session, sources: [...this.leases.values()].map(({ name: sourceName, nonce }) => ({ name: sourceName, nonce })) });
    const write = this.pending.then(async () => {
      if (session !== this.session) return;
      await mkdir(this.directory, { recursive: true });
      const temporary = join(this.directory, `${pid}.${session}.tmp`);
      await writeFile(temporary, contents, 'utf8');
      await rename(temporary, join(this.directory, `${pid}.json`));
    });
    this.pending = write.catch(() => undefined);
    await write;
  }

  clear(): void {
    this.session = randomUUID();
    this.address = null;
    this.leases.clear();
    this.target = Promise.resolve(null);
    // OBS releases only this bridge's showing references after two seconds without heartbeats.
  }
}

export async function findLocalObsPid(address: string, helper = processIdentityExecutable()): Promise<number | null> {
  return (await findLocalObsProcess(address, helper))?.pid ?? null;
}

export async function findLocalObsProcess(address: string, helper: string): Promise<{ pid: number; creationTime: string } | null> {
  const url = new URL(address);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return null;
  const port = Number(url.port || (url.protocol === 'wss:' ? 443 : 80));
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('OBS 端口无效');
  const owners = await readTcpOwners(helper, [port]);
  const listeners = [...new Set(owners.filter(row => row.remotePort === 0).map(row => row.pid))];
  const [pid] = listeners;
  if (pid === undefined) return null;
  if (listeners.length !== 1) throw new Error(`多个程序正在监听 ${port} 端口，无法确认本机 OBS`);
  const [identity] = await readProcessIdentities(helper, [pid]);
  if (!identity || 'error' in identity) throw new Error('无法确认本机 OBS 进程');
  if (!['obs64.exe', 'obs32.exe'].includes(win32.basename(identity.path).toLowerCase())) throw new Error(`${port} 端口不属于 OBS，已被另一个程序占用。请在「设备连接」里核对 OBS 的端口。`);
  return { pid, creationTime: identity.creationTime };
}
