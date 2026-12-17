import { randomUUID } from 'node:crypto';
import { createServer, type Server, type Socket } from 'node:net';
import { z } from 'zod';
import { mediaKindForPath } from '@tb/core/link';
import type { ChosenPaths } from './chosen-paths';
import { type PhosphorScreenRequest, phosphorPanelSchema, phosphorPlayheadSchema, type VjLocate, type PhosphorPanel, phosphorDropResultSchema, type PhosphorDropOffer, type PhosphorDropResult } from '@tb/schema';

const panelReady = z.strictObject({ panels: z.literal(1), session: z.literal(1).optional() });
const panelReply = z.strictObject({ id: z.string().uuid(), title: phosphorPanelSchema, visible: z.boolean() });
type PhosphorOperation = { op: 'locate'; positionMs: number; paused: boolean; targets: VjLocate['targets']; scope: VjLocate['scope'] } | { op: 'capture' | 'inspect' } | { op: 'restore'; scene: string | null }
  | { op: 'screen'; action: PhosphorScreenRequest['action'] }
  | { op: 'media'; path: string; label: string }
  | { op: 'trigger'; column: number; layer?: string | undefined };
const editorEvent = z.union([z.strictObject({ edited: z.string().uuid() }), z.strictObject({ save: z.string().uuid() })]);
const panelMessage = z.union([panelReply,
  z.strictObject({ id: z.string().uuid(), result: z.unknown() }), z.strictObject({ id: z.string().uuid(), error: z.string().min(1) })]);
const destination = z.union([z.strictObject({ x: z.number().int(), y: z.number().int() }), phosphorPlayheadSchema]);
const reply = z.union([phosphorDropResultSchema, z.object({ error: z.string().min(1) })]);

/** A private pipe for this embedded editor. A drop outside the timeline never receives permission to prepare a clip. */
export class PhosphorDropBridge {
  readonly path = '\\\\.\\pipe\\tblink-vj-' + randomUUID();
  private server: Server | undefined;
  private offers = new Map<string, () => Promise<PhosphorDropResult>>();
  private clients = new Set<Socket>();
  private panels: Socket | null = null;
  private pendingPanel: { id: string; title: PhosphorPanel; finish: (error?: Error) => void } | null = null;

  private compatible = false;
  private ready = new Set<(error?: Error) => void>();
  private calls = new Map<string, (error: Error | null, result?: unknown) => void>();
  onEdit?: (key: string) => void;
  onSave?: (key: string) => void;

  get connected(): boolean { return this.compatible && !!this.panels && !this.panels.destroyed; }

  async waitReady(): Promise<void> {
    if (this.connected) return;
    if (this.panels) throw new Error('当前 VJ 编辑器不支持随工程保存，请选择联动台配套的编辑器。');
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('VJ 编辑器没有响应，请检查是否使用配套版本。')), 8000);
      const finish = (error?: Error) => {
        clearTimeout(timer);
        this.ready.delete(finish);
        if (error) reject(error); else resolve();
      };
      this.ready.add(finish);
    });
  }

  async request(key: string, operation: PhosphorOperation): Promise<unknown> {
    const socket = this.panels;
    if (!socket || !this.connected) throw new Error('VJ 已断开，请重新打开 VJ。');
    const id = randomUUID(), timeout = operation.op === 'trigger' || operation.op === 'locate' ? 1500 : 8000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error('VJ 操作超时，未能确认结果。')), timeout);
      const finish = (error: Error | null, result?: unknown) => {
        if (!this.calls.delete(id)) return;
        clearTimeout(timer);
        if (error) reject(error); else resolve(result);
      };
      this.calls.set(id, finish);
      socket.write(JSON.stringify({ id, key, until: Date.now() + timeout, ...operation }) + '\n',
        error => { if (error) finish(error); });
    });
  }

  private receive(value: unknown): void {
    const ack = panelMessage.parse(value);
    if ('title' in ack) {
      if (this.pendingPanel?.id === ack.id && this.pendingPanel.title === ack.title) {
        this.pendingPanel.finish(ack.visible ? undefined : new Error('面板没有打开，请检查编辑器是否已锁定或面板已移到其他窗口。'));
      }
    } else if ('error' in ack) this.calls.get(ack.id)?.(new Error(ack.error));
    else this.calls.get(ack.id)?.(null, ack.result);
  }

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

  accept(id: string, chosen: ChosenPaths): Promise<PhosphorDropResult> {
    const accept = this.offers.get(id);
    if (!accept) throw new Error('这次拖动已经结束。');
    this.offers.delete(id);
    return accept().then(result => {
      if ('mediaPath' in result) {
        if (mediaKindForPath(result.mediaPath) === 'audio') throw new Error('请拖入视频或图片。');
        chosen.choose(result.mediaPath);
      }
      return result;
    });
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
        this.compatible = false;
        for (const finish of this.calls.values()) finish(new Error('VJ 已断开，未能确认操作结果。'));
        this.pendingPanel?.finish(new Error('编辑器已断开，请重新打开高级特效。'));
      }
      this.offers.delete(id);
      this.clients.delete(socket);
      finish?.(new Error('Phosphor 拖放连接已关闭。'));
    });
    socket.on('data', (chunk: string) => {
      buffer += chunk;
      if (buffer.length > (this.panels === socket ? 40 * 1024 * 1024 : 8192)) {
        socket.destroy(new Error('VJ 消息过长，请精简画面后再保存。')); return;
      }
      try {
        while (buffer.includes('\n')) {
          const end = buffer.indexOf('\n');
          const value: unknown = JSON.parse(buffer.slice(0, end));
          buffer = buffer.slice(end + 1);
          if (this.panels === socket) { this.receive(value); continue; }
          const event = editorEvent.safeParse(value);
          if (!offered && this.connected && event.success) {
            if ('edited' in event.data) this.onEdit?.(event.data.edited);
            else this.onSave?.(event.data.save);
            socket.end();
            return;
          }
          const hello = panelReady.safeParse(value);
          if (!offered && !this.panels && hello.success) {
            socket.setTimeout(0);
            this.panels = socket;
            this.compatible = hello.data.session === 1;
            for (const finish of this.ready) finish(this.compatible ? undefined : new Error('请选择联动台配套的 VJ 编辑器。'));
            continue;
          }
          if (!offered) {
            const position = destination.parse(value);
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
        }
      } catch (error) { socket.destroy(error instanceof Error ? error : new Error(String(error))); }
    });
  }

  close(): void {
    for (const finish of this.ready) finish(new Error('VJ 已关闭。'));
    for (const socket of this.clients) socket.destroy();
    this.server?.close();
    this.server = undefined;
  }
}
