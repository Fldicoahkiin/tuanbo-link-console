import { midiXmlLines } from './ma2-midi-codec';
import { midiPresetTable } from './ma2-midi-presets';
import { selectedPlayback } from './ma2-stage-identification';
import { selectedTool } from './ma2-selected-lights';
import deleteScript from './ma2-cue-delete.lua?raw';
import { MA2_MTC_SELECTOR_MARK, nativeSelectorBody } from './ma2-mtc-selection';
import { selectorRepairLua } from './ma2-selector-executor';
import { attributeCatalogLua } from './ma2-attribute-catalog';
import { ma2MidiInputProbe } from './ma2-capabilities';

export function ma2MidiPlugin(bridge: string, midi: string): string {
  const ending = /\breturn main\s*$/;
  if (!ending.test(bridge) || !['XML_LINES', 'INPUT_PROBE', 'SELECTED_TOOL', 'PRESET_BANK', 'DELETE_EMPTY', 'ATTRIBUTES', 'SELECTOR_REPAIR', 'SELECTOR_WRITE', 'SELECTOR_MARK'].every(key => midi.includes('-- TBLINK_' + key))) throw new Error('MA2 MIDI 插件文件不完整');
  // Keep the file/network bridge and its timers in a separate environment.
  const scope = 'local midi_globals=_G\nlocal _ENV=setmetatable({},{__index=midi_globals})\n_ENV._G=_ENV\n';
  return scope + bridge.replace(ending, () => midi.replaceAll('-- TBLINK_INPUT_PROBE', () => ma2MidiInputProbe)
    .replace('-- TBLINK_XML_LINES', () => midiXmlLines.map(line =>
      JSON.stringify(line.toString()).replaceAll('\\u0000', '\\000')).join(',\n    '))
    .replace('-- TBLINK_SELECTED_TOOL', () => selectedTool('3.0.0.0', selectedPlayback(), true).program)
    .replace('-- TBLINK_PRESET_BANK', midiPresetTable)
    .replace('-- TBLINK_DELETE_EMPTY', () => deleteScript)
    .replace('-- TBLINK_ATTRIBUTES', () => attributeCatalogLua)
    .replace('-- TBLINK_SELECTOR_REPAIR', () => selectorRepairLua)
    .replace('-- TBLINK_SELECTOR_WRITE', () => nativeSelectorBody('checkSelector()'))
    .replace('-- TBLINK_SELECTOR_MARK', () => "'" + MA2_MTC_SELECTOR_MARK + "'"));
}

export function ma2MidiFiles(bridge: string, xml: string, midi: string, setup: string): [string, string][] {
  const notes = [...Array.from({ length: 112 }, (_, i) => i), 125, 126, 127];
  if (!setup.includes('-- TBLINK_NOTES')) throw new Error('缺少 MA2 编辑接口安装文件');
  return [
    ['tblink_midi_setup.lua', setup.replace('-- TBLINK_NOTES', notes.join(','))],
    ['tblink_midi_setup.xml', xml.replace('tblink_bridge.lua', 'tblink_midi_setup.lua').replace('TBLINK onPC Bridge', 'TBLINK MIDI Setup')],
    ['tblink_midi.lua', ma2MidiPlugin(bridge, midi)],
    ['tblink_midi.xml', xml.replace('tblink_bridge.lua', 'tblink_midi.lua').replace('TBLINK onPC Bridge', 'TBLINK MIDI')],
    ['MIDI-Remote.csv', ['Channel,Note,Type,CMD', ...notes.map(n => '16,' + n + ',CMD,"Lua ""TBLINK_MIDI_RX(' + n + ')"""')].join('\r\n')]
  ];
}
