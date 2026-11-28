import { useState } from 'react';
import type { StagePoint } from '@tb/schema';

type Point = Pick<StagePoint, 'x' | 'y'>;

/** Keep the first click provisional until the operator completes the line. */
export function useStageLinePicker() {
  const [draft, setDraft] = useState<{ first?: Point } | null>(null);
  return {
    step: draft ? (draft.first ? 1 : 0) : null,
    first: draft?.first,
    toggle: () => setDraft(current => current ? null : {}),
    cancel: () => setDraft(null),
    take(point: Point, single: boolean, commit: (first: Point, last: Point | null) => void) {
      if (!draft) return;
      if (!single && !draft.first) {
        setDraft({ first: point });
        return;
      }
      commit(draft.first ?? point, single ? null : point);
      setDraft(null);
    },
  };
}
