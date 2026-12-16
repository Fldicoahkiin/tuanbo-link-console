import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { arrangeWithModel, listenWithModel } from './desk-ai';

const analysis = Array.from({ length: 13 }, (_, i) => ({
  start: i * 500,
  end: (i + 1) * 500,
  mood: '节奏进入',
  energy: 0.6,
  attack: 0.7,
  bass: 0.45,
  contour: [-4, 0, 4]
}));
const request = { model: 'qwen3:8b', analysis, bpm: 120 };
const score = { model: request.model, analysis: analysis.slice(0, 2), scenes: [{ slot: 0, name: '水波' }] };
const response = (value: unknown) => Promise.resolve(Response.json({ response: JSON.stringify(value) }));

describe('软件控台本机模型', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it('逐批分析乐句，校验索引并按歌曲顺序合并', async () => {
    const fake = vi.fn((url: string, body: RequestInit) => {
      expect(url).toBe('http://127.0.0.1:11434/api/generate');
      expect(body.redirect).toBe('error');
      const size = z.object({ format: z.object({ minItems: z.number() }) }).parse(JSON.parse(z.string().parse(body.body))).format.minItems;
      return response(
        Array.from({ length: size }, (_, index) => ({ index, feeling: '紧张', rhythm: '强拍', texture: '低频重' })).reverse()
      );
    });
    vi.stubGlobal('fetch', fake);
    const notes = await listenWithModel(request);
    expect(fake).toHaveBeenCalledTimes(2);
    expect(notes.map((n) => n.index)).toEqual(analysis.map((_, i) => i));
    await expect(listenWithModel({ ...request, audio: 'music.wav' })).rejects.toThrow();
    expect(fake).toHaveBeenCalledTimes(2);
  });
  it('只能选已有场景，不接受重复、缺段或模型直接给出的灯具参数', async () => {
    const valid = { index: 0, slot: 0 };
    for (const invalid of [valid, { index: 1, slot: 1 }, { index: 1, slot: 0, pan: 0.4 }]) {
      vi.stubGlobal('fetch', () => response([valid, invalid]));
      await expect(arrangeWithModel(score)).rejects.toThrow();
    }
    vi.stubGlobal('fetch', () => response([valid]));
    await expect(arrangeWithModel(score)).rejects.toThrow();
    const plan = [valid, { index: 1, slot: 0 }];
    vi.stubGlobal('fetch', () => response(plan));
    expect(await arrangeWithModel(score)).toEqual(plan);
  });
});
