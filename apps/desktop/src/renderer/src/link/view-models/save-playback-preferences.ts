import type { IntegrationProfile } from '@tb/schema';
import { useIntegrationStore } from '../stores/integration-store';
import { linkDesktopViewModel } from './link-desktop-view-model';
import { createDefaultIntegrationProfile } from './local-integration-profile';

let saving = Promise.resolve();

/** Home and Settings can submit in quick succession. Merge into the last confirmed local profile. */
export function savePlaybackPreferences(patch: Partial<NonNullable<IntegrationProfile['internalPlayer']>>): Promise<void> {
  const write = async (): Promise<void> => {
    const state = useIntegrationStore.getState();
    if (!state.initialized || !state.securityAvailable || state.error !== null) throw new Error('本机设置暂时不可用');
    const profile = state.profile ?? createDefaultIntegrationProfile();
    const next = { ...profile, updatedAt: new Date().toISOString(), internalPlayer: {
      audioOutputDeviceId: 'default', mtcOutputPortProfileId: null, ...profile.internalPlayer, ...patch
    } };
    await linkDesktopViewModel.saveIntegrationProfile({ profile: next });
    state.setProfile(next);
  };
  saving = saving.then(write, write);
  return saving;
}
