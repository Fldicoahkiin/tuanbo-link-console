import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, open, readdir, rename, rmdir, unlink, type FileHandle } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { z } from 'zod';
import { isProjectAssetPath, projectAssetFiles, projectFileReferences } from '@tb/core/link';
import { parseLinkProject, projectDocumentTextSchema, type LinkProject } from '@tb/schema';
import { assertRealPathInside, LinkProjectService, MAX_WAVEFORM_CACHE_BYTES, resolveProjectAssetFiles, waveformPeaksSchema } from './link-project-service';
import { verifyProjectSequences } from './ma2-sequence-snapshot';

// v1: magic, compact project, media in relative-path order, optional waveforms in digest order.
// Every record is [uint64LE length][bytes][32-byte SHA-256]. No paths are taken from archive
// entries. The validated project determines all output files. No compression or 4 GiB ZIP limit.
const magic = Buffer.from('LUMA-TBLINKPACK/1\n');
const maxProjectBytes = 256 * 1024 * 1024;
const waveform = z.strictObject({ peaks: waveformPeaksSchema, sourceVerified: z.boolean() });
const invalid = '换机工程包不完整或格式不对，请重新导出并复制整个文件';
const projectFiles = new LinkProjectService();
type Progress = () => void;
type Asset = { relativePath: string; label: string; sha256?: string };
// Additional media supported by Phosphor 0.5.43, kept separate from editor/OBS assets.
const vjExtensions = new Set(['.exr', '.hdr', '.qoi', '.heic', '.heif', '.svg', '.ild', '.json']);
const vjMedia = (path: string): boolean => vjExtensions.has(extname(path).toLowerCase())
  || isProjectAssetPath('assets/reference-media/media' + extname(path));
const sequencePattern = /%0([1-9]\d?)d(?=\.[a-z0-9]+$)/i;
const sequenceLimit = 16 * 1024 * 1024;

// Phosphor represents an image sequence as one FFmpeg path (e.g. frame_%04d.png).
// Store the exact frame numbers, never directory listings or arbitrary member names.
function sequenceNumbers(pattern: string, numbers: unknown): string[] {
  const width = Number(sequencePattern.exec(pattern)?.[1]);
  const result = z.array(z.string().length(width).regex(/^\d+$/)).min(1).parse(numbers);
  if (new Set(result).size !== result.length) throw new Error(invalid);
  return result;
}

async function sequenceFiles(path: string): Promise<string[]> {
  const pattern = basename(path), match = sequencePattern.exec(pattern);
  if (!match) throw new Error(invalid);
  const prefix = pattern.slice(0, match.index), suffix = extname(pattern);
  const digits: string[] = [];
  for (const entry of await readdir(dirname(path), { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.startsWith(prefix) || !entry.name.endsWith(suffix)) continue;
    const number = entry.name.slice(prefix.length, -suffix.length);
    if (number.length === Number(match[1]) && /^\d+$/.test(number)) digits.push(number);
  }
  if (!digits.length) throw new Error('没有找到 VJ 序列帧，请检查 ' + path);
  return sequenceNumbers(path, digits.sort());
}

function checkAsset(relativePath: string): void {
  const name = basename(relativePath);
  if (!isProjectAssetPath(relativePath) || /[<>:"|?*\u0000-\u001f]/.test(name) ||
      /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(name)) {
    throw new Error('素材位置不受支持，请重新导入后再打包。' + relativePath);
  }
}

// Phosphor stores u64 IDs. Replacing only JSON string values keeps large IDs, numeric
// parameters, text and escapes byte-for-byte intact. Never deserialize and re-encode the scene.
function mapScene(project: LinkProject, replace: (path: string) => string): LinkProject {
  if (!project.phosphorScene) return project;
  const scene = project.phosphorScene.replace(/("(?:[^"\\]|\\.)*")(\s*:\s*)("(?:[^"\\]|\\.)*")|"(?:[^"\\]|\\.)*"/g,
    (match: string, key: string | undefined, separator: string, token: string) => {
      if (!key) return match;
      const field: unknown = JSON.parse(key);
      if (field !== 'path' && field !== 'thumb') return match;
      const path: unknown = JSON.parse(token);
      if (typeof path !== 'string' || !path || !vjMedia(path)) return match;
      return key + separator + JSON.stringify(replace(path));
    });
  return { ...project, phosphorScene: scene };
}

function packagePlan(source: string | null, project: LinkProject) {
  const sourcePaths = new Map<string, string>();
  const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
  for (const file of projectFileReferences(project, { requireMatchingDigests: true })) {
    checkAsset(file.relativePath);
    if (!source) throw new Error('请先保存工程，再导出素材');
    sourcePaths.set(key(join(dirname(source), file.relativePath)), file.relativePath);
  }
  const external = new Map<string, string>();
  const packed = mapScene(project, path => {
    if (!isAbsolute(path) || /^[\\/]{2}/.test(path) || /[:\u0000-\u001f]/.test(path.replace(/^[a-z]:/i, ''))) {
      throw new Error('请在 VJ 里重新选择本机素材。' + path);
    }
    const local = sourcePaths.get(key(path));
    if (local) return local;
    const sequence = sequencePattern.exec(basename(path))?.[0];
    const name = 'assets/vj-media/' + createHash('sha256').update(path).digest('hex')
      + (sequence ? '-' + sequence : '') + extname(path).toLowerCase();
    external.set(name, path);
    return name;
  });
  return { packed, external };
}

export function inspectProjectPackage(source: string | null, project: LinkProject) {
  return { name: project.name, external: [...packagePlan(source, project).external.values()] };
}

function packageContents(project: LinkProject) {
  for (const file of projectFileReferences(project, { requireMatchingDigests: true })) checkAsset(file.relativePath);
  const files = new Map<string, Asset>();
  for (const file of projectAssetFiles(project)) files.set(file.relativePath, file);
  mapScene(project, path => {
    if (!files.has(path)) {
      if (!/^assets\/vj-media\/[a-f0-9]{64}(?:-%0[1-9]\d?d)?\.[a-z0-9]+$/.test(path)) throw new Error(invalid);
      files.set(path, { relativePath: path, label: 'VJ 媒体' });
    }
    return path;
  });
  const names = [...files.keys()].sort();
  if (new Set(names.map(name => name.toLowerCase())).size !== names.length) throw new Error('工程内有同名素材，请重新导入');
  const hashes = new Set(project.rundown.flatMap(item => item.referenceAudio ? [item.referenceAudio.sha256] : []));
  return { assets: names.map(name => files.get(name)!), waveforms: [...hashes].sort() };
}

async function readExactly(file: FileHandle, bytes: Buffer): Promise<void> {
  for (let offset = 0; offset < bytes.length;) {
    const { bytesRead } = await file.read(bytes, offset, bytes.length - offset);
    if (!bytesRead) throw new Error(invalid);
    offset += bytesRead;
  }
}

async function copyBytes(source: FileHandle, target: FileHandle, size: number, progress?: Progress): Promise<Buffer> {
  const hash = createHash('sha256'), chunk = Buffer.allocUnsafe(Math.min(size, 1024 * 1024));
  for (let remaining = size; remaining > 0;) {
    const block = chunk.subarray(0, remaining);
    await readExactly(source, block);
    hash.update(block);
    await target.writeFile(block);
    remaining -= block.length;
    progress?.();
  }
  return hash.digest();
}

function lengthBytes(size: number): Buffer {
  const bytes = Buffer.alloc(8);
  bytes.writeBigUInt64LE(BigInt(size));
  return bytes;
}

async function writeText(file: FileHandle, text: string, limit: number): Promise<void> {
  const bytes = Buffer.from(text);
  if (bytes.length > limit) throw new Error('工程或波形数据过大，请精简后再打包');
  await file.writeFile(lengthBytes(bytes.length));
  await file.writeFile(bytes);
  await file.writeFile(createHash('sha256').update(bytes).digest());
}

async function writeMedia(target: FileHandle, path: string, asset: Asset, progress?: Progress): Promise<void> {
  try {
    const file = await open(path, 'r');
    try {
      const info = await file.stat();
      if (!info.isFile() || !info.size || !Number.isSafeInteger(info.size)) throw new Error('文件无效');
      if (extname(path).toLowerCase() === '.json') {
        const header = Buffer.alloc(4096);
        await file.read(header, 0, header.length, 0);
        const text = header.toString('utf8');
        if (['"fr"', '"ip"', '"op"', '"layers"'].filter(key => text.includes(key)).length < 2) {
          throw new Error('只支持 VJ 使用的 Lottie 动画文件');
        }
      }
      await target.writeFile(lengthBytes(info.size));
      const digest = await copyBytes(file, target, info.size, progress);
      if (asset.sha256 && asset.sha256 !== digest.toString('hex')) throw new Error('与原素材内容不符');
      await target.writeFile(digest);
    } finally { await file.close(); }
  } catch (cause) {
    throw new Error('无法打包「' + asset.label + '」，请检查素材和剩余磁盘空间。' + String(cause), { cause });
  }
}

export async function exportProjectPackage(source: string | null, project: LinkProject, destination: string, approved: readonly string[], progress?: Progress): Promise<void> {
  if (extname(destination).toLowerCase() !== '.tblinkpack') throw new Error('换机工程包请使用 .tblinkpack 扩展名');
  const { packed, external } = packagePlan(source, project);
  const allowed = new Set(approved);
  if ([...external.values()].some(path => !allowed.has(path))) throw new Error('请确认要包含的 VJ 外部素材');
  const { assets, waveforms } = packageContents(packed);
  if (assets.some(asset => asset.sha256) && !source) throw new Error('请先保存工程，再导出素材');
  await verifyProjectSequences(parseLinkProject(packed));
  const temp = join(dirname(destination), '.' + randomUUID() + '.tmp');
  const output = await open(temp, 'wx');
  try {
    try {
      await output.writeFile(magic);
      await writeText(output, JSON.stringify(packed), maxProjectBytes);
      for (const asset of assets) {
        const path = asset.sha256 ? (await resolveProjectAssetFiles(source!, [asset.relativePath]))[0]! : external.get(asset.relativePath);
        if (!path) throw new Error(invalid);
        if (!asset.sha256 && sequencePattern.test(asset.relativePath)) {
          const numbers = await sequenceFiles(path);
          await writeText(output, JSON.stringify(numbers), sequenceLimit);
          for (const number of numbers) await writeMedia(output, path.replace(sequencePattern, number), asset, progress);
        } else await writeMedia(output, path, asset, progress);
      }
      for (const sha of waveforms) {
        const data = await projectFiles.portableWaveform(source!, sha);
        await writeText(output, data ? JSON.stringify(data) : '', MAX_WAVEFORM_CACHE_BYTES);
        progress?.();
      }
      await output.sync();
    } finally { await output.close(); }
    await rename(temp, destination);
  } catch (error) {
    await unlink(temp);
    throw error;
  }
}

class PackageReader {
  constructor(private readonly file: FileHandle, private remaining: number) {}
  async size(limit = Number.MAX_SAFE_INTEGER): Promise<number> {
    const length = Buffer.alloc(8);
    await readExactly(this.file, length);
    const size = Number(length.readBigUInt64LE());
    if (size > limit || size + 40 > this.remaining) throw new Error(invalid);
    this.remaining -= size + 40;
    return size;
  }
  async check(digest: Buffer, asset?: Asset): Promise<void> {
    const recorded = Buffer.alloc(32);
    await readExactly(this.file, recorded);
    if (!recorded.equals(digest) || asset?.sha256 && digest.toString('hex') !== asset.sha256) {
      throw new Error((asset?.label ?? '工程包') + '校验失败，请重新复制换机工程包');
    }
  }
  async text(limit: number): Promise<string> {
    const bytes = Buffer.allocUnsafe(await this.size(limit));
    await readExactly(this.file, bytes);
    await this.check(createHash('sha256').update(bytes).digest());
    return bytes.toString('utf8');
  }
  private async media(path: string, asset: Asset, progress?: Progress): Promise<void> {
    const size = await this.size();
    if (!size) throw new Error(invalid);
    const output = projectFiles.resolveMediaAsset(path, asset.relativePath);
    await assertRealPathInside(dirname(path), output, '恢复素材的位置指向工程文件夹之外，已停止恢复');
    await mkdir(dirname(output), { recursive: true });
    const target = await open(output, 'wx');
    try {
      await this.check(await copyBytes(this.file, target, size, progress), asset);
      await target.sync();
    } finally { await target.close(); }
  }
  async restore(path: string, progress?: Progress): Promise<void> {
    const content = projectDocumentTextSchema.parse(await this.text(maxProjectBytes));
    const project = parseLinkProject(JSON.parse(content));
    const { assets, waveforms } = packageContents(project);
    for (const asset of assets) {
      if (!asset.sha256 && sequencePattern.test(asset.relativePath)) {
        const numbers = sequenceNumbers(asset.relativePath, JSON.parse(await this.text(sequenceLimit)));
        for (const number of numbers) await this.media(path, { ...asset, relativePath: asset.relativePath.replace(sequencePattern, number) }, progress);
      } else await this.media(path, asset, progress);
    }
    for (const sha of waveforms) {
      const text = await this.text(MAX_WAVEFORM_CACHE_BYTES);
      if (text) {
        const cache = waveform.parse(JSON.parse(text));
        await projectFiles.saveWaveformCache(path, sha, cache.peaks, cache.sourceVerified);
      }
      progress?.();
    }
    if (this.remaining !== 0) throw new Error(invalid);
    await projectFiles.writeCopy(path, mapScene(project, relativePath => join(dirname(path), relativePath)));
  }
}

// Only our private, newly-created extraction directory is ever cleaned up. Never follow links.
async function discardPartial(dir: string): Promise<void> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) await discardPartial(path);
    else if (entry.isFile()) await unlink(path);
  }
  await rmdir(dir);
}

export async function restoreProjectPackage(source: string, folder: string, progress?: Progress): Promise<string> {
  const file = await open(source, 'r');
  try {
    const header = Buffer.alloc(magic.length);
    await readExactly(file, header);
    if (!header.equals(magic)) throw new Error(invalid);
    const reader = new PackageReader(file, (await file.stat()).size - magic.length);
    const name = basename(source, extname(source)).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').slice(0, 60) || '换机工程';
    const dir = await mkdtemp(join(folder, name + '-'));
    const path = join(dir, name + '.tblink');
    try { await reader.restore(path, progress); }
    catch (error) {
      try { await discardPartial(dir); }
      catch (cleanup) { throw new Error(String(error) + '。未完成的文件夹无法清理，请检查 ' + dir + '。' + String(cleanup), { cause: error }); }
      throw error;
    }
    return path;
  } finally { await file.close(); }
}
