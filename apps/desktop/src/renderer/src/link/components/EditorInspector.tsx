import type { ReactNode } from 'react';
import { Button } from '../ui';

export function InspectorPanel({ title, backLabel, onBack, children }: {
  title: string;
  backLabel: string;
  onBack: (() => void) | undefined;
  children: ReactNode;
}): JSX.Element {
  return <aside className="cue-inspector panel" aria-label={title}>
    <div className="panel-title"><span>{title}</span>
      {onBack ? <Button variant="ghost" size="sm" onClick={onBack}>{backLabel}</Button> : null}
    </div>
    {children}
  </aside>;
}
