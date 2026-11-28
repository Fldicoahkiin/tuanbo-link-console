import { lightingLibraryRootName } from '@tb/schema';

const sectionNames = { front: '面光', rim: '轮廓', effect: lightingLibraryRootName };
export function LightingCategoryColors({sections}:{sections:readonly ('front'|'rim'|'effect')[]}):JSX.Element|null{
  if(!sections.length)return null;
  return <span className="cue-category-colors" aria-label={`分类：${(['front','rim','effect'] as const).filter(value=>sections.includes(value)).map(value=>sectionNames[value]).join('、')}`}>
    {(['front','rim','effect'] as const).filter(value=>sections.includes(value)).map(value=><i key={value} data-section={value} title={sectionNames[value]}/>)}
  </span>;
}
