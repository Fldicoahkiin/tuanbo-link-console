import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { projectDocumentRequestSchema, projectDocumentResponseSchema, type OlderFormatCheck, type ProjectDocumentRequest, type ProjectDocumentResponse } from './project-document-contract';

type Payload = ProjectDocumentRequest extends infer T ? T extends ProjectDocumentRequest ? Omit<T, 'version' | 'id'> : never : never;
type Pending = { kind: Payload['kind']; resolve: (result: ProjectDocumentResponse) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> };
const resultKinds = { open: 'opened', save: 'saved', copy: 'saved', inspect: 'inspected', 'check-save': 'save-checked',
  'inspect-package': 'package-inspected', pack: 'packed', unpack: 'unpacked' } as const;
export type ProjectDocumentSaveOptions = { backupOriginal?: boolean; replaceOlderFormat?: boolean };

export class ProjectDocumentService {
  private worker: Worker | null = null;
  private sequence = 0;
  private failure: Error | null = null;
  private readonly pending = new Map<number, Pending>();
  constructor(private readonly workerPath = join(__dirname, 'project-document-worker.cjs'), private readonly videoCache?: string) {}

  async read(path: string): Promise<string> {
    return (await this.open(path)).content;
  }
  /** `upgraded`: the content differs from the file; it stays unchanged until the operator saves. */
  async open(path: string): Promise<{ content: string; upgraded: boolean }> {
    const response = await this.request({ kind: 'open', path });
    if (response.kind !== 'opened') throw new Error('工程读取返回类型不正确');
    return { content: response.content, upgraded: response.upgraded };
  }
  /** Only the operator's file picker offers a restart. Startup and recovery reads never retry. */
  async openSelected(path: string, confirmRestart: (reason: string) => Promise<boolean>) {
    try { return await this.open(path); }
    catch (error) {
      const failure = this.failure;
      if (!failure || error !== failure) throw error;
      if (!await confirmRestart(failure.message)) return null;
      if (this.failure === failure) await this.restart();
      return this.open(path);
    }
  }
  async inspect(content: string): Promise<string> {
    const response = await this.request({ kind: 'inspect', content });
    if (response.kind !== 'inspected') throw new Error('工程检查返回类型不正确');
    return response.name;
  }
  async inspectPackage(source: string | null, content: string) {
    const response = await this.request({ kind: 'inspect-package', source, content });
    if (response.kind !== 'package-inspected') throw new Error('无法确认换机工程包内容');
    return { name: response.name, external: response.external };
  }
  async pack(source: string | null, content: string, path: string, approved: string[]): Promise<void> {
    const response = await this.request({ kind: 'pack', source, content, path, approved });
    if (response.kind !== 'packed') throw new Error('无法确认换机工程包已导出');
  }
  async unpack(path: string, folder: string): Promise<string> {
    const response = await this.request({ kind: 'unpack', path, folder });
    if (response.kind !== 'unpacked') throw new Error('无法确认换机工程包已恢复');
    return response.path;
  }
  /** Resolves to the backup kept of an older-format file (see `olderFormat`), or null. */
  async save(path: string, content: string, options: ProjectDocumentSaveOptions = {}): Promise<string | null> {
    const response = await this.request({ kind: 'save', path, content, backupOriginal: options.backupOriginal === true, replaceOlderFormat: options.replaceOlderFormat === true });
    if (response.kind !== 'saved') throw new Error('工程保存返回类型不正确');
    return response.keptOlderFormat ?? null;
  }
  /** Saving `content` at `path` would turn a file 0.5.8 and earlier open into one they cannot: the name its backup
   * would get. Null when the save needs no question. */
  async olderFormat(path: string, content: string): Promise<OlderFormatCheck> {
    const response = await this.request({ kind: 'check-save', path, content });
    if (response.kind !== 'save-checked') throw new Error('工程保存检查返回类型不正确');
    return response.olderFormat;
  }
  async writeCopy(path: string, content: string): Promise<void> {
    const response = await this.request({ kind: 'copy', path, content });
    if (response.kind !== 'saved') throw new Error('工程副本写入返回类型不正确');
  }
  /** Why new requests are refused (a timeout or a broken worker); null while the worker works. */
  stalledReason(): string | null {
    return this.failure?.message ?? null;
  }
  /**
   * Only after the operator confirms: ends the stuck worker and lets the next request start a new
   * one. An atomic save the old worker had begun is either complete or absent on disk; it is not
   * repeated here, the operator saves again.
   */
  private restarting: Promise<void> | null = null;
  restart(): Promise<void> {
    if (!this.failure) throw new Error('工程处理运行正常，不需要重启');
    if (this.restarting) return this.restarting;
    const stuck = this.worker;
    this.restarting = Promise.resolve(stuck?.terminate()).then(() => {
      stuck?.removeAllListeners();
      this.worker = null;
      this.failure = null;
    }).finally(() => { this.restarting = null; });
    return this.restarting;
  }
  private request(payload: Payload): Promise<ProjectDocumentResponse> {
    if (this.failure) return Promise.reject(this.failure);
    if (this.pending.size >= 64) return Promise.reject(new Error('工程处理排队已满，这次请求没有处理'));
    const request = projectDocumentRequestSchema.parse({ version: 1, id: ++this.sequence, ...payload });
    if (!this.worker) {
      this.worker = new Worker(this.workerPath, { workerData: this.videoCache });
      this.worker.on('message', (value: unknown) => {
        try {
          const response = projectDocumentResponseSchema.parse(value), pending = this.pending.get(response.id);
          if (!pending) throw new Error('工程处理收到未知请求结果');
          if (response.kind === 'copying-video' && ['save', 'copy', 'pack', 'unpack'].includes(pending.kind)) {
            pending.timer.refresh(); return;
          }
          if (response.kind !== 'error' && response.kind !== resultKinds[pending.kind]) throw new Error('工程处理返回的结果对不上；保存是否成功需要重新确认');
          this.pending.delete(response.id); clearTimeout(pending.timer);
          if (!this.pending.size) this.worker?.unref();
          if (response.kind === 'error') pending.reject(new Error(response.error)); else pending.resolve(response);
        } catch (error) { this.fail(error); }
      });
      this.worker.on('error', (error: unknown) => this.fail(error));
      this.worker.on('exit', code => this.fail(new Error(`工程处理意外退出（${code}）；保存是否成功需要重新确认`)));
    }
    this.worker.ref();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const writing = [...this.pending.values()].some(pending => ['save', 'copy', 'pack', 'unpack'].includes(pending.kind));
        this.fail(new Error(writing
          ? '工程处理超过 30 秒没有响应。这次保存可能已经写入，请核对后再保存。'
          : '读取工程或检查工程内容超过 30 秒没有响应。可以重新选择「打开工程」以重启工程处理。'));
      }, 30000);
      this.pending.set(request.id, { kind: payload.kind, resolve, reject, timer });
      try { this.worker!.postMessage(request); }
      catch (error) { this.fail(error); }
    });
  }
  private fail(error: unknown): void {
    if (this.failure) return;
    this.failure = error instanceof Error ? error : new Error(String(error));
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(this.failure); }
    this.pending.clear();
    // Do not terminate an in-flight atomic save on a timeout. Its result remains
    // unconfirmed and this service refuses new work until the operator restarts it.
    this.worker?.removeAllListeners('message'); this.worker?.unref();
  }
}
