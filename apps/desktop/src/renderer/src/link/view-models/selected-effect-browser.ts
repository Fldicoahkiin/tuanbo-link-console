import { isLinePhrase, phraseOptions } from '@tb/core/link';
import type { EffectCoverage, EffectRecipe } from '@tb/schema';

export function hasDimmer(recipe: EffectRecipe) {
  return recipe.lines.some(line=>line.attribute==='DIM');
}

export function keepEffectDimmer(recipe: EffectRecipe, keep: boolean) {
  return recipe.section!=='MA2 原厂' && !hasDimmer(recipe) && (keep || isLinePhrase(recipe));
}

export function phraseVariation(recipe: EffectRecipe, edit: 'chase'|'flash'|'keep'|'color'|'clearColor') {
  const options=phraseOptions(recipe.key);
  if(!options || !isLinePhrase(recipe))return recipe;
  const color=edit==='color' || edit==='clearColor';
  const lines=recipe.lines.filter(line=>color ? !line.attribute.startsWith('COLORRGB') : line.attribute!=='DIM');
  if(edit==='color')lines.push(...options.colors);
  if(edit==='chase' || edit==='flash')lines.push(options[edit]);
  return lines.length ? {...recipe,lines} : recipe;
}

export function previewLampCount(recipe: EffectRecipe, count: number | undefined, override: number) {
  if (override) return override;
  if (count && count<=32) return count;
  return isLinePhrase(recipe)?8:12;
}

// 自动按参与单元分配亮窗的跑灯，配方里的拍数只对应每两个单元。
export function effectPeriod(recipe: EffectRecipe) {
  return recipe.lines.some(line => line.autoWidth) ? 0 : recipe.beats;
}

export function periodLabel(beats: number) {
  return beats ? beats + ' 拍' : '随灯数';
}

export function effectCardTags(recipe: EffectRecipe, section: string) {
  const attrs = new Set(recipe.lines.map(line => line.attribute));
  const pan = attrs.has('PAN'), tilt = attrs.has('TILT');
  const tags: string[] = [];
  if (isLinePhrase(recipe)) return '八拍线条';
  if (recipe.performance) tags.push(recipe.performance.use);
  if (pan || tilt) tags.push(pan && tilt ? '双轴' : pan ? '横摆' : '俯仰');
  if (section !== '走色' && recipe.lines.some(line => line.attribute.startsWith('COLOR') && line.low !== line.high)) tags.push('走色');
  if (section !== '光束') {
    if (attrs.has('ZOOM')) tags.push('变焦');
    if (attrs.has('IRIS')) tags.push('光圈');
    if (attrs.has('FROST')) tags.push('柔化');
  }
  if (attrs.size === 1 && attrs.has('DIM') && section !== '明暗') tags.push('仅亮度');
  else if (attrs.size > 1 && attrs.has('DIM') && (section === 'TP 轴' || section === '走色' || section === '光束')) tags.push('明暗');
  return tags.join(' · ');
}

export function browseEffects(bank: EffectRecipe[], group: EffectRecipe[] | undefined, beats: string,
  coverage: EffectCoverage | null, showAll: boolean) {
  // 控台按整个主分类的顺序返回数量，缩小范围后仍取原下标。
  const members = group && new Set(group);
  const rows = bank.flatMap((recipe, index) => {
    if (members && !members.has(recipe)) return [];
    return [{ recipe, count: coverage?.counts[index], period: effectPeriod(recipe) }];
  });
  const periods = [...new Set(rows.map(row => row.period))].sort((a, b) => a - b);
  const matching = beats === '' ? rows : rows.filter(row => row.period === Number(beats));
  const usable = coverage?.total ? matching.filter(row => row.count) : matching;
  return { periods, matching, total: matching.length, available: usable.length, visible: showAll ? matching : usable };
}
