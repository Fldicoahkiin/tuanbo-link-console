import { installedFactoryEffects } from './ma2-effect-library-file';
import { createHash, randomUUID } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import { Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { constants, createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, realpath, rename, rm, stat, unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { compileMusicLook, compileStageCue, alignedRigSteps, compileLightingScore, reconcileStageDraft, sameStageInstallation, stageWriteTargets, writableStageRows } from '@tb/core/link';
import { lightingScoreSchema, previousStageScoreSchema, stagePlanSchema, stageSaveSchema, unfinishedStageSchema, type LiveRig, type RigEffectRequest, type StageInventory, type StageRow, type StageSave, type StageSession } from '@tb/schema';
import { writeFileAtomically } from './atomic-file';
import { openPerastageScene } from './perastage-scene';
import { applyStageFixtureType, readStageFixtureType, readStageInventory } from './ma2-stage-inventory';
import { ma2LuaString } from './ma2-lua-command';
import { importScore, readBackScore, stageDimmers, type NativeLightingScore } from './ma2-dimmer-sequence';
import { stagePoseEdits, verifyStage } from './ma2-stage-geometry';
import { StageIdentification } from './ma2-stage-identification';
import { z } from 'zod';

export function requireStageShowPath(path: string): string {
  if (!path.toLowerCase().endsWith('.show.gz')) throw new Error('请选择 grandMA2 的 .show.gz 文件');
  return path;
}

export type StageEdit = (fields: readonly (string | number)[], release?: boolean, expectedShow?: string) => Promise<string>;
export type StageRun = ((script: string, reply?: 'show-file') => Promise<string>) & { edit?: StageEdit; selectedKey?: string };

function selectedRun(run: StageRun, edit?: StageEdit, show?: string, key?: string): StageRun {
  const check = show ? `assert(gma.show.getvar('SHOWFILE')==${ma2LuaString(show)},'Show 已变化，请刷新选灯');` : '';
  const guarded: StageRun = body => run(check + body);
  if (edit) guarded.edit = fields => edit(fields, false, show);
  if (key) guarded.selectedKey = key;
  return guarded;
}
type Working = { session: StageSession; directory: string; draft: string; generation: number; live?: StageInventory };
const unique = () => randomUUID().replaceAll('-', '');
const guard = (name: string) =>
  `assert(gma.show.getvar('SHOWFILE'):lower()==${ma2LuaString(name.toLowerCase())},'Show changed');`;
const shows = (dir: string, name: string) => join(dir, 'shows', name + '.show.gz');
const stageEvidencePath = (source: string) => source.replace(/\.show\.gz$/i, '.stage.json');
function verifyDraftMembers({ plan, inventory, unfinished }: Pick<StageSession, 'plan' | 'inventory' | 'unfinished'>) {
  const known = new Set(inventory.fixtures.map(f => f.id));
  if (plan.rows.some(row => row.fixtures.some(f => !known.has(f.id))) ||
      (unfinished && (!known.has(unfinished.chosen) || unfinished.selection.some(id => !known.has(id)) ||
        unfinished.fixtures.some(f => !known.has(f.id))))) throw new Error('草图包含当前 Show 以外的灯号');
}
const savedLayoutSchema = z.object({ version: z.literal(1), showHash: z.string(), plan: stagePlanSchema, material: z.unknown(), previousScore: z.unknown() });
function readPreviousScore(evidence: z.infer<typeof savedLayoutSchema>) {
  if (evidence.material === undefined && evidence.previousScore === undefined) return {};
  let template = evidence.previousScore;
  if (evidence.material !== undefined) {
    const material = z.object({ score: lightingScoreSchema }).safeParse(evidence.material);
    if (material.success) {
      const { score } = material.data;
      const byAnchor = new Map(evidence.plan.rows.map(row => [row.fixtures[0]!.id, row]));
      template = { score, members: score.rows.map(id => byAnchor.get(id)?.fixtures.map(f => f.id)) };
    } else return { warning: '上次编排的动作记录不完整。可以按当前灯排重新编排。' };
  }
  const parsed = previousStageScoreSchema.safeParse(template);
  return parsed.success ? { previousScore: parsed.data } : { warning: '上次编排的选灯记录不完整。可以按当前灯排重新编排。' };
}
const localDraftSchema = z.union([
  z.object({ plan: stagePlanSchema, unfinished: unfinishedStageSchema }).strict(),
  stagePlanSchema.transform(plan => ({ plan })),
]);
export async function readStageDraft(draft: string, source: string, hash: string): Promise<Pick<StageSession, 'plan' | 'previousScore' | 'unfinished'> & { warning?: string }> {
  const path = stageEvidencePath(source);
  const local = await exists(draft) ? localDraftSchema.parse(JSON.parse(await readFile(draft, 'utf8'))) : undefined;
  const fallback = local ?? { plan: { version: 1 as const, audience: null, rows: [] } };
  if (!(await exists(path))) return fallback;
  try {
    if ((await stat(path)).size > 32 * 1024 * 1024) throw new Error('配套文件超过 32 MB');
    const evidence = savedLayoutSchema.parse(JSON.parse(await readFile(path, 'utf8')));
    if (evidence.showHash !== hash) throw new Error('配套文件对应另一份 Show');
    return { ...(local ?? { plan: evidence.plan }), ...readPreviousScore(evidence) };
  } catch (error) {
    return { ...fallback, warning: (local ? '已采用本机保存的灯位草图。' : '已读取 Show 本身的灯位。') + '随附的灯排资料未采用。' +
      (error instanceof z.ZodError || error instanceof SyntaxError ? '配套文件格式无法识别。' : String(error)) };
  }
}
async function exists(path: string) {
  try {
    await stat(path);
    return true;
  } catch (e) {
    if (e instanceof Error && 'code' in e && e.code === 'ENOENT') return false;
    throw e;
  }
}

async function completeShow(path: string) {
  let size = 0,
    header = Buffer.alloc(0);
  const digest = createHash('sha256');
  await pipeline(
    createReadStream(path),
    createGunzip(),
    new Writable({
      write(chunk: Buffer, _encoding, next) {
        size += chunk.length;
        digest.update(chunk);
        if (header.length < 16) header = Buffer.concat([header, chunk.subarray(0, 16 - header.length)]);
        next(size > 2 * 1024 ** 3 ? new Error('Show 解压后超过 2 GB') : undefined);
      },
    }),
  );
  if (header.subarray(0, 8).toString('ascii') !== 'MA DATA\0' || header[11] !== 3 || (header[10] ?? 255) > 7)
    throw new Error('请选择 onPC 3.7.0.5 可以打开的 grandMA2 Show');
  return digest.digest('hex');
}
async function waitForSavedShow(dir: string, name: string) {
  const path = shows(dir, name);
  for (let i = 0; i < 120; i++) {
    try {
      return await completeShow(path);
    } catch (e) {
      if (!(e instanceof Error && 'code' in e && ['ENOENT', 'EBUSY', 'Z_BUF_ERROR'].includes(String(e.code)))) throw e;
    }
    await wait(250);
  }
  throw new Error('onPC 尚未完整保存 Show：' + path);
}

export class Ma2StageService {
  private lastVerified: {path: string; hash: string} | null = null;
  private savedMaterial: {
    token: string;
    directory: string;
    generation: number;
    show: string;
    material: { number: number; label: string };
    score: NativeLightingScore;
  } | null = null;
  private rig: { snapshot: LiveRig; directory: string; generation: number } | null = null;
  private working: Working | null = null;
  private busy = false;
  private identify = new StageIdentification();
  private prepared?: {
    generation: number; version: string; midi: boolean; ready: ReturnType<StageIdentification['prepareSelected']>;
  } | undefined;
  constructor(
    private readonly connect: (purpose?: 'layout' | 'preview' | 'selection') => {
      version: string;
      run: StageRun;
      edit?: StageEdit;
      release: StageRun;
      generation: number;
      directory: () => Promise<string>;
    },
    private readonly drafts: string,
    private readonly notice: (message: string) => void = console.warn,
  ) {}

  private async exclusive<T>(operation: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('正在处理灯位，请等这一步完成');
    this.busy = true;
    try {
      return await operation();
    } finally {
      this.busy = false;
    }
  }
  private async loaded(run: StageRun, name: string) {
    for (let i = 0; i < 40; i++) {
      if ((await run("return tostring(gma.show.getvar('SHOWFILE'))", 'show-file')).toLowerCase() === name) return;
      await wait(250);
    }
    throw new Error('onPC 尚未打开指定的 Show，请查看 onPC 的加载提示');
  }
  private async switchShow(run: StageRun, from: string, to: string) {
    await run(guard(from) + `gma.cmd('SelectDrive 1');gma.cmd('LoadShow ${to} /nc');return 'sent'`, 'show-file');
    await this.loaded(run, to);
  }
  private async inventory(run: StageRun, dir: string, show: string, full: boolean | 'desk') {
    const key = 'tbl_inv_' + unique();
    const file = async (pool: string, folder: string, range: string, required: boolean) => {
      const name = key + pool;
      const path = join(dir, folder, name + '.xml');
      const drive = full === 'desk' ? '' : "gma.cmd('SelectDrive 1');";
      await run(guard(show) + drive + `gma.cmd('Export ${range} ${name} /nc');return 'sent'`);
      if (!(await exists(path))) {
        if (full === 'desk' && required) throw new Error('未在本机读到配接，请在 onPC 选择本机盘并检查灯号，或改用 XML。');
        if (required) throw new Error('onPC 没有导出配接，请确认 Show 已加载并含有 Fixture ID');
        return undefined;
      }
      try {
        if ((await stat(path)).size > 32 * 1024 * 1024) throw new Error('灯位导出文件超过 32 MB');
        return await readFile(path, 'utf8');
      } finally {
        await unlink(path);
      }
    };
    const f = await file('f', 'fixtures', 'Fixture 1 Thru 99999', true);
    const groups = full ? await file('g', 'importexport', 'Group 1 Thru 9999', false) : undefined;
    const layouts = full === true ? await file('l', 'importexport', 'Layout 1 Thru 9999', false) : undefined;
    const presets = full === true ? await file('p', 'importexport', 'Preset 2.1 Thru 2.9999', false) : undefined;
    const inventory = readStageInventory(show, f!, groups, layouts, presets);
    if (full === true) {
      const types = [...new Set(inventory.fixtures.flatMap((f) => (f.typeNumber ? [f.typeNumber] : [])))];
      for (const number of types) {
        const xml = await file('t' + number, 'library', 'FixtureType ' + number, false);
        const type = xml && readStageFixtureType(show, number, xml);
        applyStageFixtureType(inventory, number, type || undefined);
        if (!type || inventory.fixtures.some((f) => f.typeNumber === number && !f.dimmerInstances)) {
          inventory.warnings.push('灯型 ' + number + ' 的调光单元未能核对，仍可编辑灯位。');
        }
      }
      const missing = [!groups && 'Group', !layouts && 'Layout', !presets && '位置预置'].filter(Boolean);
      if (missing.length) inventory.warnings.push('本次未取得 ' + missing.join('、'));
    }
    return inventory;
  }
  private async currentStage() {
      const { run, directory, generation } = this.connect('preview');
      const dir = await directory();
      const local = await run("return gma.show.getvar('PATH')");
      if ((await realpath(dir)).toLowerCase() !== (await realpath(local)).toLowerCase())
        throw new Error('请连接本机正在运行的 onPC。');
      const show = await run("return gma.show.getvar('SHOWFILE')");
      if (!show) throw new Error('请先在 onPC 打开要试跑的 Show。');
      return { run, dir, generation, show };
  }
  readDeskStage(check: () => void) {
    return this.exclusive(async () => {
      check();
      const { run, dir, show } = await this.currentStage();
      const guarded: StageRun = script => { check(); return run(script); };
      const inventory = await this.inventory(guarded, dir, show, 'desk');
      await guarded(guard(show) + "return 'ok'");
      check();
      return { show, inventory };
    });
  }
  readLiveRig() {
    return this.exclusive(async () => {
      this.rig = null;
      await this.identify.stop();
      const { run, dir, generation, show } = await this.currentStage();
      const inventory = await this.inventory(run, dir, show, true);
      const camera = await run(guard(show) + "local o=gma.show.getobj;local p=gma.show.property;" +
        "local h=o.handle('Camera 1');if not h or p.get(h,'Name')~='Front' then h=o.handle('Camera Front') end;" +
        "if not h then return 'missing' end;return table.concat({p.get(h,'X'),p.get(h,'Y'),p.get(h,'Z')},',')");
      const xyz = camera.split(',').map(Number);
      if (xyz.length !== 3 || !xyz.every(Number.isFinite)) throw new Error('无法读取 Front 镜头位置，请检查 MA 3D 的 Front 机位。');
      inventory.frontCamera = { x: xyz[0]!, y: xyz[1]!, z: xyz[2]! };
      const snapshot = { token: randomUUID(), show, inventory };
      this.rig = { snapshot, directory: dir, generation };
      return snapshot;
    });
  }
  async selectedLibrary() {
    const { directory } = this.connect('selection');
    return installedFactoryEffects(await directory());
  }
  createPresetMaterial(request: import('@tb/schema').PresetMaterialRequest) {
    const { version, run, edit } = this.connect('selection');
    return this.exclusive(() => this.identify.createMaterial(request, version, selectedRun(run, edit, request.show)));
  }
  private async withSelection<T>(action: (session: { version: string; show: string; run: StageRun; stop: StageRun }) => Promise<T>) {
    const { generation, version, run, edit, release } = this.connect('selection');
    const previous = this.prepared;
    // A panel can start its bank scan while the initial upload is still in flight.
    // Share only that preparation, never the commands or the selection it observed.
    const prepared = previous && previous.generation === generation && previous.version === version && previous.midi === !!edit
      ? previous : { generation, version, midi: !!edit, ready: this.identify.prepareSelected(version, selectedRun(run, edit)) };
    this.prepared = prepared;
    try {
      const { show, key } = await prepared.ready;
      if (!show) throw new Error('请先在控台打开 Show');
      const stop: StageRun = body => release("if gma.show.getvar('SHOWFILE')~=" + ma2LuaString(show) + " then return 'ended' end;" + body);
      if (edit) stop.edit = fields => edit(fields, true, show);
      return await action({ version, show, run: selectedRun(run, edit, show, key), stop });
    } catch (cause) {
      if (this.prepared === prepared) this.prepared = undefined;
      throw cause;
    }
  }
  prepareSelected() {
    return this.withSelection(() => Promise.resolve());
  }
  selectedCoverage(requirements: string[][]) {
    return this.withSelection(({ run, version }) => this.identify.selectedCoverage(requirements, version, run));
  }
  previewSelected(input: import('@tb/schema').SelectedLightRequest, applied?: () => void) {
    return this.exclusive(() => this.withSelection(({ run, show, stop, version }) =>
      this.identify.startSelected(input, show, run, stop, version, applied)));
  }
  saveSelected(request: import('@tb/schema').SelectedCueSave) {
    return this.identify.saveSelected(request);
  }
  previewRigEffect(input: RigEffectRequest) {
    return this.exclusive(async () => {
      const rig = this.rig;
      const { run, release, generation, version } = this.connect('preview');
      if (!rig || input.token !== rig.snapshot.token || generation !== rig.generation)
        throw new Error('连接或灯组已改变，请重新读取当前 Show。');
      const { show, inventory } = rig.snapshot;
      const start: StageRun = body => run(guard(show) + body);
      const stop: StageRun = body => release("if gma.show.getvar('SHOWFILE'):lower()~=" + ma2LuaString(show.toLowerCase()) + " then return 'ended' end;" + body);
      if ('stageCue' in input || 'look' in input) {
        const score = 'stageCue' in input ? compileStageCue(inventory,input.stageCue,input.bpm)
          : compileMusicLook(inventory,input.look,input.bpm,input.cue);
        return this.identify.startMusic(score,inventory,rig.directory,start,stop,version);
      }
      const steps = alignedRigSteps(inventory, input);
      if (!steps.length || steps.length > 200) throw new Error('每次试跑最多 200 步，请缩小选灯范围。');
      const interval = Math.round(60000 * input.beats / input.bpm);
      return this.identify.startFrames([...steps, ...steps], interval, input.level, input.preset,
        inventory, rig.directory, start, stop, version);
    });
  }
  async open(source: string, expectedHash?: string): Promise<StageSession> {
    return this.exclusive(async () => {
      requireStageShowPath(source);
      const { run, generation, directory } = this.connect();
      const dir = await directory();
      if (
        (await realpath(await run("return gma.show.getvar('PATH')"))).toLowerCase() !==
        (await realpath(dir)).toLowerCase()
      )
        throw new Error('连接的 onPC 与本机版本目录不一致');
      const original = await run("return gma.show.getvar('SHOWFILE')");
      if (!original) throw new Error('请先在 onPC 打开一个 Show');
      const token = randomUUID();
      const suffix = token.replaceAll('-', '');
      const show = 'tbl_stage_' + suffix;
      const recovery = 'tbl_before_' + suffix;
      const copy = shows(dir, show);
      await copyFile(source, copy, constants.COPYFILE_EXCL);
      let recoverySaved = false;
      try {
        const hash = await completeShow(copy);
        if (expectedHash && expectedHash !== hash) throw new Error('上次核对的副本已被修改，请用「打开 Show」重新读取。');
        const draft = join(this.drafts, hash + '.json');
        const stored = await readStageDraft(draft, source, hash);
        await this.identify.stop();
        await run(guard(original) + `gma.cmd('SelectDrive 1');gma.cmd('SaveShow ${recovery} /nc');return 'sent'`, 'show-file');
        await this.loaded(run, recovery);
        await waitForSavedShow(dir, recovery);
        recoverySaved = true;
        this.working = null;
        await this.switchShow(run, recovery, show);
        const inventory = await this.inventory(run, dir, show, true);
        const { plan, review, focusReview } = reconcileStageDraft(stored.plan, inventory);
        const note = review.length ? '已按 Show 里的灯体安装点更新灯位。请重新核对灯号 ' +
          review.slice(0, 12).join('、') + (review.length > 12 ? '等 ' + review.length + ' 台' : '') + ' 所在的灯排。' : undefined;
        const warnings = [note, stored.warning, ...focusReview].filter((value): value is string => Boolean(value));
        inventory.warnings.unshift(...warnings);
        for (const warning of warnings) this.notice(warning);
        const session = { token, name: basename(source), workingShow: show, recoveryShow: recovery, inventory, plan, previousScore: stored.previousScore, unfinished: stored.unfinished };
        verifyDraftMembers(session);
        this.savedMaterial = null;
        this.lastVerified = null;
        this.working = { session, directory: dir, draft, generation };
        return session;
      } catch (cause) {
        let restored = false;
        try {
          if (recoverySaved && (await run("return gma.show.getvar('SHOWFILE')")).toLowerCase() === show) {
            await this.switchShow(run, show, recovery);
            restored = true;
          }
          await unlink(copy);
        } catch (restore) {
          throw new AggregateError(
            [cause, restore],
            '打开 Show 中断，请在 onPC 核对当前文件。恢复副本名为 ' +
              recovery +
              '。' +
              String(cause) +
              '。' +
              String(restore),
          );
        }
        if (restored) {
          const message = cause instanceof Error ? cause.message : String(cause);
          throw new Error(message + '。onPC 已回到打开前的恢复副本 ' + recovery, { cause });
        }
        throw cause;
      }
    });
  }
  continueVerifiedShow() {
    if (!this.lastVerified) throw new Error('这次没有已核对的副本，请重新打开 Show。');
    return this.open(this.lastVerified.path, this.lastVerified.hash);
  }
  private current(token: string) {
    const w = this.working;
    if (!w || w.session.token !== token) throw new Error('这份草图已关闭，请重新打开 Show');
    return w;
  }
  openPerastage(token: string, documents: string) {
    return this.exclusive(() => {
      const { session } = this.current(token);
      return openPerastageScene(documents, basename(session.name), session.inventory.fixtures, session.plan);
    });
  }
  async identifyRow(request: import('@tb/schema').StageIdentify) {
    return this.exclusive(async () => {
      const w = this.current(request.token),
        { run, release, generation } = this.connect();
      if (generation !== w.generation) throw new Error('onPC 已重新连接，请重新打开 Show');
      return this.identify.start(
        request,
        w.session.inventory,
        w.directory,
        (body) => run(guard(w.session.workingShow) + body),
        (body) =>
          release(
            `if gma.show.getvar('SHOWFILE'):lower()~=${ma2LuaString(w.session.workingShow)} then return 'ended' end;` +
              body,
          ),
      );
    });
  }
  setMusicTempo(id: string, bpm: number) {
    return this.identify.tempo(id, bpm);
  }
  readIdentification(id: string) {
    return this.identify.read(id);
  }
  async acceptCalibration(input: import('@tb/schema').StageCalibration): Promise<StageSession> {
    return this.exclusive(async () => {
      const w = this.current(input.token),
        { run, generation } = this.connect();
      if (generation !== w.generation) throw new Error('连接已改变，请重新打开 Show');
      const { plan, ids } = input,
        selected = new Set(ids);
      const assigned = plan.rows.filter((r) => r.unit === 'm').flatMap((r) => r.fixtures.map((f) => f.id));
      if (!ids.length || ids.some((id) => !assigned.includes(id))) throw new Error('请先把待校准的灯保存为米制灯排');
      await this.identify.stop();
      const actual = await this.inventory(run, w.directory, w.session.workingShow, false);
      const calibrated = actual.fixtures.flatMap((f) =>
        selected.has(f.id) && f.position && f.rotation
          ? [
              {
                id: f.id,
                position: f.position,
                rotation: f.rotation,
                source: 'calibrated' as const,
                rotationSource: 'calibrated' as const,
              },
            ]
          : [],
      );
      if (calibrated.length !== ids.length) throw new Error('部分灯具没有完整的校准位置和朝向');
      const values = new Map(calibrated.map((f) => [f.id, f]));
      verifyStage(actual, w.live ?? w.session.inventory, values);
      const next = {
        ...plan,
        rows: plan.rows.map((r) => {
          if (!r.fixtures.some((f) => values.has(f.id))) return r;
          const row = { ...r, fixtures: r.fixtures.map((f) => values.get(f.id) ?? f) };
          if (!sameStageInstallation(r, row)) {
            delete row.focusPreset;
            row.siteChecked = false;
          }
          return row;
        }),
      };
      await writeFileAtomically(w.draft, JSON.stringify(next));
      const previous = new Map(w.session.inventory.fixtures.map((f) => [f.id, f]));
      w.session = {
        ...w.session,
        plan: next,
        inventory: {
          ...w.session.inventory,
          fixtures: actual.fixtures.map((f) => selected.has(f.id) ? { ...previous.get(f.id), ...f } : previous.get(f.id)!),
        },
      };
      w.live = actual;
      return w.session;
    });
  }
  async readSavedMaterial(token: string) {
    return this.exclusive(async () => {
      const saved = this.savedMaterial;
      if (!saved || saved.token !== token)
        throw new Error('这段编排的核对记录已关闭，请在灯光工作台读取当前 Show 的素材。');
      const { run, generation } = this.connect();
      if (generation !== saved.generation) throw new Error('控台连接已改变，请重新读取素材。');
      const steps = await readBackScore(
        (body) => run(guard(saved.show) + body),
        saved.directory,
        saved.show,
        saved.material,
        saved.score,
      );
      return { ...saved.material, show: saved.show, steps };
    });
  }
  async stopIdentification(request?: import('@tb/schema').StageStopRequest) {
    return typeof request === 'object' ? this.identify.stopSelected(request.stopEffect) : this.identify.stop(request);
  }
  private async applyPositions(
    run: StageRun, w: Working, show: string, before: StageInventory, targets: StageRow['fixtures'],
  ) {
    const desired = new Map(targets.map((f) => [f.id, f]));
    // Include the source position when a previously previewed edit has been undone.
    if (w.live) {
      for (const f of w.session.inventory.fixtures)
        if (!desired.has(f.id) && f.position)
          desired.set(f.id, { id: f.id, position: f.position, rotation: f.rotation, source: 'show' });
    }
    const steps = stagePoseEdits(before, [...desired.values()]);
    for (let i = 0; i < steps.length; i += 12)
      await run(guard(show) + steps.slice(i, i + 12).join('') + "return 'sent'");
    const actual = steps.length ? await this.inventory(run, w.directory, show, false) : before;
    verifyStage(actual, w.session.inventory, new Map(targets.map((f) => [f.id, f])));
    return actual;
  }
  async save(input: StageSave) {
    return this.exclusive(async () => {
      const { token, plan, write, score, live, unfinished } = stageSaveSchema.parse(input);
      const w = this.current(token),
        { session: s } = w;
      verifyDraftMembers({ inventory: s.inventory, plan, unfinished });
      if (live) {
        const { run, generation } = this.connect();
        if (generation !== w.generation) throw new Error('控台连接已改变，请重新打开 Show');
        const before = await this.inventory(run, w.directory, s.workingShow, false);
        verifyStage(before, w.live ?? s.inventory, new Map());
        const targets = writableStageRows(plan).flatMap((r) => r.fixtures);
        w.live = await this.applyPositions(run, w, s.workingShow, before, targets);
        return { path: shows(w.directory, s.workingShow), liveReadback: { show: s.workingShow, fixtures: targets.length } };
      }
      await writeFileAtomically(w.draft, JSON.stringify(unfinished ? { plan, unfinished } : plan));
      s.plan = plan;
      s.unfinished = unfinished;
      if (!write) return { path: w.draft };
      const preview = score && compileLightingScore(plan, score, s.inventory);
      const compiled = preview && { ...preview, dimmers: stageDimmers(s.inventory, preview.fixtures) };
      const targets = stageWriteTargets(plan, s.inventory, Boolean(compiled));
      const { run, generation } = this.connect();
      if (generation !== w.generation) throw new Error('onPC 已重新连接，请重新打开 Show');
      await this.identify.stop();
      const before = await this.inventory(run, w.directory, s.workingShow, false);
      verifyStage(before, w.live ?? s.inventory, new Map());
      // Preserve the current native working state, including any accepted console calibration.
      // All following changes live in a separate Show owned by this operation.
      const staging = 'tbl_stage_write_' + unique(),
        saved = 'tbl_saved_' + unique(),
        final = 'tbl_layout_' + unique();
      const archive = join(w.directory, '灯位副本');
      const result = join(archive, final + '.show.gz');
      const pending = result + '.pending';
      let pendingArchive = false;
      try {
        await run(guard(s.workingShow) + `gma.cmd('SelectDrive 1');gma.cmd('SaveShow ${staging} /nc');return 'sent'`, 'show-file');
        await this.loaded(run, staging);
        await waitForSavedShow(w.directory, staging);
        const snapshot = shows(w.directory, staging) + '.snapshot';
        await copyFile(shows(w.directory, staging), snapshot, constants.COPYFILE_EXCL);
        await rename(snapshot, shows(w.directory, s.workingShow));
        const existing = new Map(s.inventory.fixtures.map((f) => [f.id, f]));
        await this.applyPositions(run, w, staging, before, targets);
        const expected = new Map(targets.map((f) => [f.id, f]));
        const onStage: StageRun = (body) => run(guard(staging) + body);
        const material = compiled ? await importScore(onStage, w.directory, compiled) : undefined;
        if (compiled && material) await readBackScore(onStage, w.directory, staging, material, compiled);
        await run(guard(staging) + `gma.cmd('SelectDrive 1');gma.cmd('SaveShow ${saved} /nc');return 'sent'`, 'show-file');
        await this.loaded(run, saved);
        await waitForSavedShow(w.directory, saved);
        // onPC can re-save its loaded Show. Keep the exact bytes used for the native reload.
        await mkdir(archive, { recursive: true });
        await copyFile(shows(w.directory, saved), pending, constants.COPYFILE_EXCL);
        pendingArchive = true;
        const finalHash = await completeShow(pending);
        await copyFile(pending, shows(w.directory, final), constants.COPYFILE_EXCL);
        await this.switchShow(run, saved, final);
        const verified = await this.inventory(run, w.directory, final, false);
        verifyStage(verified, s.inventory, expected);
        const timing =
          compiled && material
            ? await readBackScore((body) => run(guard(final) + body), w.directory, final, material, compiled)
            : undefined;
        const receipt = material &&
          timing && {
            ...material,
            steps: timing.length,
            durationMs: timing.at(-1)!.atMs,
          };
        const evidence = {
          version: 1,
          showHash: finalHash,
          source: s.name,
          recoveryShow: s.recoveryShow,
          show: final,
          verifiedAt: new Date().toISOString(),
          plan,
          fixtures: verified.fixtures.map((f) => ({ ...existing.get(f.id), ...f })),
          presets: s.inventory.presets,
          ...(receipt && { material: { ...receipt, score, timing } }),
          ...(!receipt && s.previousScore && { previousScore: s.previousScore }),
        };
        await writeFileAtomically(join(this.drafts, finalHash + '.json'), JSON.stringify(plan));
        await writeFileAtomically(
          stageEvidencePath(result),
          JSON.stringify(evidence, null, 2),
        );
        await rename(pending, result);
        pendingArchive = false;
        this.working = null;
        this.lastVerified = {path: result, hash: finalHash};
        // These two inputs were created by this session. Keep the verified output and the pre-switch recovery Show.
        for (const temp of [staging, saved, s.workingShow]) {
          try {
            await unlink(shows(w.directory, temp));
          } catch (error) {
            this.notice('灯位已保存并核对，临时副本未移除：' + temp + '。' + String(error));
          }
        }
        this.savedMaterial =
          material && compiled
            ? { token, directory: w.directory, generation: w.generation, show: final, material, score: compiled }
            : null;
        return { path: result, ...(receipt && { material: { ...receipt, token, show: final } }) };
      } catch (error) {
        if (pendingArchive) {
          for (const file of [pending, stageEvidencePath(result)]) {
            try {
              await rm(file, { force: true });
            } catch (cleanup) {
              this.notice('未能移除未完成的灯位副本文件：' + file + '。' + String(cleanup));
            }
          }
        }
        try {
          const current = (await run("return gma.show.getvar('SHOWFILE')")).toLowerCase();
          if ([staging, saved, final].includes(current)) await this.switchShow(run, current, s.workingShow);
        } catch (restore) {
          throw new AggregateError(
            [error, restore],
            '写入中断，恢复工作副本也未获确认。' + String(error) + '。' + String(restore),
          );
        }
        throw error;
      }
    });
  }
}
