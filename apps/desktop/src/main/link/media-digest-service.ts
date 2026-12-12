import { Worker } from 'node:worker_threads';
import { z } from 'zod';

const id = z.number().int().positive();
const response = z.union([
  z.object({ id, digest: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
  z.object({ id, error: z.string() }).strict()
]);
type Job = { path: string; resolve: (digest: string) => void; reject: (error: Error) => void };

/** One worker for the application. Only paths and results cross the boundary.
 * Two streams keep one slow read from holding up every other asset. */
export class MediaDigestService {
  private worker: Worker | null = null;
  private serial = 0;
  private readonly active = new Map<number, Job>();
  private readonly waiting: Job[] = [];
  private closed = false;

  constructor(private readonly workerPath: string) {}

  readonly digest = (path: string): Promise<string> => new Promise((resolve, reject) => {
    if (this.closed) { reject(new Error('素材校验已关闭')); return; }
    this.waiting.push({ path, resolve, reject });
    this.pump();
  });

  private pump(): void {
    if (this.closed || !this.waiting.length) return;
    try {
      const worker = this.worker ?? this.start();
      while (this.active.size < 2 && this.waiting.length) {
        const job = this.waiting.shift()!;
        const id = ++this.serial;
        this.active.set(id, job);
        worker.postMessage({ id, path: job.path });
      }
    } catch (error) {
      this.fail(error instanceof Error ? error : new Error(String(error)));
    }
  }

  private start(): Worker {
    const worker = new Worker(this.workerPath);
    this.worker = worker;
    const fail = (error: Error) => { if (this.worker === worker) this.fail(error); };
    worker.on('message', (value: unknown) => {
      if (this.worker !== worker) return;
      const result = response.safeParse(value);
      if (!result.success) { fail(new Error('素材校验返回了无法识别的结果')); return; }
      const reply = result.data, job = this.active.get(reply.id);
      if (!job) { fail(new Error('素材校验结果与文件不匹配')); return; }
      this.active.delete(reply.id);
      if ('error' in reply) job.reject(new Error(reply.error));
      else job.resolve(reply.digest);
      this.pump();
    });
    worker.on('error', fail);
    worker.on('messageerror', fail);
    worker.on('exit', code => fail(new Error(`素材校验意外结束（${code}）`)));
    return worker;
  }

  private fail(error: Error): void {
    const worker = this.worker;
    this.worker = null;
    for (const job of this.active.values()) job.reject(error);
    this.active.clear();
    for (const job of this.waiting.splice(0)) job.reject(error);
    if (worker) void worker.terminate();
  }

  close(): void {
    this.closed = true;
    this.fail(new Error('素材校验已关闭'));
  }
}
