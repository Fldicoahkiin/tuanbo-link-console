import type { PixelMaterial, PixelTrack } from '@tb/schema';
import { pixelMaterialVideos } from '@tb/core/link';
import { linkDesktopViewModel, linkFileViewModel } from './link-desktop-view-model';
import { plainPixelMaterial, loadPixelImage, importPixelMaterial } from './pixel-materials';

export const lampFileTypes = '.tblamp,.png,.jpg,.jpeg,.webp,.bmp,.gif,.mp4,.m4v,.mov,.avi,.mkv,.webm';

export async function importLampSource(file: File, width: number, height: number): Promise<PixelMaterial> {
  if (!lampFileTypes.split(',').some(ext => file.name.toLowerCase().endsWith(ext))) throw new Error('请选择灯箱素材、图片或视频文件');
  const name = file.name.replace(/\.[^.]+$/, '');
  let material: PixelMaterial;
  if (/\.(png|jpe?g|bmp|webp)$/i.test(file.name)) {
    const image = await loadPixelImage(file);
    material = { ...plainPixelMaterial, color: '#000000', name, image };
  } else if (/\.tblamp$/i.test(file.name)) {
    material = await importPixelMaterial(file);
    if (pixelMaterialVideos(material).length) material = await linkDesktopViewModel.collectPixelVideoMaterial(linkFileViewModel.getPathForFile(file));
  } else {
    const path = linkFileViewModel.getPathForFile(file);
    const video = await linkDesktopViewModel.importPixelVideo({ path, width, height });
    material = { ...plainPixelMaterial, name, color: '#000000', durationMs: Math.round(video.frames * 1000 / 30), video };
  }
  const media = material.video ?? material.image;
  if (!media || /\.tblamp$/i.test(file.name)) return material;
  return { ...material, mediaRect: fitImportedMedia({ width, height }, media) };
}

export function fitImportedMedia(track: Pick<PixelTrack, 'width' | 'height'>, media: { width: number; height: number }) {
  const scale = Math.min(track.width / media.width, track.height / media.height);
  const width = media.width * scale, height = media.height * scale;
  return { x: (track.width - width) / 2, y: (track.height - height) / 2, width, height };
}
