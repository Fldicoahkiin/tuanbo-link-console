import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deskNodes } from './desk-nodes';

// No datagram leaves this process. The simulated gateway answers ArtPoll, ArtTodRequest and ArtRdm.
vi.mock('node:dgram', () => ({ createSocket: () => gateway }));
vi.mock('node:os', async importOriginal => ({
  ...await importOriginal<typeof import('node:os')>(),
  networkInterfaces: () => ({ test: [{ family: 'IPv4', internal: false, netmask: '255.255.255.0', address: '192.168.99.3' }] })
}));
const host = '192.168.99.8';
const uids = ['123400000001', '123400000002'];
const request = { kind: 'address', host, net: 257, changes: uids.map((uid, i) => ({ uid, from: 1 + 16 * i, footprint: 16, address: 100 + 16 * i })) };
class Gateway extends EventEmitter {
  addresses = [1, 17];
  sets: string[] = [];
  readback = true;
  close = vi.fn();
  bind = (port: number, done: () => void) => { expect(port).toBe(6454); done(); };
  setBroadcast = vi.fn();
  send(b: Buffer, port: number, address: string, done: () => void) {
    expect(port).toBe(6454);
    const reply = (bytes: Buffer) => { done(); this.emit('message', bytes, { address: host }); };
    const code = b.readUInt16LE(8);
    if (code === 0x2000) {
      expect(address).toBe('192.168.99.255');
      const poll = Buffer.alloc(239);
      b.copy(poll, 0, 0, 8);
      poll.writeUInt16LE(0x2100, 8);
      poll.write('Unit 1', 26);
      reply(poll);
      return;
    }
    expect(address).toBe(host);
    if (code === 0x8000) {
      const table = Buffer.alloc(40);
      b.copy(table, 0, 0, 12);
      table.writeUInt16LE(0x8100, 8);
      table[21] = b[21]!;
      table[23] = b[24]!;
      table.writeUInt16BE(2, 24);
      table[27] = 2;
      Buffer.from(uids.join(''), 'hex').copy(table, 28);
      reply(table);
      return;
    }
    expect(code).toBe(0x8300);
    const uid = b.subarray(26, 32).toString('hex');
    const index = uids.indexOf(uid);
    expect(index).toBeGreaterThanOrEqual(0);
    const pid = b.readUInt16BE(44);
    const set = b[43] === 0x30;
    const info = pid === 0x60;
    const size = info ? 19 : set ? 0 : 2;
    const response = Buffer.alloc(49 + size);
    b.copy(response, 0, 0, 47);
    b.copy(response, 26, 32, 38);
    b.copy(response, 32, 26, 32);
    response[25] = 24 + size;
    response[39] = 0;
    response[43] = b[43]! + 1;
    response[46] = size;
    if (info) {
      response.writeUInt16BE(16, 57);
      response.writeUInt16BE(this.addresses[index]!, 61);
    } else {
      expect(pid).toBe(0xf0);
      if (set) {
        this.sets.push(uid);
        if (this.readback) this.addresses[index] = b.readUInt16BE(47);
      } else response.writeUInt16BE(this.addresses[index]!, 47);
    }
    response.writeUInt16BE(response.subarray(24, -2).reduce((sum, byte) => sum + byte, 204) & 65535, response.length - 2);
    reply(response);
  }
}
let gateway: Gateway;
describe('软件控台节点交互', () => {
  beforeEach(() => { vi.useFakeTimers(); gateway = new Gateway(); });
  afterEach(() => { vi.useRealTimers(); expect(gateway.close).toHaveBeenCalledOnce(); });
  it('按本机网段发现节点', async () => {
    const found = deskNodes({ kind: 'discover' }, vi.fn());
    await vi.advanceTimersByTimeAsync(1600);
    expect(await found).toEqual([{ host, name: 'Unit 1' }]);
  });
  it('扫描只读设备表和地址，不修改任何灯具', async () => {
    const found = deskNodes({ kind: 'scan', host, net: request.net }, vi.fn());
    await vi.advanceTimersByTimeAsync(1200);
    expect((await found).map(d => [d.uid, d.footprint, d.address])).toEqual([[uids[0], 16, 1], [uids[1], 16, 17]]);
    expect(gateway.sets).toEqual([]);
  });
  it('两台灯逐台写入和回读', async () => {
    const changed = deskNodes(request, vi.fn());
    await vi.advanceTimersByTimeAsync(1200);
    expect((await changed).map(d => d.address)).toEqual([100, 116]);
    expect(gateway.sets).toEqual(uids);
  });
  it('目标地址被本批下一台占用，先移开那台再写，避免中途断开造成重叠', async () => {
    const changed = deskNodes({ ...request, changes: request.changes.map((c, i) => ({ ...c, address: 17 + i * 16 })) }, vi.fn());
    await vi.advanceTimersByTimeAsync(1200);
    expect((await changed).map(d => d.address)).toEqual([17, 33]);
    expect(gateway.sets).toEqual([uids[1], uids[0]]);
  });
  it('两台灯互换地址需要先腾空，整批不写', async () => {
    const changes = request.changes.map((c, i) => ({ ...c, address: i ? 1 : 17 }));
    const result = expect(deskNodes({ ...request, changes }, vi.fn())).rejects.toThrow('腾空');
    await vi.advanceTimersByTimeAsync(1200);
    await result;
    expect(gateway.sets).toEqual([]);
  });
  it('操作员确认之后现场灯具地址变化，整批不写', async () => {
    gateway.addresses[1] = 33;
    const result = expect(deskNodes(request, vi.fn())).rejects.toThrow('重新扫描');
    await vi.advanceTimersByTimeAsync(1200);
    await result;
    expect(gateway.sets).toEqual([]);
  });
  it('回读不一致，停在第一台且不重发', async () => {
    gateway.readback = false;
    const result = expect(deskNodes(request, vi.fn())).rejects.toThrow('读到的地址与设定不同');
    await vi.advanceTimersByTimeAsync(1200);
    await result;
    expect(gateway.sets).toEqual([uids[0]]);
  });
  it.each([2, 507])('地址 %i 与未改的灯重叠或越界，整批不写', async address => {
    const failure = expect(deskNodes({ ...request, changes: [{ ...request.changes[1], address }] }, vi.fn())).rejects.toThrow('重叠或超出');
    await vi.advanceTimersByTimeAsync(1200);
    await failure;
    expect(gateway.sets).toEqual([]);
  });
});
