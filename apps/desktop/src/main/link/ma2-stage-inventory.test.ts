import { expect, it } from 'vitest';
import { readStageFixtureType, readStageInventory } from './ma2-stage-inventory';
const xml = (body: string, show = 'sample') =>
  `<MA xmlns="http://schemas.malighting.de/grandma2/xml/MA"><Info showfile="${show}"/>${body}</MA>`;

it('响尾蛇按灯面 X 坐标排列十二颗主像素，边灯不占像素位置', () => {
  const pixels = Array.from({length:12},(_,i)=>
    `<Instance index="${i+1}" module_index="1" X="${11-i}"/>`).join('');
  const raw = xml('<FixtureType index="3"><Modules><Module index="0"/><Module index="1" name="Main Pixel RGBW"><ChannelType attribute="DIM"/></Module><Module index="2"/></Modules><Instances><Instance index="0" module_index="0"/>'+pixels+'<Instance index="13" module_index="2"/></Instances></FixtureType>');
  expect(readStageFixtureType('sample',4,raw).stripPixels).toEqual([13,12,11,10,9,8,7,6,5,4,3,2]);
  expect(readStageFixtureType('sample',4,raw.replace(' X="0"','')).stripPixels).toBeUndefined();
});
const fixtures = xml(
  '<Fixture name="Wash" fixture_id="10"><FixtureType name="Wash 38ch"/><SubFixture index="0"><AbsolutePosition><Location x="1" y="2" z="3"/><Rotation x="0" y="90" z="0"/></AbsolutePosition></SubFixture><SubFixture index="1"><Patch><Address>151</Address></Patch></SubFixture></Fixture>',
);
it('按实例引用的模块找调光，保留虚拟调光，略过只有转动的模块', () => {
  const type = xml('<FixtureType index="4" mode="Extended"><Modules><Module index="0"><ChannelType attribute="PAN"/></Module><Module index="1"><ChannelType attribute="DIM"/></Module></Modules><Instances><Instance index="2" module_index="1"/><Instance index="0" module_index="1"/><Instance index="1" module_index="0"/></Instances></FixtureType>');
  expect(readStageFixtureType('sample', 5, type)).toEqual({ mode: 'Extended', count: 3, dimmerInstances: [1, 3], positionAxes: [{ instance: 2, attribute: 'PAN' }] });
  expect(readStageFixtureType('sample', 5, type.replace('index="2" module_index="1"', 'index="2" module_index="7"')).dimmerInstances).toBeUndefined();
  expect(() => readStageFixtureType('another', 5, type)).toThrow();
});
it('三维类别只采用灯体实际使用的模块，类别缺失时保留未知', () => {
  const type = xml('<FixtureType index="0"><Modules><Module index="0" class="Headmover"/><Module index="1" class="None"/></Modules><Instances><Instance index="0" module_index="1"/><Instance index="1" module_index="1"/></Instances></FixtureType>');
  expect(readStageFixtureType('sample', 1, type).moduleClasses).toEqual(['None']);
  expect(readStageFixtureType('sample', 1, type.replace('index="0" module_index="1"', 'index="0" module_index="0"')).moduleClasses).toEqual(['Headmover', 'None']);
  expect(readStageFixtureType('sample', 1, type.replace(' class="None"', '')).moduleClasses).toBeUndefined();
});
it('同一灯体的像素只出现一次，保留配接、组内顺序和原有预置', () => {
  const group = xml(
    '<Group index="0" name="后排"><Subfixtures><Subfixture fix_id="10"/><Subfixture fix_id="10" sub_index="1"/></Subfixtures></Group>',
  );
  const layout = xml(
    '<Group index="0"><LayoutData><LayoutSubFix center_x="2000" center_y="100"><Subfixture fix_id="10"/></LayoutSubFix></LayoutData></Group>',
  );
  const data = readStageInventory('sample', fixtures, group, layout, xml('<Preset index="4" name="中心"/>'));
  expect(data.fixtures).toEqual([
    {
      id: 10,
      name: 'Wash',
      type: 'Wash 38ch',
      instances: 2,
      patches: ['151'],
      position: { x: 1, y: 2, z: 3 },
      rotation: { x: 0, y: 90, z: 0 },
    },
  ]);
  expect(data.candidates.map((c) => c.ids)).toEqual([[10], [10]]);
  expect(data.presets).toEqual([{ number: 5, name: '中心' }]);
  expect(() => readStageInventory('unrelated', fixtures)).toThrow();
});
it('多实例灯从灯体读取悬挂点，第一颗像素保留自己的偏移', () => {
  const pose = (x: number, y: number) => '<AbsolutePosition><Location x="'+x+'" y="'+y+'" z="5.3"/><Rotation x="0" y="0" z="0"/></AbsolutePosition>';
  const source = xml('<Fixture name="STROBE 3 IP" fixture_id="1">'+pose(-4,4.2)+
    '<SubFixture index="0">'+pose(-4.465,4.175)+'</SubFixture><SubFixture index="1"/></Fixture>');
  expect(readStageInventory('sample',source).fixtures[0]).toMatchObject({instances:2, position: {x:-4, y:4.2, z:5.3}});
});
it('按灯号保留各实例实际保存的转动轴，包括数值零', () => {
  const channels = '<PresetValue Value="0"><Channel fixture_id="10" attribute_name="TILT"/></PresetValue>' +
    '<PresetValue Value="77"><Channel fixture_id="11" attribute_name="PAN"/></PresetValue>' +
    '<PresetValue Value="81"><Channel fixture_id="10" subfixture_id="2" attribute_name="PAN"/></PresetValue>';
  const result = readStageInventory('sample', fixtures, undefined, undefined,
    xml('<Preset index="5" name="中心"><Values><Channels>' + channels + '</Channels></Values></Preset>'));
  expect(result.presets[0]?.channels).toEqual([{ id: 10, attribute: 'TILT', value: 0 }, { id: 10, instance: 2, attribute: 'PAN', value: 81 }]);
});

it('现场位置预置引用默认值时照常打开 Show，保留同一预置的已知角度', () => {
  const presets = xml('<Preset index="4" name="中心"><Values><Channels>' +
    '<PresetValue Value="DefaultLink"><Channel fixture_id="10" attribute_name="TILT"/></PresetValue>' +
    '<PresetValue Value="0"><Channel fixture_id="10" attribute_name="PAN"/></PresetValue>' +
    '</Channels></Values></Preset>');
  const result = readStageInventory('sample', fixtures, undefined, undefined, presets);
  expect(result.fixtures.map(f => f.id)).toEqual([10]);
  expect(result.presets).toEqual([{ number: 5, name: '中心', channels: [{ id: 10, attribute: 'PAN', value: 0 }] }]);
  expect(result.warnings.join(' ')).toContain('2.5');
});
