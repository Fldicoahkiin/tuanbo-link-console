import { peakFraction, recommendedBeats } from '@tb/core/link';
import { choreographyEffects, isChoreography, type ChoreographyEffect, type PictureTuning } from '@tb/schema';
import { danceUses, danceLengths, useDanceLibrary } from './dance-library';
import { DancePreview } from './DancePreview';
import { Star, Trash2, ArrowRightLeft, Blend, Check, GalleryHorizontalEnd, Plus, RefreshCw, ScanLine, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { AssetSearch } from './AssetSearch';
import { catalog, cuts, effects, isChoice } from './picture-catalog';
import { useRef, useState, type DragEvent } from 'react';
import type { ClipEffect } from '@tb/core/link';
import { isClipTransition, stageEffectKinds, type ClipTransition, type LinkAction } from '@tb/schema';
import { Button, IconButton, Select, WithUnit } from '../ui';
import { PropertyNumberInput } from './PropertyNumberInput';
import { CUT_DRAG, EFFECT_DRAG, type PictureRows, type DancePlacement } from './picture-tracks';
import { sceneTransition } from './scene-transition';
import type { ClipGroup } from './clip-selection';
import type { EditorPlayhead } from './editor-playhead';

export type PictureTools = {
  scene: Extract<LinkAction, { kind: 'obs.setProgramScene' }> | undefined;
  locked: boolean;
  clipName: string | undefined;
  clipCount: number;
  hasBeats?: boolean | undefined;
  applyEffect: (effect: Exclude<ClipEffect, ClipTransition>, placement?: DancePlacement) => void;
  material: { effect: ClipTransition; duration: number; trackHidden: boolean; before: number } | undefined;
  transitionLocked: boolean;
  applyMaterial: (kind: ClipTransition | null, durationMs: number) => void;
  applyTransition: (action: Extract<LinkAction, { kind: 'obs.setProgramScene' }>) => void;
};

export function selectedPictureTools(target: Pick<PictureTools, 'scene' | 'locked' | 'transitionLocked' | 'material' | 'clipName'>,
  group: ClipGroup, playhead: EditorPlayhead, panel: PictureRows, applyScene: (action: Parameters<PictureTools['applyTransition']>[0]) => string | undefined): PictureTools {
  return {
    ...target, clipCount: group.selected.size,
    applyTransition(action) {
      const id = applyScene(action);
      if (id && action.transition) panel.select({ parent: { kind: 'cue', id }, key: JSON.stringify([id, action.id]) });
    },
    hasBeats: panel.hasBeats,
    applyEffect: (effect, placement) => panel.addEffect(effect, playhead.read(), undefined, placement),
    applyMaterial: (transition, durationMs) => {
      const ids = [...group.selected];
      const result = group.editPicture(ids, { transition, durationMs });
      if (transition && result && ids.length === 1) {
        const clipId = ids[0]!;
        const key = panel.inline.find(block => block.parent.id === clipId)?.key ?? JSON.stringify([clipId, result]);
        panel.select({ parent: { kind: 'clip', id: clipId }, key });
      }
    }
  };
}

type Choice = keyof typeof catalog;
const newEffects = new Set<Choice>([...stageEffectKinds,...choreographyEffects]);

function usePictureFilter<T extends Choice>(label: string, kinds: readonly T[]) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const library = useDanceLibrary(s => s.data);
  const special = category === '收藏' ? library.favorites : category === '最近' ? library.recent : danceUses[category];
  const groups = [...new Set(kinds.map(kind => catalog[kind][0]))];
  const raw = query.trim().normalize('NFKC').replace(/(\d)\s*[xX×比:/]\s*(?=\d)/g, '$1:');
  const text = raw.replaceAll('3', '三').replaceAll('2', '双').replaceAll('4', '四').replaceAll('9', '九')
    .replaceAll('出场', '退场').replaceAll('进场', '入场');
  const matches = groups.flatMap(group => {
    if (!special && category && category !== '新增' && category !== group) return [];
    const items = kinds.filter(kind => {
      if (special && !special.includes(kind)) return false;
      if (category === '新增' && !newEffects.has(kind)) return false;
      const [section, name, , help] = catalog[kind];
      return section === group && (!text || [section, name, help].some(value => value.includes(raw) || (section !== '裁幅' && value.includes(text))));
    });
    return items.length ? [{ group, items }] : [];
  });
  const controls = <div className="asset-tools picture-search"><div className="asset-actions">
    <AssetSearch label={'搜索' + label} query={query} setQuery={setQuery} />
    <Select width="auto" aria-label={label + '分类'} value={category} onChange={event => setCategory(event.currentTarget.value)}>
      <option value="">全部</option>
      {kinds.some(kind => newEffects.has(kind)) && <option value="新增">新增</option>}
      {label==='特效' && <><option>收藏</option><option>最近</option><option>我的预设</option>
        <optgroup label="按用途">{Object.keys(danceUses).map(k=><option key={k}>{k}</option>)}</optgroup></>}
      {groups.map(group => <option key={group}>{group}</option>)}
    </Select>
  </div></div>;
  if (category==='最近' && matches.length) {
    const items=matches.flatMap(m=>m.items).sort((a,b)=>library.recent.indexOf(a)-library.recent.indexOf(b));
    matches.splice(0,matches.length,{group:'最近',items});
  }
  return { controls, matches, category, raw, key: category + '/' + raw };
}

function PictureGroups<T extends Choice>({ matches, render }: {
  matches: { group: string; items: T[] }[]; render: (kind: T) => JSX.Element;
}) {
  if (!matches.length) return <p role="status">没找到，换个关键词或分类试试。</p>;
  return <>{matches.map(({ group, items }) => <div key={group} role="group" aria-label={group}>
    <div className="picture-group-label">{group}</div>
    {items.map(render)}
  </div>)}</>;
}

export function dragLibraryEffect(event: DragEvent<HTMLElement>, panel: PictureRows | undefined, scale: number,
  locked: boolean, focus: () => void, layerId?: string): boolean {
  const data = event.dataTransfer;
  if (!data.types.includes(EFFECT_DRAG)) return false;
  event.stopPropagation();
  event.preventDefault();
  const lane = event.currentTarget;
  lane.style.removeProperty('--effect-x');
  const at = (event.clientX - lane.getBoundingClientRect().left) * 1000 / scale;
  const target = panel?.landing(at, undefined, layerId);
  if (!target || target.locked || locked) { data.dropEffect = 'none'; return true; }
  data.dropEffect = 'copy';
  if (event.type === 'drop') {
    const [kind='', length='',anchor='',preset=''] = data.getData(EFFECT_DRAG).split('|');
    const saved=useDanceLibrary.getState().data.saved.find(s=>s.kind===kind && encodeURIComponent(s.name)===preset);
    const beats=Number(length);
    if (isChoice(kind) && !isClipTransition(kind)) {
      panel?.addEffect(kind,target.start,layerId,{ beats,peak:anchor==='peak',tuning:saved?.tuning,duration:saved?.duration });
      remember(kind); focus();
    }
  } else lane.style.setProperty('--effect-x', target.start * scale / 1000 + 'px');
  return true;
}

function PictureChoice({ icon: Icon, name, help, active, disabled, choose, drag, dragType = CUT_DRAG }: {
  drag?: string; dragType?: string;
  icon: LucideIcon; name: string; help: string; active?: boolean; disabled: boolean; choose: () => void;
}) {
  return <Button variant="ghost" className={active ? 'picture-choice is-selected' : 'picture-choice'}
    title={help} disabled={disabled} aria-pressed={active} onClick={choose}
    draggable={Boolean(drag)} onDragStart={event => {
      if (!drag) return;
      event.dataTransfer.effectAllowed = 'copy';
      event.dataTransfer.setData(dragType, drag);
    }}>
    <Icon className="scene-row-icon" aria-hidden="true" />
    <span className="scene-row-name">{name}</span>
    {active ? <Check aria-hidden="true" /> : active === undefined && <Plus className="picture-add" aria-hidden="true" />}
  </Button>;
}

function remember(kind:string) {
  useDanceLibrary.getState().edit(s=>({...s,recent:[kind,...s.recent.filter(k=>k!==kind)].slice(0,12)}));
}

export function EffectLibrary({ tools }: { tools: PictureTools }) {
  const filter = usePictureFilter('特效', effects);
  const [length,setLength]=useState(0);
  const [peak,setPeak]=useState(false);
  const [demo,setDemo]=useState(false);
  const [sample,setSample]=useState<{kind:ChoreographyEffect; name?:string; tuning?:PictureTuning; duration?:number} | null>(null);
  const {data,edit,error}=useDanceLibrary();
  const message = tools.locked ? '请先解锁选中的轨道' : '点击从当前时间开始，或直接拖入';
  const beats=tools.hasBeats?length:0;
  const drag=(kind:string,preset='')=>beats || preset?[kind,beats,peak?'peak':'start',encodeURIComponent(preset)].join('|'):kind;
  return <section className="picture-library" aria-label="画面特效">
    <div className="picture-target"><span role="status" title={message}>{message}</span></div>
    {filter.controls}
    <div className="dance-line dance-tools">
      <Button size="sm" variant="ghost" aria-pressed={demo} onClick={()=>setDemo(!demo)}>{demo?'收起示例':'动态示例'}</Button>
      {tools.hasBeats ? <>
        <Select aria-label="特效时长" value={beats} onChange={e=>setLength(Number(e.currentTarget.value))}>
          <option value={0}>自由</option>{danceLengths.map(n=><option key={n} value={n}>{n} 拍</option>)}
        </Select>
        {beats>0 && <Button size="sm" aria-pressed={peak} title="对齐最近的节拍" onClick={()=>setPeak(!peak)}>{peak?'爆发':'起点'}</Button>}
      </> : <span>识别后可对拍</span>}
    </div>
    {demo && <div className="dance-sample">{sample ? <>
      <DancePreview kind={sample.kind} tuning={sample.tuning} duration={sample.duration ?? recommendedBeats(sample.kind)*500} />
      <span>{sample.name ?? catalog[sample.kind][1]+' · 推荐 '+recommendedBeats(sample.kind)+' 拍'}</span>
    </> : <><div className="dance-placeholder" /><span>指向舞台特效查看示例</span></>}</div>}
    {error && <p role="alert">{error}</p>}
    <div className="picture-choices" key={filter.key}>
      {filter.category==='我的预设' ? <>
        {data.saved.filter(s=>isChoice(s.kind) && s.name.includes(filter.raw)).length === 0 && <p>选中可用特效后，可以在右侧保存本机预设。</p>}
        {data.saved.filter(s=>isChoice(s.kind) && s.name.includes(filter.raw)).map(s=><div key={s.name} className="dance-entry" onMouseEnter={()=>{if(demo)setSample(s);}} onFocus={()=>{if(demo)setSample(s);}}>
          <PictureChoice icon={catalog[s.kind][2]} name={s.name} help={catalog[s.kind][3]} dragType={EFFECT_DRAG}
            drag={drag(s.kind,s.name)} disabled={tools.locked} choose={()=>{tools.applyEffect(s.kind,{beats,peak,tuning:s.tuning,duration:s.duration});remember(s.kind);}} />
          <IconButton size="sm" label={'删除预设'+s.name} icon={Trash2} onClick={()=>edit(l=>({...l,saved:l.saved.filter(v=>v.name!==s.name)}))} />
        </div>)}</> :
      <PictureGroups matches={filter.matches} render={kind => {
        const [, name, icon, help] = catalog[kind];
        const favorite=data.favorites.includes(kind);
        const show=()=>{if(demo)setSample(isChoreography(kind)?{kind}:null);};
        return <div className="dance-entry" key={kind} onMouseEnter={show} onFocus={show}>
          <PictureChoice name={name} icon={icon} help={help+' · 推荐 '+recommendedBeats(kind)+' 拍'+(peakFraction(kind)?' · 可对齐爆发点':'')} dragType={EFFECT_DRAG}
            drag={drag(kind)} disabled={tools.locked} choose={()=>{tools.applyEffect(kind,{beats,peak});remember(kind);}} />
          <IconButton size="sm" role="checkbox" aria-checked={favorite} label={(favorite?'取消收藏':'收藏')+name} icon={Star} onClick={()=>edit(s=>({...s,favorites:favorite?s.favorites.filter(k=>k!==kind):[kind,...s.favorites]}))} />
        </div>;
      }} />}
      <p>可拖到机位、图片或视频的任意位置。拖动色块可跨过同轨切点，拖动两端可调时长。</p>
    </div>
  </section>;
}

function transitionIcon(name: string): LucideIcon {
  if (/fade|淡|溶/i.test(name)) return Blend;
  if (/slide|滑|推/i.test(name)) return GalleryHorizontalEnd;
  if (/wipe|擦/i.test(name)) return ScanLine;
  return ArrowRightLeft;
}

const speeds = [150, 300, 600, 1000];

export function TransitionLibrary({ tools, transitions, connected, refresh }: {
  tools: PictureTools; transitions: string[]; connected: boolean; refresh: () => void;
}) {
  const { scene, material, transitionLocked: locked } = tools;
  const filter = usePictureFilter('转场', cuts);
  const materials = useRef<HTMLDivElement>(null);
  const [duration, setDuration] = useState(300);
  const current = scene?.transition;
  const selected = !scene && Boolean(tools.clipName && tools.clipCount);
  const value = current?.durationMs ?? (tools.clipCount === 1 ? material?.duration : undefined) ?? duration;
  const names = connected ? [...new Set(transitions.filter(name => name.trim()))] : [];
  const message = locked ? '请先解锁所属轨道' : scene ? scene.sceneName : !selected ? '拖到两段素材之间' :
    tools.clipCount > 1 ? '已选 ' + tools.clipCount + ' 个片段' : tools.clipName;
  const status = !connected ? '连接 OBS 后可选择机位转场' : !names.length ? '没有读到机位转场，请刷新' :
    current && !names.includes(current.name) ? 'OBS 中找不到“' + current.name + '”，请重新选择' :
    current?.disabled ? '转场轨已停用' : '';
  const changeDuration = (durationMs: number) => {
    if (locked || durationMs === value) return;
    setDuration(durationMs);
    if (scene && current) tools.applyTransition(sceneTransition(scene, current.name, durationMs));
    if (material && !scene && tools.clipCount === 1) tools.applyMaterial(material.effect, durationMs);
  };
  return <section className="picture-library" aria-label={scene ? '机位转场' : '素材转场'}>
    <div className="picture-target">
      <span title={message}>{message}</span>
      {scene && <Button variant="ghost" size="sm" className="jump-to-cuts" onClick={() => materials.current?.scrollIntoView({ block: 'start' })}>
        素材转场 {cuts.length}
      </Button>}
      {scene && <IconButton label="刷新 OBS 转场" size="sm" icon={RefreshCw} disabled={!connected} onClick={refresh} />}
    </div>
    {filter.controls}
    <div className="picture-choices" key={(scene?.id ?? '') + '/' + filter.key}>
      <label className="transition-duration">时长<WithUnit unit="毫秒"><PropertyNumberInput className="ui-input" label="转场时长"
        key={scene?.id} min={50} max={20000} value={value} disabled={locked} onCommit={changeDuration} /></WithUnit></label>
      <div className="asset-types" role="group" aria-label="常用时长（毫秒）">
        {speeds.map(ms => <Button key={ms} variant="ghost" aria-label={ms + ' 毫秒'} aria-pressed={value === ms}
          disabled={locked} onClick={() => changeDuration(ms)}>{ms}</Button>)}
      </div>
      {scene && !filter.category && !filter.raw && <>
        <div className="picture-group-label">机位转场 · OBS</div>
        {status && <p role="status">{status}</p>}
        <PictureChoice icon={SlidersHorizontal} name="沿用 OBS" help="移除机位转场，沿用 OBS 设置"
          disabled={locked || !current} active={!current}
          choose={() => tools.applyTransition(sceneTransition(scene, ''))} />
        {names.map(name => <PictureChoice key={name} name={name} help={name} icon={transitionIcon(name)}
          disabled={locked} active={current?.name === name}
          choose={() => { if (name !== current?.name) tools.applyTransition(sceneTransition(scene, name, value)); }} />)}
      </>}
      {scene && <div ref={materials} className="picture-group-label">素材转场 · 拖到两段素材之间</div>}
      {!scene && <>
        {material?.trackHidden && <p role="status">转场轨已停用</p>}
        <PictureChoice icon={SlidersHorizontal} name="直接切换" help="移除所选素材的转场"
          disabled={!selected || locked || (!material && tools.clipCount === 1)} active={selected && !material && tools.clipCount === 1}
          choose={() => tools.applyMaterial(null, value)} />
      </>}
      <PictureGroups matches={filter.matches} render={kind => {
        const [, name, icon, help] = catalog[kind];
        return <PictureChoice key={kind} name={name} help={help + ' · 拖到两段素材之间'}
          drag={kind + '/' + value} icon={icon} disabled={false} active={selected && tools.clipCount === 1 && material?.effect === kind}
          choose={() => { if (selected && !locked && (tools.clipCount > 1 || kind !== material?.effect)) tools.applyMaterial(kind, value); }} />;
      }} />
      <p>拖到同轨两段素材的接缝，或选中后一段再点击添加。</p>
    </div>
  </section>;
}
