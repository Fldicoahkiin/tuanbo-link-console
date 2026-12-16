import { randomUUID } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { z } from 'zod';
import { phosphorPanelSchema, type PhosphorPanel, phosphorDropResultSchema, type PhosphorDropOffer, type PhosphorDropResult } from '@tb/schema';

const panelReady = z.strictObject({ panels: z.literal(1) });
const panelReply = z.strictObject({ id: z.string().uuid(), title: phosphorPanelSchema, visible: z.boolean() });
const point = z.object({ x: z.number().int(), y: z.number().int() });
const reply = z.union([phosphorDropResultSchema, z.object({ error: z.string().min(1) })]);

/** A private pipe for this embedded editor. A drop outside the timeline never receives permission to prepare a clip. */
export class PhosphorDropBridge {
  readonly path = '\\\\.\\pipe\\tblink-vj-' + randomUUID();
  private server: Server | undefined;
  private offers = new Map<string, () => Promise<PhosphorDropResult>>();
  private clients = new Set<Socket>();
  private panels: Socket | null = null;
  private pendingPanel: { id: string; title: PhosphorPanel; finish: (error?: Error) => void } | null = null;

  showPanel(title: PhosphorPanel): Promise<void> {
    const socket = this.panels;
    if (!socket || socket.destroyed) throw new Error('编辑器还未就绪。请等画面出现，或检查是否使用了联动台配套的编辑器。');
    if (this.pendingPanel) throw new Error('正在切换面板，请稍候。');
    const id = randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('未能确认面板是否已打开，请查看编辑器。')), 4000);
      const finish = (error?: Error) => {
        if (this.pendingPanel?.id !== id) return;
        this.pendingPanel = null;
        clearTimeout(timer);
        if (error) reject(error); else resolve();
      };
      this.pendingPanel = { id, title, finish };
      socket.write(JSON.stringify({ id, title }) + '\n', error => { if (error) finish(error); });
    });
  }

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
      if (socket === this.panels) {
        this.panels = null;
        this.pendingPanel?.finish(new Error('编辑器已断开，请重新打开高级特效。'));
      }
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
        if (this.panels === socket) {
          const ack = panelReply.parse(value);
          if (this.pendingPanel?.id === ack.id && this.pendingPanel.title === ack.title) {
            this.pendingPanel.finish(ack.visible ? undefined : new Error('面板没有打开，请检查编辑器是否已锁定或面板已移到其他窗口。'));
          }
          return;
        }
        if (!offered && !this.panels && panelReady.safeParse(value).success) {
          socket.setTimeout(0);
          this.panels = socket;
          return;
        }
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
