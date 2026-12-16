import { createHash, randomUUID } from 'node:crypto';
import { resolveSelectedEffect } from '@tb/core/link';
import { effectRequirementsSchema, type SelectedLightRequest } from '@tb/schema';
import { nativeCue, nativeSequence } from './ma2-dimmer-sequence';
import { ma2LuaString } from './ma2-lua-command';
import { midiEffectRows, midiPresetKey, midiPresetSlot } from './ma2-midi-presets';
import type { StageRun } from './ma2-stage-service';
import render from './ma2-selected-lights.lua?raw';
import saveCueScript from './ma2-selected-cue-save.lua?raw';
import callCue from './ma2-selected-cue-call.lua?raw';

export function selectedTool(version: string, playback: string, midi = false) {
  const [header, footer] = nativeSequence('PREVIEWTAG', [nativeCue(1, '%%CHANNELS%%')], version).split('%%CHANNELS%%');
  // Only the implementation is shared. Capture the current selection and allocate a fresh, owned preview on every call.
  const program = `function(tag,lines,cycles,chase,requirements,programmer,once,preserve)
    local header=(${ma2LuaString(header!)}):gsub('PREVIEWTAG',tag);local footer=${ma2LuaString(footer!)};
    ${midi ? `local minor,stream=gma.show.getvar('VERSION'):match('^3%.(%d+)%.(%d+)%.%d+$')
    assert(minor and stream,'Unsupported MA2 version')
    header=header:gsub('minor_vers="%d+"','minor_vers="'..minor..'"'):gsub('stream_vers="%d+"','stream_vers="'..stream..'"')` : ''}
    local function start()
      if programmer=='material' then
        local obj=gma.show.getobj
        local existing=obj.handle('Sequence "'..tag..'"')
        if existing then
          local n=assert(tonumber(obj.number(existing)))
          assert(obj.label(existing)==tag and obj.handle('Sequence '..n..' Cue 1'),'预设的序列已变化')
          return tostring(n)
        end
      end
      local coverage=(function() ${render} end)()
      if requirements then return coverage end
      local status,preview_number
      local shot_finished,shot_error=false,nil
      local function arm_shot(stop)
        local owner=_G[tag]
        local duration=1/cycles
        local deadline=gma.gettime()+duration
        gma.timer(function()
          if shot_finished or shot_error or not owner or _G[tag]~=owner or gma.gettime()+0.001<deadline then return end
          local ok,err=pcall(stop)
          if ok then shot_finished=true else shot_error=tostring(err) end
        end,duration,3)
      end
      if programmer then status,preview_number=(function() ${callCue} end)()
      else status,preview_number=(function() ${playback} end)() end
      if status=='material' then return tostring(preview_number) end
      local saved_number
      assert(status=='started','控台未确认试听')
      if once then
        local keep=assert(_G[tag..'_keep'])
        _G[tag..'_keep']=function()
          assert(not shot_error,shot_error)
          if not keep() then return false end
          return shot_finished and 'finished' or true
        end
      end
      _G[tag..'_save']=function(page,slot,saved) ${saveCueScript} end
      return coverage
    end
    local ok,result=pcall(start)
    os.remove(gma.show.getvar('PATH')..'/importexport/'..tag..'.xml')
    assert(ok,result);return result
  end`;
  const key = 'TBLINK_SELECTED_' + createHash('sha256').update(program).digest('hex').slice(0, 20);
  return { key, program };
}
export async function selectedLightCoverage(requirements: string[][], version: string, playback: string, run: StageRun) {
  // A whole bank often needs only a few distinct attribute sets. Keep the original
  // card indices, including repeated rows, without sending their names over and over.
  const requested = effectRequirementsSchema.parse(requirements).map(attrs => [...new Set(attrs)].sort().join(','));
  const rows = [...new Set(requested)];
  const { key, install } = run.edit ? { key: '', install: '' } : await toolDefinition(version, playback, run);
  const table = rows.map(attrs => "{'" + attrs.replaceAll(',', "','") + "'}").join(',');
  const tag = 'tbl_sel_'+randomUUID().replaceAll('-', '');
  const result = run.edit ? await run.edit(['coverage', ...rows])
    : await run(`${install}return _G.${key}('${tag}',{},0,false,{${table}})`);
  const parts = result.split('/');
  const [total, ...counts] = parts.map(Number);
  if (total === undefined || counts.length !== rows.length || parts.some(value => !/^\d+$/.test(value)) || counts.some(n => n > total))
    throw new Error('控台没有返回完整的选灯结果，请刷新选灯。');
  return { total, counts: requested.map(attrs => counts[rows.indexOf(attrs)]!) };
}
async function toolDefinition(version: string, playback: string, run: StageRun) {
  const { key, program } = selectedTool(version, playback);
  if (run.selectedKey === key) return { key, install: '' };
  const present = await run(`return type(_G.${key})`);
  if (present !== 'function' && present !== 'nil') throw new Error('控台没有确认跑灯工具状态');
  const install = present === 'nil' ? `_G.${key}=${program};` : '';
  return { key, install };
}
/** Pin the Show and the verified tool, never a selection or a generated Cue. */
export async function prepareSelectedLights(version: string, playback: string, run: StageRun) {
  if (run.edit) {
    const reply = await run.edit(['selectedready', 'fx']);
    // A plugin without the built-in bank accepts full rows only.
    if (reply === 'ready') return { show: await run.edit(['selectedshow']), key: undefined };
    const match = /^ready\/([a-f0-9]{24})\/(.*)$/.exec(reply);
    if (!match) throw new Error('控台没有确认跑灯工具已就绪');
    return { show: match[2]!, key: match[1] };
  }
  const { key, install } = await toolDefinition(version, playback, run);
  const show = await run(install + `assert(type(_G.${key})=='function','控台没有确认跑灯工具已就绪');return gma.show.getvar('SHOWFILE') or ''`);
  return { show, key };
}
// A repeating fraction written out for every RGB phase can split one click into
// several Telnet requests. Use a Lua fraction only when the value is identical.
function luaPhase(value: number): string {
  const decimal = String(value);
  if (decimal.length > 5) {
    for (let beats = 2; beats <= 48; beats++) {
      const step = Math.round(value * beats);
      if (step / beats === value) return step + '/' + beats;
    }
  }
  return decimal;
}
async function sendSelectedLights(input: SelectedLightRequest, version: string, tag: string, playback: string,
  run: StageRun, materialShow?: string) {
  const { lines: resolved, beats } = resolveSelectedEffect(input);
  const keepDimmer = input.keepDimmer === true;
  if (keepDimmer && resolved.some(line=>line.attribute==='DIM')) throw new Error('要沿用亮度，请先移除亮度行。');
  if (run.edit) {
    const rows = midiEffectRows(resolved);
    const slot = !materialShow && run.selectedKey === midiPresetKey && midiPresetSlot(beats, rows);
    if (slot) {
      const flags = [input.destination === 'programmer', input.once === true, keepDimmer].map(Number).join('');
      return run.edit(['fx', tag.slice('tbl_ident_'.length), slot, input.bpm, flags]);
    }
    // An older MIDI plugin must reject this choice instead of silently filling DIM at 100%.
    return run.edit([keepDimmer ? 'selectedlayer' : 'selectedstart', tag, input.bpm / 60 / beats, materialShow ? 'material' : input.destination ?? 'preview',
      Number(input.once === true), materialShow ?? '', ...rows]);
  }
  const lines = resolved.map(line => {
    const form = /^[A-Za-z0-9 ._-]+$/.test(line.form) ? `'${line.form}'` : ma2LuaString(line.form);
    const fields = [`attr='${line.attribute}',form=${form},low=${line.low},high=${line.high}`];
    for (const [key,value,normal] of [
      ['rate',line.rate,1],['phase',line.phase,0],['span',line.span,-360],['width',line.width,100],
      ['groups',line.groups,0],['blocks',line.blocks,0],['wings',line.wings,0],['graph',line.graph,0],
      ['attack',line.attack,0],['decay',line.decay,0],['lowEnd',line.lowEnd,line.low],
      ['highEnd',line.highEnd,line.high],['widthEnd',line.widthEnd,line.width],
    ] as const) if (value !== undefined && value !== normal) fields.push(key+'='+value);
    if (line.phaseMap) fields.push('stops={'+line.phaseMap.map(luaPhase).join(',')+'}');
    if (line.order && line.order !== 'straight') fields.push(`order='${line.order}'`);
    if (line.mode !== 'absolute') fields.push(`mode='${line.mode}'`);
    if (line.mirrorAxis) fields.push('mirror=true');
    if (line.reverse) fields.push('reverse=true');
    if (line.autoWidth) fields.push('auto=true');
    return '{'+fields.join(',')+'}';
  });
  const { key, install } = await toolDefinition(version, playback, run);
  const target = materialShow ? "'material',false" : `${input.destination === 'programmer'},${input.once===true}`;
  return run(`${install}return _G.${key}('${tag}',{${lines.join(',')}},${input.bpm / 60 / beats},${resolved.some(line=>line.autoWidth)},nil,${target},${keepDimmer})`);
}

export async function createSelectedLightMaterial(request: import('@tb/schema').PresetMaterialRequest, version: string, playback: string, run: StageRun) {
  const label = 'fx_' + request.input.effect.slice(0, 20) + '_' + request.requestId.replaceAll('-', '').slice(0, 16);
  const reply = await sendSelectedLights(request.input, version, label, playback, run, request.show);
  if (!/^[1-9]\d{0,3}$/.test(reply)) throw new Error('未确认预设效果的 Sequence，请检查 ' + label);
  return { sequence: Number(reply), label };
}

export async function startSelectedLights(input: SelectedLightRequest, version: string, tag: string, playback: string, run: StageRun) {
  const reply = await sendSelectedLights(input, version, tag, playback, run);
  const match = /^(\d+)\/(\d+)$/.exec(reply);
  if (!match || Number(match[1]) < 1) throw new Error('控台没有确认参与试听的灯具数量');
  return { count: Number(match[1]), skipped: Number(match[2]) };
}
