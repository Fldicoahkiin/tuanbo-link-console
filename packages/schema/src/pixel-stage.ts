import { z } from 'zod';

export const pixelChannelOrders = ['RGB', 'RBG', 'GRB', 'GBR', 'BRG', 'BGR', 'RGBW', 'RGWB', 'RBGW', 'RBWG', 'RWGB', 'RWBG', 'GRBW', 'GRWB', 'GBRW', 'GBWR', 'GWRB', 'GWBR', 'BRGW', 'BRWG', 'BGRW', 'BGWR', 'BWRG', 'BWGR', 'WRGB', 'WRBG', 'WGRB', 'WGBR', 'WBRG', 'WBGR'] as const;
const size = z.number().int().min(1).max(512);
export const pixelGroupSchema = z.object({
  id: z.string().min(1).max(128), name: z.string().trim().min(1).max(80),
  x: z.number().int().min(0).max(511), y: z.number().int().min(0).max(511),
  width: size, height: size, layout: z.enum(['rows', 'snakeRows', 'columns', 'snakeColumns']),
  reverse: z.boolean(), port: z.number().int().min(1).max(256),
  universe: z.number().int().min(1).max(63999), channel: size, channels: z.enum(pixelChannelOrders)
}).strict();
export type PixelGroup = z.infer<typeof pixelGroupSchema>;

/** A physically wired LED occupies consecutive slots in a single universe. */
export function groupPixel(group: PixelGroup, i: number) {
  const columns = group.layout === 'columns' || group.layout === 'snakeColumns';
  const snake = group.layout === 'snakeRows' || group.layout === 'snakeColumns';
  const index = group.reverse ? group.width * group.height - 1 - i : i;
  const span = columns ? group.height : group.width, line = Math.floor(index / span);
  const pos = snake && line % 2 ? span - 1 - index % span : index % span;
  const stride = group.channels.length, first = Math.floor((513 - group.channel) / stride);
  const per = Math.floor(512 / stride), rest = i - first;
  return { x: group.x + (columns ? line : pos), y: group.y + (columns ? pos : line),
    universe: rest < 0 ? group.universe : group.universe + 1 + Math.floor(rest / per),
    channel: rest < 0 ? group.channel + i * stride : 1 + (rest % per) * stride };
}

export const pixelStageSchema = z.object({
  width: size, height: size, groups: z.array(pixelGroupSchema).min(1).max(512)
}).strict().superRefine((stage, ctx) => {
  const occupied = new Uint8Array(stage.width * stage.height);
  const addresses = new Map<number, Uint8Array>(), ids = new Set<string>();
  for (const [index, group] of stage.groups.entries()) {
    const report = (message: string) => ctx.addIssue({ code: 'custom', path: ['groups', index], message: group.name + '：' + message });
    if (ids.has(group.id)) { report('灯组编号重复'); return; }
    ids.add(group.id);
    if (group.x + group.width > stage.width || group.y + group.height > stage.height) { report('灯组超出舞台，请调整位置或尺寸'); return; }
    if (group.channel + group.channels.length - 1 > 512) { report('从这个地址开始，域中剩余的位置放不下一颗灯'); return; }
    for (let i = 0; i < group.width * group.height; i++) {
      const point = groupPixel(group, i), at = point.y * stage.width + point.x;
      if (occupied[at]) { report('与其他灯组的位置重叠'); return; }
      occupied[at] = 1;
      if (point.universe > 63999) { report('接线超过可用域'); return; }
      const key = group.port * 65536 + point.universe;
      let slots = addresses.get(key);
      if (!slots) { slots = new Uint8Array(512); addresses.set(key, slots); }
      for (let c = 0; c < group.channels.length; c++) {
        const slot = point.channel + c - 1;
        if (slots[slot]) { report('端口 ' + group.port + ' 的域 ' + point.universe + ' 通道 ' + (slot + 1) + ' 已被占用'); return; }
        slots[slot] = 1;
      }
    }
  }
});
export type PixelStage = z.infer<typeof pixelStageSchema>;
