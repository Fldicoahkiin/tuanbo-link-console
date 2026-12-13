import { useEffect, useState } from 'react';
import type { LinkMediaAsset } from '@tb/schema';
import { AssetThumbnail } from './AssetThumbnail';
import { filmstripPages } from './filmstrip';
import { watchFilmstrip } from './filmstrip-reader';

type Page = ReturnType<typeof filmstripPages>[number];
type Source = { projectPath: string; asset: LinkMediaAsset; playing: boolean };

function Sheet({ asset, projectPath, page, playing, sheetKey }: Source & { page: Page; sheetKey: string }) {
  const { relativePath, sha256 } = asset;
  const { startMs, intervalMs } = page;
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const paused = playing && !url;
  useEffect(() => {
    if (error) return;
    return watchFilmstrip(sheetKey, async signal => {
      const { linkDesktopViewModel } = await import('../view-models/link-desktop-view-model');
      signal.throwIfAborted();
      return linkDesktopViewModel.ensureMediaThumbnailUrl({
        projectPath, relativePath, sha256, kind: 'video', strip: { startMs, intervalMs }
      });
    }, { ready: setUrl, failed: setError }, paused);
  }, [sheetKey, projectPath, relativePath, sha256, intervalMs, startMs, paused, error]);
  const style = { left: page.left, width: page.width };
  if (error) return <i style={style} title={error}>缩略图不可用</i>;
  return url ? <img style={style} src={url} alt="" draggable={false} onError={() => setError('无法读取时间线缩略图')} /> : null;
}

export function TimelineFilmstrip(props: Source & { start: number; length: number; offset: number; scale: number; left: number; width: number }) {
  const { asset, projectPath, start, length, offset, scale, left, width } = props;
  if (width <= 0 || scale <= 0 || (start + length) * scale <= left * 1000 || start * scale >= (left + width) * 1000) return null;
  const pages = asset.kind === 'video' ? filmstripPages(start, length, offset, scale, left, width) : [];
  return <i className="clip-filmstrip" aria-hidden="true">
    {(asset.kind === 'image' || pages.length === 0) && <AssetThumbnail asset={asset} projectPath={projectPath} timeline />}
    {pages.map(page => {
      const key = JSON.stringify([projectPath, asset.relativePath, asset.sha256, page.startMs, page.intervalMs]);
      return <Sheet key={key} sheetKey={key} page={page} asset={asset} projectPath={projectPath} playing={props.playing} />;
    })}
  </i>;
}
