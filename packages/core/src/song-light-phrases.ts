import type { LinkWaveform, SongLightChoice } from '@tb/schema';
import { songBeatsAtDensity, type PlacedSongBeats } from './song-beats';

export type SongPhrase = SongLightChoice & { reason: string; relatedAtMs?: number };
const db = (ratio: number) => 20 * Math.log10(Math.max(0.0001, ratio));

// A bar's spectral contour retains the order of its attacks. Equal average volume
// can hide a returning hook or a different rhythm. Compare in beat-relative time.
function contour(wave: LinkWaveform, start: number, end: number) {
  const spec=wave.spectrum;
  if (!spec || !spec.frames || !spec.bands) return [];
  const bins=12, pulses=8, shape=new Float64Array(bins*pulses);
  const frameAt=(ms:number)=>Math.floor(ms*wave.sampleRate/(1000*spec.hopSamples));
  for (let k=0; k<pulses; k++) {
    const a=frameAt(start+(end-start)*k/pulses);
    const b=Math.min(spec.frames,Math.max(a+1,frameAt(start+(end-start)*(k+1)/pulses)));
    for (let t=a; t<b; t++) for (let j=0; j<spec.bands; j++)
      shape[k*bins+Math.floor(j*bins/spec.bands)]! += spec.data[t*spec.bands+j]!*spec.rangeDb/255;
    for (let j=0; j<bins; j++) {
      const bands=Math.ceil((j+1)*spec.bands/bins)-Math.ceil(j*spec.bands/bins);
      shape[k*bins+j]! /= Math.max(1,(b-a)*bands);
    }
  }
  const mean=shape.reduce((sum,v)=>sum+v,0)/shape.length;
  return Array.from(shape,v=>v-mean);
}

function distance(a: number[], b: number[]) {
  return a.length && a.length===b.length ? a.reduce((sum,v,i)=>sum+Math.abs(v-b[i]!),0)/a.length : Infinity;
}

function withinBarChange(shape: number[]) {
  if (!shape.length) return 0;
  // Compare successive eighth-bar slices within each frequency band.
  const bands=12;
  let sum=0;
  for (let i=bands;i<shape.length;i++) sum+=Math.abs(shape[i]!-shape[i-bands]!);
  return sum/(shape.length-bands);
}

/** Measure the rendered song between adjacent yellow marks, in song time (including edited audio). */
export function listen(wave: LinkWaveform, start: number, end: number) {
  const level = [...wave.levels].reverse().find(l => l.samplesPerBucket <= wave.sampleRate * 0.02) ?? wave.levels[0];
  if (!level) throw new Error('这首歌还没有可用的音频波形。');
  const bucket = wave.sampleRate / (1000 * level.samplesPerBucket);
  const first = Math.floor(start * bucket), last = Math.max(first + 1, Math.ceil(end * bucket));
  const peak = (data: Int16Array, i: number) => Math.max(Math.abs(data[2*i] ?? 0), Math.abs(data[2*i+1] ?? 0)) / 32768;
  let energy = 0, bass = 0, attack = 0, previous = peak(level.wave, first);
  for (let i = first; i < Math.min(last, level.wave.length/2); i++) {
    const v = peak(level.wave, i);
    energy += v*v;
    if (level.rhythm) bass += peak(level.rhythm, i)**2;
    attack += Math.max(0,v-previous);
    previous = v;
  }
  const n = last-first, rms = Math.sqrt(energy/n);
  let treble = 0;
  const spec = wave.spectrum;
  if (spec) {
    const band = Math.max(0, Math.min(spec.bands-1, Math.floor(spec.bands * Math.log(1800/spec.minHz)/Math.log(spec.maxHz/spec.minHz))));
    const a = Math.floor(start * wave.sampleRate / (1000*spec.hopSamples));
    const b = Math.min(spec.frames, Math.ceil(end * wave.sampleRate / (1000*spec.hopSamples)));
    for (let t=a; t<b; t++) for (let k=band; k<spec.bands; k++) treble += spec.data[t*spec.bands+k]!;
    treble /= Math.max(1,(b-a)*(spec.bands-band)*255);
  }
  return { shape:contour(wave,start,end), loud: db(rms), bass: db(Math.sqrt(bass/n)/Math.max(0.001,rms)), treble, attack: attack/(n*Math.max(0.01,rms)) };
}

export function songLightPlan(music: PlacedSongBeats, wave: LinkWaveform): SongPhrase[] {
  if (!music.bpm || !wave.levels.length) return [];
  const marks = songBeatsAtDensity(music.beats, 'sparse');
  const spans: {start:number; end:number}[] = [];
  for (const piece of music.pieces) {
    const prior = spans.at(-1);
    if (prior && piece.startMs <= prior.end) prior.end = Math.max(prior.end, piece.startMs+piece.durationMs);
    else spans.push({start:piece.startMs, end:piece.startMs+piece.durationMs});
  }
  return spans.flatMap((span,spanIndex) => {
    const beats = marks.filter(b=>b.atMs>=span.start && b.atMs<span.end);
    if (beats.length < 2) return [];
    const bars = beats.map((b,i)=>listen(wave,b.atMs,beats[i+1]?.atMs ?? span.end));
    const sorted = bars.map(b=>b.loud).sort((a,b)=>a-b);
    const ceiling = sorted[Math.floor((sorted.length-1)*0.85)]!;
    const silence = Math.max(-56,ceiling-36);
    const phrases: SongPhrase[] = [];
    const motifs: { at:number; sound:typeof bars[number]; scene:SongPhrase['scene'] }[]=[];
    const boundaries=new Set(music.segments.filter(s=>s.reason==='structure' || s.reason==='both' || s.edited).map(s=>s.startMs));
    const audible=bars.filter(b=>b.loud>silence);
    const tone=audible.reduce((sum,b)=>sum+b.treble,0)/Math.max(1,audible.length);
    const palette: SongPhrase['palette']=tone>0.38?'amber':tone>0.22?'red':'blue';
    let previous = -1, dark = true;
    for (const [i,bar] of bars.entries()) {
      const atMs = beats[i]!.atMs;
      let scene: SongPhrase['scene'], reason: string, relatedAtMs: number | undefined;
      if (bar.loud <= silence || (spanIndex<spans.length-1 && i===bars.length-1)) {
        if (dark) continue;
        scene='close'; reason='音乐留白，收光';
      } else if (dark) {
        scene=bar.loud >= ceiling-2 && bar.attack>0.09 ? 'call' : 'open';
        reason=previous<0 ? '音乐进入' : '留白后重新起句';
      } else {
        const ref = bars[previous]!;
        const gain = bar.loud-ref.loud, low = bar.bass-ref.bass, high = bar.treble-ref.treble;
        const earlier=motifs.filter(m=>i-m.at>=3 && m.scene!==phrases.at(-1)?.scene && Math.abs(bar.loud-m.sound.loud)<3)
          .map(m=>({m,d:distance(bar.shape,m.sound.shape)})).sort((a,b)=>a.d-b.d)[0];
        const separation=bar.shape.length ? distance(bar.shape,ref.shape) : 0;
        const boundary=boundaries.has(atMs);
        const reprise=earlier && earlier.d<3.4 && (boundary || separation>5) && earlier.d+1.3<separation;
        const edge = Math.max(Math.abs(gain)/3.5,Math.abs(low)/3.4,Math.abs(high)/0.065,Math.abs(bar.attack-ref.attack)/0.075);
        const next = bars[i+1];
        // Hold through passing fills; accept sustained changes or a strong single-bar accent.
        if (!boundary && !reprise && (edge < 1 || (i-previous < 2 && edge < 2.2) ||
          (edge < 1.7 && next && Math.abs(next.loud-ref.loud)<2 && Math.abs(next.bass-ref.bass)<2 &&
            Math.abs(next.treble-ref.treble)<0.04 && Math.abs(next.attack-ref.attack)<0.045))) continue;
        if (reprise) { scene=earlier.m.scene; relatedAtMs=beats[earlier.m.at]!.atMs; reason='前面的乐句再现，呼应原画面'; }
        else if (boundary && withinBarChange(bar.shape)>1 && i-previous>=3 && separation<4) { scene=bar.loud>=ceiling-3?'peak':'reply'; relatedAtMs=beats[previous]!.atMs; reason='同一动机进入下一句，展开队形'; }
        else if (gain < -3 || low < -3.4) { scene='bridge'; reason=gain < -3 ? '整体力度回落' : '低频退去'; }
        else if (gain > 3.5 && bar.loud >= ceiling-3) { scene='peak'; reason='整段力度抬高'; }
        else if (low > 3.4) { scene='reply'; reason='低频进入'; }
        else if (high > 0.045 || bar.attack-ref.attack>0.06) { scene='cross'; reason='高频或打击变密'; }
        else if (edge>=1 || (boundary && separation>4)) { scene='call'; reason='新一句的节奏或音色有变化'; }
        else continue;
        if (scene===phrases.at(-1)?.scene) continue;
      }
      const intensity = Math.round(100*Math.max(0,Math.min(1,1+(bar.loud-ceiling)/20)));
      const texture = Math.round(100*Math.max(0,Math.min(1,bar.treble*1.6+bar.attack)));
      phrases.push({atMs,scene,palette,intensity,texture,option:0,reason,...(relatedAtMs!==undefined && {relatedAtMs})});
      if (scene!=='close') motifs.push({at:i,sound:bar,scene});
      previous=i; dark=scene==='close';
    }
    return phrases;
  });
}
