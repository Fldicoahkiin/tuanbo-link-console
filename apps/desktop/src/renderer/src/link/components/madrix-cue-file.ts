import type { MtcFrameRate } from '@tb/schema';

const defaultColumns = 'CUE;DESCRIPTION;DATE;TIMECODE;DURATION;FOLLOW CUE;STORAGE;PLACE;FADETYPE;FADETIME;R;G;B;W;GROUP PRESET';
const frameRates = { '24': 0, '25': 1, '29.97df': 2, '30': 3 };
export const cueFields = [
  ['DESCRIPTION', '名称'], ['TIMECODE', '时间码（毫秒）'], ['DURATION', '时长（毫秒）'],
  ['STORAGE', '素材库编号'], ['PLACE', '素材位置']
] as const;
export type MadrixField = typeof cueFields[number][0];

function parseRow(text: string): string[] {
  const result: string[] = [];
  const field = /("(?:[^"]|"")*"|[^";\r\n]*)(;|$)/gy;
  text = text.replace(/\r?\n$/, '');
  for (;;) {
    const match = field.exec(text);
    if (!match) throw new Error('Cue List 的分隔符或引号不完整');
    const value = match[1]!;
    result.push(value.startsWith('"') ? value.slice(1, -1).replace(/""/g, '"') : value);
    if (match[2] !== ';') return result;
  }
}

function csvRow(values: readonly string[]): string {
  return values.map(value => /[";\r\n]/.test(value) ? '"' + value.replace(/"/g, '""') + '"' : value).join(';') + '\r\n';
}

function validate(field: MadrixField, value: string): void {
  if (field === 'DESCRIPTION') return;
  const minimum = field === 'TIMECODE' ? -1 : 0;
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < minimum
    || (field === 'TIMECODE' && Number(value) >= 86_400_000)) throw new Error('请填写有效的' + cueFields.find(([name]) => name === field)![1]);
}

async function decode(blob: Blob): Promise<string> {
  return new TextDecoder('utf-8', { fatal: true }).decode(await blob.arrayBuffer());
}

/** Offsets reference the original UTF-8 file. Only edited rows live as strings;
 * export uses Blob slices for unchanged ranges, including vendor-specific columns. */
export class MadrixCueFile {
  private readonly edits = new Map<number, string[]>();
  private readonly added: string[][] = [];
  private constructor(private readonly file: Blob, private readonly offsets: number[], readonly columns: string[], private readonly endsWithLf: boolean) {}

  static async open(file: Blob): Promise<MadrixCueFile> {
    const offsets = [0];
    let quoted = false;
    for (let at = 0; at < file.size; at += 256 * 1024) {
      const bytes = new Uint8Array(await file.slice(at, at + 256 * 1024).arrayBuffer());
      for (let i = 0; i < bytes.length; i++) {
        if (bytes[i] === 34) quoted = !quoted;
        else if (!quoted && bytes[i] === 10) offsets.push(at + i + 1);
      }
    }
    if (quoted) throw new Error('Cue List 末尾的引号不完整');
    const endsWithLf = offsets.at(-1) === file.size;
    if (!endsWithLf) offsets.push(file.size);
    if (offsets.length < 5) throw new Error('请选择 MADRIX 5 导出的 Cue List CSV');
    const headers = await Promise.all(offsets.slice(0, 4).map(async (start, i) => parseRow(await decode(file.slice(start, offsets[i + 1])))));
    const columns = headers[3]!;
    if (headers[0]!.slice(0, 4).join(';') !== 'MADRIX;CSV;CUELIST;FILE' || headers[1]![0] !== 'VERSION'
      || headers[2]![0] !== 'TIMECODE FORMAT' || !columns.includes('CUE') || cueFields.some(([key]) => !columns.includes(key))
      || new Set(columns.filter(Boolean)).size !== columns.filter(Boolean).length) throw new Error('请选择 MADRIX 5 导出的 Cue List CSV');
    return new MadrixCueFile(file, offsets.slice(4), columns, endsWithLf);
  }

  static create(rate: MtcFrameRate): Promise<MadrixCueFile> {
    return this.open(new Blob(['MADRIX;CSV;CUELIST;FILE;;;;;;;;;;;;\r\nVERSION;50593792;;;;;;;;;;;;;;\r\nTIMECODE FORMAT;' +
      frameRates[rate] + ';TIMECODE SOURCE;2;;;;;;;;;;;;\r\n' + defaultColumns + '\r\n']));
  }

  private get originalCount(): number { return this.offsets.length - 1; }
  get count(): number { return this.originalCount + this.added.length; }
  async row(index: number): Promise<string[]> {
    if (!Number.isInteger(index) || index < 0 || index >= this.count) throw new Error('找不到所选灯效');
    const changed = this.edits.get(index) ?? this.added[index - this.originalCount];
    if (changed) return [...changed];
    const row = parseRow(await decode(this.file.slice(this.offsets[index], this.offsets[index + 1])));
    if (row.length < this.columns.filter(Boolean).length) throw new Error('灯效缺少列，请核对原文件');
    return row;
  }

  async change(index: number, values: Record<MadrixField, string>): Promise<void> {
    const row = await this.row(index);
    for (const [key] of cueFields) { validate(key, values[key]); row[this.columns.indexOf(key)] = values[key]; }
    if (index < this.originalCount) this.edits.set(index, row);
    else this.added[index - this.originalCount] = row;
  }

  async append(timeMs: number): Promise<void> {
    validate('TIMECODE', String(timeMs));
    const lastId = this.count ? Number((await this.row(this.count - 1))[this.columns.indexOf('CUE')]) : 0;
    if (!Number.isSafeInteger(lastId) || lastId < 0) throw new Error('末行 Cue 编号无效');
    const defaults: Record<string, string> = { CUE: String(lastId + 1), DESCRIPTION: '灯箱', DATE: 'Daily', TIMECODE: String(timeMs),
      DURATION: '1000', 'FOLLOW CUE': '0', STORAGE: '0', PLACE: '0', FADETYPE: '1', FADETIME: '0.00', R: '0', G: '0', B: '0', W: '0', 'GROUP PRESET': '0' };
    this.added.push(this.columns.map(key => defaults[key] ?? ''));
  }

  export(): Blob {
    const parts: BlobPart[] = [];
    let start = 0;
    for (const [index, row] of [...this.edits].sort(([a], [b]) => a - b)) {
      parts.push(this.file.slice(start, this.offsets[index]), csvRow(row));
      start = this.offsets[index + 1]!;
    }
    parts.push(this.file.slice(start));
    if (this.added.length && !this.endsWithLf && start < this.file.size) parts.push('\r\n');
    for (const row of this.added) parts.push(csvRow(row));
    return new Blob(parts, { type: 'text/csv;charset=utf-8' });
  }
}
