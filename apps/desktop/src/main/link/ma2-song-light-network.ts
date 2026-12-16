import { createHash } from 'node:crypto';
import { compileSongLights, sameStagePoint } from '@tb/core/link';
import { MA2_PLAIN_SEQUENCE_BYTES, type LightingSongSource, type StageInventory } from '@tb/schema';
import { ma2ExchangePath } from './ma2-lua-command';
import { deskExport, deskGuard, uniqueFile, filePath, type ReadDesk } from './ma2-stage-export';
import { songLightSequence, verifySongLights } from './ma2-song-light-material';
import { applyStageFixtureType, readStageFixtureType, readStageInventory } from './ma2-stage-inventory';

type Desk = ReadDesk & { upload: (file: string, xml: string) => Promise<void> };

export async function readSongRig(desk: ReadDesk) {
  const fixtures = await deskExport(desk, 'Fixture 1 Thru 99999');
  const presets = await deskExport(desk, 'Preset 2.1 Thru 2.9999');
  const inventory = readStageInventory(desk.show, fixtures, undefined, undefined, presets);
  for (const number of new Set(inventory.fixtures.flatMap(f => f.typeNumber ? [f.typeNumber] : []))) {
    const type = readStageFixtureType(desk.show, number, await deskExport(desk, 'FixtureType ' + number));
    applyStageFixtureType(inventory, number, type);
  }
  const camera = await desk.run(deskGuard(desk.show) + "local h=assert(gma.show.getobj.handle('Camera Front'),'Front camera missing');local p=gma.show.property;return table.concat({p.get(h,'X'),p.get(h,'Y'),p.get(h,'Z')},',')");
  const xyz = camera.split(',').map(Number);
  if (xyz.length !== 3 || !xyz.every(Number.isFinite)) throw new Error('无法读取当前舞台的 Front 机位。');
  inventory.frontCamera = { x: xyz[0]!, y: xyz[1]!, z: xyz[2]! };
  return inventory;
}

/** Aim in the confirmed local scene, using only matching patched heads on the destination. */
export function matchedSongRig(physical: StageInventory, model: StageInventory): StageInventory {
  const models = new Map(model.fixtures.map(f => [f.id, f]));
  const fixtures = physical.fixtures.filter(f => {
    const m = models.get(f.id);
    return m && m.name === f.name && m.type === f.type && f.patches.length && f.patches.every((p,i) => p === m.patches[i]) &&
      f.position && f.rotation && sameStagePoint(f.position,m.position) && sameStagePoint(f.rotation,m.rotation,true);
  });
  if (!fixtures.length) throw new Error('本机模型与当前控台没有配接和安装位置一致的灯具。');
  return {...model,fixtures};
}

export async function readSongStage(desk: ReadDesk, station: string, model?: {show:string; rig:StageInventory}) {
  const physical = await readSongRig(desk);
  const inventory = model ? matchedSongRig(physical,model.rig) : physical;
  const stageShow = model?.show ?? desk.show;
  const key = createHash('sha256').update(JSON.stringify([station,desk.show,stageShow,inventory.fixtures,inventory.presets,inventory.frontCamera])).digest('hex');
  return {show:desk.show, stageShow, inventory, key};
}

export async function createDeskSongLights(desk: Desk, song: LightingSongSource, stage: Awaited<ReturnType<typeof readSongStage>>) {
  if (stage.key !== song.stageKey) throw new Error('舞台或配接已变化，请重新读取舞台再选效果。');
  const cues = compileSongLights(song, stage.inventory, song.choices);
  const content = songLightSequence('AI', cues, desk.version);
  if (Buffer.byteLength(content) > MA2_PLAIN_SEQUENCE_BYTES) throw new Error('这首歌编出的灯光素材超过控台单次可读回的大小。');
  const label = 'AI_Song_' + createHash('sha256').update(content).digest('hex').slice(0, 16);
  const file = uniqueFile();
  const guard = deskGuard(desk.show);
  let sequence = Number(await desk.run(guard + `local o=gma.show.getobj;local h=o.handle('Sequence "${label}"');return h and o.number(h) or 0`));
  if (!sequence) {
    try {
      await desk.upload(file, content.replace('name="AI"', 'name="' + label + '"'));
      sequence = Number(await desk.run(guard + `local o=gma.show.getobj;local h=o.handle('Sequence "${label}"');if h then return o.number(h) end;local n=9999;while n>0 and o.handle('Sequence '..n) do n=n-1 end;assert(n>0,'No free sequence');gma.cmd('Import ${file}.xml At Sequence '..n..' /nc'..${ma2ExchangePath});return n`));
    } finally { await desk.run(`os.remove(${filePath(file)});return 'done'`); }
  }
  if (!Number.isSafeInteger(sequence) || sequence < 1 || sequence > 99999) throw new Error('控台没有返回灯光素材编号。');
  verifySongLights(await deskExport(desk, 'Sequence ' + sequence), desk.show, sequence, label, cues);
  return { show: desk.show, stageShow: stage.stageShow, sequence, lampCount: new Set(cues.flatMap(c=>c.lamps.filter(l=>l.dim.some(v=>v>0)).map(l=>l.id))).size, cues: cues.map(({ atMs, name }, i) => ({ atMs, name, cue: String(i + 1) })) };
}
