import { constants as bufferLimits } from 'node:buffer';
import { parseChunked, stringifyChunked } from '@discoveryjs/json-ext';
import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import type { OlderFormatCheck } from './project-document-contract';
import { hashFile } from './media-digest';
export { hashFile } from './media-digest';
import { access, copyFile, mkdir, open, readFile, realpath, rename, stat, unlink } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { z } from 'zod';
import { indexProjectFile, readPagedProject } from './project-file-pages';
import { verifyProjectSequences } from './ma2-sequence-snapshot';
import {
  latestSchemaVersion,
  legacyReadableSchemaVersion,
  linkMediaAssetSchema,
  parseLinkProject,
  type LinkMediaAsset,
  type LinkMediaKind,
  type LinkProject,
  type LinkProjectAssetRelinkResult
} from '@tb/schema';
import { isProjectAssetPath, MEDIA_EXTENSIONS, REFERENCE_AUDIO_EXTENSIONS, type LinkProjectAssetInspection } from '@tb/core/link';
import { writeFileAtomically } from './atomic-file';
import { inspectProjectDestination, verifyProjectDestination } from './project-file-version';
import { recoverMa2Read } from './ma2-read-recovery';
import { recoverMa2Material } from './ma2-material-recovery';
import { VerifiedMediaFiles } from './verified-media-files';
import { ReferenceAudioCache } from './reference-audio-cache';
import { ProjectWriteQueue, type ProjectSaveOptions } from './project-write-queue';
import {
  extractReferenceAudioTrack,
  readExtractedAudioDuration,
  type ReferenceAudioExtractor
} from './reference-audio-extractor';

export const REFERENCE_AUDIO_CONTAINER_EXTENSIONS: ReadonlySet<string> = MEDIA_EXTENSIONS.video;
/** The waveform worker's output limit, and room for that many peaks as JSON. */
const MAX_WAVEFORM_PEAKS = 500_000;
export const MAX_WAVEFORM_CACHE_BYTES = 16 * 1024 * 1024;
export const waveformPeaksSchema = z.array(z.number().finite().min(-1).max(1)).min(1).max(MAX_WAVEFORM_PEAKS);
/**
 * `<sha>.json` stays a bare array of peaks, the format 0.5.8 reads: it is the rollback installer, and it refuses
 * anything else as 波形缓存结构无效. Before 2026-11-11 a cache could hold another song's peaks (the home player
 * asked with the previous song's link), so since then the check of the decoded file is recorded beside it in
 * `<sha>.source.json`: the song's sha256 and the sha256 of the cache file's bytes as written. A cache file changed
 * afterwards (0.5.8 after a rollback) no longer matches, so it is unverified again, as is one without that file.
 */
const waveformSourceFileSchema = z.object({ sourceSha256: z.string().regex(/^[a-f0-9]{64}$/), peaksSha256: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const MAX_WAVEFORM_SOURCE_BYTES = 1024;
/** The finest level of a long song (1,000,000 buckets twice) and its spectrum fit well inside this. */
const MAX_WAVEFORM_LEVELS_BYTES = 24 * 1024 * 1024;

/** `sourceVerified`: the peaks were decoded from a file verified to be this very song. */
export type WaveformCacheEntry = { peaks: number[]; sourceVerified: boolean };

/** Saving over a file that 0.5.8 and earlier still open, with content they cannot: the operator is asked first
 * (main process link:save-project), and the file is kept beside it under this name. */
export type OlderFormatFile = Omit<NonNullable<OlderFormatCheck>, 'reasons'>;
const OLDER_FORMAT_BACKUP = '旧版本可打开的备份';
const MAX_OLDER_FORMAT_BACKUPS = 99;

export type ImportedReferenceAudio = {
  assetId: string;
  relativePath: string;
  sha256: string;
  durationMs: number;
};

export class LinkProjectService {
  private readonly fileAccess = new Map<string, Promise<void>>();
  private readonly pendingSaves = new ProjectWriteQueue((path, project, options) => this.withProjectFile(path, () => this.writeSavedProject(path, project, options)));
  readonly verifiedMedia: VerifiedMediaFiles;
  private readonly referenceAudioCache: ReferenceAudioCache;

  constructor(
    private readonly extractAudioTrack: ReferenceAudioExtractor = extractReferenceAudioTrack,
    private readonly writeProject: (path:string,content:Iterable<string>,beforeReplace?:()=>Promise<void>)=>Promise<void> = writeFileAtomically,
    private readonly copyBackup: (source: string, destination: string, mode: number) => Promise<void> = copyFile,
    private readonly digest: typeof hashFile = hashFile
  ) {
    this.verifiedMedia = new VerifiedMediaFiles(digest);
    this.referenceAudioCache = new ReferenceAudioCache(digest);
  }

  async open(projectPath: string): Promise<LinkProject> {
    return (await this.openDocument(projectPath)).project;
  }

  /** `upgraded`: the opened content differs from the file (format defaults, dropped fields or merged
   * read checkpoints). The file itself is left as it is until the operator saves. */
  async openDocument(projectPath: string): Promise<{ project: LinkProject; upgraded: boolean }> {
    assertProjectExtension(projectPath);
    return this.withProjectFile(projectPath, () => this.readProject(projectPath));
  }

  /** Windows may refuse rename while the target is open. Serialize our reads
   * with writes; external locks still fail visibly, without retrying a save. */
  private withProjectFile<T>(path: string, operation: () => Promise<T>): Promise<T> {
    const absolute=resolve(path);const key=process.platform==='win32' ? absolute.toLowerCase() : absolute;
    const result=(this.fileAccess.get(key) ?? Promise.resolve()).then(operation);
    // The caller owns errors. This settled tail only releases the file queue.
    const tail=result.then(()=>undefined,()=>undefined);this.fileAccess.set(key,tail);
    void tail.then(()=>{if(this.fileAccess.get(key)===tail)this.fileAccess.delete(key);});
    return result;
  }

  private async readProject(projectPath: string): Promise<{ project: LinkProject; upgraded: boolean }> {
    const file = await open(projectPath, 'r');
    let opened: { project: LinkProject; upgraded: boolean };
    try {
      const size = (await file.stat()).size;
      await checkWindowDocumentSize(file, size);
      if (size >= PAGE_PROJECT_BYTES) {
        opened = await readPagedProject(file);
      } else {
        const value: unknown = await parseChunked(file.createReadStream({ start: 0, autoClose: false }));
        const project = parseLinkProject(value);
        opened = { project, upgraded: !isDeepStrictEqual(value, project) };
      }
    } catch (error) {
      if (error instanceof SyntaxError) throw new Error(`工程文件格式不对，可能已损坏：${projectPath}`, { cause: error });
      throw error;
    } finally { await file.close(); }
    const parsed = opened.project;
    if (parsed.schemaVersion >= 4) await verifyProjectSequences(parsed);
    const project = await recoverMa2Material(projectPath, await recoverMa2Read(projectPath, parsed));
    return { project, upgraded: project !== parsed || opened.upgraded };
  }

  /** `backupOriginal`: the first save after an in-memory upgrade keeps the file as it was.
   * `replaceOlderFormat`: the operator agreed to save over a file only older releases open (see `olderFormatFile`);
   * without it such a save is refused, so a file never becomes unopenable for 0.5.8 without the question.
   * Resolves to the backup kept of that older file, if one was made. */
  async save(projectPath: string, project: LinkProject, options: ProjectSaveOptions = {}): Promise<string | null> {
    assertProjectExtension(projectPath);
    return this.pendingSaves.enqueue(projectPath, project, options);
  }

  /**
   * Whether saving content of `schemaVersion` at `projectPath` would turn a file 0.5.8 and earlier open into one they cannot (the
   * rollback after a new release is installing 0.5.8 again), and the name its backup would get now. Null when the
   * content needs no newer version, nothing is at that path, or the file there is newer already.
   */
  async olderFormatFile(projectPath: string, schemaVersion: number): Promise<OlderFormatFile | null> {
    assertProjectExtension(projectPath);
    // Large lighting projects keep the old file automatically at the first v4 save.
    return this.withProjectFile(projectPath, async () => {
      const existing = await inspectProjectDestination(projectPath);
      if (schemaVersion >= 20 && schemaVersion <= latestSchemaVersion && existing && existing.version < schemaVersion) {
        return { backupName: basename(await freeBackupPath(projectPath)), pictureEffects: schemaVersion === 26 ? 'cards' : schemaVersion === 25 ? 'choreography' : schemaVersion === 24 ? 'phosphor' : schemaVersion === 23 ? 'combined' : schemaVersion === 22 ? 'camera' : schemaVersion === 21 ? 'expanded' : true };
      }
      return schemaVersion === 3 && existing && existing.version <= legacyReadableSchemaVersion
        ? { backupName: basename(await freeBackupPath(projectPath)) } : null;
    });
  }

  /** A copy outside any project file, e.g. a recovery copy: atomic, without upgrade backups. */
  async writeCopy(copyPath: string, project: LinkProject): Promise<void> {
    assertProjectExtension(copyPath);
    return this.withProjectFile(copyPath, async () => {
      const existing = await inspectProjectDestination(copyPath);
      if (project.schemaVersion >= 4) await verifyProjectSequences(project);
      const content = savedProjectChunks(parseLinkProject(project));
      await this.writeProject(copyPath, content, () => verifyProjectDestination(copyPath, existing));
    });
  }

  private async writeSavedProject(absolutePath: string, project: LinkProject, options: ProjectSaveOptions): Promise<string | null> {
    const content = savedProjectChunks(parseLinkProject(project));
    const existing = await inspectProjectDestination(absolutePath);
    // Checked here, in the write queue, against the file as it is now: a save never makes a 0.5.8 file unopenable unasked.
    const largeFormat = project.schemaVersion >= 4;
    if (largeFormat) await verifyProjectSequences(project);
    const upgradeEffects = project.schemaVersion >= 20 && project.schemaVersion <= latestSchemaVersion && existing && existing.version < project.schemaVersion;
    if (upgradeEffects && !options.replaceOlderFormat) throw new Error('首次保存新版工程前需要确认，请重新保存工程');
    const olderFormat = upgradeEffects || (existing && project.schemaVersion >= 5 && existing.version < project.schemaVersion) || existing && project.schemaVersion > legacyReadableSchemaVersion && existing.version <= (largeFormat ? 3 : legacyReadableSchemaVersion);
    if (olderFormat && !largeFormat && !options.replaceOlderFormat) throw new Error('这次没有保存：保存后 0.5.8 和更早的版本打不开这个工程，要先确认。请再保存一次，在提示里点“保存”');
    let kept = olderFormat ? await this.keepOlderFormat(absolutePath) : null;
    // The older-format backup is the file as it was; a second copy of it as .bak would add nothing.
    if (options.backupOriginal && !kept) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      try { await copyFile(absolutePath, `${absolutePath}.${stamp}.before-upgrade.bak`, constants.COPYFILE_EXCL); }
      // A file removed since it was opened has no original left to keep.
      catch (error) { if (!isErrorWithCode(error, 'ENOENT')) throw error; }
    }
    const checkLibrary = project.ma2MaterialLibrary?.version === 2 || project.rundown.some(item => item.lighting?.version === 2);
    const checkWorkflow = project.ma2ReadState?.formatVersion === 2 || !!project.ma2MaterialLibrary;
    if (checkLibrary || checkWorkflow) {
      const old = await readProjectValue(absolutePath).then(value => parseLinkProject(value), error => {
        if (isErrorWithCode(error, 'ENOENT')) return null;
        throw error;
      });
      if (old && checkLibrary) {
        if (project.ma2MaterialLibrary?.userLibrary?.version === 3 && old.ma2MaterialLibrary?.userLibrary?.version !== 3 && !kept) {
          kept = await this.keepOlderFormat(absolutePath);
        }
        if (old.ma2MaterialLibrary?.version !== 2 && !old.rundown.some(item => item.lighting?.version === 2)) {
          await keepMigrationCopy(absolutePath, '.before-lighting-library.bak');
        }
      }
      if (old && checkWorkflow && old.ma2ReadState?.formatVersion !== 2 && !old.ma2MaterialLibrary) {
        await keepMigrationCopy(absolutePath, '.before-ma2-workflow.bak');
      }
    }
    await this.writeProject(absolutePath, content, () => verifyProjectDestination(absolutePath, existing));
    return kept;
  }

  /** Copies the file as it is beside it, under a name that says older releases open it; an existing backup is never
   * replaced (the next number is used). Fails, and the save with it, when the copy cannot be made. */
  private async keepOlderFormat(projectPath: string): Promise<string> {
    for (let attempt = 0; attempt < MAX_OLDER_FORMAT_BACKUPS; attempt++) {
      const backup = await freeBackupPath(projectPath);
      try { await this.copyBackup(projectPath, backup, constants.COPYFILE_EXCL); return backup; }
      catch (error) {
        if (isErrorWithCode(error, 'EEXIST')) continue;
        throw new Error(`这次没有保存，原来的工程文件没有动：保存前要先把它另存一份旧版本能打开的备份，但没有存成。请检查工程文件夹能不能写入、磁盘有没有空间。原因：${error instanceof Error ? error.message : String(error)}`, { cause: error });
      }
    }
    throw new Error(`这次没有保存，原来的工程文件没有动：工程文件旁边已经有 ${MAX_OLDER_FORMAT_BACKUPS} 份旧版本备份，请先挪走一些再保存`);
  }

  async loadWaveformCache(projectPath: string, sha256: string): Promise<WaveformCacheEntry | null> {
    assertSha256(sha256);
    try {
      const path = waveformCachePath(projectPath, sha256);
      const cache = await readWaveformCacheFile(path);
      return { peaks: cache.peaks, sourceVerified: await waveformSourceVerified(waveformSourcePath(path), sha256, cache.bytes) };
    } catch (error) {
      if (isErrorWithCode(error, 'ENOENT')) return null;
      throw error;
    }
  }

  async portableWaveform(projectPath: string, sha256: string): Promise<WaveformCacheEntry | null> {
    assertSha256(sha256);
    const path = waveformCachePath(projectPath, sha256);
    for (const file of [path, waveformSourcePath(path)]) {
      await assertRealPathInside(dirname(resolve(projectPath)), file, '波形缓存指向工程文件夹之外，无法打包');
    }
    return this.loadWaveformCache(projectPath, sha256);
  }

  /** Only a caller that checked the decoded file against `sha256` may pass `sourceVerified: true`. */
  async saveWaveformCache(projectPath: string, sha256: string, peaks: number[], sourceVerified: boolean): Promise<void> {
    assertSha256(sha256);
    if (!waveformPeaksSchema.safeParse(peaks).success) {
      throw new Error(`波形峰值必须是 1 到 ${MAX_WAVEFORM_PEAKS} 个 -1 到 1 之间的有限数值`);
    }
    const path = waveformCachePath(projectPath, sha256);
    await assertRealPathInside(dirname(resolve(projectPath)), dirname(path), '保存波形缓存已拒绝：工程文件夹中的 cache/waveforms 经符号链接或目录联接指向工程文件夹之外');
    const content = `${JSON.stringify(peaks)}\n`;
    // The cache first: a stop between the two writes leaves it without a matching record, so unverified.
    await writeFileAtomically(path, content);
    if (sourceVerified) await writeFileAtomically(waveformSourcePath(path), `${JSON.stringify({ sourceSha256: sha256, peaksSha256: sha256Of(content) })}\n`);
  }

  /** The bytes of `<sha>.levels.bin` (waveform-levels.ts reads them), or null when there is none. */
  async loadWaveformLevels(projectPath: string, sha256: string): Promise<Buffer | null> {
    assertSha256(sha256);
    const path = waveformLevelsPath(projectPath, sha256);
    try {
      if ((await stat(path)).size > MAX_WAVEFORM_LEVELS_BYTES) throw new Error(`波形缓存超过 24 MB：${path}`);
      return await readFile(path);
    } catch (error) {
      if (isErrorWithCode(error, 'ENOENT')) return null;
      throw error;
    }
  }

  /** Only a caller that decoded a file checked against `sha256` saves levels; 0.5.8 never reads this file. */
  async saveWaveformLevels(projectPath: string, sha256: string, bytes: Uint8Array): Promise<void> {
    assertSha256(sha256);
    if (bytes.length > MAX_WAVEFORM_LEVELS_BYTES) throw new Error('波形缓存超过 24 MB，没有保存');
    const path = waveformLevelsPath(projectPath, sha256);
    await assertRealPathInside(dirname(resolve(projectPath)), dirname(path), '保存波形缓存已拒绝：工程文件夹中的 cache/waveforms 经符号链接或目录联接指向工程文件夹之外');
    await writeFileAtomically(path, bytes);
  }

  async inspectAssets(projectPath: string, project: LinkProject): Promise<LinkProjectAssetInspection> {
    const result: LinkProjectAssetInspection = { referenceAudio: {}, media: {} };
    for (const item of project.rundown) {
      if (!item.referenceAudio) continue;
      const audioPath = this.resolveReferenceAudio(projectPath, item.referenceAudio.relativePath);
      result.referenceAudio[item.id] = {
        audioAvailable: await pathExists(audioPath),
        waveformAvailable: await pathExists(waveformCachePath(projectPath, item.referenceAudio.sha256))
      };
    }
    result.media = await this.inspectMediaAssets(projectPath, project.mediaAssets);
    return result;
  }

  async inspectMediaAssets(projectPath: string, assets: Pick<LinkMediaAsset, 'id' | 'relativePath' | 'sha256' | 'name'>[], check: 'integrity' | 'availability' = 'integrity'): Promise<LinkProjectAssetInspection['media']> {
    const result: LinkProjectAssetInspection['media'] = {};
    // Bounded disk work. Never start thousands of reads or hash an entire Show
    // simply because the renderer mounted a material list.
    for (let offset = 0; offset < assets.length; offset += 4) {
      await Promise.all(assets.slice(offset, offset + 4).map(async asset => {
        const path = this.resolveMediaAsset(projectPath, asset.relativePath);
        const exists = await pathExists(path);
        if (exists && check === 'integrity' && !await this.verifiedMedia.verify(path, asset.sha256)) throw new Error(`素材文件校验失败：${asset.name}，请重新导入原文件`);
        result[asset.id] = { fileAvailable: exists };
      }));
    }
    return result;
  }

  async importReferenceAudio(
    projectPath: string,
    sourcePath: string,
    durationMs: number | null,
    startMs = 0,
    preserveP1Duration = false
  ): Promise<ImportedReferenceAudio> {
    assertProjectExtension(projectPath);
    if (!Number.isFinite(startMs) || startMs < 0) throw new Error('音频裁剪起点必须是非负毫秒数');
    if (durationMs !== null && (!Number.isInteger(durationMs) || durationMs <= 0)) {
      throw new Error('参考音频时长必须是正整数毫秒');
    }
    const extension = extname(sourcePath).toLowerCase();
    if (!REFERENCE_AUDIO_EXTENSIONS.has(extension) && !REFERENCE_AUDIO_CONTAINER_EXTENSIONS.has(extension)) {
      throw new Error(`不支持的参考音频格式：${extension || '无扩展名'}`);
    }
    await access(sourcePath, constants.R_OK);
    const sourceStat = await stat(sourcePath);
    if (!sourceStat.isFile() || sourceStat.size <= 0) throw new Error('参考音频必须是非空文件');

    const projectDirectory = dirname(resolve(projectPath));
    const assetsDirectory = join(projectDirectory, 'assets', 'reference-audio');
    await mkdir(assetsDirectory, { recursive: true });
    if (REFERENCE_AUDIO_CONTAINER_EXTENSIONS.has(extension) && startMs === 0 && !preserveP1Duration) {
      const audio = await this.referenceAudioCache.ensure(projectPath, sourcePath,
        () => this.importContainerAudio(assetsDirectory, projectDirectory, sourcePath, null, 0, false));
      return { ...audio, durationMs: durationMs === null ? audio.durationMs : Math.min(durationMs, audio.durationMs) };
    }
    if (durationMs === null || startMs > 0 || REFERENCE_AUDIO_CONTAINER_EXTENSIONS.has(extension)) {
      return this.importContainerAudio(assetsDirectory, projectDirectory, sourcePath, durationMs, startMs, preserveP1Duration);
    }

    const digest = await this.digest(sourcePath);
    const destination = join(assetsDirectory, `${digest}${extension}`);

    if (!(await pathExists(destination))) {
      const temporaryPath = join(assetsDirectory, `.${crypto.randomUUID()}.tmp`);
      await copyFile(sourcePath, temporaryPath, constants.COPYFILE_EXCL);
      try {
        await rename(temporaryPath, destination);
      } catch (error) {
        throw new Error(`导入参考音频失败；临时文件：${temporaryPath}`, { cause: error });
      }
    }

    const relativePath = relative(projectDirectory, destination).replaceAll('\\', '/');
    return {
      assetId: crypto.randomUUID(),
      relativePath,
      sha256: digest,
      durationMs
    };
  }

  private async importContainerAudio(
    assetsDirectory: string,
    projectDirectory: string,
    sourcePath: string,
    durationMs: number | null,
    startMs: number,
    preserveP1Duration: boolean
  ): Promise<ImportedReferenceAudio> {
    const temporaryPath = join(assetsDirectory, `.${crypto.randomUUID()}.tmp.wav`);
    try {
      await this.extractAudioTrack(sourcePath, temporaryPath, durationMs !== null && (startMs > 0 || preserveP1Duration) ? { startMs, durationMs, ...(preserveP1Duration ? { tailToleranceMs: 250 } : {}) } : undefined);
      const extractedStat = await stat(temporaryPath);
      if (!extractedStat.isFile() || extractedStat.size <= 0) throw new Error('提取结果为空');
      const decodedDurationMs = await readExtractedAudioDuration(temporaryPath);
      const digest = await this.digest(temporaryPath);
      const destination = join(assetsDirectory, `${digest}.wav`);
      if (await pathExists(destination)) await unlink(temporaryPath);
      else await rename(temporaryPath, destination);
      return {
        assetId: crypto.randomUUID(),
        relativePath: relative(projectDirectory, destination).replaceAll('\\', '/'),
        sha256: digest,
        durationMs: durationMs === null ? decodedDurationMs : Math.min(durationMs, decodedDurationMs)
      };
    } catch (error) {
      try {
        await unlink(temporaryPath);
      } catch (cleanupError) {
        if (!isErrorWithCode(cleanupError, 'ENOENT')) {
          throw new Error(`素材音轨导入失败且临时文件清理失败：${toMessage(error)}；清理失败：${toMessage(cleanupError)}`, {
            cause: new AggregateError([error, cleanupError])
          });
        }
      }
      if (error instanceof Error && error.message.includes('matches no streams')) throw new Error('素材不包含音频轨道', { cause: error });
      throw new Error(`素材里没有能解码的音轨：${sourcePath}：${toMessage(error)}`, { cause: error });
    }
  }

  async importMediaAsset(
    projectPath: string,
    sourcePath: string,
    metadata: Pick<LinkMediaAsset, 'name' | 'kind' | 'durationMs' | 'width' | 'height'>
  ): Promise<LinkMediaAsset> {
    assertProjectExtension(projectPath);
    const extension = extname(sourcePath).toLowerCase();
    if (!MEDIA_EXTENSIONS[metadata.kind].has(extension) &&
      !(metadata.kind === 'audio' && MEDIA_EXTENSIONS.video.has(extension))) {
      throw new Error(`不支持的${mediaKindLabel(metadata.kind)}格式：${extension || '无扩展名'}`);
    }
    await access(sourcePath, constants.R_OK);
    const sourceStat = await stat(sourcePath);
    if (!sourceStat.isFile() || sourceStat.size <= 0) throw new Error('媒体素材必须是非空文件');

    const digest = await this.digest(sourcePath);
    const projectDirectory = dirname(resolve(projectPath));
    const assetsDirectory = join(projectDirectory, 'assets', 'reference-media');
    const destination = join(assetsDirectory, `${digest}${extension}`);
    await mkdir(assetsDirectory, { recursive: true });
    await copyIntoProject(sourcePath, destination, assetsDirectory, '导入媒体素材', digest, this.digest);

    return linkMediaAssetSchema.parse({
      id: crypto.randomUUID(),
      name: metadata.name.trim(),
      kind: metadata.kind,
      relativePath: relative(projectDirectory, destination).replaceAll('\\', '/'),
      sha256: digest,
      byteLength: sourceStat.size,
      ...(metadata.durationMs !== undefined ? { durationMs: metadata.durationMs } : {}),
      ...(metadata.width !== undefined ? { width: metadata.width } : {}),
      ...(metadata.height !== undefined ? { height: metadata.height } : {})
    });
  }

  /** Relative paths of the given asset files that are absent from the project
   * folder. Only asset-folder files are checked, so this cannot probe others. */
  async findMissingAssetFiles(projectPath: string, files: readonly { relativePath: string }[]): Promise<string[]> {
    assertProjectExtension(projectPath);
    const paths = files.map(file => {
      const path = resolveProjectAsset(projectPath, file.relativePath, '工程素材');
      assertProjectAssetPath(file.relativePath);
      return { relativePath: file.relativePath, path };
    });
    const missing: string[] = [];
    for (const { relativePath, path } of paths) {
      if (!await pathExists(path)) missing.push(relativePath);
    }
    return missing;
  }

  /** Brings back files missing from the project folder from the same relative
   * path under sourceDirectory, for example the folder the .tblink was moved
   * out of. Only a file with the recorded SHA-256 is copied; nothing else is
   * searched for. A restored file's waveform cache comes along when the
   * source folder has one. The project document itself does not change. Only
   * files the software imports are restored, and symbolic links or junctions
   * may not lead out of either folder; one refused file refuses the whole request. */
  async relinkAssetFiles(projectPath: string, sourceDirectory: string, files: readonly { relativePath: string; sha256: string }[]): Promise<LinkProjectAssetRelinkResult> {
    assertProjectExtension(projectPath);
    if (!isAbsolute(sourceDirectory)) throw new Error('原工程文件夹必须是完整路径');
    const projectDirectory = dirname(resolve(projectPath)); const sourceFolder = resolve(sourceDirectory);
    const targets = files.map(file => {
      const destination = resolveProjectAsset(projectPath, file.relativePath, '工程素材');
      assertProjectAssetPath(file.relativePath);
      return { ...file, destination, source: resolveInsideFolder(sourceFolder, file.relativePath, '工程素材') };
    });
    const result: LinkProjectAssetRelinkResult = [];
    for (const { relativePath, sha256, destination, source } of targets) {
      if (await pathExists(destination)) { result.push({ relativePath, status: 'present' }); continue; }
      if (!await pathExists(source)) { result.push({ relativePath, status: 'not-found' }); continue; }
      await assertRealPathInside(sourceFolder, source, `找回素材已拒绝：所选文件夹中的 ${relativePath} 经符号链接或目录联接指向该文件夹之外`);
      if (await this.digest(source) !== sha256) { result.push({ relativePath, status: 'mismatch' }); continue; }
      // Checked before mkdir, so a linked assets folder does not get folders created through it either.
      await assertRealPathInside(projectDirectory, dirname(destination), `找回素材已拒绝：工程文件夹中 ${relativePath} 所在的文件夹经符号链接或目录联接指向工程文件夹之外`);
      // P1 follow preflight blocks on a missing waveform, so it moves with its audio.
      const waveform = join(sourceFolder, 'cache', 'waveforms', `${sha256}.json`); const waveformDestination = waveformCachePath(projectPath, sha256);
      let cache: { bytes: Buffer; source: Buffer | null } | null = null;
      if (await pathExists(waveform) && !await pathExists(waveformDestination)) {
        await assertRealPathInside(sourceFolder, waveform, `找回波形缓存已拒绝：所选文件夹中的 cache/waveforms/${sha256}.json 经符号链接或目录联接指向该文件夹之外`);
        await assertRealPathInside(projectDirectory, dirname(waveformDestination), '找回波形缓存已拒绝：工程文件夹中的 cache/waveforms 经符号链接或目录联接指向工程文件夹之外');
        const { bytes } = await readWaveformCacheFile(waveform);
        // The record of the checked source comes along when it still belongs to this cache; otherwise the
        // cache arrives unverified and is rebuilt once when its waveform is next shown.
        const source = waveformSourcePath(waveform);
        let sourceBytes: Buffer | null = null;
        if (await pathExists(source)) {
          await assertRealPathInside(sourceFolder, source, `找回波形缓存已拒绝：所选文件夹中的 cache/waveforms/${sha256}.source.json 经符号链接或目录联接指向该文件夹之外`);
          if (await waveformSourceVerified(source, sha256, bytes)) sourceBytes = await readFile(source);
        }
        cache = { bytes, source: sourceBytes };
      }
      await mkdir(dirname(destination), { recursive: true });
      await copyIntoProject(source, destination, dirname(destination), '找回素材', sha256, this.digest);
      // Copied byte for byte, the cache before its record, as saveWaveformCache writes them.
      if (cache) {
        await writeFileAtomically(waveformDestination, cache.bytes);
        if (cache.source) await writeFileAtomically(waveformSourcePath(waveformDestination), cache.source);
      }
      result.push({ relativePath, status: 'restored' });
    }
    return result;
  }

  resolveReferenceAudio(projectPath: string, relativePath: string): string {
    return resolveProjectAsset(projectPath, relativePath, '参考音频');
  }

  resolveMediaAsset(projectPath: string, relativePath: string): string {
    return resolveProjectAsset(projectPath, relativePath, '媒体素材');
  }
}

async function copyIntoProject(
  sourcePath: string,
  destination: string,
  assetsDirectory: string,
  operation: string,
  expectedSha256: string,
  digest: typeof hashFile
): Promise<void> {
  if (await pathExists(destination)) {
    if (await digest(destination) !== expectedSha256) throw new Error(`${operation}失败：工程里已有的素材和原文件不一致，请恢复原文件`);
    return;
  }
  const temporaryPath = join(assetsDirectory, `.${crypto.randomUUID()}.tmp`);
  await copyFile(sourcePath, temporaryPath, constants.COPYFILE_EXCL);
  try {
    if (await digest(temporaryPath) !== expectedSha256) throw new Error('复制出来的文件和原文件不一致，原文件可能正在被修改');
    await rename(temporaryPath, destination);
  } catch (error) {
    throw new Error(`${operation}失败；临时文件：${temporaryPath}`, { cause: error });
  }
}

function resolveProjectAsset(projectPath: string, relativePath: string, label: string): string {
  return resolveInsideFolder(dirname(resolve(projectPath)), relativePath, label);
}

function resolveInsideFolder(projectDirectory: string, relativePath: string, label: string): string {
  const resolved = resolve(projectDirectory, relativePath);
  const relativeResolved = relative(projectDirectory, resolved);
  if (
    relativeResolved === ''
    || relativeResolved === '..'
    || relativeResolved.startsWith(`..${sep}`)
    || isAbsolute(relativeResolved)
    || basename(resolved) === ''
  ) {
    throw new Error(`${label}路径必须位于工程目录内`);
  }
  return resolved;
}

function assertProjectAssetPath(relativePath: string): void {
  if (!isProjectAssetPath(relativePath)) throw new Error(`只能使用 assets/reference-audio 或 assets/reference-media 中的音视频和图片文件：${relativePath}`);
}

/** The one check for files the window names inside a project: asset-folder files with an imported
 * extension, inside the project folder as written and after following links. One refusal refuses all. */
export async function resolveProjectAssetFiles(projectPath: string, relativePaths: readonly string[]): Promise<string[]> {
  const paths = relativePaths.map(relativePath => {
    assertProjectAssetPath(relativePath);
    return resolveProjectAsset(projectPath, relativePath, '工程素材');
  });
  const folder = await realpath(dirname(resolve(projectPath)));
  for (const [index, path] of paths.entries()) {
    if (!isInsideFolder(folder, await realpathOfNearestExisting(path))) throw new Error(`工程素材 ${relativePaths[index]} 经符号链接或目录联接指向工程文件夹之外，已拒绝`);
  }
  return paths;
}

/** Follows symbolic links and junctions. A path that does not exist yet is
 * judged by its nearest existing parent, the folder it would be created in. */
export async function assertRealPathInside(folder: string, path: string, refusal: string): Promise<void> {
  const [realFolder, realPath] = await Promise.all([realpath(folder), realpathOfNearestExisting(path)]);
  if (!isInsideFolder(realFolder, realPath)) throw new Error(refusal);
}

function isInsideFolder(folder: string, path: string): boolean {
  const inside = relative(folder, path);
  return inside !== '..' && !inside.startsWith(`..${sep}`) && !isAbsolute(inside);
}

/** File size counts UTF-8 bytes. Only check the decoded length when a
 * project could exceed the runtime's single-string limit. */
export async function readProjectText(path: string, limit: number = bufferLimits.MAX_STRING_LENGTH): Promise<string> {
  const file = await open(path, 'r');
  try {
    if ((await file.stat()).size <= limit) return await file.readFile('utf8');
    let length = 0;
    const parts: string[] = [];
    for await (const chunk of file.createReadStream({ encoding: 'utf8', autoClose: false })) {
      const text = String(chunk);
      length += text.length;
      if (length > limit) throw new Error('工程太大，当前版本无法完整打开。原工程文件已保留。');
      parts.push(text);
    }
    return parts.join('');
  } finally {
    await file.close();
  }
}

async function realpathOfNearestExisting(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (!isErrorWithCode(error, 'ENOENT') || dirname(path) === path) throw error;
    return realpathOfNearestExisting(dirname(path));
  }
}

async function keepMigrationCopy(path: string, suffix: string): Promise<void> {
  try { await copyFile(path, path + suffix, constants.COPYFILE_EXCL); }
  catch (error) { if (!isErrorWithCode(error, 'EEXIST')) throw error; }
}

function* savedProjectChunks(project: LinkProject): Generator<string> {
  yield* stringifyChunked(project, { space: 2, highWaterMark: 128 * 1024 });
  yield '\n';
}

const PAGE_PROJECT_BYTES = 4 * 1024 * 1024;

async function checkWindowDocumentSize(file: import('node:fs/promises').FileHandle, size: number): Promise<void> {
  if (size <= bufferLimits.MAX_STRING_LENGTH) return;
  // ProjectDocumentService and initial playback still expect a contiguous string.
  let characters = 0;
  for await (const chunk of file.createReadStream({ start: 0, encoding: 'utf8', autoClose: false })) {
    characters += String(chunk).length;
    if (characters > bufferLimits.MAX_STRING_LENGTH) throw new Error('工程太大，当前版本无法完整打开。原工程文件已保留。');
  }
}

async function readProjectValue(path: string, metadataOnly = false): Promise<unknown> {
  const file = await open(path, 'r');
  try {
    if (metadataOnly && (await file.stat()).size >= PAGE_PROJECT_BYTES) return await indexProjectFile(file);
    return await parseChunked(file.createReadStream({ start: 0, autoClose: false, highWaterMark: 256 * 1024 }));
  } catch (error) {
    if (error instanceof SyntaxError) throw new SyntaxError(`工程文件格式不对，可能已损坏：${path}`, { cause: error });
    throw error;
  } finally {
    await file.close();
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch (error) {
    if (isErrorWithCode(error, 'ENOENT')) return false;
    throw error;
  }
}

/** `演出（旧版本可打开的备份）.tblink`, then `演出（旧版本可打开的备份 2）.tblink` and on, beside the project. */
async function freeBackupPath(projectPath: string): Promise<string> {
  const stem = basename(projectPath, extname(projectPath)), directory = dirname(projectPath), extension = extname(projectPath);
  for (let number = 1; number <= MAX_OLDER_FORMAT_BACKUPS; number++) {
    const candidate = join(directory, `${stem}（${OLDER_FORMAT_BACKUP}${number === 1 ? '' : ` ${number}`}）${extension}`);
    if (!await pathExists(candidate)) return candidate;
  }
  throw new Error(`这次没有保存，原来的工程文件没有动：工程文件旁边已经有 ${MAX_OLDER_FORMAT_BACKUPS} 份旧版本备份，请先挪走一些再保存`);
}

function assertProjectExtension(projectPath: string): void {
  if (extname(projectPath).toLowerCase() !== '.tblink') {
    throw new Error('工程文件必须使用 .tblink 扩展名');
  }
}

/** Same shape as saveWaveformCache writes; a file from elsewhere is checked before it is read whole. */
async function readWaveformCacheFile(path: string): Promise<{ peaks: number[]; bytes: Buffer }> {
  if ((await stat(path)).size > MAX_WAVEFORM_CACHE_BYTES) throw new Error(`波形缓存超过 16 MB：${path}`);
  const bytes = await readFile(path);
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch (error) {
    throw new Error(`波形缓存损坏：${path}`, { cause: error });
  }
  const parsed = waveformPeaksSchema.safeParse(value);
  if (!parsed.success) throw new Error(`波形缓存结构无效：${path}`);
  return { peaks: parsed.data, bytes };
}

/** True only when `<sha>.source.json` names this song and the cache bytes as they are now. A missing, damaged
 * or stale record makes the cache unverified (rebuilt once), never an error on the page. */
async function waveformSourceVerified(path: string, sha256: string, cacheBytes: Buffer): Promise<boolean> {
  let text: string;
  try {
    if ((await stat(path)).size > MAX_WAVEFORM_SOURCE_BYTES) return false;
    text = await readFile(path, 'utf8');
  } catch (error) {
    if (isErrorWithCode(error, 'ENOENT')) return false;
    throw error;
  }
  let value: unknown;
  // JSON.parse of a string only fails on damaged text, which counts as no record.
  try { value = JSON.parse(text); } catch { return false; }
  const parsed = waveformSourceFileSchema.safeParse(value);
  return parsed.success && parsed.data.sourceSha256 === sha256 && parsed.data.peaksSha256 === sha256Of(cacheBytes);
}

function waveformSourcePath(cachePath: string): string {
  return cachePath.replace(/\.json$/, '.source.json');
}

function sha256Of(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex');
}

function waveformCachePath(projectPath: string, sha256: string): string {
  return join(dirname(resolve(projectPath)), 'cache', 'waveforms', `${sha256}.json`);
}

/** The multi-level waveform (E10), beside the 0.5.8 cache and in a name 0.5.8 never opens. */
function waveformLevelsPath(projectPath: string, sha256: string): string {
  return join(dirname(resolve(projectPath)), 'cache', 'waveforms', `${sha256}.levels.bin`);
}

function assertSha256(value: string): void {
  if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('SHA-256 格式无效');
}

function mediaKindLabel(kind: LinkMediaKind): string {
  if (kind === 'audio') return '音频';
  if (kind === 'video') return '视频';
  return '图片';
}

function isErrorWithCode(error: unknown, code: string): error is Error & { code: string } {
  return error instanceof Error && 'code' in error && error.code === code;
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
