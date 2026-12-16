import type { Ma2ShowSource } from './ma2-show-probe';
import type { Ma2ExecutorInput } from '@tb/schema';
import { crc32 } from 'node:zlib';
import { changedRange, word } from './ma2-midi-codec';
import { Ma2CommandQueue, type Ma2CommandPriority, type Ma2QueueWait } from './ma2-command-queue';
import { Ma2MidiLink } from './ma2-midi-link';
import { midiPresetPacket } from './ma2-midi-presets';
import { Ma2BridgeFailure, type Ma2Wire } from './ma2-onpc-bridge';
import { encodeMa2SnapshotDelta } from './ma2-snapshot-delta';
import type { Ma2Telnet, Ma2TelnetState } from './ma2-telnet';
import type { MidiPortBroker } from './midi-port-broker';

type RecordBase = { id: string; target: number; data: Buffer };
type Options = Parameters<Ma2MidiLink['request']>[1];
const bytes = (s: string) => Buffer.from(s);
const idBytes = (s: string) => Buffer.from(s, 'hex');
const playbackStopped = () => new Error('MA2 编辑接口已关闭，未确认的操作不会重发');

export class Ma2MidiLine implements Ma2Wire, Pick<Ma2Telnet, 'command' | 'readTraffic' | 'connect' | 'disconnect' | 'closed' | 'state'> {
  private readonly link = new Ma2MidiLink();
  private readonly queue = new Ma2CommandQueue();
  private snapshot: RecordBase | undefined;
  private read: { tag: Buffer; target: number; data: Buffer } | undefined;
  private protocol = 0;
  private sourceHeader = '';
  private sourceVersion = '';
  private queued = 0;
  private closing?: Promise<void>;
  state: Ma2TelnetState = 'disconnected';
  get closed(): Promise<void> { return this.closing ?? Promise.resolve(); }

  constructor(private broker: Pick<MidiPortBroker, 'openMa2'>, private pair: { input: string; output: string },
    private lost: (message: string) => void) {}

  async connect(): Promise<string> {
    this.state = 'connecting';
    try {
      await this.link.open(this.broker, this.pair, message => this.fail(message));
      let result = (await this.link.request(bytes('I7'))).toString();
      // M6 identifies as M5 for unknown requests. Keep CRLF short edits on installed M6 desks.
      if (result.startsWith('M5:')) result = (await this.link.request(bytes('I6'))).toString();
      const verified = /^M[34567]:(\d+(?:\.\d+){1,3}):(?:onpc|console)$/i.exec(result);
      if (!verified || this.closing) throw new Error('未确认 MA2 版本，请检查控台上的 MIDI 插件');
      this.protocol = Number(result[1]);
      this.state = 'connected';
      return verified[1]!;
    } catch (cause) { this.disconnect(); throw cause; }
  }
  disconnect(): void {
    this.state = 'disconnected';
    this.closing ??= this.link.close();
  }
  private fail(message: string): void {
    if (this.closing) return;
    this.disconnect();
    this.lost(message);
  }
  readTraffic(): Readonly<Ma2MidiLink['traffic']> { return { ...this.link.traffic }; }
  // A MIDI peer must never receive application scripts, credentials, or Telnet lines.
  command(): Promise<string> {
    return Promise.reject(new Error('这项操作还需要网络连接。请停止播放后在设备设置中切换控台连接方式'));
  }
  hasSnapshot(target: number, snapshot: string): boolean {
    return this.snapshot?.target === target && this.snapshot.data.equals(bytes(snapshot));
  }
  private async send(data: Buffer, options: Options, priority: Ma2CommandPriority = 'normal', before?: (wait: Ma2QueueWait) => void): Promise<string> {
    if (this.queued >= (priority === 'stop' ? 64 : 32)) throw new Error('控台请求太多，请稍后再试');
    this.queued++;
    try {
      return await this.queue.schedule(async wait => {
        if (this.state !== 'connected') throw playbackStopped();
        this.link.traffic.queueMs += wait.waitedMs;
        before?.(wait);
        const result = await this.link.request(data, options);
        if (this.state !== 'connected') throw playbackStopped();
        return result.toString('utf8');
      }, priority, 'MIDI');
    } finally { this.queued--; }
  }
  direct(request: string | Buffer, guard?: (wait: Ma2QueueWait) => void, priority: Ma2CommandPriority = 'normal'): Promise<string> {
    let queued: Ma2QueueWait;
    return this.send(typeof request === 'string' ? bytes(request) : request, { guard: () => guard?.(queued) }, priority, wait => { queued = wait; }).then(result => {
      if (request === 'S') {
        const match = /^H([a-f0-9]+),H([a-f0-9]+),H([a-f0-9]+):/.exec(result);
        this.sourceVersion = match ? idBytes(match[3]!).toString() : '';
        this.sourceHeader = match ? `source:${match[1]}:${match[2]}\n` : '';
      }
      return result;
    });
  }

  /** Send only typed arguments to operations installed with the plugin. The Show is pinned by every burst. */
  async work(source: Ma2ShowSource, fields: readonly (string | number)[], gate: () => void,
    signal?: AbortSignal, progress?: () => void): Promise<string> {
    const check = () => {
      signal?.throwIfAborted();
      gate();
      if (this.sourceHeader !== `source:${bytes(source.show).toString('hex')}:${bytes(source.generation).toString('hex')}\n`
        || this.sourceVersion !== source.version) throw new Error('控台或 Show 已切换，请重新读取');
    };
    if (!this.sourceHeader) await this.direct('S', gate);
    check();
    if (!fields.length || fields.some(f => String(f).includes('\0'))) throw new Error('控台操作包含无效字符');
    const data = fields[0] === 'fx' ? midiPresetPacket(fields) : bytes('W' + fields.join('\0'));
    return this.send(data, { signal, progress, guard: check });
  }

  button(request: Ma2ExecutorInput, code: number, guard: () => void): Promise<string> {
    const id = idBytes(request.sessionId.replaceAll('-', ''));
    if (!request.pressed) return this.direct(Buffer.concat([bytes('U'), id]), guard, 'stop');
    const { show, generation } = request.expectedSource;
    if (this.sourceHeader !== `source:${bytes(show).toString('hex')}:${bytes(generation).toString('hex')}\n`) {
      return Promise.reject(new Error('控台或 Show 已更换，请重新读取执行器'));
    }
    const label = bytes(request.expectedItem.name);
    const address = Buffer.alloc(14);
    address.writeUInt16BE(request.page);
    address[2] = request.slot;
    address[3] = request.button;
    address.writeUInt32BE(code, 4);
    address.writeUInt32BE(request.expectedItem.sequence ?? 0, 8);
    address.writeUInt16BE(label.length, 12);
    return this.direct(Buffer.concat([bytes('A'), id, address, label, bytes(request.expectedItem.reference.join('.'))]), guard, 'playback');
  }

  async executors(addresses: readonly string[]): Promise<Map<string, { state: string; name: string }>> {
    if (!addresses.length || addresses.length > 64) throw new Error('请一次查询 1 到 64 个执行器');
    const packet = Buffer.alloc(1 + addresses.length * 4);
    packet[0] = 86;
    for (const [i, address] of addresses.entries()) {
      const match = /^([1-9]\d{0,3})\.([1-9]\d{0,2})$/.exec(address);
      if (!match || Number(match[2]) > 240) throw new Error('执行器位置超出范围');
      packet.writeUInt16BE(Number(match[1]), 1 + i * 4);
      packet.writeUInt16BE(Number(match[2]), 3 + i * 4);
    }
    const rows = (await this.send(packet, {}, 'normal')).split(';');
    if (rows.length !== addresses.length) throw new Error('控台回复的执行器数量对不上');
    return new Map(rows.map((row, index) => {
      const match = /^(\d+\.\d+)=(off|unknown|missing|\d+(?:\.\d+)?),((?:[a-f0-9]{2})*)$/.exec(row);
      if (!match || match[1] !== addresses[index]) throw new Error('控台回复的执行器位置对不上');
      return [match[1]!, { state: match[2]!, name: Buffer.from(match[3]!, 'hex').toString() }];
    }));
  }

  async exchange(...args: Parameters<Ma2Wire['exchange']>): Promise<string> {
    const [id, op, target, body, beforeSend, signal, progress, beforeStep] = args;
    const rawId = idBytes(id);
    let shortSync: Buffer | undefined;
    let ref = 0, data: Buffer = bytes(body), base: Buffer | undefined;
    if (op === 'READ' && this.read?.target === target && !body) {
      data = this.read.tag;
      ref = 1;
      base = Buffer.concat([bytes('OK\n'), this.read.data]);
    } else if (op === 'SYNC' && this.snapshot?.target === target) {
      const previous = this.snapshot.data;
      const slice = data.indexOf(10) + 1;
      if (data.subarray(0, slice).toString() === previous.length + '\n' && data.subarray(slice, slice + previous.length).equals(previous)) {
        const desired = data.subarray(slice + previous.length);
        const end = bytes('</Timecode>');
        const old = previous.indexOf(end), next = desired.indexOf(end);
        if (old >= 0 && next >= 0) {
          base = Buffer.concat([bytes('OK\nSNAPSHOT\n'), desired.subarray(0, next + end.length), previous.subarray(old + end.length)]);
          const tail = desired.subarray(next + end.length);
          const windows = this.protocol >= 6 && tail.equals(bytes('\r\n</MA>'));
          if (this.protocol >= 5 && previous.length <= 1048576 && desired.length <= 524288 &&
              (windows || tail.equals(bytes('\n</MA>')))) {
            const edit = changedRange(previous.subarray(0, old), desired.subarray(0, next));
            if (edit.start <= 65535 && edit.removed <= 255 && edit.insert.length <= 4) {
              shortSync = Buffer.concat([bytes(windows ? 'j' : 'J'), rawId, idBytes(this.snapshot.id), word(target),
                word(edit.start), word(edit.removed), edit.insert]);
            }
          }
        }
        if (!shortSync) {
          const delta = encodeMa2SnapshotDelta(previous, desired);
          if (delta) {
            data = Buffer.concat([idBytes(this.snapshot.id), delta]);
            ref = desired.length;
          }
        }
      }
    }
    let readTag = word(crc32(bytes(id)));
    let request = shortSync ?? (op === 'READ'
      ? Buffer.concat([bytes('R'), readTag, word(target), data])
      : Buffer.concat([bytes('B'), rawId, bytes(target + ':' + op + ':' + ref + '\n'), data]));
    if (op === 'SNAPSHOT' && this.snapshot?.target === target && !body) {
      request = Buffer.concat([bytes(this.protocol >= 5 && this.snapshot.data.length <= 1048576 ? 'k' : 'K'), rawId, word(target), word(crc32(bytes(this.snapshot.id)))]);
      base = Buffer.concat([bytes('OK\n'), this.snapshot.data]);
    }
    // APPLY compares exactly the XML from READ. Send one changed byte range. The
    // desk reconstructs both complete documents before the normal backup/import.
    if (op === 'APPLY' && this.read?.target === target) {
      if (this.sourceHeader && body.startsWith('source:') && !body.startsWith(this.sourceHeader)) {
        throw new Ma2BridgeFailure('控台或 Show 已切换，请重新读取', id, false, {});
      }
      const source = body.startsWith(this.sourceHeader) ? this.sourceHeader : '';
      const old = this.read.data;
      const header = bytes(source + old.length + '\n');
      if (data.subarray(0, header.length).equals(header) && data.subarray(header.length, header.length + old.length).equals(old)) {
        const desired = data.subarray(header.length + old.length);
        const edit = changedRange(old, desired);
        request = Buffer.concat([bytes(source ? 'd' : 'D'), rawId, this.read.tag, word(target),
          word(edit.start), word(edit.removed), edit.insert]);
        base = Buffer.concat([bytes('OK\n'), desired]);
      }
    }
    let done = 0, confirming = false, beforeImport = false, sent = false, pending = false;
    try {
      for (;;) {
        const guard = async () => {
          if (confirming) return;
          signal?.throwIfAborted();
          await beforeStep?.(done, beforeImport);
          signal?.throwIfAborted();
          if (!sent) { beforeSend(); sent = true; }
        };
        const result = await this.send(request, {
          base, signal: confirming ? undefined : signal, progress, guard, shortEdits: this.protocol >= 4,
          ...(op === 'READ' && done === 0 && { readTag: (tag: Buffer) => { readTag = tag; } })
        });
        const step = /^STEP:(\d+)(:before|:verify)?$/.exec(result);
        if (!step) {
          if (!result.startsWith('OK\n')) throw new Error('控台没有确认 MIDI 请求，请重新读取');
          const value = result.slice(3);
          if (op === 'READ' || op === 'APPLY') this.read = { tag: readTag, target, data: bytes(value) };
          if (op === 'SNAPSHOT' || op === 'SCOPE') this.snapshot = { id, target, data: bytes(value) };
          if (op === 'SYNC') this.snapshot = value.startsWith('SNAPSHOT\n') ? { id, target, data: bytes(value.slice(9)) } : undefined;
          return value;
        }
        pending = true;
        if (Number(step[1]) !== done + 1 || (confirming && step[2] !== ':verify') ||
          (step[2] === ':before' && op !== 'SYNC') || (step[2] === ':verify' && op !== 'SYNC' && op !== 'SEQGO')) {
          throw new Error('控台 MIDI 操作顺序对不上，请重新读取');
        }
        done++;
        progress?.();
        confirming = step[2] === ':verify';
        beforeImport = step[2] === ':before';
        request = Buffer.concat([bytes('N'), word(crc32(bytes(id + ':' + done)))]);
      }
    } catch (cause) {
      // A cancelled reply may already have replaced the desk's reference.
      if (op === 'READ' || op === 'APPLY') this.read = undefined;
      if (op === 'SNAPSHOT' || op === 'SCOPE' || op === 'SYNC') this.snapshot = undefined;
      let message = cause instanceof Error ? cause.message : String(cause);
      if (pending && this.state === 'connected') {
        try {
          const released = await this.send(Buffer.concat([bytes('X'), rawId]), {});
          if (released !== 'CLOSED') throw new Error('没有收到取消结果');
        } catch (cleanup) { message += '。控台未确认取消，' + String(cleanup); }
      }
      const imported = confirming && op === 'SYNC';
      throw new Ma2BridgeFailure(message, id, sent, { cause }, imported ? 'tblink_backup_' + id + '.xml' : null, imported);
    }
  }
}
