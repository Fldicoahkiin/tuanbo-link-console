import { crc32 } from 'node:zlib';
import { setTimeout as delay } from 'node:timers/promises';
import { Ma2MidiFrame, midiBlock, midiEnvelope, midiLimit, noteBlocks, packMidiRequest, unpackMidiReply, word } from './ma2-midi-codec';
import type { MidiPortBroker } from './midi-port-broker';

type Ports = Awaited<ReturnType<MidiPortBroker['openMa2']>>;
type Pending = { frame: Ma2MidiFrame; parts: Buffer[]; resolve(data: Buffer[]): void; reject(error: Error): void };
const mismatch = () => new Error('控台 MIDI 回复与请求不符。请检查端口并重新读取控台');

export class Ma2MidiLink {
  private ports: Ports | undefined;
  private opening: Promise<Ports> | undefined;
  private pending: Pending | undefined;
  private session?: Buffer;
  private next?: { nonce: Buffer; expires: number } | undefined;
  private stopped = false;
  private lost?: (message: string) => void;
  readonly traffic = { wireCommands: 0, queueMs: 0, sentBytes: 0, receivedBytes: 0 };

  async open(broker: Pick<MidiPortBroker, 'openMa2'>, pair: { input: string; output: string }, lost: (message: string) => void): Promise<void> {
    if (this.stopped || this.opening || this.ports) throw new Error('MA2 编辑接口正在使用或已关闭');
    this.opening = broker.openMa2(pair.input, pair.output, {
      closed: lost, idle: () => undefined,
      message: ({ bytes }) => {
        const [status, cc, value] = bytes;
        if (!this.pending || status !== 0xbe || cc === undefined || cc < 102 || cc > 119 || value === undefined) return;
        this.traffic.receivedBytes += bytes.length;
        try {
          const result = this.pending.frame.add(cc, value);
          if (result) {
            const pending = this.pending;
            pending.parts.push(result);
            if (result[0] !== 43) pending.resolve(pending.parts);
            else if (pending.parts.length >= 6) pending.reject(mismatch());
            else pending.frame = new Ma2MidiFrame();
          }
        } catch (cause) { this.pending.reject(cause instanceof Error ? cause : mismatch()); }
      }
    });
    try {
      const ports = await this.opening;
      if (this.stopped) throw new Error('已取消 MIDI 连接');
      this.ports = ports;
      this.lost = lost;
    } finally { this.opening = undefined; }
  }

  async close(): Promise<void> {
    this.stopped = true;
    this.pending?.reject(new Error('MA2 编辑接口已关闭，请重新读取控台'));
    // A reconnect must wait for the previous pair even when cancelled during open.
    // The open caller receives any startup error and the broker releases failed pairs.
    const ports = this.ports ?? await this.opening?.then(pair => pair, () => undefined);
    this.ports = undefined;
    await ports?.close();
  }

  private async burst(notes: number[], final = false): Promise<Buffer[]> {
    const ports = this.ports;
    if (!ports || this.pending) throw new Error('MA2 编辑接口没有准备好');
    let timer: ReturnType<typeof setTimeout> | undefined;
    const reply = new Promise<Buffer[]>((resolve, reject) => {
      this.pending = { frame: new Ma2MidiFrame(), parts: [], resolve, reject };
      const before = this.traffic.receivedBytes;
      timer = setTimeout(() => reject(new Error(this.traffic.receivedBytes !== before
        ? 'MIDI 回复不完整。请关闭 MIDI Thru，检查回传线和接口。'
        : notes.length === 1 && notes[0] === 127
          ? '控台没有回复。请启动 TBLINK MIDI，打开 MIDI Remote 的 Enable，检查电脑输出接控台 IN、输入接控台 OUT。'
          : '控台没有回复，结果无法确认。请检查 MIDI 回传和插件后重新读取')), final ? 15000 : 2500);
    });
    try {
      const send = async () => {
        for (const note of notes) {
          if (this.stopped) throw new Error('已取消 MIDI 发送');
          await ports.send([0x9f, note, 90]);
          await ports.send([0x8f, note, 0]);
          this.traffic.sentBytes += 6;
        }
      };
      const [result] = await Promise.all([reply, send()]);
      return result;
    } catch (cause) {
      // End the session before another queued operation can reuse a partial frame.
      if (!this.stopped) this.lost?.(cause instanceof Error ? cause.message : String(cause));
      throw cause;
    } finally {
      clearTimeout(timer);
      this.pending = undefined;
    }
  }

  async request(data: Buffer, options: { shortEdits?: boolean; readTag?: (tag: Buffer) => void; base?: Buffer | undefined; guard?: () => void | Promise<void>; signal?: AbortSignal | undefined; progress?: (() => void) | undefined } = {}): Promise<Buffer> {
    options.signal?.throwIfAborted();
    data = packMidiRequest(data);
    const next = this.next;
    this.next = undefined;
    const nonce = next && performance.now() < next.expires ? next.nonce : await this.handshake();
    return this.exchange(data, nonce, options);
  }

  private async handshake(): Promise<Buffer> {
    const [hello, extra] = await this.burst([127]);
    if (!hello || extra || hello.length !== 9 || hello[0] !== 104) {
      const error = mismatch();
      this.lost?.(error.message);
      throw error;
    }
    const session = hello.subarray(1, 5);
    if (this.session && !session.equals(this.session)) {
      const error = new Error('控台或 Show 已切换，请重新连接');
      this.lost?.(error.message);
      throw error;
    }
    this.session = session;
    return hello.subarray(1);
  }

  private async exchange(data: Buffer, nonce: Buffer, options: NonNullable<Parameters<Ma2MidiLink['request']>[1]>): Promise<Buffer> {
    const check = (frame: Buffer) => {
      if (!frame.subarray(1, 9).equals(nonce)) {
        const error = mismatch();
        this.lost?.(error.message);
        throw error;
      }
      if (frame[0] === 69) {
        const reason = frame.subarray(9).toString();
        if (reason.endsWith('Show changed')) {
          const error = new Error('控台或 Show 已切换，请重新连接');
          this.lost?.(error.message);
          throw error;
        }
        throw new Error('MA2 MIDI · ' + reason);
      }
      if (frame.length < 13) throw mismatch();
    };
    let sent = 0;
    this.traffic.wireCommands++;
    const source = data.length === 1 && data[0] === 83;
    if (options.shortEdits && options.readTag) {
      const tag = word(crc32(nonce));
      tag.copy(data, 1);
      options.readTag(tag);
    }
    const wire = midiEnvelope(data, nonce, options.shortEdits);
    for (const notes of source ? [[125]] : noteBlocks(wire)) {
      options.signal?.throwIfAborted();
      const final = source || ++sent * midiBlock >= wire.length;
      if (final) await options.guard?.();
      options.signal?.throwIfAborted();
      // Identity is immediate like a block acknowledgement. Only desk operations need the long deadline.
      let batch = await this.burst(notes, final && data[0] !== 73);
      if (!final) {
        const frame = batch[0];
        if (!frame || batch.length !== 1) throw mismatch();
        check(frame);
        if (frame.length !== 13 || frame[0] !== 65 || frame.readUInt32BE(9) !== sent) throw mismatch();
        options.progress?.();
        continue;
      }
      const parts: Buffer[] = [];
      let size = 0;
      for (;;) {
        for (const frame of batch) {
          check(frame);
          if (frame.readUInt32BE(9) !== parts.length || frame.length <= 13) throw mismatch();
          size += frame.length - 13;
          if (size > midiLimit) throw mismatch();
          parts.push(frame.subarray(13));
          if (frame[0] === 82) {
            const result = unpackMidiReply(Buffer.concat(parts), options.base);
            // The desk arms the next serial only after its last reply. A failed or
            // cancelled exchange consumes this hint and never replays the action.
            this.next = {
              nonce: Buffer.concat([nonce.subarray(0, 4), word((nonce.readUInt32BE(4) + 1) >>> 0)]),
              expires: performance.now() + 8000
            };
            return result;
          }
          if ((frame[0] !== 77 && frame[0] !== 43) || frame.length !== 105) throw mismatch();
        }
        options.signal?.throwIfAborted();
        options.progress?.();
        // Leave one onPC input tick after a long CC burst. With a shared virtual
        // cable the returning CC traffic can otherwise bury the next note.
        await delay(20, undefined, options.signal ? { signal: options.signal } : {});
        batch = await this.burst([126]);
      }
    }
    throw mismatch();
  }
}
