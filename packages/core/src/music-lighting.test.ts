import { expect, it } from 'vitest';
import { type StageFixture, type StageInventory } from '@tb/schema';
import { compileMusicLook, musicApronPresets, musicLooks } from './music-lighting';

const fixture = (id: number, name: string, x: number): StageFixture => {
  const type = ({ 光束:'BL_Spot295',响尾蛇:'Rattlesnake',像素:'PIXEL 1060',地排:'TB5' } as Record<string,string>)[name] ?? name;
  const dual = name === '光束' || name === '地排';
  return { id, name, type, instances:1,patches:['1'],dimmerInstances:[1],
    rgbInstances:[{instance:1,white:false}], position:{x,y:2,z:name==='地排'?0.3:4.4},
    rotation:{x:0,y:name==='地排'?180:0,z:name==='光束'?-90:0},
    motionAxes: [...(dual ? [{attribute:'PAN' as const,low:-270,high:270,unitsPerDegree:1}] : []),
      {attribute:'TILT',low:-130,high:130,unitsPerDegree:1}] };
};
const rig: StageInventory = { candidates: [{ name: '混合', source: 'group', ids: [2, 3] }, { name: '重复', source: 'group', ids: [3, 2] }],
  warnings: [], presets: [{ name: 'Mirror fan', number: 7, channels: [{ id: 4, attribute: 'TILT', value: 38 }] }],
  fixtures: [fixture(1, '光束', -2), fixture(2, '光束', 0), fixture(3, '光束', 2),
    fixture(4, '响尾蛇', 3), fixture(5, '响尾蛇', 1), fixture(6, '响尾蛇', -1), fixture(7, '响尾蛇', -3),
    { ...fixture(8, 'CT', 0), position: null }, { ...fixture(9, '样灯', 0), patches: ['0'] },
    { ...fixture(10, '库存', 0), position: { x: 0, y: 1, z: -2.5 } }, fixture(11, '面光', 0)] };
it('重复选灯只出一次，反向灯号仍左右对称，未核实朝向的灯保持熄灭，落点只用已核对的轴', () => {
  const s = compileMusicLook(rig, '纵深光廊', 120, 1);
  expect([...s.ids].sort((a,b) => a-b)).toEqual([1,2,3,4,5,6,7,8,11]);
  for (const levels of s.frames) {
    const v = (id: number) => levels[s.ids.indexOf(id)];
    expect(v(1)).toBe(v(3)); expect(v(4)).toBe(v(7)); expect(v(5)).toBe(v(6));
  }
  expect(s.frames.every(frame=>[8,11].every(id=>frame[s.ids.indexOf(id)]===0))).toBe(true);
  expect(s.colors[0]!.some(c => c.id === 11)).toBe(false);
});
it('白光样片只点亮参与构图的灯，光浪以亮度形成连续运动', () => {
  expect(compileMusicLook(rig, '平行光幕', 128, 1).motion).toHaveLength(24);
  const motion = compileMusicLook(rig, '双轴八字', 90, 1).motion;
  expect(new Set(motion.flat().map(ch => ch.value)).size).toBeGreaterThan(4);
  const wave = compileMusicLook(rig, '成排光浪', 90, 1);
  expect(new Set(wave.frames.map(frame => frame.join(','))).size).toBeGreaterThan(4);
  expect(Math.max(...wave.frames.flat())).toBeGreaterThan(8);
});

it('白光双扇固定顶地两排光轴，镜像列一起亮，顶地接力逐排交接', () => {
  const beams = [-2,-1,0,1,2].flatMap((x,i) => [
    fixture(40+i, '光束', x),
    { ...fixture(60+i, '光束', x), position:{ x,y:2.7,z:0.3 }, rotation:{ x:180,y:0,z:-90 } },
  ]);
  const venue: StageInventory = { ...rig, fixtures:[...beams,fixture(70,'响尾蛇',0)],
    frontCamera:{x:0,y:-8,z:1.9}, presets:[] };
  const fan = compileMusicLook(venue,'成排光浪',128,1);
  const value = (frame: number[], id: number) => frame[fan.ids.indexOf(id)]!;
  expect(fan.cycleBeats).toBe(2);
  for (const frame of fan.motion) expect(frame).toEqual(fan.motion[0]);
  for (const frame of fan.frames) {
    expect(value(frame,40)).toBe(value(frame,44));
    expect(value(frame,60)).toBe(value(frame,64));
    expect(value(frame,70)).toBe(0);
  }
  for (const f of beams) {
    const dim = fan.frames.map(frame=>value(frame,f.id));
    expect(Math.min(...dim)).toBeLessThan(2);
    expect(Math.max(...dim)).toBeGreaterThan(98);
  }
  const relay = compileMusicLook(venue,'成排光浪',128,91);
  for (const frame of relay.frames) {
    expect(value(frame,40)).toBe(value(frame,42));
    expect(value(frame,60)).toBe(value(frame,62));
    expect(Math.abs(value(frame,40)+value(frame,60)-100)).toBeLessThanOrEqual(1);
  }
});

it('四台切割在选灯时排除，预置内即使有这几台也不会写入任何灯具通道', () => {
  const profiles = [98,99,100,101].map(id => fixture(id, id === 101 ? '光束' : '13 800W new2026 34channel', 0));
  const inventory: StageInventory = { ...rig, fixtures: [...rig.fixtures, ...profiles],
    presets: [{ ...rig.presets[0]!, channels: [...rig.presets[0]!.channels!, ...profiles.map(f => ({ id: f.id, attribute: 'TILT' as const, value: 42 }))] }] };
  for (const look of musicLooks) {
    const score = compileMusicLook(inventory, look, 128, 1);
    const controlled = [...score.ids, ...score.colors.flat().map(c => c.id), ...score.motion.flat().map(c => c.id)];
    expect(controlled.some(id => id >= 98 && id <= 101)).toBe(false);
  }
});

it('光束整圈朝台口负 Y 方向；镜像开扇时两翼向相反方向走', () => {
  const score = compileMusicLook(rig,'扇面开合',128,1);
  const angles = (id: number, frame: typeof score.motion[number]) => {
    const value = (axis: 'PAN'|'TILT')=>frame.find(ch=>ch.id===id && ch.attribute===axis)!.value*Math.PI/180;
    const p=value('PAN'),t=value('TILT');
    // Overhead fixture is mounted at -90 degrees about world Z.
    return { x:Math.cos(p)*Math.sin(t), y:Math.sin(p)*Math.sin(t), z:-Math.cos(t) };
  };
  for (const frame of score.motion) {
    const a=angles(1,frame),b=angles(3,frame);
    expect(a.x).toBeCloseTo(-b.x,4);
    expect(a.y).toBeLessThan(-0.1);
    expect(a.z).toBeLessThan(-0.4);
  }
  expect(angles(1,score.motion[6]!).x * angles(1,score.motion[18]!).x).toBeLessThan(0);
});


it('八字两次穿过中心，两个叶瓣分立；圆轨保持四分之一圈相位差', () => {
  const eight = compileMusicLook(rig, '双轴八字', 128, 1);
  const orbit = compileMusicLook(rig, '圆环绕行', 128, 1);
  const at = (s: typeof eight, i: number, a: string) => s.motion[i]!.find(ch=>ch.attribute===a)!.value;
  for (const a of ['PAN','TILT']) expect(at(eight,0,a)).toBeCloseTo(at(eight,12,a),3);
  expect(at(eight,3,'TILT') - at(eight,0,'TILT')).toBeGreaterThan(1);
  expect(at(eight,9,'TILT') - at(eight,0,'TILT')).toBeLessThan(-1);
  expect(at(orbit,0,'TILT') - at(orbit,12,'TILT')).toBeGreaterThan(1);
});

it('台口预置的单灯校正随试跑使用，镜头进入光路时该灯退出', () => {
  const lamp = fixture(46,'光束',0);
  const inventory: StageInventory = { ...rig, fixtures:[lamp], presets:[] };
  const base = compileMusicLook(inventory,'平行光幕',128,1);
  const presets = musicApronPresets(inventory).map((mark,i) => ({ ...mark, number:902+i,
    channels:mark.channels.map(ch => ({ ...ch, value:ch.value+(ch.attribute==='PAN'?1.5:0) })) }));
  const corrected = compileMusicLook({ ...inventory,presets },'平行光幕',128,1);
  for (const [i,frame] of base.motion.entries()) {
    const pan = frame.findIndex(ch=>ch.attribute==='PAN');
    expect(corrected.motion[i]![pan]!.value - frame[pan]!.value).toBeCloseTo(1.5,3);
  }
  const lensOnBeam = { x:-0.34,y:-2.6,z:0.12 };
  expect(()=>compileMusicLook({ ...inventory, frontCamera:lensOnBeam },'平行光幕',128,1)).toThrow('台口');
});
