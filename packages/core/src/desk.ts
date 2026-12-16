import {
  lightingDeskSchema,
  dmxTrackSchema,
  type DeskLook,
  type DeskProfile,
  type DeskFixture,
  type DeskTrack,
  type DmxScene,
  type DeskAttribute,
  type LightingDesk,
  type DmxLive
} from '@tb/schema';
import type { LinkCommand } from './link-command';
import { withSchemaVersion } from './project-schema-version';
import { deskEffects, deskSupports, deskValues, type DeskValues } from './desk-effects';

export const deskLabels: Record<DeskAttribute, string> = {
  dimmer: '亮度',
  red: '红',
  green: '绿',
  blue: '蓝',
  white: '白',
  pan: '水平',
  tilt: '俯仰',
  panFine: '水平微调',
  tiltFine: '俯仰微调',
  dimmerFine: '亮度微调',
  redFine: '红微调',
  greenFine: '绿微调',
  blueFine: '蓝微调',
  whiteFine: '白微调',
  strobe: '频闪',
  zoom: '光束角',
  prism: '棱镜',
  gobo: '图案',
  rotation: '切割旋转',
  bladeTop: '上切',
  bladeLeft: '左切',
  bladeRight: '右切',
  bladeBottom: '下切',
  lamp: '开泡（锁定）',
  shutter: '光闸（锁定）',
  unused: '固定值'
};
export const deskDefault: DeskLook = {
  fixtures: [],
  brightness: 0.85,
  color: '#ffb458',
  pan: 0.5,
  tilt: 0.5,
  zoom: 0.25,
  prism: 0,
  gobo: 0,
  rotation: 0,
  strobe: 0,
  blades: [0, 0, 0, 0],
  effect: 0,
  depth: 0.8,
  speed: 1,
  spread: 1
};
export const deskIdle: DmxLive = {
  base: null,
  overlays: [],
  master: 1,
  blackout: false,
  programmer: null,
  follow: true,
  bpm: 120
};

function profile(name: string, attributes: DeskAttribute[]): DeskProfile {
  return {
    name,
    id: name,
    panRange: 540,
    tiltRange: 270,
    aperture: 0.18,
    reviewed: true,
    channels: attributes.map((attribute) => ({
      attribute,
      name: deskLabels[attribute],
      home: attribute === 'shutter' ? 255 : 0,
      invert: false
    }))
  };
}
export function emptyDesk(): LightingDesk {
  const rgb: DeskAttribute[] = ['dimmer', 'red', 'green', 'blue'];
  const spot: DeskAttribute[] = [...rgb, 'pan', 'panFine', 'tilt', 'tiltFine', 'zoom', 'strobe', 'prism', 'gobo', 'shutter'];
  const profiles = [
    profile('调光 1', ['dimmer']),
    profile('面光 4', rgb),
    profile('染色 6', [...rgb, 'white', 'strobe']),
    profile('光束 13', spot),
    profile('切割 18', [...spot, 'bladeTop', 'bladeRight', 'bladeBottom', 'bladeLeft', 'rotation'])
  ];
  return { width: 16, depth: 10, profiles, fixtures: [], scenes: [] };
}

export function demoDesk(): LightingDesk {
  const desk = emptyDesk();
  const { profiles } = desk;
  let address = 1;
  const fixtures: DeskFixture[] = Array.from({ length: 22 }, (_, i) => {
    const row = i < 7 ? 0 : i < 14 ? 1 : i < 18 ? 2 : 3;
    const p = profiles[[3, 4, 2, 1][row]!]!;
    const f = {
      id: String(i + 1),
      profile: p.id,
      universe: 1,
      address,
      group: ['顶光', '逆光', '侧光', '面光'][row]!,
      x: row < 2 ? ((i % 7) - 3) * 2 : row === 2 ? (i % 2 === 0 ? -7 : 7) : (i - 19.5) * 3,
      y: row === 2 ? (i < 16 ? -2 : 2) : [0, 3.6, 0, -4][row]!,
      z: row === 2 ? 1 : 5.6,
      hanging: row !== 2,
      yaw: row === 2 ? (i % 2 === 0 ? -90 : 90) : row === 3 ? 180 : 0,
      pitch: [0, 26, 78, 31][row]!
    };
    address += p.channels.length;
    return f;
  });
  const colors = ['#ffad52', '#498bff', '#ff4897', '#6ce9ff', '#fae1ad', '#f84c20', '#b994ff', '#a5ffdf'];
  const forms = ['', '水波', '八字', '冰蓝', '两翼对开', '火焰', '李萨如', '螺旋'];
  const scenes: DmxScene[] = Array.from({ length: 12 }, (_, i) => {
    const overlay = i >= 8,
      slot = overlay ? i + 16 : i;
    const list = fixtures.filter((_, j) => (overlay ? j % 4 === i % 4 : true));
    const form = overlay ? ['心跳双拍', '棱镜', '图案轮', '旋转窗'][i - 8]! : forms[i]!;
    return {
      slot,
      name: form || '琥珀光幕',
      layers: [
        {
          ...deskDefault,
          color: colors[i % 8]!,
          fixtures: list.map((f) => f.id),
          effect: form ? deskEffects.find((e) => e.form === form && e.variant === 1)!.id : 0
        }
      ]
    };
  });
  scenes.push({
    name: '收光',
    slot: 8,
    layers: [{ ...deskDefault, fixtures: fixtures.map((f) => f.id), brightness: 0 }]
  });
  return { ...desk, fixtures, scenes };
}

export function deskPatchIssue(rig: LightingDesk, count?: number) {
  if (!rig.fixtures.length) return '请先配接灯具';
  for (const fixture of rig.fixtures) {
    if (count !== undefined && fixture.universe > count) return '灯 ' + fixture.id + ' 超出了指定的输出域';
    const profile = rig.profiles.find((p) => p.id === fixture.profile);
    if (!profile?.reviewed) return '请先确认灯 ' + fixture.id + ' 的灯库和锁定值';
    if (!profile.channels.some((c) => ['dimmer', 'red', 'green', 'blue', 'white'].includes(c.attribute)))
      return '灯 ' + fixture.id + ' 无法控制亮度，请检查灯库';
  }
  return null;
}

export function deskEditCommand(desk: LightingDesk, song?: { id: string; track: DeskTrack }): LinkCommand {
  return {
    id: 'desk.edit',
    label: song ? '编排软件控台节目' : '编辑软件控台',
    scope: 'lighting',
    undo: (before) => before,
    execute(project) {
      const next = project.desk === desk ? desk : lightingDeskSchema.parse(desk);
      if (song && !project.rundown.some((item) => item.id === song.id)) throw new Error('找不到要编排的节目');
      const rundown = song
        ? project.rundown.map((item) => (item.id === song.id ? { ...item, deskTrack: dmxTrackSchema.parse(song.track) } : item))
        : project.rundown;
      const slots = new Set(next.scenes.map((s) => s.slot));
      for (const item of rundown)
        if (item.deskTrack?.cues.some((c) => !slots.has(c.slot)))
          throw new Error('请先移除「' + item.title + '」里引用这个场景的灯光点');
      return withSchemaVersion({ ...project, rundown, desk: next, updatedAt: new Date().toISOString() });
    }
  };
}

export function patchDesk(
  desk: LightingDesk,
  profileId: string,
  group: string,
  universe: number,
  address: number,
  count: number
) {
  const p = desk.profiles.find((entry) => entry.id === profileId);
  if (!p || !Number.isInteger(count) || count < 1 || count > 512) throw new Error('请选择灯库并填写 1 至 512 台');
  const fixtures = [...desk.fixtures];
  let n = 1;
  for (let i = 0; i < count; i++) {
    if (address + p.channels.length - 1 > 512) {
      if (i === 0) throw new Error('第一台灯超出 512 个地址');
      universe++;
      address = 1;
    }
    while (fixtures.some((f) => f.id === String(n))) n++;
    fixtures.push({
      id: String(n++),
      group,
      profile: profileId,
      universe,
      address,
      x: ((i + 0.5) / count - 0.5) * desk.width,
      y: 0,
      z: 5,
      hanging: true,
      pitch: 0,
      yaw: 0
    });
    address += p.channels.length;
  }
  return lightingDeskSchema.parse({ ...desk, fixtures });
}
export function deskToggle(live: DmxLive, slot: number): DmxLive {
  if (slot < 24) return { ...live, programmer: null, follow: false, base: live.base === slot ? null : slot };
  return {
    ...live,
    programmer: null,
    overlays: live.overlays.includes(slot) ? live.overlays.filter((s) => s !== slot) : [...live.overlays, slot]
  };
}
export function deskCueTime(track: DeskTrack, cue: DeskTrack['cues'][number]) {
  return cue.at + track.delay;
}

export function deskPoint(track: DeskTrack | undefined, ms: number) {
  const cues = track?.cues ?? [],
    at = ms - (track?.delay ?? 0);
  let lo = 0,
    hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (track && deskCueTime(track, cues[mid]!) <= ms) lo = mid + 1;
    else hi = mid;
  }
  const cue = cues[lo - 1];
  return { index: lo - 1, cue, previous: cues[lo - 2], next: cues[lo], at, mix: cue?.fade ? Math.min(1, (at - cue.at) / cue.fade) : 1 };
}
export type DeskLamp = { fixture: DeskFixture; profile: DeskProfile; values: DeskValues; white: number };
export type DeskFrame = { lamps: DeskLamp[]; universes: Map<number, Uint8Array>; slot: number | null };
const dark = deskValues({ ...deskDefault, brightness: 0, color: '#ffffff' }, 0, 0, 0);
const keys = Object.keys(dark) as (keyof DeskValues)[];
// Keep the last layer per fixture, but use its original position in the effect group.
function resolveDeskLayers<T>(layers: DeskLook[], value: (look: DeskLook, id: string, index: number) => T | undefined) {
  const result = new Map<string, T>();
  for (const look of layers)
    look.fixtures.forEach((id, i) => {
      const entry = value(look, id, i);
      if (entry !== undefined) result.set(id, entry);
    });
  return result;
}
/** Use the programmed level, so a brief dark phase of a running effect never counts as a blackout scene. */
export function deskSceneBrightness(scene: DmxScene) {
  const levels = resolveDeskLayers(scene.layers, look => look.brightness);
  return Math.max(0, ...levels.values());
}
function illuminate(layers: DeskLook[], beat: number, profiles: Map<string, DeskProfile>) {
  return resolveDeskLayers(layers, (look, id, i) => {
    const p = profiles.get(id);
    if (!p) return undefined;
    return deskValues(deskSupports(p, look.effect) ? look : { ...look, effect: 0 }, beat, i, look.fixtures.length);
  });
}
function writeLamp(bytes: Uint8Array, f: DeskFixture, p: DeskProfile, v: DeskValues) {
  const has = (a: DeskAttribute) => p.channels.some((c) => c.attribute === a);
  const white = has('white') ? Math.min(v.red, v.green, v.blue) : 0;
  const level = has('dimmer') ? 1 : v.brightness;
  const axes = {
    pan: v.pan,
    tilt: v.tilt,
    dimmer: v.brightness,
    red: (v.red - white) * level,
    green: (v.green - white) * level,
    blue: (v.blue - white) * level,
    white: white * level
  };
  p.channels.forEach(({ attribute: a, home, invert }, i) => {
    const at = f.address - 1 + i;
    if (a === 'shutter' || a === 'lamp' || a === 'unused') {
      bytes[at] = home;
      return;
    }
    const fine = a.endsWith('Fine');
    const axis = fine ? a.slice(0, -4) : a;
    const value = Object.hasOwn(axes, axis) ? axes[axis as keyof typeof axes] : v[a as keyof DeskValues];
    const pos = invert ? 1 - value : value;
    const word = Math.round(pos * 65535);
    bytes[at] = fine ? word & 255 : has((axis + 'Fine') as DeskAttribute) ? word >> 8 : Math.round(pos * 255);
  });
  for (const a of keys)
    if (a !== 'brightness' && !has(a))
      v[a] = a === 'red' || a === 'blue' || a === 'green' ? 1 : a === 'pan' || a === 'tilt' ? 0.5 : 0;
  return white;
}
/** One calculation for the monitor, physical output and preview. Song time is supplied by the native player. */
export function renderDesk(rig: LightingDesk, live: DmxLive, ms: number, track?: DeskTrack): DeskFrame {
  const point = deskPoint(live.follow ? track : undefined, ms);
  const slot = live.follow ? (point.cue?.slot ?? null) : live.base;
  const layers = (s: number | null) => rig.scenes.find((scene) => scene.slot === s)?.layers ?? [];
  const profiles = new Map(rig.profiles.map((p) => [p.id, p]));
  const patch = new Map(rig.fixtures.map((f) => [f.id, profiles.get(f.profile)!]));
  const beat = (live.follow && track ? point.at * track.bpm : ms * live.bpm) / 60000;
  const base = illuminate(layers(slot), beat, patch);
  const prior = point.mix < 1 ? illuminate(layers(point.previous?.slot ?? null), beat, patch) : null;
  const extra = illuminate([...live.overlays.flatMap(layers), ...(live.programmer ? [live.programmer] : [])], beat, patch);
  const universes = new Map<number, Uint8Array>();
  const lamps = rig.fixtures.map((f) => {
    const p = patch.get(f.id)!;
    const values = { ...(extra.get(f.id) ?? base.get(f.id) ?? dark) };
    if (prior && !extra.has(f.id)) {
      const before = prior.get(f.id) ?? dark;
      for (const k of keys) values[k] = before[k] + (values[k] - before[k]) * point.mix;
    }
    values.brightness *= live.blackout ? 0 : live.master;
    let bytes = universes.get(f.universe);
    if (!bytes) {
      bytes = new Uint8Array(512);
      universes.set(f.universe, bytes);
    }
    return { fixture: f, profile: p, values, white: writeLamp(bytes, f, p, values) };
  });
  return { lamps, universes, slot };
}
