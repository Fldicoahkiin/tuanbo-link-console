import { pixelMaterialVideos, pixelVideoRelativePath } from './pixel-track';
import type { LinkMediaKind, LinkProject } from '@tb/schema';

/** A file the project keeps inside its own folder, addressed by a path relative to the .tblink. */
export type ProjectAssetFile = { relativePath: string; sha256: string; label: string };

/** Local files only. The suffix selects a reader. Import must still decode a
 * sample before the file can enter an editor project. */
const audioTypes = {
  '.aac': 'audio/aac', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.aif': 'audio/aiff', '.aiff': 'audio/aiff',
  '.aifc': 'audio/aiff', '.opus': 'audio/ogg', '.oga': 'audio/ogg', '.wma': 'audio/x-ms-wma',
  '.ac3': 'audio/ac3', '.eac3': 'audio/eac3', '.mka': 'audio/x-matroska', '.mp2': 'audio/mpeg',
  '.ape': 'audio/x-ape', '.caf': 'audio/x-caf', '.wv': 'audio/x-wavpack', '.m4b': 'audio/mp4',
  '.amr': 'audio/amr', '.au': 'audio/basic', '.weba': 'audio/webm'
};
const videoTypes = {
  '.avi': 'video/x-msvideo', '.m4v': 'video/mp4', '.mkv': 'video/x-matroska', '.mov': 'video/quicktime',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.ts': 'video/mp2t', '.mxf': 'application/mxf',
  '.flv': 'video/x-flv', '.f4v': 'video/mp4', '.m2ts': 'video/mp2t', '.mts': 'video/mp2t',
  '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg', '.vob': 'video/mpeg', '.wmv': 'video/x-ms-wmv',
  '.asf': 'video/x-ms-asf', '.ogv': 'video/ogg', '.3gp': 'video/3gpp', '.3g2': 'video/3gpp2',
  '.m2t': 'video/mp2t', '.divx': 'video/x-msvideo', '.mpe': 'video/mpeg', '.mod': 'video/mpeg', '.tod': 'video/mp2t'
};
const obsImages = {
  '.bmp': 'image/bmp', '.gif': 'image/gif', '.jpeg': 'image/jpeg', '.jpg': 'image/jpeg',
  '.png': 'image/png', '.webp': 'image/webp', '.tga': 'image/x-tga', '.psd': 'image/vnd.adobe.photoshop', '.jxr': 'image/jxr'
};
const imageTypes = { ...obsImages, '.tif': 'image/tiff', '.tiff': 'image/tiff', '.jfif': 'image/jpeg', '.avif': 'image/avif' };
const mimeTypes = new Map(Object.entries({ ...audioTypes, ...videoTypes, ...imageTypes }));
export function projectAssetMimeType(extension: string): string {
  return mimeTypes.get(extension.toLowerCase()) ?? 'application/octet-stream';
}

export const REFERENCE_AUDIO_EXTENSIONS: ReadonlySet<string> = new Set(Object.keys(audioTypes));
export const OBS_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(Object.keys(obsImages));
export const MEDIA_EXTENSIONS: Readonly<Record<LinkMediaKind, ReadonlySet<string>>> = {
  audio: REFERENCE_AUDIO_EXTENSIONS,
  video: new Set(Object.keys(videoTypes)),
  image: new Set(Object.keys(imageTypes))
};

export function mediaKindForPath(path: string): LinkMediaKind {
  const extension = /\.[^./\\]+$/.exec(path)?.[0].toLowerCase();
  for (const kind of ['video', 'audio', 'image'] as const) {
    if (extension && MEDIA_EXTENSIONS[kind].has(extension)) return kind;
  }
  throw new Error('无法识别素材格式，请选择本地视频、图片或音频文件');
}

export function mediaAccept(kind: LinkMediaKind | 'all' | 'timed'): string {
  const kinds: LinkMediaKind[] = kind === 'all' ? ['video', 'audio', 'image'] : kind === 'timed' ? ['video', 'audio'] : [kind];
  return kinds.flatMap(type => [...MEDIA_EXTENSIONS[type]]).join(',');
}

const ASSET_FOLDER_EXTENSIONS = new Map<string, ReadonlySet<string>>([
  ['pixel-video', new Set(['.rgb'])],
  ['reference-audio', REFERENCE_AUDIO_EXTENSIONS],
  ['reference-media', new Set(Object.values(MEDIA_EXTENSIONS).flatMap(extensions => [...extensions]))]
]);

/** A file the software keeps in a project's own asset folders: `assets/reference-audio/<file>`
 * or `assets/reference-media/<file>` with an extension it imports. Only these are checked and restored. */
export function isProjectAssetPath(relativePath: string): boolean {
  const [root, folder, name, ...deeper] = relativePath.split('/');
  const extensions = folder === undefined ? undefined : ASSET_FOLDER_EXTENSIONS.get(folder);
  if (root !== 'assets' || !extensions || name === undefined || deeper.length > 0 || name.includes('\\')) return false;
  const dot = name.lastIndexOf('.');
  return dot > 0 && extensions.has(name.slice(dot).toLowerCase());
}

/** Every file a project references, once per relative path, whatever the path:
 * song audio, the sources behind an edited song, and imported media. */
export function projectFileReferences(project: LinkProject, options?: { requireMatchingDigests: true }): ProjectAssetFile[] {
  const files = new Map<string, ProjectAssetFile>();
  const add = (file: { relativePath: string; sha256: string }, label: string): void => {
    const existing = files.get(file.relativePath);
    if (!existing) files.set(file.relativePath, { relativePath: file.relativePath, sha256: file.sha256, label });
    else if (options?.requireMatchingDigests && existing.sha256 !== file.sha256) {
      throw new Error(`「${existing.label}」与「${label}」使用同一位置，但文件内容不同。请重新导入素材。`);
    }
  };
  for (const item of project.rundown) {
    const audio = item.referenceAudio;
    if (!audio) continue;
    add(audio, `歌曲音频 · ${item.title}`);
    if (!audio.timeline) continue;
    add(audio.timeline.source, `编辑前音频 · ${item.title}`);
    for (const track of audio.timeline.tracks ?? []) add(track.source, `音轨「${track.title}」 · ${item.title}`);
  }
  for (const asset of project.mediaAssets) add(asset, `${MEDIA_KIND_LABELS[asset.kind]} · ${asset.name}`);
  return [...files.values()];
}

/** The referenced files kept in the asset folders; paths of hand-written projects are left out. */
export function projectAssetFiles(project: LinkProject): ProjectAssetFile[] {
  const files = projectFileReferences(project).filter(file => isProjectAssetPath(file.relativePath));
  const videos = new Map<string, ProjectAssetFile>();
  for (const item of project.rundown) for (const cue of item.pixelTrack?.cues ?? []) {
    for (const video of pixelMaterialVideos(cue)) videos.set(video.sha256, { relativePath: pixelVideoRelativePath(video), sha256: video.sha256, label: video.name });
  }
  return [...files, ...videos.values()];
}

const MEDIA_KIND_LABELS: Record<LinkMediaKind, string> = { audio: '音频素材', video: '视频素材', image: '图片素材' };
