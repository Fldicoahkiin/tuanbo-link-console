import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { nativePlaybackDevicesSchema } from '@tb/schema';
import { expect, it } from 'vitest';
import { bridgeSource, Ma2LuaConsole } from './fixtures/ma2-lua-console';
import { showStopped } from './fixtures/show-gates';
import { Ma2MidiLine } from './ma2-midi-line';
import { ma2MidiPlugin } from './ma2-midi-plugin';
import { Ma2OnpcBridge } from './ma2-onpc-bridge';
import { readMa2ShowSource } from './ma2-show-probe';
import { MidiPortBroker } from './midi-port-broker';
import { NativeMidiInput } from './native-midi-input';
import { NativeMidiOutput } from './native-midi-output';

const midi = readFileSync(new URL('../../../../../tools/ma2/tblink_midi.lua', import.meta.url), 'utf8');
const timecode = readFileSync(new URL('./fixtures/ma2-timecode-fractional-3.3.xml', import.meta.url), 'utf8');
const sequence = readFileSync(new URL('./fixtures/ma2-sequence-fractional-3.3.xml', import.meta.url), 'utf8');

const engine = fileURLToPath(new URL('../../../../../tools/playback-engine/bin/tblink-playback.exe', import.meta.url));
const ports = ['Default App Loopback (A)', 'Default App Loopback (B)'] as const;

// Opt-in only. The two fixed Windows MIDI Services endpoints are paired.
// Never route this test to a playback port, a real console, or a configured device.
it.skipIf(process.platform !== 'win32' || process.env.TBLINK_MA2_MIDI_LOOPBACK !== '1')
  .each(['3.3.4.3', '3.7.0.5'])('Windows 双向 MIDI 回环经过原生收发进程和 MA2 插件，读写后还原 %s', async version => {
  const failures: string[] = [];
  const closed = (reason: string) => { failures.push(reason); };
  const broker = new MidiPortBroker({
    authorize: () => Promise.resolve(),
    list: () => Promise.resolve(nativePlaybackDevicesSchema.parse(JSON.parse(execFileSync(engine, ['--devices'], { windowsHide: true, encoding: 'utf8' })))),
    createOutput: failed => new NativeMidiOutput(engine, failed),
    createInput: (receive, failed, invalid, idle) => new NativeMidiInput(engine, receive, failed, invalid, idle),
    emit: () => undefined,
    log: (level, message) => { if (level !== 'info') failures.push(message); }
  });
  const desk = new Ma2LuaConsole(null);
  desk.lua("FAKE.vars.VERSION=VERSION;FAKE.vars.HOSTTYPE='Console';FAKE.main=assert(load(SOURCE,'midi','t'))(); FAKE.main()", { VERSION: version, SOURCE: ma2MidiPlugin(bridgeSource, midi) });
  desk.set('Timecode 9902', { xml: timecode });
  desk.set('Sequence 9901', { xml: sequence, label: 'TBLINK_CUE_REFERENCE_ACCEPTANCE', cues: [{ number: '1.25', label: 'A' }, { number: '7.5', label: 'B' }] });
  const notes: number[] = [];
  let queue = Promise.resolve();
  const [client, consolePort] = ports;
  const line = new Ma2MidiLine(broker, { input: client, output: client }, closed);
  const bridge = new Ma2OnpcBridge(line, showStopped);
  try {
    const peer = await broker.openMa2(consolePort, consolePort, {
      idle: () => undefined, closed,
      message: ({ bytes }) => {
        const [status, note, velocity] = bytes;
        if (status !== 0x9f || note === undefined || !velocity) return;
        notes.push(note);
        if (note < 112 && notes.length < 28) return;
        const group = Buffer.from(notes.splice(0));
        queue = queue.then(async () => {
          const [out] = desk.lua('local old=gma.cmd;local t={};gma.cmd=function(s) local cc,v=s:match("^MidiControl 15%.(%d+) (%d+)$");if cc then t[#t+1]=string.char(tonumber(cc),tonumber(v)) else old(s) end end;for i=1,#NOTES do TBLINK_MIDI_RX(NOTES:byte(i)) end;gma.cmd=old;return table.concat(t)', { NOTES: group });
          if (!out?.length) throw new Error('MA2 插件没有回包');
          for (let i = 0; i < out.length; i += 2) await peer.send([0xbe, out[i]!, out[i+1]!]);
        }).catch(error => closed(String(error)));
      }
    });
    try {
      const start = performance.now();
      expect(await line.connect()).toBe(version);
      const connected = performance.now();
      expect(await readMa2ShowSource(line)).toMatchObject({ show: 'tblink_fake_show' });
      const before = await bridge.request('READ', 9902);
      expect(before).toContain('time="45"');
      let snapshot = await bridge.request('SNAPSHOT', 9902);
      const read = performance.now();
      const times: number[] = [];
      for (const frame of [75, 45, 60, 45, 72, 45]) {
        const desired = before.replace('time="45"', 'time="' + frame + '"');
        const t = performance.now();
        const result = await bridge.exchange('SYNC', 9902, snapshot, desired);
        times.push(Math.round(performance.now() - t));
        expect(result.response).toContain('time="' + frame + '"');
        expect(desk.lua("return FAKE.objects['Timecode 9902'].xml")[0]?.toString()).toBe(desired);
        expect(result.snapshot).toBeDefined();
        snapshot = result.snapshot!;
      }
      expect(await bridge.request('READ', 9902)).toBe(before);
      expect(desk.commands().filter(cmd => cmd.startsWith('Import '))).toHaveLength(times.length);
      console.info({ version, connectMs: Math.round(connected - start), readMs: Math.round(read - connected), syncMs: times });
    } finally {
      line.disconnect();
      await line.closed;
      await queue;
      await peer.close();
    }
  } finally {
    await broker.dispose();
    expect(failures).toEqual([]);
  }
}, 60000);
