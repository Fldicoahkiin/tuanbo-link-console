import type { LinkDesktopApi } from '@tb/core/link';

type Frame = Awaited<ReturnType<LinkDesktopApi['getObsLiveFrame']>>;

export function openObsFramePort(open: (id: string) => void): Promise<MessagePort> {
  const requestId = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const cleanup = (): void => { clearTimeout(timer); window.removeEventListener('message', receive); };
    const receive = (event: MessageEvent<unknown>): void => {
      const info = event.data;
      if (event.source !== window || !info || typeof info !== 'object' || !('kind' in info) || info.kind !== 'obs-preview-port'
        || !('requestId' in info) || info.requestId !== requestId) return;
      const port = event.ports[0];
      if (!port) return;
      cleanup();
      resolve(port);
    };
    const timer = setTimeout(() => { cleanup(); reject(new Error('等待 OBS 预览连接超时')); }, 2000);
    window.addEventListener('message', receive);
    try { open(requestId); } catch (error) { cleanup(); reject(error instanceof Error ? error : new Error(String(error))); }
  });
}

export class ObsFramePortReader {
  private connection: Promise<MessagePort> | null = null;
  private pending: { resolve: (frame: Frame) => void; reject: (error: Error) => void } | null = null;

  constructor(private readonly open: () => Promise<MessagePort>) {}

  private connect(): Promise<MessagePort> {
    const connection = this.open().then(port => {
      if (this.connection !== connection) { port.close(); throw new Error('预览请求已取消'); }
      port.onmessage = ({ data }: MessageEvent<Frame | { error: string }>) => {
        if (this.connection !== connection) return;
        const pending = this.pending;
        this.pending = null;
        if ('error' in data) pending?.reject(new Error(data.error));
        else pending?.resolve(data);
      };
      const closed = (): void => { if (this.connection === connection) this.close(); };
      port.onmessageerror = closed;
      port.addEventListener('close', closed);
      return port;
    }, (error: unknown) => {
      if (this.connection === connection) this.connection = null;
      throw error;
    });
    this.connection = connection;
    return connection;
  }

  async read(maxEdge?: number): Promise<Frame> {
    const connection = this.connection ?? this.connect();
    const port = await connection;
    if (this.connection !== connection) throw new Error('预览请求已取消');
    if (this.pending) throw new Error('OBS 实时预览已有未完成的帧请求');
    return new Promise((resolve, reject) => {
      this.pending = { resolve, reject };
      try { port.postMessage(maxEdge); }
      catch (error) { this.pending = null; reject(error instanceof Error ? error : new Error(String(error))); this.close(); }
    });
  }

  close(): void {
    this.pending?.reject(new Error('OBS 预览连接已关闭'));
    this.pending = null;
    const connection = this.connection;
    this.connection = null;
    if (connection) void connection.then(port => port.close(), () => undefined);
  }
}
