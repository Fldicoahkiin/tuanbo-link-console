import type { LinkAction } from '@tb/schema';

type SwitchScene = Extract<LinkAction, { kind: 'obs.setProgramScene' }>;

export function sceneTransition(action: SwitchScene, name: string, durationMs = action.transition?.durationMs ?? 300): SwitchScene {
  if (name) return { ...action, transition: { ...action.transition, name, durationMs } };
  const remaining = { ...action };
  delete remaining.transition;
  return remaining;
}
