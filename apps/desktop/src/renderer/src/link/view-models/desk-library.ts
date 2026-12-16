import { unzipSync } from 'fflate';
import { deskAttributes, deskProfileSchema, type DeskAttribute, type DeskProfile } from '@tb/schema';

const names: [RegExp, DeskAttribute][] = [
  [/lamp|poweron|开泡/, 'lamp'], [/shutter|光闸/, 'shutter'], [/strob|频闪/, 'strobe'],
  [/panfine|finepan|pan16|水平微/, 'panFine'], [/tiltfine|finetilt|tilt16|俯仰微/, 'tiltFine'],
  [/pan|水平/, 'pan'], [/tilt|俯仰|垂直/, 'tilt'], [/dimmer|intens|master|^dim$|亮度|调光/, 'dimmer'],
  [/red|colorr$|coloraddr$|colorrgb1$|红/, 'red'], [/green|colorg$|coloraddg$|colorrgb2$|绿/, 'green'], [/blue|colorb$|coloraddb$|colorrgb3$|蓝/, 'blue'],
  [/white|coloraddw$|colorrgb5$|白/, 'white'], [/zoom|调焦/, 'zoom'], [/prism|棱镜/, 'prism'], [/gobo|图案/, 'gobo'],
  [/blade1|上切/, 'bladeTop'], [/blade2|右切/, 'bladeRight'], [/blade3|下切/, 'bladeBottom'], [/blade4|左切/, 'bladeLeft'], [/rotation|切割旋转/, 'rotation']
];
export function deskAttribute(name: string): DeskAttribute {
  const key = name.toLowerCase().replace(/[\s_-]/g, '');
  const base = names.find(([test]) => test.test(key))?.[1] ?? 'unused';
  return /low$|fine$|微调$/.test(key) && !base.endsWith('Fine') ? fineChannel(base) : base;
}
function fineChannel(attribute: DeskAttribute) {
  return deskAttributes.find(a => a === attribute + 'Fine') ?? 'unused';
}
function decode(bytes: Uint8Array) {
  if (bytes[0] === 255 && bytes[1] === 254) return new TextDecoder('utf-16le').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
  catch (error) { if (!(error instanceof TypeError)) throw error; return new TextDecoder('gbk').decode(bytes); }
}
function library(name: string) {
  const channels: DeskProfile['channels'] = [];
  function add(address: number, raw: string, home = 0, fine = false) {
    if (!Number.isInteger(address) || address < 1 || address > 512) throw new Error('无法确认灯库中的地址 ' + address);
    if (channels[address - 1]) throw new Error('灯库中有重复地址 ' + address + '，请导入单一模式');
    const attribute = deskAttribute(raw);
    const mapped = fine ? fineChannel(attribute) : attribute;
    channels[address - 1] = { name: (raw || '未识别').slice(0, 95) + (fine ? ' 微调' : ''), attribute: mapped, home: Math.max(0, Math.min(255, Math.round(home))), invert: false };
  }
  function finish() {
    if (!channels.length) throw new Error('没有读到灯具地址，请检查文件格式');
    return deskProfileSchema.parse({
      id: crypto.randomUUID(), name: name.slice(0, 100), reviewed: false, panRange: 540, tiltRange: 270, aperture: .18,
      channels: Array.from(channels, c => c ?? { name: '空位', attribute: 'unused', home: 0, invert: false })
    });
  }
  return { add, finish };
}
function attr(e: Element, ...keys: string[]) { return keys.map(k => e.getAttribute(k)).find(Boolean) ?? ''; }
export function importDeskLibrary(filename: string, input: Uint8Array): DeskProfile[] {
  if (input.length > 16 * 1024 * 1024) throw new Error('灯库文件不能超过 16 MB');
  let bytes = input;
  if (bytes[0] === 80 && bytes[1] === 75) {
    let found = false;
    const files = unzipSync(bytes, {
      filter: file => {
        if (found || !/(^|\/)description\.xml$/i.test(file.name)) return false;
        if (file.originalSize > 8 * 1024 * 1024) throw new Error('灯库说明过大');
        found = true; return true;
      }
    });
    const xml = Object.values(files)[0];
    if (!xml) throw new Error('没有找到 GDTF 灯库说明');
    bytes = xml;
  }
  const text = decode(bytes);
  if (/\.r20$/i.test(filename)) {
    const mode = library(filename);
    const section = text.match(/^\s*DMX\s*\r?\n([\s\S]*?)^\s*END\b/im)?.[1] ?? text;
    for (const line of section.split(/\r?\n/)) {
      const row = line.match(/^\s*\d+\s+\d+\s+\S+\s+(\d+)\s+[^"]*"([^"]+)"\s+(\d+)/);
      if (row) { mode.add(Number(row[1]), row[2]!, Number(row[3])); continue; }
      const parts = line.trim().split(/[\s,]+/);
      if (!/^\d+$/.test(parts[0] ?? '') || parts.length < 2) continue;
      const name = line.match(/"([^"]+)"/)?.[1] ?? parts.slice(1).join(' ');
      mode.add(Number(parts[0]), name);
    }
    const profile = mode.finish();
    const mirror = text.match(/^MIRROR\s+\d+\s+(\d+)\s+(\d+)/im);
    if (mirror && +mirror[1]! > 0 && +mirror[2]! > 0) { profile.panRange = +mirror[1]!; profile.tiltRange = +mirror[2]!; }
    return [deskProfileSchema.parse(profile)];
  }
  if (/<!ENTITY/i.test(text)) throw new Error('请使用不含外部实体的灯库');
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.querySelector('parsererror')) throw new Error('灯库格式无法读取，请检查 XML 文件');
  const modes = [...xml.querySelectorAll('DMXMode,Mode,mode,FixtureMode')];
  return (modes.length ? modes : [xml.documentElement]).map(mode => {
    const result = library((attr(xml.querySelector('FixtureType') ?? xml.documentElement, 'Name', 'name') || xml.querySelector('Model')?.textContent || filename) + ' ' + attr(mode, 'Name', 'name'));
    const qxf = filename.toLowerCase().endsWith('.qxf');
    for (const el of mode.querySelectorAll('DMXChannel,Channel,channel,ChannelType,DMXChannelType,Attribute')) {
      const logical = el.querySelector('LogicalChannel,ChannelFunction,ChannelSet') ?? el;
      const raw = attr(el, 'Attribute', 'attribute') || attr(logical, 'Attribute', 'attribute', 'name', 'Name') || attr(el, 'Name', 'name', 'ID', 'id') || el.textContent?.trim() || '';
      const addr = attr(el, 'Offset', 'offset', 'coarse', 'Coarse', 'DMXOffset', 'ChannelOffset', 'dmx', 'address', 'Address', 'Number', 'channel', 'Channel');
      if (!addr || addr === 'None') continue;
      const [coarse, fine] = addr.split(',').map(Number);
      const home = Math.round(Number((attr(el, 'Default', 'default', 'Locate') || attr(el.querySelector('ChannelFunction') ?? el, 'Default') || '0').split('/')[0]));
      const low = fine ?? Number(attr(el, 'fine', 'Fine'));
      result.add(coarse! + (qxf ? 1 : 0), raw, low ? home >> 8 : home);
      if (low) result.add(low, raw, home & 255, true);
    }
    return result.finish();
  });
}
