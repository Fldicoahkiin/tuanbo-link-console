import { randomUUID } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { z } from 'zod';
import { phosphorDropResultSchema, type PhosphorDropOffer, type PhosphorDropResult } from '@tb/schema';

const point = z.object({ x: z.number().int(), y: z.number().int() });
const reply = z.union([phosphorDropResultSchema, z.object({ error: z.string().min(1) })]);

/** A private pipe for this embedded editor. A drop outside the timeline never receives permission to prepare a clip. */
export class PhosphorDropBridge {
  readonly path = '\\\\.\\pipe\\tblink-vj-' + randomUUID();
  private server: Server | undefined;
  private offers = new Map<string, () => Promise<PhosphorDropResult>>();
  private clients = new Set<Socket>();

  constructor(private offer: (value: PhosphorDropOffer) => void, private failed: (error: Error) => void) {}

  async listen(): Promise<void> {
    if (this.server) return;
    const server = createServer(socket => this.connect(socket));
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(this.path, () => { server.off('error', reject); resolve(); });
    });
    this.server = server;
    server.on('error', this.failed);
  }

  accept(id: string): Promise<PhosphorDropResult> {
    const accept = this.offers.get(id);
    if (!accept) throw new Error('这次拖动已经结束。');
    this.offers.delete(id);
    return accept();
  }

  private connect(socket: Socket): void {
    const id = randomUUID();
    let offered = false, buffer = '';
    let finish: ((result: PhosphorDropResult | Error) => void) | undefined;
    this.clients.add(socket);
    socket.setEncoding('utf8');
    socket.setTimeout(2000, () => {
      if (finish) socket.destroy(new Error('Phosphor 准备素材超时。'));
      else socket.end('cancel\n');
    });
    socket.on('error', this.failed);
    socket.on('close', () => {
      this.offers.delete(id);
      this.clients.delete(socket);
      finish?.(new Error('Phosphor 拖放连接已关闭。'));
    });
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 8192) { socket.destroy(new Error('Phosphor 拖放消息过长。')); return; }
      const end = buffer.indexOf('\n');
      if (end < 0) return;
      try {
        const value: unknown = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        if (!offered) {
          const position = point.parse(value);
          offered = true;
          this.offers.set(id, () => new Promise((resolve, reject) => {
            finish = result => {
              finish = undefined;
              if (result instanceof Error) reject(result); else resolve(result);
            };
            socket.write('accept\n');
          }));
          this.offer({ id, ...position });
        } else {
          if (!finish) throw new Error('拖放未经时间线确认。');
          const result = reply.parse(value);
          finish('error' in result ? new Error(result.error) : result);
          socket.end();
        }
      } catch (error) { socket.destroy(error instanceof Error ? error : new Error(String(error))); }
    });
  }

  close(): void {
    for (const socket of this.clients) socket.destroy();
    this.server?.close();
    this.server = undefined;
  }
}
