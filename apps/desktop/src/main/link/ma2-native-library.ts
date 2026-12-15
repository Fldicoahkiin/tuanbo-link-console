import { ma2SongDirectory } from '@tb/core/link';
import { Ma2MidiLine } from './ma2-midi-line';
import { randomBytes } from 'node:crypto';
import { ma2EffectLibrarySchema, ma2ObjectDirectorySchema, type Ma2CatalogRequest, type Ma2EffectLibrary, type Ma2ObjectDirectory, type Ma2ReadProgressUpdate } from '@tb/schema';
import { ma2ResponseLine, type Ma2Telnet } from './ma2-telnet';
import type { Ma2OnpcBridge } from './ma2-onpc-bridge';
import { holdForShow, isShowWait, type ShowGateReader } from '@tb/core/link';

/**
 * Read object metadata only. Never export fixture values merely to display a Cue list. `show` is asked before each console
 * command: paused it reads (第 3 题); a program that starts moving stops it before the next command, with a wait.
 */
export async function readMa2NativeLibrary(connection: Pick<Ma2Telnet, 'command'>, bridge: Pick<Ma2OnpcBridge, 'request'>, show: ShowGateReader, onProgress?: (progress: Ma2ReadProgressUpdate) => void | Promise<void>, phase: 'library' | 'verification' = 'library', signal?: AbortSignal, targets?: readonly number[], options: { measure?: (bytes: number) => void; sessionDirectory?: Ma2ObjectDirectory; expectedSource?: Ma2CatalogRequest['expectedSource']; referencedOnly?: boolean; bundled?: boolean } = {}): Promise<Ma2EffectLibrary> {
  if (signal?.aborted) throw new Error('素材读取已取消');
  const { measure, sessionDirectory, expectedSource } = options;
  // A catalog session owns the final directory verification when reusing this snapshot.
  const readDirectory = async () => {
    holdForShow(show, 'ma2.sync.read');
    const scope = options.referencedOnly && targets ? targets.join(',') || '0' : '';
    const raw = sessionDirectory ?? ma2ObjectDirectorySchema.parse(JSON.parse(await bridge.request('LISTSEQ', 1, scope)));
    return ma2SongDirectory(raw);
  };
  const directory = await readDirectory();
  if (signal?.aborted) throw new Error('素材读取已取消');
  if (expectedSource && Object.entries(expectedSource).some(([key, value]) => Reflect.get(directory, key) !== value)) throw new Error('控台的 Show 或连接变了，缓存已保留，请重新读取');
  const readAt = new Date().toISOString();
  await onProgress?.({ phase, completed: 0, total: directory.entries.length + 1, detail: '读取序列与 Cue', show: directory.show, checkpoint: { directory, readAt } });
  const sequences: Ma2EffectLibrary['sequences'] = [];
  const errors: Ma2EffectLibrary['errors'] = [];
  const selected = directory.entries.filter(entry => !targets || targets.includes(entry.target));
  if (targets?.some(target => !selected.some(entry => entry.target === target))) throw new Error('时间线引用的序列已不存在');
  const gate = () => {
    if (signal?.aborted) throw new Error('素材读取已取消');
    holdForShow(show, 'ma2.sync.read', `已读完 ${sequences.length + errors.length} 个序列，接着读会从没读的开始。`);
  };
  const read = async (numbers: readonly number[], offset: number, width = 32): Promise<string[]> => {
    gate();
    const prefix = `TBLINK_CUES_${randomBytes(16).toString('hex')}:`;
    // Each row contains only numbers, delimiters and hex. Large pages get a dedicated
    // response so grouping small sequences cannot overflow the native monitor.
    const rowLimit = numbers.length > 1 ? Math.floor(65536 / numbers.length) : width > 32 ? 65536 : null;
    const script = [
      "local o,C=gma.show.getobj,coroutine;local function hex(s)return (s:gsub('.',function(b)return ('%02x'):format(b:byte())end))end;",
      "local function page(k)local h=o.handle('Sequence '..k);if not h then return 'missing' end;",
      "local n=o.amount(h);local t={n,hex(o.label(h) or '')};",
      `for i=${offset},math.min(n-1,${offset + width - 1}) do local c=o.child(h,i);if c then t[#t+1]=i..','..o.number(c)..','..hex(o.label(c) or '') end end;return table.concat(t,';') end;`,
      // MA yields every few thousand Lua instructions. Finish this bounded metadata page
      // without waiting a console frame at each yield. Each row still reports its own error.
      `local a={};for _,k in ipairs({${numbers.join(',')}}) do local co=C.create(page);local ok,r;repeat ok,r=C.resume(co,k) until not ok or C.status(co)=='dead';a[#a+1]=not ok and 'invalid' or ${rowLimit ? `#r>${rowLimit} and 'large' or ` : ''}r end;`,
      `local r=table.concat(a,'/');local id='${prefix}';for p=1,#r,700 do gma.echo(id..p..':'..r:sub(p,p+699)) end;gma.echo(id..'END:'..#r)`
    ].join('');
    const command = options.bundled ? `TBLINK_CATALOG_CUES('${prefix}',{${numbers.join(',')}},${offset},${width})` : script;
    const response = connection instanceof Ma2MidiLine
      ? await connection.direct('C' + prefix.slice(12, -1) + ':' + numbers.join(',') + ':' + offset + ':' + width, gate)
      : await connection.command(`Lua "${command}"`, text => readNativeCueChunks(text, prefix), gate);
    gate();
    measure?.(Buffer.byteLength(response, 'utf8'));
    if (response.startsWith('error:')) throw new Error(`控台读取序列失败：${Buffer.from(response.slice(6), 'hex').toString('utf8')}`);
    const rows = response.split('/');
    if (rows.length !== numbers.length) throw new Error('控台返回的序列数量对不上');
    return rows;
  };
  const verifiedPage = async (numbers: readonly number[], offset: number, width: number) => {
    const first = await read(numbers, offset, width);
    if (options.bundled) return first; // The installed component performs the second read before replying.
    const second = await read(numbers, offset, width);
    return first.map((row, i) => row === second[i] ? row : 'changed');
  };
  const groupSize = options.bundled ? 96 : 32;
  const firstWidth = options.bundled ? 128 : 32;
  for (let index = 0; index < selected.length; index += groupSize) {
    const group = selected.slice(index, index + groupSize);
    const numbers = group.map(entry => entry.target);
    const first = await verifiedPage(numbers, 0, firstWidth);
    let pending: Ma2EffectLibrary['sequences'] = [];
    const report = async (error?: Ma2EffectLibrary['errors'][number]) => {
      const last = error?.sequence ?? pending.at(-1)?.sequence;
      if (last === undefined) return;
      await onProgress?.({ phase, completed: sequences.length + errors.length, total: directory.entries.length + 1, detail: `已检查序列 ${last}`, sequences: pending, ...(error ? { libraryError: error } : {}) });
      pending = [];
    };
    for (const [position, entry] of group.entries()) {
      const firstRow = first[position]!;
      if (pending.length && (firstRow === 'large' || Number(firstRow.split(';', 1)[0]) > firstWidth)) await report();
      gate();
      try {
        const cues: Ma2EffectLibrary['sequences'][number]['cues'] = [];
        let sequenceName: string | null = null;
        let count = 1;
        let width = firstWidth;
        for (let offset = 0; offset < count; offset += width) {
          if (signal?.aborted) throw new Error('素材读取已取消');
          let response = first[position]!;
          if (offset > 0) {
            width = 128;
            response = (await verifiedPage([entry.target], offset, width))[0]!;
          }
          // The console only returns this marker for a page that exceeds the wire
          // budget. Read a smaller dedicated page at that exact index, twice.
          if (response === 'large') {
            width = 32;
            response = (await verifiedPage([entry.target], offset, width))[0]!;
            while (response === 'large' && width > 1) {
              width = Math.floor(width / 2);
              response = (await verifiedPage([entry.target], offset, width))[0]!;
            }
          }
          if (response === 'changed') throw new Error(`序列 ${entry.target} 在读取期间发生变化，请重新读取`);
          if (signal?.aborted) throw new Error('素材读取已取消');
          const [total, nameHex, ...rows] = response.split(';');
          if (!/^\d+$/.test(total ?? '') || Number(total) > 100000) throw new Error(`序列 ${entry.target} 的素材目录无效`);
          if (nameHex === undefined || !/^(?:[a-f0-9]{2})*$/.test(nameHex)) throw new Error(`序列 ${entry.target} 的名称无效`);
          const name = Buffer.from(nameHex, 'hex').toString('utf8') || null;
          if (offset && sequenceName !== name) throw new Error('控台序列名称发生变化，请重新读取');
          sequenceName = name;
          if (offset && count !== Number(total)) throw new Error('控台 Cue 数量发生变化，请重新读取');
          count = Number(total);
          for (const row of rows) {
            const match = /^(\d+),(\d+(?:\.\d{1,3})?),((?:[a-f0-9]{2})*)$/.exec(row);
            if (!match) throw new Error(`序列 ${entry.target} 返回了不支持的 Cue 编号`);
            if (Number(match[2]) === 0) continue;
            const [whole, fraction = ''] = match[2]!.split('.');
            cues.push({ index: Number(match[1]), number: `${Number(whole)}.${fraction.padEnd(3, '0')}`, name: Buffer.from(match[3]!, 'hex').toString('utf8') || null });
          }
        }
        const sequence = ma2EffectLibrarySchema.shape.sequences.element.parse({ sequence: entry.target, name: sequenceName, cues });
        sequences.push(sequence);
        pending.push(sequence);
      } catch (cause) {
        if (signal?.aborted || isShowWait(cause)) throw cause;
        errors.push({ sequence: entry.target, message: cause instanceof Error ? cause.message : String(cause) });
      }
      const error = errors.at(-1);
      if (error?.sequence === entry.target) await report(error);
      else if (!options.bundled || pending.length >= 16 || position === group.length - 1) await report();
    }
  }
  if (signal?.aborted) throw new Error('素材读取已取消');
  await onProgress?.({ phase, completed: sequences.length + errors.length, total: directory.entries.length + 1, detail: '检查控台序列目录' });
  holdForShow(show, 'ma2.sync.read', '序列都读完了，还没核对控台序列目录，停下后会重新检查。');
  const verified = sessionDirectory || targets?.length === 0 ? directory : await readDirectory();
  if (signal?.aborted) throw new Error('素材读取已取消');
  holdForShow(show, 'ma2.sync.read', '序列都读完了，还没核对控台序列目录，停下后会重新检查。');
  if (directory !== verified && JSON.stringify(directory) !== JSON.stringify(verified)) throw new Error('控台的 Show 或序列有变化，请重新读取');
  const result = ma2EffectLibrarySchema.parse({ directory, sequences, fixtureUsage: [], fixtureDetails: 'unavailable', errors, readAt });
  await onProgress?.({ phase, completed: directory.entries.length + 1, total: directory.entries.length + 1, detail: '序列目录检查完毕' });
  return result;
}

export function readNativeCueChunks(text: string, prefix: string): string | null {
  const end = ma2ResponseLine(text, `${prefix}END:`);
  if (end === null) return null;
  if (!/^\d+$/.test(end) || Number(end) < 1 || Number(end) > 512 * 1024) throw new Error('控台 Cue 目录长度无效');
  const length = Number(end);
  const chunks = new Map<number, string>();
  for (const line of text.split('\n')) {
    if (!line.includes(prefix)) continue;
    const value = ma2ResponseLine(line + '\n', prefix);
    if (!value || value.startsWith('END:')) continue;
    const separator = value.indexOf(':');
    const position = Number(value.slice(0, separator));
    const chunk = value.slice(separator + 1);
    if (separator < 1 || !Number.isSafeInteger(position) || position < 1 || position > length || (position - 1) % 700 || chunks.has(position) || chunk.length !== Math.min(700, length - position + 1)) throw new Error('控台的 Cue 列表没有传完，没有使用不完整的数据');
    chunks.set(position, chunk);
  }
  if (chunks.size !== Math.ceil(length / 700)) throw new Error('控台的 Cue 列表没有传完，没有使用不完整的数据');
  return Array.from({ length: chunks.size }, (_, i) => chunks.get(i * 700 + 1)).join('');
}
