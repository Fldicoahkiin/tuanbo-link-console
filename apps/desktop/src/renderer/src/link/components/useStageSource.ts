import { useEffect, useState } from 'react';
import type { LinkMediaAsset } from '@tb/schema';
import { linkDesktopViewModel } from '../view-models/link-desktop-view-model';

// Reuse the same preview after each cut and when returning from the live OBS view.
const proxyRequired = new Set<string>();

export function useStageSource({ kind, relativePath, sha256, name }: LinkMediaAsset, projectPath: string, onPlaybackError: (message: string | null) => void) {
  const [url, setUrl] = useState<string | null>(null);
  const [proxy, setProxy] = useState(() => proxyRequired.has(sha256));
  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    const source = proxy
      ? linkDesktopViewModel.ensureMediaPreviewUrl({ projectPath, relativePath, sha256, kind })
      : linkDesktopViewModel.resolveMediaAssetUrl({ projectPath, relativePath });
    void source
      .then((value) => { if (!cancelled) setUrl(value); })
      .catch((error: unknown) => { if (!cancelled) onPlaybackError(error instanceof Error ? error.message : String(error)); });
    return () => { cancelled = true; };
  }, [kind, relativePath, sha256, onPlaybackError, projectPath, proxy]);
  const unavailable = () => {
    if (proxy) { onPlaybackError('预览副本无法显示视频画面，请检查素材：' + name); return; }
    proxyRequired.add(sha256);
    onPlaybackError('正在为这段视频生成预览副本：' + name);
    setProxy(true);
  };
  return { url, proxy, unavailable };
}
