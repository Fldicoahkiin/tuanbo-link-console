import { useEffect, useState } from 'react';
import type { LinkMediaAsset } from '@tb/schema';
import { AssetThumbnail } from './AssetThumbnail';
import { filmstripPages } from './filmstrip';

type Page = ReturnType<typeof filmstripPages>[number];
type Source = { projectPath: string; asset: LinkMediaAsset; playing: boolean };

// A single background reader. Scrolling away removes queued work before it crosses IPC.
const waiting = new Set<() => Promise<void>>();
let running = false;
function pump() {
  const next = waiting.values().next().value;
  if (running || !next) return;
  waiting.delete(next);
  running = true;
  void next().finally(() => { running = false; pump(); });
}

function Sheet({ asset, projectPath, page, playing }: Source & { page: Page }) {
  const { relativePath, sha256 } = asset;
  const { startMs, intervalMs } = page;
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    if (playing || url || error) return;
    let active = true;
    const load = async () => {
      try {
        const { linkDesktopViewModel } = await import('../view-models/link-desktop-view-model');
        if (!active) return;
        const result = await linkDesktopViewModel.ensureMediaThumbnailUrl({
          projectPath, relativePath, sha256, kind: 'video', strip: { startMs, intervalMs }
        });
        if (active) setUrl(result);
      } catch (reason) {
        if (active) setError(reason instanceof Error ? reason.message : String(reason));
      }
    };
    const timer = setTimeout(() => { waiting.add(load); pump(); }, 120);
    return () => { clearTimeout(timer); active = false; waiting.delete(load); };
  }, [projectPath, relativePath, sha256, intervalMs, startMs, playing, url, error]);
  const style = { left: page.left, width: page.width };
  if (error) return <i style={style} title={error}>缩略图不可用</i>;
  return url ? <img style={style} src={url} alt="" draggable={false} onError={() => setError('无法读取时间线缩略图')} /> : null;
}

export function TimelineFilmstrip(props: Source & { start: number; length: number; offset: number; scale: number; left: number; width: number }) {
  const { asset, projectPath, start, length, offset, scale, left, width } = props;
  const pages = asset.kind === 'video' ? filmstripPages(start, length, offset, scale, left, width) : [];
  return <i className="clip-filmstrip" aria-hidden="true">
    {(asset.kind === 'image' || pages.length === 0) && <AssetThumbnail asset={asset} projectPath={projectPath} />}
    {pages.map(page => <Sheet key={JSON.stringify([projectPath, asset.sha256, page.startMs, page.intervalMs])} page={page}
      asset={asset} projectPath={projectPath} playing={props.playing} />)}
  </i>;
}
