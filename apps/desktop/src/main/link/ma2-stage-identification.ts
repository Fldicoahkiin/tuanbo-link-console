import { dimmerValue, musicEffectCue, nativeEffectForm, nativeCue, nativeSequence, positionValue, stageDimmers } from './ma2-dimmer-sequence';
import { stagePresetChannels, type MusicLightingScore } from '@tb/core/link';
import { randomUUID } from 'node:crypto';
import { writeFile, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { stageIdentifySchema, type StageIdentify, type StageIdentifyState, type StageInventory, type StageStopResult } from '@tb/schema';
import type { StageRun } from './ma2-stage-service';
import type { SelectedLightRequest, SelectedCueDestination, SelectedCueSave, SelectedCueReceipt } from '@tb/schema';
import { createSelectedLightMaterial, prepareSelectedLights, selectedLightCoverage, startSelectedLights } from './ma2-selected-lights';

type PreviewForm = { slot: number; curves: NonNullable<MusicLightingScore['form']> };
function stagePlayback(cueCount: number, intervalMs: number, bpm?: number, form?: PreviewForm, formLabel = '', releaseForm = '', selected = false) {
  return [
    "local o=gma.show.getobj;local n=9999;while n>0 and o.handle('Sequence '..n) do n=n-1 end;assert(n>0,'No free Sequence');",
    "local address='Sequence '..n;local show=gma.show.getvar('SHOWFILE');local page=tonumber(gma.show.getvar('BUTTONPAGE')) or 1;local slot=190;local function exec() return 'Executor '..page..'.'..slot end;while slot>=101 and o.handle(exec()) do slot=slot-1 end;assert(slot>=101,'No free button executor on this page');local target=exec();",
    ...(form ? [`assert(not o.handle('Form ${form.slot}'),'Form occupied');gma.cmd('Import ${formLabel}.xml At Form ${form.slot} /nc');local f=assert(o.handle('Form ${form.slot}'));assert((o.label(f)=='${formLabel}' or o.name(f)=='${formLabel}') and o.amount(f)==${form.curves.graphs.length},'Form import failed');`] : []),
    "gma.cmd('Import '..tag..'.xml At '..address..' /nc');local h=assert(o.handle(address));assert(o.name(h)==tag or o.label(h)==tag,'Unexpected imported Sequence');",
    "local function owned() return gma.show.getvar('SHOWFILE')==show and o.handle(address)==h and (o.name(h)==tag or o.label(h)==tag) end;",
    "local shot_off=false;local step=1;local function cuePath() return ' Cue '..step end;local function assigned() local cue=o.handle(address..cuePath());return cue and o.handle(target..cuePath())==cue end;",
    `_G[tag]=function() if owned() then local cue=o.handle(address..cuePath());if assigned() and not shot_off then gma.cmd('Flash Off '..target) end;gma.cmd('Delete '..address..' /nc');assert(not o.handle(address),'Identify sequence still present');assert(not cue or o.handle(target..cuePath())~=cue,'Identify executor still assigned') end;if gma.show.getvar('SHOWFILE')==show then ${releaseForm} end;_G[tag]=nil;_G[tag..'_keep']=nil;_G[tag..'_tempo']=nil;_G[tag..'_save']=nil end;`,
    "gma.cmd('Assign '..address..' At '..target..' /nc');assert(o.handle(address..' Cue 1') and o.handle(target..' Cue 1')==o.handle(address..' Cue 1'),'Identify executor assignment changed');",
    ...(bpm ? [
      "local form=o.handle('Form 8');assert(form and tostring(o.name(form)):lower():match('^sin'),'Expected native Sin form');gma.cmd('Assign '..target..' /Priority=Super /Chaser=Off /Speed=Norm');",
      `_G[tag..'_tempo']=function(value) assert(owned() and assigned(),'Cue assignment changed');gma.cmd('Speed '..value..' '..target) end;`,
        `_G[tag..'_tempo'](${bpm});gma.cmd('Flash On '..target);`,
        ...(selected ? ["if once then arm_shot(function() assert(owned() and assigned(),'试听执行器已变化');gma.cmd('Flash Off '..target);shot_off=true end) end;"] : []),
      // The active Cue handle is published on a later console frame.
      "local function running() local current=o.handle(target..' Cue');return current and o.class(current)=='CMD_CUE' end;for frame=1,12 do if shot_off or running() then break end;gma.sleep(0.04) end;",
      // Native form playback continues between reads. Only the currently leased Flash can be released.
      `local serial=0;_G[tag..'_keep']=function() if not owned() or not assigned() or (not shot_off and not running()) then _G[tag]();return false end;serial=serial+1;local lease=serial;`,
      `gma.timer(function(_,tick) if tick==2 and serial==lease and _G[tag] then _G[tag]() end end,15,2);return true end;assert(_G[tag..'_keep'](),'Cue did not start');return 'started',n`,
    ] : [
      // A held Flash must also reach the requested dimmer level when the operator has a higher value in the programmer.
      "gma.cmd('Assign '..target..' /Priority=Super');gma.cmd('Flash On '..target);",
      // Each lamp gets a fresh Flash. Timed Go steps on a held Flash can turn off the underlying playback.
      // Retire only our finished cue while released. CueOnly carries its tracked values into the next cue.
      `gma.timer(function(_,tick) if not _G[tag] or not owned() then return end;`,
      `if tick>${cueCount} or not assigned() then _G[tag]() elseif tick>1 then `,
      "gma.cmd('Flash Off '..target);gma.cmd('Delete '..address..cuePath()..' /CueOnly /nc');step=tick;",
      `if assigned() then gma.cmd('Flash On '..target) else _G[tag]() end end end,${intervalMs / 1000},${cueCount + 1});return 'started'`
    ]),
  ].join('');
}

/** A temporary sequence owns its output. Deleting it releases the contribution without clearing anyone's programmer.
 * The console timer also releases it if the desktop disconnects in the middle of a walk. */
export function selectedPlayback() { return stagePlayback(0,0,60,undefined,'','',true); }

export class StageIdentification {
  private active: { id: string; save?: (target: SelectedCueDestination) => Promise<SelectedCueReceipt>; tempo?: (bpm: number) => Promise<void>; read: () => Promise<StageIdentifyState>; release: (stopEffect?: boolean) => Promise<StageStopResult> } | null = null;
  private pending: Promise<void> = Promise.resolve();
  private sequence<T>(task: () => Promise<T>) {
    const result = this.pending.then(task);
    // Return each failure to its caller, while keeping explicit Stop available after a failed start.
    this.pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
  tempo(id: string, bpm: number) {
    return this.sequence(async () => {
      if (this.active?.id !== id || !this.active.tempo) throw new Error('这次效果已经结束。');
      await this.active.tempo(bpm);
    });
  }
  stop(id?: string) {
    return this.sequence(() => id && this.active?.id !== id ? Promise.resolve('idle' as const) : this.releaseCurrent());
  }
  stopSelected(id: string) {
    return this.sequence(() => {
      if (this.active?.id !== id || !this.active.save) throw new Error('这次效果已变更，请在 MA2 上检查当前效果。');
      return this.releaseCurrent(true);
    });
  }
  read(id: string): Promise<StageIdentifyState> {
    return this.sequence(async () => {
      if (this.active?.id !== id) return 'superseded';
      return this.active.read();
    });
  }
  private async releaseCurrent(stopEffect = false): Promise<StageStopResult> {
    if (!this.active) return 'idle';
    const result = await this.active.release(stopEffect);
    this.active = null;
    return result;
  }
  start(input: StageIdentify, inventory: StageInventory, directory: string, run: StageRun, releaseRun: StageRun = run) {
    const { ids, walk, level, preset, stepMs = 800 } = stageIdentifySchema.parse(input);
    if (walk && ids.length > 200) throw new Error('逐台认灯每次最多 200 台，请拆成两排');
    return this.startFrames(walk ? ids.map(id => [id]) : [ids], walk ? stepMs : 2500, level, preset, inventory, directory, run, releaseRun);
  }
  startFrames(frames: number[][], intervalMs: number, level: number, preset: number | undefined,
    inventory: StageInventory, directory: string, run: StageRun, releaseRun: StageRun, version = '3.7.0.5') {
    return this.sequence(async () => {
      const ids = [...new Set(frames.flat())];
      const dimmers = stageDimmers(inventory, ids);
      const focus = preset ? stagePresetChannels(inventory, preset, ids) : [];
      let previous = new Set<number>(ids);
      const cues = frames.map((members, i) => {
        const lit = new Set(members);
        const dark = Array.from(previous).filter(id => !lit.has(id));
        previous = lit;
        const body = members.map(id => dimmerValue(dimmers, id, level)).join('') +
          dark.map(id => dimmerValue(dimmers, id, 0)).join('') +
          focus.filter(c => lit.has(c.id)).map(positionValue).join('');
        return nativeCue(i + 1, body);
      });
      return this.install(cues, intervalMs, directory, run, releaseRun, version);
    });
  }
  startMusic(score: MusicLightingScore, inventory: StageInventory, directory: string, run: StageRun, release: StageRun, version: string) {
    return this.sequence(async () => {
      const slot = score.form ? Number(await run("local o=gma.show.getobj;for i=200,24,-1 do if not o.handle('Form '..i) then return tostring(i) end end;return '0'")) : undefined;
      if(score.form && (!slot || !Number.isInteger(slot) || slot<24 || slot>200)) throw new Error('Form 池的 24 到 200 号已满，无法试跑曲线。');
      const form = slot && score.form ? {slot, curves:score.form} : undefined;
      const cues = [musicEffectCue(score, inventory,slot)];
      return this.install(cues, score.intervalMs, directory, run, release, version, score.bpm,form);
    });
  }
  createMaterial(request: import('@tb/schema').PresetMaterialRequest, version: string, run: StageRun) {
    return this.sequence(() => createSelectedLightMaterial(request, version, selectedPlayback(), run));
  }
  prepareSelected(version: string, run: StageRun) {
    return this.sequence(() => prepareSelectedLights(version, selectedPlayback(), run));
  }
  selectedCoverage(requirements: string[][], version: string, run: StageRun) {
    return this.sequence(() => selectedLightCoverage(requirements, version, selectedPlayback(), run));
  }
  startSelected(input: SelectedLightRequest, show: string, run: StageRun, release: StageRun, version: string, applied?: () => void) {
    return this.sequence(async () => {
      let coverage = { count: 0, skipped: 0 };
      const receipt = await this.install([], 0, { input, report: result => { coverage = result; applied?.(); } }, run, release, version, 60);
      return { ...receipt, ...coverage, show };
    });
  }
  saveSelected({ id, page, slot }: SelectedCueSave) {
    return this.sequence(async () => {
      if (this.active?.id !== id || !this.active.save) throw new Error('请先试听要保存的效果');
      return this.active.save({ page, slot });
    });
  }
  private async install(cues: string[], intervalMs: number, directory: string | {input: SelectedLightRequest; report: (coverage: { count: number; skipped: number }) => void}, run: StageRun, releaseRun: StageRun, version: string, bpm?: number, form?:PreviewForm) {
    const prior = bpm && (this.active?.tempo || this.active?.save) ? this.active : null;
    if (!prior) await this.releaseCurrent();
    const id = randomUUID();
    const label = 'tbl_ident_' + id.replaceAll('-', '');
    const local = typeof directory === 'string' ? directory : '';
    const path = join(local, 'importexport', label + '.xml');
    const formLabel=label+'_form';
    const formPath=join(local,'importexport',formLabel+'.xml');
    let wroteSequence=false;
    let wroteForm=false;
    const releaseForm=form ? `local f=o.handle('Form ${form.slot}');if f and (o.label(f)=='${formLabel}' or o.name(f)=='${formLabel}') then gma.cmd('Delete Form ${form.slot} /nc');assert(not o.handle('Form ${form.slot}'),'Form still present') end;` : '';
    try {
      if (typeof directory === 'string') {
        await writeFile(path,nativeSequence(label,cues,version),{flag:'wx'});
        wroteSequence=true;
      }
      if(form){await writeFile(formPath,nativeEffectForm(formLabel,form.curves,version),{flag:'wx'});wroteForm=true;}
      const verifyRelease = `local o=gma.show.getobj;assert(not o.handle('Sequence ${label}'),'Identify sequence still present');${releaseForm}return 'released'`;
      this.active = {
        id,
        ...(typeof directory !== 'string' && { save: async ({page, slot}) => {
          const saved = directory.input.effect+'_'+id.replaceAll('-','').slice(0,12);
          const reply = run.edit ? await run.edit(['selectedsave', label, page, slot, saved])
            : await run(`return assert(_G.${label}_save,'试听已结束，请重新试听')(${page},${slot},'${saved}')`);
          const [address, number, ...extra] = reply.split('/');
          const sequence = Number(number);
          if (address !== `${page}.${slot}` || extra.length || !number || !/^\d+$/.test(number) || sequence < 1 || sequence > 9999)
            throw new Error(`控台未确认 Executor ${page}.${slot} 的保存结果，请检查该位置`);
          return { page, slot, sequence };
        }}),
        ...(bpm && (typeof directory === 'string' || directory.input.destination !== 'programmer') && { tempo: async (value: number) => {
          const result = run.edit ? await run.edit(['selectedtempo', label, value])
            : await run(`assert(_G.${label}_tempo,'Cue ended');_G.${label}_tempo(${value});return 'changed'`);
          if (result !== 'changed') throw new Error('onPC 没有确认本次调速。');
        } }),
        read: async () => {
          const result = releaseRun.edit ? await releaseRun.edit(['selectedread', label]) : await releaseRun(bpm
            ? `local state=_G.${label}_keep and _G.${label}_keep();if state=='finished' then return state end;if state then return 'active' end;return 'released'`
            : `if _G.${label} or gma.show.getobj.handle('Sequence ${label}') then return 'active' end;return 'released'`);
          if (result === 'ended') return 'showChanged';
          if (result === 'released' || result === 'active' || result === 'finished') return result;
          throw new Error('onPC 未返回认灯状态');
        },
        release: async (stopEffect = false) => {
          const call = stopEffect && typeof directory !== 'string' && directory.input.destination === 'programmer'
            ? `assert(_G.${label},'临时效果已结束，请在控台检查')(true);`
            : `if _G.${label} then _G.${label}() end;`;
          const result = releaseRun.edit ? await releaseRun.edit(['selectedstop', label,
            Number(stopEffect && typeof directory !== 'string' && directory.input.destination === 'programmer')])
            : await releaseRun(call + verifyRelease);
          if (stopEffect && result === 'ended') throw new Error('控台连接或 Show 已变化，无法确认效果已停止。');
          if (result === 'ended') return 'showChanged';
          if (result !== 'released') throw new Error('onPC 没有确认认灯已停止');
          return 'released';
        },
      };
      const playback = typeof directory === 'string' ? stagePlayback(cues.length, intervalMs, bpm, form, formLabel, releaseForm) : selectedPlayback();
      if (typeof directory === 'string') {
        const result = await run(`local tag='${label}';` + playback);
        if (result !== 'started') throw new Error('onPC 没有确认认灯已开始');
      } else {
        directory.report(await startSelectedLights(directory.input, version, label, playback, run));
      }
      if (prior) await prior.release();
      return { id, checkAfterMs: bpm ? 2000 : intervalMs * cues.length };
    } catch (e) {
      try {
        if(this.active?.id===id) await this.releaseCurrent();
        if (prior) this.active = prior;
      } catch (cleanup) {
        throw new AggregateError([e, cleanup], '认灯中断，请在 onPC 检查临时灯光是否已停止');
      }
      throw e;
    } finally {
      if (typeof directory === 'string') await Promise.all([...(wroteSequence ? [unlink(path)] : []),...(wroteForm ? [unlink(formPath)] : [])]);
    }
  }
}
