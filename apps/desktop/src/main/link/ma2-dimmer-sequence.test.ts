import { expect, it } from 'vitest';
import { compileMusicLook } from '@tb/core/link';
import type { StageFixture, StageInventory } from '@tb/schema';
import type { NativeLightingScore } from './ma2-dimmer-sequence';
import { musicEffectCue, scoreSequenceXml, verifyScoreXml } from './ma2-dimmer-sequence';

it('独立像素沿镜像灯条跑动，边灯关闭；机位未核实时用主光完成接力', () => {
  const instances = Array.from({length:14},(_,i)=>i+1);
  const make = (id:number,x:number): StageFixture => ({
    id,name:'响尾蛇',type:'Rattlesnake',instances:14,patches:['1'],position:{x,y:2,z:4.4},
    rotation:{x:-30,y:0,z:0},motionAxes:[{attribute:'TILT',low:0,high:100,unitsPerDegree:1/1.8}],
    dimmerInstances:instances,stripPixels:instances.slice(1,-1),
    optics:instances.map(instance=>({instance,angle:10})),rgbInstances:instances.map(instance=>({instance,white:true})),
  });
  const venue:StageInventory = {fixtures:[make(26,-1),make(27,1)],warnings:[],presets:[],candidates:[],
    frontCamera:{x:0,y:-9,z:1.4}};
  const beads = compileMusicLook(venue,'成排光浪',128,6);
  expect(beads.strips.map(s=>s.bodyOnly)).toEqual([false,false]);
  const [left,right] = beads.strips;
  expect(left!.cells[0]!.values).toEqual(right!.cells.at(-1)!.values);
  expect(left!.cells[0]!.values).not.toEqual(left!.cells[1]!.values);
  const native = musicEffectCue(beads,venue);
  expect(native).toContain('subfixture_id="14" attribute_name="DIM"/><Value>0</Value>');
  expect(native).toContain('fixture_id="26" attribute_name="DIM"/><Value>100</Value>');
  const master = compileMusicLook({...venue,frontCamera:undefined},'成排光浪',128,10);
  expect(master.strips.every(s=>s.bodyOnly && new Set(s.body).size>4 &&
    s.cells.every(c=>c.values.every(v=>v===0)))).toBe(true);
});

const score: NativeLightingScore = {
  dimmers: new Map([[19, [1]], [20, [1]]]),
  fixtures: [20, 19],
  level: 35,
  durationMs: 1500,
  steps: [
    { lit: [20], holdMs: 500, phrase: 0 },
    { lit: [19], holdMs: 1000, phrase: 1 },
    { lit: [], holdMs: 0, phrase: -1 },
  ],
};
const material = { number: 9999, label: 'AI_test' };
const exported = scoreSequenceXml(material.label, score).replace(
  '<Sequ index="0"',
  '<Info showfile="copy"/><Sequ index="9998"',
);
const verify = (xml: string) => verifyScoreXml(xml, material, score, 'copy');

it('只在收黑时加入的灯具，首步保留原亮度，提前写零和漏写收黑均无法通过回读', () => {
  const later = { ...score, fixtures: [...score.fixtures, 50], dimmers: new Map([...score.dimmers, [50, [1]]]),
    firstDimmerCue: { 50: 3 } };
  const native = scoreSequenceXml(material.label, later).replace('<Sequ index="0"', '<Info showfile="copy"/><Sequ index="9998"');
  const verifyLater = (xml: string) => verifyScoreXml(xml, material, later, 'copy');
  const dimmer = '<CueData value_multipart_index="0" effect_multipart_index="0"><Channel fixture_id="50" attribute_name="DIM"/><Value>0</Value></CueData>';
  const blackout = '<Cue index="3" cue_mode="Assert">';
  expect(native).toContain(blackout);
  expect(native.slice(0, native.indexOf(blackout))).not.toContain('fixture_id="50"');
  expect(verifyLater(native)).toHaveLength(3);
  expect(() => verifyLater(native.replace('<CueDatas>', '<CueDatas>' + dimmer))).toThrow('第 1 步');
  expect(() => verifyLater(native.replace(dimmer, ''))).toThrow('第 3 步');
  expect(() => verifyLater(native.replace(blackout, '<Cue index="3">'))).toThrow('第 3 步的执行方式');
});

it('每个实际调光单元都跟随灯体，重开后缺少单元或错误点亮都不能通过', () => {
  const pixel = { ...score, dimmers: new Map([[19, [2]], [20, [1, 3]]]) };
  const native = scoreSequenceXml(material.label, pixel).replace('<Sequ index="0"', '<Info showfile="copy"/><Sequ index="9998"');
  const read = (value: string) => verifyScoreXml(value, material, pixel, 'copy');
  expect(read(native)).toHaveLength(3);
  expect(() => read(native.replace(/<CueData [^>]*><Channel fixture_id="20" subfixture_id="3"[^<]*<Value>35<\/Value><\/CueData>/, ''))).toThrow();
  expect(() => read(native.replace('subfixture_id="3"', 'subfixture_id="2"'))).toThrow();
  expect(() => read(native.replace('subfixture_id="3" attribute_name="DIM"/><Value>35', 'subfixture_id="3" attribute_name="DIM"/><Value>0'))).toThrow();
});

it('首步同时保留已确认的位置数值和预置引用，未选的转动轴不写入', () => {
  const focused = {
    ...score,
    focus: [{ id: 20, attribute: 'TILT', value: 73.875, preset: 8006 }],
  } satisfies NativeLightingScore;
  const native = scoreSequenceXml(material.label, focused).replace(
    '<Sequ index="0"',
    '<Info showfile="copy"/><Sequ index="9998"',
  );
  const read = (xml: string) => verifyScoreXml(xml, material, focused, 'copy');
  expect(read(native).map((s) => s.atMs)).toEqual([0, 500, 1500]);
  expect(() => read(native.replace('<No>8006</No>', '<No>8007</No>'))).toThrow('预置');
  const multi = { ...focused, focus: [...focused.focus, { ...focused.focus[0]!, instance: 3, value: 21 }] };
  const sub = scoreSequenceXml(material.label, multi).replace('<Sequ index="0"', '<Info showfile="copy"/><Sequ index="9998"');
  expect(() => verifyScoreXml(sub, material, multi, 'copy')).not.toThrow();
  expect(() => verifyScoreXml(sub.replace('subfixture_id="3" attribute_name="TILT"', 'subfixture_id="2" attribute_name="TILT"'), material, multi, 'copy')).toThrow('预置');
  expect(() => read(native.replace('<Value>73.875</Value>', '<Value>0</Value>'))).toThrow('预置');
  expect(() => verify(native)).toThrow('属性');
});

it('核对完整首步和后续继承值，各步由上一拍的时长触发，结尾熄灯', () => {
  expect(() => verify(exported)).not.toThrow();
  expect(exported.match(/<CueData /g)).toHaveLength(5);
});
it.each([
  ['换了 Show', 'showfile="copy"', 'showfile="other"'],
  ['同名序列换了编号', 'index="9998"', 'index="9997"'],
  ['被换成未选的灯', 'fixture_id="20"', 'fixture_id="200"'],
  ['同一灯体的像素代替总调光', 'fixture_id="20"', 'fixture_id="20" subfixture_id="2"'],
  ['更改了亮度', '<Value>35</Value>', '<Value>36</Value>'],
  ['被换成其他属性', 'attribute_name="DIM"', 'attribute_name="PAN"'],
  ['额外的 Cue 命令', '<CuePart index="0"', '<CuePart index="0" macro_text="Go"'],
  ['另一个带命令的 Part', '</Cue>', '<CuePart index="1" macro_text="Go"/></Cue>'],
  ['多出一组数据', '</CueDatas>', '</CueDatas><CueDatas/>'],
  ['未预览的多段效果', 'effect_multipart_index="0"', 'effect_multipart_index="1"'],
  ['未预览的独立延时', '</CueData>', '<Delay>1</Delay></CueData>'],
  ['跟拍时间丢失', 'type="Time" data_f="0.5"', 'type="Go"'],
  ['时间值无效', 'data_f="0.5"', 'data_f="unknown"'],
  ['步长变了', 'data_f="1"', 'data_f="0.5"'],
])('%s 时拒绝确认写入', (_name, from, to) => {
  expect(() => verify(exported.replace(from, to))).toThrow();
});

it('双束八字在写成控台效果后保留 Pan 一圈、Tilt 两圈；追亮只在调光通道运行', () => {
  const inventory: StageInventory = {
    candidates: [], warnings: [], presets: [],
    fixtures: [{ id: 20, name: '顶光', type: 'BL_Spot295', instances: 1, patches: ['1'], dimmerInstances: [1],
      position: { x: 0, y: 2.4, z: 4.4 }, rotation: { x: 0, y: 0, z: -90 },
      motionAxes: [{ attribute: 'PAN', low: 0, high: 100, unitsPerDegree: 100 / 540 },
        { attribute: 'TILT', low: 0, high: 100, unitsPerDegree: 100 / 270 }] }],
  };
  const orbit = musicEffectCue(compileMusicLook(inventory, '双轴八字', 128, 1), inventory);
  const chase = musicEffectCue(compileMusicLook(inventory, '成排光浪', 128, 21), inventory);
  const channel = (xml: string, attribute: string) => xml.split('</CueData>').find(line => line.includes('attribute_name="' + attribute + '"'));
  expect(channel(orbit, 'PAN')).toContain('<EffectRate>0.125</EffectRate>');
  expect(channel(orbit, 'TILT')).toContain('<EffectRate>0.25</EffectRate>');
  expect(channel(chase, 'DIM')).toContain('<EffectFlags');
  expect(channel(chase, 'PAN')).not.toContain('<EffectFlags');
  expect(channel(chase, 'TILT')).not.toContain('<EffectFlags');
});

it('TB5 的宽角光环熄灭，可转动的窄束单元仍输出调光', () => {
  const inventory: StageInventory = { candidates: [], warnings: [], presets: [], fixtures: [{
    id: 228, name: '地排', type: 'TB5', instances: 2, patches: ['1'], dimmerInstances: [1,2],
    optics: [{instance:1,angle:1},{instance:2,angle:100}],
    position: {x:0,y:2.2,z:0.3}, rotation:{x:0,y:180,z:0},
    motionAxes: [{attribute:'PAN',low:-32.5,high:32.5,unitsPerDegree:1},
      {attribute:'TILT',low:-115,high:115,unitsPerDegree:1}],
  }] };
  const xml = musicEffectCue(compileMusicLook(inventory,'平行光幕',128,41),inventory);
  expect(xml).toContain('subfixture_id="2" attribute_name="DIM"/><Value>0</Value>');
  expect(xml).toContain('fixture_id="228" attribute_name="DIM"/><Value>45</Value>');
});
