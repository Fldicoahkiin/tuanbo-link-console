import { createSocket } from 'node:dgram';
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { phosphorColumnSchema } from '@tb/schema';

const port = z.number().int().min(1).max(65535);
const linkSchema = z.object({ osc_port: port, query_port: port });
const hostSchema = z.object({ NAME: z.literal('Phosphor'), OSC_TRANSPORT: z.literal('UDP'), OSC_PORT: port });
const columnTree = z.object({ FULL_PATH: z.literal('/phosphor/column'), CONTENTS: z.record(z.string(),
  z.object({ FULL_PATH: z.string(), ACCESS: z.number(), TYPE: z.string() })) });
const clipsTree = z.object({ FULL_PATH: z.literal('/phosphor/layer'), CONTENTS: z.record(z.string(), z.object({
  CONTENTS: z.object({ clip: z.object({ CONTENTS: z.record(z.string(), z.object({ FULL_PATH: z.string(), ACCESS: z.number() })) }).optional() })
})) });
const address = (column: number) => '/phosphor/column/' + column;

async function query(port: number, path: string): Promise<unknown> {
  const response = await fetch('http://127.0.0.1:' + port + path, { signal: AbortSignal.timeout(1500), redirect: 'error' });
  if (response.status === 404 && path === '/phosphor/layer') return { FULL_PATH: path, CONTENTS: {} };
  if (!response.ok) throw new Error('Phosphor 控制接口返回 ' + response.status);
  return response.json();
}

export class PhosphorColumns {
  private queue: Promise<void> = Promise.resolve();
  constructor(private readonly linkFile: string) {}

  private async readLink() {
    return linkSchema.parse(JSON.parse(await readFile(this.linkFile, 'utf8')));
  }

  private async confirmHost(link: z.infer<typeof linkSchema>) {
    const host = hostSchema.parse(await query(link.query_port, '/?HOST_INFO'));
    if (host.OSC_PORT !== link.osc_port) throw new Error('控制端口与当前打开的 Phosphor 不一致');
  }

  private async matrix() {
    const link = await this.readLink();
    const [, columns, layers] = await Promise.all([this.confirmHost(link), query(link.query_port, '/phosphor/column'), query(link.query_port, '/phosphor/layer')]);
    return [link, columns, layers] as const;
  }

  async inspect(): Promise<{ columns: number[]; slots: { layer: string; column: number }[]; port: number }> {
    try {
      const [link, tree, layers] = await this.matrix();
      const slots = Object.entries(clipsTree.parse(layers).CONTENTS).flatMap(([layer, node]) =>
        Object.entries(node.CONTENTS.clip?.CONTENTS ?? {}).filter(([slot, clip]) =>
          clip.FULL_PATH === '/phosphor/layer/' + layer + '/clip/' + slot && (clip.ACCESS & 2)).map(([slot]) => ({ layer, column: Number(slot) })));
      const populated = new Set(slots.map(slot => slot.column));
      const columns = Object.entries(columnTree.parse(tree).CONTENTS).flatMap(([key, node]) => {
        const col = phosphorColumnSchema.safeParse(Number(key));
        return col.success && populated.has(col.data) && node.FULL_PATH === address(col.data) && node.TYPE === 'f' && (node.ACCESS & 2) ? [col.data] : [];
      }).sort((a, b) => a - b);
      return { slots, columns, port: link.osc_port };
    } catch (cause) {
      throw new Error('无法读取 Phosphor 矩阵。请打开左侧 VJ，在 Phosphor 的 MIDI / OSC 面板启用 OSC。', { cause });
    }
  }

  trigger(column: number, current: () => boolean, layer?: string): Promise<void> {
    const work = this.queue.then(async () => {
      if (!current()) return;
      const endpoint = await this.inspect();
      if (!current()) return;
      if (!endpoint.columns.includes(column)) throw new Error('当前 Phosphor 矩阵的第 ' + column + ' 列没有可触发的片段。');
      if (layer && !endpoint.slots.some(slot => slot.layer === layer && slot.column === column))
        throw new Error('当前 Phosphor 工程里找不到这个片段。');
      await sendPress(layer ? '/phosphor/layer/' + layer + '/clip/' + column : address(column), endpoint.port);
    });
    this.queue = work.catch(() => undefined); // The caller logs the failure. The next Cue still gets its turn.
    return work;
  }
}

async function sendPress(path: string, port: number): Promise<void> {
  const bytes = Math.ceil((Buffer.byteLength(path) + 1) / 4) * 4;
  const packet = Buffer.alloc(bytes + 8);
  packet.write(path);
  packet.write(',f', bytes);
  packet.writeFloatBE(1, bytes + 4);
  const socket = createSocket('udp4');
  try {
    await new Promise<void>((resolve, reject) => socket.send(packet, port, '127.0.0.1', error => error ? reject(error) : resolve()));
  } finally { socket.close(); }
}
