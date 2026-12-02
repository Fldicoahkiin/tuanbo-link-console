import type { SongLamp, SongLightCue } from '@tb/core/link';
import { nativeSequence, nativeWave } from './ma2-dimmer-sequence';
import { ma2XmlChild, ma2XmlChildren, parseMa2Xml } from './ma2-timecode-xml';

function channels(lamp: SongLamp, cycleSeconds: number): [string, string][] {
  // Stomp explicitly ends a preceding oscillator when the new picture holds the attribute still.
  const wave = (values: number[]) => {
    const data = nativeWave(values, cycleSeconds);
    return data.includes('<EffectFlags') ? data : data + '<EffectFlags form_index="0"/>';
  };
  const values: [string,string][] = [['DIM', wave(lamp.dim)]];
  if (lamp.tilt) values.push(['TILT',wave(lamp.tilt)]);
  if (lamp.pan) values.push(['PAN',wave(lamp.pan)]);
  for (const shutter of lamp.openShutters ?? []) values.push([shutter.attribute, '<Value>' + shutter.value + '</Value>']);
  lamp.rgb?.forEach((value, i) => values.push(['COLORRGB' + (i + 1), '<Value>' + value + '</Value>']));
  if (lamp.white) values.push(['COLORRGB5','<Value>0</Value>']);
  return values;
}

export function songLightSequence(title: string, cues: SongLightCue[], version: string) {
  const steps = cues.map(({ name, fadeMs, lamps, cycleSeconds }, i) => {
    const number = i + 1;
    const data = lamps.flatMap(lamp => channels(lamp, cycleSeconds).map(([attribute, value]) =>
      `<CueData value_multipart_index="0" effect_multipart_index="0"><Channel fixture_id="${lamp.id}" attribute_name="${attribute}"/>${value}</CueData>`)).join('');
    return `<Cue index="${number}"><Number number="${number}" sub_number="0"/><CueDatas>${data}</CueDatas><CuePart index="0" name="${name}" basic_fade="${fadeMs / 1000}"/></Cue>`;
  });
  return nativeSequence(title, steps, version);
}

export function verifySongLights(xml: string, show: string, sequence: number, label: string, cues: SongLightCue[]) {
  const { root } = parseMa2Xml(xml);
  const seq = ma2XmlChild(root, 'Sequ');
  if (ma2XmlChild(root, 'Info')?.getAttribute('showfile') !== show || !seq ||
      !seq.hasAttribute('index') || Number(seq.getAttribute('index')) + 1 !== sequence || seq.getAttribute('name') !== label)
    throw new Error('读到的 Show 或 Sequence 已改变，请重新读取灯位。');
  const steps = ma2XmlChildren(seq, 'Cue').filter(c => c.hasAttribute('index'));
  if (steps.length !== cues.length) throw new Error('控台上的 Cue 数量和编排不同。');
  const expected = ma2XmlChild(parseMa2Xml(songLightSequence(label, cues, '3.3.4.3')).root, 'Sequ')!;
  const expectedSteps = ma2XmlChildren(expected,'Cue').filter(c => c.hasAttribute('index'));
  cues.forEach((cue, i) => {
    const step = steps[i]!, part = ma2XmlChild(step, 'CuePart'), number = ma2XmlChild(step,'Number');
    const fade = Number(part?.getAttribute('basic_fade') || 0);
    if (!part || part.getAttribute('name') !== cue.name || Number(number?.getAttribute('number')) !== i+1 ||
        Number(number?.getAttribute('sub_number')) !== 0 || !Number.isFinite(fade) || Math.abs(fade*1000-cue.fadeMs)>11)
      throw new Error('控台上的 Cue 名称、编号或渐变时间和编排不同。');
    const rows = (s: typeof step) => ma2XmlChildren(ma2XmlChild(s,'CueDatas')!, 'CueData');
    const key = (row: typeof step) => {
      const ch = ma2XmlChild(row,'Channel');
      return [ch?.getAttribute('fixture_id'),Number(ch?.getAttribute('subfixture_id')||1),ch?.getAttribute('attribute_name')].join('/');
    };
    const want = new Map(rows(expectedSteps[i]!).map(row => [key(row),row]));
    const invalid = () => new Error(`Cue ${i+1} 的灯具、效果或速度与编排不同。`);
    if (!ma2XmlChild(step,'CueDatas')) throw invalid();
    for (const actual of rows(step)) {
      const k = key(actual), requested = want.get(k);
      if (!requested) throw invalid();
      want.delete(k);
      if (ma2XmlChildren(actual).some(layer => !ma2XmlChild(requested, layer.localName!))) throw invalid();
      for (const layer of ma2XmlChildren(requested)) {
        if (layer.localName === 'Channel') continue;
        const found = ma2XmlChild(actual,layer.localName!);
        if (!found) throw invalid();
        for (let n=0;n<layer.attributes.length;n++) {
          const attr=layer.attributes.item(n)!;
          if (found.getAttribute(attr.name) !== attr.value && !(attr.name === 'sub_form_index' && attr.value === '0' && !found.hasAttribute(attr.name))) throw invalid();
        }
        if (layer.textContent) {
          const value = Number(found.textContent);
          if (!found.textContent || !Number.isFinite(value) || Math.abs(value - Number(layer.textContent)) > 0.011) throw invalid();
        }
      }
    }
    if (want.size) throw invalid();
  });
}
