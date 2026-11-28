import { execFile } from 'node:child_process';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { depthRowCandidates, lightingRowMismatch, movementNames } from '@tb/core/link';
import {
  allowsInstantBlackout,
  lightingFamilyNames,
  lightingPhraseSchema,
  lightingMovementSchema,
  lightingBriefSchema,
  lightingDecisionSchema,
  type LightingBrief,
  type LightingDecision,
  type LightingPhrase,
} from '@tb/schema';

import { lightingModelPaths } from './lighting-model-files';
import instructions from './lighting-intent-prompt.md?raw';
import blackoutExample from './lighting-intent-blackout.md?raw';

const execute = promisify(execFile);

// Speak the same movement names the operator sees in the preview. The Show compiler only receives typed actions.
const missingCapabilities = {
  照射指定位置: '指定光束落点需要已核实的位置预置或现场校准。',
  调色: '当前灯排编排支持调光，颜色变化需要可用的颜色素材。',
  跟踪人物: '人物跟踪需要实际的位置输入。',
  其他动作: '当前支持按灯排编排亮灭和节奏，请说明灯从哪里开始、往哪走。',
};
const rawPhrase = z
  .object({
    原话: z.string().min(1).max(300),
    动作: z.enum([...Object.values(movementNames), ...Object.keys(missingCapabilities)]),
    灯排: z.number().int(),
    每步拍数: z.number().nullable(),
    遍数: z.number().int().nullable(),
  })
  .strict();
const arrangement = lightingDecisionSchema.options[0].shape;
const modelDecision = z
  .object({ 动作表: z.array(rawPhrase).min(1).max(12), 速度: z.number().nullable(), 亮度: z.number().nullable() })
  .strict();
const floorWord = /地排|落地灯|地灯|地面|地上/u;
const flownWord = /顶挂|挂顶|顶灯|吊挂|吊顶|顶上|棚顶|天花板/u;
function namedMount(text: string) {
  const floor = floorWord.test(text), flown = flownWord.test(text);
  return floor === flown ? undefined : floor ? 'floor' : 'flown';
}

const nextAction = /(?:然后|接着|随后|之后|[，,]\s*再)/u;
const actionSegments = (text: string) => text.split(nextAction).map((s) => s.trim()).filter(Boolean);
const compact = (s: string) => s.replace(/[\s·]/gu, '');
const fixtureException = /除外|例外|排除|除去|除了|除.+(?:以外|之外)|不(?:动|收黑|熄灯|关灯)|保持(?:原样|不变)/u;
const restrictedBlackout = '请写明要收黑的灯排，或在动作表中选排。';

// The model can confuse adjacent names (内架/外架). Resolve an explicitly quoted group against the operator's list.
function quotedRow(clause: string, rows: LightingBrief['rows']) {
  const quoted = Array.from(clause.matchAll(/「([^」]+)」|『([^』]+)』|“([^”]+)”|"([^"]+)"/gu),
    m => compact(m[1] ?? m[2] ?? m[3] ?? m[4]!));
  if (!quoted.length || /不要|不用|排除|除了|除外|不参与|不动|保持不变/u.test(clause)) return;
  const matches = rows.flatMap((r, i) => quoted.includes(compact(r.name)) ? [i + 1] : []);
  if (matches.length === 1 && quoted.every(name => name === compact(rows[matches[0]! - 1]!.name))) return matches[0];
  if (matches.length > 1 && new Set(matches.map(i => compact(rows[i - 1]!.name))).size < matches.length)
    return '选中的灯排有重名。请先给这几排起不同的名字，或只勾选要用的一排。';
}

function actionClause(text: string, quote: string, at: number, blackout: boolean) {
  const punctuation = /[，,。；;]/u;
  const head = text.slice(0, at).split(nextAction).at(-1)!;
  const before = head.split(punctuation);
  const tail = text.slice(at + quote.length).split(nextAction)[0]!;
  const after = tail.split(punctuation)[0]!;
  const clause = before.at(-1)! + quote + after;
  const scope = /([^，,。；;]+)[，,][^，,。；;]*$/u.exec(head)?.[1]?.trim();
  const scoped = scope && (/^(?:只用|只选|仅用|仅选|选用)/u.test(scope) || (blackout && fixtureException.test(scope)))
    ? scope + '，' + clause : clause;
  if (!blackout) return scoped;
  const exception = /^[，,]\s*([^，,。；;]+)/u.exec(tail.slice(after.length))?.[1];
  return exception && fixtureException.test(exception) ? scoped + '，' + exception : scoped;
}

function blackoutScope(clause: string) {
  const address = compact(clause).replace(/^(?:然后|随后|最后|再|立即|同时|一起)+/u, '');
  const all = /全[场棚](?:的?(?:所有|全部)?灯(?:排|具)?)?|(?:全部|所有)(?:选中|勾选|允许使用)?的?灯(?:排|具)?/u.exec(address);
  if (all && (fixtureException.test(address) || /不要|不用|别让|不能/u.test(address)))
    return 'restricted';
  // A global address is authoritative only when it directly addresses the blackout action.
  // “这排里的所有灯” and quoted row names still address that particular row.
  if (all) {
    const before = address.slice(0, all.index), after = address.slice(all.index + all[0].length);
    if (/^[请让把将]*$/u.test(before) &&
      /^(?:都|一起|同时|立即|马上|全部|统一|直接|立刻|一并)*(?:收黑|熄灯|关灯|关掉|熄灭|全灭|黑场)/u.test(after)) return 'all';
    if (/^(?:请)?(?:熄灭|关掉|收黑)$/u.test(before) && /^(?:$|[。！!]|并保持|保持)/u.test(after)) return 'all';
  }
  if (/^(?:收黑|熄灯|关灯|全灭|黑场|保持黑场)(?:$|[。！!]|并保持|保持|后结束|[零一二两三四五六七八九十半\d]+拍)/u.test(address))
    return 'used';
}

// Only a quantity attached to the row itself is a row size. A chase may change one lamp per beat.
function explicitRowSize(subject: string) {
  const text = subject.normalize('NFKC').replaceAll('两', '二');
  const match = /([\d零〇一二三四五六七八九十百千万]+)(?:台|盏)(?:灯具?)?(?:的?[那这]一?排|的一?排)|(?:那一?排|这一?排|一排)(?:共有|一共|总共|有|共)?([\d零〇一二三四五六七八九十百千万]+)(?:台|盏)/u.exec(text);
  if (!match || /(?:至少|最多|超过|不到|不足|多于|少于|[到至约近第余多几.~\-])$/u.test(text.slice(0, match.index))) return;
  const token = match[1] ?? match[2]!;
  if (/^\d+$/u.test(token)) return Number(token);
  let total = 0, digit = 0, place = 1;
  for (const char of token.replaceAll('〇', '零')) {
    const value = '零一二三四五六七八九'.indexOf(char);
    if (value >= 0) {
      digit = value;
      if (!value) place = 1;
    }
    else {
      const unit = { 十: 10, 百: 100, 千: 1000, 万: 10000 }[char];
      if (!unit) return;
      total += (digit || 1) * unit;
      place = unit / 10;
      digit = 0;
    }
  }
  return total + digit * place;
}

/** The model chooses an action. Explicit physical selection must also be supported by the row records. */
function criteriaFromClause(brief: LightingBrief, clause: string, row: LightingBrief['rows'][number] | undefined) {
  let subject = compact(clause);
  const distinctive = (s: string) => s.replace(floorWord, '').replace(flownWord, '').replace(/[灯具组排]/gu, '');
  const mentionsName = (name: string) => Boolean(distinctive(name)) && (/^[a-z\d]+$/iu.test(name)
    ? new RegExp('(?<![a-z0-9])' + name + '(?![a-z0-9])', 'iu').test(subject) : subject.includes(name));
  let named = false;
  if (row) {
    const name = compact(row.name);
    // Calling a named group is valid even when its installation is unknown. Keep qualifiers outside the name.
    const literal = distinctive(name) && (floorWord.test(name) || flownWord.test(name)) ? name :
      ['「' + name + '」', '『' + name + '』', '“' + name + '”', '"' + name + '"', '名为' + name, '叫做' + name, '叫' + name].find(s => subject.includes(s));
    named = mentionsName(name);
    if (literal && subject.includes(literal)) {
      if (brief.rows.filter(r => compact(r.name) === name).length > 1)
        return '选中的灯排有重名。请先给这几排起不同的名字，或只勾选要用的一排。';
      subject = subject.replace(literal, '');
      named = true;
    }
  }
  if (/不要|不用|排除|除外|不参与|不动|保持不变/u.test(subject)) return;
  const mount = namedMount(subject);
  // “光束汇到中心” describes a beam target. Only a lamp or row designation selects this family.
  const snake = subject.includes('响尾蛇'), beam = /光束灯|光束(?:的?那一?排|这一?排|排)|地排光束/u.test(subject);
  const family = snake === beam ? undefined : snake ? 'rattlesnake' : 'beam';
  const nearest = /最靠近?观众|离观众最近/u.test(subject);
  const farthest = /离观众最远|最远离观众/u.test(subject);
  const depth = nearest === farthest ? undefined : nearest ? 'nearest' as const : 'farthest' as const;
  const count = explicitRowSize(subject);
  if (count !== undefined && (count < 1 || count > 10000)) return '请核对这排灯的台数。';
  if (!mount && !family && !depth && !count) return;
  const criteria: NonNullable<LightingPhrase['rowCriteria']> = { ...(mount && { mount }), ...(family && { family }), ...(depth && { depth }), ...(count && { count }) };
  let candidates: number[] = [];
  if (depth && !named && !/[「『“"]|名为|叫做/u.test(subject) && !brief.rows.some(r => mentionsName(compact(r.name)))) {
    candidates = depthRowCandidates(criteria, brief.rows, 'known');
    if (!candidates.length) candidates = depthRowCandidates(criteria, brief.rows, 'unknown');
  } else if ((count || family || (mount && /(?:那|这)一?排|其中一排|一排(?:地灯|顶灯|落地灯)/u.test(subject))) && !depth && !named) {
    candidates = brief.rows.flatMap((candidate, i) => (!count || candidate.count === count) &&
      (!family || candidate.family === family) && (!mount || candidate.mount === mount) ? [i + 1] : []);
  }
  return { criteria, candidates };
}

export function readLightingDecision(raw: string, brief: LightingBrief): LightingDecision {
  const decision = modelDecision.parse(JSON.parse(raw));
  if (!arrangement.bpm.safeParse(decision.速度).success || !arrangement.level.safeParse(decision.亮度).success)
    return { kind: 'unsupported', reason: '速度支持 30 到 240 BPM，亮度支持 1% 到 100% 的整数。请调整后再生成。' };
  const result: Extract<LightingDecision, { kind: 'arrangement' }> = {
    kind: 'arrangement',
    phrases: [],
    bpm: decision.速度,
    level: decision.亮度,
  };
  let quoteEnd = 0;
  // Find required global blackouts in the request itself. The model can skip the whole action.
  const globalBlackouts = new Set<number>();
  for (const verb of brief.text.matchAll(/收黑|熄灯|关灯|全灭|黑场|关掉|熄灭/gu)) {
    const scope = blackoutScope(actionClause(brief.text, verb[0], verb.index, true));
    if (scope === 'restricted') return { kind: 'unsupported', reason: restrictedBlackout };
    if (scope === 'all') globalBlackouts.add(verb.index);
  }
  const choices: Extract<LightingDecision, { kind: 'chooseRows' }>['choices'] = [];
  for (const [index, step] of decision.动作表.entries()) {
    const movement = lightingMovementSchema.options.find((key) => movementNames[key] === step.动作);
    if (!movement) {
      const reason = Object.entries(missingCapabilities).find(([key]) => key === step.动作)![1];
      return { kind: 'unsupported', reason };
    }
    // A round trip may describe two movements with one quote. Repeated quotes in successive clauses use successive occurrences.
    const next = brief.text.indexOf(step.原话, quoteEnd);
    const at = next >= 0 ? next : brief.text.indexOf(step.原话);
    if (at < 0)
      return { kind: 'unsupported', reason: '无法把生成的动作与原话对应，请拆开描述每个动作。' };
    const clause = actionClause(brief.text, step.原话, at, movement === 'dark');
    quoteEnd = Math.max(quoteEnd, at + step.原话.length);
    const namedRow = quotedRow(clause, brief.rows);
    if (typeof namedRow === 'string') return { kind: 'unsupported', reason: namedRow };
    const requested = namedRow ?? step.灯排;
    const scope = movement === 'dark' ? blackoutScope(clause) : undefined;
    if (scope === 'restricted') return { kind: 'unsupported', reason: restrictedBlackout };
    const target = movement !== 'dark' ? requested : scope === 'all' ? 0 : scope === 'used' ? scope : requested || 'used';
    if (scope === 'all') {
      for (const offset of globalBlackouts) {
        const between = brief.text.slice(Math.min(at + step.原话.length, offset), Math.max(at, offset));
        if (!/[，,。；;]/u.test(between) && !nextAction.test(between)) globalBlackouts.delete(offset);
      }
    }
    const address = target === 'used' ? 0 : target;
    const row = address || undefined;
    const selected = movement === 'alternateRows' ? undefined : row;
    const named = selected ? brief.rows[selected - 1] : brief.rows.length === 1 ? brief.rows[0] : undefined;
    const selection = criteriaFromClause(brief, clause, named);
    if (typeof selection === 'string') return { kind: 'unsupported', reason: selection };
    const criteria = selection?.criteria;
    const candidates = selection?.candidates ?? [];
    const choose = candidates.length > 1 || (candidates.length === 1 && Boolean(criteria?.depth));
    if (choose && movement === 'alternateRows') return { kind: 'unsupported', reason: '逐排交替需要多排灯，请明确要交替的灯排。' };
    if (choose) choices.push({ phraseIndex: index, rows: candidates });
    else if (address < 0 || address > brief.rows.length) {
      const reason = criteria?.count && lightingRowMismatch(criteria, brief.rows, address);
      return { kind: 'unsupported', reason: reason || '无法确定这段动作对应哪一排。请核对排名、安装位置和允许使用的灯排，再生成编排。' };
    }
    const mismatch = !choose && criteria && lightingRowMismatch(criteria, brief.rows, selected);
    if (mismatch) return { kind: 'unsupported', reason: mismatch };
    const beats = /拍|beat/i.test(brief.text) ? step.每步拍数 : null;
    const repeat = /遍|次|轮|重复|循环|repeat/i.test(brief.text) ? (step.遍数 ?? 1) : 1;
    const ending = allowsInstantBlackout(movement, repeat, index === decision.动作表.length - 1);
    const phrase = lightingPhraseSchema.safeParse({
      movement,
      ...(criteria && (choose || target !== 'used') && { rowCriteria: criteria }),
      // The operator's timing controls supply the defaults. A BPM alone never specifies the length of a step.
      beats: beats ?? (ending ? 0 : 1),
      repeat,
      ...(!choose && movement !== 'alternateRows' && brief.rows.length > 1 && target && { row: target }),
    });
    if (!phrase.success || (phrase.data.beats === 0 && !ending))
      return { kind: 'unsupported', reason: '本次动作超出可用的拍数或遍数，请在动作表中查看可用节奏。' };
    result.phrases.push(phrase.data);
  }
  if (globalBlackouts.size) return { kind: 'unsupported', reason: '生成的动作漏了全场收黑。请在动作表补上收黑并选择全部勾选的排。' };
  // Separate row actions in the current score run in sequence. Avoid serializing an explicitly parallel cue.
  if (result.phrases.length > 1 && /[，,；;。]\s*(?:与此同时|同时)|一边.+一边/u.test(brief.text))
    return { kind: 'unsupported', reason: '这些灯排需要同时做不同动作。当前可让多排同步做同一动作，或按先后分别编排。' };
  return choices.length ? { ...result, kind: 'chooseRows', choices } : result;
}
export class LightingIntentModel {
  private running = false;
  constructor(private readonly locate = lightingModelPaths) {}
  async plan(input: LightingBrief): Promise<LightingDecision> {
    const brief = lightingBriefSchema.parse(input);
    if (this.running) throw new Error('已有一段编灯需求正在处理');
    this.running = true;
    try {
      return await infer(brief, this.locate());
    } finally {
      this.running = false;
    }
  }
}
async function infer(
  brief: LightingBrief,
  { binary, model }: ReturnType<typeof lightingModelPaths>,
): Promise<LightingDecision> {
  try {
    await Promise.all([access(binary), access(model)]);
  } catch (cause) {
    throw new Error('本机尚未准备编灯模型。请先下载模型，或手动编排动作。', { cause });
  }
  const temp = await mkdtemp(join(tmpdir(), 'tbl-light-plan-'));
  try {
    const prompt = join(temp, 'prompt.txt'),
      schema = join(temp, 'schema.json');
    const user = JSON.stringify({
      选中灯排: brief.rows.map((row, i) => ({
        编号: i + 1, 名称: row.name, 台数: row.count,
        ...(row.family && { 灯排类别: lightingFamilyNames[row.family] }),
        ...(row.mount && { 安装位置: row.mount === 'floor' ? '地排' : '顶挂' }),
        ...(row.depth && {
          图纸: row.depth.frame === 'm' ? '米制' : row.depth.frame,
          前后范围: [row.depth.min, row.depth.max].map((v) => Number(v.toFixed(3))),
        }),
      })),
      编灯要求: brief.text,
      ...(brief.focusPresets && { 已勾选的位置预置: brief.focusPresets }),
      先后分段: actionSegments(brief.text),
    }).replaceAll('<', '\\u003c');
    await Promise.all([
      writeFile(
        prompt,
        '<|im_start|>system\n' +
          instructions +
          (/黑场|收黑|熄灯|全灭|blackout/iu.test(brief.text) ? '\n' + blackoutExample.trimEnd() + '\n' : '') +
          '<|im_end|>\n<|im_start|>user\n' +
          user +
          '<|im_end|>\n<|im_start|>assistant\n',
      ),
      writeFile(schema, JSON.stringify(z.toJSONSchema(modelDecision))),
    ]);
    const { stdout } = await execute(
      binary,
      [
        '--model',
        model,
        '--file',
        prompt,
        '--json-schema-file',
        schema,
        '--no-conversation',
        '--no-display-prompt',
        '--no-warmup',
        '--no-perf',
        '--simple-io',
        '--no-escape',
        '--temp',
        '0',
        '--seed',
        '1',
        '--threads',
        '4',
        '--ctx-size',
        '8192',
        '--predict',
        '2048',
      ],
      { windowsHide: true, timeout: 120000, maxBuffer: 1024 * 1024, encoding: 'utf8' },
    ).catch((cause: unknown) => {
      const timedOut = cause instanceof Error && 'killed' in cause && cause.killed;
      throw new Error(
        timedOut
          ? '本机生成超过两分钟。可缩短要求，或在动作表里继续编排。'
          : '本机推理组件未能完成生成，请检查可用内存和已安装的模型文件。',
        { cause },
      );
    });
    const raw = stdout
      .trim()
      .replace(/\s*\[end of text\]\s*$/, '')
      .trim();
    try {
      return readLightingDecision(raw, brief);
    } catch (cause) {
      throw new Error('本机模型没有给出完整可用的编排，请缩短需求或拆成两段。', { cause });
    }
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}
