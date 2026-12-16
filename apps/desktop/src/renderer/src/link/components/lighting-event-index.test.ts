import { expect, it } from 'vitest';
import { LightingTempoMap } from '@tb/core/link';
import { createLightingDocument, lightingTrackSchema } from '@tb/schema';
import { LightingEventIndex } from './lighting-event-index';

it('滚动与拖动保留窗口边界、原始叠放顺序和窗口外的指针目标', () => {
  const events = [900, 500, 100, 500].map((at, index) => ({ id: String(index), at, kind: 'empty-cue', label: '' }));
  const track = lightingTrackSchema.parse({ id: 'track', name: '灯光', kind: 'ma2', color: '#68c9ed', group: '', muted: false,
    solo: false, locked: false, channel: 1, controller: 7, portProfileId: '', noteNames: {},
    clips: [{ id: 'clip', name: '灯光', start: 0, duration: 1000, timeLock: 'time', muted: false, events }] });
  const index = new LightingEventIndex([track], new LightingTempoMap(createLightingDocument().tempos));
  expect(index.visible(100, 500, null).get('clip')?.map(event => event.id)).toEqual(['1', '2', '3']);
  const drag = { event: track.clips[0]!.events[0]!, ids: ['0', '1', '2'], clipId: 'clip', deltaMs: 400 };
  expect(index.visible(500, 500, drag).get('clip')?.map(event => event.id)).toEqual(['0', '2', '3']);
  expect(index.visibleClips(1001, 2000, [])).toEqual([]);
  expect(index.visibleClips(1001, 2000, ['clip', 'clip']).map(row => row.id)).toEqual(['clip']);
  expect(index.visibleClips(1000, 2000, []).map(row => row.id)).toEqual(['clip']);
  expect(index.visible(1001, 2000, null).size).toBe(0);
});
