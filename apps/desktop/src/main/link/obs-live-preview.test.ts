import { describe, expect, it } from 'vitest';
import { createServer } from 'node:net';
import { ObsLivePreview, parseObsFrameHeader } from './obs-live-preview';

function frame(sequence = 1): Buffer {
  const packet = Buffer.alloc(48);
  [0x31504254, 2, 2, 8, 16, sequence].forEach((value, index) => packet.writeUInt32LE(value, index * 4));
  packet.writeBigUInt64LE(1000000000n, 24); packet.fill(127, 32);
  return packet;
}
describe('OBS 原生帧协议', () => {
  it('拒绝尺寸、长度与版本错误', () => {
    expect(parseObsFrameHeader(frame())).toEqual({ width: 2, height: 2, length: 16 });
    for (const offset of [0, 4, 8, 12, 16]) { const packet = frame(); packet.writeUInt32LE(0, offset); expect(() => parseObsFrameHeader(packet)).toThrow(); }
  });
  it('处理分包，并且只有下一次读取才确认上一帧', async () => {
    const pid = process.pid + 900000;
    const path = `\\\\.\\pipe\\tblink-obs-preview-${pid}`;
    let acknowledgements = 0;
    const server = createServer((socket) => {
      const packet = frame(); socket.write(packet.subarray(0, 17)); socket.write(packet.subarray(17));
      socket.on('data', (ack) => { expect([...ack]).toEqual([1]); acknowledgements++; socket.write(packet); });
    });
    await new Promise<void>((resolve) => server.listen(path, resolve));
    const client = new ObsLivePreview(() => Promise.resolve(pid));
    try {
      const first = await client.next('ws://localhost:4457');
      expect(first.rgba.length).toBe(16); expect(first.timestampNs).toBe('1000000000');
      expect(acknowledgements).toBe(0);
      await client.next('ws://localhost:4457', false, 300); expect(acknowledgements).toBe(1);
    } finally { client.close(); await new Promise<void>((resolve) => server.close(() => resolve())); }
  });
  it('画布传输第一帧期间按显示尺寸预取一帧，关闭再打开时从新连接取画面', async () => {
    const pid = process.pid + 910000;
    let reportAck!: (ack: number) => void;
    const firstAck = new Promise<number>(resolve => { reportAck = resolve; });
    let connections = 0, reads = 0;
    const server = createServer(socket => {
      const sequence = ++connections * 100;
      socket.write(frame(0x80000000 + sequence));
      socket.on('data', (bytes) => {
        reads++;
        reportAck(bytes[0]!);
        // Keep this read pending until the viewer closes it. The next connection
        // receives its own first frame even while the old read is being cancelled.
      });
    });
    await new Promise<void>(resolve => server.listen(`\\\\.\\pipe\\tblink-obs-preview-${pid}`, resolve));
    const client = new ObsLivePreview(() => Promise.resolve(pid));
    try {
      expect((await client.next('ws://localhost:4457', true, 321)).sequence).toBe(100);
      expect(await firstAck).toBe(11);
      expect(reads).toBe(1);
      client.close();
      expect((await client.next('ws://localhost:4457')).sequence).toBe(200);
    } finally { client.close(); await new Promise<void>(resolve => server.close(() => resolve())); }
  });
});
