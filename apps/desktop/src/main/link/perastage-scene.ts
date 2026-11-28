import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DOMParser } from '@xmldom/xmldom';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { stageMetricPlacements } from '@tb/core/link';
import type { StageFixture, StagePlan, StagePoint } from '@tb/schema';

// Geometry substitutes for drafting. The MA patch and the original fixture profiles stay in the Show.
function modelFor(type: string) {
  if (/xl-ctps|strobe/i.test(type)) return 'Custom@Chauvet_Color_Strike_M';
  if (/800\s*w|profile|切割/i.test(type)) return 'Martin_Professional@ERA_800_Performance';
  if (/rattlesnake|1060|dotline|\bTB5\b|响尾蛇/i.test(type)) return 'GLP@impression_X4_Bar_20';
  if (/spot295|beam|光束/i.test(type)) return 'Clay_Paky@Sharpy';
  if (/wash|1940fy/i.test(type)) return 'Martin_Professional@MAC_Quantum_Wash';
  if (/ray 660c|\bpar\b/i.test(type)) return 'SGM_Light@Q-7';
  return 'Generic@Generic_1ch';
}

const escape = (s: string) => s.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

function matrix(position: StagePoint, rotation: StagePoint | null) {
  const radians = (value: number) => value * Math.PI / 180;
  const x = radians(rotation?.x ?? 0), y = radians(rotation?.y ?? 0), z = radians(rotation?.z ?? 0);
  const cx = Math.cos(x), sx = Math.sin(x), cy = Math.cos(y), sy = Math.sin(y), cz = Math.cos(z), sz = Math.sin(z);
  return [[cz*cy, sz*cy, -sy], [cz*sy*sx-sz*cx, sz*sy*sx+cz*cx, cy*sx],
    [cz*sy*cx+sz*sx, sz*sy*cx-cz*sx, cy*cx], [position.x*1000, position.y*1000, position.z*1000]]
    .map(row => '{' + row.map(v => Number(v.toFixed(7))).join(',') + '}').join('');
}

export async function writePerastageScene(path: string, library: string, fixtures: StageFixture[], plan: StagePlan) {
  const placements = stageMetricPlacements(plan, fixtures);
  const models = new Map<string, string>();
  const files: Record<string, Uint8Array> = {};
  const layers = new Map<string, string[]>();
  const ranks = new Map(plan.rows.flatMap(row => row.fixtures).map((f, i) => [f.id, i]));
  const left = Math.min(0, ...[...placements.values()].map(f => f.position.x));
  let bottom = Math.min(0, ...[...placements.values()].map(f => f.position.y)) - 2;
  const parking = new Map<string, { first: number; count: number }>();
  const totals = new Map<string, number>();
  for (const fixture of fixtures) {
    if (!placements.has(fixture.id)) totals.set(fixture.type, (totals.get(fixture.type) ?? 0) + 1);
  }
  for (const [type, count] of totals) {
    parking.set(type, { first: bottom, count: 0 });
    bottom -= Math.ceil(count / 10) * 1.4 + 0.6;
  }
  for (const f of [...fixtures].sort((a, b) => (ranks.get(a.id) ?? Infinity) - (ranks.get(b.id) ?? Infinity) || a.id - b.id)) {
    const file = modelFor(f.type) + '@Perastage.gdtf';
    let mode = models.get(file);
    if (!mode) {
      const bytes = await readFile(join(library, file));
      const xml = unzipSync(bytes, { filter: entry => entry.name === 'description.xml' })['description.xml'];
      if (!xml) throw new Error('Perastage 灯库缺少说明文件：' + file);
      mode = new DOMParser().parseFromString(strFromU8(xml), 'application/xml').getElementsByTagName('DMXMode')[0]?.getAttribute('Name') ?? '';
      if (!mode) throw new Error('Perastage 灯库缺少模式：' + file);
      models.set(file, mode);
      files[file] = bytes;
    }
    const known = placements.get(f.id);
    let position = known?.position;
    if (!position) {
      const rack = parking.get(f.type)!;
      const i = rack.count++;
      position = { x: left + (i % 10) * 1.5, y: rack.first - Math.floor(i / 10) * 1.4, z: 0 };
    }
    const layer = known ? (known.source === 'show' ? 'Show 原有灯位' : '草图米制灯位') : '待摆位 · ' + f.type;
    const entries = layers.get(layer) ?? [];
    const uuid = randomUUID();
    entries.push('<Fixture uuid="' + uuid + '" name="' + escape(f.name || f.type) + '"><Matrix>' +
      matrix(position, known?.rotation ?? f.rotation) + '</Matrix><GDTFSpec>' + escape(file) + '</GDTFSpec><GDTFMode>' +
      escape(mode) + '</GDTFMode><FixtureID>' + f.id + '</FixtureID><FixtureIDNumeric>' + f.id +
      '</FixtureIDNumeric><UnitNumber>' + f.id + '</UnitNumber></Fixture>');
    layers.set(layer, entries);
  }
  const xml = '<?xml version="1.0" encoding="UTF-8"?><GeneralSceneDescription verMajor="1" verMinor="6" provider="Tuanbo Link" providerVersion="1"><Scene><Layers>' +
    [...layers].map(([layer, items]) => '<Layer uuid="' + randomUUID() + '" name="' + escape(layer) + '"><ChildList>' +
      items.join('') + '</ChildList></Layer>').join('') + '</Layers></Scene></GeneralSceneDescription>';
  files['GeneralSceneDescription.xml'] = strToU8(xml);
  await writeFile(path, zipSync(files, { level: 0 }), { flag: 'wx' });
}

export async function openPerastageScene(documents: string, name: string, fixtures: StageFixture[], plan: StagePlan) {
  const roots = [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'), process.env.ProgramFiles];
  for (const root of roots) {
    if (!root) continue;
    const install = join(root, 'Perastage'), exe = join(install, 'Perastage.exe');
    try { await access(exe); } catch (e) {
      if (e instanceof Error && 'code' in e && e.code === 'ENOENT') continue;
      throw e;
    }
    const folder = join(documents, '团播联动台', 'Perastage');
    await mkdir(folder, { recursive: true });
    const path = join(await mkdtemp(join(folder, '灯位-')), name.replace(/\.show\.gz$/i, '') + '.mvr');
    await writePerastageScene(path, join(install, 'library', 'fixtures'), fixtures, plan);
    await new Promise<void>((resolve, reject) => {
      const child = spawn(exe, [path], { detached: true, stdio: 'ignore', shell: false });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    });
    return path;
  }
  throw new Error('请先安装 Perastage Windows 版，再打开灯位图。');
}
