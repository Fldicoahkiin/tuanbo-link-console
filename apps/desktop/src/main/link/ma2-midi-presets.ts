import { createHash } from 'node:crypto';
import { resolveSelectedEffect, selectedLightEffects } from '@tb/core/link';
import type { EffectLine } from '@tb/schema';

// Use exactly the same rows for the installed bank and a manually edited effect.
export function midiEffectRows(lines: EffectLine[]) {
  return lines.map(line => [
    line.attribute, line.form, line.low, line.high, line.rate, line.phase, line.span, line.width,
    line.groups, line.blocks, line.wings, line.graph, line.attack, line.decay, line.lowEnd, line.highEnd,
    line.widthEnd, line.phaseMap?.join(','), line.order, line.mode, Number(line.mirrorAxis),
    Number(line.reverse), Number(line.autoWidth)
  ].join('|'));
}

const bank = selectedLightEffects.map(recipe => {
  const { beats, lines } = resolveSelectedEffect({ effect: recipe.key, bpm: 120 });
  return { beats, rows: midiEffectRows(lines) };
});
const slots = new Map(bank.map(({ beats, rows }, index) => [JSON.stringify([beats, ...rows]), index + 1]));
export const midiPresetKey = createHash('sha256').update(JSON.stringify(bank)).digest('hex').slice(0, 24);

export function midiPresetSlot(beats: number, rows: string[]) {
  return slots.get(JSON.stringify([beats, ...rows]));
}

// W! + UUID (16 bytes) + bank slot (2) + flags (1) + exact decimal BPM.
// Up to six BPM characters fit in five acknowledged 7-byte blocks, including CRC.
export function midiPresetPacket(fields: readonly (string | number)[]) {
  const [, id, slot, bpm, flags] = fields;
  if (fields.length !== 5 || typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id)
      || typeof slot !== 'number' || !Number.isInteger(slot) || slot < 1 || slot > bank.length
      || typeof bpm !== 'number' || !(bpm >= 1 && bpm <= 999)
      || typeof flags !== 'string' || !/^[01]{3}$/.test(flags)) throw new Error('预设参数无效，请重新点选。');
  const header = Buffer.alloc(21);
  header.write('W!');
  header.write(id, 2, 'hex');
  header.writeUInt16BE(slot, 18);
  header[20] = Number.parseInt(flags, 2);
  return Buffer.concat([header, Buffer.from(String(bpm))]);
}

export function midiPresetTable() {
  const presets = bank.map(({ beats, rows }) => '{' + beats + ',' + rows.map(row => JSON.stringify(row)).join(',') + '}');
  return `{key='${midiPresetKey}',\n${presets.join(',\n')}}`;
}
