import { describe, expect, it } from 'vitest';
import { effectRecipeSchema, selectedLightRequestSchema } from '@tb/schema';
import { selectedEffectCategories, selectedEffectCatalog, selectedLightEffects, resolveSelectedEffect } from './selected-light-effects';
import { effectPalette, setEffectColor } from './effect-palette';

describe('按控台选区编排效果',()=>{
  it('每个预设按主动作出现一次，副歌和炸点保留在原来的预设上',()=>{
    expect(selectedEffectCategories).toEqual(['跑灯','TP 轴','走色','碎闪','明暗','光束','MA2 原厂']);
    const recipes = Object.values(selectedEffectCatalog).flatMap(groups => Object.values(groups).flat());
    expect(recipes.map(r=>r.key).sort()).toEqual(selectedLightEffects.map(r=>r.key).sort());
    for (const [name,groups] of Object.entries(selectedEffectCatalog)) {
      const bank = Object.values(groups).flat();
      expect(bank.length,name).toBeGreaterThan(0);
      expect(bank.length,name).toBeLessThanOrEqual(128);
      expect(Object.values(groups).every(group=>group.length>0)).toBe(true);
    }
    for(const use of ['副歌','炸点'] as const){
      expect(recipes.filter(r=>r.performance?.use===use)).toHaveLength(35);
    }
  });
  it('复合效果放在主要动作下，动作所需属性必须存在',()=>{
    for (const [category, attribute] of Object.entries({
      'TP 轴': /^(PAN|TILT)$/, 走色: /^COLOR/, 跑灯: /^DIM$/, 明暗: /^DIM$/, 光束: /^(IRIS|FROST|ZOOM)$/, 碎闪: /^(DIM|COLOR)/,
    })) {
      for (const recipe of Object.values(selectedEffectCatalog[category]!).flat()) {
        expect(recipe.lines.some(line=>attribute.test(line.attribute)),recipe.name).toBe(true);
      }
    }
    expect(selectedEffectCatalog['TP 轴']!.交叉!.map(r=>r.name)).toContain('交叉定格');
    expect(selectedEffectCatalog.跑灯!.交叉!.map(r=>r.name)).toContain('穿心换边');
    expect(selectedEffectCatalog.碎闪!.双闪!.map(r=>r.name)).toContain('左右双敲');
    expect(selectedEffectCatalog.明暗!.渐亮渐暗!.find(r=>r.name==='黑幕收口')?.performance?.use).toBe('炸点');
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
