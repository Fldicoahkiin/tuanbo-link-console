import { ma2LiveSnapshotSchema, type Ma2LiveInput, type Ma2LiveRequest, type Ma2LiveSnapshot } from '@tb/schema';
import type { Ma2MidiLine } from './ma2-midi-line';

/** A row is requested explicitly. Only the console can supply positions. */
export async function readMidiFaders(line: Ma2MidiLine, request: Ma2LiveRequest, current: () => void): Promise<Ma2LiveSnapshot> {
  const { page, start } = request;
  const reply = await line.work(request.expectedSource, ['faders', page, start], current);
  current();
  if (!reply.startsWith('levels:')) throw new Error('没有收到控台的推杆状态');
  const slots = new Set<number>();
  const items = reply.length === 7 ? [] : reply.slice(7).split(';').flatMap(row => {
    const match = /^(\d+),(unknown|off|\d+(?:\.\d+)?),(\d*(?:\.\d+)?),((?:[a-f0-9]{2})*)$/.exec(row);
    if (!match) throw new Error('无法识别控台返回的推杆位置');
    const slot = Number(match[1]), value = Number(match[3]);
    if (slot < start || slot >= start + 15 || slots.has(slot) || value > 100) throw new Error('控台推杆的位置或数值不正确');
    slots.add(slot);
    if (match[2] === 'unknown') return [];
    const running = match[2] !== 'off';
    const fader = match[3] ? { value, min: 0, max: 100, text: value + '%', name: 'Fader' } : null;
    return [{ slot, width: 1, name: Buffer.from(match[4]!, 'hex').toString(), objectNumber: '', objectType: 'Executor',
      running, cue: running ? match[2] : '', blocks: [{ slot, fader, buttons: [] }] }];
  });
  return ma2LiveSnapshotSchema.parse({ page, start, readAt: Date.now(), items });
}

export async function moveMidiFader(line: Ma2MidiLine, request: Ma2LiveInput, current: () => Ma2LiveSnapshot | null): Promise<void> {
  const action = request.action;
  if (action.kind !== 'fader') throw new Error('请使用控台页的执行器按键');
  const initial = current();
  const validate = () => {
    const row = current();
    const item = row?.items.find(entry => entry.slot === request.slot);
    if (!item || !row || row.page !== request.page || row.start !== request.start || Date.now() - row.readAt > 1000 ||
        initial?.items.find(entry => entry.slot === request.slot)?.name !== item.name || Date.now() > request.deadlineAt) {
      throw new Error('推杆状态已过期或位置有变化，请重新读取');
    }
    if (!item.blocks[0]?.fader || action.value < 0 || action.value > 100) throw new Error('没有读到可用的推杆位置或数值超出范围');
  };
  validate();
  const packet = Buffer.alloc(6);
  packet[0] = 102;
  packet.writeUInt16BE(request.page, 1);
  packet[3] = request.slot;
  packet.writeUInt16BE(Math.round(action.value * 100), 4);
  if (await line.direct(packet, validate, 'playback') !== 'sent') throw new Error('控台没有确认收到推杆操作');
}
