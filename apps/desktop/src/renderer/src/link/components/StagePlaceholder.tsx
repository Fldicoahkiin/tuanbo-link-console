import { MonitorPlay } from 'lucide-react';
import type { LinkMediaAsset } from '@tb/schema';

export function StagePlaceholder(props: { itemTitle: string | null; selectedAsset: LinkMediaAsset | null }): JSX.Element {
  return <div className="stage-placeholder"><div className="stage-safe-frame"><MonitorPlay /><strong>{props.itemTitle ?? '还没选择节目'}</strong><span>{props.selectedAsset ? '把素材拖到参考素材轨道上，播放头经过片段时就会显示' : '把本地素材或 OBS 采集画面拖到这里'}</span></div></div>;
}
