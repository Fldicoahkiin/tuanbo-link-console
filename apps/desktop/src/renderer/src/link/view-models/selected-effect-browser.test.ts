import { selectedEffectCatalog } from '@tb/core/link';
import { expect, it } from 'vitest';
import { selectedLightRequestSchema } from '@tb/schema';
import { browseEffects, effectCardTags, keepEffectDimmer, periodLabel, phraseVariation, previewLampCount } from './selected-effect-browser';

it('八拍线条只切换指定属性，走色可叠加，沿用亮度不写调光，三种组合都能交给控台',()=>{
  const phrases=selectedEffectCatalog['TP 轴']!.八拍线条!;
  expect(phrases.map(r=>r.name)).toEqual(['交叉开扇','斜排对答','双扇合拢']);
  for(const recipe of phrases){
    expect(recipe.beats).toBe(8);
    expect(previewLampCount(recipe,undefined,0)).toBe(8);
    expect(previewLampCount(recipe,6,0)).toBe(6);
    expect(previewLampCount(recipe,6,10)).toBe(10);
    const color=phraseVariation(recipe,'color');
    const flash=phraseVariation(color,'flash');
    const kept=phraseVariation(flash,'keep');
    expect(keepEffectDimmer(flash,true)).toBe(false);
    expect(keepEffectDimmer(kept,false)).toBe(true);
    for(const r of [color,flash,kept]){
      expect(r.lines.filter(l=>l.attribute.startsWith('COLORRGB'))).toHaveLength(3);
      expect(r.lines.find(l=>l.attribute==='PAN')).toEqual(recipe.lines[0]);
      expect(selectedLightRequestSchema.safeParse({effect:r.key,bpm:120,beats:r.beats,lines:r.lines,keepDimmer:keepEffectDimmer(r,true)}).success).toBe(true);
    }
    expect(phraseVariation(phraseVariation(kept,'clearColor'),'chase')).toEqual(recipe);
    expect(recipe.lines.map(l=>l.attribute)).toEqual(['PAN','DIM']);
  }
  const plain=selectedEffectCatalog.走色!.渐变![0]!;
  expect(keepEffectDimmer(plain,false)).toBe(false);
  expect(keepEffectDimmer(plain,true)).toBe(true);
  expect(keepEffectDimmer({...plain,section:'MA2 原厂'},true)).toBe(false);
});

it('动作和拍数同时筛选，仍用控台按主分类返回的可用数量', () => {
  const groups = selectedEffectCatalog['TP 轴']!;
  const bank = Object.values(groups).flat();
  const coverage = { total: 8, counts: bank.map(r => r.name === '扇骨开合' ? 5 : 0) };
  const filtered = browseEffects(bank, groups.开合, '8', coverage, false);
  expect(filtered.available).toBe(1);
  expect(filtered.visible.map(row => [row.recipe.name, row.count])).toEqual([['扇骨开合', 5]]);
  expect(filtered.total).toBeGreaterThan(1);
  const all = browseEffects(bank, groups.开合, '8', coverage, true);
  expect(all.visible).toHaveLength(filtered.total);
  expect(all.visible.every(row => row.period === 8)).toBe(true);
  expect(browseEffects(bank, groups.交叉, '', coverage, false).visible).toHaveLength(0);
  expect(browseEffects(bank, groups.交叉, '', null, false).periods).toEqual([3, 4, 6, 8]);
});

it('逐灯追跑随选灯数变化，两条五头点名分别标明只调亮度和带俯仰', () => {
  const bank = Object.values(selectedEffectCatalog.跑灯!).flat();
  const chase = browseEffects(bank, undefined, '0', null, false).visible;
  expect(chase.map(row => row.recipe.name)).toEqual(['逐灯追跑','白线折返','隔灯折返','银鳞抽线','整轮接棒']);
  expect(chase.every(row => periodLabel(row.period) === '随灯数')).toBe(true);
  expect(browseEffects(bank, undefined, '1', null, false).visible.some(row => row.recipe.name === '逐灯追跑')).toBe(false);
  expect(bank.filter(r => r.name === '五头点名').map(r => effectCardTags(r, '跑灯'))).toEqual(['仅亮度', '俯仰']);
});
