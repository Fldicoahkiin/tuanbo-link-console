import { expect, it } from 'vitest';
import type { Ma2Catalog } from '@tb/schema';
import { showTimeline } from './ma2-show-timeline';

const catalog: Ma2Catalog = {
  readAt: new Date().toISOString(), directory: { show: '现场', generation: '1', version: '3.3.4',
    entries: [37, 21, 50, 99].map(target => ({ name: '节目' + target, target })) },
  entries: [37, 21, 50].map(target => ({ target, name: '节目' + target, slot: 'TC Slot 2', frameFormat: '25 FPS',
    eventCount: target === 50 ? 0 : 1, length: target === 50 ? '0' : '300', offset: target === 50 ? '0' : '34200',
    events: target === 50 ? [] : [{ time: target === 21 ? '330' : '30', action: 'Go', executor: '1.101', cue: null,
      name: '开场', path: 'Timecode:1/Track:2/SubTrack:0/Event:0' }], error: null, warnings: [] }))
};
it('所有时间线共用绝对时码，重叠分行，事件跨节目排序并保留超过设定长度的最后一帧', () => {
  const model = showTimeline(catalog, '25');
  expect(model.rows.map(row => row.target)).toEqual([50, 21, 37, 99]);
  expect(model.rows.filter(row => row.overlap).map(row => row.target)).toEqual([21, 37]);
  expect(model.events.map(event => [event.row.target, event.point.absolute])).toEqual([[37, '00:19:01:00'], [21, '00:19:11:00']]);
  expect(model.span).toBe(34531);
  expect(model.rows[3]?.start).toBeNull();
  expect(model.rows[3]?.issue).toBeTruthy();
});
it('扫描带回的原始空轨、松键、推杆都按节目起点放到同一时钟', () => {
  const data = structuredClone(catalog);
  const first = data.entries[0]!;
  first.eventCount = 2;
  first.nativeTimeline = { index: 36, attributes: { offset: first.offset!, lenght: '300' }, tracks: [
    { index: 0, executorName: null, executorAddress: [], attributes: {}, subtracks: [] },
    { index: 1, executorName: '高光', executorAddress: [], attributes: {}, subtracks: [
      { index: 0, attributes: {}, events: [
        { path: 'one', cueAddress: [], cueName: null, attributes: { command: 'Flash', pressed: 'false', time: '30' } },
        { path: 'two', cueAddress: [], cueName: null, attributes: { fader_level: '0.5', time: '30' } }
      ] }
    ] }
  ] };
  const model = showTimeline(data, '30');
  expect(model.rows[2]?.view?.lanes).toHaveLength(2);
  expect(model.events.map(value => value.tick)).toEqual([34230, 34230, 34530]);
  expect(model.events[0]?.point.action).toContain('松开');
  expect(model.events[1]?.point.level).toBe('0.5');
});
