import type { PixelVideo } from '@tb/schema';
import { createSocket, type Socket } from 'node:dgram';
import { pixelCueAt, renderPixelFrame, pixelFrameKey, pixelVideoFrame, PIXELS_PER_UNIVERSE, pixelUniverseCount } from '@tb/core/link';
import type { PixelCue, PixelDestination, PixelRoute, PixelTrack } from '@tb/schema';
import { checkPixelUnicast, checkRelayReply, pixelNodePort, pixelRelayPort } from './pixel-relay';

// Ask the OS for the local route without putting a DMX frame on the wire.
export async function checkPixelRoute(destination: PixelDestination): Promise<PixelRoute> {
  checkPixelUnicast(destination.address);
  const socket = createSocket('udp4');
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.connect(destination.viaRelay ? pixelRelayPort : pixelNodePort, destination.address, resolve);
    });
    return { address: destination.address, localAddress: socket.address().address,
      ...(destination.viaRelay ? { relay: await checkRelayReply(socket, destination) } : {}) };
  } finally {
    socket.close();
  }
}

/** ANSI E1.31 data PDU. Each reserved universe starts at DMX channel 1, row-major RGB. */
function packet(destination: PixelDestination, offset: number, slots: number): Buffer {
  const bytes = Buffer.alloc(126 + slots);
  bytes.writeUInt16BE(16, 0); bytes.write('ASC-E1.17\0\0\0', 4, 'ascii');
  bytes.writeUInt16BE(0x7000 | bytes.length - 16, 16); bytes.writeUInt32BE(4, 18);
  Buffer.from(destination.cid.replaceAll('-', ''), 'hex').copy(bytes, 22);
  bytes.writeUInt16BE(0x7000 | bytes.length - 38, 38); bytes.writeUInt32BE(2, 40);
  bytes.write('Tuanbo Link Pixel', 44, 'ascii'); bytes[108] = 100;
  bytes.writeUInt16BE(destination.universe + offset, 113);
  bytes.writeUInt16BE(0x7000 | bytes.length - 115, 115); bytes[117] = 2; bytes[118] = 0xa1;
  bytes.writeUInt16BE(1, 121); bytes.writeUInt16BE(slots + 1, 123);
  return bytes;
}

function wiringMap(width: number, height: number, { layout = 'rows', origin = 'topLeft' }: PixelDestination): Uint32Array | null {
  if (layout === 'rows' && origin === 'topLeft') return null;
  const map = new Uint32Array(width * height);
  const columns = layout === 'columns' || layout === 'snakeColumns';
  const snake = layout === 'snakeRows' || layout === 'snakeColumns';
  const run = columns ? height : width;
  for (let i = 0; i < map.length; i++) {
    const line = Math.floor(i / run), pos = snake && line % 2 ? run - 1 - i % run : i % run;
    let x = columns ? line : pos, y = columns ? pos : line;
    if (origin === 'topRight' || origin === 'bottomRight') x = width - 1 - x;
    if (origin === 'bottomLeft' || origin === 'bottomRight') y = height - 1 - y;
    map[i] = (y * width + x) * 4;
  }
  return map;
}

export class PixelSacnSession {
  private readonly packets: Buffer[];
  private readonly wiring: Uint32Array | null;
  private readonly channels: number[];
  private readonly pixels: Uint8ClampedArray;
  private socket: Socket | null = null;
  private sequence = 0;
  private lastCue: PixelCue | null | undefined;
  private lastFrame = -1;
  private failedMedia: PixelTrack['cues'][number] | null = null;
  private sentAt = -Infinity;
  constructor(private readonly destination: PixelDestination, private readonly track: PixelTrack, private readonly fail: (reason: Error) => void, private readonly port = destination.viaRelay ? pixelRelayPort : pixelNodePort,
    private readonly readVideo?: (video: PixelVideo, index: number) => Promise<Uint8Array>, private readonly mediaFault = fail) {
    checkPixelUnicast(destination.address);
    const count = track.width * track.height;
    const used = pixelUniverseCount(track);
    if (used > destination.universes) throw new Error('灯箱超过本机指定的输出范围，请核对矩阵尺寸和灯箱占用的域数');
    this.wiring = wiringMap(track.width, track.height, destination);
    this.channels = [...(destination.channels ?? 'RGB')].map(channel => 'RGB'.indexOf(channel));
    this.pixels = new Uint8ClampedArray(count * 4);
    this.packets = Array.from({ length: used }, (_, i) => packet(destination, i, Math.min(PIXELS_PER_UNIVERSE, count - i * PIXELS_PER_UNIVERSE) * 3));
  }

  /** Called serially by the output worker. Never extrapolate a missing sound-card timestamp. */
  async draw(ms: number, now = performance.now()): Promise<number> {
    let cue = pixelCueAt(this.track, ms);
    if (this.failedMedia === cue) cue = null; else this.failedMedia = null;
    let frame = pixelFrameKey(cue, ms);
    const changed = this.lastCue !== cue || this.lastFrame !== frame;
    const remaining = this.sentAt + (changed ? 1000 / 44 : 800) - now;
    if (remaining > 0) return remaining;
    if (changed) {
      let video: Uint8Array | undefined;
      if (cue?.video) {
        try {
          if (!this.readVideo) throw new Error('无法打开灯箱视频');
          video = await this.readVideo(cue.video, pixelVideoFrame(cue, ms - cue.startMs + (cue.sourceOffsetMs ?? 0)));
        } catch (error) {
          this.mediaFault(error instanceof Error ? error : new Error(String(error)));
          this.failedMedia = cue; cue = null; frame = -1;
        }
      }
      renderPixelFrame(this.track, cue, ms, this.pixels, video);
      let pixel = 0;
      for (const bytes of this.packets) {
        for (let i = 126; i < bytes.length; i += 3, pixel++) {
          const at = this.wiring?.[pixel] ?? pixel * 4;
          bytes[i] = this.pixels[at + this.channels[0]!]!;
          bytes[i + 1] = this.pixels[at + this.channels[1]!]!;
          bytes[i + 2] = this.pixels[at + this.channels[2]!]!;
        }
      }
    }
    this.lastCue = cue; this.lastFrame = frame;
    if (!this.socket) { this.socket = createSocket('udp4'); this.socket.on('error', this.fail); }
    await this.send(false); this.sentAt = now;
    return 800;
  }
  async close(): Promise<void> {
    if (!this.socket) return;
    try {
      for (const bytes of this.packets) bytes.fill(0, 126);
      await this.send(false);
      for (let i = 0; i < 3; i++) await this.send(true);
    } finally {
      const socket = this.socket; this.socket = null;
      await new Promise<void>(resolve => socket.close(() => resolve()));
    }
  }
  private async send(terminate: boolean): Promise<void> {
    const socket = this.socket!;
    this.sequence = (this.sequence + 1) & 255;
    // Keep the number of kernel sends in flight bounded even on a large patch.
    for (let at = 0; at < this.packets.length; at += 16) {
      await Promise.all(this.packets.slice(at, at + 16).map(bytes => new Promise<void>((resolve, reject) => {
        bytes[111] = this.sequence; bytes[112] = terminate ? 0x40 : 0;
        socket.send(bytes, this.port, this.destination.address, error => error ? reject(error) : resolve());
      })));
    }
  }
}
