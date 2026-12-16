import { expect, it } from 'vitest';
import { createLightingDocument, lightingDeskSchema, rundownItemSchema, type LightingDocument } from '@tb/schema';
import { demoDesk, deskIdle, emptyDesk, renderDesk } from './desk';
import { arrangementSource, editDeskCue } from './desk-score';
import { planConsoleArrangement, planDeskArrangement } from './lighting-arrangement';
import { placeConsoleCue } from './lighting-cue-placement';
import { moveLightingEffect } from './lighting-effect-group';
import { acceptMusicStructure } from './music-structure';

const audio = { assetId: 'a', relativePath: 'song.wav', sha256: 'a'.repeat(64), durationMs: 24000 };
const music = acceptMusicStructure({}, audio, { sourceSha256: audio.sha256, durationMs: 24000, bpm: 120, items: [
  ...Array.from({ length: 48 }, (_, i) => ({ id: 'b' + i, kind: 'beat' as const, name: '拍点', startMs: i * 500, endMs: null })),
  ...Array.from({ length: 12 }, (_, i) => ({ id: 'd' + i, kind: 'downbeat' as const, name: '强拍', startMs: i * 2000, endMs: null }))
] }, 'test');
const song = rundownItemSchema.parse({ id: 'a', title: '测试', referenceAudio: audio, music });
const bars = [12000, 12000, 0, 0, 4000, 4000, 26000, 26000, 26000, 26000, 0, 0];
const wave = { sampleRate: 1000, sampleCount: 24000, levels: [{ samplesPerBucket: 20,
  wave: Int16Array.from(bars.flatMap(v => Array.from({ length: 200 }, (_, i) => i % 2 ? v : -v))), rhythm: null }], spectrum: null };
const source = arrangementSource(song, { cues: [], bpm: 120, delay: 0 }, wave);
const whole = { start: 0, end: 24000, duration: 24000, frameMs: 40 };
const demo = demoDesk();
const rig = { ...demo, fixtures: [...demo.fixtures].reverse(), scenes: demo.scenes.filter(s => s.slot >= 24) };
const sequence = { sequence: 37, name: '舞曲', cues: [
  { number: '1.000', name: '开场' }, { number: '2.500', name: '高潮' }, { number: '3.000', name: '收光' }
] };
const events = (doc: LightingDocument) => doc.tracks.flatMap(t => t.clips.flatMap(c => c.events)).filter(e => e.kind === 'ma2');

it('使用已确认的节目节拍和实际波形，按乐句换灯，静音时收光，重开不重复占用场景', () => {
  const plan = planDeskArrangement(rig, source, whole, 'stage');
  expect(plan.rows.map(r => r.at)).toEqual([0, 4000, 8000, 12000, 20000]);
  expect(plan.added.length).toBeLessThan(plan.rows.length);
  expect(plan.rig.scenes.slice(0, rig.scenes.length)).toEqual(rig.scenes);
  expect(plan.added[0]?.layers).toHaveLength(2);
  expect(renderDesk(plan.rig, deskIdle, 2000, plan.track).lamps.some(l => l.values.brightness > 0)).toBe(true);
  expect(renderDesk(plan.rig, deskIdle, 5000, plan.track).lamps.every(l => l.values.brightness === 0)).toBe(true);
  const saved = lightingDeskSchema.parse(plan.rig), track = rundownItemSchema.parse({ ...song, deskTrack: plan.track }).deskTrack!;
  const again = planDeskArrangement(saved, arrangementSource(song, track, wave), whole, 'stage');
  expect(again.added).toEqual([]);
  expect(again.replaced).toBe(5);
  expect(again.track).toEqual(track);
});

it('从舞台坐标生成左右方向，移动灯位后创建新场景，保留原场景给其他节目', () => {
  const part = { ...source, phrases: source.phrases.map(p => ({ ...p, scene: 'call' as const })) };
  const first = planDeskArrangement(rig, part, whole, 'stage');
  const order = first.added[0]!.layers[0]!.fixtures;
  const moved = { ...first.rig, fixtures: rig.fixtures.map(f => ({ ...f, x: -f.x })) };
  const second = planDeskArrangement(moved, part, whole, 'stage');
  expect(second.added).toHaveLength(1);
  expect(second.added[0]!.layers[0]!.fixtures[0]).not.toBe(order[0]);
  expect(second.rig.scenes).toContainEqual(first.added[0]);
  const reverse = planDeskArrangement(rig, { ...part, phrases: part.phrases.map(p => ({ ...p, scene: 'reply' as const })) }, whole, 'stage');
  expect(reverse.added[0]!.layers[0]!.fixtures).toEqual([...order].reverse());
});

it('按实际延迟框选，保留选区外和微调 10 ms 的手动点，已有场景模式不新增场景', () => {
  const original = planDeskArrangement(demo, source, whole, 'saved');
  const moved = editDeskCue({ ...original.track, delay: 200 }, 8000, { ...original.track.cues[2]!, at: 8010 });
  const next = planDeskArrangement(demo, arrangementSource(song, moved, wave), { ...whole, start: 4200, end: 12200 }, 'saved');
  expect(next).toMatchObject({ added: [], kept: 1, replaced: 1, rows: [{ at: 4200, name: '收光' }] });
  expect(next.track.cues).toEqual(moved.cues);
  expect(next.rig).toBe(demo);
  expect(() => planDeskArrangement(demo, arrangementSource(song, moved, wave), { ...whole, start: 8100, end: 8300 }, 'saved')).toThrow(/手动/);
});

it('没有灯位、没有强拍、场景不足时不提供可写入的草稿，缺少收光场景时给出提示', () => {
  expect(() => planDeskArrangement(emptyDesk(), source, whole, 'stage')).toThrow(/配灯/);
  expect(() => arrangementSource(rundownItemSchema.parse({ id: 'no', title: '无' }), source.music, wave)).toThrow(/节拍/);
  expect(() => planDeskArrangement(rig, source, whole, 'saved')).toThrow(/亮灯/);
  const full = { ...demo, scenes: Array.from({ length: 24 }, (_, slot) => ({ ...demo.scenes[0]!, slot })) };
  expect(() => planDeskArrangement(full, source, whole, 'stage')).toThrow(/空位不足/);
  expect(planDeskArrangement(full, source, whole, 'saved').warnings.join()).toContain('全暗');
  expect(full.scenes).toHaveLength(24);
});

it('MA2 开场、高潮和收光按已读名称选材，保留小数 Cue、跟踪和手动点，重排不堆点', () => {
  const doc = placeConsoleCue(createLightingDocument(), { sequence: 90, cue: '1', executor: '', name: '现场手工' }, 8010, 24000);
  const plan = planConsoleArrangement(doc, source, whole, sequence, true);
  expect(plan.rows.map(r => r.at)).toEqual([0, 4000, 12000, 20000]);
  expect(plan.rows.map(r => r.name)).toEqual(['Cue 1.000 · 开场', 'Cue 3.000 · 收光', 'Cue 2.500 · 高潮', 'Cue 3.000 · 收光']);
  expect(events(plan.document)).toContainEqual(expect.objectContaining({ cue: '2.500', sequence: 37, includeTracking: true, songGenerated: true }));
  const again = planConsoleArrangement(plan.document, source, whole, sequence, false);
  expect(again).toMatchObject({ kept: 1, replaced: 4 });
  expect(events(again.document)).toHaveLength(5);
  expect(events(again.document)).toContainEqual(events(doc)[0]);
  expect(events(doc)).toHaveLength(1);
});

it('MA2 预览换 Cue 后按手动点保留，选择限于当前序列', () => {
  const doc = createLightingDocument();
  const plan = (cue: string) => planConsoleArrangement(doc, source, whole, sequence, true, new Map([[0, cue]]));
  expect(() => plan('9')).toThrow(/当前序列/);
  const changed = plan('2.500');
  expect(changed.rows[0]?.name).toContain('高潮');
  const again = planConsoleArrangement(changed.document, source, whole, sequence, false);
  expect(again).toMatchObject({ kept: 1, replaced: 4 });
  expect(events(again.document).find(e => e.at === 0)).toMatchObject({ cue: '2.500', includeTracking: true });
  expect(events(doc)).toHaveLength(0);
});

it('MA2 不覆盖人工移动、改名、锁定和范围外的点，缺少收光素材时也保留原收光点', () => {
  const first = planConsoleArrangement(createLightingDocument(), source, whole, sequence, undefined);
  const start = events(first.document)[0]!;
  expect(start.id).toMatch(/^[\w-]+$/);
  const moved = moveLightingEffect(first.document, start.id, 10, whole.duration);
  events(moved).find(e => e.at === 8000)!.label = '手改';
  const partial = { ...whole, end: 20000 };
  const next = planConsoleArrangement(moved, source, partial, { ...sequence, cues: sequence.cues.slice(0, 2) }, true);
  expect(next.rows.map(r => r.at)).toEqual([12000]);
  expect(next.warnings.join()).toContain('收光');
  expect(events(next.document)).toHaveLength(5);
  expect(events(next.document).find(e => e.at === 8000)?.label).toBe('手改');
  expect(events(next.document).find(e => e.at === 10)?.id).toBe(start.id);
  for (const track of moved.tracks) track.locked = true;
  expect(() => planConsoleArrangement(moved, source, whole, sequence, true)).toThrow(/保留/);
  expect(() => planConsoleArrangement(createLightingDocument(), source, whole, { ...sequence, cues: [] }, true)).toThrow(/亮灯/);
});
