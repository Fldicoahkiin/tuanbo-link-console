import { useEffect, useRef, useState } from 'react';
import { Film, ImageOff } from 'lucide-react';
import { pixelMaterialVideos, renderPixelFrame } from '@tb/core/link';
import type { PixelMaterial, PixelTrack } from '@tb/schema';
import { useDisplayPreferences } from '../stores/display-preferences-store';
import { pixelAuditionLevelPercent } from '../view-models/pixel-materials';

const sample: PixelTrack = { width: 56, height: 16, cues: [] };

export function renderPresetSample(material: PixelMaterial, pixels: Uint8ClampedArray): void {
  const middle = Math.floor(material.durationMs / 2);
  const position = material.fadeInMs || material.fadeOutMs ? middle : Math.min(material.periodMs / 4, middle);
  // A still of a sound-reactive effect needs a signal, even with the player stopped.
  renderPixelFrame(sample, { ...material, targetGroup: undefined, id: 'sample', startMs: 0 }, position, pixels, undefined, 0, pixelAuditionLevelPercent / 100);
}

export function PresetSample({ material }: { material: PixelMaterial }): JSX.Element {
  const lowPower = useDisplayPreferences(state => state.lowPower);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failure, setFailure] = useState<{ material: PixelMaterial; message: string } | null>(null);
  const hasVideo = pixelMaterialVideos(material).length > 0;
  useEffect(() => {
    if (hasVideo || !canvas.current) return;
    try {
      const context = canvas.current.getContext('2d', { alpha: false });
      if (!context) throw new Error('无法打开预览画布');
      const image = context.createImageData(sample.width, sample.height);
      renderPresetSample(material, image.data);
      context.putImageData(image, 0, 0);
      setFailure(null);
      const button = canvas.current.closest('button');
      if (!button || lowPower || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const cue = { ...material, targetGroup: undefined, id: 'sample', startMs: 0 };
      let timer: ReturnType<typeof setInterval> | undefined;
      const stop = () => {
        clearInterval(timer); timer = undefined;
        renderPresetSample(material, image.data); context.putImageData(image, 0, 0);
      };
      const start = () => {
        if (timer !== undefined) return;
        const at = performance.now();
        timer = setInterval(() => {
          try {
            renderPixelFrame(sample, cue, (performance.now() - at) % cue.durationMs, image.data, undefined, 0, pixelAuditionLevelPercent / 100);
            context.putImageData(image, 0, 0);
          } catch (reason) {
            clearInterval(timer); timer = undefined;
            setFailure({ material, message: reason instanceof Error ? reason.message : String(reason) });
          }
        }, 100);
      };
      button.addEventListener('pointerenter', start); button.addEventListener('pointerleave', stop);
      button.addEventListener('focus', start); button.addEventListener('blur', stop);
      return () => {
        clearInterval(timer); button.removeEventListener('pointerenter', start); button.removeEventListener('pointerleave', stop);
        button.removeEventListener('focus', start); button.removeEventListener('blur', stop);
      };
    } catch (reason) {
      setFailure({ material, message: reason instanceof Error ? reason.message : String(reason) });
    }
  }, [material, lowPower, hasVideo]);
  // Stored video metadata has no poster. The selected material's preview reads the video.
  if (hasVideo) return <Film size={16} strokeWidth={1.5} role="img" aria-label="视频素材" />;
  if (failure?.material === material) {
    return <span title={failure.message}><ImageOff size={16} strokeWidth={1.5} role="img" aria-label={'缩略图未能显示，' + failure.message} /></span>;
  }
  return <canvas ref={canvas} width={sample.width} height={sample.height} aria-hidden="true" />;
}
