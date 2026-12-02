import type { Element as XmlElement } from '@xmldom/xmldom';
import { randomUUID } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { scoreDimmerCues, scoreDimmerLevel, stagePositionChannelKey, type MusicLightingScore, type CompiledLightingScore, type ScoreFocus } from '@tb/core/link';
import type { StageInventory } from '@tb/schema';
import { ma2XmlChild as child, ma2XmlChildren as children, parseMa2Xml } from './ma2-timecode-xml';
import type { StageRun } from './ma2-stage-service';

/** Both row identification and the permanent material use the same native dimmer and sequence representation. */
export function stageDimmers(inventory: StageInventory, ids: number[]) {
  if (!ids.length) throw new Error('请先选中这一排的灯');
  const chosen = new Set(ids);
  const dimmers = new Map<number, number[]>();
  for (const fixture of inventory.fixtures) {
    if (!chosen.has(fixture.id)) continue;
    if (!fixture.dimmerInstances?.length) throw new Error('灯号 ' + fixture.id + ' 缺少可核对的调光单元，请检查灯型和模式。');
    dimmers.set(fixture.id, fixture.dimmerInstances);
  }
  if (dimmers.size !== chosen.size) throw new Error('选中的灯号与当前 Show 不符');
  return dimmers;
}
export type NativeLightingScore = CompiledLightingScore & { dimmers: ReturnType<typeof stageDimmers> };
export const dimmerValue = (dimmers: NativeLightingScore['dimmers'], id: number, value: number) =>
  dimmers.get(id)!.map((part) =>
    `<CueData value_multipart_index="0" effect_multipart_index="0"><Channel fixture_id="${id}"${part === 1 ? '' : ` subfixture_id="${part}"`} attribute_name="DIM"/><Value>${value}</Value></CueData>`,
  ).join('');
export const positionValue = ({ id, instance, attribute, value, preset }: ScoreFocus) =>
  `<CueData value_multipart_index="0" effect_multipart_index="0"><Channel fixture_id="${id}"${instance && instance > 1 ? ` subfixture_id="${instance}"` : ''} attribute_name="${attribute}"/><Value>${value}</Value><Preset><No>1</No><No>2</No><No>${preset}</No></Preset></CueData>`;
export const nativeCue = (number: number, data: string, delayMs = 0, mode: 'Normal' | 'Assert' = 'Normal') =>
  `<Cue index="${number}"${mode === 'Assert' ? ' cue_mode="Assert"' : ''}><Number number="${number}" sub_number="0"/>${delayMs ? `<Trigger type="Time" data_f="${delayMs / 1000}"/>` : ''}<CueDatas>${data}</CueDatas><CuePart index="0"/></Cue>`;
function maDocument(content: string, version: string) {
  const match = /^(3)\.(\d+)\.(\d+)\.\d+$/.exec(version);
  if (!match) throw new Error('无法读取 grandMA2 版本。');
  return `<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" major_vers="${match[1]}" minor_vers="${match[2]}" stream_vers="${match[3]}">${content}</MA>`;
}

export function nativeSequence(label: string, cues: string[], version = '3.7.0.5') {
  return maDocument(`<Sequ index="0" name="${label}"><Cue xsi:nil="true"/>${cues.join('')}</Sequ>`,version);
}
export function nativeEffectForm(label:string, form: NonNullable<MusicLightingScore['form']>, version:string) {
  const names=['Contour','Answer','Color','Position'];
  const graphs=form.graphs.map((points,g)=>{
    const samples: [number,number][]=[];
    for(let i=1;i<points.length;i++){
      const [x0,y0]=points[i-1]!, [x1,y1]=points[i]!;
      const steps=y0===y1 ? 1 : 6;
      for(let j=0;j<steps;j++){
        const t=j/steps, ease=t*t*(3-2*t);
        samples.push([x0+(x1-x0)*t,y0+(y1-y0)*ease]);
      }
    }
    samples.push([...points.at(-1)!]);
    const xml=samples.map(([x,y],i)=>`<SubFormPoint index="${i}" x="${x.toFixed(6)}" y="${y.toFixed(6)}" mode="linear"/>`).join('');
    return `<SubForm index="${g}" name="${names[g]}" display_spec_index="0" graph_color="c0c0c0">${xml}</SubForm>`;
  });
  return maDocument(`<Form index="0" name="${label}" display_2d="false">${graphs.join('')}</Form>`,version);
}
/** Project the drawn trajectory onto the MA2 Sin form. The desk evaluates position, colour and dimmer
 * continuously in one held Cue. EffectRate is cycles/sec at 60 BPM, the executor supplies the live speed. */
export function nativeWave(values: number[], beats: number, slot = 8, graph = 0) {
  const low = Math.min(...values), high = Math.max(...values), mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (high - low < 0.005) return `<Value>${low}</Value>`;
  let best = { amplitude: 0, phase: 0, harmonic: 1 };
  for (const harmonic of [1, 2]) {
    let sine = 0, cosine = 0;
    values.forEach((v, i) => {
      const theta = 2 * Math.PI * harmonic * i / values.length;
      sine += (v - mean) * Math.sin(theta); cosine += (v - mean) * Math.cos(theta);
    });
    const amplitude = 2 * Math.hypot(sine, cosine) / values.length;
    if (amplitude > best.amplitude) best = { amplitude, phase: Math.atan2(cosine, sine) * 180 / Math.PI, harmonic };
  }
  const amplitude = Math.min(best.amplitude, high - mean, mean - low);
  if (amplitude < 0.003) return `<Value>${mean.toFixed(5)}</Value>`;
  return `<Value>${mean.toFixed(5)}</Value><EffectFlags absolute_mode="true" form_index="${slot-1}" sub_form_index="${graph}"/>` +
    `<EffectRate>${best.harmonic / beats}</EffectRate><EffectLow>${(mean - amplitude).toFixed(5)}</EffectLow><EffectLowPreset/>` +
    `<EffectHigh>${(mean + amplitude).toFixed(5)}</EffectHigh><EffectHighPreset/><EffectPhase>${((best.phase + 360) % 360).toFixed(4)}</EffectPhase><EffectWidth>100</EffectWidth>`;
}
export function musicEffectCue(score: MusicLightingScore, inventory: StageInventory, formSlot?:number) {
  if(score.form && (!Number.isInteger(formSlot) || !formSlot || formSlot<1)) throw new Error('缺少本条 Cue 的曲线编号。');
  const body: string[] = [], fixtures = new Map(inventory.fixtures.map(f => [f.id, f]));
  function channel(id: number, instance: number | undefined, attribute: string, data: string) {
    body.push(`<CueData value_multipart_index="0" effect_multipart_index="0"><Channel fixture_id="${id}"${instance && instance > 1 ? ` subfixture_id="${instance}"` : ''} attribute_name="${attribute}"/>${data}</CueData>`);
  }
  const dimmers = stageDimmers(inventory, score.ids);
  const strips = new Map(score.strips.map(strip => [strip.id, strip]));
  const masters = new Map(score.masterDimmers?.map(m=>[m.id,m.instance]));
  score.ids.forEach((id, j) => {
    const beats = score.dimmerBeats?.[id] ?? score.cycleBeats;
    const graph = formSlot && score.answerIds?.has(id) ? 1 : 0;
    const dimSlot = score.form?.sineDim && !graph ? 8 : formSlot;
    const data = nativeWave(score.frames.map(frame => frame[j]!), beats,dimSlot,graph);
    const broadRings = new Set(fixtures.get(id)?.optics?.filter(o => o.angle >= 80).map(o => o.instance));
    const strip = strips.get(id);
    for (const instance of dimmers.get(id)!) {
      const levels = score.headDimmers?.get(id)?.get(instance) ??
        (instance === 1 ? strip?.body : strip?.cells.find(c=>c.instance===instance)?.values);
      const dim = masters.get(id)===instance ? '<Value>100</Value>' : levels ? nativeWave(levels,beats,dimSlot,graph)
        : strip || broadRings.has(instance) ? '<Value>0</Value>' : data;
      channel(id, instance, 'DIM', dim);
    }
  });
  score.colors[0]?.forEach(({ id }, j) => {
    const customColor = formSlot && !score.form?.sineColor;
    const axes = [0, 1, 2].map(k => nativeWave(score.colors.map(frame => frame[j]!.rgb[k]!),
      score.colorBeats ?? score.cycleBeats,customColor ? formSlot : 8,customColor ? 2 : 0));
    for (const { instance, white } of fixtures.get(id)?.rgbInstances ?? []) {
      const strip = strips.get(id);
      const control = strip && !strip.bodyOnly && instance === 1;
      axes.forEach((data, k) => channel(id, instance, 'COLORRGB' + (k + 1), control ? '<Value>0</Value>' : data));
      if (white) channel(id, instance, 'COLORRGB5', '<Value>0</Value>');
    }
  });
  score.motion[0]?.forEach((ch, j) => channel(ch.id, ch.instance, ch.attribute,
    nativeWave(score.motion.map(frame => frame[j]!.value), score.cycleBeats,score.form?.motorHold ? formSlot : 8,score.form?.motorHold ? 3 : 0)));
  return nativeCue(1, body.join(''));
}

// When a dimmer first joins at zero, a normal Go can leave its previous output in control.
function scoreCueMode(score: CompiledLightingScore, cue: number) {
  return Object.values(score.firstDimmerCue ?? {}).includes(cue) ? 'Assert' : 'Normal';
}

export function scoreSequenceXml(label: string, score: NativeLightingScore) {
  const cues = scoreDimmerCues(score).map(({ cue, levels }, i) => {
    const changes = Array.from(levels, ([id, level]) => dimmerValue(score.dimmers, id, level));
    return nativeCue(
      cue,
      changes.join('') +
        (i === 0 && score.focus ? score.focus.map(positionValue).join('') : ''),
      i ? score.steps[i - 1]!.holdMs : 0,
      scoreCueMode(score, cue),
    );
  });
  return nativeSequence(label, cues);
}
type Material = { number: number; label: string };
// The material generated here has a single Part, no fades, commands or effects. A native
// export adds empty per-preset timing slots, which do not change the output.
function verifyDimmerPart(cue: XmlElement) {
  const part = child(cue, 'CuePart');
  const timing = part && child(part, 'CuePartPresetTiming');
  const containers = children(cue, 'CueDatas');
  if (
    !part ||
    children(cue, 'CuePart').length !== 1 ||
    children(cue, 'Number').length !== 1 ||
    children(cue, 'Trigger').length > 1 ||
    containers.length > 1 ||
    containers.some((container) => children(container).some((node) => node.localName !== 'CueData')) ||
    part.getAttribute('index') !== '0' ||
    part.attributes.length !== 1 ||
    children(part).some((node) => node.localName !== 'CuePartPresetTiming') ||
    (timing &&
      (timing.attributes.length ||
        children(timing).some(
          (slot) => slot.localName !== 'PresetTiming' || slot.attributes.length || children(slot).length,
        ))) ||
    children(cue).some((node) => !['Number', 'Trigger', 'CueDatas', 'CuePart'].includes(node.localName ?? ''))
  )
    throw new Error('控台读回的素材包含额外的时间、命令或效果。');
}
export function verifyScoreXml(xml: string, material: Material, score: NativeLightingScore, show: string) {
  const { root } = parseMa2Xml(xml),
    seq = child(root, 'Sequ');
  if (
    child(root, 'Info')?.getAttribute('showfile')?.toLowerCase() !== show.toLowerCase() ||
    !seq ||
    seq.getAttribute('name') !== material.label ||
    Number(seq.getAttribute('index')) + 1 !== material.number
  )
    throw new Error('读取的 Show 或素材与本次写入不符');
  const cues = children(seq, 'Cue').filter((c) => c.hasAttribute('index'));
  if (cues.length !== score.steps.length) throw new Error('素材步数与预览不符');
  const levels = new Map<string, number>(),
    members = new Set(score.fixtures);
  const focus = new Map(score.focus?.map((channel) => [stagePositionChannelKey(channel), channel]));
  const steps: { cue: number; atMs: number }[] = [];
  let elapsedMs = 0;
  let expectedMs = 0;
  for (const [i, cue] of cues.entries()) {
    const number = child(cue, 'Number'),
      trigger = child(cue, 'Trigger');
    if ((cue.getAttribute('cue_mode') || 'Normal') !== scoreCueMode(score, i + 1))
      throw new Error('素材第 ' + (i + 1) + ' 步的执行方式与预览不符');
    const delayMs = Number(trigger?.getAttribute('data_f')) * 1000;
    const timingMatches =
      i === 0
        ? !trigger || trigger.getAttribute('type') === 'Go'
        : trigger?.getAttribute('type') === 'Time' &&
          Number.isFinite(delayMs) &&
          Math.abs(delayMs - score.steps[i - 1]!.holdMs) <= 1;
    if (
      Number(number?.getAttribute('number')) !== i + 1 ||
      number?.getAttribute('sub_number') !== '0' ||
      !timingMatches
    )
      throw new Error('素材第 ' + (i + 1) + ' 步的编号或触发时间与预览不符');
    if (i > 0) {
      elapsedMs += delayMs;
      expectedMs += score.steps[i - 1]!.holdMs;
    }
    const atMs = Math.round(elapsedMs);
    if (Math.abs(atMs - expectedMs) > 1) throw new Error('素材第 ' + (i + 1) + ' 步已偏离预览的拍点');
    steps.push({ cue: i + 1, atMs });
    verifyDimmerPart(cue);
    const seen = new Set<string>();
    const data = child(cue, 'CueDatas');
    for (const item of data ? children(data, 'CueData') : []) {
      const channel = child(item, 'Channel'),
        id = Number(channel?.getAttribute('fixture_id')),
        value = child(item, 'Value')?.textContent;
      if (
        !channel ||
        !members.has(id) ||
        Number(item.getAttribute('value_multipart_index')) !== 0 ||
        Number(item.getAttribute('effect_multipart_index')) !== 0 ||
        !value?.trim() ||
        !Number.isFinite(Number(value))
      )
        throw new Error('素材包含未选中的灯具、属性或数值');
      const fields = children(item)
        .map((n) => n.localName)
        .sort()
        .join(',');
      const attribute = channel.getAttribute('attribute_name');
      const subfixture = channel.getAttribute('subfixture_id');
      const part = subfixture === null || subfixture === '0' ? 1 : Number(subfixture);
      if (attribute !== 'DIM') {
        if (attribute !== 'PAN' && attribute !== 'TILT') throw new Error('素材包含未预览的属性');
        const key = stagePositionChannelKey({ id, attribute, instance: part });
        const expected = focus.get(key);
        const preset = child(item, 'Preset');
        const numbers =
          preset &&
          children(preset, 'No')
            .map((n) => n.textContent)
            .join('/');
        if (
          i !== 0 ||
          !expected ||
          fields !== 'Channel,Preset,Value' ||
          numbers !== '1/2/' + expected.preset ||
          Math.abs(Number(value) - expected.value) > 0.0001
        )
          throw new Error('素材的位置属性或预置引用与预览不一致，灯号 ' + id);
        focus.delete(key);
        continue;
      }
      const key = id + '.' + part;
      if (!score.dimmers.get(id)?.includes(part) || seen.has(key) || fields !== 'Channel,Value')
        throw new Error('素材包含额外的调光单元或重复数值');
      seen.add(key);
      levels.set(key, Number(value));
    }
    const lit = new Set(score.steps[i]!.lit);
    if (i === 0 && focus.size) throw new Error('控台没有保留所选灯具的全部位置预置。');
    if (score.fixtures.some((id) => score.dimmers.get(id)!.some((part) => levels.get(id + '.' + part) !== scoreDimmerLevel(score, lit, i + 1, id))))
      throw new Error('素材第 ' + (i + 1) + ' 步的灯号或调光单元亮度与预览不符');
  }
  return steps;
}
export async function importScore(run: StageRun, directory: string, score: NativeLightingScore): Promise<Material> {
  const tag = randomUUID().replaceAll('-', ''),
    label = 'AI_Light_' + tag.slice(0, 12),
    file = 'tbl_score_' + tag;
  const path = join(directory, 'importexport', file + '.xml');
  await writeFile(path, scoreSequenceXml(label, score), { flag: 'wx' });
  try {
    const response = await run(
      "local o=gma.show.getobj;local n=9999;while n>0 and o.handle('Sequence '..n) do n=n-1 end;assert(n>0,'No free sequence');gma.cmd('SelectDrive 1');gma.cmd('Import " +
        file +
        ".xml At Sequence '..n..' /nc');local h=assert(o.handle('Sequence '..n));assert(o.name(h)=='" +
        label +
        "' or o.label(h)=='" +
        label +
        "','Unexpected sequence');return 'S'..n",
    );
    if (!/^S[1-9]\d{0,3}$/.test(response)) throw new Error('控台没有返回新素材的序列编号');
    return { number: Number(response.slice(1)), label };
  } finally {
    await unlink(path);
  }
}
export async function readBackScore(
  run: StageRun,
  dir: string,
  show: string,
  material: Material,
  score: NativeLightingScore,
) {
  const file = 'tbl_read_' + randomUUID().replaceAll('-', ''),
    path = join(dir, 'importexport', file + '.xml');
  await run(`gma.cmd('SelectDrive 1');gma.cmd('Export Sequence ${material.number} ${file} /nc');return 'exported'`);
  const xml = await readFile(path, 'utf8');
  try {
    return verifyScoreXml(xml, material, score, show);
  } finally {
    await unlink(path);
  }
}
