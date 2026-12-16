import { sacnMulticastAddress, groupPixel, pixelStageSchema, type PixelOutputTrack, type PixelSentFrame } from '@tb/schema';
import type { PixelVideo, PixelMusicFrame } from '@tb/schema';
import { createSocket, type Socket } from 'node:dgram';
import { pixelVariesBySlice, groupDestination, pixelCueAt, renderPixelFrame, pixelFrameKey, readPixelMaterialFrames, pixelUniverseCount } from '@tb/core/link';
import type { PixelCue, PixelDestination, PixelRoute } from '@tb/schema';
import { checkPixelUnicast, checkRelayReply, pixelNodePort, pixelRelayPort } from './pixel-relay';

// Ask the OS for the local route without putting a DMX frame on the wire.
async function bindSender(socket: Socket, address: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    socket.once('error', reject);
    socket.bind(0, address, () => { socket.off('error', reject); resolve(); });
  });
}
export async function checkPixelRoute(destination: PixelDestination): Promise<PixelRoute> {
  const primary = await checkReceiver(destination);
  if (!destination.bindings?.length) return primary;
  const bindings: NonNullable<PixelRoute['bindings']> = [];
  for (const entry of destination.bindings) {
    try {
      const route = await checkReceiver({ ...destination, ...entry, artNetAddress: entry.artNetAddress });
      bindings.push({ port: entry.port, address: route.address, localAddress: route.localAddress });
    } catch (reason) {
      throw new Error('灯箱端口 ' + entry.port + '（' + entry.address + '）未能发送，请检查网卡。' + (reason instanceof Error ? reason.message : String(reason)));
    }
  }
  return { ...primary, bindings };
}
async function checkReceiver(destination: PixelDestination): Promise<PixelRoute> {
  checkPixelUnicast(destination.address);
  const socket = createSocket('udp4');
  try {
    if (destination.localAddress) await bindSender(socket, destination.localAddress);
    await new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.connect(destination.artNetAddress !== undefined ? 6454 : destination.viaRelay ? pixelRelayPort : pixelNodePort, destination.address, resolve);
    });
    return { address: destination.address, localAddress: socket.address().address,
      ...(destination.viaRelay ? { relay: await checkRelayReply(socket, destination) } : {}) };
  } finally {
    socket.close();
  }
}

/** ANSI E1.31 data PDU. Each reserved universe starts at DMX channel 1, row-major RGB. */
export function packet(destination: Pick<PixelDestination,'cid'|'universe'>, offset: number, slots: number, source = 'Tuanbo Link Pixel'): Buffer {
  const bytes = Buffer.alloc(126 + slots);
  bytes.writeUInt16BE(16, 0); bytes.write('ASC-E1.17\0\0\0', 4, 'ascii');
  bytes.writeUInt16BE(0x7000 | bytes.length - 16, 16); bytes.writeUInt32BE(4, 18);
  Buffer.from(destination.cid.replaceAll('-', ''), 'hex').copy(bytes, 22);
  bytes.writeUInt16BE(0x7000 | bytes.length - 38, 38); bytes.writeUInt32BE(2, 40);
  bytes.write(source, 44, 'ascii'); bytes[108] = 100;
  bytes.writeUInt16BE(destination.universe + offset, 113);
  bytes.writeUInt16BE(0x7000 | bytes.length - 115, 115); bytes[117] = 2; bytes[118] = 0xa1;
  bytes.writeUInt16BE(1, 121); bytes.writeUInt16BE(slots + 1, 123);
  return bytes;
}

/** ArtDmx, protocol version 14. Port-Address is the value shown in the node's configuration. */
export function artDmx(address: number, slots: number): Buffer {
  const length = Math.max(2, slots + (slots % 2));
  const bytes = Buffer.alloc(18 + length);
  bytes.write('Art-Net\u0000', 0, 'ascii');
  bytes.writeUInt16LE(0x5000, 8); bytes.writeUInt16BE(14, 10);
  bytes.writeUInt16LE(address, 14); bytes.writeUInt16BE(length, 16);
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
  private readonly pointsBySlice: Map<number, { at: number; universe: number; slot: number }[]> | null;
  private readonly channels: number[];
  private readonly addresses: string[] = [];
  private readonly artPackets: (Buffer | undefined)[] = [];
  private artSequence = 0;
  private readonly mapped: { at: number; universe: number; slot: number; channels: number[] }[] = [];
  private readonly pixels: Uint8ClampedArray;
  private socket: Socket | null = null;
  private sequence = 0;
  private lastLevel = -1;
  private lastCue: PixelCue | null | undefined;
  private lastFrame = -1;
  private failedMedia: PixelOutputTrack['cues'][number] | null = null;
  private sentAt = -Infinity;
  private sentPosition = 0;
  constructor(private readonly destination: PixelDestination, private readonly track: PixelOutputTrack, private readonly fail: (reason: Error) => void, private readonly port?: number,
    private readonly readVideo?: (video: PixelVideo, index: number) => Promise<Uint8Array>, private readonly mediaFault = fail) {
    checkPixelUnicast(destination.address);
    const count = track.width * track.height;
    const order = destination.channels ?? 'RGB';
    const used = track.groups ? 0 : pixelUniverseCount(track, order.length);
    const perUniverse = Math.floor(512 / order.length);
    if (used > destination.universes) throw new Error('灯箱超过本机指定的输出范围，请核对矩阵尺寸和灯箱占用的域数');
    this.wiring = wiringMap(track.width, track.height, destination);
    this.channels = [...order].map(channel => 'RGBW'.indexOf(channel));
    this.pixels = new Uint8ClampedArray(count * 4);
    this.pointsBySlice = track.points && !track.groups ? new Map() : null;
    if (!track.groups) track.points?.forEach(([x, y, z], i) => {
      const entries = this.pointsBySlice!.get(z) ?? [];
      entries.push({ at: 4 * (y * track.width + x), universe: Math.floor(i / perUniverse), slot: 126 + (i % perUniverse) * order.length });
      this.pointsBySlice!.set(z, entries);
    });
    if (track.groups) {
      const stage = pixelStageSchema.parse({ width: track.width, height: track.height, groups: track.groups });
      const numbers = new Map<string, number>();
      const sizes: { offset: number; slots: number; art: number | undefined }[] = [];
      for (const group of stage.groups) {
        const binding = groupDestination(group, destination);
        checkPixelUnicast(binding.address);
        const channels = [...group.channels].map(c => 'RGBW'.indexOf(c));
        for (let i = 0; i < group.width * group.height; i++) {
          const p = groupPixel(group, i), address = binding.universe + p.universe - 1;
          const art = binding.artNetAddress === undefined ? undefined : binding.artNetAddress + p.universe - 1;
          const key = binding.address + (art === undefined ? ':s' + address : ':a' + art);
          let index = numbers.get(key);
          if (index === undefined) {
            index = sizes.length; numbers.set(key, index);
            sizes.push({ offset: address - destination.universe, slots: 0, art });
            this.addresses.push(binding.address.startsWith('239.255.') ? sacnMulticastAddress(address) : binding.address);
          }
          sizes[index]!.slots = Math.max(sizes[index]!.slots, p.channel - 1 + channels.length);
          this.mapped.push({ at: 4 * (p.y * track.width + p.x), universe: index, slot: 125 + p.channel, channels });
        }
      }
      for (const size of sizes) this.artPackets.push(size.art === undefined ? undefined : artDmx(size.art, size.slots));
      this.packets = sizes.map(({ offset, slots }) => packet(destination, offset, slots));
      return;
    }
    const fixtures = track.points?.length ?? count * (track.depth ?? 1);
    this.packets = Array.from({ length: used }, (_, i) => {
      const slots = Math.min(perUniverse, fixtures - i * perUniverse) * order.length;
      if (destination.artNetAddress !== undefined) this.artPackets.push(artDmx(destination.artNetAddress + i, slots));
      if (destination.address.startsWith('239.255.')) this.addresses.push(sacnMulticastAddress(destination.universe + i));
      return packet(destination, i, slots);
    });
  }

  private writePixel(bytes: Buffer, slot: number, at: number, channels = this.channels): void {
    const white = channels.length === 4 ? Math.round(Math.min(this.pixels[at]!, this.pixels[at + 1]!, this.pixels[at + 2]!) * (this.destination.whiteMix ?? 1)) : 0;
    for (const channel of channels) bytes[slot++] = channel === 3 ? white : this.pixels[at + channel]! - white;
  }

  /** Called serially by the output worker. Never extrapolate a missing sound-card timestamp. */
  async draw(ms: number, now = performance.now(), soundLevel = 0, music?: PixelMusicFrame): Promise<number> {
    let cue = pixelCueAt(this.track, ms);
    if (this.failedMedia === cue) cue = null; else this.failedMedia = null;
    let frame = pixelFrameKey(cue, ms);
    const changed = this.lastCue !== cue || this.lastFrame !== frame || (!!cue?.sound && soundLevel !== this.lastLevel);
    const remaining = this.sentAt + (changed ? 1000 / 44 : 800) - now;
    if (remaining > 0) return remaining;
    if (changed) {
      let video;
      try {
        const frames = readPixelMaterialFrames(cue, ms, (asset, index) => {
          if (!this.readVideo) throw new Error('无法打开灯箱视频');
          return this.readVideo(asset, index);
        });
        if (frames) video = await frames;
      } catch (error) {
        this.mediaFault(error instanceof Error ? error : new Error(String(error)));
        this.failedMedia = cue; cue = null; frame = -1;
      }
      const plane = this.track.width * this.track.height;
      const depth = this.track.depth ?? 1;
      const varies = pixelVariesBySlice(cue);
      let universe = 0, slot = 126;
      for (let z = 0; z < depth; z++) {
        if (!z || varies) renderPixelFrame(this.track, cue, ms, this.pixels, video, (this.track.sliceOrder?.[z] ?? z + 1) - 1, soundLevel, music);
        if (this.mapped.length) {
          for (const p of this.mapped) this.writePixel(this.packets[p.universe]!, p.slot, p.at, p.channels);
          continue;
        }
        if (this.pointsBySlice) {
          for (const point of this.pointsBySlice.get(z) ?? []) this.writePixel(this.packets[point.universe]!, point.slot, point.at);
          continue;
        }
        for (let pixel = 0; pixel < plane; pixel++) {
          const bytes = this.packets[universe]!;
          const at = this.wiring?.[pixel] ?? pixel * 4;
          this.writePixel(bytes, slot, at); slot += this.channels.length;
          if (slot === bytes.length) { universe++; slot = 126; }
        }
      }
    }
    this.lastLevel = soundLevel; this.lastCue = cue; this.lastFrame = frame;
    if (!this.socket) {
      const socket = createSocket('udp4');
      try {
        if (this.destination.localAddress) {
          await bindSender(socket, this.destination.localAddress);
          if (this.addresses.some(address => address.startsWith('239.255.'))) socket.setMulticastInterface(this.destination.localAddress);
        }
      } catch (error) { socket.close(); throw error; }
      socket.on('error', this.fail); this.socket = socket;
    }
    await this.send(false); this.sentAt = now; this.sentPosition = ms;
    return 800;
  }
  /** Read the successfully sent channels in physical matrix coordinates. */
  sentFrame(requestedSlice: number): PixelSentFrame | null {
    if (!this.socket || this.sentAt === -Infinity) return null;
    const { width, height, depth = 1, sliceOrder } = this.track;
    const slice = Math.min(depth - 1, requestedSlice);
    const plane = width * height;
    const rgba = new Uint8Array(plane * 4);
    for (let at = 3; at < rgba.length; at += 4) rgba[at] = 255;
    const stride = this.channels.length;
    const perUniverse = Math.floor(512 / stride);
    const whiteChannel = this.channels.indexOf(3);
    const rgb = [0, 1, 2].map(channel => this.channels.indexOf(channel));
    const read = (at: number, universe: number, slot: number): void => {
      const bytes = this.packets[universe]!;
      const white = whiteChannel < 0 ? 0 : bytes[slot + whiteChannel]!;
      for (let c = 0; c < 3; c++) rgba[at + c] = bytes[slot + rgb[c]!]! + white;
    };
    if (this.mapped.length) {
      for (const p of this.mapped) {
        const bytes = this.packets[p.universe]!, w = p.channels.indexOf(3);
        const white = w < 0 ? 0 : bytes[p.slot + w]!;
        for (let c = 0; c < 3; c++) rgba[p.at + c] = bytes[p.slot + p.channels.indexOf(c)]! + white;
      }
    } else if (this.pointsBySlice) {
      for (const point of this.pointsBySlice.get(slice) ?? []) read(point.at, point.universe, point.slot);
    } else {
      const offset = plane * (sliceOrder ? sliceOrder.indexOf(slice + 1) : slice);
      for (let pixel = 0; pixel < plane; pixel++) {
        const index = offset + pixel;
        read(this.wiring?.[pixel] ?? pixel * 4, Math.floor(index / perUniverse), 126 + (index % perUniverse) * stride);
      }
    }
    return { width, height, depth, slice, position: this.sentPosition, sequence: this.sequence,
      name: this.lastCue?.name ?? null, viaRelay: !!this.destination.viaRelay, rgba };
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
    this.artSequence = this.artSequence % 255 + 1;
    // Keep the number of kernel sends in flight bounded even on a large patch.
    for (let at = 0; at < this.packets.length; at += 16) {
      await Promise.all(this.packets.slice(at, at + 16).map((bytes, index) => new Promise<void>((resolve, reject) => {
        bytes[111] = this.sequence; bytes[112] = terminate ? 0x40 : 0;
        const art = this.artPackets[at + index];
        if (art && terminate) { resolve(); return; }
        if (art) { art[12] = this.artSequence; bytes.copy(art, 18, 126); }
        const port = this.port ?? (art ? 6454 : this.destination.viaRelay ? pixelRelayPort : pixelNodePort);
        socket.send(art ?? bytes, port, this.addresses[at + index] ?? this.destination.address, error => error ? reject(error) : resolve());
      })));
    }
  }
}
