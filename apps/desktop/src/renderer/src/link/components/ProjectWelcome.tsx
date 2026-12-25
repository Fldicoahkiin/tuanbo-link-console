import { Download, FilePlus2, FolderOpen, Lightbulb, PackageOpen } from 'lucide-react';
import { Button } from '../ui';

const steps = [
  ['安排节目', '先建空节目单，音乐可以稍后添加。'],
  ['编排画面与灯光', '在 Cue 编辑器添加素材，安排每个时间点。'],
  ['点击播放', '在同一页切歌、暂停和连播，也可选择跟随 P1。']
] as const;

/** The home page before a project is open: what the software is for and the available actions. */
export function ProjectWelcome({ onCreate, onOpen, onImportPackage, onImportSongs, onOpenLighting }: { onOpenLighting: () => void; onCreate: () => void; onOpen: () => void; onImportPackage: () => void; onImportSongs: () => void }): JSX.Element {
  return <section className="home-welcome" aria-label="节目与灯光">
    <p className="home-welcome-copy">继续编辑请打开工程。换电脑时，导入工程包即可恢复工程和素材。</p>
    <div className="home-welcome-actions">
      <Button variant="primary" icon={FilePlus2} onClick={onCreate}>新建工程</Button>
      <Button variant="secondary" icon={Lightbulb} onClick={onOpenLighting}>单独编灯</Button>
      <Button variant="secondary" icon={Download} onClick={onImportSongs}>导入歌曲 / P1</Button>
      <Button variant="secondary" icon={FolderOpen} onClick={onOpen}>打开工程</Button>
      <Button variant="secondary" icon={PackageOpen} onClick={onImportPackage}>导入工程包</Button>
    </div>
    <ol className="home-welcome-steps">
      {steps.map(([title, text], index) => <li key={title}><span>{String(index + 1).padStart(2, '0')}</span><strong>{title}</strong><p>{text}</p></li>)}
    </ol>
  </section>;
}
