import type { IntegrationProfile, LinkProject } from '@tb/schema';
import { collectCueMidiOutputProfileIds } from '@tb/core/link';
import { projectOutputsMtc } from './internal-audio-engine';
import { VJ_MIDI_OUTPUT } from './vj-midi';

export type MidiConnectionTarget = { id: string; name: string; direction: 'input' | 'output'; required: boolean };

/** Native playback owns every output port; inputs still use the Web MIDI monitor. */
export function usesNativeMidiOutput(project: LinkProject | null, direction: 'input' | 'output'): boolean {
  return direction === 'output' && (!project || project.playbackSource === 'internal');
}

/** Every configured port and every port referenced by the show must remain visible. */
export function midiConnectionTargets(profile: IntegrationProfile | null, project: LinkProject | null): MidiConnectionTarget[] {
  const internal = project?.playbackSource === 'internal';
  const targets = new Map<string, MidiConnectionTarget>();
  const add = (id: string, name: string, direction: 'input' | 'output', required: boolean): void => {
    const previous = targets.get(id);
    targets.set(id, { id, name: previous ? `${previous.name} / ${name}` : name, direction, required: required || previous?.required === true });
  };
  add(profile?.p1.mtcInputPortProfileId ?? 'p1-mtc', 'P1 时间码输入', 'input', Boolean(project && !internal));
  add(profile?.p1.controlOutputPortProfileId ?? 'p1-output', 'P1 控制输出', 'output', false);
  add(profile?.internalPlayer?.mtcOutputPortProfileId ?? 'internal-mtc-output', '灯光时间码输出', 'output', projectOutputsMtc(project));
  add(profile?.internalPlayer?.controlInputPortProfileId ?? 'internal-control-input', '播放控制输入', 'input', Boolean(internal && profile?.internalPlayer?.controlInputPortProfileId));
  // A clicked Cue auditions over MIDI here; a playing song's lighting only follows the timecode.
  add('lighting-events-output', '灯光 Cue 输出', 'output', false);
  add(VJ_MIDI_OUTPUT, 'VJ 动作输出', 'output', false);
  if (project) {
    const referenced = new Set(collectCueMidiOutputProfileIds(project));
    for (const item of project.rundown.filter(item => item.enabled)) {
      if (!internal && item.p1StartTrigger?.kind === 'p1.midiNotePulse') referenced.add(item.p1StartTrigger.portProfileId);
    }
    for (const id of referenced) {
      if (targets.has(id)) targets.set(id, { ...targets.get(id)!, required: true });
      else add(id, `Cue 输出 · ${id}`, 'output', true);
    }
  }
  // A saved port from the other playback mode is still listed. Open it only when a song actually uses it.
  const otherModePorts = new Set(internal ? [profile?.p1.mtcInputPortProfileId, profile?.p1.controlOutputPortProfileId]
    : [profile?.internalPlayer?.mtcOutputPortProfileId, profile?.internalPlayer?.controlInputPortProfileId, profile?.p1.controlOutputPortProfileId]);
  for (const port of profile?.midiPortProfiles ?? []) {
    // A saved Resolume cable is optional until this show schedules a VJ trigger.
    if (port.id === VJ_MIDI_OUTPUT) continue;
    if (project && otherModePorts.has(port.id) && !targets.get(port.id)?.required) continue;
    if (!targets.has(port.id) && port.portName) add(port.id, `MIDI ${port.direction === 'input' ? '输入' : '输出'} · ${port.portName}`, port.direction, true);
    else if (port.portName && targets.has(port.id)) targets.set(port.id, { ...targets.get(port.id)!, required: true });
  }
  return [...targets.values()];
}
