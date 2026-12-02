import { useMemo, useRef, useState } from 'react';
import { songBeats, songLightAlternatives, songLightCompiler, songLightPlan, songLightStep } from '@tb/core/link';
import type { RundownItem, SongLightChoice, SongStageSnapshot } from '@tb/schema';
import { Button, Select } from '../ui';
import { useSongWaveform, type ReferenceWaveformSource } from './ReferenceWaveform';
import { SongLightButton } from './SongLightButton';
import { SongLightPreview } from './SongLightPreview';
import { Ma3dStagePreview } from './Ma3dStagePreview';
import './song-light-workspace.css';

type Props = {
  song: RundownItem; source: ReferenceWaveformSource | null; blocked: boolean; onMusic: () => void;
  notify: (message: string, tone?: 'info'|'error') => void;
};
const message = (e: unknown) => e instanceof Error ? e.message : String(e);

export function SongLightWorkspace({ song, source, blocked, onMusic, notify }: Props) {
  const music=songBeats(song);
  const {waveform,error}=useSongWaveform(source);
  const [palette,setPalette]=useState<SongLightChoice['palette']|'auto'>('auto');
  const measured=useMemo(()=>music.state==='ready' && waveform ? songLightPlan(music,waveform) : [],[music,waveform]);
  const phrases=useMemo(()=>palette==='auto' ? measured : measured.map(p=>({...p,palette})),[measured,palette]);
  const [stageSource,setSource]=useState<'local'|'console'>('local');
  const [stage,setStage]=useState<SongStageSnapshot | null>(null);
  const [reading,setReading]=useState(false), pending=useRef(false);
  const [failure,setFailure]=useState('');
  const [at,setAt]=useState(0);
  const [picks,setPicks]=useState(new Map<string,SongLightChoice['option']>());
  const active=phrases.find(p=>p.atMs===at) ?? phrases[0];
  const read=async()=>{
    if (pending.current || blocked) return;
    pending.current=true; setReading(true); setStage(null); setFailure('');
    try {
      if (typeof window.tbLink.readSongLightStage!=='function') throw new Error('请保存当前工程并重启开发版，让新的舞台预览生效。');
      setStage(await window.tbLink.readSongLightStage(stageSource)); }
    catch (e) { setFailure(message(e)); notify(message(e),'error'); }
    finally {pending.current=false;setReading(false);}
  };
  const prepared=useMemo(()=>{
    if (!stage || music.state!=='ready') return null;
    try {
      const compile=songLightCompiler(stage.inventory);
      return { rows:phrases.map(phrase=>songLightAlternatives(phrase.scene).map(alt=>{
        const choice={...phrase,option:alt.option};
        try { return {...alt, cue:compile(songLightStep(music,choice)),error:''}; }
        catch(e) { return {...alt,cue:null,error:message(e)}; }
      })), error:''};
    } catch(e) { return {rows:[],error:message(e)}; }
  },[stage,music,phrases]);
  const key=(p:SongLightChoice)=>[stage?.key,p.atMs,p.scene,p.intensity,p.texture].join('/');
  const chosen=phrases.map((p,i)=>{
    const valid=prepared?.rows[i]?.filter(a=>a.cue);
    return valid?.find(a=>a.option===picks.get(key(p))) ?? valid?.[0];
  });
  const draft=stage && phrases.length && chosen.every(a=>a?.cue) ? { stageSource,stageKey:stage.key,
    choices:phrases.map(({atMs,scene,intensity,texture,palette:color},i)=>({atMs,scene,intensity,texture,palette:color,option:chosen[i]!.option})) } : null;
  const index=active ? phrases.indexOf(active) : -1;
  const status=error ?? (music.state==='stale' ? music.reason : music.state!=='ready' ? '请先识别当前歌曲的节拍。' :
    !waveform ? '正在读取歌曲波形…' : !phrases.length ? '当前音乐没有可用于换景的有声乐句和连续强拍。' :
    '《'+song.title+'》 · '+music.bpm+' BPM · '+phrases.length+' 个乐句画面 · '+music.beats.filter(b=>b.strong).length+' 个强拍 Cue');
  return <section className="song-light-workspace" aria-label="歌曲编灯">
    <Ma3dStagePreview />
    <div className="song-light-controls">
      <Button onClick={onMusic} disabled={!song.referenceAudio}>音乐识别</Button>
      <Select aria-label="舞台模型" value={stageSource} disabled={reading} onChange={e=>{ setSource(e.currentTarget.value==='local'?'local':'console'); setStage(null);setFailure(''); }}>
        <option value="local">本机 MA 3D（onPC）</option><option value="console">控台当前舞台</option>
      </Select>
      <Button disabled={blocked || !phrases.length} loading={reading} onClick={()=>void read()}>{reading?'正在核对灯位':'读取舞台预览'}</Button>
      <Select aria-label="全曲主色" value={palette} onChange={e=>{
        const v=e.currentTarget.value;
        if (v==='red' || v==='amber' || v==='blue' || v==='auto') setPalette(v);
      }}>
        <option value="auto">自动主色</option><option value="red">红色</option><option value="amber">琥珀色</option><option value="blue">蓝色</option>
      </Select>
      <SongLightButton itemId={song.id} draft={draft || null} disabled={blocked || reading || !!error} notify={notify}/>
    </div>
    <p role="status">{status}{stage && ' · '+stage.stageShow}</p>
    {(failure || prepared?.error) && <p role="alert">{failure || prepared?.error}</p>}
    {phrases.length>0 && <div className="song-light-phrases" aria-label="乐句">
      {phrases.map(p=><Button key={p.atMs} size="sm" variant={p===active?'secondary':'ghost'} aria-pressed={p===active} onClick={()=>setAt(p.atMs)}>
        {(p.atMs/1000).toFixed(2)} 秒 · {p.reason}
      </Button>)}
    </div>}
    {active && <p>{(active.atMs/1000).toFixed(2)} 至 {((phrases[index+1]?.atMs ?? source?.durationMs ?? active.atMs)/1000).toFixed(2)} 秒 · {active.reason}
      {active.relatedAtMs!==undefined && '（呼应 '+(active.relatedAtMs/1000).toFixed(2)+' 秒）'}</p>}
    {active && stage && <div className="song-light-options" aria-label="当前乐句的候选画面">
      {prepared?.rows[index]?.map(a=><Button key={a.option} disabled={!a.cue} aria-pressed={chosen[index]?.option===a.option}
        onClick={()=>setPicks(prev=>new Map(prev).set(key(active),a.option))}>
        {a.cue && <SongLightPreview cue={a.cue} inventory={stage.inventory}/>}
        <span>{a.name}</span><small>{a.error || (a.cue?.lamps.filter(l=>l.dim.some(v=>v>0)).length ?? 0)+' 台亮灯'}</small>
      </Button>)}
    </div>}
  </section>;
}
