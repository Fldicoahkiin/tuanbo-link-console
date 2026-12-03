import { SaxesParser } from 'saxes';

export type LampColor = { r: number; g: number; b: number; w?: number };
type Entry = { effect: string; start: number; end: number; color: LampColor };
const channels = ['r', 'g', 'b', 'w'] as const;
const encoder = new TextEncoder();

function validChannel(n: number): boolean { return Number.isInteger(n) && n >= 0 && n <= 255; }

/** The original XML, including macros, encoded resources and unknown attributes, is kept in
 * a Blob. Only known RGB(W) attributes on the selected layer's color element are replaced. */
export class MadrixStorageFile {
  private readonly edits = new Map<number, LampColor>();
  private constructor(private readonly xml: Blob, private readonly compressed: boolean, private readonly entries: Entry[]) {}
  get count(): number { return this.entries.length; }
  color(index: number): { effect: string; color: LampColor } {
    const entry = this.entries[index];
    if (!entry) throw new Error('找不到所选灯色');
    return { effect: entry.effect, color: { ...(this.edits.get(index) ?? entry.color) } };
  }
  change(index: number, color: LampColor): void {
    const original = this.color(index).color;
    for (const key of channels) {
      if ((original[key] === undefined) !== (color[key] === undefined) || (color[key] !== undefined && !validChannel(color[key]))) {
        throw new Error('灯色分量必须是 0 到 255 的整数');
      }
    }
    this.edits.set(index, { ...color });
  }

  static async open(source: Blob, compressed: boolean): Promise<MadrixStorageFile> {
    const xml = compressed ? await new Response(source.stream().pipeThrough(new DecompressionStream('gzip'))).blob() : source;
    const parser = new SaxesParser();
    const path: string[] = [], entries: Entry[] = [];
    let effect = '', root = '', text = '', chars = 0, bytes = 0, previousOpen = -1;
    let mappedChar = 0, mappedByte = 0;
    function byteAt(index: number): number {
      if (index < mappedChar) return bytes + encoder.encode(text.slice(0, index)).length;
      mappedByte += encoder.encode(text.slice(mappedChar, index)).length;
      mappedChar = index; return mappedByte;
    }
    parser.on('doctype', () => { throw new Error('灯箱素材包含不支持的 XML 文档类型'); });
    parser.on('xmldecl', decl => {
      if (decl.encoding && !/^utf-?8$/i.test(decl.encoding)) throw new Error('请用 UTF-8 格式导出灯箱素材');
    });
    parser.on('opentag', tag => {
      const parent = path.at(-1); path.push(tag.name);
      if (path.length === 1) {
        root = tag.name;
        if (root !== 'madrix_storage_place') throw new Error('请选择 MADRIX 的单个灯效素材');
      }
      const a = tag.attributes;
      if (path.length === 3 && parent === 'place' && tag.name === 'effect') effect = a.info || '效果层';
      if (tag.name !== 'color' || path[1] !== 'place' || path[2] !== 'effect' || path[3] !== 'facade' || path[4] !== 'renderer'
        || (parent !== 'color_list' && parent !== 'effect_feature_base_color')) return;
      const color: LampColor = { r: Number(a.r), g: Number(a.g), b: Number(a.b), ...(a.w === undefined ? {} : { w: Number(a.w) }) };
      if (!channels.every(key => color[key] === undefined || (a[key] !== '' && validChannel(color[key])))) return;
      const end = parser.position - chars, begin = text.lastIndexOf('<', end - 1);
      const start = begin < 0 ? previousOpen : byteAt(begin);
      if (start < 0 || end < 1 || end > text.length) throw new Error('无法定位灯色在素材中的位置');
      entries.push({ effect, start, end: byteAt(end), color });
    });
    parser.on('closetag', () => { path.pop(); });
    const reader = xml.stream().pipeThrough(new TextDecoderStream('utf-8', { fatal: true, ignoreBOM: true })).getReader();
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        text = chunk.value; mappedChar = 0; mappedByte = bytes;
        parser.write(text);
        const last = text.lastIndexOf('<'); if (last >= 0) previousOpen = byteAt(last);
        bytes = byteAt(text.length); chars += text.length;
      }
      parser.close();
    } finally { await reader.cancel(); reader.releaseLock(); }
    if (!root) throw new Error('灯箱素材为空');
    return new MadrixStorageFile(xml, compressed, entries);
  }

  async export(): Promise<Blob> {
    let start = 0;
    const parts: BlobPart[] = [];
    for (const [index, color] of [...this.edits].sort(([a], [b]) => a - b)) {
      const entry = this.entries[index]!;
      const tag = await this.xml.slice(entry.start, entry.end).text();
      if (!/^<color[\s/>]/.test(tag) || !tag.endsWith('>')) throw new Error('灯色位置无法核对，请重新打开素材');
      const updated = tag.replace(/([\w:.-]+)(\s*=\s*)(["'])([\s\S]*?)\3/g, (original: string, key: string, equals: string, quote: string) => {
        const channel = channels.find(name => name === key);
        return channel && color[channel] !== undefined ? key + equals + quote + color[channel] + quote : original;
      });
      parts.push(this.xml.slice(start, entry.start), updated); start = entry.end;
    }
    parts.push(this.xml.slice(start));
    const xml = new Blob(parts, { type: 'application/xml' });
    return this.compressed ? new Response(xml.stream().pipeThrough(new CompressionStream('gzip'))).blob() : xml;
  }
}
