import { useEffect, useState } from 'react';
import { Download, WandSparkles } from 'lucide-react';
import type { LightingModelStatus } from '@tb/schema';
import { Button, Notice } from '../ui';

export function StageModelControl({
  generating,
  disabled,
  generate,
}: {
  generating: boolean;
  disabled: boolean;
  generate: () => void;
}) {
  const [status, setStatus] = useState<LightingModelStatus | null>(null),
    [error, setError] = useState('');
  const preparing = status?.state === 'preparing';
  useEffect(() => {
    let current = true;
    let timer: number | undefined;
    const read = async () => {
      try {
        const next = await window.tbLink.getLightingModelStatus();
        if (!current) return;
        setStatus(next);
        if (next.state === 'preparing') timer = window.setTimeout(() => void read(), 1500);
      } catch (cause) {
        if (current) setError(String(cause));
      }
    };
    void read();
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [preparing]);
  const prepare = async () => {
    setError('');
    setStatus((old) => old && { ...old, state: 'preparing' });
    try {
      setStatus(await window.tbLink.prepareLightingModel());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setStatus((old) => old && { ...old, state: 'missing' });
    }
  };
  if (status?.state === 'ready')
    return (
      <Button variant="primary" icon={WandSparkles} disabled={generating || disabled} onClick={generate}>
        {generating ? '正在本机生成…' : '生成编排'}
      </Button>
    );
  if (!status && !error)
    return (
      <Button variant="secondary" disabled>
        正在检查本机模型…
      </Button>
    );
  return (
    <div className="stage-work">
      {status?.state === 'preparing' ? (
        <p>
          正在准备 {status.name} · {Math.floor((status.receivedBytes * 100) / status.totalBytes)}%
        </p>
      ) : (
        status?.state === 'missing' && (
          <>
            <p>首次用文字编灯需在本机准备 {status.name} 模型。可继续用下方的动作表编排。</p>
            <Button variant="secondary" icon={Download} onClick={() => void prepare()}>
              下载本机模型（{(status.totalBytes / 1e9).toFixed(2)} GB）
            </Button>
          </>
        )
      )}
      {error && <Notice tone="error">{error}</Notice>}
    </div>
  );
}
