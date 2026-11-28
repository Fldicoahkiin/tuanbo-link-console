import { readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const outputName = '团播联动台输出';
const musicName = '团播联动台·内部正式音频';
const materialName = /^团播联动台·素材·.+·[a-z0-9]{7}(?:·轨道·[a-z0-9]{7})?$/u;
const compositionName = /^团播联动台·叠加·[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;
const itemsOf = scene => scene.settings?.items ?? [];

/** Work on a separately named copy. Keep the OBS input UUID, settings, filters and item transform. */
export function compactCollection(original, copyName) {
  const collection = structuredClone(original);
  const sources = new Map(collection.sources.map(source => [source.name, source]));
  const output = sources.get(outputName);
  if (output?.id !== 'scene') throw new Error('集合里找不到团播联动台输出场景');
  const old = new Set();
  const materials = [];
  for (const scene of collection.sources.filter(source => source.id === 'scene')) {
    if (!materialName.test(scene.name) && !compositionName.test(scene.name)) continue;
    if (scene.filters?.length || scene.settings.custom_size) throw new Error(`「${scene.name}」有单独的滤镜或画布，请先核对`);
    if (materialName.test(scene.name)) {
      const primary = `${scene.name}·来源`;
      const items = itemsOf(scene).filter(item => item.name !== musicName);
      if (!items.some(item => item.name === primary) || items.some(item =>
        ![primary, `${primary}·预备`].includes(item.name) || !['ffmpeg_source', 'image_source'].includes(sources.get(item.name)?.id)
        || sources.get(item.name)?.uuid !== item.source_uuid)) throw new Error(`「${scene.name}」里有无法确认归属的来源`);
      materials.push(...items);
    } else if (!itemsOf(scene).some(item => materialName.test(item.name)) || itemsOf(scene).some(item =>
      item.name !== musicName && (sources.get(item.name)?.id !== 'scene' || item.rot || item.pos?.x || item.pos?.y
        || item.scale?.x !== 1 || item.scale?.y !== 1 || item.crop_top || item.crop_bottom || item.crop_left || item.crop_right
        || item.bounds_type || item.show_transition?.id || item.hide_transition?.id))) {
      throw new Error(`「${scene.name}」里有单独添加的来源，请先核对`);
    }
    old.add(scene.name);
  }
  for (const scene of [...collection.sources, ...(collection.groups ?? [])]) {
    if (!old.has(scene.name) && itemsOf(scene).some(item => old.has(item.name)))
      throw new Error(`「${scene.name}」仍在引用旧素材场景，请先核对`);
  }

  const used = new Set(itemsOf(output).map(item => item.source_uuid));
  let counter = Math.max(output.settings.id_counter ?? 0, ...itemsOf(output).map(item => item.id), 0);
  for (const item of materials) {
    if (used.has(item.source_uuid)) throw new Error(`输出里已引用「${item.name}」，请先核对`);
    used.add(item.source_uuid);
    output.settings.items.push({ ...item, id: ++counter, visible: false });
  }
  output.settings.id_counter = counter;

  const music = sources.get(musicName);
  if (music) {
    if (music.id !== 'wasapi_process_output_capture' || !music.uuid) throw new Error('正式音频同名来源的类型对不上');
    const slots = [4, 3, 2, 1].map(index => `AuxAudioDevice${index}`);
    const slot = slots.find(key => collection[key]?.uuid === music.uuid) ?? slots.find(key => !collection[key]);
    if (!slot) throw new Error('OBS 的四个麦克风／辅助音频位置都在使用，未生成副本');
    collection[slot] = music;
    for (const scene of collection.sources.filter(source => source.id === 'scene' && !old.has(source.name))) {
      scene.settings.items = itemsOf(scene).filter(item => item.source_uuid !== music.uuid);
    }
  }
  collection.sources = collection.sources.filter(source => !old.has(source.name) && source !== music);
  collection.scene_order = collection.scene_order.filter(scene => !old.has(scene.name));
  // The copy opens off air on the first original camera if the saved scene was internal.
  const camera = collection.scene_order.find(scene => scene.name !== outputName)?.name ?? outputName;
  for (const key of ['current_scene', 'current_program_scene']) if (old.has(collection[key])) collection[key] = camera;
  collection.name = copyName;
  return collection;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [source, destination] = process.argv.slice(2);
  if (!source || !destination) throw new Error('用法：node scripts/compact-obs-collection.mjs <从 OBS 导出的集合.json> <新的副本.json>');
  const result = compactCollection(JSON.parse((await readFile(source, 'utf8')).replace(/^\uFEFF/u, '')), basename(destination, '.json'));
  await writeFile(destination, JSON.stringify(result, null, 2), { flag: 'wx' });
  console.log(`已生成「${result.name}」，共 ${result.scene_order.length} 个场景。`);
}
