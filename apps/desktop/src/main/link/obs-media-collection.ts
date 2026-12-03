import { createHash } from 'node:crypto';
import { open, readFile, readdir, unlink } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { z } from 'zod';
import { MANAGED_OBS_SCENE_NAME, MEDIA_EXTENSIONS } from '@tb/core/link';

export const EXACT_OBS_VIDEO = 'tblink_media_source';
const ownedName = /^团播联动台·素材·.+·[a-z0-9]{7}(?:·轨道·[a-z0-9]{7})?·来源(?:·预备)?$/u;
const object = z.record(z.string(), z.unknown());
const collection = z.object({ name: z.string(), sources: z.array(object) }).passthrough();
export type MediaCollectionCopy = { original: string; copy: string; inputs: string[] };

export async function supportsOriginalVideo(executable: string, obsVersion: string | null): Promise<boolean | null> {
  if (/^(?:32\.2\.2|33\.0\.1)(?:$|[^\d.])/u.test(obsVersion ?? '')) return true;
  const major = Number.parseInt(obsVersion ?? '', 10);
  if (major < 32) return false;
  if (!executable || !Number.isFinite(major)) return null;
  try {
    const files = new Set((await readdir(dirname(executable))).map(file => file.toLowerCase()));
    return ['avcodec-62.dll', 'avformat-62.dll', 'avutil-60.dll', 'avdevice-62.dll', 'swscale-9.dll'].every(file => files.has(file));
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? '')) return null;
    throw error;
  }
}

/** Keep unknown plugins' 64-bit JSON integers intact when writing the separate collection. */
function exactInteger(_key: string, value: unknown, context?: { source?: string }): unknown {
  return typeof value === 'number' && Number.isInteger(value) && !Number.isSafeInteger(value) && context?.source
    ? (JSON as JSON & { rawJSON(number: string): unknown }).rawJSON(context.source) : value;
}

export function originalVideoCollection(text: string, ownership: Record<string, unknown>, copy: string): { content: string; inputs: string[] } | null {
  const plan = collection.parse(JSON.parse(text.replace(/^\uFEFF/u, ''), exactInteger));
  const outputs = plan.sources.filter(source => source.id === 'scene' && source.name === MANAGED_OBS_SCENE_NAME);
  if (outputs.length !== 1 || typeof outputs[0]?.uuid !== 'string') return null;
  const output = outputs[0];
  const items = z.object({ items: z.array(object) }).safeParse(output.settings);
  if (!items.success) return null;
  const sources = new Map(plan.sources.map(source => [source.uuid, source]));
  const inputs: string[] = [];
  for (const item of items.data.items) {
    const source = sources.get(item.source_uuid);
    if (!source || source.id !== 'ffmpeg_source' || source.versioned_id !== 'ffmpeg_source' || typeof source.name !== 'string'
      || !ownedName.test(source.name) || source.name !== item.name || typeof item.source_uuid !== 'string' || typeof item.id !== 'number'
      || ownership[`tblink.media.${String(output.uuid)}.${item.source_uuid}`] !== item.id) continue;
    const settings = z.object({ is_local_file: z.literal(true), local_file: z.string() }).safeParse(source.settings);
    if (!settings.success || !MEDIA_EXTENSIONS.video.has(extname(settings.data.local_file).toLowerCase())) continue;
    if (plan.sources.filter(entry => entry.name === source.name || entry.uuid === source.uuid).length !== 1 ||
      items.data.items.filter(entry => entry.id === item.id || entry.source_uuid === item.source_uuid).length !== 1)
      throw new Error('场景集合里有重复的素材来源或场景项编号，请先在 OBS 中核对');
    source.id = EXACT_OBS_VIDEO; source.versioned_id = EXACT_OBS_VIDEO;
    inputs.push(source.name);
  }
  if (!inputs.length) return null;
  plan.name = copy;
  return { content: JSON.stringify(plan, null, 2), inputs };
}

async function optionalText(path: string): Promise<string | null> {
  try { return await readFile(path, 'utf8'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}

/** Called while OBS is closed. Only create a separately named collection, never edit a saved operator collection. */
export async function prepareOriginalVideoCollection(directory: string, args: readonly string[], readOnly = false): Promise<MediaCollectionCopy | null> {
  const records = await optionalText(join(directory, 'plugin_config/obs-websocket/persistent_data.json'));
  if (!records) return null;
  const ownership = object.parse(JSON.parse(records.replace(/^\uFEFF/u, '')));
  if (!Object.keys(ownership).some(key => key.startsWith('tblink.media.'))) return null;
  const scenes = join(directory, 'basic/scenes');
  const index = args.indexOf('--collection');
  const ini = await optionalText(join(directory, 'user.ini')) ?? await optionalText(join(directory, 'global.ini')) ?? '';
  const section = /^\[Basic\][^\S\r\n]*\r?\n([\s\S]*?)(?=^\[|(?![\s\S]))/mu.exec(ini)?.[1] ?? '';
  const filename = /^SceneCollectionFile=(.+)$/mu.exec(section)?.[1]?.trim();
  const name = index >= 0 ? args[index + 1] : undefined;
  let text: string | null = null;
  if (name) {
    for (const file of await readdir(scenes)) {
      if (extname(file).toLowerCase() !== '.json') continue;
      const candidate = await readFile(join(scenes, file), 'utf8');
      if (z.object({ name: z.string() }).parse(JSON.parse(candidate.replace(/^\uFEFF/u, ''))).name === name) { text = candidate; break; }
    }
  } else if (filename && basename(filename) === filename) {
    text = await optionalText(join(scenes, filename.endsWith('.json') ? filename : `${filename}.json`));
  }
  if (!text) return null;
  const original = z.object({ name: z.string() }).parse(JSON.parse(text.replace(/^\uFEFF/u, ''))).name;
  const stamp = createHash('sha256').update(text).digest('hex').slice(0, 12);
  const copy = `${original}（联动台原片定位 ${stamp}）`;
  const data = originalVideoCollection(text, ownership, copy);
  if (!data) return null;
  const selection = { original, copy, inputs: data.inputs };
  if (readOnly) return selection;
  const target = join(scenes, `tblink-video-${stamp}.json`);
  const previous = await optionalText(target);
  if (previous !== null && previous !== data.content) {
    const saved = collection.parse(JSON.parse(previous.replace(/^\uFEFF/u, '')));
    const expected = collection.parse(JSON.parse(data.content)).sources.filter(source => source.id === EXACT_OBS_VIDEO);
    if (saved.name !== copy || !expected.every(source => saved.sources.some(other => other.uuid === source.uuid && other.id === EXACT_OBS_VIDEO)))
      throw new Error(`场景集合副本“${copy}”已有修改，请在 OBS 中核对该副本`);
  }
  if (previous === null) {
    const file = await open(target, 'wx');
    try {
      try { await file.writeFile(data.content); await file.sync(); }
      finally { await file.close(); }
    } catch (error) { await unlink(target); throw error; }
  }
  return selection;
}
