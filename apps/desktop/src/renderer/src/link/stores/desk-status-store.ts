import { includesPixelDesk } from '@tb/core/link';
import { create } from 'zustand';
import type { DeskStatus, DmxRequest } from '@tb/schema';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { useDocumentStore } from './document-store';
import { useIntegrationStore } from './integration-store';

type Version = { sessionId: string; revision: number };
export type DeskObservation = Version & {
  phase: 'idle' | 'checking' | 'checked' | 'opening' | 'stopping' | 'unknown';
  output: DeskStatus;
  pixel: string | undefined;
};
const idle: DeskStatus = { active: false, blackout: false, sent: 0, message: '离线预演', error: '' };
export const useDeskStatusStore = create<{ last: DeskObservation | null }>(() => ({ last: null }));

export function deskObservation(last: DeskObservation | null, document: Version, pixel: string | undefined) {
  if (!last) return null;
  if (last.output.active || last.phase === 'unknown' || last.phase === 'stopping') return last;
  if (last.sessionId !== document.sessionId) return null;
  if (last.phase === 'checked' && (last.revision !== document.revision || last.pixel !== pixel)) return null;
  return last;
}

export function deskPixelBasis(profile: import('@tb/schema').IntegrationProfile | null) {
  return includesPixelDesk ? JSON.stringify(profile?.pixelDestination) : undefined;
}

export function useDeskObservation() {
  const sessionId = useDocumentStore(s => s.sessionId);
  const revision = useDocumentStore(s => s.revision);
  const pixel = useIntegrationStore(s => deskPixelBasis(s.profile));
  return deskObservation(useDeskStatusStore(s => s.last), { sessionId, revision }, pixel);
}

export function deskSending(last: DeskObservation | null) {
  return !!last && (last.output.active || last.phase === 'opening' || last.phase === 'unknown' || last.phase === 'stopping');
}

export function invalidateDeskCheck() {
  const { last } = useDeskStatusStore.getState();
  if (last?.phase === 'checked') useDeskStatusStore.setState({ last: null });
}

// Polling and commands share one sequence. A late reply must never undo an emergency stop.
let command = 0;
let pending: number | null = null;
export async function observeDesk(req: Exclude<DmxRequest, { kind: 'monitor' }>) {
  const { sessionId, revision } = useDocumentStore.getState();
  const pixel = deskPixelBasis(useIntegrationStore.getState().profile);
  const prior = useDeskStatusStore.getState().last;
  if (req.kind === 'status' && (pending !== null || prior?.phase === 'stopping')) return;
  const ticket = ++command;
  pending = ticket;
  const output = prior?.output ?? idle;
  const publish = (phase: DeskObservation['phase'], result: DeskStatus) => {
    if (ticket === command) useDeskStatusStore.setState({ last: { sessionId, revision, pixel, phase, output: result } });
  };
  const stopping = req.kind === 'stop' && deskSending(prior);
  if (stopping) publish('stopping', output);
  if (req.kind === 'check' || req.kind === 'start') publish(req.kind === 'check' ? 'checking' : 'opening', idle);
  try {
    const result = await desktop.controlDesk(req);
    if (ticket !== command) return;
    if (req.kind === 'stop' && !stopping && !result.active) {
      if (prior?.phase === 'checking') publish('idle', idle);
      return;
    }
    if (req.kind === 'stop' && prior?.phase === 'unknown' && !result.active && !result.error) {
      publish('idle', { ...result, error: prior.output.error });
      return;
    }
    publish(req.kind === 'check' && !result.error && !result.active ? 'checked' : 'idle', result);
    if (result.error) return result.error;
  } catch (e) {
    if (ticket !== command) return;
    const message = e instanceof Error ? e.message : String(e);
    publish(req.kind === 'check' ? 'idle' : 'unknown', { ...output, error: message });
    throw e;
  } finally {
    if (pending === ticket) pending = null;
  }
}
