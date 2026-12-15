import { describe, expect, it } from 'vitest';
import type { Ma2Catalog, Ma2EffectLibrary } from '@tb/schema';
import { materialReadResult, readIndicator, timelineReadResult } from './ma2-read-results';

const directory = { show: '排练', generation: '1', version: '3.9', entries: [1, 2, 3].map(target => ({ target, name: String(target) })) };
const readAt = '2026-11-27T00:00:00Z';
const timecode = { target: 1, name: '第一首', eventCount: 1, offset: null, slot: null, frameFormat: null, warnings: [], error: null,
  events: [{ path: '1.1', time: '0', action: 'Go', executor: '1.1', cue: null, name: null }] };
const sequence = { sequence: 1, name: '灯光', cues: [{ index: 0, number: '1.000', name: null }] };
const catalog: Ma2Catalog = { directory, readAt, entries: [timecode] };
const pool: Ma2EffectLibrary = { directory, readAt, sequences: [sequence], fixtureUsage: [], errors: [] };

describe('工程最近读取结果', () => {
  it('空目录读取完成时显示零条', () => {
    const empty = { ...directory, entries: [] };
    expect(timelineReadResult({ ...catalog, directory: empty, entries: [] })).toEqual({ status: '已读完', count: '0 / 0 条时间线 · 0 项时间线动作', detail: '' });
    expect(materialReadResult({ ...pool, directory: empty, sequences: [] }).status).toBe('已读完');
  });

  it('分别统计已读取、失败、缺失和读取后转换出错的时间线', () => {
    const result = timelineReadResult({ ...catalog, entries: [{ ...timecode, conversionError: '不能转换' },
      { ...timecode, target: 2, error: '读取失败' }, { ...timecode, target: 4 }] });
    expect(result).toEqual({ status: '未读完整', count: '1 / 3 条时间线 · 1 项时间线动作',
      detail: '1 条读取失败 · 1 条还没读到 · 1 条已读取，转成歌曲 Cue 时出错' });
  });

  it('只数本次目录中已成功读取的序列与 Cue', () => {
    const result = materialReadResult({ ...pool, sequences: [sequence, { ...sequence, sequence: 2 }, { ...sequence, sequence: 4 }],
      errors: [{ sequence: 2, message: '读取失败' }] });
    expect(result).toEqual({ status: '未读完整', count: '1 / 3 个序列 · 1 个 Cue', detail: '1 个序列读取失败 · 1 个序列还没读到' });
  });

  it('读够数量后仍显示来源确认或中断状态', () => {
    const one = { ...directory, entries: directory.entries.slice(0, 1) };
    expect(timelineReadResult({ ...catalog, directory: one, sourceUnverified: true }).status).toBe('来源还没确认');
    expect(materialReadResult({ ...pool, directory: one, incomplete: '读取中断' })).toEqual({
      status: '未读完整', count: '1 / 1 个序列 · 1 个 Cue', detail: '读取中断',
    });
  });
});

it('只有已确认、无失败和转换错误的完整结果才标绿，当前状态优先于上次记录', () => {
  const one = { ...catalog, directory: { ...directory, entries: directory.entries.slice(0, 1) } };
  const done = timelineReadResult(one);
  const job = { busy: false, error: '', message: '' };
  expect(readIndicator(undefined).tone).toBe('idle');
  expect(readIndicator(done).tone).toBe('success');
  expect(readIndicator(done, { ...job, busy: true }).tone).toBe('reading');
  expect(readIndicator(done, { ...job, busy: true, waiting: true }).tone).toBe('waiting');
  expect(readIndicator(done, { ...job, error: '连接已断开' }).tone).toBe('failed');
  expect(readIndicator(done, job, 'failed').tone).toBe('failed');
  expect(readIndicator(done, job, 'skipped').tone).toBe('idle');
  expect(readIndicator(timelineReadResult(catalog)).tone).toBe('warning');
  expect(readIndicator(timelineReadResult({ ...one, sourceUnverified: true })).tone).toBe('warning');
  expect(readIndicator(timelineReadResult({ ...one, entries: [{ ...timecode, conversionError: '转换失败' }] })).tone).toBe('warning');
  expect(readIndicator(timelineReadResult({ ...one, entries: [{ ...timecode, error: '控台无响应' }] })).tone).toBe('failed');
});
