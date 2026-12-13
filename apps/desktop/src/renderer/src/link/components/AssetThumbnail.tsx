import { useEffect, useState } from 'react';
import type { LinkMediaAsset } from '@tb/schema';
import { FileImage, Film } from 'lucide-react';
import { watchFilmstrip } from './filmstrip-reader';

// The same source often appears in the library and in several visible clips at once.
const pending = new Map<string, Promise<string>>();
function thumbnail(projectPath: string, asset: Pick<LinkMediaAsset, 'relativePath' | 'sha256' | 'kind'>) {
  const key = JSON.stringify([projectPath, asset.relativePath, asset.sha256]);
  let request = pending.get(key);
  if (!request) {
    request = import('../view-models/link-desktop-view-model').then(({ linkDesktopViewModel }) =>
      linkDesktopViewModel.ensureMediaThumbnailUrl({ projectPath, relativePath: asset.relativePath, sha256: asset.sha256, kind: asset.kind }))
      .finally(() => pending.delete(key));
    pending.set(key, request);
  }
  return request;
}

export function AssetThumbnail({ asset, projectPath, timeline = false }: { asset: LinkMediaAsset; projectPath: string; timeline?: boolean }): JSX.Element {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    setUrl(null); setError(null);
    const read = () => thumbnail(projectPath, { relativePath: asset.relativePath, sha256: asset.sha256, kind: asset.kind });
    if (timeline) {
      const key = JSON.stringify([projectPath, asset.relativePath, asset.sha256]);
      return watchFilmstrip(key, read, { ready: setUrl, failed: setError });
    }
    void read()
      .then((value) => { if (!cancelled) setUrl(value); })
      .catch((reason: unknown) => { if (!cancelled) setError(reason instanceof Error ? reason.message : String(reason)); });
    return () => { cancelled = true; };
  }, [asset.kind, asset.relativePath, asset.sha256, projectPath, timeline]);
  if (error) return <span className="media-thumbnail failed" aria-label={`缩略图生成失败：${error}`} title={error}><FileImage /><small>失败</small></span>;
  if (!url) return <span className="media-thumbnail icon" title="正在生成缩略图"><Film /></span>;
  return <span className="media-thumbnail">
    <img src={url} alt={asset.name} onError={() => setError(`无法显示素材缩略图：${asset.name}`)} />
  </span>;
}
