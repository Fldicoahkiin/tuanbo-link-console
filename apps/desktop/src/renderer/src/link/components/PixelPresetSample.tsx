import { useEffect, useRef, useState } from 'react';
import { Film, ImageOff } from 'lucide-react';
import { renderPixelFrame } from '@tb/core/link';
import type { PixelMaterial, PixelTrack } from '@tb/schema';
import { pixelAuditionLevelPercent } from '../view-models/pixel-materials';

const sample: PixelTrack = { width: 56, height: 16, cues: [] };

export function renderPresetSample(material: PixelMaterial, pixels: Uint8ClampedArray): void {
  const middle = Math.floor(material.durationMs / 2);
  const position = material.fadeInMs || material.fadeOutMs ? middle : Math.min(material.periodMs / 4, middle);
  // A still of a sound-reactive effect needs a signal, even with the player stopped.
  renderPixelFrame(sample, { ...material, id: 'sample', startMs: 0 }, position, pixels, undefined, 0, pixelAuditionLevelPercent / 100);
}

export function PresetSample({ material }: { material: PixelMaterial }): JSX.Element {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failure, setFailure] = useState<{ material: PixelMaterial; message: string } | null>(null);
  useEffect(() => {
    if (material.video || !canvas.current) return;
    try {
      const context = canvas.current.getContext('2d', { alpha: false });
      if (!context) throw new Error('无法打开预览画布');
      const image = context.createImageData(sample.width, sample.height);
      renderPresetSample(material, image.data);
      context.putImageData(image, 0, 0);
      setFailure(null);
    } catch (reason) {
      setFailure({ material, message: reason instanceof Error ? reason.message : String(reason) });
    }
  }, [material]);
  // Stored video metadata has no poster. The selected material's preview reads the video.
  if (material.video) return <Film size={16} strokeWidth={1.5} role="img" aria-label="视频素材" />;
  if (failure?.material === material) {
    return <span title={failure.message}><ImageOff size={16} strokeWidth={1.5} role="img" aria-label={'缩略图未能显示，' + failure.message} /></span>;
  }
  return <canvas ref={canvas} width={sample.width} height={sample.height} aria-hidden="true" />;
}
