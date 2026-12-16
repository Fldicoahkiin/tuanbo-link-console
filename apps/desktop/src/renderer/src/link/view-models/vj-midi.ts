import type { LinkAction } from '@tb/schema';

import { VJ_MIDI_OUTPUT } from '@tb/core/link';
export { VJ_MIDI_OUTPUT };
export type VjMidiNote = Extract<LinkAction, { kind: 'midi.noteOn' }>;

export function vjMidiNote(channel: number, note: number, clipName: string): VjMidiNote {
  if (!Number.isInteger(channel) || channel < 1 || channel > 16) throw new Error('MIDI 通道应为 1 到 16 的整数。');
  if (!Number.isInteger(note) || note < 0 || note > 127) throw new Error('音符应为 0 到 127 的整数。');
  return {
    id: crypto.randomUUID(),
    label: clipName.trim() ? `VJ · ${clipName.trim()}` : `VJ · CH ${channel} / Note ${note}`,
    kind: 'midi.noteOn', portProfileId: VJ_MIDI_OUTPUT, channel, note, velocity: 127, durationMs: 100
  };
}
