import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { startPresetDrag, endPresetDrag } from './preset-material-drag';
import { effectPalette, setEffectColor, resolveSelectedEffect, selectedEffectCategories, selectedEffectCatalog } from '@tb/core/link';
import { musicBpmSchema, type EffectCoverage, type EffectFormation, type EffectRecipe, type SelectedLightPreview, type SelectedLightRequest } from '@tb/schema';
import { Lightbulb, Play, Save } from 'lucide-react';
import { Button, Select, TextInput, IconButton, Notice, Popover, Switch } from '../ui';
import { useShowGate } from '../stores/show-state-store';
import { useMa2NetworkStatusStore } from '../stores/ma2-network-status-store';
import { connectSavedMa2 } from '../stores/ma2-connection-store';
import { useConsoleStop } from '../stores/ma2-audition-store';
import { LightingMaterialToolbar } from './LightingAuditionStop';
import { EffectLineEditor } from './EffectLineEditor';
import { EffectLookDiagram } from './EffectLookDiagram';
import { browseEffects, effectCardTags, effectPeriod, hasDimmer, keepEffectDimmer, periodLabel, previewLampCount } from '../view-models/selected-effect-browser';
import { PhraseMix, PresetLook, usePhrasePreview } from './PresetLook';
import { cueLocation, EffectCueDestination, useSavedEffectCue } from './EffectCueDestination';
import './ma2-stage.css';

type Destination = NonNullable<SelectedLightRequest['destination']>;
type Preview = SelectedLightPreview & { name:string; signature:string; destination: Destination };
const messageOf=(e:unknown)=>e instanceof Error?e.message:String(e);
const sections=selectedEffectCategories;
const formations:ReadonlyArray<[EffectFormation,string]>=[['original','预设队形'],['together','全排同步'],['pairs','两台并排'],['oddEven','单双交替'],['mirror','左右对称'],['fourWings','四翼镜像']];
function EffectDestination({value, busy, onChange}: {value: Destination; busy: boolean; onChange: (value: Destination) => void}) {
  return <div className="fx-line-tabs" role="group" aria-label="点选效果时">
    <Button size="sm" variant="secondary" disabled={busy} aria-pressed={value==='programmer'} onClick={()=>onChange('programmer')}>应用到 MA2</Button>
    <Button size="sm" variant="secondary" disabled={busy} aria-pressed={value==='preview'} onClick={()=>onChange('preview')}>仅试听</Button>
  </div>;
}

function EffectCategories({section, select}:{section:string;select:(value:string)=>void}) {
  return <nav className="fx-categories" aria-label="效果分类">{sections.map(s=><Button size="sm" variant="ghost" key={s}
    aria-pressed={section===s} onClick={()=>select(s)}>{s}</Button>)}</nav>;
}

type Filter = { action: string; beats: string };
const allEffects: Filter = { action: '', beats: '' };

function EffectFilters({actions, periods, filter, change, canKeep, keep, onKeep}: {
  actions: string[]; periods: number[]; filter: Filter; change: (value: Filter) => void;
  canKeep: boolean; keep: boolean; onKeep:(keep:boolean)=>void;
}) {
  return <div className="fx-filters">
    <div className="fx-line-tabs" role="group" aria-label="灯光动作">
      {['', ...actions].map(action => <Button key={action} size="sm" variant="ghost" aria-pressed={filter.action===action}
        onClick={()=>{if(filter.action!==action) change({action, beats:''});}}>{action || '全部'}</Button>)}
    </div>
    <div className="fx-line-tabs">
      {canKeep && <Switch label="无调光时沿用亮度" checked={keep} onChange={event=>onKeep(event.target.checked)}
        title="只影响不含亮度行的内置效果，关闭时亮度设为 100%"/>}
      <Select width="auto" aria-label="预设拍数" value={filter.beats} onChange={event=>change({...filter,beats:event.target.value})}>
        <option value="">全部拍数</option>
        {periods.map(value=><option key={value} value={value}>{periodLabel(value)}</option>)}
      </Select>
    </div>
  </div>;
}

function useEffectCoverage(bank: EffectRecipe[], ready: boolean, session: number | string | undefined, host: string | undefined) {
  const [coverage,setCoverage]=useState<{bank:EffectRecipe[]; result:EffectCoverage}|null>(null);
  const [selectionError,setSelectionError]=useState(''),[refresh,setRefresh]=useState(0),[showAll,setShowAll]=useState(false);
  useEffect(()=>{
    setCoverage(null);setSelectionError('');setShowAll(false);
    if(!ready || !bank.length)return;
    let current=true;
    void window.tbLink.selectedLightCoverage(bank.map(r=>r.lines.map(l=>l.attribute)))
      .then(result=>{if(current)setCoverage({bank,result});})
      .catch((cause:unknown)=>{if(current)setSelectionError(messageOf(cause));});
    return ()=>{current=false;};
  },[ready,bank,refresh,session,host]);
  return { selection: coverage?.bank===bank ? coverage.result : null, selectionError, showAll, setShowAll,
    refresh:()=>setRefresh(v=>v+1) };
}

function EffectHelp({issue, status, connected, waiting, busy, connect, selection, available, total, canRefresh, refresh, showAll, toggleAll, lastSave}: {
  issue:string; status:string; connected:boolean; waiting:boolean; busy:boolean; connect:()=>void;
  selection:EffectCoverage|null; available:number; total:number; canRefresh:boolean; refresh:()=>void;
  showAll:boolean; toggleAll:()=>void; lastSave:string;
}) {
  const bulb=useRef<HTMLButtonElement>(null);
  const [helpOpen,setHelpOpen]=useState(false);
  return <>
      <IconButton ref={bulb} icon={Lightbulb} variant="ghost" className="fx-help-toggle" data-attention={Boolean(issue)}
        label={issue ? '效果提示，有待处理的问题' : '效果提示'} aria-haspopup="dialog" aria-expanded={helpOpen} onClick={()=>setHelpOpen(!helpOpen)}/>
    {helpOpen && <Popover anchor={bulb.current} label="效果提示" className="fx-help" onClose={()=>setHelpOpen(false)}>
      <strong>效果提示</strong>
      <p role="status">{issue || status || '在 MA2 上按顺序选灯，点效果卡片即可应用。拖到时间线可放置 Cue。'}</p>
      {!connected && <Button variant="secondary" disabled={busy || waiting} onClick={connect}>连接控台</Button>}
      {canRefresh && <>
        {selection && <small>已选 {selection.total} 台灯 · 可用 {available}/{total}</small>}
        <div className="stage-actions">
          <Button size="sm" variant="secondary" disabled={busy} onClick={refresh}>刷新选灯</Button>
          {!!selection?.total && available<total && <Button size="sm" variant="ghost" aria-pressed={showAll} onClick={toggleAll}>{showAll?'只看可用':'查看全部'}</Button>}
        </div>
      </>}
      {lastSave && <small>{lastSave}</small>}
    </Popover>}
  </>;
}

function effectRequest(recipe: EffectRecipe, formation: EffectFormation, size: number, reverse: boolean,
  bpm: string, destination: Destination, once: boolean, keep: boolean): SelectedLightRequest {
  return {effect: recipe.key, lines: recipe.lines, beats: recipe.beats, bpm: Number(bpm), formation, size, reverse, destination,
    ...(keepEffectDimmer(recipe,keep) && {keepDimmer:true}), once: once && recipe.performance?.use==='炸点'};
}

// Login alone must not start a Show read. After an operator read, prepare the
// code while the workbench is open. The preset pane itself requests coverage.
export function usePreparePresets(notify: (message: string, tone: 'error') => void) {
  const status = useMa2NetworkStatusStore(s => s.status);
  const gate = useShowGate('ma2.sync.write');
  const ready = status?.state === 'connected' && !status.awaitingRead && !status.error && gate.kind !== 'wait';
  const report = useRef(notify);
  report.current = notify;
  useEffect(() => {
    if (!ready) return;
    let current = true;
    void window.tbLink.prepareSelectedLights().catch((cause: unknown) => {
      if (current) report.current(messageOf(cause), 'error');
    });
    return () => { current = false; };
  }, [ready, status?.connection, status?.settings?.host]);
}
function usePresetStop(owned:{current:string}, released:()=>void, report:(reason:string)=>void) {
  const generation=useRef(0);
  const pending=useRef(new Map<string,Promise<void>>());
  function stop(id:string):Promise<void> {
    const existing=pending.current.get(id);
    if (existing) return existing;
    const task=window.tbLink.stopSelectedLightEffect(id).then(()=>{
      if (owned.current===id) { owned.current='';released(); }
    }).finally(()=>pending.current.delete(id));
    pending.current.set(id,task);
    return task;
  }
  useConsoleStop(()=>{
    generation.current++;
    const id=owned.current;
    if (id) void stop(id).catch((cause:unknown)=>{ if (owned.current===id) report(messageOf(cause)); });
  });
  return {generation,stop};
}
function useReadPreview(preview:Preview|null, owned:{current:string}, setPreview:(value:null)=>void,
  setConfirmed:(value:boolean)=>void, setError:(message:string)=>void, setFinished:(value:boolean)=>void) {
  useEffect(()=>{
    if(!preview)return;
    let ended=false,timer:number;
    const id=preview.id;
    async function check(){
      try{
        const state=await window.tbLink.readStageIdentification(id);
        if(ended)return;
        if(state==='active'||state==='finished'){setFinished(state==='finished');timer=window.setTimeout(()=>void check(),2000);}
        else{owned.current='';setPreview(null);setConfirmed(false);}
      }catch(cause){if(!ended){setConfirmed(false);setError(messageOf(cause));}}
    }
    timer=window.setTimeout(()=>void check(),preview.checkAfterMs);
    return ()=>{ended=true;window.clearTimeout(timer);};
  },[preview,owned,setPreview,setConfirmed,setError,setFinished]);
}
function usePresetLibrary(section:string, filter:Filter, ready:boolean, connected:boolean,
  session:number|undefined, host:string|undefined, version:string|null|undefined) {
  const [revision,reload]=useState(0);
  // Never expose cards from the previous console, even during the first render after a change.
  const request=useMemo(()=>section==='MA2 原厂' ? {connected,session,host,version,revision} : null,
    [section,connected,session,host,version,revision]);
  const [library,setLibrary]=useState<{request:NonNullable<typeof request>; rows:EffectRecipe[]; error:string}>();
  const loaded=library?.request===request ? library : undefined;
  useEffect(()=>{
    if(!request)return;
    let current=true;
    void window.tbLink.readSelectedLightLibrary().then(rows=>{
      if(current)setLibrary({request,rows,error:''});
    }).catch((cause:unknown)=>{
      if(current)setLibrary({request,rows:[],error:messageOf(cause)});
    });
    return ()=>{current=false;};
  },[request]);
  const groups=selectedEffectCatalog[section];
  const bank=useMemo(()=>groups ? Object.values(groups).flat() : loaded?.rows ?? [],[groups,loaded]);
  const coverage=useEffectCoverage(bank,ready,session,host);
  const {selection,showAll}=coverage;
  const results=useMemo(()=>browseEffects(bank,groups?.[filter.action],filter.beats,selection,showAll),
    [bank,groups,filter,selection,showAll]);
  const factory=request ? {connected,loading:!loaded,error:loaded?.error,count:bank.length,reload:()=>reload(v=>v+1)} : null;
  return {factory,groups,bank,...coverage,...results};
}

function FactoryStatus({factory, busy, waiting, connect}: {
  factory: NonNullable<ReturnType<typeof usePresetLibrary>['factory']>;
  busy: boolean; waiting: boolean; connect: () => void;
}) {
  if (factory.loading) return <div className="fx-feedback" role="status">正在读取 MA2 原厂预设…</div>;
  const connection = !factory.connected &&
    <Button size="sm" variant="secondary" disabled={busy || waiting} onClick={connect}>连接控台</Button>;
  if (factory.error) return <Notice tone="error" actions={<div className="fx-line-tabs">
    {connection}
    <Button size="sm" variant="secondary" disabled={busy} onClick={factory.reload}>重新读取</Button>
  </div>}>{factory.error}</Notice>;
  if (factory.connected) return null;
  return <div className="fx-line-tabs fx-feedback" role="status">
    离线预览 · {factory.count} 个原厂预设，连接 MA2 并选灯后可应用或试听。
    {connection}
  </div>;
}

export function LiveRigWorkspace({children}:{children?:ReactNode}) {
  const gate=useShowGate('ma2.sync.write');
  const connection=useMa2NetworkStatusStore(s=>s.status);
  const connected=connection?.state==='connected';
  const wait=gate.kind==='wait'?gate.message:'';
  const [bpm,setBpm]=useState('128'),[size,setSize]=useState(100),[reverse,setReverse]=useState(false);
  const [formation,setFormation]=useState<EffectFormation>('original');
  const [destination, setDestination] = useState<Destination>('programmer');
  const [section,setSection]=useState(sections[0]!);
  const [filter,setFilter]=useState(allEffects);
  const [lamps,setLamps]=useState(0),[keep,setKeep]=useState(false);
  const [once,setOnce]=useState(true),[finished,setFinished]=useState(false);
  const canPrepare=connected && !wait;
  const {factory,groups,bank,selection,selectionError,refresh,showAll,setShowAll,periods,matching,total,available,visible}
    =usePresetLibrary(section,filter,canPrepare,connected,connection?.connection,connection?.settings?.host,connection?.version);
  const [recipe,setRecipe]=useState(bank[0]!);
  const [original,setOriginal]=useState(recipe);
  const [preview,setPreview]=useState<Preview|null>(null),[busy,setBusy]=useState(false);
  const [saved,setSaved]=useState<number|null>(null),[error,setError]=useState(''),[confirmed,setConfirmed]=useState(false);
  const [choosing, setChoosing] = useState(false);
  const {last, saving, save} = useSavedEffectCue();
  const advanced=useRef<HTMLDetailsElement>(null);
  const mounted=useRef(true),working=useRef(false),owned=useRef('');
  const {generation:stopGeneration, stop:stopPreset}=usePresetStop(owned,()=>{
    if (mounted.current) { setPreview(null);setSaved(null);setConfirmed(false); }
  },setError);
  useEffect(()=>{
    const first=visible[0]?.recipe;
    if(!first || visible.some(row=>row.recipe===original))return;
    // 刷新选灯后保留本次微调，主动切换到其他动作或拍数时才换预设。
    if(matching.some(row=>row.recipe===original) && (preview || busy || recipe!==original || size!==100 || reverse || formation!=='original'))return;
    setOriginal(first);setRecipe(first);setSize(100);setFormation('original');setReverse(false);
  },[visible,matching,original,preview,busy,recipe,size,reverse,formation]);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;if(owned.current)void window.tbLink.stopStageIdentification(owned.current).catch(console.error);};
  },[]);
  useReadPreview(preview,owned,setPreview,setConfirmed,setError,setFinished);
  async function perform(task:()=>Promise<void>){
    if(working.current)return;
    working.current=true;setBusy(true);setError('');
    try{await task();}catch(cause){if(mounted.current)setError(messageOf(cause));}
    finally{working.current=false;if(mounted.current)setBusy(false);}
  }
  const defaults=(r:EffectRecipe)=>effectRequest(r,'original',100,false,bpm,destination,once,keep);
  const current=effectRequest(recipe,formation,size,reverse,bpm,destination,once,keep);
  const signature=JSON.stringify(current), valid=musicBpmSchema.safeParse(Number(bpm)).success;
  const matches=confirmed && preview?.signature===signature;
  const diagram=useMemo(()=>({...recipe,lines:resolveSelectedEffect({effect:recipe.key,bpm:120,lines:recipe.lines,
    beats:recipe.beats,size,formation,reverse}).lines}),[recipe,size,formation,reverse]);
  const expanded=filter.action==='八拍线条';
  const look=usePhrasePreview(diagram,visible.find(row=>row.recipe===original)?.count,lamps,expanded);
  async function play(r:EffectRecipe,input:SelectedLightRequest){
    const generation=stopGeneration.current;
    setConfirmed(false);
    const result=await window.tbLink.previewSelectedLights(input);
    if(!mounted.current){await window.tbLink.stopStageIdentification(result.id);return;}
    owned.current=result.id;
    if (generation !== stopGeneration.current) { await stopPreset(result.id); return; }
    setSaved(null);setFinished(false);setConfirmed(true);setPreview({...result,name:r.name,signature:JSON.stringify(input),destination});
  }
  function select(r:EffectRecipe){
    setOriginal(r);setRecipe(r);setSize(100);setFormation('original');setReverse(false);setError('');setSaved(null);
    const reason = wait || (!connected ? '控台未连接，点「连接控台」后再点效果。' : !valid ? '请先把 BPM 设为 1 到 999。' : '');
    if(reason)setError(reason);
    else void perform(()=>play(r,defaults(r)));
  }
  const saveWait = wait || (!connected ? '先连接 MA2 控台。' : busy ? '正在等待控台回应。'
    : saved !== null ? '本次效果已保存。' : !matches ? '选好位置后，回到效果页点选要保存的效果。' : '');
  const issue = wait || (!connected ? '控台未连接。连接 MA2 后再点效果。' : '')
    || error || (!valid ? '速度 BPM 可填 1 到 999。' : '')
    || selectionError || factory?.error
    || (selection?.total === 0 ? '请在 MA2 上按顺序选灯，再刷新选灯。' : '')
    || (total>0 && !showAll && available===0 ? '当前灯具用不了这组效果。请切换分类，或换灯后刷新选灯。' : '')
    || (preview?.skipped ? '有 ' + preview.skipped + ' 台灯缺少效果所需的属性，已跳过。' : '');
  const status = busy ? '正在与控台核对…' : saved !== null ? '已保存到 Sequence ' + saved + ' · Cue 1'
    : preview && finished ? '本次炸点已结束，可再次点选或保存为 Cue。' : preview ? (preview.destination === 'preview' ? '正在试听' : '已发送至 MA2') + '「' + preview.name + '」 · ' + preview.count + ' 台灯' : '';
  const connect=()=>void perform(async()=>{const next=await connectSavedMa2();useMa2NetworkStatusStore.setState({status:next});});
  return <section className="stage-page rig-workspace fx-workspace" aria-label="预设效果工作区">
    <LightingMaterialToolbar className="fx-toolbar" label="预设效果工具栏">
      <EffectCategories section={section} select={next=>{
        if(next!==section){setSection(next);setFilter(allEffects);}
      }}/>
      {visible.some(row=>row.recipe.performance?.use==='炸点')&&<div className="fx-line-tabs" role="group" aria-label="点选炸点时">
        <small>炸点</small>
        <Button variant="secondary" size="sm" aria-pressed={once} onClick={()=>setOnce(true)}>只跑一次</Button>
        <Button variant="secondary" size="sm" aria-pressed={!once} onClick={()=>setOnce(false)}>循环</Button>
      </div>}
      <div className="fx-toolbar-actions">
        <Button icon={Save} variant="primary" onClick={()=>{setError('');setChoosing(true);}}>保存为 Cue</Button>
        <EffectHelp issue={issue} status={status} connected={connected} waiting={!!wait} busy={busy}
          connect={connect}
          selection={selection} available={available} total={total} canRefresh={canPrepare && bank.length>0}
          refresh={()=>{setError('');refresh();}} showAll={showAll} toggleAll={()=>setShowAll(!showAll)}
          lastSave={last ? '上次保存「'+last.name+'」 · '+cueLocation(last)+' · Sequence '+last.sequence+' · Cue 1' : ''}/>
      </div>
    </LightingMaterialToolbar>
    <EffectCueDestination open={choosing} initial={last} wait={saveWait} busy={saving} error={error}
      onClose={()=>setChoosing(false)} onSave={target=>void perform(async()=>{
        if (!preview || saveWait) throw new Error(saveWait || '请先试听要保存的效果');
        await save(target, preview, sequence=>{setSaved(sequence);setChoosing(false);});
      })}/>
    <div className="fx-layout"><div className="fx-library">
      {groups && <EffectFilters actions={Object.keys(groups)} periods={periods} filter={filter} change={setFilter}
        canKeep={visible.some(row=>!hasDimmer(row.recipe))} keep={keep} onKeep={setKeep}/>}
      {children}
      {factory && <FactoryStatus factory={factory} busy={busy} waiting={!!wait} connect={connect}/>}
      {total>0 && !visible.length && <div className="fx-line-tabs" role="status">
        当前选灯用不了这组效果。
        <Button size="sm" variant="secondary" onClick={()=>setShowAll(true)}>查看全部</Button>
      </div>}
      <div className="fx-grid" data-phrases={expanded}>{visible.map(({recipe:r,count,period})=>{
        const tags=groups ? effectCardTags(r,section) : '';
        const hint=(groups ? periodLabel(period)+' · ' : '')+(r.performance?.pattern ?? r.cardHint ?? r.description);
        return <Button key={r.key} variant="secondary" disabled={busy}
        draggable={canPrepare && valid && !busy} onDragEnd={endPresetDrag}
        onDragStart={event=>startPresetDrag(event.dataTransfer,r.name,r.key===recipe.key ? current : defaults(r))}
        title={r.description} className="fx-card effect-pad" aria-label={r.name} aria-description={[tags,hint].filter(Boolean).join(' · ')} aria-pressed={recipe.key===r.key} onClick={()=>select(r)}>
        <EffectLookDiagram recipe={r} count={previewLampCount(r,count,lamps)} hover bpm={valid?Number(bpm):120}/>
        <span className="fx-card-title"><strong>{r.name}</strong>{tags && <small>{tags}</small>}</span>
        <small className="fx-pattern">{hint}</small>
        {!!selection?.total&&count!==selection.total&&<small>{count?`${count} 台可用`:'当前选灯缺少所需属性'}</small>}</Button>;
      })}</div>
      {expanded && visible.length>0 && look.buttons && <div className="fx-phrase-row">
        <small>{recipe.name} · 点拍号定格，再点一次继续</small>{look.buttons}
      </div>}
    </div>
    {visible.length>0 && <aside className="fx-inspector">
      <PresetLook recipe={diagram} lamps={lamps} setLamps={setLamps} auto={look.auto} freeze={look.freeze}
        single={current.once===true} trigger={matches ? preview?.id : undefined} ended={matches && finished} bpm={valid?Number(bpm):120}>
        {!expanded && look.buttons}
      </PresetLook>
      <p>{recipe.description}</p>
      <EffectDestination value={destination} busy={busy} onChange={setDestination}/>
      <fieldset disabled={busy} className="fx-fields">
        <PhraseMix recipe={recipe} change={setRecipe}/>
        <label>速度 BPM<TextInput aria-label="跑灯速度 BPM" type="number" min="1" max="999" value={bpm} onChange={e=>setBpm(e.target.value)}/></label>
        <label>{effectPeriod(recipe) ? '一圈拍数' : '每两灯拍数'}<TextInput type="number" step="any" min="0.03125" max="1024" key={recipe.key+String(recipe.beats)} defaultValue={recipe.beats}
          onBlur={e=>{const v=e.currentTarget.valueAsNumber;if(Number.isFinite(v)&&v>=0.03125&&v<=1024)setRecipe({...recipe,beats:v});else e.currentTarget.value=String(recipe.beats);}}/></label>
        <label>队形<Select value={formation} onChange={e=>setFormation(formations.find(([k])=>k===e.target.value)![0])}>{formations.map(([k,v])=><option key={k} value={k}>{v}</option>)}</Select></label>
        <label>方向<Select value={reverse?'back':'front'} onChange={e=>setReverse(e.target.value==='back')}><option value="front">按预设方向</option><option value="back">反向运行</option></Select></label>
        {['COLORRGB1','COLORRGB2','COLORRGB3'].every(attr=>recipe.lines.some(l=>l.attribute===attr))&&(['low','high'] as const).map(end=>{
          const values=['COLORRGB1','COLORRGB2','COLORRGB3'].map(attr=>Math.round(recipe.lines.find(l=>l.attribute===attr)![end]*2.55));
          const match=effectPalette.findIndex(c=>c.rgb.every((v,i)=>v===values[i]));
          return <label key={end}>{end==='low'?'起始配色':'结束配色'}<Select value={match} onChange={e=>{const swatch=effectPalette[Number(e.target.value)];if(swatch)setRecipe({...recipe,lines:setEffectColor(recipe.lines,end,swatch.rgb)});}}>
            <option value={-1} disabled>预设配色</option>{effectPalette.map((c,i)=><option key={c.name} value={i}>{c.name}</option>)}</Select></label>;
        })}
        <label className="fx-size">幅度 {size}%<input type="range" aria-label="效果幅度" min="0" max="200" step="5" value={size} onChange={e=>setSize(e.target.valueAsNumber)}/></label>
      </fieldset>
      <Button icon={Play} variant="secondary" disabled={busy||!!wait||!connected||!valid} onClick={()=>void perform(()=>play(recipe,current))}>{destination==='programmer'?'应用当前设置':'试听调整'}</Button>
      <Button variant="ghost" size="sm" onClick={()=>{if(advanced.current){advanced.current.open=true;advanced.current.scrollIntoView({block:'start'});advanced.current.querySelector('summary')?.focus();}}}>逐行编辑效果</Button>
    </aside>}</div>
    {visible.length>0 && <details ref={advanced} className="fx-advanced"><summary>高级编辑 · {recipe.lines.length} 行效果</summary>
      <fieldset disabled={busy}><EffectLineEditor key={recipe.key} lines={recipe.lines} onChange={lines=>setRecipe({...recipe,lines})}/></fieldset>
      <Button size="sm" variant="ghost" disabled={busy} onClick={()=>{setRecipe(original);setFormation('original');setSize(100);setReverse(false);}}>恢复预设参数</Button>
    </details>}
  </section>;
}
