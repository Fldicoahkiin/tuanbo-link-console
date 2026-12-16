import { createConnection, type Socket } from 'node:net';
import { findLocalObsPid } from './obs-editor-preview';
import { isPipeAccessDenied, obsPipeAccessDeniedMessage } from './obs-bridge-access';

export type ObsLiveFrame = { width: number; height: number; sequence: number; timestampNs: string; rgba: Uint8Array };
type ReadResult = { frame: ObsLiveFrame; arrived: number } | { error: unknown };

/** The native stream is backpressured. A live viewer can overlap a single read with presentation. */
export class ObsLivePreview {
  private socket: Socket | null = null;
  private consuming = false;
  private demand = 0;
  private reading: Promise<ReadResult> | null = null;
  private ahead: { address: string; result: Promise<ReadResult> } | null = null;
  private generation = 0;
  private address: string | null = null;
  private failure: Error | null = null;
  private sizedAcks = false;
  constructor(private readonly locatePid = findLocalObsPid) {}

  close(): void { this.demand++; this.ahead = null; this.disconnect(); }

  private disconnect(): void { this.generation++; this.socket?.destroy(); this.socket = null; this.address = null; this.failure = null; this.sizedAcks = false; }

  async next(address: string, readAhead = false, maxEdge?: number): Promise<ObsLiveFrame> {
    if (this.consuming) throw new Error('OBS 实时预览已有未完成的帧请求');
    this.consuming = true;
    const demand = this.demand;
    try {
      const ahead = this.ahead;
      this.ahead = null;
      // A closed lease may still have a read waiting for the pipe's close event.
      if (!ahead && this.reading) await this.reading;
      let result = ahead ? await ahead.result : null;
      if (this.demand !== demand) throw new Error('预览请求已取消');
      if (ahead?.address !== address) result = null;
      // If the canvas was idle, ask OBS for its current picture.
      if (!result || 'frame' in result && performance.now() - result.arrived > 25) result = await this.capture(address, maxEdge);
      if ('error' in result) throw result.error;
      if (this.demand !== demand) throw new Error('预览请求已取消');
      // Native capture and IPC transfer overlap. At most one extra frame can be in flight.
      if (readAhead) this.ahead = { address, result: this.capture(address, maxEdge) };
      return result.frame;
    } finally { this.consuming = false; }
  }

  private capture(address: string, maxEdge?: number): Promise<ReadResult> {
    const read = this.nextPacket(address, maxEdge).then(frame => ({ frame, arrived: performance.now() }), (error: unknown) => ({ error }));
    this.reading = read;
    void read.then(() => { if (this.reading === read) this.reading = null; });
    return read;
  }

  private async nextPacket(address: string, maxEdge?: number): Promise<ObsLiveFrame> {
    try {
      if (this.address !== address) this.disconnect();
      const generation = this.generation;
      if (this.failure) throw this.failure;
      if (!this.socket) {
        const pid = await this.locatePid(address);
        if (generation !== this.generation) throw new Error('预览请求已取消');
        if (pid === null) throw new Error('实时预览需要连接本机的 OBS');
        this.socket = createConnection(`\\\\.\\pipe\\tblink-obs-preview-${pid}`);
        const socket = this.socket;
        socket.on('error', (error) => { if (this.socket === socket) this.failure = error; });
        this.address = address;
      } else {
        const ack = this.sizedAcks && maxEdge !== undefined ? Math.max(6, Math.min(30, Math.ceil(maxEdge / 32))) : 1;
        this.socket.write(Buffer.from([ack]));
      }
      return await this.read(this.socket);
    } catch (error) { this.disconnect(); throw error; }
  }

  private read(socket: Socket): Promise<ObsLiveFrame> {
    return new Promise((resolve, reject) => {
      let buffer = Buffer.alloc(32);
      let offset = 0;
      let expected = 32;
      const cleanup = (): void => { clearTimeout(timer); socket.off('data', data); socket.off('error', failed); socket.off('close', closed); };
      const failed = (error: Error): void => { cleanup(); reject(new Error(previewFailure(error))); };
      const closed = (): void => failed(new Error('预览连接已关闭，请确认 OBS 预览组件已加载'));
      const timer = setTimeout(() => failed(new Error('等待 OBS 画面超时')), 2000);
      const data = (chunk: Buffer): void => {
        try {
          let cursor = 0;
          while (cursor < chunk.length) {
            const count = Math.min(expected - offset, chunk.length - cursor);
            if (count <= 0) throw new Error('OBS 视频帧包含多余数据');
            chunk.copy(buffer, offset, cursor, cursor + count); offset += count; cursor += count;
            if (offset === 32 && expected === 32) {
              const header = parseObsFrameHeader(buffer);
              expected = header.length + 32;
              const frame = Buffer.allocUnsafe(expected); buffer.copy(frame); buffer = frame;
            }
          }
          if (offset !== expected || expected === 32) return;
          const header = parseObsFrameHeader(buffer);
          cleanup();
          const serial = buffer.readUInt32LE(20);
          this.sizedAcks = (serial >>> 31) === 1;
          resolve({ width: header.width, height: header.height, sequence: serial & 0x7fffffff, timestampNs: buffer.readBigUInt64LE(24).toString(), rgba: buffer.subarray(32) });
        } catch (error) { failed(error instanceof Error ? error : new Error(String(error))); }
      };
      socket.on('data', data); socket.once('error', failed); socket.once('close', closed);
    });
  }
}

function previewFailure(error: Error): string {
  if ('code' in error && error.code === 'ENOENT') return 'OBS 预览组件还没加载。请点“检查并修复组件”；如果 OBS 开着安全模式或禁用了这个插件，请先恢复正常。';
  if (isPipeAccessDenied(error)) return `OBS 预览不可用：${obsPipeAccessDeniedMessage}`;
  return `OBS 预览不可用：${error.message}`;
}

export function parseObsFrameHeader(buffer: Buffer): { width: number; height: number; length: number } {
  if (buffer.length < 32 || buffer.readUInt32LE(0) !== 0x31504254) throw new Error('OBS 视频帧协议不匹配');
  const width = buffer.readUInt32LE(4), height = buffer.readUInt32LE(8), length = buffer.readUInt32LE(16);
  if (width < 2 || height < 2 || width > 1920 || height > 1920 || buffer.readUInt32LE(12) !== width * 4 || length !== width * height * 4) throw new Error('OBS 视频帧尺寸无效');
  return { width, height, length };
}
