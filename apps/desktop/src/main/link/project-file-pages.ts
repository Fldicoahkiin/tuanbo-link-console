import type { FileHandle } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { linkProjectSchema, rundownItemSchema, validateLinkProjectRelations, type LinkProject, type RundownItem } from '@tb/schema';
import { parseChunked } from '@discoveryjs/json-ext';

const pageRecords = 512;
export type TimelineField = 'visualLayers' | 'referenceMediaClips' | 'cues';
type Location = { song: number; field: TimelineField };
export type TimelineFilePage = Location & { start: number; end: number; count: number };
type DelimitedPage = Location & { start: number; end: number; final: boolean; afterComma: boolean };

function timelineField(key: string): key is TimelineField {
  return key === 'visualLayers' || key === 'referenceMediaClips' || key === 'cues';
}

/** JSON structural characters are single-byte ASCII in UTF-8. The scanner locates ranges only.
 * JSON.parse validates every group of records; parseChunked validates everything surrounding them. */
class TimelineRanges {
  private depth = 0;
  private quoted = false;
  private escaped = false;
  private keyBytes: number[] | null = null;
  private key = '';
  private previous = 0;
  private rundown = false;
  private song = -1;
  private readonly seenFields = new Set<TimelineField>();
  private seenRundown = false;
  private active: Location | null = null;
  private pageStart = 0;
  private separators = 0;
  private afterComma = false;
  private offset = 0;

  scan(bytes: Buffer, shell: Buffer[], pages: DelimitedPage[]): void {
    let keepFrom = this.active ? -1 : 0;
    for (let i = 0; i < bytes.length; i++) {
      const c = bytes[i]!;
      if (this.quoted) {
        if (this.keyBytes) {
          if (this.keyBytes.length < 128) this.keyBytes.push(c);
          else this.keyBytes = null;
        }
        if (this.escaped) this.escaped = false;
        else if (c === 92) this.escaped = true;
        else if (c === 34) {
          this.quoted = false;
          if (this.keyBytes) this.key = JSON.parse(Buffer.from(this.keyBytes).toString('utf8')) as string;
          this.keyBytes = null;
          this.previous = c;
        }
        continue;
      }
      if (c === 32 || c === 9 || c === 13 || c === 10) continue;
      if (c === 34) {
        this.quoted = true;
        if (!this.active && (this.depth === 1 || this.depth === 3) && (this.previous === 123 || this.previous === 44)) {
          this.keyBytes = [c]; this.key = '';
        }
      } else if (c === 91 || c === 123) {
        if (c === 91 && this.previous === 58) {
          if (this.depth === 1 && this.key === 'rundown') {
            if (this.seenRundown) throw new SyntaxError('工程有重复的节目单');
            this.rundown = true; this.seenRundown = true; this.song = -1;
          }
          if (this.depth === 3 && this.rundown && timelineField(this.key)) {
            if (this.seenFields.has(this.key)) throw new SyntaxError('同一节目有重复的时间线字段');
            this.seenFields.add(this.key);
            this.active = { song: this.song, field: this.key };
            shell.push(Buffer.from(bytes.subarray(keepFrom, i + 1)));
            keepFrom = -1; this.pageStart = this.offset + i + 1; this.separators = 0; this.afterComma = false;
          }
        }
        if (this.rundown && this.depth === 2 && c === 123) { this.song++; this.seenFields.clear(); }
        this.depth++;
      } else if (c === 93 || c === 125) {
        if (this.active && this.depth === 4 && c === 93) {
          pages.push({ ...this.active, start: this.pageStart, end: this.offset + i, final: true, afterComma: this.afterComma });
          this.active = null; keepFrom = i;
        }
        if (this.rundown && this.depth === 2 && c === 93) this.rundown = false;
        this.depth--;
      } else if (c === 44 && this.active && this.depth === 4 && ++this.separators === pageRecords) {
        pages.push({ ...this.active, start: this.pageStart, end: this.offset + i, final: false, afterComma: this.afterComma });
        this.pageStart = this.offset + i + 1; this.separators = 0; this.afterComma = true;
      }
      this.previous = c;
    }
    if (keepFrom >= 0 && keepFrom < bytes.length) shell.push(Buffer.from(bytes.subarray(keepFrom)));
    this.offset += bytes.length;
  }

  finish(): void {
    if (this.active || this.depth || this.quoted) throw new SyntaxError('工程末尾不完整');
  }
}

export async function readTimelineFilePage(file: FileHandle, page: Pick<TimelineFilePage, 'start' | 'end'>): Promise<unknown[]> {
  const bytes = Buffer.allocUnsafe(page.end - page.start);
  let filled = 0;
  while (filled < bytes.length) {
    const { bytesRead } = await file.read(bytes, filled, bytes.length - filled, page.start + filled);
    if (!bytesRead) throw new Error('读取过程中工程文件长度发生变化');
    filled += bytesRead;
  }
  const values: unknown = JSON.parse('[' + bytes.toString('utf8') + ']');
  if (!Array.isArray(values)) throw new SyntaxError('时间线内容无效');
  return values as unknown[];
}

/** The returned shell deliberately has empty timeline arrays. It is metadata for disk operations only,
 * never a LinkProject to hand to a player or write over the document. */
export async function indexProjectFile(file: FileHandle, visit?: (page: TimelineFilePage, rows: unknown[]) => void): Promise<unknown> {
  const shell: Buffer[] = [], ranges = new TimelineRanges();
  for await (const raw of file.createReadStream({ start: 0, autoClose: false, highWaterMark: 512 * 1024 })) {
    if (!Buffer.isBuffer(raw)) throw new Error('工程文件读取出错');
    const pages: DelimitedPage[] = [];
    ranges.scan(raw, shell, pages);
    for (const page of pages) {
      const rows = await readTimelineFilePage(file, page);
      if ((!page.final && rows.length !== pageRecords) || (!rows.length && page.afterComma)) throw new SyntaxError('时间线分隔符无效');
      if (rows.length) visit?.({ song: page.song, field: page.field, start: page.start, end: page.end, count: rows.length }, rows);
    }
  }
  ranges.finish();
  return parseChunked(shell);
}

const shellSchema = z.object(linkProjectSchema.shape);
type SongArrays = Pick<RundownItem, TimelineField>;

/** Only normalized records are retained. The transient source rows and the Zod clone
 * coexist for one page. Cross-page references and duplicate IDs are checked at the end. */
export async function readPagedProject(file: FileHandle): Promise<{ project: LinkProject; upgraded: boolean }> {
  const songs = new Map<number, SongArrays>();
  let upgraded = false;
  const shell = await indexProjectFile(file, (page, rows) => {
    let song = songs.get(page.song);
    if (!song) { song = { cues: [], referenceMediaClips: [], visualLayers: [] }; songs.set(page.song, song); }
    function append<T>(parsed: T[], array: T[]): void {
      if (!upgraded && !isDeepStrictEqual(rows, parsed)) upgraded = true;
      for (const row of parsed) array.push(row);
    }
    switch (page.field) {
      case 'cues': append(rundownItemSchema.shape.cues.parse(rows), song.cues); break;
      case 'visualLayers': append(rundownItemSchema.shape.visualLayers.parse(rows), song.visualLayers); break;
      case 'referenceMediaClips': append(rundownItemSchema.shape.referenceMediaClips.parse(rows), song.referenceMediaClips); break;
    }
  });
  const project = shellSchema.parse(shell);
  upgraded ||= !isDeepStrictEqual(shell, project);
  for (const [index, arrays] of songs) {
    const item = project.rundown[index];
    if (!item) throw new Error('时间线所属节目无效');
    Object.assign(item, arrays);
  }
  validateLinkProjectRelations(project);
  return { project, upgraded };
}
