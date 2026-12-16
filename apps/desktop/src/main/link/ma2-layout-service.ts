import { Ma2MidiLine } from './ma2-midi-line';
import { readSelectedCue } from './ma2-cue-attributes';
import { loadMa2Sequence, storeMa2Sequence } from './ma2-sequence-snapshot';
import { MA2_PLAIN_SEQUENCE_BYTES } from '@tb/schema';
import { ma2LayoutDirectoryRequestSchema, ma2LayoutDirectorySchema, ma2LayoutUpdateRequestSchema, type Ma2LayoutDirectoryRequest, type Ma2LayoutDirectory, type Ma2LayoutUpdateRequest } from '@tb/schema';
import { moveMa2LayoutObjects } from './ma2-timecode-xml';
import { ma2TimelineDestinationSchema, ma2SongBindingSchema, ma2SongSyncRequestSchema, ma2SongSyncResultSchema, ma2SongPointSchema, type Ma2SongSyncRequest, type Ma2SongSyncResult, type Ma2ReadProgressUpdate } from '@tb/schema';
import { freeMa2GuardCue, ma2UsesNativeSongSteps, planMa2SongSync, type Ma2SongPlan } from './ma2-song-plan';
import { editMa2SongSequence, verifyMa2RetainedCues, inspectMa2CueAttributes, inspectMa2CueFixtures, inspectMa2SequenceCueData } from './ma2-timecode-xml';
import { ma2AdlerSums, ma2LzwDecoder, packMa2Bytes } from './ma2-transfer-codec';
import { createHash, randomBytes } from 'node:crypto';
import { open, readFile, rm } from 'node:fs/promises';
import { basename, join, win32 } from 'node:path';
import { ma2UsesLocalFiles } from './ma2-network-wire';
import { z } from 'zod';
import { ma2LayoutReadRequestSchema, ma2NewCueRequestSchema, ma2NewCueResultSchema, ma2ObjectDirectorySchema, type Ma2LayoutReadRequest, type Ma2LayoutSnapshot, type Ma2NewCueRequest, type Ma2NewCueResult } from '@tb/schema';
import { ma2ResponseLine, type Ma2Telnet } from './ma2-telnet';
import type { Ma2OnpcBridge } from './ma2-onpc-bridge';
import { emptyMa2SequenceXml, emptyMa2LayoutXml, inspectMa2LayoutXml, inspectMa2SequenceXml, resolveMa2CueNumber, inspectMa2CueData, ma2ScratchCueXml } from './ma2-timecode-xml';
import { readMa2EffectLibrary } from './ma2-effect-library';
import { toConsoleLabel } from '@tb/core/link';
import { writeFileAtomically } from './atomic-file';
import { renameMa2Object } from './ma2-rename-service';
import { assignMa2SongExecutor, planMa2SongExecutor } from './ma2-song-executor';
import { readMa2ExecutorPage } from './ma2-executor-page';
import { ma2SongCreationStages, recoverMa2SongCreation } from './ma2-song-recovery';
import type { Ma2ConsoleBackups } from './ma2-console-backups';
import { ma2TimecodeAfterCueReindex, ma2TimecodeObjectDigest } from './ma2-timecode-xml';
import { writeMa2SongTimecode } from './ma2-song-timecode';
import { MA2_BRIDGE_BUSY_BEFORE_REQUEST, holdForShow, isShowWait, MA2_SONG_COLLISION, ma2ConflictWinner, ma2LatestSide, type ShowGateReader, type ShowOperation } from '@tb/core/link';
import { hasMa2SongConsoleEdits, mergeMa2SongConsoleEdits } from './ma2-song-console-edits';
import { ma2ExchangePath, ma2Step, ma2StepConnection, type Ma2StepConnection } from './ma2-lua-command';

type MidiEdit = (source: Ma2LayoutDirectoryRequest['expectedSource'], fields: readonly (number | string)[]) => Promise<string>;
type Connection = Pick<Ma2Telnet, 'command'> & { edit?: MidiEdit };
type Bridge = Pick<Ma2OnpcBridge, 'request'>;
type SongBridge = Pick<Ma2OnpcBridge, 'request' | 'exchange'>;
type Ma2SongPlanChange = Ma2SongPlan['changes'][number];
const ownersSchema = z.array(z.object({ key: z.string(), projectId: z.string(), name: z.string() }).strict());
const hex = (text: string): string => Buffer.from(text).toString('hex');
const decode = (text: string): string => `unhex('${hex(text)}')`;
const decoder = "local function unhex(h)return (h:gsub('..',function(x)return string.char(tonumber(x,16))end))end;";
// Store only into an unoccupied slot. Disable all programmer layers and retain active values.
const storeEmptyCue = (sequence: number, cue: string): string => {
  const address = `Sequence ${sequence} Cue ${cue}`;
  return `assert(not gma.show.getobj.handle('${address}'),'Cue occupied');gma.cmd('Store ${address} /values=false /valuetimes=false /effects=false /keepactive /nc');assert(gma.show.getobj.handle('${address}'),'Cue creation failed');`;
};
const storeNamedCue = (sequence: number, change: Ma2SongPlanChange): string => storeEmptyCue(sequence, change.cue)
  + `gma.cmd(${decode(`Label Sequence ${sequence} Cue ${change.cue} "${change.name}"`)});`;
const deleteCue = (sequence: number, cue: string): string =>
  `gma.cmd('Delete Sequence ${sequence} Cue ${cue} /nc');assert(not gma.show.getobj.handle('Sequence ${sequence} Cue ${cue}'),'Cue deletion not confirmed');`;
/** The write guard has just matched the complete sequence. Only the new guard step must survive. */
function clearNativeSongSteps(sequence: number, originalSteps: readonly string[], guard: string): string {
  const range = (steps: string[]): string => {
    if (!steps.length) return '';
    if (steps.length === 1) return deleteCue(sequence, steps[0]!);
    return `gma.cmd('Delete Sequence ${sequence} Cue ${steps[0]} Thru ${steps.at(-1)} /nc');`;
  };
  const sorted = [...originalSteps].sort((a, b) => Number(a) - Number(b));
  return range(sorted.filter(cue => Number(cue) < Number(guard))) + range(sorted.filter(cue => Number(cue) > Number(guard)));
}
const canonical = (xml: string): string => xml.replace(/<Info\b[^>]*\/>/g, '').replace(/>\s+</g, '><').trim();
/** Lua that removes app-generated upload and comparison files once the command that needed them succeeded. */
const removeFiles = (...names: string[]): string => names.map(name => `os.remove(gma.show.getvar('PATH')..'/importexport/${name}.xml');`).join('');
/**
 * Copy a Cue from the write-before export through a checked scratch Sequence. With `empty`, remove
 * CueDatas but retain fade, delay, trigger and Part attributes before merging new sources. Otherwise
 * retain the original content even when a previous step has already changed the live source Cue.
 * The header retains the empty Cue 0 slot required by MA2; the scratch Sequence is removed afterwards.
 */
const copyExportedCue = (exportName: string, target: number, cue: string, destination: string, scratch: number, file: string, mode: 'o' | 'merge', empty = false): string => {
  const [whole, fraction = ''] = cue.split('.');
  return `local p=gma.show.getvar('PATH')..'/importexport/';local f=assert(io.open(p..'${exportName}.xml','rb'));local x=f:read('*a');f:close();`
    + `local i=assert(x:find('<Number number="${Number(whole)}" sub_number="${Number(fraction.padEnd(3, '0'))}"',1,true),'Cue missing from the write-before export');`
    + `local a=1;while true do local j=x:find('<Cue index=',a,true);if not j or j>i then break end;a=j+1 end;`
    + `local c=x:sub(a-1,assert(x:find('</Cue>',i,true),'Cue end missing')+5)${empty ? ":gsub('<CueDatas>.-</CueDatas>',''):gsub('<CueDatas%s*/>','')" : ''}:gsub('<Cue index="%d+"','<Cue index="1"',1);`
    + `local o=assert(io.open(p..'${file}.xml','wb'));o:write(x:sub(1,x:find('<Cue index=',1,true)-1)..c..'</Sequ></MA>');o:close();`
    + `assert(not gma.show.getobj.handle('Sequence ${scratch}'),'Scratch Sequence occupied');gma.cmd('Import ${file}.xml At Sequence ${scratch} /nc'..${ma2ExchangePath});`
    + `local ok=gma.show.getobj.handle('Sequence ${scratch} Cue ${cue}')~=nil;if ok then gma.cmd('Copy Sequence ${scratch} Cue ${cue} At Sequence ${target} Cue ${destination} /${mode} /nc') end;`
    + `gma.cmd('Delete Sequence ${scratch} /nc');os.remove(p..'${file}.xml');assert(ok,'Cue attributes import failed');assert(not gma.show.getobj.handle('Sequence ${scratch}'),'Scratch Sequence not removed');`;
};

/** New objects only; destination is checked again inside the same native command that writes it. */
export class Ma2LayoutService {
  private busy = false;
  private readonly attempted = new Set<string>();
  /** `show`: what the show allows now (ShowStateService.gate). Paused, ended and P1 waiting read and write the console;
   * a moving program waits (2026-11-10 第 3 题). */
  constructor(private readonly ownershipFile: string, private readonly show: ShowGateReader, private readonly backups: Pick<Ma2ConsoleBackups, 'record'>) {}

  /**
   * Every console step of `op` asks the show right before its first line goes out: a program that starts moving stops
   * the operation before its next step, and the step already on the wire finishes, its last line included (02 §4.4,
   * M3). A step is one script (`call`) or one file written in parts (`prepareXml`).
   */
  private held(connection: Connection, op: ShowOperation): Ma2StepConnection & Connection {
    const gate = () => { holdForShow(this.show, op); };
    const steps: Ma2StepConnection & Connection = ma2StepConnection(connection, gate);
    if (connection instanceof Ma2MidiLine) steps.edit = (source, fields) => connection.work(source, fields, gate);
    return steps;
  }

  private call(connection: Connection | Ma2StepConnection, body: string): Promise<string> {
    return ma2Step(connection, () => this.script(connection, body));
  }
  private async script(connection: Connection, body: string): Promise<string> {
    const prefix = `TBLINK_LAYOUT_${randomBytes(12).toString('hex')}:`;
    const script = `${decoder}local ok,r=pcall(function() ${body} end);gma.echo('${prefix}'..(ok and 'OK:' or 'ERR:')..tostring(r))`;
    let command=script;
    // MA2's native command line truncates long Lua input; prepare app-owned code in bounded chunks.
    if(Buffer.byteLength(script)>900 || /["$|^\\\r\n]/.test(script)){
      const key=`TBLINK_LAYOUT_${randomBytes(12).toString('hex')}`;
      const prepare=async(code:string):Promise<void>=>{
        const response=await connection.command(`Lua "${code};gma.echo('${prefix}READY')"`,text=>ma2ResponseLine(text,prefix));
        if(response!=='READY')throw new Error('Layout 操作没有准备好');
      };
      await prepare(`${key}={}`);
      const bytes=Buffer.from(script);
      for(let offset=0;offset<bytes.length;offset+=320)await prepare(`${decoder}${key}[#${key}+1]=unhex('${bytes.subarray(offset,offset+320).toString('hex')}')`);
      command=`local s=table.concat(${key});${key}=nil;local f=assert(load(s,'tblink_layout','t'));f()`;
    }
    const result = await connection.command(`Lua "${command}"`, text => ma2ResponseLine(text, prefix));
    if (!result.startsWith('OK:')) throw new Error(`MA2 Layout：${result.slice(4)}`);
    return result.slice(3);
  }

  private guard(request: Ma2LayoutReadRequest): string {
    return `assert(gma.show.getvar('SHOWFILE')==${decode(request.expectedSource.show)} and TBLINK_BRIDGE_GENERATION==${decode(request.expectedSource.generation)},'Show or session changed');`;
  }

  private async directory(bridge: Bridge, request: Ma2LayoutReadRequest, targets?: number[]) {
    const directory = ma2ObjectDirectorySchema.parse(JSON.parse(await bridge.request('LISTSEQ', 1, targets?.join(','))));
    if (Object.entries(request.expectedSource).some(([key, value]) => Reflect.get(directory, key) !== value)) throw new Error('控台或 Show 已变化，请重新读取');
    return directory;
  }

  private async exportLayout(connection: Connection, request: Ma2LayoutReadRequest, file: string): Promise<string | null> {
    const length = await this.call(connection, `${this.guard(request)}if not gma.show.getobj.handle('Layout ${request.layout}') then return 'missing' end;gma.cmd('Export Layout ${request.layout} ${file} /o'..${ma2ExchangePath});local f=assert(io.open(gma.show.getvar('PATH')..'/importexport/${file}.xml','rb'));local n=f:seek('end');f:close();return n`);
    if (length === 'missing') return null;
    const size = Number(length);
    if (!Number.isInteger(size) || size < 1 || size > 4 * 1024 * 1024) throw new Error('Layout 导出长度无效或超过 4 MB');
    const parts: Buffer[] = [];
    for (let offset = 0; offset < size; offset += 256) {
      const part = await this.call(connection, `${this.guard(request)}local f=assert(io.open(gma.show.getvar('PATH')..'/importexport/${file}.xml','rb'));f:seek('set',${offset});local s=f:read(${Math.min(256,size-offset)});f:close();return (s:gsub('.',function(c)return string.format('%02x',c:byte())end))`);
      if (!/^(?:[a-f0-9]{2})+$/.test(part) || part.length !== Math.min(256,size-offset)*2) throw new Error('Layout 数据传输不完整');
      parts.push(Buffer.from(part, 'hex'));
    }
    return Buffer.concat(parts).toString('utf8');
  }

  /** With `backup`, the first export stays on the console as the write backup; otherwise both are removed once compared.
   * One step: the two exports and their cleanup belong together, so a stop leaves no export behind. */
  private snapshot(connection: Connection | Ma2StepConnection, request: Ma2LayoutReadRequest, backup = false): Promise<{ xml: string; file: string; value: Ma2LayoutSnapshot } | null> {
    return ma2Step(connection, () => this.compareExports(connection, request, backup));
  }
  private async compareExports(connection: Connection, request: Ma2LayoutReadRequest, backup: boolean): Promise<{ xml: string; file: string; value: Ma2LayoutSnapshot } | null> {
    const file = `tblink_layout_${randomBytes(16).toString('hex')}`;
    if (connection.edit) {
      const xml = await connection.edit(request.expectedSource, ['layout', request.layout, file.slice(14), backup ? 'keep' : 'read']);
      if (xml === 'missing') return null;
      return { xml, file, value: { ...inspectMa2LayoutXml(xml, request.layout), revision: createHash('sha256').update(canonical(xml)).digest('hex') } };
    }
    const xml = await this.exportLayout(connection, request, file);
    const verified = await this.exportLayout(connection, request, `${file}_verify`);
    if (xml === null && verified === null) return null;
    if (xml === null || verified === null || canonical(xml) !== canonical(verified)) throw new Error('读取过程中 Layout 变了，请重新读取');
    await this.call(connection, `${backup ? removeFiles(`${file}_verify`) : removeFiles(file, `${file}_verify`)}return 'removed'`);
    return { xml, file, value: { ...inspectMa2LayoutXml(xml, request.layout), revision: createHash('sha256').update(canonical(xml)).digest('hex') } };
  }

  async read(rawConnection: Connection, bridge: Bridge, input: Ma2LayoutReadRequest): Promise<Ma2LayoutSnapshot> {
    const request = ma2LayoutReadRequestSchema.parse(input);
    holdForShow(this.show, 'ma2.sync.read'); const connection = this.held(rawConnection, 'ma2.sync.read');
    await this.directory(bridge, request);
    const snapshot = await this.snapshot(connection, request);
    await this.directory(bridge, request);
    if (!snapshot) throw new Error(`Layout ${request.layout} 还没创建，新建 Cue 时可以创建专用 Layout`);
    return snapshot.value;
  }

  async list(rawConnection: Connection, bridge: Bridge, input: Ma2LayoutDirectoryRequest): Promise<Ma2LayoutDirectory> {
    const inputValue = ma2LayoutDirectoryRequestSchema.parse(input); const request = { ...inputValue, layout: 1 };
    holdForShow(this.show, 'ma2.sync.read'); const connection = this.held(rawConnection, 'ma2.sync.read');
    await this.directory(bridge, request);
    const pages: Ma2LayoutDirectory = [];
    for (let start = 1; start <= 9999; start += connection.edit ? 9999 : 1000) {
      const rows = connection.edit ? await connection.edit(request.expectedSource, ['layouts']) : await this.call(connection, `${this.guard(request)}local r={};local o=gma.show.getobj;for n=${start},${Math.min(9999,start+999)} do local h=o.handle('Layout '..n);if h then local s=o.label(h) or o.name(h) or '';r[#r+1]=n..':'..(s:gsub('.',function(c)return string.format('%02x',c:byte())end)) end end;return table.concat(r,',')`);
      for (const row of rows ? rows.split(',') : []) { const [number, label] = row.split(':'); if (!number || label === undefined || !/^(?:[a-f0-9]{2})*$/.test(label)) throw new Error('Layout 目录数据无效'); pages.push({ layout: Number(number), name: Buffer.from(label, 'hex').toString('utf8') }); }
    }
    await this.directory(bridge, request); return ma2LayoutDirectorySchema.parse(pages);
  }

  async update(rawConnection: Connection, bridge: Bridge, input: Ma2LayoutUpdateRequest): Promise<Ma2LayoutSnapshot> {
    const request = ma2LayoutUpdateRequestSchema.parse(input);
    if (request.name !== undefined) request.name = toConsoleLabel(request.name);
    holdForShow(this.show, 'ma2.executor.mutate');
    if (this.busy) throw new Error('请等当前的控台操作完成');
    const connection = this.held(rawConnection, 'ma2.executor.mutate');
    this.busy = true; let backup = '';
    try {
      await this.directory(bridge, request); const before = await this.snapshot(connection, request, true);
      if (!before || before.value.revision !== request.revision) throw new Error('控台页面有变化，请刷新后再编辑（没有覆盖控台上的修改）');
      backup = before.file;
      const xml = moveMa2LayoutObjects(before.xml, request.layout, request.positions, request.name);
      const file = `tblink_layout_move_${randomBytes(12).toString('hex')}`;
      if (connection.edit) await connection.edit(request.expectedSource, ['move', request.layout, before.file.slice(14), xml]);
      else {
        await this.prepareXml(connection, request, file, xml);
      await this.call(connection, `${this.guard(request)}gma.cmd('Export Layout ${request.layout} ${file}_check /o'..${ma2ExchangePath});local function read(n)local f=assert(io.open(gma.show.getvar('PATH')..'/importexport/'..n..'.xml','rb'));local s=f:read('*a');f:close();return s:gsub('<Info.-/>',''):gsub('>[%s]+<','><') end;assert(read('${before.file}')==read('${file}_check'),'Layout changed during write');gma.cmd('Import ${file}.xml At Layout ${request.layout} /o /nc'..${ma2ExchangePath});${removeFiles(file, `${file}_check`)}return 'written'`);
      }
      const after = await this.snapshot(connection, request);
      if (!after) throw new Error('没有读回 Layout');
      const expected = inspectMa2LayoutXml(xml, request.layout);
      if (JSON.stringify([expected.name, expected.items, expected.omittedFixtures]) !== JSON.stringify([after.value.name, after.value.items, after.value.omittedFixtures])) throw new Error('控台上 Layout 的名称或位置和修改的不一致');
      if (before.value.name !== after.value.name) {
        const key = `${request.network.host}:${request.network.port}/${request.expectedSource.show}/${request.layout}`;
        const owners = await this.readOwners();
        if (owners.some(owner => owner.key === key && owner.name === before.value.name)) await writeFileAtomically(this.ownershipFile, JSON.stringify(owners.map(owner => owner.key === key && owner.name === before.value.name ? { ...owner, name: after.value.name } : owner)));
      }
      return after.value;
    } catch (cause) { throw new Error(`${cause instanceof Error ? cause.message : String(cause)}${backup ? `；控台备份 ${backup}.xml` : ''}`, { cause }); }
    finally { this.busy = false; }
  }

  /**
   * Confirm the effective binding after recovering any interrupted Sequence write.
   * `adoptReadback` may take over the verified console export (the post-write readback, or the read
   * before planning when nothing was written) as the next check's baseline; it answers whether it
   * consumed the file, otherwise the file joins this Sequence's backup rotation.
   */
  async syncSong(rawConnection: Connection, rawBridge: SongBridge, input: Ma2SongSyncRequest, report?: (progress: Ma2ReadProgressUpdate) => void, externalSignal?: AbortSignal,
    { confirmBaseline, adoptReadback, timecodeConfirmed }: { confirmBaseline?: (binding: NonNullable<Ma2SongSyncRequest['binding']>) => Promise<string | null>; adoptReadback?: (exportFile: string, result: Ma2SongSyncResult) => Promise<boolean>; timecodeConfirmed?: (value: { number: number; xml: string; previousXml?: string }) => void } = {}): Promise<Ma2SongSyncResult> {
    const request = ma2SongSyncRequestSchema.parse(input);
    // The plan converts the song and Cue names it writes; the Layout name is only ever written.
    request.settings.name = toConsoleLabel(request.settings.name);
    let originalPoints = structuredClone(request.points);
    holdForShow(this.show, 'ma2.sync.write');
    if (this.busy) throw new Error(MA2_BRIDGE_BUSY_BEFORE_REQUEST);
    if (this.attempted.has(request.requestId)) throw new Error('这个请求已经执行过了，请先读取控台确认');
    this.busy = true; let wrote = false;
    const deadline = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const received = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => deadline.abort(new Error('控台 90 秒没有回应，当前编辑已保留，连接恢复后会继续')), 90000);
    };
    received();
    const signal = externalSignal ? AbortSignal.any([externalSignal, deadline.signal]) : deadline.signal;
    // A program that starts moving stops the sync before its next console step (第 3 题, 02 §4.4, M3); stopping the
    // sync by hand or the watchdog stops it before its next line.
    const connection: Ma2StepConnection & Connection = ma2StepConnection({ command: (line, match, beforeSend, priority) => {
      signal.throwIfAborted();
      return rawConnection.command(line, match, wait => { signal.throwIfAborted(); beforeSend?.(wait); }, priority).then(result => { received(); return result; });
    } }, () => { holdForShow(this.show, 'ma2.sync.write'); });
    if (rawConnection instanceof Ma2MidiLine) {
      connection.edit = (source, fields) => rawConnection.work(source, fields, () => {
        holdForShow(this.show, 'ma2.sync.write');
      }, signal, received).then(result => { received(); return result; });
    }
    // Every acknowledged line of a long transfer counts as progress for the 90 s watchdog.
    const bridge: SongBridge = { request: (operation, target, expected, desired) => rawBridge.request(operation, target, expected, desired, signal, received, undefined, request.expectedSource).then(result => { received(); return result; }),
      exchange: (operation, target, expected, desired, _signal, transfer) => rawBridge.exchange(operation, target, expected, desired, signal, download => { received(); transfer?.(download); }, undefined, request.expectedSource).then(result => { received(); return result; }) };
    const progress = (phase: Ma2ReadProgressUpdate['phase'], completed: number, total: number, detail: string): void => {
      signal.throwIfAborted(); received(); report?.({ phase, completed, total, detail });
    };
    // A whole Sequence crosses Telnet 8 KB at a time; show how much of it has arrived.
    const readSequence = (sequence: number, phase: Ma2ReadProgressUpdate['phase'], label: string) => bridge.exchange('SEQUENCE', sequence, 'keep', '', undefined, download => {
      if (download) progress(phase, download.completed, download.total, `${label} · ${Math.ceil(download.completed / 1024)}/${Math.ceil(download.total / 1024)} KB`);
    });
    const endpoint = `${request.network.host}:${request.network.port}`;
    let target = request.binding?.sequence ?? request.settings.nextSequence;
    let layoutRequest = { network: request.network, expectedSource: request.expectedSource, layout: request.binding?.layout ?? request.settings.layout };
    let executorPage = request.binding?.executor ? Number(request.binding.executor.split('.')[0]) : request.binding?.layout ? undefined : request.settings.executorPage;
    let backupFile = '';
    // Set only when the song's own write guard refused: the console changed the target meanwhile.
    let collision: 'changed' | 'occupied' | null = null;
    try {
      if (request.binding) request.binding.baselineXml = await loadMa2Sequence(request.binding.baselineXml);
      progress('connecting', 0, 1, '检查控台、歌曲关联和目标位置');
      // An existing song already owns its Sequence. Check that slot and the preferred scratch slot
      // directly, even when the pool's highest occupied number is 9999.
      const scratchLimit = 9989;
      const boundTarget = request.binding?.sequence;
      const preferredScratch = target < scratchLimit ? target + 1 : 1;
      const directory = await this.directory(bridge, layoutRequest, boundTarget ? [boundTarget, preferredScratch] : undefined);
      const ownership = `${this.ownershipFile}.songs.json`;
      const schema = z.array(z.object({ key: z.string(), projectId: z.string(), itemId: z.string(), inputHash: z.string().optional(), binding: ma2SongBindingSchema.optional(),
        pendingTimecode: z.literal(true).optional(),
        reindexedDigest: z.string().length(64).optional(),
        originalPoints: z.array(ma2SongPointSchema).optional(), requestedDestination: ma2TimelineDestinationSchema.optional(),
        // Written by versions that held two-sided edits for review; read only to replace the record.
        conflicts: z.array(z.unknown()).optional(),
        draft: z.object({ binding: ma2SongBindingSchema, skeletonXml: z.string(), stages: z.record(z.string(), z.array(z.string())).optional(),
          heldCues: z.array(z.string()).optional(), heldNames: z.array(z.string()).optional(), heldSequenceName: z.boolean().optional(), reserved: z.boolean().optional()
        }).strict().optional()
      }).strict());
      let owners: z.infer<typeof schema>;
      try { owners = schema.parse(JSON.parse(await readFile(ownership, 'utf8'))); }
      catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') owners = []; else throw error; }
      const inputHash = createHash('sha256').update(JSON.stringify([request.name, request.points.map(({ id, name, cues }) => ({ id, name, cues }))])).digest('hex');
      const restoredSources = new Map<string, string>();
      let pendingReindex: string | undefined;
      const recoverDraft = async (existing: z.infer<typeof schema>[number]): Promise<void> => {
        const draft = existing.draft!;
        const actual = await bridge.request('SEQUENCE', draft.binding.sequence);
        const skeleton = await loadMa2Sequence(draft.skeletonXml);
        if (request.binding && draft.binding.emptySequenceCue && canonical(actual) === canonical(skeleton)) return;
        pendingReindex = existing.reindexedDigest;
        const recovered = recoverMa2SongCreation({ ...draft.binding, baselineXml: await loadMa2Sequence(draft.binding.baselineXml) },
          skeleton, actual, request.points, existing.originalPoints, draft.stages, draft.heldCues, draft.heldNames, draft.heldSequenceName);
        for (const restore of recovered.restores) restoredSources.set(restore.cue, restore.xml);
        const previousBinding = request.binding;
        request.points = recovered.points;
        request.binding = previousBinding ? { ...recovered.binding, ...previousBinding, baselineXml: recovered.binding.baselineXml, points: recovered.binding.points } : recovered.binding;
        target = request.binding.sequence;
        layoutRequest = { ...layoutRequest, layout: request.binding.layout ?? request.settings.layout };
        executorPage = request.binding.executor ? Number(request.binding.executor.split('.')[0]) : undefined;
      };
      const reuseSequence = async (savedBinding: NonNullable<typeof request.binding>, originals: typeof originalPoints | undefined): Promise<void> => {
        request.binding = { ...savedBinding, baselineXml: await loadMa2Sequence(savedBinding.baselineXml) };
        request.points = request.points.map(point => {
          const saved = savedBinding.points.find(value => value.id === point.id);
          if (!saved) return point;
          const original = originals?.find(value => value.id === point.id);
          if (original && JSON.stringify(original.cues) !== JSON.stringify(point.cues)) return point;
          return { ...point, cues: [{ sequence: savedBinding.sequence, cue: saved.cue, delayMs: 0 }] };
        });
      };
      if (!request.binding) {
        const previous = owners.filter(owner => owner.key.startsWith(`${endpoint}/${directory.show}/`) && owner.projectId === request.projectId && owner.itemId === request.itemId && (!request.destination || (owner.requestedDestination ? owner.requestedDestination.sequence === request.destination.sequence && owner.requestedDestination.timecode === request.destination.timecode && owner.requestedDestination.executor === request.destination.executor : Number(owner.key.split('/').at(-1)) === request.destination.sequence)) && directory.entries.some(entry => owner.key === `${endpoint}/${directory.show}/${entry.target}`));
        if (previous.length > 1) throw new Error(`这首歌在控台上有多个序列记录：${previous.map(owner => owner.key.split('/').at(-1)).join('、')}，请检查（没有再新建）`);
        const existing = previous[0];
        if (existing) {
          const savedBinding = existing.binding ?? existing.draft?.binding;
          if (!savedBinding || existing.inputHash !== inputHash && !existing.originalPoints) throw new Error(`上一次同步留下了序列 ${existing.key.split('/').at(-1)}，请先读取控台确认；不会重复新建或覆盖`);
          target = savedBinding.sequence;
          if (existing.draft && !existing.binding) {
            await recoverDraft(existing);
          } else {
            await reuseSequence(savedBinding, existing.originalPoints);
            pendingReindex = existing.reindexedDigest;
          }
          layoutRequest = { ...layoutRequest, layout: savedBinding.layout ?? request.settings.layout };
          executorPage = savedBinding.executor ? Number(savedBinding.executor.split('.')[0]) : undefined;
        }
      } else {
        const pending = owners.find(owner => owner.key === `${endpoint}/${directory.show}/${request.binding!.sequence}` && owner.projectId === request.projectId && owner.itemId === request.itemId);
        // An interrupted write whose Sequence is gone from the console left nothing to recover there.
        if (pending && directory.entries.some(entry => entry.target === request.binding!.sequence)) {
          if (pending.draft) await recoverDraft(pending);
          else if (pending.binding) {
            const incomingIds = new Set(request.binding.points.map(point => point.id));
            // Older versions recorded a newly allocated Cue without atMs until its Timecode write succeeded.
            const unfinished = pending.inputHash === inputHash && pending.binding.points.some(point => point.atMs === undefined && !incomingIds.has(point.id));
            if (pending.pendingTimecode || unfinished) {
              await reuseSequence(pending.binding, pending.originalPoints);
              pendingReindex = pending.reindexedDigest;
            }
          }
        }
      }
      const requestedDestination = owners.find(owner => owner.key === `${endpoint}/${directory.show}/${target}` && owner.projectId === request.projectId && owner.itemId === request.itemId)?.requestedDestination ?? request.destination;
      if (!request.binding) {
        const occupied = new Set(directory.entries.map(entry => entry.target));
        // A new song's Sequence and its own Timecode show share one number (2026-10-26), so either one
        // finds the other: the first number from the start that is free in both pools.
        const shows = request.timecodeStartMs === undefined ? new Set<number>() : new Set(ma2ObjectDirectorySchema.parse(JSON.parse(await bridge.request('LIST', 1))).entries.map(entry => entry.target));
        if (request.destination) {
          target = request.destination.sequence;
          const sameNumber = target === request.destination.timecode;
          while ((occupied.has(target) || sameNumber && shows.has(target)) && target < 99999) target++;
          if (occupied.has(target) || sameNumber && shows.has(target)) throw new Error('指定编号之后没有空闲的序列编号');
          let timecode = sameNumber ? target : request.destination.timecode;
          while (shows.has(timecode) && timecode < 99999) timecode++;
          if (shows.has(timecode)) throw new Error('指定编号之后没有空闲的 Timecode 编号');
          request.destination = { ...request.destination, sequence: target, timecode };
        } else {
          while ((occupied.has(target) || shows.has(target)) && target < 99999) target++;
          if (occupied.has(target) || shows.has(target)) throw new Error('起始序列后面没有序列和时间码节目都空着的编号了，请改一个起始序列');
        }
        request.settings.nextSequence = target;
      }
      // Verified bindings (including interrupted creations) keep their allocated objects.
      if (request.destination && request.binding) request.destination = { ...request.destination, sequence: request.binding.sequence, executor: request.binding.executor ?? request.destination.executor, timecode: request.binding.timecode?.number ?? request.destination.timecode };
      if (request.binding && request.binding.layout !== null && request.settings.layout !== request.binding.layout) throw new Error('这首歌绑定的页面有变化，请先确认原来的位置');
      // A Show saved under a new name, or the console reached at another address, is the same console
      // (2026-10-30) while the song's Sequence there still carries the name the song wrote.
      if (request.binding && (request.binding.endpoint !== endpoint || request.binding.show !== directory.show)) {
        const there = directory.entries.find(entry => entry.target === target);
        if (there) {
          const names = [request.binding.name, toConsoleLabel(request.binding.name)];
          let observed = there.name;
          // MA's object display name can append the pool number. Ask for the native label
          // in that ambiguous case. An actual label ending in the number must remain distinct.
          if (!names.includes(observed) && names.some(name => observed === `${name} ${target}`)) {
            observed = connection.edit ? await connection.edit(request.expectedSource, ['name', target]) : await this.call(connection, `${this.guard(layoutRequest)}local o=gma.show.getobj;local h=assert(o.handle('Sequence ${target}'),'Sequence missing');return o.label(h) or ''`);
          }
          if (!names.includes(observed)) throw new Error(`控台上序列 ${target} 现在叫“${observed}”，不是这首歌写过的“${request.binding.name}”，可能打开了另一个 Show。这首歌先不同步，请在控台上确认`);
        }
      }
      const key = `${endpoint}/${directory.show}/${target}`;
      if (request.binding && owners.some(value => value.key === key && (value.projectId !== request.projectId || value.itemId !== request.itemId))) throw new Error('这个位置已经关联了另一首歌，请检查歌曲绑定');
      // Confirm the destination before importing or renaming any song content.
      // The same-call song check compares both the Sequence and its executor export. A time-only
      // edit can keep that confirmed assignment without enumerating every page and its buttons again.
      const sequenceMissing = request.binding !== undefined && !directory.entries.some(entry => entry.target === target);
      const consoleBaseline = request.binding && !sequenceMissing ? await confirmBaseline?.(request.binding) : null;
      const confirmedExecutor = consoleBaseline && request.binding?.executor;
      const restoreEmptyExecutor = sequenceMissing && request.binding?.executor && request.binding.show === directory.show
        && request.binding.endpoint === endpoint && request.binding.assignment !== 'unassigned' && !request.binding.points.length
        && inspectMa2SequenceXml(request.binding.baselineXml).sequences[0]?.cues.length === 0;
      const destination = executorPage ? confirmedExecutor && Number(confirmedExecutor.split('.')[0]) === executorPage
        ? { address: confirmedExecutor, slot: Number(confirmedExecutor.split('.')[1]), pageExists: true, assigned: true }
        : await planMa2SongExecutor(bridge, request, target, executorPage, request.binding?.executor ?? request.destination?.executor, this.show,
          restoreEmptyExecutor ? 'restore-empty' : request.destination && !request.binding ? 'requested' : 'bound') : null;
      // With 'keep', SEQUENCE leaves its native export as importexport/tblink_library_<request id>.xml
      // on the console; the write guard and the backup use that file instead of uploading the XML again.
      // When the song check confirmed the console still equals the saved baseline, that check's export
      // is copied on the console instead, and the Sequence is not read over Telnet at all.
      // A bound Sequence deleted on the console is created again from the last confirmed snapshot.
      let remote: { response: string; requestId: string } | null = null;
      let readOverTelnet = false;
      if (sequenceMissing) progress('connecting', 1, 1, `控台上没有序列 ${target}，按上次确认的内容重建`);
      else if (request.binding && consoleBaseline) {
        if (!/^tblink_watch_[a-f0-9]{16}$/.test(consoleBaseline)) throw new Error('歌曲复查基线文件名无效');
        const requestId = randomBytes(16).toString('hex');
        if (connection.edit) await connection.edit(request.expectedSource, ['baseline', consoleBaseline.slice(13), requestId]);
        else await this.call(connection, `${this.guard(layoutRequest)}local p=gma.show.getvar('PATH')..'/importexport/';local f=assert(io.open(p..'${consoleBaseline}.xml','rb'));local s=f:read('*a');f:close();local o=assert(io.open(p..'tblink_library_${requestId}.xml','wb'));o:write(s);o:close();return 'copied'`);
        remote = { response: request.binding.baselineXml, requestId };
      } else if (request.binding) { remote = await readSequence(target, 'connecting', `读取控台序列 ${target}`); readOverTelnet = true; }
      // Use the same representation returned in the binding, so the next time-only edit reuses
      // inspections of this very snapshot instead of parsing whitespace-only export differences.
      const remoteXml = remote ? canonical(remote.response) : null;
      // Edits made on the console since the last confirmed sync come into this sync first (2026-10-26):
      // moved and deleted points, and triggers added for the song's Cues, so the write never undoes them.
      // When the operator chose the timeline over the console (2026-11-04) they are written over instead.
      let consoleEdits: Ma2SongSyncResult['consoleEdits'];
      let currentTimecode: { number: number; xml: string } | undefined;
      if (request.binding && remoteXml && request.consoleChanges !== 'software') {
        let showXml: string | null = null;
        const show = request.timecodeStartMs === undefined ? undefined : request.binding.timecode;
        // We already know this song's number. Check that exact object instead of scanning every
        // Timecode slot (sparse pools can span ten thousand entries for a handful of songs).
        if (show && (connection.edit ? await connection.edit(request.expectedSource, ['exists', show.number]) : await this.call(connection, `${this.guard(layoutRequest)}return gma.show.getobj.handle('Timecode ${show.number}')~=nil`)) === 'true') {
          progress('connecting', 1, 1, `读取这首歌的时间码节目 ${show.number}`);
          showXml = await bridge.request('READ', show.number);
          currentTimecode = { number: show.number, xml: showXml };
          // Our guarded delete invalidated these targets before the Timecode write was interrupted.
          // A new operator edit differs from this exact projection and still enters the normal merge.
          if (pendingReindex && ma2TimecodeObjectDigest(showXml) === pendingReindex) showXml = null;
        }
        // This sync is the first to see the console changed unless an earlier check saw it (2026-11-11).
        // The fast Sequence check only reports a mismatch. It cannot prove that the
        // full revision read here is the one previously seen to differ.
        const times = { localEditedAt: request.localEditedAt, consoleSeenAt: request.manualConflict ? Date.now() : request.consoleSeenAt ?? Date.now() };
        const latest = request.manualConflict?.choice ?? ma2LatestSide(times);
        let merged = mergeMa2SongConsoleEdits(request.binding, request.points, remoteXml, showXml, latest);
        if (merged.edits.conflicts && request.manualConflict) {
          const winner = ma2ConflictWinner(times, request.manualConflict);
          if (winner !== latest) merged = mergeMa2SongConsoleEdits(request.binding, request.points, remoteXml, showXml, winner);
          if (merged.edits.conflicts && request.manualConflict.choice) merged.edits.conflicts.operatorChoice = true;
        }
        if (hasMa2SongConsoleEdits(merged.edits)) {
          request.points = merged.points; request.binding = merged.binding; originalPoints = structuredClone(merged.points);
          consoleEdits = merged.edits;
        }
      }
      const remoteExport = remote ? `tblink_library_${remote.requestId}` : null;
      const labelBackups: string[] = [];
      // The saved project carries the console identity and the native three-way baseline.
      // A new installation/computer has no local ownership cache; validate that binding
      // instead of permanently rejecting every saved song.
      const plan = planMa2SongSync(request, remoteXml, [...restoredSources.keys()]);
      const nativeSong = ma2UsesNativeSongSteps(directory.version);
      const previousNumbers = new Set(remoteXml ? inspectMa2SequenceXml(remoteXml).sequences[0]!.cues.map(cue => Number(cue.number)) : []);
      const deletedNumbers = new Set(plan.deletions.map(Number));
      const clearing = previousNumbers.size > 0 && [...previousNumbers].every(number => deletedNumbers.has(number));
      if (nativeSong) {
        if (plan.changes.some(change => change.restore || change.refs?.some(ref => ref.sequence === target && (remoteXml === null || ref.includeTracking)))) {
          throw new Error('此次同步需要从存档或本序列的跟踪状态重建歌曲。MA2 3.3.4 的整首序列导入已停用，请在 Show 副本中处理。');
        }
      }
      // Content kept only in the local snapshot: Cues restored, or taken from this song's own Sequence while the console lacks it.
      const fromSnapshot = (change: Ma2SongPlanChange, ref: { sequence: number }): boolean => ref.sequence === target && (change.restore === true || remoteXml === null);
      const archivedCues = new Map<string, Set<string>>();
      const archivedLooks = new Map<string, string>();
      for (const change of plan.changes) for (const ref of change.refs ?? []) {
        if (!ref.includeTracking || !fromSnapshot(change, ref) || !request.binding) continue;
        const xml = restoredSources.get(ref.cue) ?? request.binding.baselineXml;
        const numbers = archivedCues.get(xml) ?? new Set<string>();
        numbers.add(Number(ref.cue).toFixed(3));
        archivedCues.set(xml, numbers);
      }
      const beforeLayout = executorPage ? null : await this.snapshot(connection, layoutRequest);
      const needsLayoutItem = !executorPage && !beforeLayout?.value.items.some(item => item.sequence === target);
      const layoutOwners = await this.readOwners();
      const layoutKey = `${endpoint}/${directory.show}/${layoutRequest.layout}`;
      if (needsLayoutItem && beforeLayout && !layoutOwners.some(owner => owner.key === layoutKey && owner.projectId === request.projectId && owner.name === beforeLayout.value.name)) throw new Error(`Layout ${layoutRequest.layout} 不属于这个工程，请选一个空页面，以免改动已有的 Layout`);
      const changes = [];
      const selectedCopies = new Map<NonNullable<Ma2SongPlanChange['refs']>[number], Awaited<ReturnType<typeof readSelectedCue>>>();
      const sources = new Map<string, { sequence: number; includeTracking?: boolean | undefined; xml: string }>();
      const sourceKey = (ref: { sequence: number; includeTracking?: boolean | undefined }): string => `${ref.sequence}/${ref.includeTracking === true}`;
      const sourceCount = new Set(plan.changes.flatMap(change => (change.refs ?? []).map(sourceKey))).size;
      // Read only the Cues the song copies from each source Sequence; the full export stays on the console.
      const wanted = new Map<string, Set<string>>();
      for (const change of plan.changes) for (const ref of change.refs ?? []) {
        if (ref.valueEdits || ref.attributes || ref.sequence === target && !ref.includeTracking) continue;
        const [whole, fraction = ''] = ref.cue.split('.');
        wanted.set(sourceKey(ref), (wanted.get(sourceKey(ref)) ?? new Set<string>()).add(`${Number(whole)}.${fraction.padEnd(3, '0')}`));
      }
      const sourceCues = (ref: { sequence: number; includeTracking?: boolean | undefined }): string => (ref.includeTracking ? 'status:' : '') + [...wanted.get(sourceKey(ref)) ?? []].join(',');
      progress('library', 0, sourceCount, `读取 ${sourceCount} 个来源序列`);
      for (const change of plan.changes) {
        const content: Array<{ xml: string; cue: string }> | undefined = change.refs === undefined ? undefined : [];
        for (const ref of change.refs ?? []) {
          if (ref.valueEdits || ref.attributes) {
            let archive: string | undefined;
            if (fromSnapshot(change, ref) && request.binding) {
              archive = randomBytes(16).toString('hex');
              await this.prepareXml(connection, layoutRequest, 'tblink_archive_' + archive, restoredSources.get(ref.cue) ?? request.binding.baselineXml);
            }
            const selected = await readSelectedCue(bridge, { ...ref, attributes: ref.attributes }, request.expectedSource, archive);
            selectedCopies.set(ref, selected);
            content!.push({ xml: selected.xml, cue: ref.cue });
            continue;
          }
          if (fromSnapshot(change, ref)) {
            if (!request.binding) throw new Error(`Cue 引用了控台上还没有的序列 ${target}，请改用其他序列的 Cue`);
            const archive = restoredSources.get(ref.cue) ?? request.binding.baselineXml;
            let xml = archive;
            if (ref.includeTracking) {
              let tracked = archivedLooks.get(archive);
              if (!tracked) {
                const token = randomBytes(16).toString('hex');
                await this.prepareXml(connection, layoutRequest, 'tblink_archive_' + token, archive);
                tracked = await bridge.request('SEQCUES', target, 'status:' + token + ':' + [...archivedCues.get(archive)!].join(','));
                archivedLooks.set(archive, tracked);
              }
              xml = tracked;
            }
            content!.push({ xml, cue: ref.cue }); continue;
          }
          let xml = sources.get(sourceKey(ref))?.xml;
          if (!xml) {
            xml = ref.sequence === target && remoteXml && !ref.includeTracking ? remoteXml : (await bridge.exchange('SEQCUES', ref.sequence, sourceCues(ref), '', undefined, download => {
              if (download) progress('library', download.completed, download.total, `读取来源序列 ${ref.sequence} · ${Math.ceil(download.completed / 1024)}/${Math.ceil(download.total / 1024)} KB`);
            })).response;
            sources.set(sourceKey(ref), { sequence: ref.sequence, includeTracking: ref.includeTracking, xml });
            progress('library', sources.size, sourceCount, `已读取来源序列 ${ref.sequence}`);
          }
          content!.push({ xml, cue: ref.cue });
        }
        changes.push({ cue: change.cue, name: change.name, ...(content === undefined ? {} : { sources: content }) });
      }
      const existingName = remoteXml ? inspectMa2SequenceXml(remoteXml).sequences[0]?.name : null;
      const changed = !remoteXml || changes.length > 0 || plan.deletions.length > 0 || existingName !== plan.name || needsLayoutItem;
      const file = `tblink_song_${request.requestId.replaceAll('-', '')}`;
      const removed = !remoteXml && !plan.points.length ? ['1.000'] : plan.deletions;
      const desired = changed || remoteXml === null ? editMa2SongSequence(remoteXml ?? emptyMa2SequenceXml(target, directory.version), plan.name, changes, removed) : remoteXml;
      // Journal the predicted native Goto changes before the guarded reset. A disconnect can
      // happen after the console executed it but before the first Sequence readback arrives.
      const resetTimecode = nativeSong && clearing && currentTimecode && remoteXml
        ? ma2TimecodeAfterCueReindex(currentTimecode.xml, inspectMa2SequenceXml(remoteXml).sequences[0]!, inspectMa2SequenceXml(desired).sequences[0]!, destination?.address, deletedNumbers) : undefined;
      const resetDigest = resetTimecode ? ma2TimecodeObjectDigest(resetTimecode) : undefined;
      const namesOnly = remoteXml && !needsLayoutItem && !plan.deletions.length && changes.every(change => change.sources === undefined);
      const checkpoint = async (skeletonXml: string, stages?: Record<string, string[]>): Promise<void> => {
        const binding = { endpoint, show: directory.show, layout: executorPage ? null : layoutRequest.layout, ...(destination ? { executor: destination.address } : {}),
          sequence: target, name: request.name, ...(plan.emptySequenceCue && { emptySequenceCue: plan.emptySequenceCue }), ...(plan.preservedSourceCues && { preservedSourceCues: plan.preservedSourceCues }), baselineXml: await storeMa2Sequence(desired), points: plan.points };
        await writeFileAtomically(ownership, JSON.stringify([...owners.filter(value => value.key !== key), { key, projectId: request.projectId, itemId: request.itemId, inputHash, originalPoints, requestedDestination,
          reindexedDigest: resetDigest, draft: { binding, skeletonXml: skeletonXml === desired ? binding.baselineXml : await storeMa2Sequence(skeletonXml), ...(stages ? { stages } : {}) }
        }]));
      };
      let copiedOnConsole = false;
      if (changed && namesOnly) {
        progress('previews', 0, changes.length + 1, '同步歌曲与 Cue 名称');
        await checkpoint(remoteXml);
        this.attempted.add(request.requestId); wrote = true;
        const remote = inspectMa2SequenceXml(remoteXml).sequences[0]!;
        const names = [...(remote.name !== plan.name ? [{ kind: 'sequence' as const, cue: '0', confirmedName: remote.name ?? '', name: plan.name }] : []), ...changes.map(change => ({ kind: 'single' as const, cue: change.cue, confirmedName: remote.cues.find(cue => Number(cue.number) === Number(change.cue))?.name ?? '', name: change.name }))];
        for (const change of names) {
          holdForShow(this.show, 'ma2.sync.write', `已经改好 ${names.indexOf(change)} 个名称，后面的名称还没发送。`);
          const result = await renameMa2Object(bridge, { dataDirectory: '', network: request.network, generation: request.expectedSource.generation, change: { endpoint, show: directory.show, sequence: target, ...change } });
          backupFile ||= result.backupFile; labelBackups.push(result.backupFile);
          progress('previews', names.indexOf(change) + 1, names.length, `已在控台确认${change.kind === 'sequence' ? '序列名称' : ` Cue ${change.cue} 名称`}`);
        }
      } else if (changed) {
        // New songs can copy their already-present Cue data inside MA2. Only the
        // small empty structure crosses Telnet, not every fixture value twice.
        // A resumed create may now contain added, removed or cleared steps.
        // Replace its verified native snapshot atomically in that case, retaining
        // all untouched console Cue data instead of pretending Copy creates empties.
        // onPC 3.7 can crash when Copy adds the first Cue to an imported, completely empty
        // Sequence. Initialize its native Cue slots with a small empty structure before Copy,
        // just as for a new song; retain the existing Sequence attributes and executor.
        const nativeCopy = (previousNumbers.size === 0 && (nativeSong || Boolean(executorPage)) || nativeSong && clearing) && plan.changes.every(change => (change.refs ?? []).every(ref => !fromSnapshot(change, ref)));
        // A bound song copies changed Cues inside MA2, including self-references from its write-before
        // export and newly inserted empty steps. Locally restored data and a full clear still need Import.
        const emptyCues = plan.changes.filter(change => change.refs?.length === 0);
        const copyInPlace = remoteXml !== null && previousNumbers.size > 0 && !clearing && plan.changes.every(change => !change.restore && !change.refs?.some(ref => ref.sequence === target && ref.includeTracking));
        const uploaded = nativeCopy ? editMa2SongSequence(remoteXml ?? emptyMa2SequenceXml(target, directory.version), plan.name, changes.map(change => ({ cue: change.cue, name: change.name, sources: [] })), removed) : desired;
        copiedOnConsole = copyInPlace;
        const desiredSteps = inspectMa2SequenceXml(desired).sequences[0]!.cues.map(cue => cue.number);
        const importSong = !nativeSong && !copyInPlace;
        if (importSong) {
          const size = (bytes: number): string => (bytes / 1024).toFixed(1);
          await this.prepareXml(connection, layoutRequest, file, uploaded, (completed, total) => {
            progress('raw', completed, total, `正在向控台发送这首歌的 ${desiredSteps.length} 个 Cue · ${size(completed)} / ${size(total)} KB`);
          });
        }
        const previousSteps = remoteXml ? inspectMa2SequenceXml(remoteXml).sequences[0]!.cues.map(cue => cue.number) : [];
        // Native Import /o retains the old step-number table. Inserting a Cue
        // before existing steps otherwise shifts names and invents fractional
        // numbers on each retry. Reset the table in the same guarded write,
        // preserving the Sequence object/executor and every Cue in desired.
        if (!copyInPlace) progress('previews', 0, 1, `控台正在写入序列 ${target} 的 ${desiredSteps.length} 个 Cue`);
        const replacingSteps = importSong && previousSteps.length > 0 && desiredSteps.length > 0 && JSON.stringify(previousSteps) !== JSON.stringify(desiredSteps);
        if (replacingSteps) await this.prepareXml(connection, layoutRequest, `${file}_clear`, editMa2SongSequence(remoteXml!, plan.name, [], previousSteps));
        if (remoteExport) backupFile = `${remoteExport}.xml`;
        if (!executorPage && !beforeLayout) await this.prepareXml(connection, layoutRequest, `${file}_layout`, emptyMa2LayoutXml(layoutRequest.layout, directory.version));
        // The song's own Sequence is compared with its console export inside the write command below.
        // Copy takes each source Cue as the console holds it at that moment, so a source edited since
        // it was read shows up in the read-back check below; only the uploaded snapshot reads it twice.
        if (!copyInPlace && !nativeCopy) for (const ref of sources.values()) if (ref.sequence !== target && canonical(await bridge.request('SEQCUES', ref.sequence, sourceCues(ref))) !== canonical(ref.xml)) throw new Error('合成过程中来源 Cue 有变化，没有写入，请重新检查');
        await checkpoint(remoteXml ?? uploaded, nativeCopy || copyInPlace ? ma2SongCreationStages(remoteXml ?? uploaded, changes) : undefined);
        const verify = remoteXml ? `gma.cmd('Export Sequence ${target} ${file}_check /o'..${ma2ExchangePath});local function read(n)local f=assert(io.open(gma.show.getvar('PATH')..'/importexport/'..n..'.xml','rb'));local s=f:read('*a');f:close();return s:gsub('<Info.-/>',''):gsub('>[%s]+<','><') end;assert(read('${remoteExport}')==read('${file}_check'),'Sequence changed during write');` : `assert(not gma.show.getobj.handle('Sequence ${target}'),'Sequence occupied');`;
        // Import /o can retain the previous native step table when a numbered
        // Cue disappears from XML. Delete reviewed numbers through MA2 first so
        // its internal Part table is reindexed before applying the new snapshot.
        // Deleting the final native Cue deletes the Sequence and all executor
        // assignments as a side effect. For a reviewed full clear, import the
        // empty snapshot into the existing Sequence instead; no step table
        // remains to reindex and the original object/positions can be retained.
        let remove = clearing || replacingSteps ? '' : plan.deletions.map(cue => deleteCue(target, cue)).join('');
        this.attempted.add(request.requestId); wrote = true;
        const clear = replacingSteps ? `gma.cmd('Import ${file}_clear.xml At Sequence ${target} /o /nc'..${ma2ExchangePath});` : '';
        let write = importSong ? `gma.cmd('Import ${file}.xml At Sequence ${target} /o /nc'..${ma2ExchangePath});assert(gma.show.getobj.handle('Sequence ${target}'),'Sequence creation failed');` : '';
        // Create one native slot at a time so a long song cannot monopolize the MA command thread.
        const firstNativeCue = nativeSong && nativeCopy ? plan.changes[0] : undefined;
        let temporaryCue = '';
        if (firstNativeCue) {
          const seed = storeNamedCue(target, firstNativeCue);
          if (clearing && previousNumbers.has(Number(firstNativeCue.cue))) {
            // All original steps are leaving and the new first step reuses an old number.
            const guard = freeMa2GuardCue([...previousSteps, ...desiredSteps]);
            temporaryCue = guard;
            write = storeEmptyCue(target, guard) + clearNativeSongSteps(target, previousSteps, guard) + seed + deleteCue(target, guard);
          } else {
            write = seed + (clearing ? clearNativeSongSteps(target, previousSteps, firstNativeCue.cue) : remove);
          }
          remove = '';
          write += `gma.cmd(${decode(`Label Sequence ${target} "${plan.name}"`)});`;
        }
        try {
          if (connection.edit) {
            const deletions = replacingSteps || clearing && !firstNativeCue ? [] : plan.deletions;
            await connection.edit(request.expectedSource, ['song', target, remoteExport ?? '', firstNativeCue?.cue ?? '',
              temporaryCue, importSong ? file : '', replacingSteps ? 'clear' : '', firstNativeCue?.name ?? '', plan.name, ...deletions]);
          } else await this.call(connection, `${this.guard(layoutRequest)}${verify}${remove}${clear}${write}${removeFiles(file, `${file}_check`, `${file}_clear`)}return 'written'`); }
        catch (error) {
          // The guard stops before anything is written. Drop the draft just recorded so the next
          // sync reads the console afresh instead of resuming, or adopting, a Sequence it never wrote.
          collision = error instanceof Error ? /Sequence changed during write/.test(error.message) ? 'changed' : /(?<!Scratch )Sequence occupied/.test(error.message) ? 'occupied' : null : null;
          if (collision) { wrote = false; await writeFileAtomically(ownership, JSON.stringify(owners)); }
          throw error;
        }
        if (copyInPlace && existingName !== plan.name) await (connection.edit ? connection.edit(request.expectedSource, ['label', target, '', plan.name])
          : this.call(connection, `${this.guard(layoutRequest)}gma.cmd(${decode(`Label Sequence ${target} "${plan.name}"`)});return 'labelled'`));
        if (nativeCopy || copyInPlace) {
          progress('previews', 0, plan.changes.length, `控台内部${nativeCopy ? '创建' : '写入'} ${plan.changes.length} 个 Cue`);
          // Copy /o takes the first source's attributes; a combined Cue already on the console keeps its own.
          const consoleCues = remoteXml && copyInPlace ? new Set(inspectMa2SequenceXml(remoteXml).sequences[0]!.cues.map(cue => Number(cue.number))) : new Set<number>();
          // onPC 3.7 refused to create Sequence 9990 and above (99999 included); the free number right
          // after the song's own Sequence was created there, so the scratch Sequence goes next to it.
          const needsScratch = copyInPlace && emptyCues.length > 0 || plan.changes.some(change =>
            (change.refs?.length ?? 0) > 1 || change.refs?.some(ref => ref.sequence === target || selectedCopies.has(ref)));
          const scratchDirectory = boundTarget && needsScratch && directory.entries.some(entry => entry.target === preferredScratch)
            ? await this.directory(bridge, layoutRequest) : directory;
          const occupied = new Set(scratchDirectory.entries.map(entry => entry.target));
          occupied.add(target);
          let scratch = target < scratchLimit ? target + 1 : 1;
          while (scratch <= scratchLimit && occupied.has(scratch)) scratch++;
          if (scratch > scratchLimit) { scratch = 1; while (scratch < target && occupied.has(scratch)) scratch++; }
          // Empty points have no source Cue to Copy. Upload just their empty structure to a checked
          // scratch Sequence, then Copy inside MA2; never retransmit the song's fixture data for an insertion.
          // Creating and removing the scratch object is one guarded step, including failure cleanup.
          if (copyInPlace && emptyCues.length) {
            if (occupied.has(scratch) || scratch > scratchLimit) throw new Error('控台没有空闲的临时序列位置，无法写入空 Cue');
            const emptyFile = `${file}_empty`;
            if (!nativeSong) await this.prepareXml(connection, layoutRequest, emptyFile, ma2ScratchCueXml(desired, emptyCues.map(change => change.cue), scratch, directory.version));
            const seed = nativeSong ? storeEmptyCue(scratch, '1') : `gma.cmd('Import ${emptyFile}.xml At Sequence ${scratch} /nc'..${ma2ExchangePath});`;
            const copy = emptyCues.map(change => {
              const source = `Sequence ${scratch} Cue ${nativeSong ? '1' : change.cue}`;
              return `assert(gma.show.getobj.handle('${source}'),'Empty Cue missing');gma.cmd('Copy ${source} At Sequence ${target} Cue ${change.cue} /o /nc');` + (nativeSong ? `gma.cmd(${decode(`Label Sequence ${target} Cue ${change.cue} "${change.name}"`)});` : '');
            }).join('');
            await (connection.edit ? connection.edit(request.expectedSource, ['empty', target, scratch, nativeSong ? '' : emptyFile, ...emptyCues.flatMap(c => [c.cue, c.name])])
              : this.call(connection, `${this.guard(layoutRequest)}assert(not gma.show.getobj.handle('Sequence ${scratch}'),'Scratch Sequence occupied');local ok,err=pcall(function()${seed}${copy}end);gma.cmd('Delete Sequence ${scratch} /nc');${removeFiles(emptyFile)}assert(not gma.show.getobj.handle('Sequence ${scratch}'),'Scratch Sequence not removed');assert(ok,err);return 'empties'`));
          }
          for (const [changeIndex, change] of plan.changes.entries()) {
            if (copyInPlace && emptyCues.includes(change)) continue;
            if (firstNativeCue && changeIndex > 0) {
              await (connection.edit ? connection.edit(request.expectedSource, ['store', target, change.cue, change.name])
                : this.call(connection, `${this.guard(layoutRequest)}assert(gma.show.getobj.handle('Sequence ${target}'),'Song Sequence missing');${storeNamedCue(target, change)}return 'stored'`));
            }
            // A number taken over from a deleted point was deleted above and starts fresh.
            const keep = remoteExport !== null && (change.refs?.length ?? 0) > 1 && consoleCues.has(Number(change.cue)) && !plan.deletions.some(cue => Number(cue) === Number(change.cue));
            if (keep) await (connection.edit ? connection.edit(request.expectedSource, ['copy', target, change.cue, target, change.cue, 'o', 0, remoteExport, scratch, 1])
              : this.call(connection, `${this.guard(layoutRequest)}${copyExportedCue(remoteExport, target, change.cue, change.cue, scratch, `${file}_attrs`, 'o', true)}return 'kept'`));
            for (const [index, ref] of (change.refs ?? []).entries()) {
              const mode = index || keep ? 'merge' : 'o';
              // A merge may already have cleared or changed this song's Cue. Read self-references
              // from the guarded write-before export, never from the partially written Sequence.
              const nativeFile = selectedCopies.get(ref)?.file ?? (ref.sequence === target ? remoteExport : null);
              const copy = nativeFile
                ? copyExportedCue(nativeFile, target, ref.cue, change.cue, scratch, `${file}_source`, mode)
                : `assert(gma.show.getobj.handle('Sequence ${ref.sequence} Cue ${ref.cue}'),'Source Cue missing');gma.cmd('Copy Sequence ${ref.sequence} Cue ${ref.cue} At Sequence ${target} Cue ${change.cue} /status=${ref.includeTracking === true} /${mode} /nc');`;
              await (connection.edit ? connection.edit(request.expectedSource, ['copy', target, change.cue, ref.sequence, ref.cue, mode, Number(ref.includeTracking === true), nativeFile ?? '', scratch, 0, change.name])
                : this.call(connection, `${this.guard(layoutRequest)}${copy}gma.cmd(${decode(`Label Sequence ${target} Cue ${change.cue} "${change.name}"`)});return 'copied'`));
            }
            // The initial import names every Cue. A Copy sets its name in the same guarded command.
            // Only an in-place rename without a source still needs a separate Label.
            if (copyInPlace && !change.refs?.length) {
              await (connection.edit ? connection.edit(request.expectedSource, ['label', target, change.cue, change.name])
                : this.call(connection, `${this.guard(layoutRequest)}gma.cmd(${decode(`Label Sequence ${target} Cue ${change.cue} "${change.name}"`)});return 'labelled'`));
            }
            progress('previews', changeIndex + 1, plan.changes.length, `已写入 Sequence ${target} Cue ${change.cue}`);
          }
        }
        if (needsLayoutItem) {
          let slot = beforeLayout?.value.items.length ?? 0;
          const position = (i: number) => ({ x: i % request.settings.columns * 2, y: -Math.floor(i / request.settings.columns) * 2 });
          while (slot < 10000 && beforeLayout?.value.items.some(item => Math.abs(item.x - position(slot).x) < item.width / 2 + .5 && Math.abs(item.y - position(slot).y) < item.height / 2 + .5)) slot++;
          if (slot >= 10000) throw new Error('Layout 没有可用位置');
          if (!beforeLayout && !connection.edit) await this.call(connection, `${this.guard(layoutRequest)}assert(not gma.show.getobj.handle('Layout ${layoutRequest.layout}'),'Layout occupied');gma.cmd('Import ${file}_layout.xml At Layout ${layoutRequest.layout} /nc'..${ma2ExchangePath});gma.cmd(${decode(`Label Layout ${layoutRequest.layout} "${request.settings.name}"`)});${removeFiles(`${file}_layout`)}return 'layout'`);
          else if (beforeLayout) { const current = await this.snapshot(connection, layoutRequest); if (!current || canonical(current.xml) !== canonical(beforeLayout.xml)) throw new Error('Layout 有变化，序列已保留，请检查后重新读取'); }
          const { x, y } = position(slot);
          await (connection.edit ? connection.edit(request.expectedSource, ['place', target, layoutRequest.layout, x, y, beforeLayout ? '' : file + '_layout', request.settings.name])
            : this.call(connection, `${this.guard(layoutRequest)}gma.cmd('Assign Sequence ${target} At Layout ${layoutRequest.layout} /x=${x} /y=${y}');return 'assigned'`));
          await writeFileAtomically(this.ownershipFile, JSON.stringify([...layoutOwners.filter(value => value.key !== layoutKey), { key: layoutKey, projectId: request.projectId, name: beforeLayout?.value.name ?? request.settings.name }]));
        }
      }
      progress('verification', 0, 1, `读取序列 ${target}，确认名称、内容和位置`);
      // Kept on the console: a failed check leaves it beside the write-before export as evidence.
      const readback = changed ? await readSequence(target, 'verification', `读取序列 ${target}`) : null;
      const readbackFile = readback ? `tblink_library_${readback.requestId}` : null;
      // Without a write the console still holds the Sequence as read before it.
      const verifiedXml = readback ? canonical(readback.response) : remoteXml;
      if (verifiedXml === null) throw new Error('没有读回歌曲序列');
      const report = inspectMa2SequenceXml(verifiedXml).sequences[0]!;
      if (report.number !== target || report.name !== plan.name) throw new Error('控台上歌曲序列的名称和写入的不一致');
      const expectedReport = changes.length ? inspectMa2SequenceXml(desired).sequences[0]! : null;
      const changedNumbers = new Set(changes.map(change => Number(change.cue)));
      if (remoteXml && remoteXml !== verifiedXml) {
        const deleted = new Set(plan.deletions);
        const retained = inspectMa2SequenceXml(remoteXml).sequences[0]!.cues.map(cue => cue.number)
          .filter(number => !changedNumbers.has(Number(number)) && !deleted.has(number));
        verifyMa2RetainedCues(remoteXml, verifiedXml, retained);
      }
      const actualData = changes.length ? inspectMa2SequenceCueData(verifiedXml, report.cues.filter(cue => changedNumbers.has(Number(cue.number))).map(cue => cue.index)) : new Map<number, Map<string, Record<string, string>>>();
      if (selectedCopies.size) await (connection.edit ? connection.edit(request.expectedSource, ['cleanup', ...[...selectedCopies.values()].map(c => c.file)])
        : this.call(connection, `${this.guard(layoutRequest)}${removeFiles(...[...selectedCopies.values()].map(copy => copy.file))}return 'cleaned'`));
      const expectedData = expectedReport ? inspectMa2SequenceCueData(desired, expectedReport.cues.filter(cue => changedNumbers.has(Number(cue.number))).map(cue => cue.index)) : new Map<number, Map<string, Record<string, string>>>();
      for (const change of changes) {
        const actual = report.cues.find(cue => Number(cue.number) === Number(change.cue));
        const expected = expectedReport?.cues.find(cue => Number(cue.number) === Number(change.cue));
        const normalize = (value: Map<string, Record<string, string>>) => JSON.stringify([...value].sort(([a],[b]) => a.localeCompare(b)).map(([key,layers]) => [key,Object.entries(layers).sort(([a],[b]) => a.localeCompare(b))]));
        if (!actual || !expected) throw new Error(`控台没有读到预期的 Cue ${change.cue}；实际编号：${report.cues.slice(0, 12).map(cue => cue.number).join('、') || '无'}，尚未确认同步`);
        if (actual.name !== change.name) throw new Error(`控台上 Cue ${change.cue} 的名称和写入的不一致`);
        if (normalize(actualData.get(actual.index)!) !== normalize(expectedData.get(expected.index)!)) {
          const refs = plan.changes.find(value => Number(value.cue) === Number(change.cue))?.refs ?? [];
          throw new Error(copiedOnConsole && refs.length
            ? `Cue ${change.cue} 的灯光内容和来源 ${refs.map(ref => `序列 ${ref.sequence} · Cue ${ref.cue}`).join(' + ')} 对不上：控台上的来源可能在同步期间被改过，请检查来源后重新同步`
            : `控台上 Cue ${change.cue} 的内容和写入的不一致`);
        }
      }
      const actualNumbers = new Set(report.cues.map(cue => cue.number));
      if (plan.deletions.some(number => actualNumbers.has(number) && !changedNumbers.has(Number(number)))) throw new Error('歌曲 Cue 没有从控台删干净');
      // The show record the project holds, or the one recorded here when the project never received it.
      const previousTimecode = request.binding?.timecode ?? owners.find(owner => owner.key === key && owner.projectId === request.projectId && owner.itemId === request.itemId)?.binding?.timecode;
      const executor = executorPage && destination ? await assignMa2SongExecutor(connection.edit ? rawConnection : connection, bridge, request, target, destination, this.show, signal) : undefined;
      if (nativeSong && clearing && destination?.assigned && executor && request.timecodeStartMs === undefined) {
        const page = await readMa2ExecutorPage(bridge, { network: request.network, expectedSource: request.expectedSource, page: Number(executor.split('.')[0]) });
        if (!page.items.some(item => item.slot === destination.slot && item.sequence === target)) throw new Error(`Cue 已写入，执行器 ${executor} 的分配还没确认`);
      }
      const afterLayout = executorPage ? null : changed ? await this.snapshot(connection, layoutRequest) : beforeLayout;
      if (!executorPage && !afterLayout?.value.items.some(item => item.sequence === target)) throw new Error('Layout 里没有读到这首歌的序列');
      // Without a write the directory read at the start still lists this Sequence as it is.
      const after = changed ? await this.directory(bridge, layoutRequest, [target]) : directory;
      const songEntry = after.entries.find(entry => entry.target === target);
      if (!songEntry) throw new Error(`控台上没有读到刚核对的序列 ${target}，请重新确认这首歌`);
      const verifiedDirectory = { ...after, entries: [songEntry] };
      const readAt = new Date().toISOString();
      progress('verification', 1, 1, `${executor ? `执行器 ${executor}` : `Layout ${layoutRequest.layout}`} · 序列 ${target} 已确认`);
      const nativeXml = readback?.response ?? remote?.response ?? verifiedXml;
      const large = Buffer.byteLength(nativeXml) > MA2_PLAIN_SEQUENCE_BYTES;
      const baselineXml = large ? await storeMa2Sequence(nativeXml) : verifiedXml;
      const result = ma2SongSyncResultSchema.parse({ binding: { endpoint, show: directory.show, layout: executorPage ? null : layoutRequest.layout, ...(executor ? { executor } : {}), sequence: target, name: report.name, baselineXml,
          // The Timecode show record and the times it fires stay until the show is written again below.
          ...(plan.preservedSourceCues && { preservedSourceCues: plan.preservedSourceCues }),
          ...(plan.emptySequenceCue && { emptySequenceCue: plan.emptySequenceCue }),
          points: plan.points.map(point => { const old = request.binding?.points.find(value => value.id === point.id); return { ...point, ...(old?.atMs === undefined ? {} : { atMs: old.atMs }), ...(old?.enabled === false ? { enabled: false } : {}) }; }),
          ...previousTimecode ? { timecode: previousTimecode } : {} },
        library: { directory: verifiedDirectory, readAt, sequences: [{ sequence: target, name: report.name, cues: report.cues }], errors: [], fixtureDetails: 'included', fixtureUsage: inspectMa2CueFixtures(verifiedXml), cueAttributes: inspectMa2CueAttributes(verifiedXml, readAt, true, large ? 'summary' : 'content') },
        libraryDirectoryScope: 'song', layout: afterLayout?.value ?? null, backupFile, changed, ...consoleEdits ? { consoleEdits } : {},
        remoteRevision: createHash('sha256').update(verifiedXml).digest('hex') });
      // Persist the verified binding before returning. If the renderer closes or
      // saving the project fails, the next explicit check recovers this position.
      const previousOwner = owners.find(owner => owner.key === key);
      const reindexedTimecode = resetTimecode ?? (wrote && currentTimecode && remoteXml
        ? ma2TimecodeAfterCueReindex(currentTimecode.xml, inspectMa2SequenceXml(remoteXml).sequences[0]!, report, executor, nativeSong ? deletedNumbers : undefined) : undefined);
      const reindexedDigest = resetDigest ?? pendingReindex;
      if (changed || JSON.stringify(previousOwner?.binding) !== JSON.stringify(result.binding) || previousOwner?.conflicts !== undefined) {
        await writeFileAtomically(ownership, JSON.stringify([...owners.filter(owner => owner.key !== key), { key, projectId: request.projectId, itemId: request.itemId, inputHash, originalPoints, requestedDestination, ...(request.timecodeStartMs !== undefined && executor && { pendingTimecode: true, reindexedDigest }), binding: result.binding }]));
      }
      // The song check takes over the post-write export as its baseline. When nothing was written, the
      // export read before planning still is the console as verified, so the check takes that one and
      // never reads the Sequence over Telnet a second time; a copy of the check's own baseline already is one.
      const checkExport = readbackFile ?? (!changed && readOverTelnet ? remoteExport : null);
      const adopted = checkExport && adoptReadback ? await adoptReadback(checkExport, result) : false;
      // The write-before export and any name backups join this Sequence's rotation once the sync is
      // confirmed; so does every export the song check did not take over.
      const backups = [...remoteExport && !(adopted && checkExport === remoteExport) ? [remoteExport] : [], ...labelBackups, ...readbackFile && !adopted ? [readbackFile] : []];
      if (backups.length) await this.backups.record(rawBridge, { console: endpoint, object: `Sequence ${target}`, files: backups });
      if (request.timecodeStartMs === undefined || !executor) return result;
      // The Sequence is confirmed and recorded, so a failure from here on concerns only the show.
      wrote = false;
      progress('verification', 1, 1, `写入本曲时间码节目 · 序列 ${target}`);
      const times = new Map(request.points.map(point => [point.id, point.atMs]));
      const enabled = new Map(request.points.map(point => [point.id, point.enabled !== false]));
      const journal = (binding: Ma2SongSyncResult['binding'], pendingTimecode = false): Promise<void> => writeFileAtomically(ownership, JSON.stringify([...owners.filter(owner => owner.key !== key), { key, projectId: request.projectId, itemId: request.itemId, inputHash, originalPoints, requestedDestination, ...(pendingTimecode && {pendingTimecode: true}), binding }]));
      const written = await writeMa2SongTimecode(bridge, { previous: previousTimecode, requestedNumber: request.destination?.timecode, currentTimecode, reindexedTimecode, sequence: target, executor, startMs: request.timecodeStartMs, lengthMs: request.timecodeLengthMs, name: report.name ?? toConsoleLabel(request.name), version: directory.version,
        cues: result.binding.points.filter(point => enabled.get(point.id) !== false).map(point => {
          const cue = report.cues.find(value => Number(value.number) === Number(point.cue));
          if (!cue) throw new Error(`这首歌的时间码节目没有写入：控台的序列 ${target} 里没有 Cue ${point.cue}`);
          return { atMs: times.get(point.id)!, cueIndex: cue.index, number: cue.number, name: cue.name };
        }), created: timecode => journal({ ...result.binding, timecode }, true) });
      const timed = ma2SongSyncResultSchema.parse({ ...result, binding: { ...result.binding, timecode: written.timecode, points: result.binding.points.map(point => ({ ...point, atMs: times.get(point.id)!, ...(enabled.get(point.id) === false ? { enabled: false } : { enabled: undefined }) })) } });
      await journal(timed.binding);
      if (written.backup) await this.backups.record(rawBridge, { console: endpoint, object: `Timecode ${written.timecode.number}`, files: [written.backup] });
      timecodeConfirmed?.({ number: written.timecode.number, xml: written.xml, ...(currentTimecode?.number === written.timecode.number && { previousXml: currentTimecode.xml }) });
      return timed;
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      // The guard runs before anything is written: the console changed the song's Sequence meanwhile.
      if (collision === 'changed') throw new Error(`${MA2_SONG_COLLISION}：序列 ${target} 在控台上刚被改过，这次没有写入`, { cause });
      if (collision === 'occupied') throw new Error(`${MA2_SONG_COLLISION}：序列 ${target} 在控台上刚被占用，这次没有写入，下次同步换一个空编号`, { cause });
      const unconfirmed = wrote ? `序列 ${target} 的写入结果需要确认，原位置和备份 ${backupFile || '新建对象记录'} 已保留。` : '';
      // A wait keeps its own opening first, so the window knows it is only waiting (isShowWait).
      throw new Error(isShowWait(cause) ? `${message}${unconfirmed}` : `${unconfirmed}${message}`, { cause });
    }
    finally { clearTimeout(timer!); this.busy = false; }
  }

  private async readOwners(): Promise<z.infer<typeof ownersSchema>> {
    try { return ownersSchema.parse(JSON.parse(await readFile(this.ownershipFile, 'utf8'))); }
    catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []; throw error; }
  }
  prepareXml(connection: Connection | Ma2StepConnection, request: Ma2LayoutReadRequest, file: string, xml: string, report?: (completed: number, total: number) => void): Promise<void> {
    return ma2Step(connection, () => this.writeXml(connection, request, file, xml, report));
  }
  private async writeXml(connection: Connection, request: Ma2LayoutReadRequest, file: string, xml: string, report?: (completed: number, total: number) => void): Promise<void> {
    const bytes = Buffer.from(xml);
    if (connection.edit) {
      report?.(0, bytes.length);
      await connection.edit(request.expectedSource, ['stage', file, xml]);
      report?.(bytes.length, bytes.length);
      return;
    }
    if (bytes.length > 8192 && ma2UsesLocalFiles(request.network.host)) {
      report?.(0, bytes.length);
      await this.stageLocalXml(connection, request, file, bytes);
      report?.(bytes.length, bytes.length);
      return;
    }
    const chunkSize = 360;
    const packed = packMa2Bytes(bytes, 2048);
    // The decoder setup also uses console lines. Use it only when it saves more lines than it costs.
    const compressed = bytes.length - packed.length >= chunkSize * 4;
    const payload = compressed ? packed : bytes;
    const writer = `TBLINK_W_${randomBytes(12).toString('hex')}`;
    report?.(0, payload.length);
    // Create an app-owned staging file before accepting bytes. An interrupted transfer
    // releases its decoder and partial file even if the client can no longer send cleanup.
    const expireWriter = [
      'local function arm(delay)',
      'local first=true;gma.timer(function()',
      'if first then first=false;return end;if not _G[k] then return end;',
      'local left=120-(gma.gettime()-w.at);',
      'if left>0 then arm(left) else _G[k]=nil;os.remove(p) end',
      'end,delay,2) end;arm(120);'
    ].join(' ');
    await this.call(connection, `${this.guard(request)}local p=gma.show.getvar('PATH')..'/importexport/${file}.xml';local f=assert(io.open(p,'wb'));assert(f:close());local k='${writer}';local w={p=p,at=gma.gettime()};_G[k]=w;${expireWriter}return 'prepared'`);
    if (compressed) {
      const [a, z] = ma2AdlerSums(bytes);
      const prefix = `${writer}:D:`;
      // A decoder is private to this upload. Installing it in one short native line avoids
      // sending the decoder's own code as many hex fragments before every small song.
      const prepare = `${ma2LzwDecoder}local size=0;${writer}.expand=function(s,e)local co=coroutine.create(function()local x,a,z=expand(s);size=size+#x;if e then assert(size==${bytes.length} and a==${a} and z==${z},'Incomplete file') end;return x end);local ok,x;repeat ok,x=coroutine.resume(co);assert(ok,x) until coroutine.status(co)=='dead';return x end;`;
      const reply = await connection.command(`Lua "${prepare}gma.echo('${prefix}OK')"`, text => ma2ResponseLine(text, prefix));
      if (reply !== 'OK') throw new Error('控台没有准备好接收歌曲的 Cue');
    }
    const decode = compressed ? 'local decode=assert(w.expand);w.expand=nil;' : 'local decode=unhex;';
    const data = compressed ? 'decode(unhex(h),e)' : 'decode(h)';
    await this.call(connection, `local k='${writer}';local w=assert(_G[k]);${decode}local n=0;_G[k]=function(i,h,e)local ok,r=pcall(function()assert(i==n);local d=${data};local f=assert(io.open(w.p,'ab'));local ok,err=f:write(d);local c,msg=f:close();assert(ok,err);assert(c,msg);n=n+1;w.at=gma.gettime() end);if not ok then os.remove(w.p) end;if e or not ok then _G[k]=nil end;gma.echo(k..':'..i..':'..(ok and 'OK' or 'ERR:'..tostring(r)))end;return 'ready'`);
    for (let offset = 0, index = 0; offset < payload.length; offset += chunkSize, index++) {
      const prefix = `${writer}:${index}:`;
      const end = Math.min(offset + chunkSize, payload.length);
      const result = await connection.command(`Lua "if ${writer} then ${writer}(${index},'${payload.subarray(offset, end).toString('hex')}'${end === payload.length ? ',1' : ''}) else gma.echo('${prefix}ERR:missing') end"`, text => ma2ResponseLine(text, prefix));
      if (result !== 'OK') throw new Error(`控台没有确认文件写入：${result.replace(/^ERR:/, '')}`);
      report?.(end, payload.length);
    }
  }

  /** onPC on this computer can open the same private file. Publish it only after onPC validates it. */
  private async stageLocalXml(connection: Connection, request: Ma2LayoutReadRequest, file: string, bytes: Buffer): Promise<void> {
    const guard = this.guard(request);
    const folder = await this.call(connection, `${guard}return gma.show.getvar('PATH')..'/importexport'`);
    if (!/^[a-z]:[\\/]/i.test(folder) || !win32.isAbsolute(folder) || basename(folder) !== 'importexport') throw new Error('本机控台返回的歌曲文件位置无效');
    const temp = `tblink_stage_${randomBytes(16).toString('hex')}.tmp`;
    const path = join(folder, temp);
    const handle = await open(path, 'wx');
    try {
      try { await handle.writeFile(bytes); } finally { await handle.close(); }
      await this.call(connection, `${guard}local p=gma.show.getvar('PATH')..'/importexport/';local tmp=p..'${temp}';local f=assert(io.open(tmp,'rb'));local size=f:seek('end');f:close();assert(size==${bytes.length},'Incomplete file');local dest=p..'${file}.xml';local old=io.open(dest,'rb');if old then old:close();error('Staging file already exists') end;assert(os.rename(tmp,dest));return 'ready'`);
      if (!(await readFile(join(folder, `${file}.xml`))).equals(bytes)) throw new Error('控台收到的歌曲内容不完整，已停止写入');
    } finally { await rm(path, { force: true }); }
  }

  async create(rawConnection: Connection, bridge: Bridge, input: Ma2NewCueRequest): Promise<Ma2NewCueResult> {
    const request = ma2NewCueRequestSchema.parse(input);
    request.name = toConsoleLabel(request.name); request.settings.name = toConsoleLabel(request.settings.name);
    holdForShow(this.show, 'ma2.sync.write');
    if (this.busy) throw new Error('请等当前的控台操作完成');
    const connection = this.held(rawConnection, 'ma2.sync.write');
    if (this.attempted.has(request.requestId)) throw new Error('这个新建请求已经执行过了，请读取控台确认结果');
    this.busy = true;
    let wrote = false;
    const target = request.settings.nextSequence;
    try {
      const layoutRequest = { network: request.network, expectedSource: request.expectedSource, layout: request.settings.layout };
      const directory = await this.directory(bridge, layoutRequest);
      if (directory.entries.some(entry => entry.target === target)) throw new Error(`序列 ${target} 已占用，请设置一个空编号`);
      const old = await this.snapshot(connection, layoutRequest, true);
      const key = `${request.network.host}:${request.network.port}/${request.expectedSource.show}/${request.settings.layout}`;
      let owners: z.infer<typeof ownersSchema>;
      try { owners = ownersSchema.parse(JSON.parse(await readFile(this.ownershipFile, 'utf8'))); }
      catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') owners = []; else throw error; }
      const owner = owners.find(value => value.key === key);
      if (old && (owner?.projectId !== request.projectId || owner.name !== old.value.name)) throw new Error(`Layout ${request.settings.layout} 已有其他内容，请设置空的专用 Layout 编号`);
      const selectedFiles = new Map<number, string>();
      const occupied = new Set(directory.entries.map(entry => entry.target));
      let scratch = 9989;
      while (scratch > 0 && (scratch === target || occupied.has(scratch))) scratch--;
      const combined=new Map<string,Record<string,string>>();
      if (request.content.kind === 'combine') for (const [index, ref] of request.content.cues.entries()) {
        const selected = ref.valueEdits || ref.attributes ? await readSelectedCue(bridge, { ...ref, attributes: ref.attributes }, request.expectedSource) : undefined;
        if (selected) {
          if (!scratch) throw new Error('控台没有空闲序列，无法复制选中的灯具属性');
          selectedFiles.set(index, selected.file);
        }
        const sourceXml = selected?.xml ?? await bridge.request('SEQCUES', ref.sequence, (ref.includeTracking ? 'status:' : '') + Number(ref.cue).toFixed(3));
        const report = inspectMa2SequenceXml(sourceXml);
        const cue=resolveMa2CueNumber(ref.sequence, ref.cue, [report]);
        for(const [channel,layers] of inspectMa2CueData(sourceXml,cue.cueIndex))combined.set(channel,{...combined.get(channel),...layers});
      }
      let slot = old?.value.items.length ?? 0;
      const position=(index:number)=>({x:(index%request.settings.columns)*2,y:-Math.floor(index/request.settings.columns)*2});
      while(slot<10000 && old?.value.items.some(item=>Math.abs(item.x-position(slot).x)<item.width/2+.5 && Math.abs(item.y-position(slot).y)<item.height/2+.5))slot++;
      if(slot>=10000)throw new Error('专用 Layout 已没有可用位置');
      const {x,y}=position(slot);
      const blankFile = `tblink_newcue_${request.requestId.replaceAll('-','')}`;
      const xml = emptyMa2SequenceXml(target, directory.version);
      // One file written in parts is one step.
      const prepareXml=(file:string,text:string):Promise<void>=>connection.step(async()=>{
        if (connection.edit) { await connection.edit(request.expectedSource, ['stage', file, text]); return; }
        await this.call(connection, `${this.guard(layoutRequest)}local f=assert(io.open(gma.show.getvar('PATH')..'/importexport/${file}.xml','wb'));f:close();return 'prepared'`);
        const bytes=Buffer.from(text);
        for(let offset=0;offset<bytes.length;offset+=128)await this.call(connection, `local f=assert(io.open(gma.show.getvar('PATH')..'/importexport/${file}.xml','ab'));f:write(unhex('${bytes.subarray(offset,offset+128).toString('hex')}'));f:close();return 'prepared'`);
      });
      if(request.content.kind==='combine')await prepareXml(blankFile,xml);
      if(!old)await prepareXml(`${blankFile}_layout`,emptyMa2LayoutXml(request.settings.layout,directory.version));
      const setup = request.content.kind === 'combine'
        ? `gma.cmd(${decode(`Import "${blankFile}.xml" At Sequence ${target} /nc`)}..${ma2ExchangePath});`
        : `gma.cmd('Store Sequence ${target} Cue 1 /use=${request.content.use} /keepactive /nc');`;
      // A single guarded command owns object creation. Each merge below only touches this new object.
      const layoutCheck = old ? `assert(o.handle('Layout ${request.settings.layout}'),'Layout missing');gma.cmd('Export Layout ${request.settings.layout} ${blankFile}_check /o'..${ma2ExchangePath});local function read(n)local f=assert(io.open(gma.show.getvar('PATH')..'/importexport/'..n..'.xml','rb'));local s=f:read('*a');f:close();return s:gsub('<Info[^>]* />',''):gsub('>[%s]+<','><') end;assert(read('${old.file}')==read('${blankFile}_check'),'Layout changed');` : `assert(not o.handle('Layout ${request.settings.layout}'),'Layout occupied');`;
      this.attempted.add(request.requestId); wrote = true;
      await (connection.edit ? connection.edit(request.expectedSource, ['create', target, layoutRequest.layout, old?.file.slice(14) ?? '', request.content.kind === 'combine' ? 'combine' : request.content.use, blankFile])
        : this.call(connection, `${this.guard(layoutRequest)}local o=gma.show.getobj;assert(not o.handle('Sequence ${target}'),'Sequence occupied');${layoutCheck}${setup}assert(o.handle('Sequence ${target} Cue 1'),'Cue creation failed');${removeFiles(blankFile, `${blankFile}_check`)}return 'created'`));
      if (request.content.kind === 'combine') for (const [index, ref] of request.content.cues.entries()) {
        const selected = selectedFiles.get(index);
        const copy = selected ? copyExportedCue(selected, target, ref.cue, '1', scratch, blankFile + '_pick', 'merge') + removeFiles(selected)
          : `assert(gma.show.getobj.handle('Sequence ${ref.sequence} Cue ${ref.cue}'),'Source Cue missing');gma.cmd('Copy Sequence ${ref.sequence} Cue ${ref.cue} At Sequence ${target} Cue 1 /status=${ref.includeTracking === true} /merge /nc');`;
        await (connection.edit ? connection.edit(request.expectedSource, ['copy', target, 1, ref.sequence, ref.cue, 'merge', Number(ref.includeTracking === true), selected ?? '', scratch, 0])
          : this.call(connection, `${this.guard(layoutRequest)}${copy}return 'merged'`));
      }
      if (connection.edit) {
        if (selectedFiles.size) await connection.edit(request.expectedSource, ['cleanup', ...selectedFiles.values()]);
        await connection.edit(request.expectedSource, ['label', target, '', request.name]);
        await connection.edit(request.expectedSource, ['label', target, 1, request.name]);
      } else await this.call(connection, `${this.guard(layoutRequest)}gma.cmd(${decode(`Label Sequence ${target} "${request.name}"`)});gma.cmd(${decode(`Label Sequence ${target} Cue 1 "${request.name}"`)});return 'labelled'`);
      if(request.content.kind==='combine') {
        const actual=inspectMa2CueData(await bridge.request('SEQUENCE',target),1);
        const normalized=(value:Map<string,Record<string,string>>):string=>JSON.stringify([...value].sort(([a],[b])=>a.localeCompare(b)).map(([key,layers])=>[key,Object.entries(layers).sort(([a],[b])=>a.localeCompare(b))]));
        if(normalized(actual)!==normalized(combined))throw new Error('合成后的灯具属性和选的 Cue 不一致，没有加入 Layout；请检查 World、Filter 或 Cue Part');
      }
      const library = await readMa2EffectLibrary(bridge, this.show, undefined, undefined, [target], request.expectedSource, 'attributes', connection.edit ? rawConnection : connection);
      const cue = library.sequences[0]?.cues[0];
      if (library.errors.length || !cue || cue.name !== request.name || (request.content.kind !== 'combine' || combined.size > 0) && !library.cueAttributes?.some(value => value.attributes.length)) throw new Error('新 Cue 里没有读到灯具属性，没有加入 Layout。请检查控台的 Programmer、World 和 Store Filter');
      await (connection.edit ? connection.edit(request.expectedSource, ['place', target, request.settings.layout, x, y, old ? '' : blankFile + '_layout', request.settings.name])
        : this.call(connection, `${this.guard(layoutRequest)}${old ? '' : `assert(not gma.show.getobj.handle('Layout ${request.settings.layout}'),'Layout occupied');gma.cmd(${decode(`Import "${blankFile}_layout.xml" At Layout ${request.settings.layout} /nc`)}..${ma2ExchangePath});gma.cmd(${decode(`Label Layout ${request.settings.layout} "${request.settings.name}"`)});${removeFiles(`${blankFile}_layout`)}`}gma.cmd('Assign Sequence ${target} At Layout ${request.settings.layout} /x=${x} /y=${y}');return 'assigned'`));
      const after = await this.snapshot(connection, layoutRequest);
      if (!after || !after.value.items.some(item => item.sequence === target) || old && old.value.items.some((item,index) => JSON.stringify(item) !== JSON.stringify(after.value.items[index]))) throw new Error('控台上的 Layout 和写入的不一致，请到控台检查（没有自动重试）');
      await writeFileAtomically(this.ownershipFile, JSON.stringify([...owners.filter(value=>value.key!==key),{key,projectId:request.projectId,name:after.value.name}]));
      return ma2NewCueResultSchema.parse({ layout: after.value, sequence: target, cue: '1.000', library, backupFile: old ? `${old.file}.xml` : '' });
    } catch (error) {
      const created = wrote ? `序列 ${target} 可能已经创建，控台上的结果已保留，请先读取控台确认，不会自动重试。` : '';
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(isShowWait(error) ? `${message}${created}` : `${created}${message}`, { cause: error });
    } finally { this.busy = false; }
  }
}
