import { lightingModelPaths } from './lighting-model-files';
import { lightingDecisionSchema, lightingScoreSchema, type LightingBrief } from '@tb/schema';
import { describe, expect, it } from 'vitest';
import { LightingIntentModel, readLightingDecision } from './lighting-intent-model';

const rows = (...names: string[]) => names.map((name) => ({ name, count: 6 }));

it('全场和普通收黑均按原话定范围，忽略模型沿用的排号', () => {
  const choices = rows('地排 · 响尾蛇', '地排 · 光束', '顶挂 · 内架');
  const read = (ending: string, guess: number, quote = '收黑') => readLightingDecision(JSON.stringify({
    动作表: [{ 原话: '逐台亮', 动作: '按排内顺序', 灯排: 1, 每步拍数: null, 遍数: null },
      { 原话: quote, 动作: '选中灯排收黑', 灯排: guess, 每步拍数: null, 遍数: null }], 速度: null, 亮度: null,
  }), { text: '地排响尾蛇逐台亮，最后' + ending + '。', rows: choices });
  for (const guess of [1, -1, 9]) {
    for (const ending of ['所有灯排立即收黑', '全场一起收黑', '让所有勾选的灯排收黑']) {
      const result = read(ending, guess);
      expect(result.kind).toBe('arrangement');
      if (result.kind === 'arrangement') expect(result.phrases[1]).toEqual({ movement: 'dark', repeat: 1, beats: 0 });
    }
    expect(read('收黑', guess)).toMatchObject({ kind: 'arrangement', phrases: [{ row: 1 }, { row: 'used' }] });
  }
  expect(read('让「顶挂 · 内架」里的所有灯收黑', 1)).toMatchObject({ kind: 'arrangement', phrases: [{ row: 1 }, { row: 3 }] });
  expect(read('熄灭全部灯具', 2, '熄灭')).toEqual(expect.objectContaining({ phrases: [
    expect.objectContaining({ row: 1 }), { movement: 'dark', repeat: 1, beats: 0 },
  ] }));
  const onlyChase = JSON.stringify({ 动作表: [{ 原话: '逐台亮', 动作: '按排内顺序', 灯排: 1, 每步拍数: null, 遍数: null }],
    速度: null, 亮度: null });
  const missing = readLightingDecision(onlyChase, { text: '地排响尾蛇逐台亮，最后全场收黑。', rows: choices });
  expect(missing.kind === 'unsupported' && missing.reason).toContain('漏了全场收黑');
  for (const ending of ['所有灯排收黑，地排光束除外', '除地排光束以外，所有灯排收黑',
    '全场收黑，但地排光束保持原样', '地排光束不动，其他所有灯排收黑', '不要全场收黑'])
    expect(read(ending, 0).kind).toBe('unsupported');
});

it('原话点名内架时，模型误选外架仍只给内架收黑', () => {
  const step = { 原话: '收黑', 动作: '选中灯排收黑', 每步拍数: 1, 遍数: 1 };
  const brief = { text: '只让「顶挂 · 内架」收黑一拍，然后所有灯排收黑。', rows: rows('顶挂 · 外架', '顶挂 · 内架') };
  for (const wrong of [1, -1])
    expect(readLightingDecision(JSON.stringify({ 动作表: [{ ...step, 灯排: wrong }, { ...step, 灯排: 0 }],
      速度: null, 亮度: null }), brief)).toMatchObject({ kind: 'arrangement', phrases: [{ row: 2 }, { movement: 'dark' }] });
});

it('模型把六台的那一排选成十台时指出差异，追逐每拍换一台仍按原节奏', () => {
  const candidates = [
    { name: '响尾蛇', count: 6, mount: 'floor' as const },
    { name: '光束', count: 10, mount: 'floor' as const },
  ];
  const read = (text: string, target: number) => readLightingDecision(JSON.stringify({
    动作表: [{ 原话: '逐台点亮', 动作: '按排内顺序', 灯排: target, 每步拍数: 1, 遍数: null }], 速度: null, 亮度: null,
  }), { text, rows: candidates });
  const demand = '地面六台的那一排逐台点亮，每拍换一台。';
  const reason = (result: ReturnType<typeof read>) => result.kind === 'unsupported' ? result.reason : '';
  expect(reason(read(demand, 2))).toContain('10 台');
  expect(read(demand, 1)).toMatchObject({ kind: 'arrangement', phrases: [{ row: 1, rowCriteria: { mount: 'floor', count: 6 } }] });
  expect(read('让那一排有１０台灯的光束逐台点亮。', 2)).toMatchObject({ kind: 'arrangement', phrases: [{ rowCriteria: { count: 10 } }] });
  expect(reason(read('让地面八台的那一排逐台点亮。', -1))).toContain('8 台');
  expect(read('让光束逐台点亮，每两拍换一台。', 2)).toMatchObject({ kind: 'arrangement', phrases: [{ row: 2 }] });
  const step = { 原话: '逐台点亮', 动作: '按排内顺序', 每步拍数: 1, 遍数: null };
  const two = readLightingDecision(JSON.stringify({
    动作表: [{ ...step, 灯排: 1 }, { ...step, 灯排: 2 }], 速度: null, 亮度: null,
  }), { text: '地面六台的那一排逐台点亮，然后地面十台的那一排逐台点亮。', rows: candidates });
  expect(two).toMatchObject({ kind: 'arrangement', phrases: [
    { rowCriteria: { count: 6 } }, { rowCriteria: { count: 10 } },
  ] });
  const sixes = candidates.map(r => ({ ...r, count: 6 }));
  const raw = JSON.stringify({ 动作表: [{ ...step, 灯排: 1 }], 速度: null, 亮度: null });
  expect(readLightingDecision(raw, { text: demand, rows: sixes })).toMatchObject({
    kind: 'chooseRows', choices: [{ phraseIndex: 0, rows: [1, 2] }],
    phrases: [{ movement: 'rowOrder', rowCriteria: { mount: 'floor', count: 6 } }],
  });
  expect(readLightingDecision(raw, { text: '让六台的那一排「响尾蛇」逐台点亮。', rows: sixes })).toMatchObject({ kind: 'arrangement' });
  const withColor = JSON.stringify({ 动作表: [{ ...step, 灯排: -1 },
    { ...step, 原话: '变成绿色', 动作: '调色', 灯排: 0 }], 速度: null, 亮度: null });
  expect(reason(readLightingDecision(withColor, { text: demand + '然后变成绿色。', rows: sixes }))).toContain('颜色');
});

it('同一张图缺观众侧时保留前后动作，跨图、排内草图和点名冲突仍需核对', () => {
  const actions = [{ 原话: '一起亮', 动作: '选中灯排全亮', 灯排: -1, 每步拍数: 2, 遍数: 1 },
    { 原话: '逐台点亮', 动作: '按排内顺序', 灯排: 1, 每步拍数: 1, 遍数: 2 }];
  const raw = JSON.stringify({ 动作表: actions, 速度: 96, 亮度: 30 });
  const text = '离观众最近的一排地灯一起亮两拍，然后离观众最远的一排地灯按顺序逐台点亮，每拍一步，走两遍，96 BPM。';
  const a = { name: 'A', count: 6, mount: 'floor' as const, undirectedFrame: 'm' };
  const b = { ...a, name: 'B', count: 10 };
  const read = (frame?: string) => readLightingDecision(raw, { text, rows: [a, { ...b, undirectedFrame: frame }] });
  expect(read('m')).toMatchObject({ kind: 'chooseRows', bpm: 96, level: 30, choices: [
    { phraseIndex: 0, rows: [1, 2] }, { phraseIndex: 1, rows: [1, 2] },
  ], phrases: [{ movement: 'together', beats: 2, rowCriteria: { depth: 'nearest' } },
    { movement: 'rowOrder', repeat: 2, rowCriteria: { depth: 'farthest' } }] });
  expect(read('layout-4').kind).toBe('unsupported');
  const directed = [a, b].map((r, i) => ({ name: r.name, count: r.count, mount: r.mount, depth: { frame: 'm', min: i, max: i } }));
  expect(readLightingDecision(raw, { text, rows: directed })).toMatchObject({ kind: 'chooseRows', choices: [
    { phraseIndex: 0, rows: [1, 2] }, { phraseIndex: 1, rows: [1, 2] },
  ] });
  const named = JSON.stringify({ 动作表: [{ ...actions[0], 灯排: 1 }], 速度: 96, 亮度: 30 });
  const conflict = readLightingDecision(named, { text: '让离观众最远的「A」一起亮两拍。', rows: directed });
  expect(conflict.kind === 'unsupported' && conflict.reason).toContain('离观众更远');
  expect(read().kind).toBe('unsupported');
  expect(readLightingDecision(raw, { text: '让「不存在的排」中' + text, rows: [a, b] }).kind).toBe('unsupported');
});

it('模型即使给出具体排号，旧组名也只可用于点名，不能证明安装方式', () => {
  function classify(text: string, name: string, mount?: 'floor' | 'flown') {
    const raw = JSON.stringify({ 动作表: [{ 原话: '一起亮', 动作: '选中灯排全亮', 灯排: 1, 每步拍数: 2, 遍数: null }], 速度: null, 亮度: null });
    return readLightingDecision(raw, { text, rows: [{ name, count: 6, mount }] }).kind;
  }
  expect(classify('让地上的灯一起亮', '地排 · 响尾蛇')).toBe('unsupported');
  expect(classify('只用放在地上的六台灯，整排一起亮', '地排 · 响尾蛇')).toBe('unsupported');
  expect(classify('让地上的灯一起亮', '地排 · 响尾蛇', 'flown')).toBe('unsupported');
  expect(classify('让地上的灯一起亮', '顶挂 · 旧称', 'floor')).toBe('arrangement');
  expect(classify('让地排响尾蛇一起亮', '地排 · 响尾蛇')).toBe('arrangement');
  expect(classify('让「地排」一起亮', '地排')).toBe('arrangement');
  expect(classify('让地排一起亮', '地排')).toBe('unsupported');
  expect(classify('让地上的「顶挂 · 旧称」一起亮', '顶挂 · 旧称', 'flown')).toBe('unsupported');
});

it('自定义排名按操作员确认的类别选灯，点名旧 Group 和描述光束仍可照常使用', () => {
  const rows = [
    { name: '架甲', count: 6, mount: 'floor' as const, family: 'beam' as const },
    { name: '架乙', count: 6, mount: 'floor' as const, family: 'rattlesnake' as const },
  ];
  const read = (request: string, target: number, candidates: LightingBrief['rows'] = rows) => readLightingDecision(JSON.stringify({
    动作表: [{ 原话: '一起亮', 动作: '选中灯排全亮', 灯排: target, 每步拍数: 2, 遍数: 1 }], 速度: null, 亮度: null,
  }), { text: request, rows: candidates });
  expect(read('让地排响尾蛇一起亮', 1).kind).toBe('unsupported');
  expect(read('让地排响尾蛇一起亮', 2)).toMatchObject({ kind: 'arrangement', phrases: [{ row: 2, rowCriteria: { family: 'rattlesnake', mount: 'floor' } }] });
  expect(read('光束灯那一排一起亮', 2).kind).toBe('unsupported');
  expect(read('光束灯那一排一起亮', 1)).toMatchObject({ kind: 'arrangement', phrases: [{ row: 1, rowCriteria: { family: 'beam' } }] });
  const request = '让响尾蛇一起亮';
  const decision = lightingDecisionSchema.parse(read(request, 2, [rows[1]!, { ...rows[1]!, name: '架丙' }]));
  expect(decision).toMatchObject({ kind: 'chooseRows', choices: [{ rows: [1, 2] }] });
  if (decision.kind !== 'chooseRows') throw new Error('应当允许操作员选排');
  expect(lightingScoreSchema.safeParse({
    brief: request, rows: [32, 38], bpm: 120, level: 30, proposal: decision,
    phrases: decision.phrases.map(phrase => ({ ...phrase, row: 2 })),
  }).success).toBe(true);
  expect(read('让「旧响尾蛇」一起亮', 1, [{ ...rows[0]!, name: '旧响尾蛇' }]).kind).toBe('arrangement');
  expect(read('所有灯一起亮，观察光束', 0).kind).toBe('arrangement');
  const byMount = (text: string) => lightingDecisionSchema.parse(read(text, 2, [
    ...rows, { ...rows[1]!, name: '架丙', mount: 'flown' },
  ]));
  expect(byMount('只让地上那一排一起亮')).toMatchObject({ kind: 'chooseRows', choices: [{ rows: [1, 2] }] });
  expect(byMount('只让地上的「架乙」那一排一起亮')).toMatchObject({ kind: 'arrangement', phrases: [{ row: 2 }] });
  expect(read('地上的两排一起亮', 0)).toMatchObject({ kind: 'arrangement', phrases: [{ rowCriteria: { mount: 'floor' } }] });
});

// Explicit opt-in for acceptance on a Windows workstation with the pinned offline model installed.
describe.skipIf(process.env.TBL_VERIFY_LIGHTING_MODEL !== '1')('本机编灯模型理解现场意图', () => {
  const model = new LightingIntentModel(() => {
    const installed = lightingModelPaths();
    return {
      model: process.env.TBL_EVAL_LIGHTING_WEIGHTS ?? installed.model,
      binary: process.env.TBL_EVAL_LIGHTING_RUNTIME ?? installed.binary,
    };
  });
  it.each([
    ['整排一起亮两拍，然后收黑。速度 120 BPM，亮度 30%。', 0],
    ['整排一起亮两拍，再熄灯并保持黑场四拍。速度 120 BPM，亮度 30%。', 4],
  ] as const)('按要求区分收黑与黑场时长：%s', async (text, beats) => {
    const answer = await model.plan({ text, rows: rows('地排') });
    expect(answer).toEqual({ kind: 'arrangement', bpm: 120, level: 30, phrases: [
      { movement: 'together', beats: 2, repeat: 1 }, { movement: 'dark', beats, repeat: 1 },
    ] });
  }, 130000);
  it('保留先后、方向、拍长及明确给出的亮度和速度', async () => {
    const decision = await model.plan({
      text: '从观众左向右逐台点亮，然后从两翼向中间收，每拍一步。速度 120 BPM，亮度 35%。',
      rows: rows('后排'),
    });
    expect(decision).toEqual({
      kind: 'arrangement',
      bpm: 120,
      level: 35,
      phrases: [
        { movement: 'sweepRight', beats: 1, repeat: 1 },
        { movement: 'inward', beats: 1, repeat: 1 },
      ],
    });
  }, 130000);
  it('保留重复次数，亮度与速度留给操作员', async () => {
    const decision = await model.plan({ text: '两排轮流亮，每半拍换一排，来两遍。', rows: rows('前排', '后排') });
    expect(decision).toEqual({
      kind: 'arrangement',
      bpm: null,
      level: null,
      phrases: [{ movement: 'alternateRows', beats: 0.5, repeat: 2 }],
    });
  }, 130000);
  it('混合请求里包含未校准的光束落点时说明缺项', async () => {
    const decision = await model.plan({ text: '先从左到右点亮，再让两束蓝光精确照到主唱头顶。', rows: rows('后排') });
    expect(decision.kind).toBe('unsupported');
  }, 130000);
  it.each([
    ['从观众右手边起，一盏接一盏往左亮，每两拍才换灯，整排走三遍。', 1, ['sweepLeft'], 2, 3],
    ['先两端往里夹，再从中间往外散，速度 80 BPM。', 1, ['inward', 'outward'], 1, 1],
    ['按刚确认的排内顺序走一遍。', 1, ['rowOrder'], 1, 1],
    ['按确认好的灯排，从最后一台逐台亮回第一台。', 1, ['reverseRowOrder'], 1, 1],
    ['全排同时亮四拍。', 1, ['together'], 4, 1],
  ] as const)(
    '现场另一种说法：%s',
    async (text, rowCount, movements, beats, repeat) => {
      const result = await model.plan({ text, rows: rowCount === 1 ? rows('后排') : rows('前排', '后排') });
      expect(result.kind).toBe('arrangement');
      if (result.kind === 'arrangement') {
        expect(result.phrases.map((p) => p.movement)).toEqual(movements);
        expect(result.phrases.map((p) => [p.beats, p.repeat])).toEqual(movements.map(() => [beats, repeat]));
      }
    },
    130000,
  );
  it.each(['把这一排灯都换成紫色。', '我想让光束跟着舞者移动。', '随便来点高级感。'])(
    '信息不足或能力不足：%s',
    async (text) => {
      const result = await model.plan({ text, rows: rows('后排') });
      expect(result.kind).toBe('unsupported');
    },
    130000,
  );
  it('按已确认的灯排名安排不同动作', async () => {
    const result = await model.plan({ text: '前排同时亮起来，接着后排从两端往中间收。', rows: rows('前排', '后排') });
    expect(result.kind).toBe('arrangement');
    if (result.kind === 'arrangement')
      expect(result.phrases.map((p) => [p.row, p.movement])).toEqual([
        [1, 'together'],
        [2, 'inward'],
      ]);
  }, 130000);
  it.each([['然后收黑', 'used'], ['然后所有灯排收黑', undefined]] as const)(
    '收黑范围跟随原话：%s', async (ending, row) => {
      const input = rows('顶挂', '地排光束', '地排响尾蛇');
      const decision = await model.plan({ text:'地排响尾蛇按排内顺序依次亮一遍，' + ending + '。', rows:input });
      expect(decision.kind).toBe('arrangement');
      if (decision.kind === 'arrangement') {
        expect(decision.phrases[0]).toMatchObject({movement:'rowOrder',row:3});
        expect(decision.phrases[1]?.movement).toBe('dark');
        expect(decision.phrases[1]?.row).toBe(row);
      }
    }, 130000);
  it('全场收黑附带保留灯排时，不生成会覆盖该排的动作', async () => {
    const decision = await model.plan({ text: '地排响尾蛇逐台亮一遍，最后所有灯排收黑，地排光束除外。',
      rows: rows('地排响尾蛇', '地排光束', '顶挂内架') });
    expect(decision.kind).toBe('unsupported');
  }, 130000);
  it('用已知安装位置和台数选地灯，保留同一图纸上的前后次序', async () => {
    const selected = [
      { name: '架 A', count: 6, mount: 'flown' as const, depth: { frame: 'm', min: 5, max: 5 } },
      { name: '架 B', count: 6, mount: 'floor' as const, depth: { frame: 'm', min: 1, max: 1 } },
      { name: '架 C', count: 10, mount: 'floor' as const, depth: { frame: 'm', min: 3, max: 3 } },
    ];
    for (const [text, rowCriteria] of [
      ['地面六台的那一排一起亮两拍。', { mount: 'floor' }],
      ['只让最靠观众的一排一起亮两拍。', { depth: 'nearest' }],
    ] as const) {
      const decision = await model.plan({ text, rows: selected });
      if ('depth' in rowCriteria) {
        expect(decision).toMatchObject({ kind: 'chooseRows', choices: [{ phraseIndex: 0, rows: [1, 2, 3] }],
          phrases: [{ movement: 'together', beats: 2, rowCriteria }] });
      } else expect(decision).toMatchObject({ kind: 'arrangement', phrases: [{ movement: 'together', row: 2, beats: 2, rowCriteria }] });
    }
  }, 250000);
  it('排名和安装位置均未知时，不凭灯数指定地排', async () => {
    const result = await model.plan({ text: '只让地面那一排同时亮两拍。', rows: rows('A 架', 'B 架') });
    expect(result.kind).toBe('unsupported');
  }, 130000);
  it('带地排字样的旧组可以点名调用，按现场安装位置选灯需要安装记录', async () => {
    const selected = rows('地排 · 响尾蛇', '架 B');
    const physical = '只让放在地上的那一排一起亮两拍。';
    expect((await model.plan({ text: physical, rows: selected })).kind).toBe('unsupported');
    expect(await model.plan({ text: '让「地排 · 响尾蛇」一起亮两拍。', rows: selected }))
      .toMatchObject({ kind: 'arrangement', phrases: [{ row: 1, movement: 'together' }] });
    expect(await model.plan({ text: physical, rows: [
      { ...selected[0]!, mount: 'flown' }, { ...selected[1]!, mount: 'floor' },
    ] })).toMatchObject({ kind: 'arrangement', phrases: [{ row: 2, movement: 'together' }] });
  }, 250000);
  it('来自不同 Layout 的两排不能用坐标排前后', async () => {
    const result = await model.plan({ text: '只让最靠观众的一排一起亮两拍。', rows: [
      { name: '架 A', count: 6, depth: { frame: 'layout-3', min: 1, max: 1 } },
      { name: '架 B', count: 6, depth: { frame: 'layout-4', min: 4, max: 4 } },
    ] });
    expect(result.kind).toBe('unsupported');
  }, 130000);
  it('采用勾选的位置预置时，调光和预置由各自的依据决定', async () => {
    const result = await model.plan({ rows: rows('试排'), focusPresets: ['2.8006 中心雕塑'],
      text: '沿用已勾选的中心雕塑预置，整排一起亮两拍，亮度 30%。' });
    expect(result).toEqual({ kind: 'arrangement', bpm: null, level: 30,
      phrases: [{ movement: 'together', beats: 2, repeat: 1 }] });
  }, 130000);
  it('保留两排各自的时间，普通话中未提到的重复不补写', async () => {
    const decision = await model.plan({
      rows: rows('前排', '后排'),
      text: '前排同时亮两拍，接着后排从两端往中间收，每半拍换一对。速度 100 BPM，亮度 28%。',
    });
    expect(decision).toEqual({ kind: 'arrangement', bpm: 100, level: 28, phrases: [
      { movement: 'together', row: 1, beats: 2, repeat: 1 },
      { movement: 'inward', row: 2, beats: 0.5, repeat: 1 },
    ] });
  }, 130000);
  it.each([
    '第三排从左往右扫，前两排不动。',
    '前排从中间往外，同时后排往中央收。',
    '整排每拍走一步，速度为 300 BPM。',
  ])('无法在给定灯排和步速中准确表达：%s', async (text) => {
    const decision = await model.plan({ text, rows: rows('前排', '后排') });
    expect(decision.kind).toBe('unsupported');
  }, 130000);
});
