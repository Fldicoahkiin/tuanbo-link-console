import { useEffect, useRef, useState } from 'react';
import { Button } from '../ui';

export function Ma3dStagePreview() {
  const [active, setActive] = useState(false);
  const [error, setError] = useState('');
  const picture = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (!active) return;
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = async (first: boolean) => {
      try {
        const frame = await window.tbLink.readMa3dStageFrame(first);
        if (closed || !picture.current) return;
        picture.current.src = frame;
        timer = setTimeout(() => void read(false), 100);
      } catch (cause) {
        if (!closed) {
          setError(cause instanceof Error ? cause.message : String(cause));
          setActive(false);
        }
      }
    };
    void read(true);
    return () => { closed = true; clearTimeout(timer); };
  }, [active]);
  return <div className="song-light-stage">
    <Button onClick={() => { setError(''); setActive(!active); }}>{active ? '关闭实时舞台' : '看 MA 3D 实时舞台'}</Button>
    {error && <p role="alert">{error}</p>}
    {active && <img ref={picture} alt="MA 3D 实时舞台" />}
  </div>;
}
