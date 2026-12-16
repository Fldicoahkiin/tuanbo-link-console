import { afterEach, expect, it } from 'vitest';
import { createDefaultIntegrationProfile } from '../view-models/local-integration-profile';
import { useIntegrationStore as devices } from './integration-store';

afterEach(() => { devices.setState(devices.getInitialState(), true); });

it.each(['webSocketUrl', 'executablePath'] as const)('换 OBS 的 %s 后不沿用断线前的画布', field => {
  const profile = createDefaultIntegrationProfile();
  const { setProfile, setObs, observeCanvas } = devices.getState();
  setProfile(profile);
  const connected = { ...devices.getState().obs, status: 'connected' as const };
  setObs(connected);
  observeCanvas(2160, 3840);
  setObs({ ...connected, status: 'disconnected' });
  observeCanvas(640, 360);
  setProfile({ ...profile, obs: { ...profile.obs } });
  expect(devices.getState().obsCanvas).toBeNull();
  expect(devices.getState().lastEditorCanvas).toEqual({ width: 2160, height: 3840 });
  const value = field === 'webSocketUrl' ? 'ws://127.0.0.1:5567' : 'C:/other/bin/64bit/obs64.exe';
  setProfile({ ...profile, obs: { ...profile.obs, [field]: value } });
  expect(devices.getState().lastEditorCanvas).toBeNull();
  setObs(connected);
  expect(devices.getState().obsCanvas).toBeNull();
  observeCanvas(1440, 2560);
  expect(devices.getState().obsCanvas).toEqual({ width: 1440, height: 2560 });
});
