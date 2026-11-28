import { describe, expect, it } from 'vitest';
import { effectRecipeSchema, selectedLightRequestSchema } from '@tb/schema';
import { selectedEffectCategories, selectedEffectCategory, selectedLightEffects, resolveSelectedEffect } from './selected-light-effects';
import { effectPalette, setEffectColor } from './effect-palette';

describe('按控台选区编排效果',()=>{
  it('每个内置效果都有可进入的效果分类，副歌和炸点单列',()=>{
    const categories=new Set(selectedLightEffects.map(selectedEffectCategory));
    expect(categories).toEqual(new Set(selectedEffectCategories.filter(name=>name!=='MA2 原厂')));
    for(const use of ['副歌','炸点'] as const){
      expect(selectedLightEffects.filter(r=>selectedEffectCategory(r)===use)).toHaveLength(35);
      expect(selectedLightEffects.filter(r=>selectedEffectCategory(r)===use).map(r=>r.key))
        .toEqual(selectedLightEffects.filter(r=>r.performance?.use===use).map(r=>r.key));
    }
  });
  it('成品都有完整的效果行。飞出共用一条曲线的两个分支，扇面折返时两翼反向',()=>{
    expect(new Set(selectedLightEffects.map(r=>r.key)).size).toBe(selectedLightEffects.length);
    const patterns = new Set<string>();
    for (const recipe of selectedLightEffects) {
      expect(effectRecipeSchema.parse(recipe)).toEqual(recipe);
      const request = selectedLightRequestSchema.parse({
        effect: recipe.key, lines: recipe.lines, beats: recipe.beats, bpm: 128,
        size: 100, formation: 'original', reverse: false,
      });
      const pattern = resolveSelectedEffect(request);
      expect(pattern).toEqual(resolveSelectedEffect({ effect: recipe.key, bpm: 128 }));
      expect(patterns.has(JSON.stringify(pattern)), recipe.name).toBe(false);
      patterns.add(JSON.stringify(pattern));
    }
    const fly=resolveSelectedEffect({effect:'Flyout',bpm:128});
    expect(fly.lines.map(l=>[l.attribute,l.form,l.graph])).toEqual([['DIM','Flyout',0],['TILT','Flyout',1]]);
    expect(resolveSelectedEffect({effect:'Fan_Bloom',bpm:128}).lines[0]).toMatchObject({wings:2,mirrorAxis:true});
  });
  it('五类灯各有二十七种编排，符合代表灯型的通道，单色频闪也能工作', () => {
    const axes = ['DIM', 'PAN', 'TILT', 'ZOOM'];
    const colors = ['COLORRGB1', 'COLORRGB2', 'COLORRGB3'];
    const attributes = {
      光束灯: axes, 响尾蛇: ['DIM', 'TILT', 'ZOOM', ...colors, 'COLORRGB5'],
      龙卷风: [...axes, ...colors], 长条频闪: ['DIM', ...colors], 切割灯: [...axes, 'IRIS', 'FROST'],
    };
    for (const [section, supported] of Object.entries(attributes)) {
      const bank = selectedLightEffects.filter(r => r.section === section);
      expect(bank, section).toHaveLength(27);
      for(const use of ['副歌','炸点'])expect(bank.filter(r=>r.performance?.use===use),section+use).toHaveLength(3);
      for (const recipe of bank) expect(recipe.lines.every(l => supported.includes(l.attribute)), recipe.name).toBe(true);
    }
    expect(selectedLightEffects.filter(r => r.section === '长条频闪' && r.lines.every(l => l.attribute === 'DIM'))).toHaveLength(23);
  });
  it('调幅度、队形和方向保留原预设，编辑后可带入试听',()=>{
    const original=selectedLightEffects.find(r=>r.key==='Pos_Circle')!;
    const modified=resolveSelectedEffect({effect:original.key,bpm:96,size:50,reverse:true,formation:'oddEven'});
    expect(modified.lines[0]).toMatchObject({low:-3.5,high:3.5,groups:2,reverse:true});
    expect(original.lines[0]).toMatchObject({low:-7,groups:0,reverse:false});
    expect(selectedLightRequestSchema.safeParse({effect:'local',bpm:120,beats:2,lines:[modified.lines[0],modified.lines[0]]}).success).toBe(false);
  });
  it('双色配色让三色同相，使用色卡精确的 RGB 值',()=>{
    const lines=selectedLightEffects.find(r=>r.key==='Col_Rainbow')!.lines;
    const swatch=effectPalette.find(c=>c.name==='暖白')!;
    const changed=setEffectColor(lines,'high',swatch.rgb);
    expect(changed.map(l=>Math.round(l.high*255/100))).toEqual(swatch.rgb);
    expect(changed.map(l=>l.phase)).toEqual([0,0,0]);
    expect(lines.map(l=>l.phase)).toEqual([0,120,240]);
  });
});
