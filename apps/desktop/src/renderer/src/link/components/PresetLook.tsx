import { useEffect, useState, type ReactNode } from 'react';
import type { EffectRecipe } from '@tb/schema';
import { isLinePhrase, phraseOptions } from '@tb/core/link';
import { Button, Select } from '../ui';
import { phraseVariation, previewLampCount } from '../view-models/selected-effect-browser';
import { EffectLookDiagram } from './EffectLookDiagram';

export function usePhrasePreview(recipe:EffectRecipe, count:number|undefined, lamps:number, expanded:boolean) {
  const [fixed,setBeat]=useState<number>();
  useEffect(()=>setBeat(undefined),[recipe.key,recipe.beats]);
  const auto=previewLampCount(recipe,count,0);
  if(!isLinePhrase(recipe) || recipe.beats!==8)return {auto,freeze:undefined,buttons:null};
  const buttons=<div className={expanded?'fx-beats fx-frames':'fx-beats'} role="group" aria-label="逐拍定格，再点一次继续">
    {Array.from({length:8},(_,index)=><Button key={index} size="sm" variant={expanded?'secondary':'ghost'} aria-pressed={fixed===index}
      title={'定格第 '+(index+1)+' 拍，再点一次继续'} aria-label={'第 '+(index+1)+' 拍'}
      onClick={()=>setBeat(fixed===index?undefined:index)}>
      {expanded && <EffectLookDiagram recipe={recipe} count={lamps || auto} freeze={index/8}/>}
      {index+1}
    </Button>)}
  </div>;
  return {auto,freeze:fixed===undefined?undefined:fixed/8,buttons};
}

export function PresetLook({recipe, auto, lamps, setLamps, bpm, single, trigger, ended,freeze,children}: {
  recipe: EffectRecipe; auto:number; lamps: number; setLamps: (value:number)=>void;
  freeze:number|undefined; children:ReactNode;
  bpm:number; single:boolean; trigger:string|undefined; ended:boolean;
}) {
  return <>
    <div className="fx-heading">
      <h2>{recipe.name}</h2>
      <Select width="auto" aria-label="示意灯数" title="只改变示意图，实际以控台选灯为准" value={lamps}
        onChange={event=>setLamps(Number(event.target.value))}>
        <option value={0}>示意 {auto} 束</option>
        {[4,6,8,10,12,16].map(n=><option key={n} value={n}>{n} 束</option>)}
      </Select>
    </div>
    <div className="fx-stage">
      <EffectLookDiagram recipe={recipe} count={lamps || auto} animate single={single} trigger={trigger}
        ended={ended} bpm={bpm} freeze={freeze}/>
    </div>
    {children}
  </>;
}

export function PhraseMix({recipe, change}:{recipe: EffectRecipe; change: (recipe: EffectRecipe)=>void}) {
  if(!isLinePhrase(recipe))return null;
  const dim=recipe.lines.find(line=>line.attribute==='DIM');
  const options=phraseOptions(recipe.key)!;
  const rhythm=!dim?'keep':dim===options.chase?'chase':dim===options.flash?'flash':'custom';
  const rgb=recipe.lines.filter(line=>line.attribute.startsWith('COLORRGB'));
  return <>
    <label>亮度节奏<Select value={rhythm} onChange={event=>{
      const value=event.target.value;
      if(value==='keep'||value==='flash'||value==='chase')change(phraseVariation(recipe,value));
    }}>
      <option value="chase">跑灯</option><option value="flash">碎闪</option>
      <option value="keep">沿用亮度</option>
      {rhythm==='custom' && <option value="custom" disabled>自定义</option>}
    </Select></label>
    <label>颜色变化<Select value={rgb.length?'color':'clearColor'}
      onChange={event=>change(phraseVariation(recipe,event.target.value==='color'?'color':'clearColor'))}>
      <option value="clearColor">沿用颜色</option><option value="color">走色</option>
    </Select></label>
  </>;
}
