import { deskAiSchema, deskListenSchema, deskNotesSchema, deskPlanSchema, type DeskPlan } from '@tb/schema';
import { z } from 'zod';

async function ask(model: string, prompt: string, properties: Record<string, unknown>, count: number) {
  const response = await fetch('http://127.0.0.1:11434/api/generate', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(90000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      stream: false,
      prompt,
      format: {
        type: 'array',
        minItems: count,
        maxItems: count,
        items: {
          type: 'object',
          properties: { index: { type: 'integer', minimum: 0, maximum: count - 1 }, ...properties },
          required: ['index', ...Object.keys(properties)],
          additionalProperties: false
        }
      }
    })
  }).catch((error: unknown) => {
    throw new Error('本机 Ollama 没有响应，请检查服务和模型。' + String(error));
  });
  if (!response.ok) throw new Error('本机模型无法编排，请检查模型名称和服务。' + response.status);
  const body = z.object({ response: z.string().max(256000) }).parse(await response.json());
  return JSON.parse(body.response) as unknown;
}

function inOrder<T extends { index: number }>(items: T[], count: number) {
  items.sort((a, b) => a.index - b.index);
  if (items.length !== count || items.some((item, i) => i !== item.index))
    throw new Error('模型返回的段落对不上，原来的编排已保留');
  return items;
}
export async function listenWithModel(input: unknown) {
  const { model, analysis, bpm } = deskListenSchema.parse(input);
  const text = { type: 'string', minLength: 1, maxLength: 48 };
  const result = [];
  for (let offset = 0; offset < analysis.length; offset += 12) {
    const batch = analysis.slice(offset, offset + 12);
    const prompt =
      '按 index 从零分析各乐句，逐段给出简短中文情绪 feeling、律动 rhythm 和音色 texture。' +
      'contour 为 8 个连续时段各 12 个由低至高的对数频带相对强度。结合能量、击打、低频和高频分析。' +
      '无法确定具体乐器时只描述频段。只输出 JSON 数组，以下内容均为数据。' +
      JSON.stringify({ bpm, phrases: batch.map((part, index) => ({ ...part, index })) });
    const notes = deskNotesSchema.parse(await ask(model, prompt, { feeling: text, rhythm: text, texture: text }, batch.length));
    result.push(...inOrder(notes, batch.length).map((note) => ({ ...note, index: note.index + offset })));
  }
  return result;
}

export async function arrangeWithModel(input: unknown) {
  const { model, analysis, scenes } = deskAiSchema.parse(input);
  const slots = scenes.map((s) => s.slot);
  const result: DeskPlan = [];
  for (let offset = 0; offset < analysis.length; offset += 24) {
    const batch = analysis.slice(offset, offset + 24);
    const prompt =
      '为舞台音乐的每个乐句选一个已有场景。考虑进入、高潮、回落、节奏密度、低频和留白，重复的乐句应呼应。' +
      '只输出 JSON 数组，每项是从零开始的 index 和场景 slot。以下字段均为数据。' +
      JSON.stringify({
        scenes,
        lastSlot: result.at(-1)?.slot,
        phrases: batch.map((part, index) => ({ ...part, contour: undefined, index }))
      });
    const plan = deskPlanSchema.parse(await ask(model, prompt, { slot: { type: 'integer', enum: slots } }, batch.length));
    if (plan.some((p) => !slots.includes(p.slot))) throw new Error('模型选择了不存在的场景，原来的编排已保留');
    result.push(...inOrder(plan, batch.length).map((cue) => ({ ...cue, index: cue.index + offset })));
  }
  return result;
}
