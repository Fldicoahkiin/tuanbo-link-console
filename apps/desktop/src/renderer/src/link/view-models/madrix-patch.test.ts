import { expect, it } from 'vitest';
import { groupPixel } from '@tb/schema';
import { importMadrixPatch, madrixPatchDefaults } from './madrix-patch';

const fields = 'Identifier,Fixture,Display Name,Type,Mode,Channel Count,Color Depth,Universe,Channel,Groups,Position X,Position Y,Position Z';
const first = '1,RGB Light,"Left, ""One""",DMX,1 pixel,3,3,17,1,,0,0,0';
const second = '2,RGB Light,Next,DMX,1 pixel,3,3,17,4,,1,0,0';
it('读取原厂零基灯位，按虚拟域映射，带引号的名称原样保留，连续地址合并成灯条', () => {
  const stage = importMadrixPatch('\uFEFF' + [fields, first, second].join('\r\n'), { ...madrixPatchDefaults, firstUniverse: 17, port: 2, rgb: 'GRB' });
  expect(stage.groups).toHaveLength(1);
  expect(stage.groups[0]).toMatchObject({ name: 'Left, "One"', width: 2, height: 1, port: 2, channels: 'GRB' });
  expect(groupPixel(stage.groups[0]!, 1)).toEqual({ x:1, y:0, universe:1, channel:4 });
});
it('乱序清单按真实地址连接倒序灯柱，跨域时保留空余地址', () => {
  const stage = importMadrixPatch([fields,
    '9,RGB Light,B,DMX,1 pixel,3,3,18,1,,0,1,0',
    '8,RGB Light,A,DMX,1 pixel,3,3,17,510,,0,2,0',
    '10,RGB Light,C,DMX,1 pixel,3,3,18,4,,0,0,0'
  ].join('\n'), { ...madrixPatchDefaults, firstUniverse: 17 });
  expect(stage.groups).toHaveLength(1);
  const bar = stage.groups[0]!;
  expect(bar).toMatchObject({ layout: 'columns', reverse: true, y: 0, height: 3 });
  expect([0, 1, 2].map(i => groupPixel(bar, i))).toEqual([
    { x: 0, y: 2, universe: 1, channel: 510 }, { x: 0, y: 1, universe: 2, channel: 1 }, { x: 0, y: 0, universe: 2, channel: 4 }
  ]);
});
it('DVI、其他灯型或损坏的行整份拒绝，显示具体行', () => {
  for (const value of [second.replace(/^2,/, '1,'), second.replace('DMX','DVI'), second.replace('1 pixel','8 pixels'), second.replace(',4,,',',511,,')]) {
    expect(() => importMadrixPatch([fields, first, value].join('\n'), madrixPatchDefaults)).toThrow('第 3 行');
  }
});
