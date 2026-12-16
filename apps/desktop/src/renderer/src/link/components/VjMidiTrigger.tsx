import { useState } from 'react';
import { useIntegrationStore } from '../stores/integration-store';
import { useShowGate } from '../stores/show-state-store';
import { Button, Disclosure, Field, Notice, TextInput } from '../ui';
import { VJ_MIDI_OUTPUT, vjMidiNote, type VjMidiNote } from '../view-models/vj-midi';

type Props = {
  onAdd?: ((action: VjMidiNote) => boolean) | undefined;
  onSend?: ((action: VjMidiNote) => Promise<void>) | undefined;
};

export function VjMidiTrigger({ onAdd, onSend }: Props): JSX.Element {
  const portName = useIntegrationStore(state => state.profile?.midiPortProfiles.find(port => port.id === VJ_MIDI_OUTPUT && port.direction === 'output')?.portName);
  const sendGate = useShowGate('editor.preview');
  const [clipName, setClipName] = useState('');
  const [channel, setChannel] = useState('1');
  const [note, setNote] = useState('60');
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const run = async (operation: 'add' | 'send'): Promise<void> => {
    setMessage(null);
    try {
      const action = vjMidiNote(parseNumber(channel), parseNumber(note), clipName);
      if (operation === 'add') {
        if (onAdd?.(action)) setMessage({ error: false, text: `已在播放头添加「${action.label}」。` });
        return;
      }
      if (!onSend || !portName || sendGate.kind === 'wait' || sending) return;
      setSending(true);
      await onSend(action);
      setMessage({ error: false, text: `音符 ${action.note} 已发到「${portName}」，请在 Resolume 确认片段映射。` });
    } catch (error) {
      setMessage({ error: true, text: error instanceof Error ? error.message : String(error) });
    } finally { setSending(false); }
  };
  return <section className="vj-live-input" aria-label="跟歌触发 Resolume">
    <p className="vj-note">{portName ? `VJ 输出接口「${portName}」` : '在「设置 → 音频与 MIDI → 更多 MIDI 设置」选择 VJ 动作输出。'}</p>
    <Field stacked label="片段名称（选填）">{field => <TextInput {...field} value={clipName} onChange={event => setClipName(event.currentTarget.value)} />}</Field>
    <div className="settings-actions-row">
      <Field stacked label="MIDI 通道">{field => <TextInput {...field} type="number" min={1} max={16} value={channel} onChange={event => setChannel(event.currentTarget.value)} />}</Field>
      <Field stacked label="音符">{field => <TextInput {...field} type="number" min={0} max={127} value={note} onChange={event => setNote(event.currentTarget.value)} />}</Field>
    </div>
    <Button variant="secondary" size="sm" disabled={!onSend || !portName || sendGate.kind === 'wait'} loading={sending} onClick={() => void run('send')}>发送学习音符</Button>
    <Button variant="primary" size="sm" disabled={!onAdd || sending} onClick={() => void run('add')}>在播放头添加触发点</Button>
    {sendGate.kind === 'wait' && <p className="vj-note">{sendGate.message}</p>}
    <Disclosure title="怎样绑定片段">
      <p>在 Resolume 的 Preferences → MIDI 开启对应输入。同机使用 loopMIDI 时，两边选择同名接口。</p>
      <p>打开 Shortcuts → Edit MIDI，点目标片段，再点联动台的“发送学习音符”。将 Target 设为 This Clip，退出快捷键编辑并保存。需要片段持续播放时，关闭 Piano。</p>
    </Disclosure>
    {message && <Notice tone={message.error ? 'error' : 'info'}>{message.text}</Notice>}
  </section>;
}

function parseNumber(value: string): number {
  return value === '' ? Number.NaN : Number(value);
}
