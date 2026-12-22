import { choreographyKinds, isCardEffect, type ChoreographyEffect, type ChoreographyKind, type ChoreographyLayer, type ChoreographyFrame, type ChoreographyPoint } from '@tb/schema';

export function danceLayer(kind: ChoreographyKind, start = 0, end = 100, power = isCardEffect(kind) ? 100 : 82): ChoreographyLayer {
  // Cards sample the uncropped source. The centre controls the background push-in.
  if (isCardEffect(kind)) return { kind, start, end, keys: [], x: 50, y: 32, power, speed: 100,
    angle: 0, size: 100, count: 1, hue: 0, protect: kind === 'floatingCards' ? 65 : 30 };
  const index = choreographyKinds.indexOf(kind);
  const jets = [8,10,11,12,13].includes(index);
  return { kind, start, end, keys: [], x: 50, y: jets ? 96 : index === 14 ? 92 : index === 9 ? 0 : 48,
    power, speed: 100, angle: 0, size: 100, count: jets ? (index === 11 ? 4 : 2) : 1,
    hue: [8,9,11,22].includes(index) ? 39 : 198, protect: [9,13,15].includes(index) ? 35 : 0 };
}

export function danceLayers(kind: ChoreographyEffect): ChoreographyLayer[] {
  switch (kind) {
    case 'queenEntrance': return [danceLayer('soulSplit', 16, 46), danceLayer('backGlow', 0, 40, 60),
      danceLayer('sparkJets', 31, 64), danceLayer('goldCurtain', 45, 100, 65)];
    case 'drumDrop': return [danceLayer('speedPush', 0, 88), danceLayer('shockRing', 25, 100),
      danceLayer('colorFringe', 25, 48, 48)];
    case 'fairyDance': return [danceLayer('lensPulse', 0, 100, 42), danceLayer('bloomLights', 0, 100, 55), danceLayer('groundCloud')];
    case 'machineWake': return [danceLayer('keepColor', 0, 86), danceLayer('digitalDust', 15, 65, 54),
      danceLayer('beatSlices', 25, 100, 60), danceLayer('colorFringe', 75, 100)];
    default: return [danceLayer(kind)];
  }
}

export function recommendedBeats(kind: string) {
  if (isCardEffect(kind)) return kind === 'beatCards' ? 4 : 8;
  if (['flash','warmFlash','coldFlash','colorFringe','blackout'].includes(kind)) return 0.5;
  if (['impact','shake','shockRing','rackFocus','zoomBlur','speedPush','cameraFlash','freezeTime'].includes(kind)) return 1;
  if (['drumDrop','ripple','shatter','digitalDust','flameJets','smokeJets','speedInk','soulSplit'].includes(kind)) return 2;
  if (['fairyDance','queenEntrance','machineWake','groundCloud','laserFan','goldCurtain','lensPulse','bloomLights','diamondStars','anamorphic'].includes(kind)) return 8;
  return 4;
}
export function peakFraction(kind: string) {
  switch (kind) {
    case 'beatCards': return 0.25;
    case 'queenEntrance': return 0.375;
    case 'drumDrop': return 0.25;
    case 'cameraFlash': case 'speedPush': return 0.28;
    case 'rackFocus': return 0.5;
    case 'soulSplit': case 'backGlow': case 'lensPulse': return 0.5;
    case 'sparkJets': case 'paperBurst': case 'smokeJets': case 'flameJets': return 0.2;
    default: return 0;
  }
}

type Beat = { atMs: number };
export function danceSpan(beats: readonly Beat[], at: number, count: number, peak = 0) {
  if (beats.length < 2 || ![0.25,0.5,1,2,4,8,16].includes(count)) return;
  let hit = 0;
  for (let i = 1; i < beats.length; i++) {
    if (Math.abs(beats[i]!.atMs - at) < Math.abs(beats[hit]!.atMs - at)) hit = i;
  }
  const point = (i: number) => {
    const n = Math.max(0, Math.min(beats.length - 2, Math.floor(i)));
    const a = beats[n]!.atMs;
    return Math.round(a + (i - n) * (beats[n+1]!.atMs - a));
  };
  const head = hit - peak * count;
  const start = point(head);
  const duration = point(head + count) - start;
  if (duration < 1) return;
  const rhythm = [{at:0, progress:0}];
  // Retain the real beat boundaries, even when the hit lies inside a half beat.
  for (let beat = Math.floor(head)+1; beat < head+count; beat++) {
    const offset = point(beat)-start;
    if (offset>0 && offset<duration && offset/duration>rhythm.at(-1)!.at)
      rhythm.push({at:offset/duration, progress: (beat-head)/count});
  }
  rhythm.push({at:1, progress:1});
  return { start, duration, rhythm };
}

type Rhythm = readonly {at:number; progress:number}[];
export function rhythmProgress(t: number, rhythm?: Rhythm, reverse=false) {
  if (!rhythm || t <= 0 || t >= 1) return t;
  const a = reverse?'progress':'at', b = reverse?'at':'progress';
  const next = rhythm.findIndex(x => x[a] > t);
  const from = rhythm[next-1]!, to=rhythm[next]!;
  return from[b]+(to[b]-from[b])*(t-from[a])/(to[a]-from[a]);
}
export function hitPosition(kind:string, rhythm?:Rhythm) {
  return rhythmProgress(peakFraction(kind),rhythm,true);
}

export function dancePoint(layer: ChoreographyLayer, at: number): ChoreographyPoint {
  const { x, y, power, speed, size, angle, hue, protect, count, keys } = layer;
  const values = { x, y, power, speed, size, angle, hue, protect, count };
  let previous = { ...values, at: 0 };
  for (const key of keys) {
    if (key.at <= at) { previous = key; continue; }
    const t = (at - previous.at) / (key.at - previous.at);
    const smooth = t*t*(3 - 2*t);
    for (const field of Object.keys(values) as (keyof ChoreographyPoint)[]) {
      values[field] = Math.round(previous[field] + (key[field] - previous[field]) * smooth);
    }
    return values;
  }
  for (const field of Object.keys(values) as (keyof ChoreographyPoint)[]) values[field] = previous[field];
  return values;
}

/** Clockwise from the upper left. Send zero offsets too because OBS overlays filter settings. */
export const beatCardPositions = [{ x: 16, y: 15 }, { x: 84, y: 15 }, { x: 81, y: 81 }, { x: 19, y: 81 }] as const;
function cardOffsets(layer: ChoreographyLayer) {
  const points = layer.corners ?? beatCardPositions;
  return {
    cornerX0: (points[0].x - beatCardPositions[0].x) * 10,
    cornerY0: (points[0].y - beatCardPositions[0].y) * 10,
    cornerX1: (points[1].x - beatCardPositions[1].x) * 10,
    cornerY1: (points[1].y - beatCardPositions[1].y) * 10,
    cornerX2: (points[2].x - beatCardPositions[2].x) * 10,
    cornerY2: (points[2].y - beatCardPositions[2].y) * 10,
    cornerX3: (points[3].x - beatCardPositions[3].x) * 10,
    cornerY3: (points[3].y - beatCardPositions[3].y) * 10
  };
}

export function danceFrames(id: string, layers: readonly ChoreographyLayer[], t: number, duration: number, amount: number): ChoreographyFrame[] {
  let token = 0;
  for (let i = 0; i < id.length; i++) token = (Math.imul(token, 31) + id.charCodeAt(i)) >>> 0;
  return layers.flatMap((layer,i) => {
    const phase = (t * 100 - layer.start) / (layer.end - layer.start);
    if (phase < 0 || phase >= 1) return [];
    const p = dancePoint(layer, phase * 100);
    return [{ ...p, ...(layer.kind === 'beatCards' ? cardOffsets(layer) : {}), power: Math.round(amount * p.power), mode: choreographyKinds.indexOf(layer.kind),
      phase: Math.round(phase * 10000), elapsed: Math.round(duration * (t - layer.start/100)), token: token + i }];
  });
}
