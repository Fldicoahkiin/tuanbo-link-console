import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import ffmpegPath from 'ffmpeg-static';
import { expect, it } from 'vitest';
import { EditorMediaImport } from './editor-media-import';
import { LinkProjectService } from './link-project-service';
import { MediaPreviewService } from './media-preview-service';

it('真实带字幕的视频、静音视频、音频和透明图片导入后可以预览，损坏文件不能混入', async () => {
  if (!ffmpegPath) throw new Error('测试缺少 FFmpeg');
  const directory = await mkdtemp(join(tmpdir(), 'tblink-media-'));
  const projects = new LinkProjectService();
  const importer = new EditorMediaImport(projects);
  const preview = new MediaPreviewService(projects);
  const projectPath = join(directory, '测试.tblink');
  const encode = (...args: string[]) => promisify(execFile)(ffmpegPath!, ['-loglevel', 'error', ...args], { cwd: directory, windowsHide: true });
  const load = (name: string, kind: 'video' | 'audio' | 'image') => importer.importAsset({ projectPath, sourcePath: join(directory, name), name, kind });
  try {
    const frames = ['-f', 'lavfi', '-i', 'testsrc2=s=96x54:d=0.5:r=25'];
    await writeFile(join(directory, 'test.srt'), '1\n00:00:00,000 --> 00:00:00,450\nTest\n');
    await encode(...frames, '-f', 'lavfi', '-i', 'anullsrc=r=48000:d=0.5', '-i', 'test.srt', '-c:s', 'srt', '-c:v', 'libx264', '字幕.mkv');
    const movie = await load('字幕.mkv', 'video');
    expect(movie).toMatchObject({ kind: 'video', width: 96, height: 54 });
    await preview.ensureVideoPreview(projectPath, movie.relativePath, movie.sha256);
    await encode('-f', 'lavfi', '-i', 'anullsrc=r=48000:d=0.5', '纯音频.mp4');
    expect(await load('纯音频.mp4', 'video')).toMatchObject({ kind: 'audio', durationMs: 500 });
    await encode(...frames, '-c:v', 'mpeg2video', '转播.ts');
    const transport = await load('转播.ts', 'video');
    await preview.ensureObsSeekVideo(projectPath, transport.relativePath, transport.sha256, 'software');
    await expect(importer.importSong(projectPath, join(directory, transport.relativePath))).rejects.toThrow('素材不包含音频轨道');
    await encode('-f', 'lavfi', '-i', 'anullsrc=r=48000:d=0.5', '声音.aiff');
    expect((await load('声音.aiff', 'audio')).durationMs).toBe(500);
    expect((await importer.importSong(projectPath, join(directory, '声音.aiff'))).durationMs).toBe(500);
    await encode('-f', 'lavfi', '-i', 'color=red@0.5:s=32x32,format=rgba', '-frames:v', '1', '叠加.tga');
    const image = await load('叠加.tga', 'image');
    expect(image.relativePath).toMatch(/\.png$/);
    const png = await readFile(join(directory, image.relativePath));
    expect(png[25]).toBe(6); // PNG RGBA
    await writeFile(join(directory, '损坏.ts'), 'not a video');
    await expect(load('损坏.ts', 'video')).rejects.toThrow();
    await expect(load('转播.ts', 'image')).rejects.toThrow('文件类型');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 20000);
