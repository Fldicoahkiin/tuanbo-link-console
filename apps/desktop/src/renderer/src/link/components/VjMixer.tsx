import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_VJ_MIX, VJ_DECKS, vjSoundSchema, type LinkMediaAsset, type LinkObsSnapshot, type VjConfiguration, type VjDeck, type VjDeckState, type VjEffect, type VjGroupLaunch, type VjMix } from '@tb/schema';
import { withVjLayerSettings, vjLayerLabel, vjLayerOrder, vjLayerSettings, vjRegionMedia, vjScreenTarget } from '@tb/core/link';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { linkDesktopViewModel as desktop } from '../view-models/link-desktop-view-model';
import { Button, Disclosure, Field, IconButton, Select, TextInput } from '../ui';
import { VjEffectChain } from './VjEffectChain';

const emptyDesk: VjDeckState = { A: null, B: null, mix: DEFAULT_VJ_MIX, outputs: [] };
const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error);

export function useVjMixer(status: LinkObsSnapshot['status']) {
  const [state, setState] = useState<VjDeckState>(emptyDesk);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [monitor, setMonitor] = useState<number | null>(null);
  const [monitorRegion, setMonitorRegion] = useState<string | null>(null);
  const [previewHost, setPreviewHost] = useState<HTMLDivElement | null>(null);
  const [outputHost, setOutputHost] = useState<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const selectMonitor = useCallback((index: number | null, regionId: string | null = null): void => {
    setMonitor(index);
    setMonitorRegion(regionId);
  }, []);
  const desired = useRef<VjMix | null>(null);
  const commandRunning = useRef(false);
  const sendingMix = useRef(false);
  const manualLaunch = useRef(0);
  const [launchPending, setLaunchPending] = useState(false);
  const intent = async (send: () => Promise<VjDeckState>): Promise<void> => {
    const ticket = ++manualLaunch.current;
    setLaunchPending(true);
    setError(null);
    try {
      const next = await send();
      if (ticket === manualLaunch.current) setState(next);
    } catch (failure) {
      if (ticket === manualLaunch.current) setError(errorText(failure));
    } finally {
      if (ticket === manualLaunch.current) setLaunchPending(false);
    }
  };
  useEffect(() => {
    let active = true;
    let observed = false;
    const unsubscribe = status === 'connected' ? desktop.onVjEngineState(result => {
      observed = true;
      setState(previous => desired.current ? { ...result, mix: previous.mix } : result);
    }) : undefined;
    if (status === 'connected') void desktop.readVjEngine().then(result => {
      if (!active) return;
      if (!observed && !commandRunning.current && !sendingMix.current) setState(result);
      const confirmed = result.outputs.filter(entry => entry.confirmed);
      if (confirmed.length === 1) setMonitor(previous => previous ?? confirmed[0]!.index);
    }).catch((failure: unknown) => { if (active) setError(errorText(failure)); });
    return () => { active = false; unsubscribe?.(); };
  }, [status]);

  const mix = async (next: VjMix): Promise<void> => {
    if (status !== 'connected' || commandRunning.current) return;
    setState(current => ({ ...current, mix: next }));
    desired.current = next;
    if (sendingMix.current) return;
    sendingMix.current = true;
    setBusy(true);
    setError(null);
    try {
      while (desired.current) {
        const pending = desired.current;
        desired.current = null;
        const confirmed = await desktop.setVjMix(pending);
        if (!desired.current) setState(confirmed);
      }
    } catch (failure) {
      desired.current = null;
      setError(errorText(failure));
      await readAfterFailure(setState, setError, failure);
    } finally {
      sendingMix.current = false;
      setBusy(false);
    }
  };

  const run = async (command: () => Promise<VjDeckState>): Promise<void> => {
    if (status !== 'connected' || commandRunning.current || sendingMix.current) return;
    commandRunning.current = true;
    setBusy(true);
    setError(null);
    try { setState(await command()); }
    catch (failure) {
      setError(errorText(failure));
      await readAfterFailure(setState, setError, failure);
    } finally { commandRunning.current = false; setBusy(false); }
  };
  return {
    state: status === 'connected' ? state : emptyDesk,
    canvasTransport: (action: 'prepare' | 'play' | 'pause') => run(() => desktop.controlVjCanvas(action)),
    error, busy, launchPending, resume: () => intent(() => desktop.resumeVjFollow()),
    blackout: (enabled: boolean) => intent(() => desktop.setVjBlackout(enabled)), connected: status === 'connected', mix, eject: (deck: VjDeck) => intent(() => desktop.ejectVjDeck(deck)),
    previewHost, setPreviewHost, outputHost, setOutputHost, dragging, setDragging,
    monitor, monitorRegion, setMonitor: selectMonitor, launchGroup: (group: VjGroupLaunch, editing?: boolean) => intent(() => desktop.launchVjGroup(group, editing)),
    restore: (configuration: VjConfiguration, assets: readonly LinkMediaAsset[], projectPath: string | null) => run(async () => {
      if (configuration.screens.length) {
        const displays = await desktop.readObsProjectorDisplays();
        const mappings = configuration.screens.map(screen => {
          if (!projectPath && screen.regions.some(region => region.source?.kind === 'asset')) throw new Error('请先保存工程，再恢复大屏素材。');
          const media = projectPath ? vjRegionMedia({ mediaAssets: [...assets], vj: configuration }, projectPath, screen.regions) : [];
          return { ...vjScreenTarget(screen, displays, state.outputs), assets: media };
        });
        for (const mapping of mappings) await desktop.mapVjOutput(mapping);
      }
      return desktop.setVjMix(configuration.mix);
    }),
    refreshOutputs: async (index: number, regionId?: string) => {
      const { outputs } = await desktop.readVjEngine();
      setState(current => ({ ...current, outputs }));
      selectMonitor(index, regionId);
    },
    launch: async (deck: VjDeck, asset: LinkMediaAsset, projectPath: string, loop: boolean, take = false, speed?: number, canvasMix?: VjMix): Promise<void> => {
      if (status !== 'connected' || asset.kind === 'audio') return;
      const kind = asset.kind;
      await intent(() => desktop.launchVjClip({ deck, projectPath, relativePath: asset.relativePath, kind, label: asset.name, loop, take, speed, canvasMix }));
    }
  };
}

async function readAfterFailure(setState: (state: VjDeckState) => void, setError: (message: string) => void, failure: unknown): Promise<void> {
  try { setState(await desktop.readVjEngine()); }
  catch (readError) { setError(`${errorText(failure)}。读不到 VJ 状态：${errorText(readError)}`); }
}

export function VjMixer({ control, configuration, save, assets, projectPath }: {
  control: ReturnType<typeof useVjMixer>; configuration: VjConfiguration; save: (value: VjConfiguration) => boolean;
  assets: readonly LinkMediaAsset[]; projectPath: string | null;
}): JSX.Element {
  const { state, connected, busy, mix, eject } = control;
  const layout = connected ? state.mix : configuration.mix;
  const decks = vjLayerOrder(layout);
  const spare = VJ_DECKS.slice(2).find(deck => !decks.includes(deck));
  const mark = (next: VjMix) => { void mix(next); };
  const changeLayout = (next: VjMix): void => {
    if (save({ ...configuration, mix: next }) && connected) mark(next);
  };
  const move = (from: number, to: number): void => {
    const order = [...decks];
    const [target] = order.splice(from, 1);
    if (!target) return;
    order.splice(to, 0, target);
    changeLayout({ ...layout, order });
  };
  return <div className="vj-live-input" aria-label="VJ 混合台">
    <div className="vj-deck-launchers">
      <Button size="sm" variant="secondary" disabled={!connected || busy} onClick={() => save({ ...configuration, mix: layout })}>保存混合配置</Button>
      <Button size="sm" variant="secondary" disabled={!connected || busy} onClick={() => void control.restore(configuration, assets, projectPath)}>恢复保存配置</Button>
    </div>
    <Button size="sm" variant="secondary" icon={Plus} disabled={!spare || busy} onClick={() => {
      if (spare && spare !== 'A' && spare !== 'B') changeLayout({
        ...layout, extra: [...(layout.extra ?? []), { deck: spare, name: `图层 ${spare}`, settings: DEFAULT_VJ_MIX.A }], order: [...decks, spare]
      });
    }}>添加图层</Button>
    {decks.map((deck, index) => <VjDeckEffects key={deck} deck={deck} state={state} mix={layout} change={mark}
      onEject={() => void eject(deck)} connected={connected} busy={busy}>
      <div className="vj-effect-actions">
        <IconButton size="sm" label={`上移图层 ${deck}`} icon={ArrowUp} disabled={index === 0 || busy} onClick={() => move(index, index - 1)} />
        <IconButton size="sm" label={`下移图层 ${deck}`} icon={ArrowDown} disabled={index + 1 === decks.length || busy} onClick={() => move(index, index + 1)} />
        {deck !== 'A' && deck !== 'B' && <IconButton size="sm" label={`移除图层 ${deck}`} icon={Trash2} disabled={busy}
          onClick={() => changeLayout({ ...layout, extra: layout.extra?.filter(layer => layer.deck !== deck), order: decks.filter(layer => layer !== deck) })} />}
      </div>
      {deck !== 'A' && deck !== 'B' && <Field stacked label="图层名称">{field => <TextInput {...field}
        key={vjLayerLabel(layout, deck)} defaultValue={vjLayerLabel(layout, deck)} maxLength={120}
        onBlur={event => {
          const name = event.currentTarget.value.trim();
          if (name && name !== vjLayerLabel(layout, deck)) changeLayout({
            ...layout, extra: layout.extra?.map(layer => layer.deck === deck ? { ...layer, name } : layer)
          });
        }} />}</Field>}
    </VjDeckEffects>)}
  </div>;
}

const effectControls = [
  { key: 'level', label: '图层不透明度', low: 0, high: 100, factor: 100 },
  { key: 'brightness', label: '亮度', low: -100, high: 100, factor: 100 },
  { key: 'contrast', label: '对比度', low: -100, high: 100, factor: 100 },
  { key: 'saturation', label: '饱和度', low: -100, high: 100, factor: 100 },
  { key: 'hue', label: '色相', low: -180, high: 180, factor: 1 }
] as const;

function VjDeckEffects({ deck, state, mix, change, onEject, connected, busy, children }: {
  deck: VjDeck; state: VjDeckState; mix: VjMix; change: (mix: VjMix) => void; onEject: () => void; connected: boolean; busy: boolean; children: React.ReactNode;
}): JSX.Element {
  const properties = vjLayerSettings(mix, deck) ?? DEFAULT_VJ_MIX.A;
  const current = state.loaded?.find(slot => slot.deck === deck)?.label ?? (deck === 'A' || deck === 'B' ? state[deck] : null);
  const update = (next: VjEffect): void => {
    change(withVjLayerSettings(mix, deck, next));
  };
  const blendOptions = { normal: '正常', additive: '相加', screen: '滤色', multiply: '正片叠底' } as const;
  return <Disclosure title={vjLayerLabel(mix, deck)} description={current ?? '空'}>
    {children}
    <Field stacked label="混合模式">{field => <Select {...field} disabled={!connected} value={properties.blend}
      onChange={event => update({ ...properties, blend: event.currentTarget.value as VjEffect['blend'] })}>
      {Object.entries(blendOptions).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </Select>}</Field>
    {effectControls.map(({ key, label, low, high, factor }) => <Field key={key} stacked label={label}>{field => <input {...field}
      type="range" min={low} max={high} step={1} disabled={!connected} value={Math.round(properties[key] * factor)}
      onChange={event => update({ ...properties, [key]: event.currentTarget.valueAsNumber / factor })} />}</Field>)}
    <VjEffectChain deck={deck} effects={properties.effects ?? []} disabled={!connected}
      onChange={effects => update({ ...properties, effects })} />
    <VjAudioControls properties={properties} update={update} disabled={!connected} />
    <Button size="sm" variant="secondary" disabled={busy || !connected} onClick={() => update(DEFAULT_VJ_MIX.A)}>重设效果</Button>
    <Button size="sm" variant="secondary" disabled={busy || !connected || !current} onClick={onEject}>清空图层</Button>
  </Disclosure>;
}

function VjAudioControls({ properties, update, disabled }: { properties: VjEffect; update: (effect: VjEffect) => void; disabled: boolean }): JSX.Element {
  const sound = properties.sound;
  return <Disclosure title="音乐声控" description={sound ? '已开启' : undefined}>
    <Field stacked label="响应频段">{field => <Select {...field} disabled={disabled} value={sound?.band ?? ''}
      onChange={event => {
        const value = event.currentTarget.value;
        update({ ...properties, sound: value ? vjSoundSchema.parse({ band: value, parameter: sound?.parameter ?? 'brightness', amount: sound?.amount ?? 0.5 }) : undefined });
      }}>
      <option value="">关闭</option><option value="level">总音量</option><option value="bass">低频</option>
      <option value="mid">中频</option><option value="treble">高频</option>
    </Select>}</Field>
    {sound && <>
      <Field stacked label="受控参数">{field => <Select {...field} disabled={disabled} value={sound.parameter}
        onChange={event => update({ ...properties, sound: vjSoundSchema.parse({ ...sound, parameter: event.currentTarget.value }) })}>
        <option value="brightness">亮度</option><option value="hue">色相</option><option value="level">不透明度</option>
      </Select>}</Field>
      <Field stacked label="声控幅度">{field => <input {...field} type="range" min={0} max={100} value={Math.round(sound.amount * 100)}
        disabled={disabled} onChange={event => update({ ...properties, sound: { ...sound, amount: event.currentTarget.valueAsNumber / 100 } })} />}</Field>
      <p className="vj-note">声控使用本机节目播放的音乐。</p>
    </>}
  </Disclosure>;
}
