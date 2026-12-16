import { expect, it } from 'vitest';
import { createEmptyLinkProject, parseLinkProject } from '@tb/schema';
import { encodeMidiAction } from '@tb/core/link';
import { midiConnectionTargets } from './connection-targets';
import { createDefaultIntegrationProfile } from './local-integration-profile';
import { VJ_MIDI_OUTPUT, vjMidiNote } from './vj-midi';

it('每个片段使用自己的编号和短音符，只在工程编排了触发点时要求 VJ 端口', () => {
  const action = vjMidiNote(16, 0, '  开场  ');
  expect(action).toMatchObject({ label: 'VJ · 开场', durationMs: 100, portProfileId: VJ_MIDI_OUTPUT });
  expect(encodeMidiAction(action)).toEqual([0x9f, 0, 127]);
  expect(vjMidiNote(16, 0, '').id).not.toBe(action.id);
  const profile = createDefaultIntegrationProfile();
  profile.midiPortProfiles.push({ id: VJ_MIDI_OUTPUT, direction: 'output', portName: 'VJ loop' });
  const empty = createEmptyLinkProject('节目');
  const project = parseLinkProject({ ...empty, rundown: [{ id: 'song', title: '开场',
    cues: [{ id: 'cue', name: action.label, timecode: { hours: 0, minutes: 0, seconds: 1, frames: 0 }, actions: [action] }] }] });
  expect(midiConnectionTargets(profile, empty).find(port => port.id === VJ_MIDI_OUTPUT)?.required).toBe(false);
  expect(midiConnectionTargets(null, project).find(port => port.id === VJ_MIDI_OUTPUT)?.required).toBe(true);
  expect(JSON.stringify(project)).not.toContain('VJ loop');
});

it.each([[0, 60], [17, 60], [1.2, 60], [1, -1], [1, 128], [1, Number.NaN]])('拒绝无效音符映射 %s / %s', (channel, note) => {
  expect(() => vjMidiNote(channel, note, '')).toThrow();
});
