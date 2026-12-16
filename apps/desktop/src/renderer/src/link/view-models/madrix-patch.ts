import { groupPixel, pixelStageSchema, type PixelGroup, type PixelStage } from '@tb/schema';

type Options = { origin: 0 | 1; rgb: PixelGroup['channels']; rgbw: PixelGroup['channels']; firstUniverse: number; port: number };
export const madrixPatchDefaults: Options = { origin: 0, rgb: 'RGB', rgbw: 'RGBW', firstUniverse: 1, port: 1 };

function csvRecords(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, closed = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === undefined) throw new Error('配灯清单末尾的引号不完整');
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (c === delimiter || c === '\n' || c === '\r' || c === undefined) {
      row.push(field.trim()); field = ''; closed = false;
      if (c !== delimiter) {
        if (row.some(Boolean)) rows.push(row);
        row = [];
        if (c === '\r' && text[i + 1] === '\n') i++;
      }
    } else if (c === '"' && !field && !closed) quoted = true;
    else if (closed || c === '"') throw new Error('请检查配灯清单第 ' + (rows.length + 1) + ' 行的引号');
    else field += c;
  }
  return rows;
}

type Fixture = { label: string; group: PixelGroup };

function extendStrip(strip: PixelGroup, point: PixelGroup): boolean {
  if (strip.channels !== point.channels) return false;
  const count = strip.width * strip.height;
  const next = groupPixel(strip, count);
  if (next.universe !== point.universe || next.channel !== point.channel) return false;
  const tail = groupPixel(strip, count - 1);
  const dx = point.x - tail.x, dy = point.y - tail.y;
  if (Math.abs(dx) + Math.abs(dy) !== 1) return false;
  const vertical = dy !== 0, backwards = dx + dy < 0;
  if (count > 1 && (vertical !== (strip.layout === 'columns') || backwards !== strip.reverse)) return false;
  strip.layout = vertical ? 'columns' : 'rows';
  strip.reverse = backwards;
  strip.x = Math.min(strip.x, point.x); strip.y = Math.min(strip.y, point.y);
  if (vertical) strip.height++; else strip.width++;
  return true;
}

/** MADRIX Patch Editor > Export Fixture List > Export To CSV. Fixture CSV contains no node IP or colour order. */
export function importMadrixPatch(text: string, options: Options): PixelStage {
  const data = text.replace(/^\uFEFF/, '');
  const header = data.split(/[\r\n]/, 1)[0] ?? '';
  const separator = [';', ',', '\t'].find(d => header.toLowerCase().split(d).some(col => col.replaceAll('"', '').trim() === 'position x'));
  if (!separator) throw new Error('请选择 MADRIX Patch Editor 导出的 Fixture List CSV');
  const rows = csvRecords(data, separator);
  const columns = rows.shift()!.map(key => key.toLowerCase());
  const required = ['identifier', 'type', 'mode', 'channel count', 'universe', 'channel', 'position x', 'position y', 'position z'];
  for (const key of required) if (!columns.includes(key)) throw new Error('配灯清单缺少 ' + key);
  if (!rows.length || rows.length > 262144) throw new Error('配灯清单需要 1 至 262144 颗灯');
  const fixtures: Fixture[] = [];
  const identifiers = new Set<string>();
  let width = 0, height = 0;
  for (const [i, row] of rows.entries()) {
    const read = (key: string) => row[columns.indexOf(key)] ?? '';
    const error = (reason: string) => new Error('配灯清单第 ' + (i + 2) + ' 行：' + reason);
    const identifier = read('identifier');
    if (!identifier || identifiers.has(identifier)) throw error('灯具编号为空或重复');
    identifiers.add(identifier);
    const integer = (key: string) => {
      if (!/^\d+$/.test(read(key))) throw error('请核对 ' + key);
      return Number(read(key));
    };
    const x = integer('position x') - options.origin, y = integer('position y') - options.origin;
    if (x < 0 || y < 0 || x >= 512 || y >= 512 || integer('position z') !== options.origin) throw error('请核对坐标起点和二维舞台尺寸');
    const count = integer('channel count');
    if (read('type').toUpperCase() !== 'DMX' || !/^1\s*pixel$/i.test(read('mode')) || (count !== 3 && count !== 4)) {
      throw error('此灯型需要单独配灯，目前可导入每颗灯占 3 或 4 个 DMX 地址的单像素 DMX 灯');
    }
    const channels = count === 3 ? options.rgb : options.rgbw;
    const universe = integer('universe') - options.firstUniverse + 1, channel = integer('channel');
    if (universe < 1 || channel < 1 || channel + count > 513 || channels.length !== count) throw error('域、DMX 起始地址或颜色顺序不匹配');
    const label = read('groups') || read('fixture') || '灯条';
    fixtures.push({ label, group: { id: 'madrix-' + options.port + '-' + identifier, name: (read('groups') || read('display name') || label).slice(0, 80),
      x, y, width: 1, height: 1, port: options.port, universe, channel, channels, layout: 'rows', reverse: false } });
    width = Math.max(width, x + 1); height = Math.max(height, y + 1);
  }
  fixtures.sort((a, b) => a.group.universe - b.group.universe || a.group.channel - b.group.channel);
  const groups: PixelGroup[] = [];
  let previousLabel: string | undefined;
  for (const { label, group } of fixtures) {
    const strip = groups.at(-1);
    if (!strip || previousLabel !== label || !extendStrip(strip, group)) groups.push(group);
    previousLabel = label;
  }
  const result = pixelStageSchema.safeParse({ width, height, groups });
  if (!result.success) throw new Error('配灯清单未应用。' + result.error.issues[0]?.message);
  return result.data;
}
