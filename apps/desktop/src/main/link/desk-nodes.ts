import { createSocket, type Socket } from 'node:dgram';
import { networkInterfaces } from 'node:os';
import { randomBytes } from 'node:crypto';
import { deskNodeRequestSchema, type DeskNodes } from '@tb/schema';
import { checkDeskHost } from './desk-transport';

const identifier = Buffer.from('Art-Net\0');
const controller = Buffer.concat([Buffer.from([0x7f, 0xff]), randomBytes(4)]);
let transaction = 0;
function header(op: number, size: number) {
  const b = Buffer.alloc(size);
  identifier.copy(b);
  b.writeUInt16LE(op, 8);
  b.writeUInt16BE(14, 10);
  return b;
}
function matches(b: Buffer, op: number) {
  return b.length >= 12 && b.subarray(0, 8).equals(identifier) && b.readUInt16LE(8) === op;
}
function sum(data: Buffer) {
  return data.reduce((s, b) => s + b, 0xcc) & 65535;
}
export function artRdm(net: number, uid: string, pid: number, address?: number) {
  const b = header(0x8300, address === undefined ? 49 : 51);
  b[12] = 1;
  b[21] = net >> 8;
  b[23] = net & 255;
  const r = b.subarray(24);
  r[0] = 1;
  r[1] = r.length - 1;
  Buffer.from(uid, 'hex').copy(r, 2);
  controller.copy(r, 8);
  r[14] = ++transaction & 255;
  r[15] = 1;
  r[19] = address === undefined ? 0x20 : 0x30;
  r.writeUInt16BE(pid, 20);
  if (address !== undefined) {
    r[22] = 2;
    r.writeUInt16BE(address, 23);
  }
  r.writeUInt16BE(sum(r.subarray(0, -2)), r.length - 2);
  return b;
}
export function rdmResult(b: Buffer, query: Buffer) {
  if (!matches(b, 0x8300) || b.length < 49 || b[21] !== query[21] || b[23] !== query[23]) return null;
  const r = b.subarray(24);
  if (
    r[0] !== 1 ||
    r[1] !== r.length - 1 ||
    r[22] !== r.length - 25 ||
    r[14] !== query[38] ||
    r[19] !== query[43]! + 1 ||
    r.readUInt16BE(20) !== query.readUInt16BE(44) ||
    !r.subarray(2, 8).equals(controller) ||
    !r.subarray(8, 14).equals(query.subarray(26, 32)) ||
    sum(r.subarray(0, -2)) !== r.readUInt16BE(r.length - 2)
  )
    return null;
  if (r[15] !== 0) throw new Error('设备没有确认操作，请检查 RDM 支持情况');
  return r.subarray(23, -2);
}
function send(s: Socket, b: Buffer, host: string) {
  return new Promise<void>((resolve, reject) => s.send(b, 6454, host, (e) => (e ? reject(e) : resolve())));
}
async function query(s: Socket, host: string, b: Buffer) {
  return new Promise<Buffer>((resolve, reject) => {
    function finish(error?: unknown, data?: Buffer) {
      clearTimeout(timer);
      s.off('message', read);
      if (data) resolve(data);
      else reject(error instanceof Error ? error : new Error(String(error)));
    }
    function read(packet: Buffer, r: { address: string }) {
      if (r.address !== host) return;
      try {
        const data = rdmResult(packet, b);
        if (data) finish(null, data);
      } catch (e) {
        finish(e);
      }
    }
    const timer = setTimeout(() => finish(new Error('没有收到灯具的确认，请重新扫描')), 1500);
    s.on('message', read);
    void send(s, b, host).catch(finish);
  });
}
function broadcasts() {
  const hosts = new Set<string>();
  for (const network of Object.values(networkInterfaces()))
    for (const n of network ?? []) {
      if (n.family !== 'IPv4' || n.internal || n.netmask === '255.255.255.255' || n.netmask === '255.255.255.254') continue;
      const mask = n.netmask.split('.');
      hosts.add(
        n.address
          .split('.')
          .map((v, i) => Number(v) | (255 - Number(mask[i])))
          .join('.')
      );
    }
  return hosts;
}
async function inventory(s: Socket, host: string, net: number, check: () => void): Promise<DeskNodes> {
  const ids = new Set<string>();
  let total = 0;
  const read = (b: Buffer, r: { address: string }) => {
    if (r.address !== host || !matches(b, 0x8100) || b.length < 28 || b[21] !== net >> 8 || b[22] !== 0 || b[23] !== (net & 255))
      return;
    if (b.length < 28 + b[27]! * 6) return;
    total = b.readUInt16BE(24);
    for (let i = 0; i < b[27]! && ids.size < 512; i++) ids.add(b.subarray(28 + i * 6, 34 + i * 6).toString('hex'));
  };
  const b = header(0x8000, 56);
  b[21] = net >> 8;
  b[23] = 1;
  b[24] = net & 255;
  s.on('message', read);
  await send(s, b, host);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  s.off('message', read);
  if (!ids.size || ids.size !== total) throw new Error('没有收到完整的 RDM 灯具表，请检查节点和域');
  const result: DeskNodes = [];
  for (const uid of ids) {
    check();
    const data = await query(s, host, artRdm(net, uid, 0x60));
    if (data.length !== 19) throw new Error(uid + ' 的设备信息不完整');
    const address = data.readUInt16BE(14),
      footprint = data.readUInt16BE(10);
    if (footprint && address >= 1 && address <= 512) result.push({ host, name: uid, uid, address, footprint });
  }
  return result;
}
export async function deskNodes(value: unknown, check: () => void): Promise<DeskNodes> {
  const req = deskNodeRequestSchema.parse(value);
  check();
  const s = createSocket('udp4');
  try {
    await new Promise<void>((resolve, reject) => {
      s.once('error', reject);
      s.bind(6454, () => {
        s.off('error', reject);
        resolve();
      });
    });
    let fault: Error | undefined;
    s.on('error', (error) => {
      fault = error;
    });
    check();
    if (req.kind === 'discover') {
      const nodes = new Map<string, DeskNodes[number]>();
      s.setBroadcast(true);
      s.on('message', (b, r) => {
        if (matches(b, 0x2100) && b.length >= 44)
          nodes.set(r.address, { host: r.address, name: b.subarray(26, 44).toString().split('\0')[0] || r.address });
      });
      const poll = header(0x2000, 14);
      poll[13] = 0x10;
      for (const ip of broadcasts()) await send(s, poll, ip);
      await new Promise((resolve) => setTimeout(resolve, 1600));
      if (fault) throw fault;
      return [...nodes.values()];
    }
    const { host, net } = req;
    checkDeskHost(host);
    const devices = await inventory(s, host, net, check);
    if (fault) throw fault;
    if (req.kind === 'scan') return devices;
    const edits = new Map(req.changes.map((c) => [c.uid, c.address]));
    if (edits.size !== req.changes.length || [...edits.keys()].some((id) => !devices.some((d) => d.uid === id)))
      throw new Error('灯具表变了，请重新扫描');
    for (const change of req.changes) {
      const lamp = devices.find(d => d.uid === change.uid);
      if (lamp?.address !== change.from || lamp.footprint !== change.footprint)
        throw new Error('灯具首地址或占用的地址数变了，请重新扫描');
    }
    const used = new Set<number>();
    for (const d of devices) {
      const address = edits.get(d.uid!) ?? d.address!;
      for (let i = 0; i < d.footprint!; i++) {
        if (address + i > 512 || used.has(address + i)) throw new Error('灯具地址重叠或超出 512，请重新分配');
        used.add(address + i);
      }
    }
    // Plan the whole sequence first. A failure must never leave two fixtures sharing an address.
    const pending = new Map(req.changes.map(c => [c.uid, c]));
    const sequence: typeof req.changes = [];
    while (pending.size) {
      const available = [...pending.values()].find(c => !req.changes.some(other =>
        other.uid !== c.uid && pending.has(other.uid) &&
        c.address < other.from + other.footprint && other.from < c.address + c.footprint
      ));
      if (!available) throw new Error('地址互相占用，请先腾空一段地址，再重新扫描和编址');
      pending.delete(available.uid);
      sequence.push(available);
    }
    let confirmed = 0;
    for (const { uid, address } of sequence) {
      try {
        check();
        await query(s, host, artRdm(net, uid, 0xf0, address));
        const reply = await query(s, host, artRdm(net, uid, 0xf0));
        if (reply.length !== 2 || reply.readUInt16BE(0) !== address) throw new Error('读到的地址与设定不同');
        devices.find((d) => d.uid === uid)!.address = address;
        confirmed++;
      } catch (error) {
        throw new Error('已确认 ' + confirmed + ' 台，停在 ' + uid + '。' + String(error));
      }
    }
    return devices;
  } finally {
    s.close();
  }
}
